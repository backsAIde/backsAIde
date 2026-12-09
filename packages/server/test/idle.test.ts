import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
// Browser sessions run on an injected clock: the tests move it forward instead of sleeping, so a busy machine cannot
// make a session look idle (or busy) by itself.
let clock = 1_800_000_000_000;
const wait = (ms: number): void => {
  clock += ms;
};
const cookieHeader = async (get: unknown): Promise<string> => (get as { cookie: string }).cookie;

async function boot(idleMs: number) {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-idle-')), webIdleMs: idleMs, webNow: () => clock });
  const first = await service.initialize('Test');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: first.token }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const get = (path: string) => fetch(base + path, { headers: { cookie } });
  (get as unknown as { cookie: string }).cookie = cookie;
  return { base, token: first.token, get };
}

test('the browser is signed out after the idle time; background requests do not keep it alive', async () => {
  const { get } = await boot(1000);
  assert.equal((await get('/v2/notes')).status, 200);
  for (let i = 0; i < 3; i++) {
    wait(200);
    assert.equal((await get('/v2/changes?since=0')).status, 200);
  }
  wait(500);
  const r = await get('/v2/notes');
  assert.equal(r.status, 401);
  assert.equal(((await r.json()) as { error: string }).error, 'session_idle');
  // The session is gone for good, not only for this one request.
  assert.equal((await get('/v2/notes')).status, 401);
});

test('9.1.1: the idle answer drops the cookie, so a kept cookie cannot make the sign-in page reload in a loop', async () => {
  const { get } = await boot(1000);
  wait(1500);
  const r = await get('/v2/settings');
  assert.equal(r.status, 401);
  assert.equal(((await r.json()) as { error: string }).error, 'session_idle');
  const gone = r.headers.getSetCookie();
  assert.ok(gone.some((c) => /^bsa_session=;/.test(c) && /Max-Age=0/.test(c) && /HttpOnly/.test(c) && /Path=\//.test(c)), gone.join(' | '));
});

test('real work keeps the browser session alive', async () => {
  const { get } = await boot(600);
  for (let i = 0; i < 5; i++) {
    wait(300);
    assert.equal((await get('/v2/notes')).status, 200, `step ${i}`);
  }
});

test('keys (Android app, Claude, tools) are not signed out by the idle rule', async () => {
  const { base, token } = await boot(300);
  wait(500);
  const r = await fetch(`${base}/v2/notes`, { headers: { authorization: `Bearer ${token}`, 'x-device': 'a'.repeat(32) } });
  assert.equal(r.status, 200);
});

test('the page can report reading as work; an ended session keeps saying "idle"', async () => {
  const { base, get } = await boot(600);
  const cookieGet = get;
  for (let i = 0; i < 4; i++) {
    wait(300);
    const r = await fetch(`${base}/v2/session/active`, { method: 'POST', headers: { cookie: (await cookieHeader(cookieGet)), origin: base } });
    assert.equal(r.status, 200, `ping ${i}`);
  }
  wait(800);
  for (let i = 0; i < 2; i++) {
    const r = await get('/v2/notes');
    assert.equal(r.status, 401);
    assert.equal(((await r.json()) as { error: string }).error, 'session_idle');
  }
});
