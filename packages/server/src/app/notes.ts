import { extractMeta, isPinnwandPath, merge3, parsePinnwand, parseFrontMatter, renameFileRefs, renameTag, serializePinnwand, splitLink, textCards, type CanvasDoc } from '@backsaide/core';
import type { StoredNote } from '../storage/notes.js';
import { VaultError, normalizePath, type BaseRev, type NoteRecord } from '../vault/vault.js';
import { VaultError6, cleanFolder, inFolder, type Principal, type VaultService } from './vaults.js';

/**
 * Notes (6.0): the one place where notes are read and written, with rights, for REST, MCP and the importer.
 *
 * Stale writes: a whole new text written by a client that read an older revision (`baseRev`) must not wipe what
 * others changed meanwhile (Yjs spike, risk R2). Such a write is merged three ways (text at baseRev, current text,
 * new text); when both changed the same lines, the write is refused as a conflict and the client reads again.
 * Appending needs no base.
 */

export type WriteMode = 'reject' | 'merge' | 'copy';

export type NoteWrite =
  | { ok: true; note: StoredNote; merged?: boolean }
  | { ok: false; reason: 'conflict'; current: StoredNote | null; copy?: StoredNote };

export class NoteService {
  private readonly listeners = new Set<(vaultId: string, rev: number) => void>();

  constructor(private readonly vaults: VaultService) {}

  onChange(fn: (vaultId: string, rev: number) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(vaultId: string): void {
    const rev = this.vaults.store(vaultId).revision;
    for (const fn of this.listeners) fn(vaultId, rev);
  }

  /** A note the person may not read is "not there" for them (404), whatever they try with it; else 403 when the right is missing. */
  private need(p: Principal | null, vaultId: string, path: string, op: 'read' | 'append' | 'overwrite', noteId?: string): void {
    if (!p) return;
    if (noteId !== undefined && !this.vaults.can(p, vaultId, path, 'read', noteId)) throw new VaultError6('not_found');
    if (!this.vaults.can(p, vaultId, path, op, noteId)) throw new VaultError6('forbidden');
  }

  /** A note the person may read, or null (missing and forbidden look the same, so nothing leaks). */
  read(p: Principal | null, vaultId: string, path: string): StoredNote | null {
    const n = this.vaults.store(vaultId).get(path);
    if (!n) return null;
    if (p && !this.vaults.can(p, vaultId, n.path, 'read', n.id)) return null;
    return n;
  }

  readById(p: Principal | null, vaultId: string, id: string): StoredNote | null {
    const n = this.vaults.store(vaultId).getById(id);
    if (!n) return null;
    if (p && !this.vaults.can(p, vaultId, n.path, 'read', n.id)) return null;
    return n;
  }

  /** May the person read (anything in) this folder? Work area folder bookmarks (review 6.5c, R65C-13). */
  folderReadable(p: Principal, vaultId: string, folder: string): boolean {
    const f = folder.replace(/^\/+|\/+$/g, '');
    return f === '' || this.vaults.can(p, vaultId, `${f}/x.md`, 'read');
  }

  /** May the person read this attachment (a PDF tab of the work area)? */
  fileReadable(p: Principal, hash: string): boolean {
    return /^[0-9a-f]{64}$/.test(hash) && this.vaults.canReadFile(p, hash);
  }

  list(p: Principal | null, vaultId: string): StoredNote[] {
    const all = this.vaults.store(vaultId).list();
    return p ? all.filter((n) => this.vaults.can(p, vaultId, n.path, 'read', n.id)) : all;
  }

  /** May the person see this record of the change feed (a note or a tombstone)? */
  visible(p: Principal | null, vaultId: string, n: StoredNote): boolean {
    if (!p) return true;
    return this.vaults.can(p, vaultId, n.path, 'read', n.id) && (n.of === undefined || this.vaults.can(p, vaultId, n.path, 'read', n.of));
  }

  /** The newest revision among the changes the person may see (at least `since`). */
  visibleRevision(p: Principal | null, vaultId: string, since: number): number {
    if (!p) return this.vaults.store(vaultId).revision;
    return this.changes(p, vaultId, since).reduce((m, n) => Math.max(m, n.rev), since);
  }

  /** The change feed, cut to what the person may read (tombstones of readable paths included). */
  changes(p: Principal | null, vaultId: string, since: number): StoredNote[] {
    const all = this.vaults.store(vaultId).changes(since);
    // Tombstones keep the id of their note (delete) or name it in `of` (move, purge), so a rule on the note also hides
    // that it was moved or deleted (review 6.0, finding 2).
    return p ? all.filter((n) => this.visible(p, vaultId, n)) : all;
  }

  /**
   * Writes a whole text. `base`: the revision the text was based on (null = new note). With mode 'merge' a stale base
   * is merged three ways; 'copy' keeps a refused text as a conflict copy (the 5.x app behaviour); 'reject' refuses.
   */
  async write(p: Principal | null, vaultId: string, path: string, content: string, base: BaseRev, mode: WriteMode = 'reject'): Promise<NoteWrite> {
    const store = this.vaults.store(vaultId);
    const clean = normalizePath(path);
    const cur = store.get(clean);
    // A note the person may not read is "not there" for them, also when writing (no 403 that shows it exists). Creating
    // at its path answers like a taken name (409 without anything about the note; review 6.4c, I2).
    if (cur && p && !this.vaults.can(p, vaultId, cur.path, 'read', cur.id)) {
      if (base === null) {
        this.need(p, vaultId, clean, 'append');
        return { ok: false, reason: 'conflict', current: null };
      }
      throw new VaultError6('not_found');
    }
    if (cur) this.need(p, vaultId, cur.path, 'overwrite', cur.id);
    else {
      this.need(p, vaultId, clean, 'append');
      this.noConflictName(vaultId, clean);
    }
    const r = await store.put(clean, content, base);
    if (r.ok) {
      this.emit(vaultId);
      return { ok: true, note: r.note };
    }
    if (mode === 'merge' && typeof base === 'number' && r.current) {
      const merged = await this.mergeOnto(vaultId, r.current, base, content);
      if (merged) {
        const again = await store.put(clean, merged, r.current.rev);
        if (again.ok) {
          this.emit(vaultId);
          return { ok: true, note: again.note, merged: true };
        }
        return { ok: false, reason: 'conflict', current: again.current };
      }
      return { ok: false, reason: 'conflict', current: r.current };
    }
    if (mode !== 'copy') return { ok: false, reason: 'conflict', current: r.current };
    // A note with rules of its own (hidden from or opened to single people): a copy next to it would be a new note
    // without those rules and could show its text and name to people it is hidden from (review 6.4b, R64B-2). No copy
    // then; the app saves the text in the writer's own personal vault instead.
    if (r.current && this.ownRules(vaultId, r.current.id)) return { ok: false, reason: 'conflict', current: r.current };
    this.need(p, vaultId, conflictName(clean, 0), 'append');
    const copy = await store.put(conflictName(clean, 0), content, null).then((c) => (c.ok ? c : store.put(conflictName(clean, 1), content, null)));
    if (copy.ok) this.emit(vaultId);
    return { ok: false, reason: 'conflict', current: r.current, ...(copy.ok ? { copy: copy.note } : {}) };
  }

  /**
   * "X (Konflikt …).md" next to a note with rules of its own would show its text to the people X is hidden from:
   * nobody may create it, by writing, appending or moving (review 6.4c F1, review 6.5 R65-1; the server's own copy
   * refuses the same, R64B-2).
   */
  private noConflictName(vaultId: string, path: string): void {
    const m = /^(.*) \(Konflikt [^()/]*\)\.md$/.exec(path);
    const orig = m ? this.vaults.store(vaultId).get(`${m[1]}.md`) : null;
    if (orig && this.ownRules(vaultId, orig.id)) throw new VaultError6('forbidden');
  }

  /** A note with rules of its own (hidden from or opened to single people). */
  private ownRules(vaultId: string, noteId: string): boolean {
    return this.vaults.rules(vaultId).some((x) => x.noteId === noteId);
  }

  /**
   * A conflict copy of a text the person could not save into `path` (review 6.4c, F1). The server, not the page, picks
   * the place: next to the note only when the person may read it and it has no rules of its own (then the copy has the
   * same readers as the note); otherwise null, and the page saves the text in the person's own personal vault.
   */
  async conflictCopy(p: Principal, vaultId: string, path: string, content: string): Promise<StoredNote | null> {
    const store = this.vaults.store(vaultId);
    const orig = this.read(p, vaultId, normalizePath(path));
    if (!orig || orig.deleted || this.ownRules(vaultId, orig.id)) return null;
    for (const extra of [0, 1]) {
      const name = conflictName(orig.path, extra);
      if (!this.vaults.can(p, vaultId, name, 'append')) return null;
      if (store.get(name)) continue;
      const r = await store.put(name, content, null);
      if (r.ok) {
        this.emit(vaultId);
        return r.note;
      }
    }
    return null;
  }

  /** The three-way merge of a write based on `baseRev` onto the current note, or null when it does not merge. */
  private async mergeOnto(vaultId: string, cur: StoredNote, baseRev: number, theirs: string): Promise<string | null> {
    if (baseRev === cur.rev) return theirs;
    const base = (await this.vaults.store(vaultId).versionsById(cur.id)).find((v) => v.rev === baseRev);
    if (!base) return null;
    const m = merge3(base.content, cur.content, theirs);
    return m.ok ? m.text : null;
  }

  /** Adds text to the end of a note (creates it when missing). Needs 'append' only, never a base. */
  async append(p: Principal | null, vaultId: string, path: string, text: string): Promise<StoredNote> {
    const store = this.vaults.store(vaultId);
    for (let attempt = 0; attempt < 5; attempt++) {
      const cur = store.get(path);
      this.need(p, vaultId, cur?.path ?? normalizePath(path), 'append', cur?.id);
      if (!cur) this.noConflictName(vaultId, normalizePath(path));
      const content = cur ? `${cur.content}${cur.content.endsWith('\n') || cur.content === '' ? '' : '\n'}${text}` : text;
      const r = await store.put(path, content, cur ? cur.rev : null);
      if (r.ok) {
        this.emit(vaultId);
        return r.note;
      }
    }
    throw new VaultError('Conflict: the note keeps changing; try again');
  }

  /**
   * Tag Wrangler (6.5): renames `#from` (and every nested `#from/...`) to `#to` in all notes the person may read and
   * write. Notes the person can read but not write are counted as skipped; notes the person cannot read are neither
   * touched nor counted (no count oracle). `dry` only counts. `merge` says that `#to` exists already (for the person).
   */
  async renameTag(p: Principal, vaultId: string, from: string, to: string, dry: boolean): Promise<{ notes: number; updated: string[]; skipped: string[]; merge: boolean }> {
    const index = this.vaults.index(vaultId);
    const canRead = this.vaults.reader(p, vaultId);
    const paths = index.withTag(from, canRead);
    const merge = index.withTag(to, canRead).length > 0 && to.toLowerCase() !== from.toLowerCase();
    const updated: string[] = [];
    const skipped: string[] = [];
    const store = this.vaults.store(vaultId);
    for (const path of paths) {
      const n = store.get(path);
      if (!n || !this.vaults.can(p, vaultId, n.path, 'read', n.id)) continue;
      if (!this.vaults.can(p, vaultId, n.path, 'overwrite', n.id)) {
        skipped.push(n.path);
        continue;
      }
      if (dry) {
        updated.push(n.path);
        continue;
      }
      // A note that changes meanwhile (someone types) is read again once.
      let done = false;
      for (let attempt = 0; attempt < 2 && !done; attempt++) {
        const cur = store.get(path);
        if (!cur) break;
        const r = renameTag(cur.content, from, to);
        if (r.count === 0) break;
        const w = await this.write(p, vaultId, cur.path, r.text, cur.rev, 'reject');
        if (w.ok) {
          updated.push(cur.path);
          done = true;
        }
      }
      if (!done && !updated.includes(path)) skipped.push(path);
    }
    return { notes: paths.length, updated, skipped, merge };
  }

  /**
   * Note composer (6.5): appends the text of `from` to `into` (or puts it in front), points every link to `from` at
   * `into` (in notes the person may write; others are reported as skipped) and puts `from` into the trash. The front
   * matter of `from` is left out (its properties would break the target's block); its body is merged.
   */
  async merge(p: Principal, vaultId: string, from: string, into: string, at: 'end' | 'start'): Promise<{ ok: true; note: StoredNote; updated: string[]; skipped: string[] } | { ok: false; reason: 'conflict' | 'readers' }> {
    const store = this.vaults.store(vaultId);
    const index = this.vaults.index(vaultId);
    const src = this.read(p, vaultId, from);
    const dst = this.read(p, vaultId, into);
    if (!src || !dst) throw new VaultError6('not_found');
    if (src.id === dst.id) throw new VaultError6('invalid');
    this.need(p, vaultId, src.path, 'overwrite', src.id);
    this.need(p, vaultId, dst.path, 'overwrite', dst.id);
    // The text keeps its readers: it may only move into a note that nobody else reads (R65-4; review 6.5c R65C-2/3:
    // the readers are compared, with folder and note rules alike).
    if (!this.readersCovered(vaultId, src, dst)) return { ok: false, reason: 'readers' };
    const body = src.content.slice(parseFrontMatter(src.content).bodyStart).replace(/^\s*\n/, '');
    let text: string;
    if (at === 'start') {
      const fm = parseFrontMatter(dst.content);
      text = `${dst.content.slice(0, fm.bodyStart)}${body.replace(/\s*$/, '')}\n\n${dst.content.slice(fm.bodyStart)}`;
    } else text = `${dst.content.replace(/\s*$/, '')}\n\n${body}`;
    const sources = index.backlinks(src.id, () => true);
    const w = await this.write(p, vaultId, dst.path, text, dst.rev, 'reject');
    if (!w.ok) return { ok: false, reason: 'conflict' };
    // One step (review 6.5c, R65C-5): the source goes only as it was merged; changed meanwhile, it stays and the target
    // gets its old text back. Links are rewritten only after the source is gone.
    const gone = await store.delete(src.path, src.rev);
    if (!gone.ok) {
      await store.put(dst.path, dst.content, w.note.rev).catch(() => undefined);
      this.emit(vaultId);
      return { ok: false, reason: 'conflict' };
    }
    const { updated, skipped } = await this.relink(p, vaultId, sources, src.id, dst.path);
    this.emit(vaultId);
    return { ok: true, note: store.getById(dst.id) ?? w.note, updated, skipped };
  }

  /** The members of a vault as principals (rights of the people, not of a Claude key). */
  private people(vaultId: string): Principal[] {
    return this.vaults.members(vaultId).map((m) => ({ userId: m.userId, keyId: '', claude: false }));
  }

  /**
   * May text of `src` show up in `dst` (merge, extract)? Only when everybody who can read `dst` can read `src` too
   * (review 6.5c, R65C-2/3). `dst` may be a path without a note yet (folder rules only).
   */
  readersCovered(vaultId: string, src: { id: string; path: string }, dst: { id?: string; path: string }): boolean {
    return this.people(vaultId).every((u) => !this.vaults.can(u, vaultId, dst.path, 'read', dst.id) || this.vaults.can(u, vaultId, src.path, 'read', src.id));
  }

  /**
   * Points links to a note (that moved, or was merged into `toPath`) at its new place, in notes the person may write.
   * The new link text must be right for everybody who reads the linking note (review 6.5c, R65C-4): it resolves to the
   * target in each reader's own view, else it is the full path; when somebody who reads the linking note cannot read
   * the target, the link is left as it was (a name of a hidden note never goes into a note its hidden-from people
   * read) and the note counts as skipped.
   */
  private async relink(p: Principal | null, vaultId: string, sources: { id: string; links: { line: number; raw: string; kind: 'wiki' | 'markdown' | 'property'; embed: boolean }[] }[], skipId: string | null, toPath: string): Promise<{ updated: string[]; skipped: string[] }> {
    const store = this.vaults.store(vaultId);
    const index = this.vaults.index(vaultId);
    const updated: string[] = [];
    const skipped: string[] = [];
    const people = this.people(vaultId);
    const target = store.get(toPath);
    const views = new Map<string, (n: { id: string; path: string }) => boolean>();
    const viewOf = (u: Principal): ((n: { id: string; path: string }) => boolean) => {
      let v = views.get(u.userId);
      if (!v) {
        v = this.vaults.reader(u, vaultId);
        views.set(u.userId, v);
      }
      return v;
    };
    for (const s of sources) {
      const note = store.getById(s.id);
      if (!note || note.id === skipId) continue;
      // Links in notes the person may not even read are left alone and not counted (review 6.1, IR-8: no count oracle).
      if (p && !this.vaults.can(p, vaultId, note.path, 'overwrite', note.id)) {
        if (this.vaults.can(p, vaultId, note.path, 'read', note.id)) skipped.push(note.path);
        continue;
      }
      const readers = people.filter((u) => this.vaults.can(u, vaultId, note.path, 'read', note.id));
      if (target && readers.some((u) => !this.vaults.can(u, vaultId, target.path, 'read', target.id))) {
        skipped.push(note.path);
        continue;
      }
      const wiki = index.linkTextFor(toPath, note.path, readers.map(viewOf));
      const nextLink = (raw: string, kind: 'wiki' | 'markdown' | 'property'): string => {
        if (kind === 'markdown') {
          const hash = raw.indexOf('#');
          return encodeMdPath(toPath) + (hash >= 0 ? raw.slice(hash) : '');
        }
        const parts = splitLink(raw);
        return `${wiki}${parts.subpath}${parts.display !== null ? `|${parts.display}` : ''}`;
      };
      // 6.8: a Pinnwand points at files by their full vault path (file cards); only those fields change. Review 6.8c
      // (R68C-1): links in text cards count like links of a note, so they are rewritten in the card text as well.
      if (isPinnwandPath(note.path)) {
        let doc: CanvasDoc;
        try {
          doc = parsePinnwand(note.content);
        } catch {
          continue;
        }
        let n = 0;
        for (const l of s.links) n += renameFileRefs(doc, l.raw, toPath);
        const wanted = new Set(s.links.map((l) => `${l.kind}\u0000${l.raw}`));
        for (const c of textCards(doc)) {
          const m = extractMeta(c.text);
          const mine = [...m.links, ...m.embeds].filter((l) => wanted.has(`${l.kind}\u0000${l.raw}`));
          if (mine.length === 0) continue;
          const next = rewriteLinks(c.text, mine.map((l) => ({ line: l.line, raw: l.raw, kind: l.kind, embed: l.embed })), nextLink);
          if (next === c.text) continue;
          c.item.fields = c.item.fields.map(([k, v]) => [k, k === 'text' ? next : v]);
          n++;
        }
        if (n === 0) continue;
        const r = await store.put(note.path, serializePinnwand(doc), note.rev);
        if (r.ok) updated.push(note.path);
        else skipped.push(note.path);
        continue;
      }
      const next = rewriteLinks(note.content, s.links.map((l) => ({ line: l.line, raw: l.raw, kind: l.kind, embed: l.embed })), nextLink);
      if (next === note.content) continue;
      const r = await store.put(note.path, next, note.rev);
      if (r.ok) updated.push(note.path);
      else skipped.push(note.path);
    }
    return { updated, skipped };
  }

  /**
   * Note composer, "extract selection" (6.6, review 6.5c R65C-3b): puts `text`, which must stand in the source note,
   * into an existing note (`into`, at its end or start) or into a new note at `newPath`, with the same readers check as
   * merge. The page replaces the selection in its editor (the live document) after this succeeded.
   */
  async extract(p: Principal, vaultId: string, fromId: string, text: string, target: { into: string } | { newPath: string; content: string }, at: 'end' | 'start'): Promise<{ ok: true; note: StoredNote } | { ok: false; reason: 'conflict' | 'readers' | 'not_in_source' }> {
    const src = this.readById(p, vaultId, fromId);
    if (!src) throw new VaultError6('not_found');
    if (!text || !src.content.includes(text)) return { ok: false, reason: 'not_in_source' };
    if ('into' in target) {
      const dst = this.readById(p, vaultId, target.into);
      if (!dst || dst.id === src.id) throw new VaultError6('not_found');
      this.need(p, vaultId, dst.path, 'overwrite', dst.id);
      if (!this.readersCovered(vaultId, src, dst)) return { ok: false, reason: 'readers' };
      let next: string;
      if (at === 'start') {
        const fm = parseFrontMatter(dst.content);
        next = `${dst.content.slice(0, fm.bodyStart)}${text}\n\n${dst.content.slice(fm.bodyStart)}`;
      } else next = `${dst.content.replace(/\s*$/, '')}\n\n${text}`;
      const w = await this.write(p, vaultId, dst.path, next, dst.rev, 'merge');
      return w.ok ? { ok: true, note: w.note } : { ok: false, reason: 'conflict' };
    }
    const path = normalizePath(target.newPath);
    if (!this.readersCovered(vaultId, src, { path })) return { ok: false, reason: 'readers' };
    if (!target.content.includes(text)) return { ok: false, reason: 'not_in_source' };
    const w = await this.write(p, vaultId, path, target.content, null, 'reject');
    return w.ok ? { ok: true, note: w.note } : { ok: false, reason: 'conflict' };
  }

  /** Creations waiting per vault and path (lower case): one `ensure` of a path at a time (6.6). */
  private readonly ensuring = new Map<string, Promise<unknown>>();

  /**
   * Creates a note only when there is none at the path, idempotently (6.6: daily notes, `/daily` links). Two devices
   * that open today's daily note at the same moment get one note: the calls for a path run one after the other (a lock
   * per vault and path, also across case), and the second one finds the first one's note and gets it back unchanged
   * (`created: false`); its own text is dropped. A note at the path the person may not read answers like a taken name
   * (null), so nothing about it shows. The live content then goes through Yjs as for any note.
   *
   * Review 6.6c (R66C-1): the right to create at the path is checked first, before anything is looked up, so for
   * someone who may not create there (a reader, a read-only folder, a read-only Claude key) a hidden note and a free
   * name answer the same 403 as `PUT /notes`. A case twin of a hidden note is never created; that answers 403 as well.
   */
  async ensure(p: Principal, vaultId: string, path: string, content: string): Promise<{ created: boolean; note: StoredNote } | null> {
    const clean = normalizePath(path);
    const lower = clean.toLowerCase();
    const key = `${vaultId}:${lower}`;
    const prev = this.ensuring.get(key) ?? Promise.resolve();
    const run = prev.then(async () => {
      this.need(p, vaultId, clean, 'append');
      const store = this.vaults.store(vaultId);
      const cur = store.get(clean);
      // A hidden note at the exact path: answered like a taken name, as `PUT /notes` does for someone who may create.
      if (cur && !cur.deleted && !this.vaults.can(p, vaultId, cur.path, 'read', cur.id)) return null;
      // The same name in another case counts as the same note (as on Windows and macOS), among the notes the person sees.
      const same = cur && !cur.deleted ? cur : this.list(p, vaultId).find((n) => !n.deleted && n.path.toLowerCase() === lower);
      if (same) return { created: false, note: same };
      // Not next to a hidden note of the same name in another case (review 6.6, O-4: the two would collide in an export
      // on Windows or macOS); answered like any path the person may not create at.
      if (store.list().some((n) => !n.deleted && n.path.toLowerCase() === lower)) throw new VaultError6('forbidden');
      const r = await this.write(p, vaultId, clean, content, null, 'reject');
      if (r.ok) return { created: true, note: r.note };
      const again = this.read(p, vaultId, clean);
      return again && !again.deleted ? { created: false, note: again } : null;
    });
    const tail = run.catch(() => undefined);
    this.ensuring.set(key, tail);
    void tail.then(() => {
      if (this.ensuring.get(key) === tail) this.ensuring.delete(key);
    });
    return run;
  }

  async remove(p: Principal | null, vaultId: string, path: string, base: BaseRev): Promise<NoteWrite> {
    const store = this.vaults.store(vaultId);
    const cur = store.get(path);
    if (cur) this.need(p, vaultId, cur.path, 'overwrite', cur.id);
    else this.need(p, vaultId, normalizePath(path), 'overwrite');
    const r = await store.delete(path, base);
    if (r.ok) this.emit(vaultId);
    return r.ok ? { ok: true, note: r.note } : { ok: false, reason: 'conflict', current: r.current };
  }

  /**
   * The versions of a note the person may see. Review 6.5c (R65C-1): only versions whose recorded path the person can
   * read now (with the note's id), so a draft written in a folder hidden from them, or the old name there, never shows
   * in file recovery. The history of rules is not kept: a note-level rule that was removed opens all its versions.
   */
  async versions(p: Principal | null, vaultId: string, path: string): Promise<NoteRecord[]> {
    const store = this.vaults.store(vaultId);
    const cur = store.get(path);
    const trashed = cur ? null : (await store.trash()).find((t) => t.path === normalizePath(path));
    const id = cur?.id ?? trashed?.id;
    this.need(p, vaultId, normalizePath(path), 'read', id);
    const all = await store.versions(path);
    return p ? all.filter((v) => this.vaults.can(p, vaultId, normalizePath(v.path), 'read', id)) : all;
  }

  async restore(p: Principal | null, vaultId: string, path: string, rev: number): Promise<NoteWrite> {
    const store = this.vaults.store(vaultId);
    const cur = store.get(path);
    const trashed = cur ? null : (await store.trash()).find((t) => t.path === normalizePath(path));
    this.need(p, vaultId, normalizePath(path), cur ? 'overwrite' : 'append', cur?.id ?? trashed?.id);
    // Only a version the person may see (R65C-1); any other is "not there".
    if (!(await this.versions(p, vaultId, path)).some((v) => v.rev === rev)) throw new VaultError('version not found');
    const r = await store.restore(path, rev);
    if (r.ok) this.emit(vaultId);
    return r.ok ? { ok: true, note: r.note } : { ok: false, reason: 'conflict', current: r.current };
  }

  async trash(p: Principal | null, vaultId: string): Promise<{ path: string; deletedAt: string; lastRev: number }[]> {
    const all = await this.vaults.store(vaultId).trash();
    return all.filter((t) => !p || this.vaults.can(p, vaultId, t.path, 'read', t.id)).map(({ path, deletedAt, lastRev }) => ({ path, deletedAt, lastRev }));
  }

  /** Erases a note with all its versions (trash emptied, right to erasure). */
  async purge(p: Principal | null, vaultId: string, path: string): Promise<boolean> {
    const store = this.vaults.store(vaultId);
    const cur = store.get(path);
    const trashed = cur ? null : (await store.trash()).find((t) => t.path === normalizePath(path));
    this.need(p, vaultId, normalizePath(path), 'overwrite', cur?.id ?? trashed?.id);
    const done = await store.purge(path);
    if (done) {
      // The real-time state goes too, also of a note that was in the trash (6.2).
      const id = cur?.id ?? trashed?.id;
      if (id) await this.vaults.crdt(vaultId).remove(id);
      this.emit(vaultId);
    }
    return done;
  }

  /**
   * Renames or moves a note and updates the links to it in the other notes of the vault, in the backend (Obsidian's
   * "automatically update internal links"). Links are only changed in notes the person may write; the others are
   * reported as skipped. Every changed note keeps its old text as a version.
   */
  async move(p: Principal | null, vaultId: string, from: string, to: string, base: BaseRev): Promise<{ ok: true; note: StoredNote; updated: string[]; skipped: string[] } | { ok: false; reason: 'conflict'; current: StoredNote | null }> {
    const store = this.vaults.store(vaultId);
    const index = this.vaults.index(vaultId);
    const cur = store.get(from);
    if (!cur || (p && !this.vaults.can(p, vaultId, cur.path, 'read', cur.id))) throw new VaultError6('not_found');
    this.need(p, vaultId, cur.path, 'overwrite', cur.id);
    const target = normalizePath(to);
    const there = store.get(target);
    if (there && p && !this.vaults.can(p, vaultId, there.path, 'read', there.id)) throw new VaultError6('not_found');
    this.need(p, vaultId, target, 'append');
    this.noConflictName(vaultId, target);
    const sources = index.backlinks(cur.id, () => true);
    const r = await store.move(from, target, base);
    if (!r.ok) return { ok: false, reason: 'conflict', current: r.current };
    const { updated, skipped } = await this.relink(p, vaultId, sources, null, r.note.path);
    this.emit(vaultId);
    return { ok: true, note: r.note, updated, skipped };
  }

  /**
   * Review 8.2 (C5): renames or moves a whole folder in one call: every note in it the person may read moves (with the
   * links to it), and the folder rules of Claude connections and people go with the folder. All rights and names are
   * checked before anything moves. The rules are copied first and the old ones removed only when the old folder is
   * empty, so a move that stops half-way leaves no note without its rule. Notes the person may not read stay where
   * they are (and keep the old rules).
   */
  async moveFolder(p: Principal | null, vaultId: string, fromRaw: string, toRaw: string): Promise<{ moved: number; hidden: number; failed: string[] }> {
    const from = cleanFolder(fromRaw);
    const to = cleanFolder(toRaw);
    if (!from || !to || from === to || inFolder(to, from)) throw new VaultError6('invalid');
    const store = this.vaults.store(vaultId);
    const all = store.list().filter((n) => inFolder(n.path, from));
    const mine = all.filter((n) => !p || this.vaults.can(p, vaultId, n.path, 'read', n.id));
    if (mine.length === 0) throw new VaultError6('not_found');
    const plan = mine.map((n) => ({ n, target: to + n.path.slice(from.length) }));
    for (const { n, target } of plan) {
      this.need(p, vaultId, n.path, 'overwrite', n.id);
      this.need(p, vaultId, target, 'append');
      if (store.get(target)) throw new VaultError6('exists');
      this.noConflictName(vaultId, target);
    }
    // A Claude connection that moves is no mover of its own: its rules stay capped like everybody else's.
    await this.vaults.copyRulesForFolderMove(vaultId, from, to, p && !p.claude ? p.userId : undefined);
    const failed: string[] = [];
    let moved = 0;
    for (const { n, target } of plan) {
      try {
        const r = await this.move(p, vaultId, n.path, target, 'any');
        if (r.ok) moved++;
        else failed.push(n.path);
      } catch {
        failed.push(n.path);
      }
    }
    await this.vaults.dropRulesOfFolder(vaultId, from);
    return { moved, hidden: all.length - mine.length, failed };
  }
}

/** Replaces the given links (by line and raw text) in a note's text. Property links sit in the front matter lines. */
export function rewriteLinks(text: string, links: { line: number; raw: string; kind: 'wiki' | 'markdown' | 'property'; embed: boolean }[], next: (raw: string, kind: 'wiki' | 'markdown' | 'property') => string): string {
  const lines = text.split('\n');
  for (const l of links) {
    // Property links carry no line of their own: they sit somewhere in the front matter.
    const at = l.kind === 'property' ? lines.findIndex((x) => x.includes(`[[${l.raw}]]`)) : l.line;
    const line = lines[at];
    if (line === undefined) continue;
    if (l.kind === 'markdown') {
      const hash = l.raw.indexOf('#');
      const pathPart = hash >= 0 ? l.raw.slice(0, hash) : l.raw;
      const rest = hash >= 0 ? l.raw.slice(hash) : '';
      const enc = [l.raw, encodeMdPath(pathPart) + rest, `<${l.raw}>`];
      let out = line;
      for (const form of enc) {
        const i = out.indexOf(`](${form}`);
        if (i >= 0) {
          out = `${out.slice(0, i)}](${next(l.raw, 'markdown')}${out.slice(i + 2 + form.length)}`;
          break;
        }
      }
      lines[at] = out;
      continue;
    }
    const replacement = `[[${next(l.raw, l.kind)}]]`;
    const i = line.indexOf(`[[${l.raw}]]`);
    if (i >= 0) lines[at] = line.slice(0, i) + replacement + line.slice(i + l.raw.length + 4);
  }
  return lines.join('\n');
}

const encodeMdPath = (p: string): string => p.split('/').map((s) => encodeURIComponent(s)).join('/');

export function conflictName(path: string, extra: number): string {
  const d = new Date();
  const p2 = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}-${p2(d.getMinutes())}${extra ? `-${p2(d.getSeconds())}` : ''}`;
  return `${path.replace(/\.md$/, '')} (Konflikt ${stamp}).md`;
}
