import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keystore, MAX_ENTRIES } from '../src/crypto/keystore.js';
import { CryptoError, kdfStats } from '../src/crypto/envelope.js';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';
import { Throttle, senderOf } from '../src/throttle.js';

// Fixes after the independent review of 5.6.2 (.planning/neuansatz/07-gegenkontrolle-5.6.2.md).

const token = (): string => randomBytes(32).toString('base64url');
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

interface FileEntry { id: string; lookup?: string; named?: boolean; reserve?: boolean; confirmed?: boolean }
interface KeysFile { entries: FileEntry[] }

/** A server with a second key whose entry is from before 5.6.2 (no lookup id), restarted so nothing is cached. */
async function legacyServer(keyChecks: { active: number; queued: number }) {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r562-'));
  const s1 = new Service({ dataDir: dir });
  const first = await s1.initialize('Test');
  assert.ok(first);
  // A key in the 43-character format of 5.x (6.0 keys carry their id and never take the slow path).
  const oldToken = token();
  const ks = s1.keys.keystore;
  const master = s1.keys.masterKey;
  assert.ok(ks && master);
  const old = { id: await ks.addEntry(master, oldToken, 'Altes Handy'), token: oldToken };
  const p = join(dir, 'keys.json');
  const file = JSON.parse(await readFile(p, 'utf8')) as KeysFile;
  const e = file.entries.find((x) => x.id === old.id);
  assert.ok(e);
  delete e.lookup;
  await writeFile(p, JSON.stringify(file));
  const s = new Service({ dataDir: dir, keyChecks });
  assert.equal(await s.initialize('Test'), null);
  return { s, dir, first, old };
}

test('finding 1: wrong keys that crowd the slow lane never turn a real key away', async () => {
  const { s, first } = await legacyServer({ active: 1, queued: 1 });
  // Wrong keys from many addresses fill the slow lane (one runs, one waits, the third is turned away) ...
  const wrong = ['10.0.0.1', '10.0.0.2', '10.0.0.3'].map((a) => s.authenticate(token(), a));
  // ... while the owner's key, found by its lookup id, comes through its own lane.
  const real = s.authenticate(first.token, '10.0.0.9');
  const [w, r] = await Promise.all([Promise.all(wrong), real]);
  assert.equal(typeof r, 'object', 'the real key is not starved');
  assert.ok(w.includes('busy'), 'the slow lane is really full in this test');
});

test('finding 1: without old entries a wrong key needs no scrypt run and no place in any lane', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r562-'));
  const first = await new Service({ dataDir: dir }).initialize('Test');
  assert.ok(first);
  const s = new Service({ dataDir: dir, keyChecks: { active: 1, queued: 0 } });
  await s.initialize('Test');
  const before = kdfStats.runs;
  const r = await Promise.all(['10.0.1.1', '10.0.1.2', '10.0.1.3', '10.0.1.4'].map((a) => s.authenticate(token(), a)));
  assert.deepEqual(r, [null, null, null, null], 'wrong, but never "busy"');
  assert.equal(kdfStats.runs - before, 0);
});

test('finding 1: an old reserve key is shown as "please renew", and a new one gets its lookup id when it is made', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r562-'));
  const s1 = new Service({ dataDir: dir });
  const first = await s1.initialize('Test');
  assert.ok(first);
  const r1 = await s1.createReserve();
  assert.ok(await s1.confirmReserve(r1.id));
  assert.equal(s1.reserveStatus().renew, false, 'a reserve key made by 5.6.2 or later is fine');
  const p = join(dir, 'keys.json');
  const file = JSON.parse(await readFile(p, 'utf8')) as KeysFile;
  // What a 5.x reserve key looks like on disk: no lookup id (and, being older than 6.0, no key id in its token).
  for (const e of file.entries) if (e.reserve) {
    delete e.lookup;
    delete e.named;
  }
  await writeFile(p, JSON.stringify(file));
  const s = new Service({ dataDir: dir });
  await s.initialize('Test');
  assert.equal(typeof (await s.authenticate(first.token, '10.0.0.5')), 'object');
  assert.equal(s.reserveStatus().renew, true, 'an old reserve key that is never used would stay on the slow path');
  const r2 = await s.createReserve();
  assert.equal(s.reserveStatus().renew, false, 'no nagging while the new one waits for its confirmation');
  assert.ok(await s.confirmReserve(r2.id));
  assert.equal(s.reserveStatus().renew, false);
  const after = JSON.parse(await readFile(p, 'utf8')) as KeysFile;
  assert.ok(after.entries.every((e) => e.lookup || e.named), 'the old reserve key is gone, the new one is found without trying (6.0: by its key id)');
});

test('finding 1: IPv6 senders are counted per /64, IPv4 and other names as before', async () => {
  assert.equal(senderOf('2001:db8:1:2:aaaa::1'), senderOf('2001:0db8:0001:0002:ffff:eeee:dddd:cccc'));
  assert.equal(senderOf('2001:db8:1:2::1'), '2001:db8:1:2::/64');
  assert.equal(senderOf('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(senderOf('::1'), '0:0:0:0::/64');
  assert.equal(senderOf('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.notEqual(senderOf('2001:db8:1:2::1'), senderOf('2001:db8:1:3::1'));
  assert.equal(senderOf('::ffff:10.0.0.1'), '10.0.0.1');
  assert.equal(senderOf('10.0.0.1'), '10.0.0.1');
  assert.equal(senderOf('mfa'), 'mfa');
  const th = new Throttle(await mkdtemp(join(tmpdir(), 'bsa-r562-')));
  await th.load();
  for (let i = 1; i <= 5; i++) await th.fail(`2001:db8:1:2::${i.toString(16)}`);
  assert.equal(th.check('2001:db8:1:2:dead:beef:0:1').blocked, true, 'a fresh address from the same /64 has to wait too');
  assert.equal(th.check('2001:db8:1:3::1').blocked, false, 'the neighbouring network is not affected');
});

test('finding 11: a key revoked during its check is no wrong try of the address', async () => {
  const { s, first } = await legacyServer({ active: 2, queued: 32 });
  assert.equal(typeof (await s.authenticate(first.token, '10.0.2.1')), 'object');
  const k = await s.addToken('Handy 3');
  const fresh = new Service({ dataDir: s.dataDir });
  await fresh.initialize('Test');
  assert.equal(typeof (await fresh.authenticate(first.token, '10.0.2.1')), 'object');
  const checking = fresh.authenticate(k.token, '10.0.2.2');
  await new Promise((r) => setTimeout(r, 15)); // the scrypt run is under way
  await fresh.revokeToken(k.id);
  assert.equal(await checking, null);
  assert.equal(fresh.throttle.attemptsLeft('10.0.2.2'), null);
  // Two more real wrong tries bring the warning only at the third counted one.
  await fresh.authenticate(token(), '10.0.2.2');
  await fresh.authenticate(token(), '10.0.2.2');
  assert.equal(fresh.throttle.attemptsLeft('10.0.2.2'), null, 'only 2 counted wrong tries, the revoked key did not count');
});

test('findings 5 and 10: duplicate lookup ids and too many entries make a keystore file count as damaged', async () => {
  const p = join(await mkdtemp(join(tmpdir(), 'bsa-r562-')), 'keys.json');
  const { store, dataKey } = await Keystore.create(p, token(), 'eins');
  await store.addEntry(dataKey, token(), 'zwei');
  const ok = JSON.parse(await readFile(p, 'utf8')) as KeysFile;
  const dup = structuredClone(ok);
  const [a, b] = dup.entries;
  assert.ok(a?.lookup && b);
  b.lookup = a.lookup;
  await writeFile(p, JSON.stringify(dup));
  await assert.rejects(Keystore.load(p), CryptoError);

  const full = structuredClone(ok);
  const model = full.entries[1];
  assert.ok(model);
  full.entries = Array.from({ length: MAX_ENTRIES }, (_, i) => ({ ...model, id: `e${i}`, lookup: `l${i}` }));
  await writeFile(p, JSON.stringify(full));
  const loaded = await Keystore.load(p);
  await assert.rejects(loaded.addEntry(dataKey, token(), 'zu viel'), /too many/);
  full.entries.push({ ...model, id: 'one-more', lookup: 'one-more' });
  await writeFile(p, JSON.stringify(full));
  await assert.rejects(Keystore.load(p), CryptoError);
});

test('finding 5: restoring a backup checks its key inside the server-wide limit', async () => {
  // A set-up server with a backup to take over.
  const src = await mkdtemp(join(tmpdir(), 'bsa-r562-'));
  const a = new Service({ dataDir: src });
  const first = await a.initialize('Test');
  assert.ok(first);
  const srv = createHttpServer(a);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const res = await fetch(`${base}/v2/backup`, { headers: { authorization: `Bearer ${first.token}`, 'x-device': 'b'.repeat(32) } });
  assert.equal(res.status, 200);
  const backup = Buffer.from(await res.arrayBuffer());
  async function* body(): AsyncGenerator<Buffer> {
    yield backup;
  }
  // A new server whose limit has no free place at all: the key check of the restore must wait its turn there.
  const b = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-r562-')), keyChecks: { active: 0, queued: 0 } });
  const setup = await b.initializeForSetup();
  assert.ok(setup);
  assert.equal(await b.restoreFromBackup(setup.setupCode, first.token, body(), '10.0.3.1'), 'busy');
  assert.equal(b.awaitingSetup, true, 'nothing was taken over, the setup code still works');
});

/** A raw request, so the path reaches the server exactly as written (fetch would remove the `..`). */
function raw(base: string, path: string, headers: Record<string, string>): Promise<{ status: number; allow: string | undefined }> {
  return new Promise((resolve, reject) => {
    const u = new URL(base);
    const req = request({ host: u.hostname, port: u.port, path, headers }, (res) => {
      res.resume();
      const allow = res.headers['access-control-allow-origin'];
      resolve({ status: res.statusCode ?? 0, allow: typeof allow === 'string' ? allow : undefined });
    });
    req.on('error', reject);
    req.end();
  });
}

test('findings 6 and 7: CORS uses the normalised path, and extra origins only by explicit choice', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r562-'));
  const service = new Service({ dataDir: dir });
  const first = await service.initialize('Test');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const h = { authorization: `Bearer ${first.token}`, 'x-device': 'c'.repeat(32) };

  const sneaky = await raw(base, '/.well-known/../v2/notes', { ...h, origin: 'https://evil.example' });
  assert.equal(sneaky.allow, undefined, 'a path that only looks public gets no "*"');
  assert.equal((await raw(base, '/.well-known/oauth-authorization-server', { origin: 'https://evil.example' })).allow, '*');

  const inspector = 'http://localhost:6274';
  const before = process.env.BSA_CORS_ORIGINS;
  try {
    delete process.env.BSA_CORS_ORIGINS;
    assert.equal((await fetch(`${base}/v2/notes`, { headers: { ...h, origin: inspector } })).headers.get('access-control-allow-origin'), null, 'off by default');
    process.env.BSA_CORS_ORIGINS = ` ${inspector}/ , *, null, https://andere.example `;
    const ok = await fetch(`${base}/mcp`, { method: 'OPTIONS', headers: { origin: inspector, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, mcp-session-id' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), inspector);
    assert.match(ok.headers.get('access-control-allow-headers') ?? '', /mcp-session-id/);
    assert.equal((await fetch(`${base}/v2/notes`, { headers: { ...h, origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), null, '"*" in the list never counts');
    assert.equal((await fetch(`${base}/v2/notes`, { headers: { ...h, origin: 'null' } })).headers.get('access-control-allow-origin'), null);
  } finally {
    if (before === undefined) delete process.env.BSA_CORS_ORIGINS;
    else process.env.BSA_CORS_ORIGINS = before;
  }
});
