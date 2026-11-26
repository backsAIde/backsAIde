import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';
import { syncDir, writeDurable } from './durable.js';
import { VaultError, normalizePath, type BaseRev, type NoteRecord } from '../vault/vault.js';

/**
 * Encrypted note store of one vault (6.0). Like the 5.x store (`vault/vault.ts`) it has a change counter per vault,
 * tombstones, versions and a trash, but every note has a stable id: the file on disk is named by a keyed hash of the
 * id, so renaming changes one record and the versions stay with the note. A rename leaves a tombstone on the old path,
 * so clients that track notes by path (REST v2, the change feed) see "old path deleted, new path created".
 *
 * The record keeps an optional slot for the real-time state of 6.2 (`crdt`, see storage/crdt.ts): the Markdown text
 * stays the truth that index, search, versions, export and Claude read; a write of plain text marks a stored CRDT
 * state as outdated (`crdtRev` no longer equals `rev`), so 6.2 rebuilds it from the text instead of trusting it.
 */

export interface StoredNote extends NoteRecord {
  id: string;
  createdAt: string;
  /** Revision the CRDT state of this note belongs to (6.2). Missing: no CRDT state yet. */
  crdtRev?: number;
  /** Tombstones of a move or a purge: the id of the note that was at this path, so its rights still decide who sees it. */
  of?: string;
}

export type StoreWrite = { ok: true; note: StoredNote } | { ok: false; reason: 'conflict'; current: StoredNote | null };

const MAX_CONTENT = 5 * 1024 * 1024;
const MAX_VERSIONS = 50;
const ID = /^[0-9a-f]{16}$/;
/** How many note files `open` reads at the same time. */
const OPEN_PARALLEL = 32;

export const newNoteId = (): string => randomBytes(8).toString('hex');

export class NoteStore {
  private readonly byId = new Map<string, StoredNote>();
  /** Path to the record that owns it: the live note, else the newest tombstone. */
  private readonly byPath = new Map<string, string>();
  private seq = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<(n: StoredNote, previousPath: string | null) => void>();

  private constructor(
    private readonly dir: string,
    private key: Buffer,
  ) {}

  static async open(dir: string, key: Buffer): Promise<NoteStore> {
    const s = new NoteStore(dir, key);
    await mkdir(dir, { recursive: true });
    // 7.4.5: the files are read OPEN_PARALLEL at a time (one after another took 22 s for 10 000 notes). The records are
    // kept in the sorted order of the file names, whatever order the reads finish in, so the store (and which record
    // claims a path in the rare case of two) never depends on timing or on the order the file system lists the files.
    const files = (await readdir(dir)).filter((f) => f.endsWith('.bin')).sort();
    const recs = new Array<StoredNote>(files.length);
    let next = 0;
    let failed = false;
    const worker = async (): Promise<void> => {
      while (!failed && next < files.length) {
        const i = next++;
        const f = files[i] as string;
        try {
          recs[i] = s.parse(f, await readFile(join(dir, f)));
        } catch (e) {
          failed = true;
          throw e;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(OPEN_PARALLEL, files.length) }, worker));
    for (const rec of recs) {
      s.byId.set(rec.id, rec);
      s.seq = Math.max(s.seq, rec.rev);
    }
    for (const rec of s.byId.values()) s.claimPath(rec);
    return s;
  }

  /** Called after every committed change (the index listens). `previousPath` is set for renames. */
  onCommit(fn: (n: StoredNote, previousPath: string | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get revision(): number {
    return this.seq;
  }

  get(path: string): StoredNote | null {
    const id = this.byPath.get(normalizePath(path));
    const n = id ? this.byId.get(id) : undefined;
    return n && !n.deleted ? n : null;
  }

  getById(id: string): StoredNote | null {
    const n = this.byId.get(id);
    return n && !n.deleted ? n : null;
  }

  /** Live notes (no tombstones), sorted by path. */
  list(): StoredNote[] {
    return [...this.byId.values()].filter((n) => !n.deleted).sort((a, b) => a.path.localeCompare(b.path));
  }

  /** All changes after `since`, including tombstones, oldest first. */
  changes(since: number): StoredNote[] {
    return [...this.byId.values()].filter((n) => n.rev > since).sort((a, b) => a.rev - b.rev);
  }

  /**
   * Writes a note. A new note on a path that only holds a tombstone gets a new id (6.1, review finding 1): rights on
   * the old note's id, and its versions, must not pass to new content. Only `restore` (`keepId`) brings it back.
   * `version` false: the text before is not kept as a version (live writes of an open note between pauses, 6.2).
   */
  put(path: string, content: string, base: BaseRev, keepId = false, version = true): Promise<StoreWrite> {
    return this.serial(async () => {
      const p = normalizePath(path);
      if (Buffer.byteLength(content) > MAX_CONTENT) throw new VaultError('note too large');
      const cur = this.recordAt(p);
      if (!baseMatches(cur, base)) return { ok: false, reason: 'conflict', current: cur && !cur.deleted ? cur : null };
      // Only a restore brings a deleted note back under its id; a tombstone of a move or purge never gives its id away.
      const id = cur && (!cur.deleted || (keepId && cur.of === undefined)) ? cur.id : newNoteId();
      return { ok: true, note: await this.commit({ id, path: p, content, deleted: false, createdAt: cur && cur.id === id ? cur.createdAt : new Date().toISOString() }, cur && cur.id === id ? cur : null, null, version) };
    });
  }

  delete(path: string, base: BaseRev): Promise<StoreWrite> {
    return this.serial(async () => {
      const p = normalizePath(path);
      const cur = this.recordAt(p);
      if (!cur) return { ok: true, note: await this.commit({ id: newNoteId(), path: p, content: '', deleted: true, createdAt: new Date().toISOString() }, null, null) };
      if (cur.deleted) return { ok: true, note: cur };
      if (!baseMatches(cur, base)) return { ok: false, reason: 'conflict', current: cur };
      return { ok: true, note: await this.commit({ ...cur, content: '', deleted: true }, cur, null) };
    });
  }

  /**
   * Moves a note to a new path, keeping its id, text and versions. The old path gets a tombstone. Fails with a
   * conflict when the target is a live note or the note changed (base).
   */
  move(from: string, to: string, base: BaseRev): Promise<StoreWrite> {
    return this.serial(async () => {
      const a = normalizePath(from);
      const b = normalizePath(to);
      const cur = this.recordAt(a);
      if (!cur || cur.deleted) throw new VaultError('note not found');
      if (!baseMatches(cur, base)) return { ok: false, reason: 'conflict', current: cur };
      if (a === b) return { ok: true, note: cur };
      const target = this.recordAt(b);
      if (target && !target.deleted) return { ok: false, reason: 'conflict', current: target };
      const moved = await this.commit({ ...cur, path: b }, cur, a);
      // The tombstone on the old path, so clients that go by path drop it.
      await this.commit({ id: newNoteId(), path: a, content: '', deleted: true, createdAt: moved.createdAt, of: cur.id }, null, null, false);
      return { ok: true, note: moved };
    });
  }

  /** Older versions of a note, newest first. Deleted notes keep theirs (trash). */
  async versions(path: string): Promise<NoteRecord[]> {
    const id = this.byPath.get(normalizePath(path));
    return id ? this.versionsById(id) : [];
  }

  async versionsById(id: string): Promise<NoteRecord[]> {
    if (!ID.test(id)) return [];
    const file = this.fileOf(id);
    const dir = join(this.dir, 'hist', file.slice(0, -4));
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return [];
    }
    const out: NoteRecord[] = [];
    for (const f of names.filter((x) => x.endsWith('.bin'))) {
      const rec: unknown = JSON.parse(decrypt(this.key, await readFile(join(dir, f)), histAad(file, f)).toString('utf8'));
      if (!isRecord(rec)) throw new CryptoError('version file is damaged');
      out.push({ path: rec.path, content: rec.content, rev: rec.rev, updatedAt: rec.updatedAt, deleted: rec.deleted });
    }
    return out.sort((a, b) => b.rev - a.rev);
  }

  /** Deleted notes that can still be restored, with the time of deletion. */
  async trash(): Promise<{ path: string; deletedAt: string; lastRev: number; id: string }[]> {
    const out: { path: string; deletedAt: string; lastRev: number; id: string }[] = [];
    for (const n of this.byId.values()) {
      if (!n.deleted || this.byPath.get(n.path) !== n.id) continue;
      const last = (await this.versionsById(n.id))[0];
      if (last) out.push({ path: n.path, deletedAt: n.updatedAt, lastRev: last.rev, id: n.id });
    }
    return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  /** Brings back an older version (or a trashed note) as a new revision. */
  async restore(path: string, versionRev: number): Promise<StoreWrite> {
    const v = (await this.versions(path)).find((x) => x.rev === versionRev);
    if (!v) throw new VaultError('version not found');
    const cur = this.get(path);
    return this.put(path, v.content, cur ? cur.rev : null, true);
  }

  /**
   * Removes a note for good: record, tombstone and every version (data subject right to erasure, emptying the trash).
   * The path is left free, without tombstone; clients that go by path still learn of it, because a fresh tombstone
   * without content or versions is written in its place.
   */
  purge(path: string): Promise<boolean> {
    return this.serial(async () => {
      const p = normalizePath(path);
      const ids = [...this.byId.values()].filter((n) => n.path === p).map((n) => n.id);
      if (ids.length === 0) return false;
      const holder = this.byPath.get(p) ?? ids[ids.length - 1];
      for (const id of ids) {
        const file = this.fileOf(id);
        await rm(join(this.dir, 'hist', file.slice(0, -4)), { recursive: true, force: true });
        await rm(join(this.dir, file), { force: true });
        this.byId.delete(id);
      }
      this.byPath.delete(p);
      await this.commit({ id: newNoteId(), path: p, content: '', deleted: true, createdAt: new Date().toISOString(), ...(holder ? { of: holder } : {}) }, null, null, false);
      return true;
    });
  }

  /**
   * Encrypts the whole store anew with `newKey` (a member left the vault, review 6.0 finding 4). All records and
   * versions are written to `<dir>.new` first; `commit` then records the new key (in the directory, with the old one
   * kept as a marker until the swap is done), and only then the new folder replaces the old one. Writes wait meanwhile.
   * The CRDT state of 6.2 is not carried over: it is rebuilt from the text, which stays the truth.
   */
  rekey(newKey: Buffer, commit: () => Promise<void>): Promise<void> {
    return this.serial(async () => {
      const next = `${this.dir}.new`;
      await rm(next, { recursive: true, force: true });
      await mkdir(next, { recursive: true });
      const fileNew = (id: string): string => `${createHmac('sha256', newKey).update(`note:${id}`).digest('hex')}.bin`;
      const moved: StoredNote[] = [];
      for (const rec of this.byId.values()) {
        const oldFile = this.fileOf(rec.id);
        const nf = fileNew(rec.id);
        const { crdtRev: _drop, ...plain } = rec;
        void _drop;
        moved.push(plain);
        await writeDurable(join(next, nf), encrypt(newKey, Buffer.from(JSON.stringify(plain)), Buffer.from(nf)));
        const hd = join(this.dir, 'hist', oldFile.slice(0, -4));
        const names = await readdir(hd).catch(() => [] as string[]);
        if (names.length === 0) continue;
        const nd = join(next, 'hist', nf.slice(0, -4));
        await mkdir(nd, { recursive: true });
        for (const f of names.filter((x) => x.endsWith('.bin'))) {
          const clear = decrypt(this.key, await readFile(join(hd, f)), histAad(oldFile, f));
          await writeDurable(join(nd, f), encrypt(newKey, clear, histAad(nf, f)));
        }
        await syncDir(nd);
      }
      // Everything is on the disk before the new key is recorded (a power cut must not leave a key without its files).
      await syncDir(join(next, 'hist'));
      await syncDir(next);
      await commit();
      await NoteStore.finishRekey(this.dir);
      this.key = newKey;
      for (const rec of moved) this.byId.set(rec.id, rec);
    });
  }

  /** Puts a complete `<dir>.new` in place (also the recovery after a crash once the new key was recorded). */
  static async finishRekey(dir: string): Promise<void> {
    const next = `${dir}.new`;
    const old = `${dir}.old`;
    const haveNext = await readdir(next).then(() => true, () => false);
    if (haveNext) {
      await rm(old, { recursive: true, force: true });
      await rename(dir, old).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e;
      });
      await rename(next, dir);
    }
    await rm(old, { recursive: true, force: true });
  }

  /** Runs `fn` while no write of this store is in progress and holds new writes until it is done (used by the backup). */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.serial(fn);
  }

  /** Every attachment hash any version of any note mentions (live notes are read from memory). */
  async referencedInHistory(): Promise<Set<string>> {
    const out = new Set<string>();
    const scan = (t: string): void => {
      for (const m of t.matchAll(/bsa:([0-9a-f]{64})/g)) out.add(m[1] ?? '');
    };
    for (const n of this.byId.values()) {
      scan(n.content);
      for (const v of await this.versionsById(n.id)) scan(v.content);
    }
    return out;
  }

  private recordAt(path: string): StoredNote | null {
    const id = this.byPath.get(path);
    return id ? (this.byId.get(id) ?? null) : null;
  }

  private claimPath(rec: StoredNote): void {
    const holder = this.recordAt(rec.path);
    // The live note owns its path; among tombstones the newest one does.
    if (!holder || (holder.deleted && (!rec.deleted || rec.rev > holder.rev))) this.byPath.set(rec.path, rec.id);
  }

  private async commit(n: { id: string; path: string; content: string; deleted: boolean; createdAt: string; crdtRev?: number; of?: string }, prev: StoredNote | null, movedFrom: string | null, version = true): Promise<StoredNote> {
    const rec: StoredNote = { id: n.id, path: n.path, content: n.content, deleted: n.deleted, createdAt: n.createdAt, rev: this.seq + 1, updatedAt: new Date().toISOString(), ...(n.deleted && n.of !== undefined ? { of: n.of } : {}) };
    // A rename keeps the CRDT state valid (the text did not change); any other write makes it outdated.
    if (movedFrom !== null && prev?.crdtRev === prev?.rev && prev?.crdtRev !== undefined) rec.crdtRev = rec.rev;
    const file = this.fileOf(rec.id);
    if (version && prev && !prev.deleted && movedFrom === null) await this.saveVersion(file, prev);
    const blob = encrypt(this.key, Buffer.from(JSON.stringify(rec)), Buffer.from(file));
    const tmp = join(this.dir, `${file}.tmp`);
    await writeFile(tmp, blob, { mode: 0o600 });
    await rename(tmp, join(this.dir, file));
    this.seq = rec.rev;
    this.byId.set(rec.id, rec);
    if (movedFrom !== null && this.byPath.get(movedFrom) === rec.id) this.byPath.delete(movedFrom);
    this.byPath.set(rec.path, rec.id);
    for (const fn of this.listeners) fn(rec, movedFrom);
    return rec;
  }

  private async saveVersion(file: string, rec: StoredNote): Promise<void> {
    const dir = join(this.dir, 'hist', file.slice(0, -4));
    await mkdir(dir, { recursive: true });
    const name = `${String(rec.rev).padStart(12, '0')}.bin`;
    await writeFile(join(dir, name), encrypt(this.key, Buffer.from(JSON.stringify(rec)), histAad(file, name)), { mode: 0o600 });
    const all = (await readdir(dir)).filter((x) => x.endsWith('.bin')).sort();
    for (const old of all.slice(0, Math.max(0, all.length - MAX_VERSIONS))) await rm(join(dir, old));
  }

  /** Writes a version record as it is (the migration carries the 5.x versions over). */
  async importVersion(id: string, rec: NoteRecord): Promise<void> {
    await this.serial(() => this.saveVersion(this.fileOf(id), { ...rec, id, createdAt: rec.updatedAt }));
  }

  /** Writes a record as it is, revision included (migration only, into an empty store). */
  async importRecord(rec: StoredNote): Promise<void> {
    await this.serial(async () => {
      const file = this.fileOf(rec.id);
      await writeFile(join(this.dir, file), encrypt(this.key, Buffer.from(JSON.stringify(rec)), Buffer.from(file)), { mode: 0o600 });
      this.byId.set(rec.id, rec);
      this.seq = Math.max(this.seq, rec.rev);
      this.claimPath(rec);
    });
  }

  private parse(file: string, blob: Buffer): StoredNote {
    const rec: unknown = JSON.parse(decrypt(this.key, blob, Buffer.from(file)).toString('utf8'));
    if (!isStored(rec) || this.fileOf(rec.id) !== file) throw new CryptoError(`note file ${file} does not match its content`);
    return rec;
  }

  fileOf(id: string): string {
    return `${createHmac('sha256', this.key).update(`note:${id}`).digest('hex')}.bin`;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

function baseMatches(cur: StoredNote | null, base: BaseRev): boolean {
  if (base === 'any') return true;
  if (base === null) return cur === null || cur.deleted;
  return cur !== null && !cur.deleted && cur.rev === base;
}

function histAad(file: string, name: string): Buffer {
  return Buffer.from(`hist:${file}:${name}`);
}

function isRecord(x: unknown): x is NoteRecord {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  return typeof o.path === 'string' && typeof o.content === 'string' && typeof o.rev === 'number' && typeof o.updatedAt === 'string' && typeof o.deleted === 'boolean';
}

function isStored(x: unknown): x is StoredNote {
  if (!isRecord(x)) return false;
  const o = x as unknown as Record<string, unknown>;
  return typeof o.id === 'string' && ID.test(o.id) && typeof o.createdAt === 'string' && (o.crdtRev === undefined || typeof o.crdtRev === 'number') && (o.of === undefined || (typeof o.of === 'string' && ID.test(o.of)));
}
