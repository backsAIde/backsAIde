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
 * 7.4.2: a person asks the server owner for 30 minutes instead of 5 before the idle sign-out; only an admin grants it,
 * per person. The server alone decides (its own longer limit), the page only shows it. Asking grants nothing; a member
 * cannot grant; refusing or taking it back works at once.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

type Res = { status: number; body: Record<string, unknown> };

async function boot() {
  const clock = { t: 1_800_000_000_000 };
  const web = { t: 1_800_000_000_000 };
  const dir = await mkdtemp(join(tmpdir(), 'bsa-long-'));
  // Short times for the test: 1 s normal limit, 5 s the longer one.
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t, webNow: () => web.t, webIdleMs: 1000, webIdleTermMs: 5000 });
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
  assert.equal((await bearer(owner, devA, 'GET', '/v2/notes')).status, 200);
  const begin = await bearer(owner, devA, 'POST', '/v2/mfa/begin');
  const secret = begin.body.secret as string;
  const code = (): string => hotp(unbase32(secret), Math.floor(clock.t / 30000));
  const next = (): void => {
    clock.t += 30_000;
  };
  assert.equal((await bearer(owner, devA, 'POST', '/v2/mfa/activate', { code: code() })).status, 200);
  next();
  const browser = async (token: string, mfaCode: string) => {
    const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, code: mfaCode }) });
    assert.equal(login.status, 200, `browser sign-in (${login.status})`);
    const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    return async (method: string, path: string, body?: unknown): Promise<Res> => {
      const res = await fetch(base + path, { method, headers: { cookie, origin: base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    };
  };
  const b = await browser(owner, code());
  next();
  const ownerId = service.users.users()[0]?.id ?? '';
  return { service, base, owner, ownerId, devA, bearer, browser, b, code, next, web };
}

test('asking grants nothing; a member can neither grant nor ask from the app; an admin grants, the server waits longer', async () => {
  const s = await boot();
  assert.equal((await s.b('GET', '/v3/me/auto-abmeldung')).body.lang, 'aus');
  assert.equal((await s.b('GET', '/v3/me')).body.abmeldungLang, false);

  const ask = await s.b('PUT', '/v3/me/auto-abmeldung/lang', { antrag: true });
  assert.equal(ask.status, 200);
  assert.equal(ask.body.lang, 'beantragt');
  const row = ((await s.b('GET', '/v3/users')).body.users as { id: string; langeAbmeldung: string }[]).find((u) => u.id === s.ownerId);
  assert.equal(row?.langeAbmeldung, 'beantragt', 'the admin sees the request');
  assert.equal((await s.b('GET', '/v3/me')).body.abmeldungLang, false, 'asked, not granted');
  assert.equal(s.service.users.longIdleGranted(s.ownerId), false);

  // A member cannot grant it (not for others, not for themselves).
  const made = await s.service.createUser('Bea', 'member');
  const paired = await fetch(`${s.base}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: made.pairing.code, label: 'Handy Bea' }) });
  const bea = ((await paired.json()) as { token: string }).token;
  const devB = 'b'.repeat(32);
  for (const id of [s.ownerId, made.id]) {
    const r = await s.bearer(bea, devB, 'PUT', `/v3/admin/users/${id}/lange-abmeldung`, { frei: true });
    assert.notEqual(r.status, 200, `member grant for ${id}`);
  }
  // Asking goes only from the browser (and never from a Claude key); this app key is refused before that even.
  assert.notEqual((await s.bearer(bea, devB, 'PUT', '/v3/me/auto-abmeldung/lang', { antrag: true })).status, 200);
  assert.equal((await s.bearer(s.owner, s.devA, 'PUT', '/v3/me/auto-abmeldung/lang', { antrag: true })).body.error, 'browser_only');
  assert.equal(s.service.users.longIdleGranted(s.ownerId), false);
  assert.equal(s.service.users.longIdleGranted(made.id), false);

  // Wrong input and unknown people.
  assert.equal((await s.b('PUT', '/v3/me/auto-abmeldung/lang', { antrag: 'ja' })).status, 400);
  assert.equal((await s.b('PUT', `/v3/admin/users/${'0'.repeat(16)}/lange-abmeldung`, { frei: true })).status, 404);

  const grant = await s.b('PUT', `/v3/admin/users/${s.ownerId}/lange-abmeldung`, { frei: true });
  assert.equal(grant.status, 200);
  assert.equal(grant.body.langeAbmeldung, 'frei');
  assert.equal((await s.b('GET', '/v3/me')).body.abmeldungLang, true);
  assert.equal((await s.b('GET', '/v3/me/auto-abmeldung')).body.lang, 'frei');

  // The server's own limit: past the normal one, inside the longer one, still signed in; past the longer one, not.
  s.web.t += 3000;
  assert.equal((await s.b('GET', '/v2/notes')).status, 200, 'longer limit');
  s.web.t += 6000;
  const out = await s.b('GET', '/v2/notes');
  assert.equal(out.status, 401);
  assert.equal(out.body.error, 'session_idle');
});

test('taking it back works at once; the person can give it back or withdraw the request', async () => {
  const s = await boot();
  assert.equal((await s.b('PUT', `/v3/admin/users/${s.ownerId}/lange-abmeldung`, { frei: true })).status, 200);
  assert.equal((await s.b('PUT', `/v3/admin/users/${s.ownerId}/lange-abmeldung`, { frei: false })).body.langeAbmeldung, 'aus');
  s.web.t += 2000;
  assert.equal((await s.b('GET', '/v2/notes')).body.error, 'session_idle', 'normal limit again');

  const b2 = await s.browser(s.owner, s.code());
  s.next();
  assert.equal((await b2('PUT', `/v3/admin/users/${s.ownerId}/lange-abmeldung`, { frei: true })).status, 200);
  // Asking again after the grant does not lower it; giving back does.
  assert.equal((await b2('PUT', '/v3/me/auto-abmeldung/lang', { antrag: true })).body.lang, 'frei');
  assert.equal((await b2('PUT', '/v3/me/auto-abmeldung/lang', { antrag: false })).body.lang, 'aus');
  assert.equal((await b2('PUT', '/v3/me/auto-abmeldung/lang', { antrag: true })).body.lang, 'beantragt');
  assert.equal((await b2('PUT', '/v3/me/auto-abmeldung/lang', { antrag: false })).body.lang, 'aus');
});

test('the GDPR information lists the idle sign-out settings', async () => {
  const s = await boot();
  await s.b('PUT', '/v3/me/auto-abmeldung/lang', { antrag: true });
  const data = await s.service.personalData(s.ownerId);
  assert.deepEqual(data.abmeldung, { automatisch: true, laengereZeit: 'beantragt' });
});

test('the log names request and decision, never a key', async () => {
  const s = await boot();
  await s.b('PUT', '/v3/me/auto-abmeldung/lang', { antrag: true });
  await s.b('PUT', `/v3/admin/users/${s.ownerId}/lange-abmeldung`, { frei: true });
  await new Promise((r) => setTimeout(r, 700));
  const log = s.service.ext.store.auditLog('all');
  assert.ok(log.some((e) => e.what === 'session.long-idle' && e.detail === 'requested'));
  assert.ok(log.some((e) => e.what === 'session.long-idle.decision' && e.detail.startsWith('granted')));
  assert.ok(!JSON.stringify(log).includes(s.owner));
});
