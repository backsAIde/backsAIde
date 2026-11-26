import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPlainTarget, automaticBackup, backupFileName, BACKUP_NAME, knownBackups, tmpBeside, writeBackupFile, type BackupLedger, type RecordedBackup } from '../src/backup.js';
import { ApplicationService, SENDERS_MAX } from '../src/app/applications.js';
import { SenderWindow } from '../src/api/rest/zustand.js';
import { Service } from '../src/service.js';
import { CHAT_MAX_MESSAGES, CHAT_MAX_PER_SENDER, ChatLog } from '../src/storage/chat.js';
import { COMMUNITY_DB_FILE, CommunityStore } from '../src/storage/community.js';
import { loadSqlite, NewerSqliteError, snapshotSqlite, SQLITE_APP_ID } from '../src/storage/sqlite.js';
import { Zustand } from '../src/zustand/center.js';
import { MonitorDb, MONITOR_FILE } from '../src/zustand/monitor-db.js';
import { boot, destroyPeers } from './support/collab-boot.js';

/**
 * 7.5.1: fixes of the independent security review of 7.5.0 (findings 2 to 7) and of the Playwright run (A): temporary
 * backup files never follow a planted link; only backups the server recorded count, are tested and deleted; a SQLite
 * file of a newer version is never put aside; rate limit maps stay bounded without resetting active limits; chat
 * moderation and the per-sender share; the SQLite snapshot opens read-only and never copies a busy file raw; the checks
 * run again right after a backup.
 */

after(() => destroyPeers());

const sqlite = loadSqlite()!;
const noPause = <T>(fn: () => Promise<T>): Promise<T> => fn();
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** Can this machine make symbolic links (Windows needs a privilege or developer mode)? */
async function canSymlink(): Promise<boolean> {
  const d = await mkdtemp(join(tmpdir(), 'bsa-ln-'));
  try {
    await writeFile(join(d, 'a'), 'x');
    await symlink(join(d, 'a'), join(d, 'b'));
    return true;
  } catch {
    return false;
  } finally {
    await rm(d, { recursive: true, force: true });
  }
}

async function dataDir(): Promise<string> {
  const data = await mkdtemp(join(tmpdir(), 'bsa-r751-'));
  await writeFile(join(data, 'keys.json'), JSON.stringify({ v: 1, entries: [] }));
  await writeFile(join(data, 'settings.bin'), Buffer.alloc(64, 7));
  return data;
}

function memLedger(): BackupLedger & { rows: Map<string, RecordedBackup> } {
  const rows = new Map<string, RecordedBackup>();
  return { rows, known: () => [...rows.values()], record: (b) => void rows.set(b.name, b), forget: (n) => void rows.delete(n) };
}

function zustandFor(data: string, primary: string | null, second: string | null = null, clock = { t: Date.parse('2026-11-24T10:00:00Z') }) {
  return new Zustand({
    dataDir: data,
    envPrimary: primary,
    envSecond: second,
    pause: noPause,
    masterKey: () => null,
    failedSignIns: () => 0,
    ownerRechner: () => null,
    now: () => clock.t,
    disk: async () => ({ free: 50e9, total: 100e9 }),
    memory: () => ({ free: 50, total: 100 }),
  });
}

// ---- finding 2: temporary files ----

test('finding 2: temporary names are random and created exclusively; a link or folder at the final name is refused', async () => {
  const d = await mkdtemp(join(tmpdir(), 'bsa-r751-tmp-'));
  const a = tmpBeside(d, 'x.bsa');
  const b = tmpBeside(d, 'x.bsa');
  assert.notEqual(a, b);
  assert.match(a, /\.x\.bsa\.[0-9a-f]{16}\.tmp$/);
  // `wx`: an existing file at the temporary name is never opened (the write fails instead of following it).
  await writeFile(a, 'planted');
  const { createWriteStream } = await import('node:fs');
  await assert.rejects(new Promise((res, rej) => createWriteStream(a, { flags: 'wx' }).once('open', res).once('error', rej)), /EEXIST/);
  await mkdir(join(d, 'folder'));
  await assert.rejects(assertPlainTarget(join(d, 'folder')), /not a plain file/);
  await writeFile(join(d, 'plain'), 'x');
  await assertPlainTarget(join(d, 'plain'));
  await assertPlainTarget(join(d, 'missing'));
});

test('finding 2: a planted symlink at the final name or the old temporary name is never written through', async (t) => {
  if (!(await canSymlink())) return t.skip('symbolic links need a privilege on this machine');
  const data = await dataDir();
  const bk = await mkdtemp(join(tmpdir(), 'bsa-r751-bk-'));
  const victim = join(await mkdtemp(join(tmpdir(), 'bsa-r751-victim-')), 'victim.txt');
  await writeFile(victim, 'untouched');
  const when = new Date(2026, 10, 24, 10, 0);
  const name = backupFileName(when);
  // The fixed temporary name of 7.5.0 and the final name both point at the victim.
  await symlink(victim, join(bk, `.${name}.tmp`));
  await symlink(victim, join(bk, name));
  await assert.rejects(automaticBackup(data, bk, noPause, when, memLedger()), /not a plain file/);
  assert.equal(await readFile(victim, 'utf8'), 'untouched');
  assert.ok((await lstat(join(bk, name))).isSymbolicLink(), 'the link stays, nothing was renamed over it');
  // writeBackupFile (the 6.0 migration) the same.
  const target = join(bk, 'migration.bsa');
  await symlink(victim, target);
  await assert.rejects(writeBackupFile(data, noPause, target), /not a plain file/);
  assert.equal(await readFile(victim, 'utf8'), 'untouched');
  // The second place: a link at the copy's name is refused, the victim stays.
  const usb = await mkdtemp(join(tmpdir(), 'bsa-r751-usb-'));
  const z = zustandFor(data, bk, usb);
  await z.ready();
  await rm(join(bk, name));
  await rm(join(bk, `.${name}.tmp`));
  await symlink(victim, join(usb, name));
  const row = await (await z.startBackupNow()).done;
  assert.equal(row.result, 'made');
  assert.equal(row.second, 'failed');
  assert.equal(row.secondError, 'unsafe_target');
  assert.equal(await readFile(victim, 'utf8'), 'untouched');
  z.stop();
});

// ---- finding 3: only recorded backups ----

test('finding 3: planted files are never the newest, never restore-tested and never deleted; recorded ones are kept to "keep"', async () => {
  const data = await dataDir();
  const bk = await mkdtemp(join(tmpdir(), 'bsa-r751-bk3-'));
  await writeFile(join(data, 'backup-config.json'), JSON.stringify({ keep: 2, offerDays: 7 }));
  const clock = { t: Date.parse('2026-11-24T10:00:00Z') };
  const z = zustandFor(data, bk, null, clock);
  await z.ready();
  // A planted "backup" that sorts after every real one, and one that sorts first.
  const late = 'backsAIde-Sicherung-2099-01-01_00-00.bsa';
  const early = 'backsAIde-Sicherung-2000-01-01_00-00.bsa';
  await writeFile(join(bk, late), 'not a backup');
  await writeFile(join(bk, early), 'not a backup either');
  await assert.rejects(z.startRestoreTest(), /no_backup/, 'a planted file is no backup');
  for (let i = 0; i < 3; i++) {
    await writeFile(join(data, 'settings.bin'), Buffer.alloc(64, i));
    clock.t += 3 * 60_000 + 60_000;
    const r = await (await z.startBackupNow()).done;
    assert.equal(r.result, 'made');
  }
  const names = (await readdir(bk)).filter((n) => BACKUP_NAME.test(n)).sort();
  // Two recorded (keep = 2) and both planted files: nothing unknown was deleted.
  assert.equal(names.length, 4);
  assert.ok(names.includes(late) && names.includes(early));
  const over = (await z.backupOverview()) as { primary: { kept: number } };
  assert.equal(over.primary.kept, 2);
  // The restore test takes the newest recorded backup, not the planted one that sorts last.
  const rt = await (await z.startRestoreTest()).done;
  assert.equal(rt.result, 'ok', JSON.stringify(rt));
  // A recorded backup swapped for another file of the same size fails the test (SHA-256 compared while reading).
  const known = (await knownBackups(bk, await z.primaryLedger())).at(-1)!;
  const other = (await knownBackups(bk, await z.primaryLedger())).at(0)!;
  const bytes = await readFile(join(bk, other.name));
  if (bytes.length === known.size) {
    await writeFile(join(bk, known.name), bytes);
    const swapped = await (await z.startRestoreTest()).done;
    assert.equal(swapped.result, 'failed');
    assert.equal(swapped.error, 'mismatch');
  }
  // Stored in monitor.sqlite: names, hashes, sizes; never a path.
  const db = new sqlite.DatabaseSync(join(data, MONITOR_FILE), { readOnly: true });
  const rows = db.prepare('SELECT place, name, sha256, size FROM backup_files').all() as { place: string; name: string; sha256: string; size: number }[];
  db.close();
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.place === 'primary' && BACKUP_NAME.test(r.name) && /^[0-9a-f]{64}$/.test(r.sha256)));
  z.stop();
});

test('finding 3: an unchanged store still writes one recorded backup when the last one is not recorded (upgrade from 7.5.0)', async () => {
  const data = await dataDir();
  const bk = await mkdtemp(join(tmpdir(), 'bsa-r751-bk3b-'));
  // 7.5.0 wrote one without a record.
  assert.equal(await automaticBackup(data, bk, noPause, new Date(2026, 10, 20, 10, 0)), 'made');
  const ledger = memLedger();
  assert.equal(await automaticBackup(data, bk, noPause, new Date(2026, 10, 24, 10, 0), ledger), 'made');
  assert.equal(ledger.rows.size, 1);
  assert.equal([...ledger.rows.values()][0]?.sha256, sha(await readFile(join(bk, backupFileName(new Date(2026, 10, 24, 10, 0))))));
  // Now nothing changed and the last one is recorded: unchanged; the 7.5.0 file stays.
  assert.equal(await automaticBackup(data, bk, noPause, new Date(2026, 10, 25, 10, 0), ledger), 'unchanged');
  assert.equal((await readdir(bk)).filter((n) => BACKUP_NAME.test(n)).length, 2);
});

test('monitor.sqlite: schema 1 of 7.5.0 is moved to schema 2 (backup_files), its history kept', async () => {
  const data = await dataDir();
  const file = join(data, MONITOR_FILE);
  const db = new sqlite.DatabaseSync(file);
  db.exec(`CREATE TABLE backups (at INTEGER NOT NULL, kind TEXT NOT NULL, result TEXT NOT NULL, error TEXT, bytes INTEGER, kept INTEGER, second TEXT NOT NULL, second_error TEXT, ms INTEGER NOT NULL);
    CREATE TABLE checks (at INTEGER NOT NULL, name TEXT NOT NULL, sev INTEGER NOT NULL, value REAL);
    CREATE TABLE events (at INTEGER NOT NULL, kind TEXT NOT NULL);
    CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    INSERT INTO kv (k, v) VALUES ('status_token', 'abc');
    PRAGMA application_id = ${SQLITE_APP_ID}; PRAGMA user_version = 1;`);
  db.close();
  const m = await MonitorDb.open(file);
  assert.equal(m.get('status_token'), 'abc');
  m.recordFile('primary', { name: 'x.bsa', sha256: 'f'.repeat(64), size: 3 }, 1);
  assert.deepEqual(m.files('primary'), [{ name: 'x.bsa', sha256: 'f'.repeat(64), size: 3 }]);
  m.close();
});

// ---- finding 4: newer schema ----

function bumpSchema(file: string, version: number): void {
  const db = new sqlite.DatabaseSync(file);
  db.exec(`PRAGMA application_id = ${SQLITE_APP_ID}; PRAGMA user_version = ${version};`);
  db.close();
}

test('finding 4: a monitor.sqlite of a newer version is left alone; history off, the backups still run', async () => {
  const data = await dataDir();
  const file = join(data, MONITOR_FILE);
  (await MonitorDb.open(file)).close();
  bumpSchema(file, 99);
  await assert.rejects(MonitorDb.open(file), NewerSqliteError);
  const bk = await mkdtemp(join(tmpdir(), 'bsa-r751-bk4-'));
  const z = zustandFor(data, bk);
  await z.ready();
  const over = (await z.backupOverview()) as { historyOff: string | null };
  assert.equal(over.historyOff, 'newer_schema');
  const row = await (await z.startBackupNow()).done;
  assert.equal(row.result, 'made');
  z.stop();
  assert.ok(!(await readdir(data)).some((n) => n.includes('.bad')), 'not put aside');
  const db = new sqlite.DatabaseSync(file, { readOnly: true });
  assert.equal(Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), 99);
  db.close();
});

test('finding 4: a damaged or foreign monitor.sqlite is still put aside (only those)', async () => {
  const data = await dataDir();
  const file = join(data, MONITOR_FILE);
  const db = new sqlite.DatabaseSync(file);
  db.exec('PRAGMA application_id = 12345; CREATE TABLE x (y);');
  db.close();
  (await MonitorDb.open(file)).close();
  assert.ok((await readdir(data)).includes(`${MONITOR_FILE}.bad`));
});

test('finding 4: a chat.sqlite of a newer version: the vault opens, the chat is unavailable (503), the file untouched', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r751-chat4-'));
  const s1 = new Service({ dataDir: dir });
  const first = await s1.initialize('Laptop');
  assert.ok(first);
  const owner = s1.users.owner().id;
  const vault = await s1.vaults.create('Team', 'shared', owner);
  await s1.chat.post({ userId: owner, keyId: '', claude: false }, vault.id, 'hallo');
  await s1.close();
  const file = join(dir, 'vaults', vault.id, 'chat.sqlite');
  bumpSchema(file, 7);
  await assert.rejects(ChatLog.open(file, vault.id, Buffer.alloc(32)), NewerSqliteError);
  const s2 = new Service({ dataDir: dir });
  await s2.initialize('Laptop');
  assert.ok(await s2.authenticate(first.token, 'test'));
  assert.equal(s2.vaults.chat(vault.id), null);
  assert.ok(s2.vaults.store(vault.id), 'the vault itself is open');
  assert.throws(() => s2.chat.list({ userId: owner, keyId: '', claude: false }, vault.id), /unavailable/);
  assert.ok(!(await readdir(join(dir, 'vaults', vault.id))).some((n) => n.includes('.bad')));
  await s2.close();
});

test('finding 4: a community.sqlite of a newer version: the server opens, applications unavailable, the file untouched', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r751-comm4-'));
  const s1 = new Service({ dataDir: dir });
  const first = await s1.initialize('Laptop');
  assert.ok(first);
  await s1.close();
  const file = join(dir, COMMUNITY_DB_FILE);
  bumpSchema(file, 5);
  await assert.rejects(CommunityStore.open(file, Buffer.alloc(32)), NewerSqliteError);
  const s2 = new Service({ dataDir: dir });
  await s2.initialize('Laptop');
  assert.ok(await s2.authenticate(first.token, 'test'));
  assert.equal(s2.applicationsUnavailable, true);
  assert.throws(() => s2.applications, /unavailable/);
  assert.ok(!(await readdir(dir)).some((n) => n.startsWith(`${COMMUNITY_DB_FILE}.bad`)));
  await s2.close();
});

// ---- finding 5: rate limit maps ----

test('finding 5: status address limiter: full of active senders a new one waits, nobody is reset; expired ones make room', () => {
  const w = new SenderWindow(3, 60_000, 10);
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(w.allow('victim', t0), true);
  assert.equal(w.allow('victim', t0), false);
  for (let i = 0; i < 9; i++) assert.equal(w.allow(`s${i}`, t0 + 1000), true);
  assert.equal(w.allow('new', t0 + 2000), false, 'full: a new sender waits');
  assert.equal(w.allow('victim', t0 + 2000), false, 'the active limit is not reset');
  assert.equal(w.size, 10);
  // The victim's window has expired: it makes room (only expired entries go).
  assert.equal(w.allow('new', t0 + 60_500), true);
  assert.equal(w.size, 10);
  assert.equal(w.allow('s0', t0 + 60_500), true);
});

test('finding 5: applications: wrong status links are pruned like the tries, bounded, active senders never reset', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r751-app5-'));
  const store = await CommunityStore.open(join(dir, COMMUNITY_DB_FILE), Buffer.alloc(32, 1));
  const clock = { t: 1_000_000_000 };
  const svc = new ApplicationService({} as Service, store, () => clock.t);
  const fails = (svc as unknown as { statusFails: Map<string, number[]> }).statusFails;
  for (let i = 0; i < SENDERS_MAX; i++) fails.set(`old${i}`, [clock.t - 2 * 3_600_000]);
  assert.throws(() => svc.status('x'.repeat(43), 'a-sender'), /not_found/);
  assert.ok(fails.size < 10, `expired senders were pruned (${fails.size} left)`);
  // Full of active senders: a new one is refused (rate), the active ones keep their counts.
  fails.clear();
  for (let i = 0; i < SENDERS_MAX; i++) fails.set(`act${i}`, [clock.t - 1000]);
  assert.throws(() => svc.status('x'.repeat(43), 'another'), /rate/);
  assert.equal(fails.size, SENDERS_MAX);
  store.close();
});

// ---- finding 6: chat flooding ----

test('finding 6: one sender holds at most half of the cap; their own oldest go first, the others stay', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r751-chat6-'));
  const log = await ChatLog.open(join(dir, 'chat.sqlite'), 'v1', Buffer.alloc(32, 2));
  await log.add({ at: 1, from: 'anna', name: 'Anna', text: 'wichtig' });
  for (let i = 0; i < CHAT_MAX_PER_SENDER + 50; i++) await log.add({ at: 2, from: 'flood', name: 'F', text: `f${i}` });
  const flood = log.all.filter((m) => m.from === 'flood');
  assert.equal(flood.length, CHAT_MAX_PER_SENDER);
  assert.equal(flood[0]?.text, 'f50', 'the flooder\'s oldest went first');
  assert.deepEqual(log.all.filter((m) => m.from === 'anna').map((m) => m.text), ['wichtig']);
  assert.ok(log.all.length <= CHAT_MAX_MESSAGES);
  log.close();
  // On disk the same after reopening.
  const again = await ChatLog.open(join(dir, 'chat.sqlite'), 'v1', Buffer.alloc(32, 2));
  assert.equal(again.all.filter((m) => m.from === 'flood').length, CHAT_MAX_PER_SENDER);
  assert.equal(again.all[0]?.text, 'wichtig');
  again.close();
});

test('finding 6: the vault owner (and an admin who is a member) removes any message: a notice without content stays', async () => {
  const b = await boot();
  try {
    const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
    const v = (made.body.vault as { id: string }).id;
    const editor = await b.member('Erika');
    const reader = await b.member('Rudi');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${editor.userId}`, { role: 'editor' })).status, 200);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${reader.userId}`, { role: 'reader' })).status, 200);
    const m = (await b.call(editor, 'POST', `/v3/vaults/${v}/chat`, { text: 'Spam Spam Geheimwort' })).body.message as { id: string; seq: number };
    const mine = (await b.call(reader, 'POST', `/v3/vaults/${v}/chat`, { text: 'meins' })).body.message as { id: string };
    // A reader neither moderates nor deletes others' messages; the list says who may.
    assert.equal((await b.call(reader, 'DELETE', `/v3/vaults/${v}/chat/${m.id}`)).status, 403);
    assert.equal((await b.call(reader, 'GET', `/v3/vaults/${v}/chat`)).body.mayModerate, false);
    assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${v}/chat`)).body.mayModerate, true);
    assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/chat/${m.id}`)).status, 200);
    const list = (await b.call(reader, 'GET', `/v3/vaults/${v}/chat`)).body.messages as { id: string; seq: number; text: string; sys?: { kind: string }; name: string }[];
    const notice = list.find((x) => x.id === m.id);
    assert.deepEqual(notice?.sys, { kind: 'removed' });
    assert.equal(notice?.text, '');
    assert.equal(notice?.seq, m.seq, 'in place: no new row');
    assert.equal(list.length, 2);
    // Nothing of the text is left in the file or its -wal.
    const file = join(b.dir, 'vaults', v, 'chat.sqlite');
    for (const f of [file, `${file}-wal`]) assert.ok(!(await readFile(f).catch(() => Buffer.alloc(0))).includes('Geheimwort'));
    // A notice cannot be removed; the reader still deletes their own message.
    assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/chat/${m.id}`)).status, 403);
    assert.equal((await b.call(reader, 'DELETE', `/v3/vaults/${v}/chat/${mine.id}`)).status, 200);
  } finally {
    await b.close();
  }
});

// ---- finding 7: SQLite snapshot ----

test('finding 7: the snapshot opens read-only, never creates a missing file, and fails on a busy file instead of copying it raw', async () => {
  const d = await mkdtemp(join(tmpdir(), 'bsa-r751-snap-'));
  await assert.rejects(snapshotSqlite(join(d, 'missing.sqlite'), join(d, 'out1.sqlite')));
  assert.ok(!(await readdir(d)).includes('missing.sqlite'), 'the missing file was not created');
  assert.ok(!(await readdir(d)).includes('out1.sqlite'));
  const src = join(d, 'a.sqlite');
  const w = new sqlite.DatabaseSync(src);
  w.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (x); INSERT INTO t VALUES ('neu');");
  // The newest row is still only in the -wal: the snapshot has it.
  await snapshotSqlite(src, join(d, 'out2.sqlite'));
  const c = new sqlite.DatabaseSync(join(d, 'out2.sqlite'), { readOnly: true });
  assert.equal((c.prepare('SELECT x FROM t').get() as { x: string }).x, 'neu');
  c.close();
  // An exclusive lock: tried again, then the error, no raw copy.
  w.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; INSERT INTO t VALUES (2);');
  await assert.rejects(snapshotSqlite(src, join(d, 'out3.sqlite'), loadSqlite, { attempts: 2, waitMs: 10 }), /locked|busy/i);
  assert.ok(!(await readdir(d)).includes('out3.sqlite'));
  w.exec('ROLLBACK');
  w.close();
  // A file that is no database at all is still taken as it is (the backup keeps it).
  await writeFile(join(d, 'junk.sqlite'), Buffer.alloc(4096, 1));
  await snapshotSqlite(join(d, 'junk.sqlite'), join(d, 'out4.sqlite'));
  assert.deepEqual(await readFile(join(d, 'out4.sqlite')), Buffer.alloc(4096, 1));
});

// ---- A (Playwright run): the checks follow a backup at once ----

test('A: after "Jetzt sichern", a restore test and a folder change the checks run again at once (status address green)', async () => {
  const data = await dataDir();
  const bk = await mkdtemp(join(tmpdir(), 'bsa-r751-bkA-'));
  const z = zustandFor(data, bk);
  await z.ready();
  await z.runChecks();
  assert.equal((await z.publicStatus()).checks.find((c) => c.name === 'backup')?.state, 'yellow');
  await (await z.startBackupNow()).done;
  // No 10 minutes passed (the fake clock stands still): the stored round is already the new one.
  assert.equal((await z.publicStatus()).checks.find((c) => c.name === 'backup')?.state, 'green');
  await (await z.startRestoreTest()).done;
  assert.equal((await z.publicStatus()).checks.find((c) => c.name === 'restore')?.state, 'green');
  z.stop();
  // A folder change by the owner (not from the environment).
  const z2 = zustandFor(data, null);
  await z2.ready();
  await z2.setTargets({ primary: null });
  await z2.runChecks();
  assert.equal((await z2.publicStatus()).checks.find((c) => c.name === 'backup')?.state, 'yellow');
  await z2.setTargets({ primary: bk });
  assert.equal((await z2.publicStatus()).checks.find((c) => c.name === 'backup')?.state, 'green');
  z2.stop();
});
