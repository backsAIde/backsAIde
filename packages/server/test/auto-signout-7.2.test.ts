import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { Service } from '../src/service.js';

/**
 * 7.2: a person may switch off the idle sign-out of their browser sessions, confirmed with a fresh access key of their
 * own and a code of the authenticator app. Switching it on needs nothing. The admin can forbid it for everybody.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

type Res = { status: number; body: Record<string, unknown> };

async function boot() {
  const clock = { t: 1_800_000_000_000 };
  const web = { t: 1_800_000_000_000 };
  const dir = await mkdtemp(join(tmpdir(), 'bsa-auto-'));
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t, webNow: () => web.t, webIdleMs: 1000 });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const secrets = new Map<string, string>();
  const bearer = async (token: string, device: string, method: string, path: string, body?: unknown): Promise<Res> => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-device': device, 'content-type': 'application/json', ...(secrets.has(device) ? { 'x-device-secret': secrets.get(device) as string } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const issued = res.headers.get('x-device-secret');
    if (issued) secrets.set(device, issued);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  };
  const devA = 'a'.repeat(32);
  const owner = first.token;
  // Second factor of the owner on.
  assert.equal((await bearer(owner, devA, 'GET', '/v2/notes')).status, 200);
  const begin = await bearer(owner, devA, 'POST', '/v2/mfa/begin');
  const secret = begin.body.secret as string;
  const code = (): string => hotp(unbase32(secret), Math.floor(clock.t / 30000));
  const next = (): void => {
    clock.t += 30_000;
  };
  assert.equal((await bearer(owner, devA, 'POST', '/v2/mfa/activate', { code: code() })).status, 200);
  next();
  /** Signs in in the browser with a key (and a fresh code); returns a cookie client. */
  const browser = async (token: string, mfaCode: string | undefined = undefined) => {
    const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, ...(mfaCode ? { code: mfaCode } : {}) }) });
    assert.equal(login.status, 200, `browser sign-in (${login.status})`);
    const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    return async (method: string, path: string, body?: unknown): Promise<Res> => {
      const res = await fetch(base + path, { method, headers: { cookie, origin: base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    };
  };
  const b = await browser(owner, code());
  next();
  return { service, base, owner, devA, bearer, browser, b, code, next, web, clock };
}

test('switching off needs the own key and a fresh code; wrong ones are refused and nothing changes', async () => {
  const s = await boot();
  assert.equal((await s.b('GET', '/v3/me')).body.autoAbmeldung, true, 'on by default');
  const st = await s.b('GET', '/v3/me/auto-abmeldung');
  assert.deepEqual(st.body, { an: true, gewaehlt: true, erlaubt: true, zweiFaktor: true, lang: 'aus' });

  const noProof = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false });
  assert.equal(noProof.status, 403);
  assert.equal(noProof.body.error, 'key_invalid');
  const wrongKey = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: 'bsa_wrong_key_value', code: s.code() });
  assert.equal(wrongKey.status, 403);
  assert.equal(wrongKey.body.error, 'key_invalid');
  const wrongCode = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: '000000' === s.code() ? '111111' : '000000' });
  assert.equal(wrongCode.status, 403);
  assert.equal(wrongCode.body.error, 'totp_invalid');
  const backup = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: 'ABCDEF-123456' });
  assert.equal(backup.body.error, 'totp_invalid', 'backup codes are not taken');
  assert.equal((await s.b('GET', '/v3/me')).body.autoAbmeldung, true, 'still on');

  const ok = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.an, false);
  assert.equal((await s.b('GET', '/v3/me')).body.autoAbmeldung, false);
});

test('a code is used once only', async () => {
  const s = await boot();
  const c = s.code();
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: c })).status, 200);
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: true })).status, 200);
  const again = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: c });
  assert.equal(again.status, 403);
  assert.equal(again.body.error, 'totp_invalid');
});

test('wrong keys are throttled like a sign-in; a blocked address gets no try even with the right key', async () => {
  const s = await boot();
  let last: Res | null = null;
  for (let i = 0; i < 6; i++) last = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: `bsa_wrong_${i}_xxxxxxxxxxxxxxxx`, code: '123456' });
  assert.equal(last?.status, 429);
  assert.equal(last?.body.error, 'too_many_attempts');
  const right = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() });
  assert.equal(right.status, 429, 'blocked address');
  assert.equal((await s.b('GET', '/v3/me')).body.autoAbmeldung, true);
});

test('wrong codes are throttled per person', async () => {
  const s = await boot();
  let last: Res | null = null;
  for (let i = 0; i < 6; i++) last = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: String(100000 + i) === s.code() ? '999999' : String(100000 + i) });
  assert.equal(last?.status, 429);
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() })).status, 429);
});

test("another person's key, a Claude key and a reserve key do not count", async () => {
  const s = await boot();
  // Another person (made by the admin, joined with a pairing code, second factor set up).
  const made = await s.service.createUser('Bea', 'member');
  const paired = await fetch(`${s.base}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: made.pairing.code, label: 'Handy Bea' }) });
  const bea = ((await paired.json()) as { token: string }).token;
  // Two people: forbidden by default (review 7.2b); the admin allows it so the key check is what refuses.
  assert.equal((await s.b('PUT', '/v3/admin/auto-abmeldung', { allowed: true })).status, 200);
  // 8.2.1 (audit A1): a Claude key needs a fresh authenticator code.
  const claude = await s.bearer(s.owner, s.devA, 'POST', '/v2/tokens', { label: 'Claude', mcp: true, code: s.code() });
  assert.equal(claude.status, 201);
  s.next();
  const reserve = await s.service.createReserve();
  for (const [name, token] of [['other person', bea], ['claude', claude.body.token as string], ['reserve', reserve.token]] as const) {
    const r = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token, code: s.code() });
    assert.equal(r.status, 403, name);
    assert.equal(r.body.error, 'key_invalid', name);
  }
  assert.equal((await s.b('GET', '/v3/me')).body.autoAbmeldung, true);
});

test("8.2.1: the owner's Rechner-Agent device key and a cockpit agent key do not count as the person's key", async () => {
  const s = await boot();
  const ownerId = s.service.users.owner().id;
  // A Rechner-Agent's device key is a normal access key of the person, marked as the agent's by the gate.
  const pc = await s.service.addToken('Rechner PC', { userId: ownerId });
  await s.service.ext.agentGate.registerRechner(pc.id, ownerId, Date.now());
  // A key of the Agenten-Cockpit (stands in for one the cockpit made; only the gate's verdict matters here).
  const cockpit = await s.service.addToken('Cockpit', { userId: ownerId });
  const gate = s.service.ext.agentGate;
  const isAgentKey = gate.isAgentKey.bind(gate);
  gate.isAgentKey = (id: string) => id === cockpit.id || isAgentKey(id);
  for (const [name, token] of [['rechner', pc.token], ['cockpit', cockpit.token]] as const) {
    const r = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token, code: s.code() });
    assert.equal(r.status, 403, name);
    assert.equal(r.body.error, 'key_invalid', name);
  }
  assert.equal((await s.b('GET', '/v3/me')).body.autoAbmeldung, true);
  // The person's own key still does it.
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() })).status, 200);
});

test('without a second factor it cannot be switched off', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-auto-nomfa-'));
  const service = new Service({ dataDir: dir });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: first.token }) });
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const r = await fetch(`${base}/v3/me/auto-abmeldung`, { method: 'PUT', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ on: false, token: first.token, code: '123456' }) });
  assert.equal(r.status, 409);
  assert.equal(((await r.json()) as { error: string }).error, 'mfa_required');
});

test('only in the browser and never for Claude', async () => {
  const s = await boot();
  const app = await s.bearer(s.owner, s.devA, 'PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() });
  assert.equal(app.status, 403);
  assert.equal(app.body.error, 'browser_only');
});

test('off: the server does not sign the browser out when idle; on again (no confirmation): it does', async () => {
  const s = await boot();
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() })).status, 200);
  s.web.t += 60 * 60_000;
  assert.equal((await s.b('GET', '/v2/notes')).status, 200, 'no idle limit');
  // Background requests only, for a long time: still signed in.
  s.web.t += 5 * 60 * 60_000;
  assert.equal((await s.b('GET', '/v2/changes?since=0')).status, 200);
  const on = await s.b('PUT', '/v3/me/auto-abmeldung', { on: true });
  assert.equal(on.status, 200);
  assert.equal(on.body.an, true);
  s.web.t += 2000;
  const r = await s.b('GET', '/v2/notes');
  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'session_idle');
});

test('the 30-day limit, signing out and revoking the key still end a session without idle sign-out', async () => {
  const s = await boot();
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() })).status, 200);
  // A second browser session with a second key of the same person.
  const k2 = await s.bearer(s.owner, s.devA, 'POST', '/v2/tokens', { label: 'Zweiter Browser' });
  s.next();
  const b2 = await s.browser(k2.body.token as string, s.code());
  s.next();
  const b3 = await s.browser(s.owner, s.code());
  s.next();
  assert.equal((await b2('GET', '/v2/notes')).status, 200);
  assert.equal((await s.bearer(s.owner, s.devA, 'DELETE', `/v2/tokens/${(k2.body as { id: string }).id}`)).status, 200);
  assert.equal((await b2('GET', '/v2/notes')).status, 401, 'revoked key');
  assert.equal((await b3('DELETE', '/v2/session')).status, 200);
  assert.equal((await b3('GET', '/v2/notes')).status, 401, 'signed out');
  s.web.t += 30 * 24 * 3600_000 + 1000;
  assert.equal((await s.b('GET', '/v2/notes')).status, 401, '30 days');
});

test('the admin can forbid it: then the idle sign-out applies to everybody again', async () => {
  const s = await boot();
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() })).status, 200);
  s.next();
  assert.equal((await s.b('PUT', '/v3/admin/auto-abmeldung', { allowed: false })).status, 200);
  const st = await s.b('GET', '/v3/me/auto-abmeldung');
  // Forbidding also clears the earlier opt-out (review 7.2b).
  assert.deepEqual(st.body, { an: true, gewaehlt: true, erlaubt: false, zweiFaktor: true, lang: 'aus' });
  assert.equal((await s.b('GET', '/v3/users')).body.idleOptOut, false);
  const refused = await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error, 'auto_signout_forbidden');
  s.web.t += 2000;
  assert.equal((await s.b('GET', '/v2/notes')).body.error, 'session_idle');
});

test('a member cannot change the admin switch', async () => {
  const s = await boot();
  const made = await s.service.createUser('Bea', 'member');
  const paired = await fetch(`${s.base}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: made.pairing.code, label: 'Handy Bea' }) });
  const bea = ((await paired.json()) as { token: string }).token;
  const r = await s.bearer(bea, 'c'.repeat(32), 'PUT', '/v3/admin/auto-abmeldung', { allowed: false });
  assert.notEqual(r.status, 200);
  // A second person ends the one-person default (review 7.2b): forbidden until the admin chooses.
  assert.equal(s.service.users.idleOptOutAllowed(), false);
});

test('the log names the change, never the key or the code', async () => {
  const s = await boot();
  const c = s.code();
  await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: 'bsa_wrong_key_for_log_xxxxxxxx', code: '123456' });
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: c })).status, 200);
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: true })).status, 200);
  await new Promise((r) => setTimeout(r, 700));
  const log = s.service.ext.store.auditLog('all');
  const mine = log.filter((e) => e.what.startsWith('session.auto-signout'));
  assert.ok(mine.some((e) => e.what === 'session.auto-signout' && e.detail.startsWith('off')));
  assert.ok(mine.some((e) => e.what === 'session.auto-signout' && e.detail === 'on'));
  assert.ok(mine.some((e) => e.what === 'session.auto-signout.refused'));
  const text = JSON.stringify(log);
  assert.ok(!text.includes(s.owner), 'no key');
  assert.ok(!text.includes('bsa_wrong_key_for_log'), 'no wrong key');
  assert.ok(!mine.some((e) => e.detail.includes(c) || e.detail.includes('123456')), 'no code');
});


test('review 7.2b: forbidding clears earlier opt-outs; a second person ends the one-person default', async () => {
  const s = await boot();
  assert.equal(s.service.users.idleOptOutAllowed(), true, 'one person: allowed by default');
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() })).status, 200);
  s.next();
  // Forbid and allow again: the old opt-out does not come back by itself.
  assert.equal((await s.b('PUT', '/v3/admin/auto-abmeldung', { allowed: false })).status, 200);
  assert.equal((await s.b('PUT', '/v3/admin/auto-abmeldung', { allowed: true })).status, 200);
  assert.deepEqual((await s.b('GET', '/v3/me/auto-abmeldung')).body, { an: true, gewaehlt: true, erlaubt: true, zweiFaktor: true, lang: 'aus' });
  // Switched off again (explicitly allowed), then a second person: the explicit choice stays, the opt-out too.
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() })).status, 200);
  s.next();
  await s.service.createUser('Bea', 'member');
  assert.equal(s.service.users.idleOptOutAllowed(), true, 'explicit admin choice survives');
  assert.equal(s.service.users.idleExempt(s.service.users.users()[0]?.id ?? ''), true);
});

test('review 7.2b: without an admin choice a second person forbids it and clears earlier opt-outs', async () => {
  const s = await boot();
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung', { on: false, token: s.owner, code: s.code() })).status, 200);
  s.next();
  await s.service.createUser('Bea', 'member');
  assert.equal(s.service.users.idleOptOutAllowed(), false);
  assert.equal((await s.b('GET', '/v3/me/auto-abmeldung')).body.gewaehlt, true, 'opt-out cleared');
});
