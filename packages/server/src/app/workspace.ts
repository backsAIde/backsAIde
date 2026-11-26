import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { MAX_SNIPPETS, sanitizeCss } from '@backsaide/core';
import { decrypt, encrypt } from '../crypto/envelope.js';
import { VaultError } from '../vault/vault.js';
import type { NoteService } from './notes.js';
import type { Principal } from './vaults.js';

/**
 * The work area of a person in one vault (6.5): layout (tab groups, splits, sidebars, ribbon), bookmarks, saved
 * workspaces, the homepage, recently opened notes and CSS snippets. Kept on the server, encrypted with the master key
 * like the settings, one file per person and vault (`workspace/<user>/<vault>.bin`), never in browser storage.
 *
 * Notes are kept by id, not by path: the page sends paths, the server stores the id of the note the person may read
 * at that path, and on reading turns ids back into the current paths. A note the person cannot read (now) or that is
 * gone is left out of the answer, together with the tab, bookmark or entry that held it; so a layout, a bookmark or
 * the recent list never shows a hidden note, not even its name, and follows renames.
 */

export const WORKSPACE_KEYS = ['layout', 'bookmarks', 'workspaces', 'homepage', 'recent', 'snippets'] as const;
export type WorkspaceKey = (typeof WORKSPACE_KEYS)[number];
export type WorkspaceState = Partial<Record<WorkspaceKey, unknown>>;

const MAX_BYTES = 256 * 1024;
const MAX_DEPTH = 12;
const MAX_RECENT = 50;
const ID = /^id:[0-9a-f]{16}$/;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** Plain JSON only, limited in depth and size; strings are capped. */
function clean(v: unknown, depth = 0): Json | undefined {
  if (depth > MAX_DEPTH) throw new VaultError('workspace too deep');
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return v.slice(0, 70_000);
  if (Array.isArray(v)) return v.slice(0, 500).map((x) => clean(x, depth + 1) ?? null);
  if (typeof v === 'object') {
    const out: { [k: string]: Json } = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 100)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const c = clean(x, depth + 1);
      if (c !== undefined) Object.defineProperty(out, k.slice(0, 64), { value: c, enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return undefined;
}

/**
 * Every object with a string field `note` is a reference to a note. `map` turns it into its stored or shown form, or
 * null: then the whole object goes (out of an array) or becomes null.
 */
function mapNotes(v: Json, map: (ref: string) => string | null): Json {
  if (Array.isArray(v)) return v.map((x) => mapNotes(x, map)).filter((x) => x !== null);
  if (v && typeof v === 'object') {
    if (typeof v.note === 'string') {
      const next = map(v.note);
      if (next === null) return null;
      v = { ...v, note: next };
    }
    const out: { [k: string]: Json } = {};
    for (const [k, x] of Object.entries(v)) {
      const m = mapNotes(x, map);
      // A child object that lost its note goes; plain nulls the page wrote stay.
      if (m === null && x !== null && typeof x === 'object' && !Array.isArray(x)) continue;
      Object.defineProperty(out, k, { value: m, enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return v;
}

/**
 * Folder bookmarks (`{ type: 'folder', path }`) and PDF tabs (`{ kind: 'pdf', file }`) name things outside notes:
 * they go when the person cannot read the folder or the file (any more), on writing and on reading (review 6.5c,
 * R65C-13).
 */
function dropUnreadable(v: Json, ok: (o: { [k: string]: Json }) => boolean): Json {
  if (Array.isArray(v)) return v.map((x) => dropUnreadable(x, ok)).filter((x) => x !== null);
  if (v && typeof v === 'object') {
    if (!ok(v)) return null;
    const out: { [k: string]: Json } = {};
    for (const [k, x] of Object.entries(v)) {
      const m = dropUnreadable(x, ok);
      if (m === null && x !== null && typeof x === 'object' && !Array.isArray(x)) continue;
      Object.defineProperty(out, k, { value: m, enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return v;
}

/** CSS snippets: `[{ name, css, on }]`, each sanitised (only CSS, only own-origin addresses). */
function cleanSnippets(v: Json): Json {
  if (!Array.isArray(v)) return [];
  return v.slice(0, MAX_SNIPPETS).flatMap((s) => {
    if (!s || typeof s !== 'object' || Array.isArray(s)) return [];
    const name = typeof s.name === 'string' ? s.name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 80) : '';
    if (!name) return [];
    return [{ name, css: sanitizeCss(typeof s.css === 'string' ? s.css : '').css, on: s.on === true }];
  });
}

/**
 * File operations of the work area, replaceable in tests. On Windows a virus scanner or a reader that has the file open
 * makes a replacing rename (or a read) fail for a moment with EPERM, EACCES or EBUSY (seen as a 500 under load, 6.6):
 * those are tried again a few times.
 */
export const workspaceIo = { rename, readFile };

async function retried<T>(fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 5 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw e;
      await wait(20 * 2 ** i);
    }
  }
}

export class WorkspaceStore {
  /** One change at a time per person and vault (review 6.5, R65-2: load, change and write must not interleave). */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(private readonly dataDir: string, private readonly master: Buffer) {}

  private locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined);
    this.locks.set(key, tail);
    void tail.then(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    });
    return run;
  }

  private path(userId: string, vaultId: string): string {
    return join(this.dataDir, 'workspace', userId, `${vaultId}.bin`);
  }

  private aad(userId: string, vaultId: string): Buffer {
    return Buffer.from(`backsaide:workspace:v1:${userId}:${vaultId}`);
  }

  private async load(userId: string, vaultId: string): Promise<Record<string, Json>> {
    const file = this.path(userId, vaultId);
    let bytes: Buffer;
    try {
      bytes = await retried(() => workspaceIo.readFile(file));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw e;
    }
    try {
      const parsed = JSON.parse(decrypt(this.master, bytes, this.aad(userId, vaultId)).toString('utf8')) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, Json>) : {};
    } catch {
      // An unreadable file (a crash while writing, a damaged disk) is put aside, the work area starts empty instead
      // of answering 500 for good (R65-2). Only layout and bookmarks are lost, never notes.
      await rename(file, `${file}.broken-${Date.now()}`).catch(() => undefined);
      return {};
    }
  }

  private readable(p: Principal, notes: NoteService, vaultId: string): (o: { [k: string]: Json }) => boolean {
    return (o) => {
      if (o.type === 'folder' && typeof o.path === 'string') return notes.folderReadable(p, vaultId, o.path);
      if (o.kind === 'pdf' && typeof o.file === 'string') return notes.fileReadable(p, o.file);
      return true;
    };
  }

  /** The stored state for the person, with every note as its current path, hidden or deleted notes left out. */
  get(p: Principal, notes: NoteService, vaultId: string): Promise<WorkspaceState> {
    // Not while a change of the same work area is being written (6.6).
    return this.locked(`${p.userId}:${vaultId}`, () => this.getNow(p, notes, vaultId));
  }

  private async getNow(p: Principal, notes: NoteService, vaultId: string): Promise<WorkspaceState> {
    const raw = await this.load(p.userId, vaultId);
    const show = (ref: string): string | null => {
      if (!ID.test(ref)) return null;
      const n = notes.readById(p, vaultId, ref.slice(3));
      return n && !n.deleted ? n.path : null;
    };
    const out: WorkspaceState = {};
    const ok = this.readable(p, notes, vaultId);
    for (const k of WORKSPACE_KEYS) if (k in raw) out[k] = dropUnreadable(mapNotes(raw[k] ?? null, show), ok);
    return out;
  }

  /** Takes over the given parts (others stay). Paths the person cannot read are dropped, never stored. */
  put(p: Principal, notes: NoteService, vaultId: string, patch: Record<string, unknown>): Promise<WorkspaceState> {
    return this.locked(`${p.userId}:${vaultId}`, () => this.putNow(p, notes, vaultId, patch));
  }

  private async putNow(p: Principal, notes: NoteService, vaultId: string, patch: Record<string, unknown>): Promise<WorkspaceState> {
    const raw = await this.load(p.userId, vaultId);
    const keep = (ref: string): string | null => {
      if (ID.test(ref)) return notes.readById(p, vaultId, ref.slice(3)) ? ref : null;
      const n = notes.read(p, vaultId, ref);
      return n && !n.deleted ? `id:${n.id}` : null;
    };
    for (const k of WORKSPACE_KEYS) {
      if (!(k in patch)) continue;
      let v = clean(patch[k]) ?? null;
      if (k === 'snippets') v = cleanSnippets(v);
      v = dropUnreadable(mapNotes(v, keep), this.readable(p, notes, vaultId));
      if (k === 'recent' && Array.isArray(v)) v = v.slice(0, MAX_RECENT);
      Object.defineProperty(raw, k, { value: v, enumerable: true, writable: true, configurable: true });
    }
    const text = JSON.stringify(raw);
    if (Buffer.byteLength(text) > MAX_BYTES) throw new VaultError('workspace too large');
    const file = this.path(p.userId, vaultId);
    await mkdir(join(file, '..'), { recursive: true });
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, encrypt(this.master, Buffer.from(text), this.aad(p.userId, vaultId)), { mode: 0o600 });
    await retried(() => workspaceIo.rename(tmp, file)).catch(async (e: unknown) => {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    });
    return this.getNow(p, notes, vaultId);
  }

  /** A vault was deleted: everybody's work area in it goes. */
  async dropVault(vaultId: string): Promise<void> {
    const root = join(this.dataDir, 'workspace');
    const users = await readdir(root).catch(() => [] as string[]);
    // The file and anything put aside or left over from it (`.broken-…`, `.tmp`).
    await Promise.all(users.map(async (u) => {
      const files = await readdir(join(root, u)).catch(() => [] as string[]);
      await Promise.all(files.filter((f) => f.startsWith(`${vaultId}.`)).map((f) => rm(join(root, u, f), { force: true })));
    }));
  }

  /** A user was deleted: their work areas go. */
  async dropUser(userId: string): Promise<void> {
    if (!/^[0-9a-f]{16}$/.test(userId)) return;
    await rm(join(this.dataDir, 'workspace', userId), { recursive: true, force: true });
  }
}
