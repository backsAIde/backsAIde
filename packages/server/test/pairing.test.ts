import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { normalizeCode, Pairings, PAIRING_TTL_MS } from '../src/pairing.js';
import { Service } from '../src/service.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

test('a code works once, in any spelling, and is stored only as a hash', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-p-'));
  const p = new Pairings(dir);
  const { code } = await p.create();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.ok(!(await readFile(join(dir, 'pairings.json'), 'utf8')).includes(code.replace('-', '')));
  assert.equal(await p.redeem(code.toLowerCase().replace('-', ' ')), true);
  assert.equal(await p.redeem(code), false);
});

test('codes expire and at most five are open', async () => {
  let t = 1_000_000;
  const p = new Pairings(await mkdtemp(join(tmpdir(), 'bsa-p-')), () => t);
  const { code } = await p.create();
  t += PAIRING_TTL_MS + 1;
  assert.equal(await p.redeem(code), false);
  for (let i = 0; i < 5; i++) await p.create();
  await assert.rejects(p.create());
});

test('a second Pairings object (the pair command on the Pi) sees the same codes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-p-'));
  const { code } = await new Pairings(dir).create();
  assert.equal(await new Pairings(dir).redeem(code), true);
});

test('normalizeCode refuses things that cannot be a code', () => {
  assert.equal(normalizeCode('abcd-efgh'), 'ABCDEFGH');
  assert.equal(normalizeCode('ABC'), null);
  assert.equal(normalizeCode('ABCD-EFG0'), null); // 0 is not in the alphabet
});

async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-pp-')) });
  const first = await service.initialize('Erstes Gerät');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}`, 'x-device': 'a'.repeat(32) } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  return { service, first: first.token, post, base };
}

test('7.0: pairing makes as many devices as wanted, at any time; nothing is refused for licence reasons', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'bsa-pp-'));
  const service = new Service({ dataDir });
  const first = await service.initialize('Erstes Gerät');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}`, 'x-device': 'a'.repeat(32) } : {}) }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  };
  const notes = (token: string, device: string) => fetch(base + '/v2/notes', { headers: { authorization: `Bearer ${token}`, 'x-device': device } }).then((r) => r.status);
  for (const d of ['b', 'c', 'd', 'e', 'f', '1', '2']) {
    const made = await post('/v2/pairings', {}, first.token);
    assert.equal(made.status, 201);
    const got = await post('/v2/pair', { code: made.body.code, label: d });
    assert.equal(got.status, 201);
    assert.equal(await notes(got.body.token, d.repeat(32)), 200);
  }
  assert.equal(await notes(first.token, 'a'.repeat(32)), 200);
});
test('a logged-in device makes a code, a new device trades it for its own key', async () => {
  const { service, first, post } = await boot();
  assert.equal((await post('/v2/pairings', {})).status, 401); // not without a key
  const made = await post('/v2/pairings', {}, first);
  assert.equal(made.status, 201);
  const got = await post('/v2/pair', { code: made.body.code, label: 'Test-Handy' });
  assert.equal(got.status, 201);
  assert.ok(typeof got.body.token === 'string' && got.body.token !== first);
  assert.equal(service.tokens().some((t) => t.label === 'Test-Handy'), true);
  assert.equal((await post('/v2/pair', { code: made.body.code })).status, 401); // used up
});

test('wrong codes are refused and slowed down', async () => {
  const { post } = await boot();
  assert.equal((await post('/v2/pair', { code: 'AAAA-AAAA' })).status, 401);
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await post('/v2/pair', { code: 'BBBB-BBBB' })).status;
  assert.equal(last, 429);
});

test('a locked server cannot hand out keys', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'bsa-pl-'));
  const s1 = new Service({ dataDir });
  await s1.initialize('x');
  const { code } = await s1.pairings.create();
  const s2 = new Service({ dataDir }); // restarted: nobody has opened it yet
  await s2.initialize('x');
  assert.equal(await s2.pair(code, 'Handy', '1.2.3.4'), 'locked');
});

test('wrong pairing codes never lock out real keys, and one address cannot block the others', async () => {
  const { service, first } = await boot();
  for (let i = 0; i < 10; i++) assert.equal(await service.pair('ZZZZ-ZZZZ', 'x', '10.0.0.1'), null);
  assert.equal(await service.pair('ZZZZ-ZZZZ', 'x', '10.0.0.1'), 'rate-limited'); // that address is slowed down
  assert.equal(await service.pair('ZZZZ-ZZZZ', 'x', '10.0.0.2'), null); // another address is not
  const session = await service.authenticate(first, '10.0.0.1'); // and the key login of the same address still works
  assert.notEqual(session, 'rate-limited');
  assert.ok(session);
});

test('many addresses together hit the global limit', async () => {
  const { service } = await boot();
  // 8.2.1 (audit A5): 1000 wrong codes a minute of all senders together (was 200).
  for (let i = 0; i < 1000; i++) await service.pair('ZZZZ-ZZZZ', 'x', `10.1.${Math.floor(i / 250)}.${i % 250}`);
  assert.equal(await service.pair('ZZZZ-ZZZZ', 'x', '10.9.9.9'), 'rate-limited');
});
