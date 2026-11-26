import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign, X509Certificate } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKUP_NAME } from '../src/backup.js';
import { createHttpServer } from '../src/http.js';
import { ensureSelfTls } from '../src/selftls.js';
import { Service } from '../src/service.js';
import { createUpdateControl } from '../src/update/control.js';
import { NodeTooOldError, nodeOlder, parseManifest, signedText, signedTextV2, verifyRelease, type Manifest } from '../src/update/update.js';
import { Zustand, overallOf } from '../src/zustand/center.js';
import { MonitorDb } from '../src/zustand/monitor-db.js';
import { absoluteFor, validateTarget } from '../src/zustand/targets.js';
import { muBoot } from './support/mu-boot.js';

const DAY = 86_400_000;
const T0 = Date.parse('2026-11-24T10:00:00Z');
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
const noPause = <T>(fn: () => Promise<T>): Promise<T> => fn();
type Opts = ConstructorParameters<typeof Zustand>[0];
const made = new WeakMap<Zustand, Opts>();
const optsOf = (z: Zustand): Opts => made.get(z) as Opts;

/** A Zustand on its own (no HTTP), with a fake clock, disk and memory. */
async function bare(opts: { primary?: string | null; second?: string | null; disk?: { free: number; total: number }; master?: Buffer | null; fails?: number; rechner?: boolean | null } = {}) {
  const data = await mkdtemp(join(tmpdir(), 'bsa-z-'));
  await writeFile(join(data, 'keys.json'), JSON.stringify({ v: 1, entries: [] }));
  await writeFile(join(data, 'settings.bin'), Buffer.alloc(64, 7));
  const clock = { t: T0 };
  const disk = { ...(opts.disk ?? { free: 50e9, total: 100e9 }) };
  const o: Opts = {
    dataDir: data,
    envPrimary: opts.primary ?? null,
    envSecond: opts.second ?? null,
    pause: noPause,
    masterKey: () => opts.master ?? null,
    failedSignIns: () => opts.fails ?? 0,
    ownerRechner: () => opts.rechner ?? null,
    now: () => clock.t,
    disk: async () => disk,
    memory: () => ({ free: 50, total: 100 }),
  };
  const z = new Zustand(o);
  made.set(z, o);
  await z.ready();
  return { data, z, clock, disk };
}

const sibling = async (data: string, name: string): Promise<string> => {
  const d = join(data, '..', `${data.split(/[\\/]/).pop()}-${name}`);
  await mkdir(d, { recursive: true });
  return d;
};
const bsa = async (dir: string): Promise<string[]> => (await readdir(dir)).filter((n) => BACKUP_NAME.test(n)).sort();

test('backup now: the checked automatic path, history with size, kept number and second place; one at a time, every 2 minutes', async () => {
  const { data, z, clock } = await bare();
  const bk = await sibling(data, 'bk');
  const usb = await sibling(data, 'usb');
  const z2 = new Zustand({ ...optsOf(z), envPrimary: bk, envSecond: usb });
  await z2.ready();
  const first = await z2.startBackupNow();
  await assert.rejects(z2.startBackupNow(), /busy/);
  const row = await first.done;
  assert.equal(row.result, 'made');
  assert.equal(row.kind, 'manual');
  assert.equal(row.second, 'ok');
  assert.equal(row.kept, 1);
  assert.ok((row.bytes ?? 0) > 100);
  // The copy is byte for byte the original.
  const [name] = await bsa(bk);
  assert.ok(name);
  assert.deepEqual(await bsa(usb), [name]);
  assert.equal(createHash('sha256').update(await readFile(join(usb, name))).digest('hex'), createHash('sha256').update(await readFile(join(bk, name))).digest('hex'));
  // Rate limit: a second manual one only after two minutes; then "unchanged" (nothing new to save).
  await assert.rejects(z2.startBackupNow(), /rate/);
  clock.t += 2 * 60_000 + 1;
  assert.equal((await (await z2.startBackupNow()).done).result, 'unchanged');
  const ov = await z2.backupOverview();
  assert.equal((ov.history as unknown[]).length, 2);
  assert.equal((ov.primary as { kept: number }).kept, 1);
  assert.equal((ov.second as { kept: number; fromEnv: boolean }).kept, 1);
  assert.equal(ov.keep, 14);
  z2.stop();
  z.stop();
});

test('second place: a failure is a warning, the first backup stays good; it catches up when back', async () => {
  const { data, z, clock } = await bare();
  const bk = await sibling(data, 'bk');
  const usb = await sibling(data, 'usb2');
  const z2 = new Zustand({ ...optsOf(z), envPrimary: bk, envSecond: usb });
  await z2.ready();
  await rm(usb, { recursive: true });
  const row = await (await z2.startBackupNow()).done;
  assert.equal(row.result, 'made');
  assert.equal(row.second, 'failed');
  assert.equal(row.secondError, 'unreachable');
  assert.equal((await bsa(bk)).length, 1);
  const checks = await z2.checks();
  assert.equal(checks.find((c) => c.name === 'second')?.state, 'yellow');
  assert.equal(checks.find((c) => c.name === 'backup')?.state, 'green');
  assert.equal(overallOf(checks), 'warning');
  // Stick back: the newest backup is copied although nothing changed.
  await mkdir(usb);
  clock.t += 3 * 60_000;
  const again = await (await z2.startBackupNow()).done;
  assert.equal(again.result, 'unchanged');
  assert.equal(again.second, 'ok');
  assert.equal((await bsa(usb)).length, 1);
  // The folder now lies on another device than at the first copy (stick unplugged, empty mount folder): not mounted.
  const other = await MonitorDb.open(join(data, 'monitor.sqlite'));
  const rec = JSON.parse(other.get('second_dev') ?? 'null') as { pathHash: string; dev: number };
  // 7.5.1: the folder is kept as a hash, never as its path.
  assert.ok(!(other.get('second_dev') ?? '').includes('usb2'));
  other.set('second_dev', JSON.stringify({ pathHash: rec.pathHash, dev: rec.dev + 1 }));
  other.close();
  assert.equal((await z2.checks()).find((c) => c.name === 'second')?.why, 'not_mounted');
  clock.t += 3 * 60_000;
  const unplugged = await (await z2.startBackupNow()).done;
  assert.deepEqual([unplugged.second, unplugged.secondError], ['failed', 'not_mounted']);
  z2.stop();
  z.stop();
});

test('restore test: a good backup passes, a damaged one is found, the temporary folder is gone either way', async () => {
  const { data, z } = await bare();
  const bk = await sibling(data, 'bk');
  const z2 = new Zustand({ ...optsOf(z), envPrimary: bk });
  await z2.ready();
  await assert.rejects(z2.startRestoreTest(), /no_backup/);
  await (await z2.startBackupNow()).done;
  const ok = await (await z2.startRestoreTest()).done;
  assert.equal(ok.result, 'ok', JSON.stringify(ok));
  assert.ok(ok.files >= 2);
  assert.equal(ok.directory, 'skipped');
  assert.equal((await readdir(data)).filter((n) => n.startsWith('.restore-test-')).length, 0);
  assert.equal((await z2.checks()).find((c) => c.name === 'restore')?.state, 'green');
  // One byte changed in the middle of the backup file.
  const [name] = await bsa(bk);
  const file = join(bk, name ?? '');
  const bytes = await readFile(file);
  const mid = Math.floor(bytes.length / 2);
  bytes.writeUInt8(bytes.readUInt8(mid) ^ 0xff, mid);
  await writeFile(file, bytes);
  const bad = await (await z2.startRestoreTest()).done;
  assert.equal(bad.result, 'failed');
  assert.match(bad.error ?? '', /damaged|format/);
  assert.equal((await readdir(data)).filter((n) => n.startsWith('.restore-test-')).length, 0);
  const restore = (await z2.checks()).find((c) => c.name === 'restore');
  assert.equal(restore?.state, 'red');
  // The live data was never touched.
  assert.deepEqual(await readFile(join(data, 'settings.bin')), Buffer.alloc(64, 7));
  // Not enough room for the unpacked copy: refused before anything is written.
  const z3 = new Zustand({ ...optsOf(z), envPrimary: bk, disk: async () => ({ free: 10, total: 100 }) });
  await assert.rejects(z3.startRestoreTest(), /no_space/);
  z3.stop();
  z2.stop();
  z.stop();
});

test('folder checks: full path, existing, writable, not inside the data folder or the other backup folder; Windows forms', async () => {
  const { data, z } = await bare();
  const bk = await sibling(data, 'bk');
  const usb = await sibling(data, 'usb3');
  await writeFile(join(usb, 'datei.txt'), 'x');
  const v = (p: unknown, other: string | null = bk): Promise<string> => validateTarget(p, { dataDir: data, other });
  await assert.rejects(v('relativ/ordner'), /not_absolute/);
  await assert.rejects(v(join(usb, 'fehlt')), /missing/);
  await assert.rejects(v(join(usb, 'datei.txt')), /not_dir/);
  await assert.rejects(v(data), /inside_data/);
  await mkdir(join(data, 'unter'));
  await assert.rejects(v(join(data, 'unter')), /inside_data/);
  await assert.rejects(v(bk), /same/);
  await mkdir(join(bk, 'unter'));
  await assert.rejects(v(join(bk, 'unter')), /inside_backup/);
  await assert.rejects(v(42), /invalid/);
  await assert.rejects(v('/a\0b'), /invalid/);
  assert.ok((await v(usb)).length > 0);
  // Windows: drive letters and network shares, never a path without a drive.
  assert.equal(absoluteFor('E:\\Sicherung', 'win32'), true);
  assert.equal(absoluteFor('\\\\nas\\backup\\bsa', 'win32'), true);
  assert.equal(absoluteFor('\\Sicherung', 'win32'), false);
  assert.equal(absoluteFor('Sicherung', 'win32'), false);
  assert.equal(absoluteFor('/mnt/usb', 'linux'), true);
  assert.equal(absoluteFor('mnt/usb', 'linux'), false);
  // Chosen in the Verwaltung: kept; a folder of the environment cannot be changed there.
  await z.setTargets({ primary: bk, second: usb });
  assert.equal(z.primaryDir, (await validateTarget(bk, { dataDir: data, other: null })));
  const env = new Zustand({ ...optsOf(z), envPrimary: bk });
  await assert.rejects(env.setTargets({ primary: usb }), /from_env/);
  await z.setTargets({ second: null });
  assert.equal(z.secondDir, null);
  env.stop();
  z.stop();
});

test('checks with a fake clock and disk: old backup, full disk, certificate, sign-ins, restarts, Rechner', async () => {
  const { data, z, clock, disk } = await bare({ fails: 25, rechner: true });
  const bk = await sibling(data, 'bk');
  const o = optsOf(z);
  let rechner: boolean | null = true;
  const z2 = new Zustand({ ...o, envPrimary: bk, ownerRechner: () => rechner });
  const tls = await ensureSelfTls(data);
  await z2.start({ certFile: tls.cert });
  const st = async (name: string): Promise<string | undefined> => (await z2.checks()).find((c) => c.name === name)?.state;
  // No backup yet: a warning (pending), not critical.
  assert.equal(await st('backup'), 'yellow');
  await (await z2.startBackupNow()).done;
  assert.equal(await st('backup'), 'green');
  assert.equal(await st('rechner'), 'green');
  rechner = false;
  clock.t += 27 * 3600_000;
  assert.equal(await st('backup'), 'red');
  disk.free = 8e9;
  assert.equal(await st('disk'), 'yellow');
  disk.free = 2e9;
  assert.equal(await st('disk'), 'red');
  assert.equal(await st('signins'), 'yellow');
  assert.equal(await st('tls'), 'green');
  const validTo = Date.parse(new X509Certificate(await readFile(tls.cert)).validTo);
  clock.t = validTo - 5 * DAY;
  assert.equal(await st('tls'), 'yellow');
  clock.t = validTo + DAY;
  assert.equal(await st('tls'), 'red');
  clock.t = T0 + DAY;
  // Rechner: seen at the start, away for more than a day.
  clock.t = T0 + 2 * DAY;
  assert.equal(await st('rechner'), 'yellow');
  // Restarts of the last day.
  for (let i = 0; i < 4; i++) await z2.start();
  assert.equal(await st('restarts'), 'yellow');
  z2.stop();
  z.stop();
  // Without a backup folder: a warning that says so.
  const { z: none } = await bare();
  const c = (await none.checks()).find((x) => x.name === 'backup');
  assert.deepEqual([c?.state, c?.why], ['yellow', 'no_target']);
  none.stop();
});

test('monitor history: daily worst state, everything older than 30 days removed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-mdb-'));
  const db = await MonitorDb.open(join(dir, 'monitor.sqlite'));
  db.addChecks(T0, [{ name: 'disk', state: 'green', value: 50 }]);
  db.addChecks(T0 + 1000, [{ name: 'disk', state: 'yellow', value: 92 }]);
  db.addBackup({ at: T0, kind: 'auto', result: 'failed', error: '/home/geheim/pfad ENOSPC', bytes: null, kept: 0, second: 'off', secondError: null, ms: 5 });
  db.addEvent(T0, 'start');
  assert.equal(db.daily(T0 + 2000)[0]?.checks.disk, 'yellow');
  // Error texts keep only plain characters (never a path with separators).
  assert.doesNotMatch(db.backups()[0]?.error ?? '', /[/\\ ]/);
  db.addChecks(T0 + 31 * DAY, [{ name: 'disk', state: 'green', value: 40 }]);
  db.purge(T0 + 31 * DAY);
  assert.equal(db.count('checks'), 1);
  assert.equal(db.count('backups'), 0);
  assert.equal(db.count('events'), 0);
  db.close();
});

/** A server with the owner signed in in the browser (cookie), an app key, a Claude key and a reserve key. */
async function httpBoot(backupDir?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-zh-'));
  const clock = { t: T0 };
  const service = new Service({ dataDir: dir, ...(backupDir ? { backupDir } : {}), zustand: { now: () => clock.t } });
  const setup = await service.initializeForSetup();
  assert.ok(setup);
  const srv = createHttpServer(service);
  servers.push({ close: () => { srv.close(); void service.close(); } });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const r0 = await fetch(`${base}/v2/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: setup.setupCode }) });
  const { token } = (await r0.json()) as { token: string };
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  const sid = /bsa_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1];
  assert.ok(sid);
  const h = { cookie: `bsa_session=${sid}`, 'content-type': 'application/json', origin: base };
  const appKey = await service.addToken('Handy');
  const app = { authorization: `Bearer ${appKey.token}`, 'content-type': 'application/json', 'x-device': 'c'.repeat(32) };
  const claudeKey = await service.addToken('Claude', { mcp: true });
  const claude = { authorization: `Bearer ${claudeKey.token}`, 'content-type': 'application/json' };
  const reserveKey = await service.createReserve();
  const reserve = { authorization: `Bearer ${reserveKey.token}`, 'content-type': 'application/json' };
  const call = async (headers: Record<string, string>, method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown>; text: string }> => {
    const res = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* not JSON */
    }
    return { status: res.status, body: parsed, text };
  };
  return { dir, service, base, h, app, claude, reserve, call, clock };
}

const waitIdle = async (call: Awaited<ReturnType<typeof httpBoot>>['call'], h: Record<string, string>): Promise<Record<string, unknown>> => {
  for (let i = 0; i < 200; i++) {
    const r = await call(h, 'GET', '/v3/admin/sicherung');
    if (r.body.busy === null) return r.body;
    await new Promise((res) => setTimeout(res, 25));
  }
  throw new Error('still busy');
};

test('over HTTP: folders by the owner, "Jetzt sichern" and the restore test from the browser; Claude, reserve and app keys refused', async () => {
  const s = await httpBoot();
  const bk = await sibling(s.dir, 'bk');
  // No folder yet: nothing to back up.
  assert.equal((await s.call(s.h, 'POST', '/v3/admin/sicherung/jetzt')).status, 409);
  assert.equal((await s.call(s.h, 'PUT', '/v3/admin/sicherung/ziele', { primary: 'relativ' })).body.error, 'target_not_absolute');
  assert.equal((await s.call(s.h, 'PUT', '/v3/admin/sicherung/ziele', { primary: s.dir })).body.error, 'target_inside_data');
  const set = await s.call(s.h, 'PUT', '/v3/admin/sicherung/ziele', { primary: bk });
  assert.equal(set.status, 200, set.text);
  // The v2 status sees the chosen folder too (automatic backups on).
  assert.equal((await s.call(s.h, 'GET', '/v2/backup/status')).body.automatic, true);
  for (const [who, hd] of [['claude', s.claude], ['reserve', s.reserve], ['app', s.app]] as const) {
    for (const [m, p] of [['POST', '/v3/admin/sicherung/jetzt'], ['POST', '/v3/admin/sicherung/test'], ['PUT', '/v3/admin/sicherung/ziele'], ['POST', '/v3/admin/zustand/status-url'], ['DELETE', '/v3/admin/zustand/status-url']] as const) {
      assert.equal((await s.call(hd, m, p, {})).status, 403, `${who} ${m} ${p}`);
    }
    if (who !== 'app') {
      for (const p of ['/v3/admin/sicherung', '/v3/admin/zustand', '/v3/admin/zustand/status-url']) assert.equal((await s.call(hd, 'GET', p)).status, 403, `${who} GET ${p}`);
    }
  }
  assert.equal((await s.call(s.h, 'POST', '/v3/admin/sicherung/jetzt')).status, 202);
  const after1 = await waitIdle(s.call, s.h);
  assert.equal(((after1.history as { result: string }[])[0])?.result, 'made');
  assert.equal((await s.call(s.h, 'POST', '/v3/admin/sicherung/jetzt')).status, 429);
  assert.equal((await s.call(s.h, 'POST', '/v3/admin/sicherung/test')).status, 202);
  const after2 = await waitIdle(s.call, s.h);
  const rt = after2.restoreTest as { result: string; directory: string };
  assert.equal(rt.result, 'ok', JSON.stringify(rt));
  // The server is open: the directory inside the backup opened with its key.
  assert.equal(rt.directory, 'ok');
  assert.equal((await readdir(s.dir)).filter((n) => n.startsWith('.restore-test-')).length, 0);
  // The report of the checks is for admins; the app key of the owner may read it (no change).
  const rep = await s.call(s.app, 'GET', '/v3/admin/zustand');
  assert.equal(rep.status, 200);
  assert.ok(['ok', 'warning', 'critical'].includes(rep.body.overall as string));
});

test('admin routes: a member gets nothing (no banner data, no backups)', async () => {
  const s = await muBoot();
  const bea = await s.member('Bea');
  for (const p of ['/v3/admin/zustand', '/v3/admin/sicherung', '/v3/admin/zustand/status-url']) assert.equal((await s.call(bea, 'GET', p)).status, 403, p);
  assert.equal((await s.call(s.owner, 'GET', '/v3/admin/zustand')).status, 200);
  await s.service.close();
  await s.close();
});

test('status address: off by default, token only hashed, wrong token 404, rotation and revocation, nothing sensitive in the answer', async () => {
  const bk = await mkdtemp(join(tmpdir(), 'bsa-zs-bk-'));
  const s = await httpBoot(bk);
  const some = 'A'.repeat(43);
  assert.equal((await s.call({}, 'GET', `/v3/status/${some}`)).status, 404);
  assert.equal((await s.call({}, 'GET', '/v3/status/kurz')).status, 404);
  assert.equal((await s.call({ authorization: `Bearer ${some}` }, 'GET', '/v3/status')).status, 404);
  assert.equal((await s.call(s.h, 'GET', '/v3/admin/zustand/status-url')).body.enabled, false);
  const made = await s.call(s.h, 'POST', '/v3/admin/zustand/status-url');
  assert.equal(made.status, 201);
  const token = made.body.token as string;
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  // Only the hash is stored.
  const db = await readFile(join(s.dir, 'monitor.sqlite'));
  assert.equal(db.includes(Buffer.from(token)), false);
  const ok = await s.call({}, 'GET', `/v3/status/${token}`);
  assert.ok(ok.status === 200 || ok.status === 503);
  assert.deepEqual(Object.keys(ok.body).sort(), ['checks', 'status']);
  for (const c of ok.body.checks as Record<string, unknown>[]) assert.deepEqual(Object.keys(c).sort(), ['name', 'state']);
  for (const secret of [s.dir, bk, 'Laptop', 'Handy', 'Claude']) assert.equal(ok.text.includes(secret), false, secret);
  // Uptime Kuma looks for the word "ok": it appears only when the overall state is ok.
  assert.equal(ok.text.includes('ok'), ok.body.status === 'ok');
  assert.equal((await s.call({ authorization: `Bearer ${token}` }, 'GET', '/v3/status')).status, ok.status);
  // Rotation: the old token is dead at once.
  const next = (await s.call(s.h, 'POST', '/v3/admin/zustand/status-url')).body.token as string;
  assert.equal((await s.call({}, 'GET', `/v3/status/${token}`)).status, 404);
  assert.notEqual((await s.call({}, 'GET', `/v3/status/${next}`)).status, 404);
  // Revoked: off again.
  assert.equal((await s.call(s.h, 'DELETE', '/v3/admin/zustand/status-url')).status, 200);
  assert.equal((await s.call({}, 'GET', `/v3/status/${next}`)).status, 404);
  // Rate limit per sender.
  let last = 0;
  for (let i = 0; i < 35; i++) last = (await s.call({}, 'GET', `/v3/status/${some}`)).status;
  assert.equal(last, 429);
});

// ---- updates and Node.js ----

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();

function release(version: string, body: string, minNode?: string): { manifest: Manifest; program: Uint8Array } {
  const program = new TextEncoder().encode(body);
  const sha256 = createHash('sha256').update(program).digest('hex');
  const sig = sign(null, Buffer.from(signedText(version, sha256, program.length)), privateKey).toString('base64');
  const manifest: Manifest = { version, sha256, size: program.length, sig };
  if (minNode) Object.assign(manifest, { minNode, sig2: sign(null, Buffer.from(signedTextV2(version, sha256, program.length, minNode)), privateKey).toString('base64') });
  return { manifest, program };
}

test('minNode: signed, an older Node refuses the update, old manifests stay valid, a changed minimum breaks the signature', () => {
  assert.equal(nodeOlder('22.12.0', '22.13.0'), true);
  assert.equal(nodeOlder('v22.13.0', '22.13.0'), false);
  assert.equal(nodeOlder('24.1.0', '22.13.0'), false);
  const old = release('7.5.0', 'alt');
  verifyRelease(parseManifest(old.manifest), old.program, pub, '7.4.5', '20.0.0');
  const r = release('7.5.0', 'neu', '22.13.0');
  const m = parseManifest(JSON.parse(JSON.stringify(r.manifest)));
  verifyRelease(m, r.program, pub, '7.4.5', '22.13.0');
  assert.throws(() => verifyRelease(m, r.program, pub, '7.4.5', '22.12.1'), (e: unknown) => e instanceof NodeTooOldError && /22\.13\.0/.test(e.message) && /22\.12\.1/.test(e.message));
  // Lowered by somebody on the way: the second signature no longer fits.
  assert.throws(() => verifyRelease({ ...m, minNode: '18.0.0' }, r.program, pub, '7.4.5', '20.0.0'), /Signatur/);
  // minNode without sig2 (or the other way round) is no manifest.
  assert.throws(() => parseManifest({ ...old.manifest, minNode: '22.13.0' }), /Manifest/);
  assert.throws(() => parseManifest({ ...old.manifest, sig2: old.manifest.sig }), /Manifest/);
  assert.throws(() => parseManifest({ ...m, minNode: '22.13' }), /Manifest/);
});

test('updater: shows the Node warning and refuses before downloading', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-zu-'));
  let applied = 0;
  const ctl = createUpdateControl({
    current: '7.4.5', publicKeyPem: pub, programFile: join(dir, 'p.cjs'), stateDir: dir, enabled: true, restartsItself: false, restart: () => undefined,
    check: async () => ({ version: '7.5.0', manifestUrl: 'https://github.com/m', programUrl: 'https://github.com/p' }),
    apply: async () => {
      applied++;
      return '7.5.0';
    },
    minNode: async () => '22.13.0',
    node: '20.18.0',
  });
  const st = await ctl.status();
  assert.equal(st.available, '7.5.0');
  assert.equal(st.requiresNode, '22.13.0');
  assert.equal(st.nodeTooOld, true);
  await assert.rejects(ctl.apply(), /braucht Node\.js 22\.13\.0/);
  assert.equal(applied, 0);
});

test('sign-release.mjs: minNode from package.json, the v1 signature unchanged for the start wrappers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-zsr-'));
  const prog = join(dir, 'backsaide-server.cjs');
  await writeFile(prog, 'console.log(1)\n');
  const keyFile = join(dir, 'k.pem');
  await writeFile(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  const pubFile = join(dir, 'pub.pem');
  await writeFile(pubFile, pub);
  execFileSync(process.execPath, ['scripts/sign-release.mjs', prog, '7.5.0', keyFile, dir], { stdio: 'pipe' });
  const m = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Manifest;
  assert.equal(m.minNode, '22.13.0');
  verifyRelease(parseManifest(m), await readFile(prog), pub, '7.4.5', '22.13.0');
  // The start wrapper of the Pi (v1 only) still accepts it.
  const out = execFileSync(process.execPath, ['installer/pi/modules/backsaide2/files/verify-release.cjs', join(dir, 'manifest.json'), prog, pubFile, '7.5.0'], { encoding: 'utf8' });
  assert.equal(out.trim(), '7.5.0');
});
