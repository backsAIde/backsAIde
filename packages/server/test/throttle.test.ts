import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';
import { Throttle } from '../src/throttle.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
const MIN = 60_000;

test('warning from the third wrong key, waits of 1, 5, 15 minutes and then 1 hour at most', async () => {
  let t = 1_000_000;
  const th = new Throttle(await mkdtemp(join(tmpdir(), 'bsa-t-')), () => t);
  await th.load();
  const r: { attemptsLeft: number | null; retryAfter: number }[] = [];
  for (let i = 0; i < 9; i++) {
    r.push(await th.fail('10.0.0.1'));
    t += MIN; // time passes between the tries but far less than 24 hours
  }
  assert.deepEqual(r.map((x) => x.attemptsLeft), [null, null, 2, 1, null, null, null, null, null]);
  assert.deepEqual(r.map((x) => x.retryAfter), [0, 0, 0, 0, 1 * 60, 5 * 60, 15 * 60, 60 * 60, 60 * 60]);
});

test('a waiting address is blocked until the time is over, other addresses are free', async () => {
  let t = 5_000_000;
  const th = new Throttle(await mkdtemp(join(tmpdir(), 'bsa-t-')), () => t);
  await th.load();
  for (let i = 0; i < 5; i++) await th.fail('10.0.0.1');
  assert.deepEqual(th.check('10.0.0.1'), { blocked: true, retryAfter: 60 });
  assert.deepEqual(th.check('10.0.0.2'), { blocked: false });
  t += 30_000;
  assert.deepEqual(th.check('10.0.0.1'), { blocked: true, retryAfter: 30 });
  t += 31_000;
  assert.deepEqual(th.check('10.0.0.1'), { blocked: false });
});

test('a correct key and 24 hours without a try both start the count again', async () => {
  let t = 9_000_000;
  const th = new Throttle(await mkdtemp(join(tmpdir(), 'bsa-t-')), () => t);
  await th.load();
  for (let i = 0; i < 4; i++) await th.fail('a');
  await th.success('a');
  assert.equal((await th.fail('a')).attemptsLeft, null, 'the count started again');
  for (let i = 0; i < 6; i++) await th.fail('b');
  t += 25 * 60 * MIN; // 25 hours
  assert.deepEqual(th.check('b'), { blocked: false });
  assert.equal((await th.fail('b')).retryAfter, 0, 'an old count is forgotten');
});

test('the count survives a restart, and the file holds no readable address', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-t-'));
  const a = new Throttle(dir);
  await a.load();
  for (let i = 0; i < 5; i++) await a.fail('203.0.113.77');
  const b = new Throttle(dir);
  await b.load();
  assert.equal(b.check('203.0.113.77').blocked, true);
  assert.equal(b.check('::ffff:203.0.113.77').blocked, true, 'IPv4 written as IPv6 is the same sender');
  assert.ok(!(await readFile(join(dir, 'throttle.json'), 'utf8')).includes('203.0.113.77'));
});

async function boot(dataDir?: string) {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), 'bsa-t-')));
  const service = new Service({ dataDir: dir });
  const first = await service.initialize('Test');
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const get = (token: string | null) => fetch(`${base}/v2/settings`, { headers: token === null ? {} : { authorization: `Bearer ${token}`, 'x-device': 'a'.repeat(32) } });
  return { dir, service, first, base, get };
}

test('over HTTP: warning, wait with server id and contact, and a known key still works', async () => {
  const { first, get } = await boot();
  assert.equal((await get(first!.token)).status, 200); // this device is now known
  const codes: number[] = [];
  const bodies: Record<string, unknown>[] = [];
  for (let i = 0; i < 6; i++) {
    const r = await get(`falsch${i}`);
    codes.push(r.status);
    bodies.push((await r.json()) as Record<string, unknown>);
  }
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
  assert.equal(bodies[2]!.attemptsLeft, 2);
  assert.equal(bodies[3]!.attemptsLeft, 1);
  assert.equal(bodies[4]!.retryAfter, 60, 'the fifth wrong key starts the wait');
  assert.equal(bodies[5]!.error, 'too_many_attempts');
  assert.equal(bodies[5]!.contact, 'info@backsaide.de');
  assert.match(String(bodies[5]!.serverId), /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
  // the signed-in device is not touched
  assert.equal((await get(first!.token)).status, 200);
});

test('loading the page without any key is not a wrong try', async () => {
  const { service, get } = await boot();
  for (let i = 0; i < 20; i++) assert.equal((await get(null)).status, 401);
  assert.equal(service.retryAfter('127.0.0.1'), 0);
  assert.equal(service.attemptsLeft('127.0.0.1'), null);
});

test('after a restart the wait still holds and the server id is known while locked', async () => {
  const a = await boot();
  for (let i = 0; i < 5; i++) await a.get(`falsch${i}`);
  const b = await boot(a.dir);
  assert.equal((await b.get(a.first!.token)).status, 429, 'even the right key waits, so guessing cannot run in parallel');
  const op = (await (await fetch(`${b.base}/v2/operator`)).json()) as { serverId: string | null; locked: boolean };
  assert.equal(op.locked, true);
  assert.equal(op.serverId, a.service.publicServerId);
  assert.ok(op.serverId);
});

test('a right key resets the count of its address', async () => {
  const a = await boot();
  for (let i = 0; i < 4; i++) await a.service.authenticate(`falsch${i}`, '1.1.1.1');
  assert.equal(a.service.attemptsLeft('1.1.1.1'), 1);
  const s2 = new Service({ dataDir: a.dir }); // restarted, so the key is checked afresh
  await s2.initialize('x');
  assert.ok(await s2.authenticate(a.first!.token, '1.1.1.1'));
  assert.equal(s2.attemptsLeft('1.1.1.1'), null);
  await s2.authenticate('falsch', '1.1.1.1');
  assert.equal(s2.attemptsLeft('1.1.1.1'), null, 'counting started again at one');
});

test('parallel wrong keys are counted one by one, so the wait starts after the fifth', async () => {
  const a = await boot();
  const res = await Promise.all(Array.from({ length: 12 }, (_, i) => a.service.authenticate(`falsch${i}`, '9.9.9.9')));
  assert.equal(res.filter((r) => r === null).length, 5, 'only five tries are really checked');
  assert.equal(res.filter((r) => r === 'rate-limited').length, 7);
});
