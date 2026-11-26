import type { DatabaseSync } from 'node:sqlite';
import { isBusy, openSqlite, removeSqlite, setSchema, transaction, type SqliteModule } from '../storage/sqlite.js';

export { loadSqlite, type SqliteLoader, type SqliteModule } from '../storage/sqlite.js';

/**
 * The SQLite file behind the metadata index (7.4.5): the notes are spread over 256 buckets by their id, one row per
 * bucket with the metadata of its notes encrypted by the caller, so a change writes one small row instead of the whole
 * snapshot. (One row per note was measured first: 10 000 single AES-GCM calls cost about 1 s on each start, more than
 * parsing all notes; 256 rows cost what the JSON snapshot costs.) It is only a cache: when it cannot be read it is
 * thrown away and the index is built from the notes again. Opening, marking and transactions come from the shared
 * SQLite base (`storage/sqlite.ts`, 7.5.0).
 */

export interface IndexRow {
  bucket: number;
  data: Buffer;
}

const SCHEMA = 1;

export class IndexDb {
  private constructor(private db: DatabaseSync | null) {}

  /**
   * Opens (or creates) the file and reads all rows. A damaged or foreign file is deleted and created anew; null when
   * that does not work either or another process holds it (the caller then keeps the JSON snapshot).
   */
  static async open(sqlite: SqliteModule, file: string): Promise<{ db: IndexDb; rows: IndexRow[] } | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await IndexDb.tryOpen(sqlite, file);
      } catch (e) {
        if (isBusy(e)) return null;
        await IndexDb.remove(file).catch(() => undefined);
      }
    }
    return null;
  }

  /** Deletes the file with its journal files (it must not be open). */
  static async remove(file: string): Promise<void> {
    await removeSqlite(file);
  }

  private static async tryOpen(sqlite: SqliteModule, file: string): Promise<{ db: IndexDb; rows: IndexRow[] }> {
    // WAL: a change is one small append; the file is a cache and never part of a backup (its name starts with a dot).
    const { db, version } = await openSqlite(sqlite, file, { schema: SCHEMA, synchronous: 'NORMAL' });
    try {
      if (version === 0) {
        transaction(db, () => {
          db.exec('CREATE TABLE IF NOT EXISTS buckets (bucket INTEGER PRIMARY KEY NOT NULL, data BLOB NOT NULL)');
          setSchema(db, SCHEMA);
        });
      }
      const rows: IndexRow[] = [];
      for (const r of db.prepare('SELECT bucket, data FROM buckets').all()) {
        const { bucket, data } = r as { bucket: unknown; data: unknown };
        if (typeof bucket !== 'number' || !(data instanceof Uint8Array)) throw new Error('index row of a wrong shape');
        rows.push({ bucket, data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) });
      }
      return { db: new IndexDb(db), rows };
    } catch (e) {
      db.close();
      throw e;
    }
  }

  /** Writes rows and deletes others in one transaction; `clear` empties the table first (new key). */
  write(upserts: IndexRow[], deletes: number[], clear: boolean): void {
    const db = this.db;
    if (!db) return;
    transaction(db, () => {
      if (clear) db.exec('DELETE FROM buckets');
      const put = db.prepare('INSERT INTO buckets (bucket, data) VALUES (?, ?) ON CONFLICT(bucket) DO UPDATE SET data = excluded.data');
      for (const r of upserts) put.run(r.bucket, r.data);
      const del = db.prepare('DELETE FROM buckets WHERE bucket = ?');
      for (const b of deletes) del.run(b);
    });
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}
