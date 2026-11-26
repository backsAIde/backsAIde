import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { main } from '../src/cli.js';
import { EmergencyCodes, EMERGENCY_CODE_TTL_MS } from '../src/emergency.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
const D1 = 'a'.repeat(32);

async function boot(opts: { dir?: string; delayMs?: number; now?: () => number } = {}) {
  const dir = opts.dir ?? (await mkdtemp(join(tmpdir(), 'bsa-e-')));
  const service = new Service({ dataDir: dir, log: () => undefined, ...(opts.delayMs !== undefined ? { emergencyDelayMs: opts.delayMs } : {}), ...(opts.now ? { emergencyNow: opts.now } : {}) });
  const first = await service.initialize('Test');
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (token: string | null, method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}`, 'x-device': D1 } : {}), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  const open = async () => service.authenticate(first?.token ?? 'x', '127.0.0.1');
  return { dir, base, call, first, service, open };
}

/** What the `emergency-code` command does on the server (a separate process, same data folder). */
const emergency = async (s: { dir: string }): Promise<string> => (await new EmergencyCodes(s.dir).create()).code;

test('an emergency code makes a reserve key that does not work during the waiting time and can be cancelled', async () => {
  const a = await boot();
  const t = a.first!.token;
  const code = await emergency(a);
  const r = await a.call(null, 'POST', '/v2/emergency', { code });
  assert.equal(r.status, 201);
  assert.ok(String(r.body.token).length >= 40);
  assert.ok(r.body.readyAt > Date.now() + 47 * 3600_000, 'about 48 hours');
  assert.equal((await a.call(r.body.token, 'GET', '/v2/tokens')).status, 401, 'not yet');
  const st = (await a.call(t, 'GET', '/v2/reserve')).body;
  assert.equal(st.emergencyReadyAt, r.body.readyAt);
  assert.equal((await a.call(t, 'POST', '/v2/emergency/cancel')).body.cancelled, true);
  assert.equal((await a.call(t, 'GET', '/v2/reserve')).body.emergencyReadyAt, null);
  assert.equal((await a.call(r.body.token, 'GET', '/v2/tokens')).status, 401);
  assert.equal((await a.call(null, 'POST', '/v2/emergency', { code })).body.error, 'code_used', 'a cancelled code is spent');
});

test('after the waiting time the key works as a reserve key (no notes)', async () => {
  // The clock is moved by hand: no real waiting, so a slow machine cannot reach the end of the wait too early.
  let now = Date.now();
  const a = await boot({ delayMs: 60_000, now: () => now });
  const r = await a.call(null, 'POST', '/v2/emergency', { code: await emergency(a) });
  assert.equal(r.status, 201);
  assert.equal(r.body.readyAt, now + 60_000);
  assert.equal((await a.call(r.body.token, 'GET', '/v2/tokens')).status, 401, 'not yet');
  now += 59_999;
  assert.equal((await a.call(r.body.token, 'GET', '/v2/tokens')).status, 401, 'one millisecond before the end still not');
  now += 1;
  assert.equal((await a.call(r.body.token, 'GET', '/v2/tokens')).status, 200);
  assert.equal((await a.call(r.body.token, 'GET', '/v2/notes')).status, 403);
  assert.equal((await a.call(r.body.token, 'POST', '/v2/emergency/cancel')).status, 403, 'a reserve key cannot cancel');
});

test('it works only while the server is open, and the code is not spent when it is locked', async () => {
  const a = await boot();
  const code = await emergency(a);
  const b = await boot({ dir: a.dir }); // restarted and still locked
  assert.equal(b.service.isLocked, true);
  const locked = await b.call(null, 'POST', '/v2/emergency', { code });
  assert.equal(locked.status, 503);
  assert.equal(locked.body.error, 'server_locked');
  assert.ok(await b.service.authenticate(a.first!.token, '127.0.0.1'), 'the owner opens the server again');
  assert.equal((await b.call(null, 'POST', '/v2/emergency', { code })).status, 201, 'the same code still works once the server is open');
});

test('the waiting key is visible on the public page and survives a restart', async () => {
  const a = await boot();
  const r = await a.call(null, 'POST', '/v2/emergency', { code: await emergency(a) });
  const b = await boot({ dir: a.dir });
  const pub1 = (await b.call(null, 'GET', '/v2/operator')).body;
  assert.equal(pub1.emergencyReadyAt, r.body.readyAt);
});

test('only one emergency key waits at a time, and a second code is not spent', async () => {
  const a = await boot();
  const c1 = await emergency(a);
  const c2 = await emergency(a);
  assert.equal((await a.call(null, 'POST', '/v2/emergency', { code: c1 })).status, 201);
  const second = await a.call(null, 'POST', '/v2/emergency', { code: c2 });
  assert.equal(second.status, 409);
  assert.equal(second.body.error, 'emergency_waiting');
  await a.call(a.first!.token, 'POST', '/v2/emergency/cancel');
  assert.equal((await a.call(null, 'POST', '/v2/emergency', { code: c2 })).status, 201);
});

test('the kinds of code stay apart and wrong codes are refused', async () => {
  const a = await boot();
  const t = a.first!.token;
  const em = await emergency(a);
  // 7.0: the former licence screen takes no code at all (410, open source) and never spends an emergency code.
  const lic = await a.call(t, 'POST', '/v2/license/redeem', { code: em });
  assert.equal(lic.status, 410);
  assert.equal(lic.body.error, 'open_source');
  assert.equal((await a.call(null, 'POST', '/v2/emergency', { code: 'BSA-QUATSCH' })).status, 400);
  const other = await boot();
  assert.equal((await a.call(null, 'POST', '/v2/emergency', { code: await emergency(other) })).body.error, 'code_unknown', 'a code of another server is unknown here');
  assert.equal((await a.call(null, 'POST', '/v2/emergency', {})).status, 400);
  // the emergency code was not spent by the licence screen
  assert.equal((await a.call(null, 'POST', '/v2/emergency', { code: em })).status, 201);
});

test('the owner can switch emergency codes off and on again', async () => {
  const a = await boot();
  const t = a.first!.token;
  const code = await emergency(a);
  assert.equal((await a.call(t, 'PUT', '/v2/emergency/enabled', { enabled: false })).status, 200);
  assert.equal((await a.call(t, 'GET', '/v2/reserve')).body.emergencyEnabled, false);
  const off = await a.call(null, 'POST', '/v2/emergency', { code });
  assert.equal(off.status, 403);
  assert.equal(off.body.error, 'emergency_off');
  assert.equal((await a.call(null, 'PUT', '/v2/emergency/enabled', { enabled: true })).status, 401, 'needs a key');
  await a.call(t, 'PUT', '/v2/emergency/enabled', { enabled: true });
  assert.equal((await a.call(null, 'POST', '/v2/emergency', { code })).status, 201, 'the code was not spent while it was off');
});

test('wrong emergency codes are rate limited per address', async () => {
  const a = await boot();
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await a.call(null, 'POST', '/v2/emergency', { code: `BSA-X${i}` })).status;
  assert.equal(last, 429);
});

test('creating a normal reserve key does not cancel a waiting emergency key', async () => {
  const a = await boot();
  const t = a.first!.token;
  const r = await a.call(null, 'POST', '/v2/emergency', { code: await emergency(a) });
  const mine = (await a.call(t, 'POST', '/v2/reserve')).body;
  await a.call(t, 'POST', '/v2/reserve/confirm', { id: mine.id });
  assert.equal((await a.call(t, 'GET', '/v2/reserve')).body.emergencyReadyAt, r.body.readyAt, 'still waiting, the owner must cancel it on purpose');
});

test('two emergency codes at the same moment make only one waiting key', async () => {
  const a = await boot();
  const c1 = await emergency(a);
  const c2 = await emergency(a);
  const [x, y] = await Promise.all([a.call(null, 'POST', '/v2/emergency', { code: c1 }), a.call(null, 'POST', '/v2/emergency', { code: c2 })]);
  assert.deepEqual([x.status, y.status].sort(), [201, 409]);
});

test('7.0: the emergency-code command makes a one-time code on the server; only a hash is stored', async () => {
  const a = await boot();
  const lines: string[] = [];
  const log = console.log;
  console.log = (m: unknown) => void lines.push(String(m));
  try {
    await main(['emergency-code'], { BSA_DATA: a.dir } as NodeJS.ProcessEnv);
  } finally {
    console.log = log;
  }
  const code = /Notfallcode: ([A-Z0-9-]+)/.exec(lines.join('\n'))?.[1] ?? '';
  assert.match(code, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/);
  const file = await readFile(join(a.dir, 'emergency-codes.json'), 'utf8');
  assert.ok(!file.includes(code) && !file.includes(code.replace(/-/g, '')), 'the code itself is not on disk');
  // Typed in lower case and with spaces it is the same code.
  const r = await a.call(null, 'POST', '/v2/emergency', { code: code.toLowerCase().replace(/-/g, ' ') });
  assert.equal(r.status, 201);
  assert.equal(JSON.parse(await readFile(join(a.dir, 'emergency-codes.json'), 'utf8')).length, 0, 'taken off the list');
  // A copy of the code file from before (e.g. a backup) does not bring it back: the used id is kept in the registry.
  await writeFile(join(a.dir, 'emergency-codes.json'), file);
  await a.call(a.first!.token, 'POST', '/v2/emergency/cancel');
  assert.equal((await a.call(null, 'POST', '/v2/emergency', { code })).body.error, 'code_used');
});

test('7.0: emergency codes expire after 24 hours, at most 3 are open, and signed codes of 6.9 are refused', async () => {
  const a = await boot();
  let now = Date.now();
  const store = new EmergencyCodes(a.dir, () => now);
  const old = (await store.create()).code;
  await store.create();
  await store.create();
  await assert.rejects(store.create(), /too many/);
  now += EMERGENCY_CODE_TTL_MS;
  const fresh = (await store.create()).code;
  assert.equal(await store.has(old.replace(/-/g, '')), false, 'expired');
  assert.equal(await store.has(fresh.replace(/-/g, '')), true);
  const vendor = await a.call(null, 'POST', '/v2/emergency', { code: `BSA-${'ABCDE-'.repeat(24)}ABCDE` });
  assert.equal(vendor.status, 400);
  assert.equal(vendor.body.error, 'code_vendor');
  assert.equal((await a.call(null, 'POST', '/v2/emergency', { code: 'ABCDE-ABCDE-ABCDE-ABCDE' })).body.error, 'code_unknown');
});
