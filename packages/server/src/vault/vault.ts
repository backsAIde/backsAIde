import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';

/**
 * Encrypted note store with a global change counter.
 * Every write or delete gets the next revision number (`rev`), so clients can ask
 * "what changed since N" and deletions are kept as tombstones.
 */

export interface NoteRecord {
  path: string;
  content: string;
  /** Global revision of the last change to this note. */
  rev: number;
  updatedAt: string;
  deleted: boolean;
}

export type WriteResult = { ok: true; note: NoteRecord } | { ok: false; reason: 'conflict'; current: NoteRecord | null };

/** `null` = the note must not exist yet. `'any'` = overwrite without a check (server-internal use only). */
export type BaseRev = number | null | 'any';

export class VaultError extends Error {}

const MAX_PATH = 300;
const MAX_CONTENT = 5 * 1024 * 1024;
const MAX_VERSIONS = 50;
const FORBIDDEN_CHARS = /[\u0000\\]/;
const DRIVE_PREFIX = /^[a-zA-Z]:/;

export function normalizePath(raw: string): string {
  const p = raw.normalize('NFC');
  if (p.length === 0 || p.length > MAX_PATH) throw new VaultError('invalid path length');
  if (FORBIDDEN_CHARS.test(p) || p.startsWith('/') || DRIVE_PREFIX.test(p)) throw new VaultError('invalid path');
  if (p.split('/').some((s) => s === '' || s === '.' || s === '..')) throw new VaultError('invalid path segment');
  return p;
}

export class Vault {
  private readonly notes = new Map<string, NoteRecord>();
  private seq = 0;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly dir: string,
    private readonly key: Buffer,
  ) {}

  static async open(dir: string, key: Buffer): Promise<Vault> {
    const v = new Vault(dir, key);
    await mkdir(dir, { recursive: true });
    for (const f of await readdir(dir)) {
      if (!f.endsWith('.bin')) continue;
      const rec = v.parse(f, await readFile(join(dir, f)));
      v.notes.set(rec.path, rec);
      v.seq = Math.max(v.seq, rec.rev);
    }
    return v;
  }

  get revision(): number {
    return this.seq;
  }

  get(path: string): NoteRecord | null {
    const n = this.notes.get(normalizePath(path));
    return n && !n.deleted ? n : null;
  }

  /** Live notes (no tombstones), sorted by path. */
  list(): NoteRecord[] {
    return [...this.notes.values()].filter((n) => !n.deleted).sort((a, b) => a.path.localeCompare(b.path));
  }

  /** All changes after `since`, including tombstones, oldest first. */
  changes(since: number): NoteRecord[] {
    return [...this.notes.values()].filter((n) => n.rev > since).sort((a, b) => a.rev - b.rev);
  }

  put(path: string, content: string, base: BaseRev): Promise<WriteResult> {
    return this.serial(async () => {
      const p = normalizePath(path);
      if (Buffer.byteLength(content) > MAX_CONTENT) throw new VaultError('note too large');
      const cur = this.notes.get(p) ?? null;
      if (!this.baseMatches(cur, base)) return { ok: false, reason: 'conflict', current: cur && !cur.deleted ? cur : null };
      return { ok: true, note: await this.commit({ path: p, content, deleted: false }) };
    });
  }

  delete(path: string, base: BaseRev): Promise<WriteResult> {
    return this.serial(async () => {
      const p = normalizePath(path);
      const cur = this.notes.get(p) ?? null;
      if (!cur || cur.deleted) return { ok: true, note: cur ?? (await this.commit({ path: p, content: '', deleted: true })) };
      if (!this.baseMatches(cur, base)) return { ok: false, reason: 'conflict', current: cur };
      return { ok: true, note: await this.commit({ path: p, content: '', deleted: true }) };
    });
  }

  private baseMatches(cur: NoteRecord | null, base: BaseRev): boolean {
    if (base === 'any') return true;
    if (base === null) return cur === null || cur.deleted;
    return cur !== null && !cur.deleted && cur.rev === base;
  }

  private async commit(n: { path: string; content: string; deleted: boolean }): Promise<NoteRecord> {
    const rec: NoteRecord = { ...n, rev: this.seq + 1, updatedAt: new Date().toISOString() };
    const file = fileName(rec.path);
    const prev = this.notes.get(rec.path);
    if (prev && !prev.deleted) await this.saveVersion(file, prev);
    const blob = encrypt(this.key, Buffer.from(JSON.stringify(rec)), Buffer.from(file));
    const tmp = join(this.dir, `${file}.tmp`);
    await writeFile(tmp, blob, { mode: 0o600 });
    await rename(tmp, join(this.dir, file));
    this.seq = rec.rev;
    this.notes.set(rec.path, rec);
    return rec;
  }

  /** Older versions of a note, newest first. Deleted notes keep theirs (trash). */
  async versions(path: string): Promise<NoteRecord[]> {
    const file = fileName(normalizePath(path));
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
      out.push(rec);
    }
    return out.sort((a, b) => b.rev - a.rev);
  }

  /** Deleted notes that can still be restored, with the time of deletion. */
  async trash(): Promise<{ path: string; deletedAt: string; lastRev: number }[]> {
    const out: { path: string; deletedAt: string; lastRev: number }[] = [];
    for (const n of this.notes.values()) {
      if (!n.deleted) continue;
      const last = (await this.versions(n.path))[0];
      if (last) out.push({ path: n.path, deletedAt: n.updatedAt, lastRev: last.rev });
    }
    return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }

  /** Brings back an older version (or a trashed note) as a new revision. */
  async restore(path: string, versionRev: number): Promise<WriteResult> {
    const v = (await this.versions(path)).find((x) => x.rev === versionRev);
    if (!v) throw new VaultError('version not found');
    const cur = this.notes.get(normalizePath(path));
    return this.put(path, v.content, cur && !cur.deleted ? cur.rev : null);
  }

  private async saveVersion(file: string, rec: NoteRecord): Promise<void> {
    const dir = join(this.dir, 'hist', file.slice(0, -4));
    await mkdir(dir, { recursive: true });
    const name = `${String(rec.rev).padStart(12, '0')}.bin`;
    await writeFile(join(dir, name), encrypt(this.key, Buffer.from(JSON.stringify(rec)), histAad(file, name)), { mode: 0o600 });
    const all = (await readdir(dir)).filter((x) => x.endsWith('.bin')).sort();
    for (const old of all.slice(0, Math.max(0, all.length - MAX_VERSIONS))) await rm(join(dir, old));
  }

  private parse(file: string, blob: Buffer): NoteRecord {
    const rec: unknown = JSON.parse(decrypt(this.key, blob, Buffer.from(file)).toString('utf8'));
    if (!isRecord(rec) || fileName(rec.path) !== file) throw new CryptoError(`note file ${file} does not match its content`);
    return rec;
  }

  /** Runs `fn` while no write of this store is in progress and holds new writes until it is done (used by the backup). */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.serial(fn);
  }

  /** Serializes all writes so revisions are strictly increasing and never reused. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

function histAad(file: string, name: string): Buffer {
  return Buffer.from(`hist:${file}:${name}`);
}

function fileName(path: string): string {
  return `${createHash('sha256').update(path).digest('hex')}.bin`;
}

function isRecord(x: unknown): x is NoteRecord {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  return typeof o.path === 'string' && typeof o.content === 'string' && typeof o.rev === 'number' && typeof o.updatedAt === 'string' && typeof o.deleted === 'boolean';
}
