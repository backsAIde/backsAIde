import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { access, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NoteStore } from '../src/storage/notes.js';
import { INDEX_DB_FILE, VaultIndex } from '../src/index/vault-index.js';
import { loadSqlite } from '../src/index/index-db.js';
import { validBackupPath } from '../src/backup.js';

// 7.4.5: parallel reading of the note files at start, and the SQLite snapshot of the index (node:sqlite, with the
// encrypted JSON snapshot where Node has none).

const sqlite = loadSqlite();
const noSqlite = { skip: sqlite ? false : 'this Node has no node:sqlite' };
const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false);

const fresh = async (n = 20): Promise<{ dir: string; key: Buffer; store: NoteStore }> => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-sql-'));
  const key = randomBytes(32);
  const store = await NoteStore.open(join(dir, 'notes'), key);
  for (let i = 0; i < n; i++) await store.put(`Ordner/N${i}.md`, `Titel geheimwort${i} #heimlichtag [[N${(i + 1) % n}]]`, null);
  return { dir, key, store };
};

/** All rows of the index file as they lie on disk. */
const rows = (dir: string): { bucket: number; data: Uint8Array }[] => {
  if (!sqlite) return [];
  const db = new sqlite.DatabaseSync(join(dir, INDEX_DB_FILE));
  try {
    return db.prepare('SELECT bucket, data FROM buckets ORDER BY bucket').all() as { bucket: number; data: Uint8Array }[];
  } finally {
    db.close();
  }
};
/** The row a note lies in (first byte of its id), and how many rows the live notes of a store fill. */
const bucket = (id: string): number => Number.parseInt(id.slice(0, 2), 16);
const buckets = (s: NoteStore): number => new Set(s.list().map((n) => bucket(n.id))).size;
const same = (a: Uint8Array | undefined, b: Uint8Array): boolean => a !== undefined && Buffer.from(a).equals(Buffer.from(b));

const picture = async (s: NoteStore): Promise<string> => JSON.stringify({ rev: s.revision, list: s.list(), changes: s.changes(0), at: s.list().map((n) => s.get(n.path)?.id), trash: await s.trash() });

test('note store: opening with parallel reads gives exactly the store that was written (records, tombstones, revisions)', async () => {
  const { dir, key, store } = await fresh(200);
  // Renames, deletes, a purge and a path taken again after a delete: tombstones and their owners must come back alike.
  for (let i = 0; i < 40; i++) await store.move(`Ordner/N${i}.md`, `Neu/N${i}.md`, 'any');
  for (let i = 40; i < 60; i++) await store.delete(`Ordner/N${i}.md`, 'any');
  for (let i = 40; i < 50; i++) await store.put(`Ordner/N${i}.md`, `wieder ${i}`, null);
  await store.purge('Ordner/N55.md');
  const before = await picture(store);
  const a = await NoteStore.open(join(dir, 'notes'), key);
  const b = await NoteStore.open(join(dir, 'notes'), key);
  assert.equal(await picture(a), before);
  assert.equal(await picture(b), before);
  assert.equal(a.revision, store.revision);
  // A damaged file still stops the opening, as before.
  await writeFile(join(dir, 'notes', a.fileOf(a.get('Neu/N1.md')?.id ?? '')), randomBytes(80));
  await assert.rejects(NoteStore.open(join(dir, 'notes'), key));
});

test('index sqlite: encrypted rows, restored on the next start, a change rewrites only its own row', noSqlite, async () => {
  const { dir, key, store } = await fresh();
  const first = await VaultIndex.attach(store, dir, key);
  assert.equal(first.parsed, 20);
  await first.flush();
  first.close();
  assert.ok(await exists(join(dir, INDEX_DB_FILE)));
  assert.ok(!(await exists(join(dir, 'index.bin'))), 'no JSON snapshot next to the SQLite file');
  const r1 = rows(dir);
  assert.equal(r1.length, buckets(store));
  // Titles, tags and links are not in the file in plain text (the WAL is merged into it on close).
  const raw = await readFile(join(dir, INDEX_DB_FILE), 'latin1');
  for (const word of ['geheimwort', 'heimlichtag', 'Ordner/N']) assert.ok(!raw.includes(word), `${word} in plain text`);
  if (process.platform !== 'win32') assert.equal((await stat(join(dir, INDEX_DB_FILE))).mode & 0o777, 0o600);

  const reopened = await NoteStore.open(join(dir, 'notes'), key);
  const second = await VaultIndex.attach(reopened, dir, key);
  assert.equal(second.parsed, 0, 'nothing is parsed with a complete file');
  assert.equal(second.fingerprint(), (await VaultIndex.rebuild(reopened)).fingerprint());
  const n3 = reopened.get('Ordner/N3.md');
  const n4 = reopened.get('Ordner/N4.md');
  assert.ok(n3 && n4);
  await reopened.put('Ordner/N3.md', 'geändert #neu', n3.rev);
  await reopened.delete('Ordner/N4.md', 'any');
  await second.flush();
  second.close();
  const r2 = rows(dir);
  assert.equal(r2.length, buckets(reopened), 'a row left without notes is deleted');
  const changed = r1.filter((r) => !same(r2.find((x) => x.bucket === r.bucket)?.data, r.data)).map((r) => r.bucket);
  assert.deepEqual(changed.sort(), [...new Set([bucket(n3.id), bucket(n4.id)])].sort(), 'only the rows of the two notes changed');

  const third = await VaultIndex.attach(await NoteStore.open(join(dir, 'notes'), key), dir, key);
  assert.equal(third.parsed, 0);
  assert.deepEqual(third.withTag('neu', () => true), ['Ordner/N3.md']);
  third.close();
});

test('index sqlite: rows are bound to their place and entries to the note state; swapped or replayed rows are not believed', noSqlite, async () => {
  const { dir, key, store } = await fresh();
  const idx = await VaultIndex.attach(store, dir, key);
  await idx.flush();
  const n1 = store.get('Ordner/N1.md');
  assert.ok(n1 && sqlite);
  const old = rows(dir).find((r) => r.bucket === bucket(n1.id));
  assert.ok(old);
  // A replay: the note changes, then the row from before is put back.
  await store.put('Ordner/N1.md', 'neu #wiedergeholt', n1.rev);
  await idx.flush();
  idx.close();
  let db = new sqlite.DatabaseSync(join(dir, INDEX_DB_FILE));
  db.prepare('UPDATE buckets SET data = ? WHERE bucket = ?').run(old.data, old.bucket);
  db.close();
  const replayed = await VaultIndex.attach(store, dir, key);
  assert.ok(replayed.parsed >= 1);
  assert.deepEqual(replayed.withTag('wiedergeholt', () => true), ['Ordner/N1.md'], 'the old entry is not used');
  assert.equal(replayed.fingerprint(), (await VaultIndex.rebuild(store)).fingerprint());
  await replayed.flush();
  replayed.close();

  // Two rows swapped: both fail and their notes are parsed again.
  const [a, b] = rows(dir);
  assert.ok(a && b);
  db = new sqlite.DatabaseSync(join(dir, INDEX_DB_FILE));
  db.prepare('UPDATE buckets SET data = ? WHERE bucket = ?').run(b.data, a.bucket);
  db.prepare('UPDATE buckets SET data = ? WHERE bucket = ?').run(a.data, b.bucket);
  db.close();
  const swapped = await VaultIndex.attach(store, dir, key);
  assert.equal(swapped.parsed, store.list().filter((n) => bucket(n.id) === a.bucket || bucket(n.id) === b.bucket).length);
  assert.equal(swapped.fingerprint(), (await VaultIndex.rebuild(store)).fingerprint());
  await swapped.flush();
  swapped.close();
  const fixed = await VaultIndex.attach(store, dir, key);
  assert.equal(fixed.parsed, 0, 'the rows were written anew');
  fixed.close();
});

test('index sqlite: a new data key rewrites every row', noSqlite, async () => {
  const { dir, key, store } = await fresh();
  const idx = await VaultIndex.attach(store, dir, key);
  await idx.flush();
  const before = rows(dir);
  const newKey = randomBytes(32);
  await idx.rekey(newKey);
  idx.close();
  const after = rows(dir);
  assert.equal(after.length, before.length);
  for (const r of after) assert.ok(!same(before.find((x) => x.bucket === r.bucket)?.data, r.data));
  const withNew = await VaultIndex.attach(store, dir, newKey);
  assert.equal(withNew.parsed, 0);
  withNew.close();
  const withOld = await VaultIndex.attach(store, dir, key);
  assert.equal(withOld.parsed, 20, 'the old key opens nothing');
  withOld.close();
});

test('index sqlite: after a new data key no row of the old key is left in the file, its free pages or the WAL (security review 7.4.5)', noSqlite, async () => {
  const { dir, key, store } = await fresh(200);
  const first = await VaultIndex.attach(store, dir, key);
  await first.flush();
  first.close();
  const idx = await VaultIndex.attach(store, dir, key);
  // A change after the start puts rows of the old key into the WAL too.
  const n1 = store.get('Ordner/N1.md');
  assert.ok(n1);
  await store.put('Ordner/N1.md', 'geändert', n1.rev);
  await idx.flush();
  const old = rows(dir).map((r) => Buffer.from(r.data).subarray(12, 44));
  assert.ok(old.length > 10);
  await idx.rekey(randomBytes(32));
  const left = async (): Promise<number> => {
    const disk = Buffer.concat(await Promise.all([INDEX_DB_FILE, `${INDEX_DB_FILE}-wal`, `${INDEX_DB_FILE}-shm`].map((f) => readFile(join(dir, f)).catch(() => Buffer.alloc(0)))));
    return old.filter((o) => disk.includes(o)).length;
  };
  assert.equal(await left(), 0, 'while open');
  idx.close();
  assert.equal(await left(), 0, 'after closing');
  assert.equal(rows(dir).length, buckets(store));
});

test('index sqlite: a damaged or foreign file is replaced and the index is built from the notes', noSqlite, async () => {
  const { dir, key, store } = await fresh();
  const want = (await VaultIndex.rebuild(store)).fingerprint();
  await writeFile(join(dir, INDEX_DB_FILE), randomBytes(5000));
  const damaged = await VaultIndex.attach(store, dir, key);
  assert.equal(damaged.parsed, 20);
  assert.equal(damaged.fingerprint(), want);
  await damaged.flush();
  damaged.close();
  assert.equal(rows(dir).length, buckets(store), 'a fresh file was made');

  assert.ok(sqlite);
  const foreign = new sqlite.DatabaseSync(join(dir, INDEX_DB_FILE));
  foreign.exec('PRAGMA application_id = 12345');
  foreign.close();
  const second = await VaultIndex.attach(store, dir, key);
  assert.equal(second.parsed, 20, 'a SQLite file of another program is not used');
  assert.equal(second.fingerprint(), want);
  second.close();

  // Another SQLite file with a table of the same name but other columns.
  const { dir: d2, key: k2, store: s2 } = await fresh(3);
  const other = new sqlite.DatabaseSync(join(d2, INDEX_DB_FILE));
  other.exec('CREATE TABLE buckets (x TEXT)');
  other.close();
  const third = await VaultIndex.attach(s2, d2, k2);
  assert.equal(third.parsed, 3);
  await third.flush();
  third.close();
  assert.equal(rows(d2).length, buckets(s2));
});

test('index sqlite: an index.bin of before is read once, then the SQLite file is used and index.bin goes', noSqlite, async () => {
  const { dir, key, store } = await fresh();
  const old = await VaultIndex.attach(store, dir, key, () => null);
  await old.flush();
  old.close();
  assert.ok(await exists(join(dir, 'index.bin')));
  assert.ok(!(await exists(join(dir, INDEX_DB_FILE))), 'without node:sqlite no SQLite file is made');
  const migrated = await VaultIndex.attach(store, dir, key);
  assert.equal(migrated.parsed, 0, 'the JSON snapshot spared the parsing');
  await migrated.flush();
  migrated.close();
  assert.ok(!(await exists(join(dir, 'index.bin'))));
  assert.equal(rows(dir).length, buckets(store));
  const next = await VaultIndex.attach(store, dir, key);
  assert.equal(next.parsed, 0);
  next.close();
});

test('index sqlite: without node:sqlite the JSON snapshot works as before; the file never goes into a backup', async () => {
  const { dir, key, store } = await fresh();
  const idx = await VaultIndex.attach(store, dir, key, () => null);
  await idx.flush();
  idx.close();
  const again = await VaultIndex.attach(store, dir, key, () => null);
  assert.equal(again.parsed, 0);
  again.close();
  assert.ok(!(await exists(join(dir, INDEX_DB_FILE))));
  for (const f of [INDEX_DB_FILE, `${INDEX_DB_FILE}-wal`, `${INDEX_DB_FILE}-shm`]) assert.equal(validBackupPath(`vaults/abc/${f}`), false);
  assert.equal(validBackupPath('vaults/abc/index.bin'), true);
});
