import { randomBytes } from 'node:crypto';
import { readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { decrypt } from '../crypto/envelope.js';
import { asideSqlite, checkpoint, compact, ForeignSqliteError, isDamaged, openRow, openSqlite, requireSqlite, sealRow, setSchema, transaction, type SqliteLoader } from './sqlite.js';

/**
 * The chat of one shared vault (7.5): `vaults/<id>/chat.sqlite`, next to the notes, so a backup holds it exactly when
 * it holds the notes of the vault (as a consistent copy, see `snapshotSqlite`), and deleting the vault deletes it.
 *
 *   messages (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, body BLOB)   one row per message
 *   state    (k = 1, body BLOB)                                     running number and the read markers of the members
 *
 * Every body is encrypted on its own with the vault's data key; its AAD binds a message to the vault and to its id, the
 * state to the vault. On disk in plain: only the random message ids and their running numbers (the order, which the
 * position in the file shows anyway). Sender id, name, time and text, and the read markers are all encrypted; the time
 * stays inside too, so the file does not show when people wrote. Deleting the own message, the retention and the length
 * limit work on the decrypted messages the server holds in memory (it holds the key anyway, like the index).
 *
 * Each change is one small transaction (`synchronous = FULL`: a sent message survives a power cut); deleted rows are
 * overwritten with zeros (`secure_delete`) and the -wal is emptied after every deletion, so a deleted message lingers
 * nowhere. A change of the vault key (`rekey`) re-encrypts all rows in one transaction, then rebuilds the file
 * (`VACUUM`), so no row and no free page of the old key is left; a change a crash interrupted is finished at the next
 * start with the old key (`open(..., oldKey)`). The chat.bin of the first 7.5 builds is taken over once and removed.
 */

/** A notice of the server: the retention was changed, or (7.5.1) a moderator removed a message (no content kept). */
export type ChatSystem = { kind: 'retention'; days: number } | { kind: 'removed' };

export interface ChatMessage {
  id: string;
  seq: number;
  /** Time sent (ms since 1970). */
  at: number;
  /** User id of the sender. */
  from: string;
  /** Display name of the sender when sent (shown if the person no longer exists). */
  name: string;
  text: string;
  /** A notice of the server (shown apart from the messages of people). */
  sys?: ChatSystem;
}

/** Most messages kept per vault; beyond that the oldest go (the retention usually removes them long before). */
export const CHAT_MAX_MESSAGES = 5000;
/**
 * 7.5.1 (security review): most messages one sender may hold in a vault; beyond that their own oldest go first, so one
 * member cannot push everybody else's history out of the cap.
 */
export const CHAT_MAX_PER_SENDER = CHAT_MAX_MESSAGES / 2;
/** The chat file of a vault (7.5.0). */
export const CHAT_DB_FILE = 'chat.sqlite';
/** The chat file of the first 7.5 builds (one JSON file); taken over into `chat.sqlite` once. */
export const CHAT_LEGACY_FILE = 'chat.bin';

const SCHEMA = 1;
const msgAad = (vaultId: string, id: string): Buffer => Buffer.from(`backsaide:chat:msg:${vaultId}:${id}`);
const stateAad = (vaultId: string): Buffer => Buffer.from(`backsaide:chat:state:${vaultId}`);
const ID = /^[0-9a-f]{16}$/;

interface State {
  next: number;
  reads: Record<string, number>;
}

const isMessage = (x: unknown, id: string): x is ChatMessage => {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  return o.id === id && Number.isInteger(o.seq) && (o.seq as number) > 0 && typeof o.at === 'number' && typeof o.from === 'string' && typeof o.name === 'string' && typeof o.text === 'string';
};

/** The file was written with another key or for another vault. */
class WrongKey extends Error {}

export class ChatLog {
  private msgs: ChatMessage[] = [];
  private reads = new Map<string, number>();
  private next = 1;

  private constructor(
    private db: DatabaseSync | null,
    private readonly vaultId: string,
    private key: Buffer,
  ) {}

  /**
   * Opens the chat (`file`: the vault's chat.sqlite). `oldKey`: the vault's previous key while a change of key is being
   * finished; what is still encrypted with it is written anew with `key`. A file that cannot be read, or that belongs to
   * another vault or key, is put aside (`.bad`, never blocks the vault) and the chat starts empty. Throws only when
   * this Node has no SQLite, another process holds the file, or the disk refuses to write.
   */
  static async open(file: string, vaultId: string, key: Buffer, oldKey?: Buffer, load?: SqliteLoader): Promise<ChatLog> {
    const sqlite = requireSqlite(load);
    for (let attempt = 0; ; attempt++) {
      let db: DatabaseSync | null = null;
      try {
        const opened = await openSqlite(sqlite, file, { schema: SCHEMA, synchronous: 'FULL', secureDelete: true });
        db = opened.db;
        const legacy = join(dirname(file), CHAT_LEGACY_FILE);
        if (opened.version === 0) await ChatLog.create(db, legacy, vaultId, key, oldKey);
        // Taken over before, and a crash came before chat.bin was removed.
        else await rm(legacy, { force: true });
        const log = new ChatLog(db, vaultId, key);
        if (log.load(oldKey)) log.rewrite(key);
        return log;
      } catch (e) {
        db?.close();
        // A full disk or a busy file is no reason to put the chat aside; only a file that is not (or no longer) ours.
        const damaged = e instanceof WrongKey || e instanceof ForeignSqliteError || isDamaged(e);
        if (attempt > 0 || !damaged) throw e;
        await asideSqlite(file);
      }
    }
  }

  /** A new file: tables, and the messages of an old chat.bin, in one transaction; chat.bin goes once that is written. */
  private static async create(db: DatabaseSync, legacy: string, vaultId: string, key: Buffer, oldKey?: Buffer): Promise<void> {
    const old = await ChatLog.readLegacy(legacy, vaultId, key, oldKey);
    transaction(db, () => {
      db.exec('CREATE TABLE IF NOT EXISTS messages (seq INTEGER PRIMARY KEY NOT NULL, id TEXT NOT NULL UNIQUE, body BLOB NOT NULL)');
      db.exec('CREATE TABLE IF NOT EXISTS state (k INTEGER PRIMARY KEY NOT NULL CHECK (k = 1), body BLOB NOT NULL)');
      if (old) {
        const put = db.prepare('INSERT INTO messages (seq, id, body) VALUES (?, ?, ?)');
        for (const m of old.msgs) put.run(m.seq, m.id, sealRow(key, m, msgAad(vaultId, m.id)));
        db.prepare('INSERT INTO state (k, body) VALUES (1, ?)').run(sealRow(key, old.state, stateAad(vaultId)));
      }
      setSchema(db, SCHEMA);
    });
    if (old) checkpoint(db);
    await rm(legacy, { force: true });
  }

  /** The messages of a chat.bin (7.5 first stage); null when there is none. One that cannot be read is put aside. */
  private static async readLegacy(file: string, vaultId: string, key: Buffer, oldKey?: Buffer): Promise<{ msgs: ChatMessage[]; state: State } | null> {
    let raw: Buffer;
    try {
      raw = await readFile(file);
    } catch {
      return null;
    }
    const open = (blob: string, aad: Buffer): Buffer | null => {
      for (const k of oldKey ? [key, oldKey] : [key]) {
        try {
          return decrypt(k, Buffer.from(blob, 'base64'), aad);
        } catch {
          // Try the next key.
        }
      }
      return null;
    };
    try {
      const f = JSON.parse(raw.toString('utf8')) as { v?: unknown; s?: unknown; m?: unknown };
      if (f.v !== 1 || typeof f.s !== 'string' || !Array.isArray(f.m)) throw new Error('format');
      const st = open(f.s, stateAad(vaultId));
      if (!st) throw new Error('state');
      const s = JSON.parse(st.toString('utf8')) as { next?: unknown; reads?: unknown };
      const state: State = { next: 1, reads: {} };
      if (Number.isInteger(s.next) && (s.next as number) > 0) state.next = s.next as number;
      if (typeof s.reads === 'object' && s.reads !== null) for (const [u, n] of Object.entries(s.reads)) if (Number.isInteger(n)) state.reads[u] = n as number;
      const msgs: ChatMessage[] = [];
      const seqs = new Set<number>();
      for (const e of f.m as { i?: unknown; b?: unknown }[]) {
        if (typeof e?.i !== 'string' || !ID.test(e.i) || typeof e.b !== 'string') continue;
        const plain = open(e.b, msgAad(vaultId, e.i));
        if (!plain) continue;
        const m: unknown = JSON.parse(plain.toString('utf8'));
        if (isMessage(m, e.i) && !seqs.has(m.seq)) {
          seqs.add(m.seq);
          msgs.push(m);
        }
      }
      for (const m of msgs) if (m.seq >= state.next) state.next = m.seq + 1;
      return { msgs, state };
    } catch {
      await rename(file, `${file}.bad`).catch(() => undefined);
      return null;
    }
  }

  /**
   * Reads all rows into memory. A row that opens with neither key is deleted (it can never be shown); a state that
   * opens with neither key means the file is not this vault's (WrongKey). Returns whether something was under `oldKey`.
   */
  private load(oldKey?: Buffer): boolean {
    const db = this.db!;
    let again = false;
    const open = (blob: unknown, aad: Buffer): unknown => {
      if (!(blob instanceof Uint8Array)) return undefined;
      for (const k of oldKey ? [this.key, oldKey] : [this.key]) {
        try {
          const v = openRow(k, blob, aad);
          if (k !== this.key) again = true;
          return v;
        } catch {
          // Try the next key.
        }
      }
      return undefined;
    };
    const st = db.prepare('SELECT body FROM state WHERE k = 1').get() as { body?: unknown } | undefined;
    if (st) {
      const s = open(st.body, stateAad(this.vaultId)) as { next?: unknown; reads?: unknown } | undefined;
      if (typeof s !== 'object' || s === null) throw new WrongKey('state');
      if (Number.isInteger(s.next) && (s.next as number) > 0) this.next = s.next as number;
      if (typeof s.reads === 'object' && s.reads !== null) for (const [u, n] of Object.entries(s.reads)) if (Number.isInteger(n)) this.reads.set(u, n as number);
    }
    const bad: number[] = [];
    for (const r of db.prepare('SELECT seq, id, body FROM messages ORDER BY seq').all()) {
      const { seq, id, body } = r as { seq: unknown; id: unknown; body: unknown };
      if (typeof seq !== 'number') continue;
      const m = typeof id === 'string' && ID.test(id) ? open(body, msgAad(this.vaultId, id)) : undefined;
      if (typeof id === 'string' && isMessage(m, id) && m.seq === seq) this.msgs.push(m);
      else bad.push(seq);
    }
    // Rows but no state: the state is written with the first message, so this file was not written by this server.
    if (!st && (this.msgs.length > 0 || bad.length > 0)) throw new WrongKey('state missing');
    for (const m of this.msgs) if (m.seq >= this.next) this.next = m.seq + 1;
    if (bad.length > 0) {
      transaction(db, () => this.deleteRows(bad));
      checkpoint(db);
    }
    return again;
  }

  /** All messages, oldest first. */
  get all(): readonly ChatMessage[] {
    return this.msgs;
  }

  get lastSeq(): number {
    return this.next - 1;
  }

  readOf(userId: string): number {
    return this.reads.get(userId) ?? 0;
  }

  async add(m: Omit<ChatMessage, 'id' | 'seq'>): Promise<ChatMessage> {
    const msg: ChatMessage = { ...m, id: randomBytes(8).toString('hex'), seq: this.next };
    // The sender's own oldest messages first (share cap), then the oldest of all (whole cap).
    const own = m.sys ? [] : this.msgs.filter((x) => x.from === m.from && !x.sys);
    const gone = new Set(own.slice(0, Math.max(0, own.length + 1 - CHAT_MAX_PER_SENDER)).map((x) => x.seq));
    const rest = this.msgs.filter((x) => !gone.has(x.seq));
    for (const x of rest.slice(0, Math.max(0, rest.length + 1 - CHAT_MAX_MESSAGES))) gone.add(x.seq);
    const dropped = [...gone];
    const db = this.db;
    if (db) {
      transaction(db, () => {
        db.prepare('INSERT INTO messages (seq, id, body) VALUES (?, ?, ?)').run(msg.seq, msg.id, sealRow(this.key, msg, msgAad(this.vaultId, msg.id)));
        this.deleteRows(dropped);
        this.writeState(msg.seq + 1);
      });
      if (dropped.length > 0) checkpoint(db);
    }
    // Memory follows only what was written (a full disk leaves both as they were).
    this.next = msg.seq + 1;
    if (gone.size > 0) this.msgs = this.msgs.filter((x) => !gone.has(x.seq));
    this.msgs.push(msg);
    return msg;
  }

  /**
   * 7.5.1: a moderator removes somebody's message. It is replaced in place (same id and place, no new row) by a notice
   * "removed" of the moderator without any of its content; the old row is overwritten and the -wal emptied.
   */
  async redact(id: string, by: { from: string; name: string }): Promise<ChatMessage | null> {
    const i = this.msgs.findIndex((m) => m.id === id);
    const m = this.msgs[i];
    if (!m) return null;
    const notice: ChatMessage = { id: m.id, seq: m.seq, at: m.at, from: by.from, name: by.name, text: '', sys: { kind: 'removed' } };
    const db = this.db;
    if (db) {
      transaction(db, () => db.prepare('UPDATE messages SET body = ? WHERE seq = ?').run(sealRow(this.key, notice, msgAad(this.vaultId, m.id)), m.seq));
      checkpoint(db);
    }
    this.msgs[i] = notice;
    return notice;
  }

  async remove(id: string): Promise<boolean> {
    const i = this.msgs.findIndex((m) => m.id === id);
    const m = this.msgs[i];
    if (!m) return false;
    const db = this.db;
    if (db) {
      transaction(db, () => this.deleteRows([m.seq]));
      checkpoint(db);
    }
    this.msgs.splice(i, 1);
    return true;
  }

  async markRead(userId: string, seq: number): Promise<void> {
    const to = Math.min(Math.max(0, Math.floor(seq)), this.lastSeq);
    const before = this.readOf(userId);
    if (to <= before) return;
    this.reads.set(userId, to);
    try {
      this.saveState();
    } catch (e) {
      this.reads.set(userId, before);
      throw e;
    }
  }

  /** A person left the vault: their read marker goes (their messages stay until the retention removes them). */
  async forget(userId: string): Promise<void> {
    const before = this.reads.get(userId);
    if (before === undefined) return;
    this.reads.delete(userId);
    try {
      this.saveState();
    } catch (e) {
      this.reads.set(userId, before);
      throw e;
    }
  }

  /** Removes messages older than `days` days. Returns how many went. */
  async purge(now: number, days: number): Promise<number> {
    const limit = now - days * 86_400_000;
    const gone = this.msgs.filter((m) => m.at < limit);
    if (gone.length === 0) return 0;
    const db = this.db;
    if (db) {
      transaction(db, () => this.deleteRows(gone.map((m) => m.seq)));
      checkpoint(db);
    }
    this.msgs = this.msgs.filter((m) => m.at >= limit);
    return gone.length;
  }

  /** The vault got a new data key: everything is written with it (durably) before the old key is dropped. */
  async rekey(newKey: Buffer): Promise<void> {
    if (this.db) this.rewrite(newKey);
    this.key = newKey;
  }

  /** The vault is being deleted or the server stops: the file is closed, nothing more is written. */
  close(): void {
    this.db?.close();
    this.db = null;
  }

  /** All rows anew with `key` in one transaction, then the file rebuilt, so nothing of another key is left in it. */
  private rewrite(key: Buffer): void {
    const db = this.db!;
    transaction(db, () => {
      const put = db.prepare('UPDATE messages SET body = ? WHERE seq = ?');
      for (const m of this.msgs) put.run(sealRow(key, m, msgAad(this.vaultId, m.id)), m.seq);
      this.writeState(this.next, key);
    });
    compact(db);
  }

  private saveState(): void {
    const db = this.db;
    if (db) transaction(db, () => this.writeState(this.next));
  }

  /** Inside a transaction. */
  private writeState(next: number, key: Buffer = this.key): void {
    const state: State = { next, reads: Object.fromEntries(this.reads) };
    this.db!.prepare('INSERT INTO state (k, body) VALUES (1, ?) ON CONFLICT(k) DO UPDATE SET body = excluded.body').run(sealRow(key, state, stateAad(this.vaultId)));
  }

  /** Inside a transaction. */
  private deleteRows(seqs: readonly number[]): void {
    if (seqs.length === 0) return;
    const del = this.db!.prepare('DELETE FROM messages WHERE seq = ?');
    for (const s of seqs) del.run(s);
  }
}
