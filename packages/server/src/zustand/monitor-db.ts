import type { DatabaseSync } from 'node:sqlite';
import type { RecordedBackup } from '../backup.js';
import { asideSqlite, ForeignSqliteError, isDamaged, openSqlite, requireSqlite, setSchema, transaction, type SqliteLoader } from '../storage/sqlite.js';

/**
 * 7.5.0: `monitor.sqlite` in the data folder: the history of the backups and of the self-monitoring checks, and the
 * hash of the status address token. Numbers and states only (times, sizes, error codes such as ENOSPC, green/yellow/
 * red): no note content, no names, no paths, no addresses. The rows are therefore not encrypted (the exception to the
 * rule of `storage/sqlite.ts`): the checks run while the server is locked, when no key is in memory. A backup never
 * contains the file (it describes this machine). Everything older than 30 days is removed.
 *
 *   backups (at, kind, result, error, bytes, kept, second, second_error, ms)   one row per backup run
 *   checks  (at, name, sev, value)                                             one row per check and run
 *   events  (at, kind)                                                         server starts
 *   kv      (k, v)                                                             token hash, last restore test, …
 *   backup_files (place, name, sha256, size, at)                               7.5.1: the backups this server wrote
 *
 * `backup_files` (schema 2) holds the backups the server wrote, per place ('primary', 'second') with file name,
 * SHA-256 and size: only these count as backups (newest, restore test, deleting old ones), so a file somebody else put
 * into a backup folder is never used or deleted. The place is a word, not the folder's path; the rows are not purged by
 * age (a backup kept longer than 30 days stays known). A file of a newer schema (rollback) is never put aside: the
 * open fails with `NewerSqliteError` and the history stays off.
 */

export const MONITOR_FILE = 'monitor.sqlite';
export const KEEP_DAYS = 30;
const SCHEMA = 2;
export type BackupPlace = 'primary' | 'second';
const DAY = 86_400_000;

/** off: not set up (counts as good); green, yellow (warning), red (critical). */
export type CheckState = 'off' | 'green' | 'yellow' | 'red';
export const SEV: Record<CheckState, number> = { off: 0, green: 1, yellow: 2, red: 3 };
export const STATE_OF = ['off', 'green', 'yellow', 'red'] as const;

export interface BackupRow {
  at: number;
  kind: 'auto' | 'manual';
  result: 'made' | 'unchanged' | 'failed';
  error: string | null;
  bytes: number | null;
  kept: number | null;
  second: 'off' | 'ok' | 'failed';
  secondError: string | null;
  ms: number;
}

const short = (s: string | null): string | null => (s === null ? null : s.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40) || 'failed');

export class MonitorDb {
  private constructor(private readonly db: DatabaseSync) {}

  static async open(file: string, load?: SqliteLoader): Promise<MonitorDb> {
    const sqlite = requireSqlite(load);
    for (let attempt = 0; ; attempt++) {
      try {
        const { db, version } = await openSqlite(sqlite, file, { schema: SCHEMA, synchronous: 'NORMAL' });
        if (version === 0) {
          transaction(db, () => {
            db.exec(`CREATE TABLE IF NOT EXISTS backups (at INTEGER NOT NULL, kind TEXT NOT NULL, result TEXT NOT NULL, error TEXT, bytes INTEGER, kept INTEGER, second TEXT NOT NULL, second_error TEXT, ms INTEGER NOT NULL);
              CREATE INDEX IF NOT EXISTS backups_at ON backups(at);
              CREATE TABLE IF NOT EXISTS checks (at INTEGER NOT NULL, name TEXT NOT NULL, sev INTEGER NOT NULL, value REAL);
              CREATE INDEX IF NOT EXISTS checks_at ON checks(at);
              CREATE TABLE IF NOT EXISTS events (at INTEGER NOT NULL, kind TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
            setSchema(db, 1);
          });
        }
        if (version < 2) {
          transaction(db, () => {
            db.exec('CREATE TABLE IF NOT EXISTS backup_files (place TEXT NOT NULL, name TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (place, name))');
            setSchema(db, SCHEMA);
          });
        }
        return new MonitorDb(db);
      } catch (e) {
        // A damaged or foreign file holds only history: put aside, start a new one (once). A file of a newer schema
        // (NewerSqliteError) is not touched: the caller runs without history.
        if (attempt === 0 && (e instanceof ForeignSqliteError || isDamaged(e))) {
          await asideSqlite(file);
          continue;
        }
        throw e;
      }
    }
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // Already closed.
    }
  }

  addBackup(r: BackupRow): void {
    this.db.prepare('INSERT INTO backups (at, kind, result, error, bytes, kept, second, second_error, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(r.at, r.kind, r.result, short(r.error), r.bytes, r.kept, r.second, short(r.secondError), Math.round(r.ms));
  }

  backups(limit = 50): BackupRow[] {
    const rows = this.db.prepare('SELECT at, kind, result, error, bytes, kept, second, second_error, ms FROM backups ORDER BY at DESC, rowid DESC LIMIT ?').all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({ at: Number(r.at), kind: r.kind === 'manual' ? 'manual' : 'auto', result: r.result === 'made' ? 'made' : r.result === 'unchanged' ? 'unchanged' : 'failed', error: (r.error as string | null) ?? null, bytes: r.bytes === null ? null : Number(r.bytes), kept: r.kept === null ? null : Number(r.kept), second: r.second === 'ok' ? 'ok' : r.second === 'failed' ? 'failed' : 'off', secondError: (r.second_error as string | null) ?? null, ms: Number(r.ms) }));
  }

  addChecks(at: number, list: { name: string; state: CheckState; value: number | null }[]): void {
    transaction(this.db, () => {
      const st = this.db.prepare('INSERT INTO checks (at, name, sev, value) VALUES (?, ?, ?, ?)');
      for (const c of list) st.run(at, c.name, SEV[c.state], c.value);
    });
  }

  /** The worst state of every check per day (UTC), newest day first. */
  daily(now: number, days = KEEP_DAYS): { day: string; checks: Record<string, CheckState> }[] {
    const rows = this.db.prepare('SELECT at / 86400000 AS d, name, MAX(sev) AS sev FROM checks WHERE at >= ? GROUP BY d, name ORDER BY d DESC').all(now - days * DAY) as { d: number; name: string; sev: number }[];
    const out = new Map<number, Record<string, CheckState>>();
    for (const r of rows) {
      const d = Math.floor(Number(r.d));
      const m = out.get(d) ?? {};
      m[r.name] = STATE_OF[Math.max(0, Math.min(3, Number(r.sev)))] ?? 'off';
      out.set(d, m);
    }
    return [...out.entries()].map(([d, checks]) => ({ day: new Date(d * DAY).toISOString().slice(0, 10), checks }));
  }

  addEvent(at: number, kind: 'start'): void {
    this.db.prepare('INSERT INTO events (at, kind) VALUES (?, ?)').run(at, kind);
  }

  events(kind: 'start', since: number): number {
    const r = this.db.prepare('SELECT COUNT(*) AS n FROM events WHERE kind = ? AND at >= ?').get(kind, since) as { n: number };
    return Number(r.n);
  }

  get(k: string): string | null {
    const r = this.db.prepare('SELECT v FROM kv WHERE k = ?').get(k) as { v: string } | undefined;
    return r?.v ?? null;
  }

  set(k: string, v: string | null): void {
    if (v === null) this.db.prepare('DELETE FROM kv WHERE k = ?').run(k);
    else this.db.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v);
  }

  /** 7.5.1: a backup this server wrote (or copied) into a place. */
  recordFile(place: BackupPlace, b: RecordedBackup, at: number): void {
    this.db.prepare('INSERT INTO backup_files (place, name, sha256, size, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(place, name) DO UPDATE SET sha256 = excluded.sha256, size = excluded.size, at = excluded.at').run(place, b.name, b.sha256, b.size, at);
  }

  files(place: BackupPlace): RecordedBackup[] {
    const rows = this.db.prepare('SELECT name, sha256, size FROM backup_files WHERE place = ? ORDER BY name').all(place) as { name: string; sha256: string; size: number }[];
    return rows.map((r) => ({ name: String(r.name), sha256: String(r.sha256), size: Number(r.size) }));
  }

  forgetFile(place: BackupPlace, name: string): void {
    this.db.prepare('DELETE FROM backup_files WHERE place = ? AND name = ?').run(place, name);
  }

  /** Removes everything older than 30 days. */
  purge(now: number): void {
    const before = now - KEEP_DAYS * DAY;
    transaction(this.db, () => {
      for (const t of ['backups', 'checks', 'events']) this.db.prepare(`DELETE FROM ${t} WHERE at < ?`).run(before);
    });
  }

  count(table: 'backups' | 'checks' | 'events'): number {
    return Number((this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
  }
}
