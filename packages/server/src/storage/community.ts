import type { DatabaseSync } from 'node:sqlite';
import { mailAddressOk, mailIdOk } from '@backsaide/core';
import { asideSqlite, checkpoint, ForeignSqliteError, isDamaged, openRow, openSqlite, requireSqlite, rowAad, sealRow, setSchema, transaction, type SqliteLoader } from './sqlite.js';

/**
 * The community file of the server (7.5): `community.sqlite` in the data folder, for applications to join the server
 * ("Bewerbung mit Freigabe") and their anonymous outcomes.
 *
 *   applications (id TEXT PRIMARY KEY, body BLOB)   one row per application (or its stub after a decision)
 *   outcomes     (id TEXT PRIMARY KEY, body BLOB)   one row per finished application, without personal data
 *   settings     (k = 1, body BLOB)                 on/off and the short intro text of the server
 *
 * Every body is encrypted on its own with the server's data key (the master key, which also seals the user directory)
 * and bound by its AAD to its table and id. On disk in plain: only the random ids. So applications can only be taken
 * or read while the server is unlocked; a locked server says "zurzeit nicht möglich". Deleted rows are overwritten with
 * zeros (`secure_delete`) and the -wal is emptied after every deletion: a withdrawn or rejected application lingers
 * nowhere in the file. The backup takes the file as a consistent copy (`snapshotSqlite`), still encrypted.
 */

export const COMMUNITY_DB_FILE = 'community.sqlite';
const SCHEMA = 1;
const ID = /^[0-9a-f]{16}$/;

export type ApplicationStatus = 'eingegangen' | 'angenommen' | 'abgelehnt';
export type OutcomeKind = 'angenommen' | 'abgelehnt' | 'abgelaufen' | 'zurueckgezogen';

/** The consent as the person gave it (Art. 7 Abs. 1 DSGVO: the operator must be able to show it). */
export interface ConsentRecord {
  /** ISO time the person sent the application with the box ticked. */
  at: string;
  /** The exact text shown next to the box. */
  text: string;
  lang: 'de' | 'en';
  /** Version of the legal texts (LEGAL_TEXT_VERSION) when it was given. */
  version: string;
  /** SHA-256 (hex) of `text`. */
  sha256: string;
  /** 7.5.0 (owner): the second box "at least 16 years old" (Art. 8 DSGVO, Germany: 16), its text and SHA-256. */
  age?: { text: string; sha256: string };
}

export interface Application {
  id: string;
  /** SHA-256 (hex) of the private status link's token; the token itself is never stored. */
  tokenHash: string;
  createdAt: number;
  status: ApplicationStatus;
  /** Personal data: only while the application is open (`eingegangen`), deleted with the decision. */
  name?: string;
  message?: string;
  contact?: string;
  consent?: ConsentRecord;
  decidedAt?: number;
  /** Accepted: the user made for the person. */
  userId?: string;
  /** Accepted: the pairing code was picked up through the status link (only once). */
  pickedUp?: boolean;
}

export interface Outcome {
  id: string;
  /** Day of the outcome (YYYY-MM-DD), no time. */
  day: string;
  textVersion: string;
  outcome: OutcomeKind;
}

export interface CommunitySettings {
  enabled: boolean;
  intro: string;
  /**
   * 9.1.19 (owner): a mail to an admin for every new application, sent from one of that admin's own mailboxes
   * (password only in the server, as for every mailbox). The mail names no applicant data.
   */
  notify?: ApplyNotify;
}

export interface ApplyNotify {
  userId: string;
  accountId: string;
  to: string;
}

const appAad = (id: string): Buffer => rowAad('community', 'application', id);
const outAad = (id: string): Buffer => rowAad('community', 'outcome', id);
const setAad = (): Buffer => rowAad('community', 'settings');

const isApplication = (x: unknown, id: string): x is Application => {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  return o.id === id && typeof o.tokenHash === 'string' && typeof o.createdAt === 'number' && (o.status === 'eingegangen' || o.status === 'angenommen' || o.status === 'abgelehnt');
};
const isOutcome = (x: unknown, id: string): x is Outcome => {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  return o.id === id && typeof o.day === 'string' && typeof o.textVersion === 'string' && typeof o.outcome === 'string';
};

/** The file was written with another key. */
class WrongKey extends Error {}

export class CommunityStore {
  private apps = new Map<string, Application>();
  private outs = new Map<string, Outcome>();
  private set: CommunitySettings = { enabled: false, intro: '' };

  private constructor(
    private db: DatabaseSync | null,
    private readonly key: Buffer,
  ) {}

  /**
   * Opens (or creates) the file. A file that cannot be read or was written with another key is put aside (`.bad`):
   * the feature then starts empty and switched off, it never blocks the server. Throws only when this Node has no
   * SQLite, another process holds the file, or the disk refuses to write.
   */
  static async open(file: string, key: Buffer, load?: SqliteLoader): Promise<CommunityStore> {
    const sqlite = requireSqlite(load);
    for (let attempt = 0; ; attempt++) {
      let db: DatabaseSync | null = null;
      try {
        const opened = await openSqlite(sqlite, file, { schema: SCHEMA, synchronous: 'FULL', secureDelete: true });
        db = opened.db;
        const d = db;
        if (opened.version === 0) {
          transaction(d, () => {
            d.exec('CREATE TABLE IF NOT EXISTS applications (id TEXT PRIMARY KEY NOT NULL, body BLOB NOT NULL)');
            d.exec('CREATE TABLE IF NOT EXISTS outcomes (id TEXT PRIMARY KEY NOT NULL, body BLOB NOT NULL)');
            d.exec('CREATE TABLE IF NOT EXISTS settings (k INTEGER PRIMARY KEY NOT NULL CHECK (k = 1), body BLOB NOT NULL)');
            setSchema(d, SCHEMA);
          });
        }
        const store = new CommunityStore(d, key);
        store.load();
        return store;
      } catch (e) {
        db?.close();
        const damaged = e instanceof WrongKey || e instanceof ForeignSqliteError || isDamaged(e);
        if (attempt > 0 || !damaged) throw e;
        await asideSqlite(file);
      }
    }
  }

  private load(): void {
    const db = this.db!;
    const open = (blob: unknown, aad: Buffer): unknown => {
      if (!(blob instanceof Uint8Array)) return undefined;
      try {
        return openRow(this.key, blob, aad);
      } catch {
        return undefined;
      }
    };
    const st = db.prepare('SELECT body FROM settings WHERE k = 1').get() as { body?: unknown } | undefined;
    if (st) {
      const s = open(st.body, setAad()) as Partial<CommunitySettings> | undefined;
      // Settings that open with no key: the file is not this server's.
      if (typeof s !== 'object' || s === null) throw new WrongKey('settings');
      const n = s.notify as Partial<ApplyNotify> | undefined;
      const notify = n && typeof n.userId === 'string' && mailIdOk(n.accountId) && mailAddressOk(n.to) ? { notify: { userId: n.userId, accountId: n.accountId, to: n.to } } : {};
      this.set = { enabled: s.enabled === true, intro: typeof s.intro === 'string' ? s.intro : '', ...notify };
    }
    const badApps: string[] = [];
    for (const r of db.prepare('SELECT id, body FROM applications').all()) {
      const { id, body } = r as { id: unknown; body: unknown };
      if (typeof id !== 'string') continue;
      const a = ID.test(id) ? open(body, appAad(id)) : undefined;
      if (isApplication(a, id)) this.apps.set(id, a);
      else badApps.push(id);
    }
    const badOuts: string[] = [];
    for (const r of db.prepare('SELECT id, body FROM outcomes').all()) {
      const { id, body } = r as { id: unknown; body: unknown };
      if (typeof id !== 'string') continue;
      const o = ID.test(id) ? open(body, outAad(id)) : undefined;
      if (isOutcome(o, id)) this.outs.set(id, o);
      else badOuts.push(id);
    }
    // Rows but nothing opens: written with another key (rows that cannot open are never shown, so they go).
    if (!st && this.apps.size === 0 && this.outs.size === 0 && badApps.length + badOuts.length > 0) throw new WrongKey('rows');
    if (badApps.length + badOuts.length > 0) {
      transaction(db, () => {
        for (const id of badApps) db.prepare('DELETE FROM applications WHERE id = ?').run(id);
        for (const id of badOuts) db.prepare('DELETE FROM outcomes WHERE id = ?').run(id);
      });
      checkpoint(db);
    }
  }

  get settings(): CommunitySettings {
    return { ...this.set, ...(this.set.notify ? { notify: { ...this.set.notify } } : {}) };
  }

  applications(): Application[] {
    return [...this.apps.values()].map((a) => ({ ...a }));
  }

  application(id: string): Application | null {
    const a = this.apps.get(id);
    return a ? { ...a } : null;
  }

  byTokenHash(hash: string): Application | null {
    for (const a of this.apps.values()) if (a.tokenHash === hash) return { ...a };
    return null;
  }

  outcomes(): Outcome[] {
    return [...this.outs.values()].map((o) => ({ ...o }));
  }

  saveSettings(s: CommunitySettings): void {
    const db = this.db;
    if (db) transaction(db, () => db.prepare('INSERT INTO settings (k, body) VALUES (1, ?) ON CONFLICT(k) DO UPDATE SET body = excluded.body').run(sealRow(this.key, s, setAad())));
    this.set = { ...s };
  }

  /**
   * Writes (or replaces) applications and adds outcomes, deletes applications, in one transaction. A replaced row is
   * overwritten in place; when personal data was removed or rows deleted, the -wal is emptied so nothing old lingers.
   */
  change(c: { put?: Application[]; remove?: string[]; outcomes?: Outcome[]; dropOutcomes?: string[] }): void {
    const db = this.db;
    if (db) {
      transaction(db, () => {
        for (const a of c.put ?? []) db.prepare('INSERT INTO applications (id, body) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body').run(a.id, sealRow(this.key, a, appAad(a.id)));
        for (const id of c.remove ?? []) db.prepare('DELETE FROM applications WHERE id = ?').run(id);
        for (const o of c.outcomes ?? []) db.prepare('INSERT INTO outcomes (id, body) VALUES (?, ?)').run(o.id, sealRow(this.key, o, outAad(o.id)));
        for (const id of c.dropOutcomes ?? []) db.prepare('DELETE FROM outcomes WHERE id = ?').run(id);
      });
      // An update in place or a deletion: the old encrypted page must not stay in the -wal.
      if ((c.put?.length ?? 0) + (c.remove?.length ?? 0) + (c.dropOutcomes?.length ?? 0) > 0) checkpoint(db);
    }
    // Memory follows only what was written.
    for (const a of c.put ?? []) this.apps.set(a.id, { ...a });
    for (const id of c.remove ?? []) this.apps.delete(id);
    for (const o of c.outcomes ?? []) this.outs.set(o.id, { ...o });
    for (const id of c.dropOutcomes ?? []) this.outs.delete(id);
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}
