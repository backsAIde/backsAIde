import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { base32, hotp, unbase32 } from '../src/mfa.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
const dev = (c: string): string => c.repeat(32);

test('TOTP matches the RFC 6238 and RFC 4226 test vectors, base32 round trips', () => {
  const key = Buffer.from('12345678901234567890');
  assert.equal(hotp(key, Math.floor(59 / 30), 8), '94287082');
  assert.equal(hotp(key, Math.floor(1111111109 / 30), 8), '07081804');
  assert.equal(hotp(key, 0), '755224');
  assert.equal(hotp(key, 9), '520489');
  assert.deepEqual(unbase32(base32(key)), key);
  assert.equal(base32(Buffer.from('foobar')), 'MZXW6YTBOI');
});

/**
 * Device secrets (6.0, finding 9 of the 5.6.2 review): an approved app device gets a secret from the server and sends it
 * as X-Device-Secret. The test client keeps them per device like the app does in its encrypted storage.
 */
async function boot(dataDir?: string, clock = { t: 1_800_000_000_000 }, secrets = new Map<string, string>()) {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), 'bsa-m-')));
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t });
  const first = await service.initialize('Test');
  const srv = createHttpServer(service, async (req, res, s, url) => mcpHandler(service)(req, res, s, url));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (token: string | null, device: string | null, method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(device ? { 'x-device': device } : {}), ...(device && secrets.has(device) ? { 'x-device-secret': secrets.get(device) as string } : {}), 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const issued = res.headers.get('x-device-secret');
    if (device && issued) secrets.set(device, issued);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any>, headers: res.headers };
  };
  const code = (secret: string): string => hotp(unbase32(secret), Math.floor(clock.t / 30000));
  const next = (): void => {
    clock.t += 30_000;
  };
  return { dir, service, first, base, call, code, next, clock, secrets };
}

/** Switches the factor on with the first key on device A. */
async function enable(a: Awaited<ReturnType<typeof boot>>) {
  const t = a.first!.token;
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/notes')).status, 200); // device A is known
  const begin = await a.call(t, dev('a'), 'POST', '/v2/mfa/begin');
  assert.equal(begin.status, 201);
  assert.match(begin.body.uri, /^otpauth:\/\/totp\//);
  const act = await a.call(t, dev('a'), 'POST', '/v2/mfa/activate', { code: a.code(begin.body.secret) });
  assert.equal(act.status, 200);
  assert.equal(act.body.backup.length, 10);
  a.next();
  return { secret: begin.body.secret as string, backup: act.body.backup as string[] };
}

const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } };

test('after switching on, the known device keeps working and a new device needs a code once', async () => {
  const a = await boot();
  const t = a.first!.token;
  const { secret } = await enable(a);
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/notes')).status, 200, 'known device');
  const k2 = (await a.call(t, dev('a'), 'POST', '/v2/tokens', { label: 'Zettel' })).body.token as string;
  const k3 = (await a.call(t, dev('a'), 'POST', '/v2/tokens', { label: 'Zettel 2' })).body.token as string;
  const blocked = await a.call(k2, dev('b'), 'GET', '/v2/notes');
  assert.equal(blocked.status, 401);
  assert.equal(blocked.body.error, 'totp_required');
  assert.equal((await a.call(k2, dev('b'), 'POST', '/v2/mfa/verify', { code: '000000' })).body.error, 'totp_invalid');
  assert.equal((await a.call(k2, dev('b'), 'POST', '/v2/mfa/verify', { code: a.code(secret) })).status, 200);
  assert.notEqual((await a.call(k2, dev('b'), 'GET', '/v2/notes')).status, 401, 'approved now (a locked device would say 402, not 401)');
  assert.equal((await a.call(k3, dev('c'), 'GET', '/v2/notes')).status, 401, 'another key on another device is still blocked');
  assert.equal((await a.call(t, null, 'GET', '/v2/notes')).status, 401, 'no device id at all is not enough, even for the owner key');
});

test('a code works once only, and an old code is refused', async () => {
  const a = await boot();
  const t = a.first!.token;
  const { secret } = await enable(a);
  const c = a.code(secret);
  assert.equal((await a.call(t, dev('b'), 'POST', '/v2/mfa/verify', { code: c })).status, 200);
  assert.equal((await a.call(t, dev('c'), 'POST', '/v2/mfa/verify', { code: c })).status, 401, 'same code again');
  a.next();
  a.next();
  a.next();
  assert.equal((await a.call(t, dev('c'), 'POST', '/v2/mfa/verify', { code: c })).status, 401, 'three steps old');
  assert.equal((await a.call(t, dev('c'), 'POST', '/v2/mfa/verify', { code: a.code(secret) })).status, 200);
});

test('a browser session needs the code, and the cookie then works', async () => {
  const a = await boot();
  const t = a.first!.token;
  const { secret } = await enable(a);
  const no = await a.call(null, null, 'POST', '/v2/session', { token: t });
  assert.equal(no.status, 401);
  assert.equal(no.body.error, 'totp_required');
  assert.equal((await a.call(null, null, 'POST', '/v2/session', { token: t, code: '123456' })).body.error, 'totp_invalid');
  const ok = await a.call(null, null, 'POST', '/v2/session', { token: t, code: a.code(secret) });
  assert.equal(ok.status, 200);
  assert.ok(ok.headers.get('set-cookie')?.includes('bsa_session='));
});

test('backup codes work once each', async () => {
  const a = await boot();
  const t = a.first!.token;
  const { backup } = await enable(a);
  assert.equal((await a.call(t, dev('b'), 'POST', '/v2/mfa/verify', { code: backup[0]! })).status, 200);
  assert.equal((await a.call(t, dev('c'), 'POST', '/v2/mfa/verify', { code: backup[0]! })).status, 401, 'spent');
  assert.equal((await a.call(t, dev('c'), 'POST', '/v2/mfa/verify', { code: backup[1]!.toLowerCase() })).status, 200, 'case does not matter');
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/mfa')).body.backupLeft, 8);
});

test('wrong codes are counted for the whole server and then wait', async () => {
  const a = await boot();
  const t = a.first!.token;
  await enable(a);
  const codes: number[] = [];
  for (let i = 0; i < 7; i++) codes.push((await a.call(t, dev('b'), 'POST', '/v2/mfa/verify', { code: '000001' })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 401, 429, 429]);
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/notes')).status, 200, 'approved devices are not touched');
});

test('a pairing releases the new device without a code, once', async () => {
  const a = await boot();
  const t = a.first!.token;
  const { secret } = await enable(a);
  // 8.2.1 (audit A1): with the factor on, a pairing code needs a fresh authenticator code.
  const p = await a.call(t, dev('a'), 'POST', '/v2/pairings', { code: a.code(secret) });
  const paired = await a.call(null, null, 'POST', '/v2/pair', { code: p.body.code, label: 'Neu' });
  assert.equal(paired.status, 201);
  const nt = paired.body.token as string;
  assert.notEqual((await a.call(nt, dev('d'), 'GET', '/v2/notes')).status, 401, 'first device is released');
  assert.equal((await a.call(nt, dev('e'), 'GET', '/v2/notes')).status, 401, 'a copy of the key on another device is not');
});

test('a Claude key is released when made and is good for /mcp only', async () => {
  const a = await boot();
  const t = a.first!.token;
  const { secret } = await enable(a);
  // 8.2.1 (audit A1): with the factor on, a Claude key needs a fresh authenticator code.
  const claude = (await a.call(t, dev('a'), 'POST', '/v2/tokens', { label: 'Claude', mcp: true, code: a.code(secret) })).body.token as string;
  const normal = (await a.call(t, dev('a'), 'POST', '/v2/tokens', { label: 'Zettel' })).body.token as string;
  assert.notEqual((await a.call(claude, null, 'POST', '/mcp', INIT)).status, 401, 'Claude key on /mcp');
  assert.equal((await a.call(claude, dev('f'), 'GET', '/v2/notes')).status, 401, 'Claude key is no browser key');
  assert.equal((await a.call(normal, null, 'POST', '/mcp', INIT)).status, 401, 'a normal key on /mcp');
  assert.equal((await a.call(normal, dev('f'), 'GET', '/v2/notes')).status, 401, 'a normal key on a new device');
});

test('existing Claude keys keep working when the factor is switched on', async () => {
  const a = await boot();
  const t = a.first!.token;
  const claude = (await a.call(t, dev('a'), 'POST', '/v2/tokens', { label: 'Claude' })).body.token as string;
  assert.notEqual((await a.call(claude, null, 'POST', '/mcp', INIT)).status, 401, 'before');
  await enable(a);
  assert.notEqual((await a.call(claude, null, 'POST', '/mcp', INIT)).status, 401, 'after');
});

test('switching off needs a code; a reserve key resets the factor and leaves a notice only a normal key clears', async () => {
  const a = await boot();
  const t = a.first!.token;
  await enable(a);
  assert.equal((await a.call(t, dev('a'), 'POST', '/v2/mfa/disable', { code: '111111' })).status, 401);
  const r = (await a.call(t, dev('a'), 'POST', '/v2/reserve')).body;
  await a.call(t, dev('a'), 'POST', '/v2/reserve/confirm', { id: r.id });
  assert.equal((await a.call(r.token, null, 'GET', '/v2/notes')).status, 403, 'a reserve key reads nothing');
  assert.equal((await a.call(r.token, null, 'POST', '/v2/mfa/begin')).status, 403);
  assert.equal((await a.call(r.token, null, 'POST', '/v2/pairings', {})).status, 201);
  const st = (await a.call(t, dev('a'), 'GET', '/v2/mfa')).body;
  assert.equal(st.enabled, false);
  assert.ok(st.resetAt, 'everybody sees the notice');
  assert.equal((await a.call(r.token, null, 'POST', '/v2/mfa/dismiss')).status, 403);
  assert.equal((await a.call(t, dev('a'), 'POST', '/v2/mfa/dismiss')).status, 200);
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/mfa')).body.resetAt, null);
});

test('the factor survives a restart', async () => {
  const clock = { t: 1_800_000_000_000 };
  const a = await boot(undefined, clock);
  const t = a.first!.token;
  await enable(a);
  const b = await boot(a.dir, clock, a.secrets);
  assert.equal((await b.call(t, dev('a'), 'GET', '/v2/notes')).status, 200, 'known device after restart');
  assert.equal((await b.call(t, dev('8'), 'GET', '/v2/notes')).status, 401, 'new device after restart');
  assert.equal((await b.call(t, dev('a'), 'GET', '/v2/mfa')).body.enabled, true);
});

test('without the factor nothing changes', async () => {
  const a = await boot();
  const t = a.first!.token;
  assert.equal((await a.call(t, dev('9'), 'GET', '/v2/notes')).status, 200);
  assert.equal((await a.call(t, null, 'GET', '/v2/notes')).status, 200);
  assert.equal((await a.call(null, null, 'POST', '/v2/session', { token: t })).status, 200);
});

test('after the first-run setup the factor is mandatory and cannot be switched off', async () => {
  const a = await boot();
  const t = a.first!.token;
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/notes')).status, 200, 'device A is known');
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/mfa')).body.required, false, 'an existing server is not forced');
  const form = { kind: 'person', name: 'Erika Muster', street: 'Hauptstr. 1', zip: '76767', city: 'Hagenbach', country: 'Deutschland', email: 'erika@example.org', accepted: true };
  assert.equal((await a.call(t, dev('a'), 'POST', '/v2/operator', form)).status, 201);
  const st = (await a.call(t, dev('a'), 'GET', '/v2/mfa')).body;
  assert.equal(st.required, true);
  assert.equal(st.enabled, false);
  const begin = await a.call(t, dev('a'), 'POST', '/v2/mfa/begin');
  assert.equal((await a.call(t, dev('a'), 'POST', '/v2/mfa/activate', { code: a.code(begin.body.secret) })).status, 200);
  a.next();
  const off = await a.call(t, dev('a'), 'POST', '/v2/mfa/disable', { code: a.code(begin.body.secret) });
  assert.equal(off.status, 403);
  assert.equal(off.body.error, 'mfa_required');
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/mfa')).body.enabled, true);
});

test('the reset notice survives a new enrolment and only a normal key clears it', async () => {
  const a = await boot();
  const t = a.first!.token;
  await enable(a);
  const r = (await a.call(t, dev('a'), 'POST', '/v2/reserve')).body;
  await a.call(t, dev('a'), 'POST', '/v2/reserve/confirm', { id: r.id });
  assert.equal((await a.call(r.token, null, 'POST', '/v2/mfa/reset')).status, 200);
  const begin = await a.call(t, dev('a'), 'POST', '/v2/mfa/begin');
  assert.equal((await a.call(t, dev('a'), 'POST', '/v2/mfa/activate', { code: a.code(begin.body.secret) })).status, 200);
  assert.ok((await a.call(t, dev('a'), 'GET', '/v2/mfa')).body.resetAt, 'the notice is still there');
});

test('a new server refuses everything but the set-up until the factor is on', async () => {
  const a = await boot();
  const t = a.first!.token;
  const form = { kind: 'person', name: 'Erika Muster', street: 'Hauptstr. 1', zip: '76767', city: 'Hagenbach', country: 'Deutschland', email: 'erika@example.org', accepted: true };
  assert.equal((await a.call(t, dev('a'), 'POST', '/v2/operator', form)).status, 201);
  const notes = await a.call(t, dev('a'), 'GET', '/v2/notes');
  assert.equal(notes.status, 403);
  assert.equal(notes.body.error, 'mfa_setup_required');
  assert.equal((await a.call(t, dev('a'), 'POST', '/v2/tokens', { label: 'x' })).status, 403);
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/settings')).status, 200, 'the page can still start');
  const begin = await a.call(t, dev('a'), 'POST', '/v2/mfa/begin');
  assert.equal((await a.call(t, dev('a'), 'POST', '/v2/mfa/activate', { code: a.code(begin.body.secret) })).status, 200);
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/notes')).status, 200, 'the device that set it up goes on');
});

test('a key only named Claude is no Claude key (review 6.0, finding 12), and a Claude key cannot burn the code tries', async () => {
  const a = await boot();
  const t = a.first!.token;
  const named = (await a.call(t, dev('a'), 'POST', '/v2/tokens', { label: 'Claude Desktop' })).body.token as string;
  const claude = (await a.call(t, dev('a'), 'POST', '/v2/tokens', { label: 'Mein Assistent', mcp: true })).body.token as string;
  await enable(a);
  assert.equal((await a.call(named, null, 'POST', '/mcp', INIT)).status, 401, 'the name alone no longer gets past the second factor');
  assert.notEqual((await a.call(claude, null, 'POST', '/mcp', INIT)).status, 401, 'a key made for Claude keeps working');
  assert.equal((await a.call(claude, dev('f'), 'POST', '/v2/mfa/verify', { code: '000000' })).status, 403);
});

test('the device id alone is not enough: a stolen key with the id of an approved device but without its secret is refused', async () => {
  const a = await boot();
  const t = a.first!.token;
  const { secret } = await enable(a);
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/notes')).status, 200, 'the real device with its secret');
  a.secrets.delete(dev('a'));
  const stolen = await a.call(t, dev('a'), 'GET', '/v2/notes');
  assert.equal(stolen.status, 401);
  assert.equal(stolen.body.error, 'totp_required');
  // A wrong secret is no better.
  a.secrets.set(dev('a'), 'x'.repeat(43));
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/notes')).status, 401);
  // One code gives the device a new secret; the old one stops working.
  a.secrets.delete(dev('a'));
  const v = await a.call(t, dev('a'), 'POST', '/v2/mfa/verify', { code: a.code(secret) });
  assert.equal(v.status, 200);
  assert.match(v.body.deviceSecret, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await a.call(t, dev('a'), 'GET', '/v2/notes')).status, 200);
});

test('a device approved before 6.0 (id only) needs one code, then works with its secret', async () => {
  const a = await boot();
  const t = a.first!.token;
  const { secret } = await enable(a);
  // What a 5.x server left: the device id in the old list, no secret.
  const k2 = (await a.call(t, dev('a'), 'POST', '/v2/tokens', { label: 'Handy' })).body.token as string;
  const mfa = a.service.mfa as unknown as { state: { approved: string[]; bound?: unknown[] } };
  mfa.state.approved.push(dev('7'));
  const old = await a.call(k2, dev('7'), 'GET', '/v2/notes');
  assert.equal(old.status, 401);
  assert.equal(old.body.upgrade, true, 'the app learns it needs its one-time upgrade');
  assert.equal((await a.call(k2, dev('7'), 'POST', '/v2/mfa/verify', { code: a.code(secret) })).status, 200);
  assert.equal((await a.call(k2, dev('7'), 'GET', '/v2/notes')).status, 200);
});

test('a pairing key releases one device only, even with parallel requests', async () => {
  const a = await boot();
  const t = a.first!.token;
  const { secret } = await enable(a);
  // 8.2.1 (audit A1): with the factor on, a pairing code needs a fresh authenticator code.
  const p = await a.call(t, dev('a'), 'POST', '/v2/pairings', { code: a.code(secret) });
  const nt = (await a.call(null, null, 'POST', '/v2/pair', { code: p.body.code, label: 'Neu' })).body.token as string;
  const res = await Promise.all(['1', '2', '3', '4'].map((c) => a.call(nt, dev(c), 'GET', '/v2/notes')));
  assert.equal(res.filter((r) => r.status !== 401).length, 1, 'only one device got through');
});
