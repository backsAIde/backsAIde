import { chmod, copyFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { decrypt, encrypt } from '../crypto/envelope.js';

/**
 * The shared base of the server's SQLite files (7.5.0). Node's own `node:sqlite` is used (no third-party native module);
 * from 7.5.0 the server needs it, so Node.js 22.13 or newer (the start refuses older Node with a clear message, see
 * `cli.ts`). The module is loaded at run time by name: the single-file bundle still starts on older Node, says what is
 * missing and ends; the MCP bridge and the Rechner-Agent of the same bundle never load it.
 *
 * Rules for every file opened here:
 *  - created by us with mode 0600 before SQLite opens it (SQLite gives its -wal/-shm files the mode of the main file);
 *  - marked as ours (application_id "bsai") with a schema number (user_version); a file of anybody else or of a newer
 *    schema is never written;
 *  - WAL journal, busy timeout; `synchronous` and `secure_delete` as the caller needs them;
 *  - everything that is not a random id is encrypted row by row with the caller's key (AES-256-GCM, `crypto/envelope`)
 *    and bound by its AAD to the place it belongs to, so a row cannot be moved to another vault or another id;
 *  - a backup never copies the file as it lies (SQLite writes in place, the -wal holds the newest changes): it takes a
 *    consistent copy with `VACUUM INTO` (`snapshotSqlite`), which also leaves out free pages.
 */

export type SqliteModule = typeof import('node:sqlite');
export type SqliteLoader = () => SqliteModule | null;

/** Marks a SQLite file as ours ("bsai"); a SQLite file of anybody else is not used. */
export const SQLITE_APP_ID = 0x62736169;
/** The first Node.js that has `node:sqlite` without a flag. */
export const SQLITE_MIN_NODE = '22.13.0';
/** SQLITE_BUSY, SQLITE_LOCKED: another connection or process holds the file, which is never a reason to put it aside. */
const BUSY = new Set([5, 6]);

let cached: SqliteModule | null | undefined;

/** `node:sqlite`, or null where this Node has none. Its one-time ExperimentalWarning (Node 22/23) is kept out of the log. */
export const loadSqlite: SqliteLoader = () => {
  if (cached !== undefined) return cached;
  cached = null;
  const get = (process as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
  if (typeof get !== 'function') return cached;
  const emit = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]): void => {
    const text = typeof warning === 'string' ? warning : warning.message;
    const opt = rest[0];
    const type = typeof opt === 'string' ? opt : typeof opt === 'object' && opt !== null ? (opt as { type?: unknown }).type : undefined;
    if (type === 'ExperimentalWarning' && /sqlite/i.test(text)) return;
    (emit as (...a: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    const m = get.call(process, 'node:sqlite') as SqliteModule | undefined;
    cached = m && typeof m.DatabaseSync === 'function' ? m : null;
  } catch {
    cached = null;
  } finally {
    process.emitWarning = emit;
  }
  return cached;
};

/** What the server says when this Node has no `node:sqlite` (German first, like every message of the server). */
export function nodeTooOldMessage(version: string = process.versions.node): string {
  return [
    `backsAIde braucht Node.js ${SQLITE_MIN_NODE} oder neuer (eingebautes SQLite, node:sqlite). Hier läuft Node.js ${version}.`,
    'Bitte Node.js 22 (LTS) oder neuer installieren, am einfachsten den Installer von backsAIde noch einmal ausführen; die Daten bleiben erhalten.',
    `backsAIde needs Node.js ${SQLITE_MIN_NODE} or newer (built-in SQLite, node:sqlite). This is Node.js ${version}.`,
    'Please install Node.js 22 (LTS) or newer, easiest by running the backsAIde installer again; the data stays as it is.',
  ].join('\n');
}

export class SqliteMissingError extends Error {
  constructor() {
    super(nodeTooOldMessage());
  }
}

/** `node:sqlite`; throws with the message above where this Node has none. */
export function requireSqlite(load: SqliteLoader = loadSqlite): SqliteModule {
  const m = load();
  if (!m) throw new SqliteMissingError();
  return m;
}

/** The file is a SQLite file of somebody else (or not marked as ours but with a schema number this program does not know). */
export class ForeignSqliteError extends Error {}

/**
 * 7.5.1: the file is ours but of a newer schema than this program knows (a newer version wrote it, then the server was
 * rolled back). It is never put aside or written: the feature that needs it stays off until the newer version runs again.
 */
export class NewerSqliteError extends Error {
  constructor(
    readonly file: string,
    readonly version: number,
    readonly known: number,
  ) {
    super(`${file} has schema ${version}, this version knows ${known}`);
  }
}

/** Another connection or process holds the file (SQLITE_BUSY/LOCKED): not damaged, never put aside. */
export function isBusy(e: unknown): boolean {
  return BUSY.has((e as { errcode?: unknown } | null)?.errcode as number);
}

/** SQLITE_CORRUPT, SQLITE_NOTADB: the file is damaged or no database at all. */
export function isDamaged(e: unknown): boolean {
  const code = (e as { errcode?: unknown } | null)?.errcode;
  return code === 11 || code === 26;
}

export interface SqliteOptions {
  /** Highest schema (user_version) this program knows; 0 in the file means "new". */
  schema: number;
  /** NORMAL for a cache (a power cut may lose the last changes, never the file), FULL for data that cannot be rebuilt. */
  synchronous: 'NORMAL' | 'FULL';
  /** Deleted content is overwritten with zeros in the file (data the person deleted must not linger). */
  secureDelete?: boolean;
}

const pragmaNumber = (db: DatabaseSync, name: string): number => {
  const row = db.prepare(`PRAGMA ${name}`).get() as Record<string, unknown> | undefined;
  return Number(row?.[name] ?? 0);
};

/**
 * Opens (or creates) a SQLite file of ours. Returns the connection and the schema number in the file (0: new, the
 * caller creates its tables and calls `setSchema` in the same transaction). Throws `NewerSqliteError` for a file of ours
 * with a newer schema (never put aside), `ForeignSqliteError` for a file of somebody else, and SQLite's own error for a
 * damaged file (the caller decides what happens then).
 */
export async function openSqlite(sqlite: SqliteModule, file: string, opts: SqliteOptions): Promise<{ db: DatabaseSync; version: number }> {
  // Created by us with 0600 first: SQLite gives its journal files the mode of the database file.
  await writeFile(file, '', { flag: 'a', mode: 0o600 });
  await chmod(file, 0o600).catch(() => undefined);
  const db = new sqlite.DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const app = pragmaNumber(db, 'application_id');
    const version = pragmaNumber(db, 'user_version');
    if (app === SQLITE_APP_ID && version > opts.schema) throw new NewerSqliteError(basename(file), version, opts.schema);
    if ((app !== 0 && app !== SQLITE_APP_ID) || version > opts.schema || version < 0) throw new ForeignSqliteError('not a backsAIde file of a known version');
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = ${opts.synchronous}; PRAGMA secure_delete = ${opts.secureDelete ? 'ON' : 'OFF'};`);
    return { db, version };
  } catch (e) {
    db.close();
    throw e;
  }
}

/** Marks the file as ours with its schema number (inside the transaction that created the tables). */
export function setSchema(db: DatabaseSync, schema: number): void {
  if (!Number.isInteger(schema) || schema < 1) throw new Error('bad schema number');
  db.exec(`PRAGMA application_id = ${SQLITE_APP_ID}; PRAGMA user_version = ${schema};`);
}

/** Runs `fn` in one write transaction: all of it or nothing. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    // SQLite may have rolled back already (full disk); the first error is the one that counts.
    try {
      db.exec('ROLLBACK');
    } catch {
      // Nothing left to roll back.
    }
    throw e;
  }
}

/**
 * Moves everything of the -wal into the file and empties the -wal (to length 0), so deleted or re-encrypted content
 * does not stay in it. A reader that still holds an older state (a running backup copy) may keep part of it until the
 * next call; never an error.
 */
export function checkpoint(db: DatabaseSync): void {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
}

/** Rebuilds the file from its live rows only (after a change of key: no page of the old state is left), then empties the -wal. */
export function compact(db: DatabaseSync): void {
  db.exec('VACUUM');
  checkpoint(db);
}

const SIDE_FILES = ['-wal', '-shm', '-journal'] as const;

/** Deletes a SQLite file with its journal files (it must not be open). */
export async function removeSqlite(file: string): Promise<void> {
  for (const f of [file, ...SIDE_FILES.map((s) => `${file}${s}`)]) await rm(f, { force: true });
}

/** Puts a file that cannot be used aside (`<file>.bad`, its -wal with it so SQLite still finds it there). Never throws. */
export async function asideSqlite(file: string): Promise<void> {
  await removeSqlite(`${file}.bad`).catch(() => undefined);
  for (const s of ['', ...SIDE_FILES]) await rename(`${file}${s}`, `${file}.bad${s}`).catch(() => undefined);
}

/** The side files SQLite keeps next to a database; a backup takes the database through `snapshotSqlite` instead. */
export const SQLITE_SIDE_FILE = /\.sqlite-(wal|shm|journal)$/;

/**
 * A consistent copy of a SQLite file for a backup: a connection of its own reads one committed state (the -wal
 * included) and writes it with `VACUUM INTO` to `dst` (mode 0600, free pages left out). Works whether or not the server
 * has the file open, and needs no key (the rows stay encrypted). 7.5.1: the source is opened read-only (a missing file
 * is never created, the error goes to the caller); a file another connection holds (BUSY/LOCKED) is tried again a few
 * times and then fails the backup, never copied as it lies (that would leave out the -wal). Only a file SQLite reports
 * as damaged or not a database (CORRUPT/NOTADB) is copied as it is, so the backup still holds it.
 */
export async function snapshotSqlite(src: string, dst: string, load: SqliteLoader = loadSqlite, opts: { attempts?: number; waitMs?: number } = {}): Promise<void> {
  const sqlite = load();
  if (!sqlite) throw new SqliteMissingError();
  const attempts = opts.attempts ?? 3;
  for (let attempt = 1; ; attempt++) {
    await writeFile(dst, '', { flag: 'wx', mode: 0o600 });
    let db: DatabaseSync | null = null;
    try {
      db = new sqlite.DatabaseSync(src, { readOnly: true });
      db.exec('PRAGMA busy_timeout = 5000');
      db.prepare('VACUUM INTO ?').run(dst);
      return;
    } catch (e) {
      db?.close();
      db = null;
      await rm(dst, { force: true });
      if (isDamaged(e)) {
        await copyFile(src, dst);
        await chmod(dst, 0o600).catch(() => undefined);
        return;
      }
      if (!isBusy(e) || attempt >= attempts) throw e;
      await new Promise((r) => setTimeout(r, opts.waitMs ?? 1000));
    } finally {
      db?.close();
    }
  }
}

// ---- encrypted rows ----

/** The AAD of a row: `backsaide:<part>:<part>...`, so a row is only valid at the place it was written for. */
export const rowAad = (...parts: string[]): Buffer => Buffer.from(['backsaide', ...parts].join(':'));

/** Encrypts a value (as JSON) for one row. */
export function sealRow(key: Buffer, value: unknown, aad: Buffer): Buffer {
  return encrypt(key, Buffer.from(JSON.stringify(value)), aad);
}

/** Decrypts a row written by `sealRow`; throws when key, AAD or content do not fit. */
export function openRow(key: Buffer, blob: Uint8Array, aad: Buffer): unknown {
  return JSON.parse(decrypt(key, Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength), aad).toString('utf8')) as unknown;
}
