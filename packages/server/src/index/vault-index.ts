import { access, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { LinkResolver, pinnwandMeta, extractMeta, isJsonCanvasPath, isPinnwandPath, jsonCanvasMeta, noteName, propertyType, resolveSubpath, tagPrefixes, type LinkRef, type NoteMeta, type PropertyType } from '@backsaide/core';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';
import type { NoteStore, StoredNote } from '../storage/notes.js';
import { IndexDb, loadSqlite, type IndexRow, type SqliteLoader } from './index-db.js';

/**
 * Metadata index of one vault (Obsidian's metadata cache, on the server). It lives in memory, is built when the vault
 * opens and afterwards updated for the changed note only. Links are resolved like Obsidian (core/links); when a note
 * appears, disappears or is renamed, only the notes whose links name that file are resolved again.
 *
 * Rights: the index itself knows none. Every query takes `canRead` of the asking person and leaves out what they may
 * not read; a link to such a note is reported as "no access" without its path.
 *
 * A snapshot of the extracted metadata is kept encrypted on disk (`index.bin`, vault key), written shortly after
 * changes, so a large vault starts without parsing every note again. Nothing of the index lies on disk in plain text.
 *
 * 7.4.5: where Node has `node:sqlite` (22.13 and newer), the snapshot is a SQLite file instead (`.index.sqlite`, see
 * index-db.ts): the notes are spread over 256 rows by their id, each row encrypted on its own and bound to its number,
 * each entry in it bound to the note's id, revision and time, so a change writes one small row instead of the whole
 * snapshot. An `index.bin` found there is read once and then removed. The name starts with a dot, so backups leave
 * the file out (it is a cache and is built again after a restore; a hard link of it would not stay frozen either).
 */

export interface ResolvedLink {
  ref: LinkRef;
  /** Id of the note the link points at, or null when it is unresolved. */
  targetId: string | null;
  /** The heading or block the link points at does not exist in the target. */
  brokenSubpath: boolean;
}

interface Entry {
  id: string;
  path: string;
  rev: number;
  /** Time of the note's revision: an entry in the SQLite file counts only for exactly this state (see readBuckets). */
  updatedAt: string;
  meta: NoteMeta;
  out: ResolvedLink[];
}

export type CanRead = (note: { id: string; path: string }) => boolean;

const SNAPSHOT_AAD = Buffer.from('backsaide:index:v1');
/** The SQLite snapshot in the vault folder (also removed after an interrupted change of key). */
export const INDEX_DB_FILE = '.index.sqlite';
/** Rows of the SQLite file: the notes are spread over this many buckets by the first byte of their (random) id. */
const BUCKETS = 256;
const bucketOf = (id: string): number => (Number.parseInt(id.slice(0, 2), 16) || 0) % BUCKETS;
/** A bucket's encryption is bound to its number, so rows cannot be swapped. */
const bucketAad = (b: number): Buffer => Buffer.from(`backsaide:index-bucket:v1:${b}`);
/**
 * One note in a bucket. It counts only for the note's exact state: id, revision and the time of that revision (a
 * revision number can come again after an older copy of the notes was put back, its time does not).
 */
interface BucketEntry {
  id: string;
  rev: number;
  at: string;
  meta: NoteMeta;
}
const SAVE_DELAY_MS = 1500;

export class VaultIndex {
  private readonly byId = new Map<string, Entry>();
  private readonly byPath = new Map<string, string>();
  private resolver = new LinkResolver();
  /** Target id to the notes linking to it. */
  private readonly incoming = new Map<string, Set<string>>();
  /** Name key of a link target (core LinkResolver.nameKey) to the notes having such a link. */
  private readonly byTargetName = new Map<string, Set<string>>();
  private saveTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  /** SQLite snapshot (null: the JSON snapshot `index.bin` is used, or the index is closed). */
  private db: IndexDb | null = null;
  private sqliteMode = false;
  /** How `node:sqlite` was loaded (the file is created anew with it after a change of key). */
  private sqlite: SqliteLoader = loadSqlite;
  /** Buckets whose row must be written (or deleted, when none of its notes is left). */
  private readonly dirtyBuckets = new Set<number>();
  /** All rows are written anew (new key). */
  private rewriteAll = false;
  /** An `index.bin` of before 7.4.5 that is removed once its content is in the SQLite file. */
  private legacy = false;
  /** How many notes were parsed (tests check that a snapshot spares the work). */
  parsed = 0;

  private constructor(
    private readonly file: string | null,
    private key: Buffer | null,
  ) {}

  /**
   * The vault got a new data key: the snapshot is written anew with it. Security review 7.4.5: the SQLite file is
   * deleted with its WAL and created anew first, since deleted rows of the old key stay readable in free pages and the
   * WAL. Where it cannot be opened again the index falls back to the JSON snapshot.
   */
  async rekey(newKey: Buffer): Promise<void> {
    if (!this.file) return;
    this.key = newKey;
    this.dirty = true;
    this.rewriteAll = true;
    if (this.sqliteMode) {
      const path = join(dirname(this.file), INDEX_DB_FILE);
      this.db?.close();
      this.db = null;
      // Held by another process (rare): the rows are then replaced in place as before.
      await IndexDb.remove(path).catch(() => undefined);
      const mod = this.sqlite();
      const opened = mod ? await IndexDb.open(mod, path) : null;
      if (opened) this.db = opened.db;
      else this.sqliteMode = false;
    }
    await this.flush();
  }

  /**
   * Builds the index for a store and keeps it current. `dir`/`key`: where the encrypted snapshot lives (none in tests).
   * `sqlite`: how `node:sqlite` is loaded (tests pass one that returns null, as on Node 20, for the JSON snapshot).
   */
  static async attach(store: NoteStore, dir: string | null, key: Buffer | null, sqlite: SqliteLoader = loadSqlite): Promise<VaultIndex> {
    const idx = new VaultIndex(dir ? join(dir, 'index.bin') : null, key);
    const mod = dir && key ? sqlite() : null;
    const opened = mod && dir ? await IndexDb.open(mod, join(dir, INDEX_DB_FILE)) : null;
    let snap: Map<string, { rev: number; meta: NoteMeta }>;
    /** Notes whose current state the file holds, and the buckets holding something else (written anew). */
    const valid = new Set<string>();
    const stale = new Set<number>();
    if (opened) {
      idx.db = opened.db;
      idx.sqliteMode = true;
      idx.sqlite = sqlite;
      snap = idx.readBuckets(opened.rows, (id) => store.getById(id), valid, stale);
      // Migration: a JSON snapshot of before fills in what the file does not hold yet; it goes after the first write.
      idx.legacy = idx.file !== null && (await access(idx.file).then(() => true, () => false));
      if (idx.legacy) for (const [id, v] of await idx.loadSnapshot()) if (!snap.has(id)) snap.set(id, v);
    } else snap = await idx.loadSnapshot();
    const notes = store.list();
    for (const n of notes) {
      const s = snap.get(n.id);
      idx.byId.set(n.id, { id: n.id, path: n.path, rev: n.rev, updatedAt: n.updatedAt, meta: s && s.rev === n.rev && !isPinnwandPath(n.path) && !isJsonCanvasPath(n.path) && !/\.ansicht$/i.test(n.path) ? s.meta : idx.parse(n.path, n.content), out: [] });
      idx.byPath.set(n.path, n.id);
    }
    idx.resolver = new LinkResolver(notes.map((n) => n.path));
    for (const e of idx.byId.values()) idx.resolveOutgoing(e);
    if (idx.sqliteMode) {
      for (const n of notes) if (!valid.has(n.id)) idx.dirtyBuckets.add(bucketOf(n.id));
      for (const b of stale) idx.dirtyBuckets.add(b);
      if (idx.dirtyBuckets.size > 0 || idx.legacy) idx.scheduleSave();
    } else if (idx.parsed > 0 || snap.size !== notes.length) idx.scheduleSave();
    store.onCommit((n, previousPath) => idx.apply(n, previousPath));
    return idx;
  }

  /** A full rebuild from the store (tests compare it with the incremental state). */
  static async rebuild(store: NoteStore): Promise<VaultIndex> {
    const idx = new VaultIndex(null, null);
    const notes = store.list();
    idx.resolver = new LinkResolver(notes.map((n) => n.path));
    for (const n of notes) {
      idx.byId.set(n.id, { id: n.id, path: n.path, rev: n.rev, updatedAt: n.updatedAt, meta: idx.parse(n.path, n.content), out: [] });
      idx.byPath.set(n.path, n.id);
    }
    for (const e of idx.byId.values()) idx.resolveOutgoing(e);
    return idx;
  }

  /** 6.8: a `.pinnwand` file is JSON; its file cards count as embeds (core/pinnwand/meta). */
  private parse(path: string, text: string): NoteMeta {
    this.parsed++;
    // 6.8: an Ansicht is JSON (nothing in it is Markdown: no tags, no links); review 6.8x (R68X-4): an Obsidian `.canvas`
    // kept in the vault is a board too (its cards are its uses of files).
    return isPinnwandPath(path) ? pinnwandMeta(text) : isJsonCanvasPath(path) ? jsonCanvasMeta(text) : /\.ansicht$/i.test(path) ? extractMeta('') : extractMeta(text);
  }

  /** One committed change of the store. */
  apply(n: StoredNote, previousPath: string | null): void {
    const old = this.byId.get(n.id);
    if (n.deleted) {
      if (!old || old.path !== n.path) return;
      this.dropEntry(old);
      this.resolver.remove(old.path);
      this.byPath.delete(old.path);
      this.byId.delete(old.id);
      this.pathEpoch++;
      this.reresolveName(noteName(old.path));
      this.scheduleSave(old.id);
      return;
    }
    if (old) {
      this.dropEntry(old);
      if (old.path !== n.path) {
        this.resolver.remove(old.path);
        if (this.byPath.get(old.path) === old.id) this.byPath.delete(old.path);
      }
    }
    const pathChanged = !old || old.path !== n.path || previousPath !== null;
    if (pathChanged) this.pathEpoch++;
    const e: Entry = { id: n.id, path: n.path, rev: n.rev, updatedAt: n.updatedAt, meta: old && old.rev === n.rev && isPinnwandPath(old.path) === isPinnwandPath(n.path) ? old.meta : this.parse(n.path, n.content), out: [] };
    this.byId.set(n.id, e);
    this.byPath.set(n.path, n.id);
    this.resolver.add(n.path);
    this.resolveOutgoing(e);
    if (pathChanged) {
      if (old && old.path !== n.path) this.reresolveName(noteName(old.path));
      this.reresolveName(noteName(n.path));
    }
    // Headings and blocks of this note may have changed: links into it are checked again.
    for (const src of [...(this.incoming.get(e.id) ?? [])]) {
      const s = this.byId.get(src);
      if (s && s.id !== e.id && s.out.some((l) => l.targetId === e.id && l.ref.subpath)) this.resolveOutgoing(s);
    }
    this.scheduleSave(e.id);
  }

  private dropEntry(e: Entry): void {
    for (const l of e.out) {
      if (l.targetId) this.incoming.get(l.targetId)?.delete(e.id);
      if (l.ref.target !== '') this.byTargetName.get(LinkResolver.nameKey(l.ref.target))?.delete(e.id);
    }
    e.out = [];
  }

  private resolveOutgoing(e: Entry): void {
    for (const l of e.out) if (l.targetId) this.incoming.get(l.targetId)?.delete(e.id);
    e.out = [];
    for (const ref of [...e.meta.links, ...e.meta.embeds]) {
      const targetPath = ref.target.startsWith('bsa:') ? null : this.resolver.resolve(ref.target, e.path);
      const targetId = targetPath ? (this.byPath.get(targetPath) ?? null) : null;
      let brokenSubpath = false;
      if (targetId && ref.subpath) {
        const t = targetId === e.id ? e : this.byId.get(targetId);
        brokenSubpath = !t || resolveSubpath(t.meta, ref.subpath) === null;
      }
      e.out.push({ ref, targetId, brokenSubpath });
      if (targetId) add(this.incoming, targetId, e.id);
      if (ref.target !== '') add(this.byTargetName, LinkResolver.nameKey(ref.target), e.id);
    }
  }

  /** Notes with a link naming `name` may now point elsewhere: resolve them again. */
  private reresolveName(name: string): void {
    const key = name.toLowerCase();
    for (const id of [...(this.byTargetName.get(key) ?? [])]) {
      const e = this.byId.get(id);
      if (e) this.resolveOutgoing(e);
    }
  }

  // ---- queries (every one filtered by the asking person's read right) ----

  get size(): number {
    return this.byId.size;
  }

  idOf(path: string): string | null {
    return this.byPath.get(path) ?? null;
  }

  pathOf(id: string): string | null {
    return this.byId.get(id)?.path ?? null;
  }

  meta(id: string): NoteMeta | null {
    return this.byId.get(id)?.meta ?? null;
  }

  /**
   * The shortest link text from `fromPath` to `toPath` (used when links are updated after a rename). With `canRead`,
   * among the notes the person can read only, so the new link does not get longer because of a hidden namesake
   * (review 6.1, IR-2).
   */
  linkText(toPath: string, fromPath: string, canRead?: CanRead): string {
    const view = canRead ? this.viewFor(canRead) : null;
    return (view?.resolver ?? this.resolver).linkText(toPath, fromPath);
  }

  /**
   * A link text from `fromPath` that resolves to `toPath` for every one of these readers (6.6, review 6.5c R65C-4): the
   * shortest text when it means the same note in each reader's view, else the full path, else the path from the vault
   * root. A rewritten link never silently points somebody at another note.
   */
  linkTextFor(toPath: string, fromPath: string, readers: CanRead[]): string {
    const views = (readers.length ? readers : [VaultIndex.everyone]).map((r) => this.readerView(r));
    const full = toPath.replace(/\.md$/i, '');
    // A short text only when it names exactly one note for every reader (Obsidian does not document the order among
    // namesakes, so an ambiguous name is never relied on).
    const unique = (c: string): boolean => {
      const l = c.toLowerCase();
      return views.every((v) => v.names.get(l) === 1);
    };
    const candidates = [...new Set([...views.map((v) => v.resolver.linkText(toPath, fromPath)), full])];
    for (const c of candidates) if ((c === full || unique(c)) && views.every((v) => v.resolver.resolve(c, fromPath) === toPath)) return c;
    return `/${full}`;
  }

  private static readonly everyone: CanRead = () => true;
  /** Paths changed (a note added, moved or deleted): reader views built before are stale. */
  private pathEpoch = 0;
  /**
   * One view per reader function (review 6.6c, O-1): a relink asks for the same readers for every linking note, so the
   * filtered notes, their resolver and the count of every name (each path suffix at a folder boundary, lower case,
   * without `.md`) are built once per operation instead of once per linking note. Dropped with the reader function.
   */
  private readonly views = new WeakMap<CanRead, { epoch: number; resolver: LinkResolver; names: Map<string, number> }>();

  private readerView(r: CanRead): { resolver: LinkResolver; names: Map<string, number> } {
    const had = this.views.get(r);
    if (had && had.epoch === this.pathEpoch) return had;
    const all = [...this.byId.values()];
    const paths = all.filter((e) => r(e)).map((e) => e.path);
    const names = new Map<string, number>();
    for (const p of paths) {
      const segs = p.replace(/\.md$/i, '').toLowerCase().split('/');
      for (let k = 0; k < segs.length; k++) {
        const key = segs.slice(k).join('/');
        names.set(key, (names.get(key) ?? 0) + 1);
      }
    }
    const view = { epoch: this.pathEpoch, resolver: paths.length === all.length ? this.resolver : new LinkResolver(paths), names };
    this.views.set(r, view);
    return view;
  }

  /**
   * For a person who cannot read every note: a resolver over the notes they can read (review 6.1, IR-2). Links are then
   * resolved as if the hidden notes did not exist, so outgoing links, unresolved links and backlinks show nothing of
   * them. Null when the person reads everything (the stored resolution is used).
   */
  private viewFor(canRead: CanRead): { resolver: LinkResolver } | null {
    const all = [...this.byId.values()];
    const readable = all.filter((e) => canRead(e));
    if (readable.length === all.length) return null;
    return { resolver: new LinkResolver(readable.map((e) => e.path)) };
  }

  /** The links of a note, resolved with the person's view (or the stored resolution). */
  private linksOf(e: Entry, view: { resolver: LinkResolver } | null): ResolvedLink[] {
    if (!view) return e.out;
    return [...e.meta.links, ...e.meta.embeds].map((ref) => {
      const targetPath = ref.target.startsWith('bsa:') ? null : view.resolver.resolve(ref.target, e.path);
      const targetId = targetPath ? (this.byPath.get(targetPath) ?? null) : null;
      let brokenSubpath = false;
      if (targetId && ref.subpath) {
        const t = targetId === e.id ? e : this.byId.get(targetId);
        brokenSubpath = !t || resolveSubpath(t.meta, ref.subpath) === null;
      }
      return { ref, targetId, brokenSubpath };
    });
  }

  /** Resolves a link as written in `fromPath`; the target only when the person may read it. */
  resolve(link: string, fromPath: string, canRead: CanRead): { path: string; id: string } | 'no_access' | null {
    const target = link.split('#')[0]?.split('|')[0] ?? '';
    const all = [...this.byId.values()];
    // Someone who cannot read every note resolves among the notes they can read only: else a hidden note with a shorter
    // path would turn their answer from "resolved" into "unresolved" and so show that it exists (review 6.0, finding 7).
    const readable = all.filter((e) => canRead(e));
    const resolver = readable.length === all.length ? this.resolver : new LinkResolver(readable.map((e) => e.path));
    const p = resolver.resolve(target, fromPath);
    const id = p ? this.byPath.get(p) : undefined;
    if (!p || !id) return null;
    return canRead({ id, path: p }) ? { path: p, id } : 'no_access';
  }

  backlinks(id: string, canRead: CanRead): { id: string; path: string; links: LinkRef[] }[] {
    const out: { id: string; path: string; links: LinkRef[] }[] = [];
    const view = this.viewFor(canRead);
    const target = this.byId.get(id);
    // With a view, a link may point here only for this person (a hidden namesake took it otherwise): candidates are the
    // notes linking here now and those naming this note's name.
    const candidates = new Set(this.incoming.get(id) ?? []);
    if (view && target) for (const s of this.byTargetName.get(LinkResolver.nameKey(target.path)) ?? []) candidates.add(s);
    for (const src of candidates) {
      const e = this.byId.get(src);
      if (!e || src === id || !canRead(e)) continue;
      const links = this.linksOf(e, view).filter((l) => l.targetId === id).map((l) => l.ref);
      if (links.length > 0) out.push({ id: e.id, path: e.path, links });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Outgoing links of a note; targets the person may not read show as 'unresolved', like missing ones. */
  outgoing(id: string, canRead: CanRead): { link: string; embed: boolean; line: number; status: 'resolved' | 'unresolved'; path?: string; brokenSubpath?: boolean }[] {
    const e = this.byId.get(id);
    if (!e) return [];
    return this.linksOf(e, this.viewFor(canRead)).map((l) => {
      const base = { link: l.ref.raw, embed: l.ref.embed, line: l.ref.line };
      if (!l.targetId) return { ...base, status: 'unresolved' as const };
      const t = this.byId.get(l.targetId);
      // A target the person may not read looks exactly like a missing one: anyone who can write could otherwise probe
      // for hidden notes by writing [[Guess]] and reading the links back (review 6.0, finding 3).
      if (!t || !canRead(t)) return { ...base, status: 'unresolved' as const };
      return { ...base, status: 'resolved' as const, path: t.path, ...(l.brokenSubpath ? { brokenSubpath: true } : {}) };
    });
  }

  /** Unresolved link targets with the notes that use them (Obsidian's "unresolved links"). */
  unresolved(canRead: CanRead): { target: string; from: string[] }[] {
    const map = new Map<string, Set<string>>();
    const view = this.viewFor(canRead);
    for (const e of this.byId.values()) {
      if (!canRead(e)) continue;
      for (const l of this.linksOf(e, view)) {
        if (!l.ref.target || l.ref.target.startsWith('bsa:')) continue;
        // A target the person may not read counts as unresolved, so the list says nothing about hidden notes.
        const t = l.targetId ? this.byId.get(l.targetId) : undefined;
        if (!l.targetId || !t || !canRead(t)) add(map, l.ref.target, e.path);
      }
    }
    return [...map].map(([target, from]) => ({ target, from: [...from].sort() })).sort((a, b) => a.target.localeCompare(b.target));
  }

  /** Tags with counts (nested tags count for their parents too, any case, shown as first seen). */
  tags(canRead: CanRead): { tag: string; count: number }[] {
    const count = new Map<string, { tag: string; notes: Set<string> }>();
    for (const e of this.byId.values()) {
      if (!canRead(e)) continue;
      for (const t of e.meta.tags) {
        const parts = t.tag.split('/').filter(Boolean);
        tagPrefixes(t.tag).forEach((key, i) => {
          const c = count.get(key) ?? { tag: parts.slice(0, i + 1).join('/'), notes: new Set<string>() };
          c.notes.add(e.id);
          count.set(key, c);
        });
      }
    }
    return [...count.values()].map((c) => ({ tag: c.tag, count: c.notes.size })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  /** Notes with a tag or one of its nested tags (`a` also finds `#a/b`). */
  withTag(tag: string, canRead: CanRead): string[] {
    const want = tag.replace(/^#/, '').toLowerCase();
    const out: string[] = [];
    for (const e of this.byId.values()) if (canRead(e) && e.meta.tags.some((t) => tagPrefixes(t.tag).includes(want))) out.push(e.path);
    return out.sort();
  }

  /** Property names with their vault-wide type (the first type seen wins, as in Obsidian) and how many notes use them. */
  properties(canRead: CanRead): { name: string; type: PropertyType; count: number }[] {
    const map = new Map<string, { name: string; type: PropertyType; count: number }>();
    for (const e of [...this.byId.values()].sort((a, b) => a.path.localeCompare(b.path))) {
      if (!canRead(e)) continue;
      for (const [k, v] of Object.entries(e.meta.properties)) {
        const key = k.toLowerCase();
        const p = map.get(key) ?? { name: k, type: propertyType(k, v), count: 0 };
        p.count++;
        map.set(key, p);
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Notes and their value of one property. */
  withProperty(name: string, canRead: CanRead): { path: string; value: unknown }[] {
    const key = name.toLowerCase();
    const out: { path: string; value: unknown }[] = [];
    for (const e of this.byId.values()) {
      if (!canRead(e)) continue;
      const k = Object.keys(e.meta.properties).find((x) => x.toLowerCase() === key);
      if (k !== undefined) out.push({ path: e.path, value: e.meta.properties[k] });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  tasks(canRead: CanRead, filter: 'all' | 'open' | 'done' = 'all'): { path: string; line: number; status: string; done: boolean; text: string }[] {
    const out: { path: string; line: number; status: string; done: boolean; text: string }[] = [];
    for (const e of this.byId.values()) {
      if (!canRead(e)) continue;
      for (const t of e.meta.tasks) if (filter === 'all' || (filter === 'done') === t.done) out.push({ path: e.path, line: t.line, status: t.status, done: t.done, text: t.text });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
  }

  /** Notes that point at an attachment (for its rights and for the clean-up). */
  /** Notes that point at a file by its name (`![[Foto.png]]`, as Obsidian writes it), compared like Obsidian: name only, any case. */
  notesWithFileName(name: string): { id: string; path: string }[] {
    const want = name.toLowerCase();
    const out: { id: string; path: string }[] = [];
    for (const e of this.byId.values()) {
      if ([...e.meta.embeds, ...e.meta.links].some((l) => (l.target.split('/').pop() ?? '').toLowerCase() === want)) out.push({ id: e.id, path: e.path });
    }
    return out;
  }

  notesWithAttachment(hash: string): { id: string; path: string }[] {
    const out: { id: string; path: string }[] = [];
    for (const e of this.byId.values()) if (e.meta.attachments.includes(hash)) out.push({ id: e.id, path: e.path });
    return out;
  }

  /** A comparable picture of the whole index (tests: incremental equals rebuilt). */
  fingerprint(): string {
    const rows = [...this.byId.values()].sort((a, b) => a.path.localeCompare(b.path)).map((e) => ({
      path: e.path,
      out: e.out.map((l) => [l.ref.raw, l.targetId ? this.byId.get(l.targetId)?.path ?? '?' : null, l.brokenSubpath]),
      tags: e.meta.tags.map((t) => t.tag),
      incoming: [...(this.incoming.get(e.id) ?? [])].map((s) => this.byId.get(s)?.path ?? '?').sort(),
    }));
    return JSON.stringify(rows);
  }

  // ---- snapshot ----

  private async loadSnapshot(): Promise<Map<string, { rev: number; meta: NoteMeta }>> {
    const out = new Map<string, { rev: number; meta: NoteMeta }>();
    if (!this.file || !this.key) return out;
    try {
      const parsed: unknown = JSON.parse(decrypt(this.key, await readFile(this.file), SNAPSHOT_AAD).toString('utf8'));
      if (typeof parsed === 'object' && parsed !== null && (parsed as { v?: unknown }).v === 1 && Array.isArray((parsed as { entries?: unknown }).entries)) {
        for (const x of (parsed as { entries: { id: string; rev: number; meta: NoteMeta }[] }).entries) {
          if (typeof x?.id === 'string' && typeof x.rev === 'number' && typeof x.meta === 'object' && x.meta !== null) out.set(x.id, { rev: x.rev, meta: x.meta });
        }
      }
    } catch (e) {
      // No snapshot or a damaged one: the index is simply built from the notes.
      if (!((e as NodeJS.ErrnoException).code === 'ENOENT' || e instanceof CryptoError || e instanceof SyntaxError)) throw e;
    }
    return out;
  }

  /** Rows of the SQLite file: the entries that decrypt and match a note's current state make up the snapshot. */
  private readBuckets(rows: IndexRow[], live: (id: string) => StoredNote | null, valid: Set<string>, stale: Set<number>): Map<string, { rev: number; meta: NoteMeta }> {
    const out = new Map<string, { rev: number; meta: NoteMeta }>();
    if (!this.key) return out;
    for (const r of rows) {
      let list: unknown;
      try {
        list = JSON.parse(decrypt(this.key, r.data, bucketAad(r.bucket)).toString('utf8'));
      } catch (e) {
        // Another key (an interrupted change of key) or a changed row: its notes are parsed and the row written anew.
        if (!(e instanceof CryptoError || e instanceof SyntaxError)) throw e;
        stale.add(r.bucket);
        continue;
      }
      if (!Array.isArray(list)) {
        stale.add(r.bucket);
        continue;
      }
      for (const x of list as Partial<BucketEntry>[]) {
        const n = typeof x?.id === 'string' ? live(x.id) : null;
        if (n && n.rev === x.rev && n.updatedAt === x.at && bucketOf(n.id) === r.bucket && typeof x.meta === 'object' && x.meta !== null) {
          out.set(n.id, { rev: n.rev, meta: x.meta });
          valid.add(n.id);
        } else stale.add(r.bucket);
      }
    }
    return out;
  }

  private scheduleSave(id?: string): void {
    if (!this.file) return;
    if (id !== undefined && this.sqliteMode) this.dirtyBuckets.add(bucketOf(id));
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush().catch(() => undefined);
    }, SAVE_DELAY_MS);
    this.saveTimer.unref();
  }

  /** Writes the snapshot now (also called when the server stops). */
  async flush(): Promise<void> {
    if (this.sqliteMode) return this.flushRows();
    if (!this.file || !this.key || !this.dirty) return;
    this.dirty = false;
    const entries = [...this.byId.values()].map((e) => ({ id: e.id, rev: e.rev, meta: e.meta }));
    const blob = encrypt(this.key, Buffer.from(JSON.stringify({ v: 1, entries })), SNAPSHOT_AAD);
    await writeFile(`${this.file}.tmp`, blob, { mode: 0o600 });
    await rename(`${this.file}.tmp`, this.file);
  }

  /** Writes the buckets of the changed notes (all buckets after a change of key) in one transaction. */
  private async flushRows(): Promise<void> {
    const db = this.db;
    const key = this.key;
    if (!db || !key) return;
    this.dirty = false;
    const all = this.rewriteAll;
    const want = all ? null : new Set(this.dirtyBuckets);
    this.rewriteAll = false;
    this.dirtyBuckets.clear();
    try {
      const groups = new Map<number, BucketEntry[]>();
      for (const e of this.byId.values()) {
        const b = bucketOf(e.id);
        if (want && !want.has(b)) continue;
        const g = groups.get(b) ?? [];
        g.push({ id: e.id, rev: e.rev, at: e.updatedAt, meta: e.meta });
        groups.set(b, g);
      }
      const upserts: IndexRow[] = [...groups].map(([bucket, g]) => ({ bucket, data: encrypt(key, Buffer.from(JSON.stringify(g)), bucketAad(bucket)) }));
      const deletes = want ? [...want].filter((b) => !groups.has(b)) : [];
      if (upserts.length > 0 || deletes.length > 0 || all) db.write(upserts, deletes, all);
    } catch (e) {
      // Written with the next change or flush.
      if (want) for (const b of want) this.dirtyBuckets.add(b);
      else this.rewriteAll = true;
      this.dirty = true;
      throw e;
    }
    if (this.legacy && this.file) {
      await rm(this.file, { force: true });
      this.legacy = false;
    }
  }

  close(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.db?.close();
    this.db = null;
  }
}

function add(map: Map<string, Set<string>>, k: string, v: string): void {
  const s = map.get(k);
  if (s) s.add(v);
  else map.set(k, new Set([v]));
}
