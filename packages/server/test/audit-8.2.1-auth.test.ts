import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Router } from '../src/api/rest/router.js';
import { HttpError, json, readJson } from '../src/api/rest/util.js';
import { createHttpServer } from '../src/http.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { mcpHandler } from '../src/mcp.js';
import { OAuthStore } from '../src/oauth.js';
import { Service } from '../src/service.js';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';

/**
 * Independent audit of 8.2.0, area A (sign-in and sessions): fresh code for lasting access (A1), cockpit and
 * Rechner-Agent keys never open a browser or Claude sign-in (A2), login CSRF on the public routes (A3), the owner's
 * mandatory second factor in the browser (A4), code lock-out per /64 (A5), backup status for admins only (A6),
 * nosniff on JSON answers (A7).
 */

const open: MuBooted[] = [];
after(async () => {
  for (const b of open) await b.close();
});

async function boot(): Promise<MuBooted> {
  const b = await muBoot();
  open.push(b);
  return b;
}

const codeOf = (secret: Buffer, t: number): string => hotp(secret, Math.floor(t / 30000));

/** Switches the owner's second factor on (from the owner's app device); returns the authenticator secret. */
async function ownerMfa(b: MuBooted): Promise<Buffer> {
  const begin = await b.call(b.owner, 'POST', '/v2/mfa/begin');
  assert.equal(begin.status, 201);
  const secret = unbase32(begin.body.secret as string);
  const act = await b.call(b.owner, 'POST', '/v2/mfa/activate', { code: codeOf(secret, b.clock.t) });
  assert.equal(act.status, 200);
  b.clock.t += 30_000;
  return secret;
}

/** A browser session of a key (cookie), with the code when the factor is on. */
async function browser(b: MuBooted, token: string, code?: string): Promise<string> {
  const r = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, ...(code ? { code } : {}) }) });
  assert.equal(r.status, 200, `browser login ${r.status}`);
  return r.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
}

async function viaCookie(b: MuBooted, cookie: string, method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await fetch(b.base + path, { method, headers: { cookie, origin: b.base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await r.text();
  return { status: r.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}

// ---- A1 ----

test('A1: with 2FA on, a pairing code needs a fresh authenticator code (no backup code, no wrong code)', async () => {
  const b = await boot();
  // muBoot's members keep their authenticator secret to themselves: this member is set up here.
  const made = await b.service.createUser('Bert', 'member');
  const bert: Client = { token: '', device: 'b'.repeat(32), userId: made.id };
  const paired = await b.call(null, 'POST', '/v2/pair', { code: made.pairing.code, label: 'Handy Bert' });
  assert.equal(paired.status, 201);
  bert.token = paired.body.token as string;
  const begin = await b.call(bert, 'POST', '/v2/mfa/begin');
  const s = unbase32(begin.body.secret as string);
  const act = await b.call(bert, 'POST', '/v2/mfa/activate', { code: codeOf(s, b.clock.t) });
  assert.equal(act.status, 200);
  const backup = (act.body.backup as string[])[0] as string;
  b.clock.t += 30_000;

  const none = await b.call(bert, 'POST', '/v2/pairings', {});
  assert.equal(none.status, 403);
  assert.equal(none.body.error, 'code_required');
  // No body at all (older pages) asks for the code too.
  const empty = await b.call(bert, 'POST', '/v2/pairings');
  assert.equal(empty.body.error, 'code_required');
  const wrong = await b.call(bert, 'POST', '/v2/pairings', { code: '000000' === codeOf(s, b.clock.t) ? '111111' : '000000' });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.body.error, 'code_invalid');
  // A backup code is the way back, not a proof of the app: refused, and it stays unused.
  const viaBackup = await b.call(bert, 'POST', '/v2/pairings', { code: backup });
  assert.equal(viaBackup.body.error, 'code_invalid');
  assert.equal((await b.service.users.mfaFor(bert.userId)).backupLeft(), 10);
  const ok = await b.call(bert, 'POST', '/v2/pairings', { code: codeOf(s, b.clock.t) });
  assert.equal(ok.status, 201);
  assert.match(ok.body.code as string, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  // The same code a second time (replay) does not count.
  const replay = await b.call(bert, 'POST', '/v2/pairings', { code: codeOf(s, b.clock.t) });
  assert.equal(replay.body.error, 'code_invalid');
});

test('A1: with 2FA on, a Claude key needs a fresh code; a normal key and the owner without 2FA do not', async () => {
  const b = await boot();
  // Owner without a second factor: nothing to ask.
  const plain = await b.call(b.owner, 'POST', '/v2/pairings', {});
  assert.equal(plain.status, 201);
  const claudeNoMfa = await b.call(b.owner, 'POST', '/v2/tokens', { label: 'Claude', mcp: true });
  assert.equal(claudeNoMfa.status, 201);

  const secret = await ownerMfa(b);
  const normal = await b.call(b.owner, 'POST', '/v2/tokens', { label: 'Tablet' });
  assert.equal(normal.status, 201);
  const ask = await b.call(b.owner, 'POST', '/v2/tokens', { label: 'Claude 2', mcp: true });
  assert.equal(ask.status, 403);
  assert.equal(ask.body.error, 'code_required');
  const before = b.service.tokens().length;
  const bad = await b.call(b.owner, 'POST', '/v2/tokens', { label: 'Claude 2', mcp: true, code: 'ABC123-XYZ' });
  assert.equal(bad.body.error, 'code_invalid');
  assert.equal(b.service.tokens().length, before, 'no key was made');
  const ok = await b.call(b.owner, 'POST', '/v2/tokens', { label: 'Claude 2', mcp: true, code: codeOf(secret, b.clock.t) });
  assert.equal(ok.status, 201);
  assert.equal(b.service.isMcpKey({ tokenId: ok.body.id as string, label: '', userId: b.owner.userId }), true);
});

test('A1: an admin making a pairing code for themself (v3) gives a fresh code first', async () => {
  const b = await boot();
  const secret = await ownerMfa(b);
  const cookie = await browser(b, b.owner.token, codeOf(secret, b.clock.t));
  b.clock.t += 30_000;
  const path = `/v3/users/${b.owner.userId}/pairing`;
  const ask = await viaCookie(b, cookie, 'POST', path);
  assert.equal(ask.status, 403);
  assert.equal(ask.body.error, 'code_required');
  const ok = await viaCookie(b, cookie, 'POST', path, { code: codeOf(secret, b.clock.t) });
  assert.equal(ok.status, 201);
});

test('A1: the reserve key still makes a pairing code without a code (it is the way back)', async () => {
  const b = await boot();
  await ownerMfa(b);
  const r = await b.service.createReserve();
  await b.service.confirmReserve(r.id);
  const reserve: Client = { token: r.token, device: 'c'.repeat(32), userId: b.owner.userId };
  const made = await b.call(reserve, 'POST', '/v2/pairings', {});
  assert.equal(made.status, 201);
});

// ---- A2 ----

test('A2: the device key of a Rechner-Agent opens neither a browser session nor the Claude sign-in', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'bsa-a2-'));
  const service = new Service({ dataDir });
  const first = await service.initialize('Test');
  assert.ok(first);
  const store = new OAuthStore();
  const srv = createHttpServer(service, mcpHandler(service), undefined, undefined, store);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const made = await service.addToken('Rechner PC', { userId: service.users.owner().id });
    await service.ext.agentGate.registerRechner(made.id, service.users.owner().id, Date.now());
    assert.equal(service.ext.agentGate.isRechner(made.id), true);

    const web = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: made.token }) });
    assert.equal(web.status, 403);
    assert.equal(((await web.json()) as { error: string }).error, 'agent_key');
    assert.equal(web.headers.get('set-cookie'), null);

    const challenge = createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url');
    const q = new URLSearchParams({ response_type: 'code', client_id: 'bsa-test', redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: challenge, code_challenge_method: 'S256', state: 'x' });
    const a = await fetch(`${base}/oauth/authorize?${q}`);
    const id = /name="req" value="([^"]+)"/.exec(await a.text())![1]!;
    const l = await fetch(`${base}/oauth/login`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ req: id, key: made.token }).toString(), redirect: 'manual' });
    assert.equal(l.status, 403);
    assert.equal(l.headers.get('set-cookie'), null);

    // The owner's normal key still signs in.
    const ok = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: first.token }) });
    assert.equal(ok.status, 200);

    // When the gate cannot say (extension host broken), a key request is refused instead of let through.
    Object.defineProperty(service, 'ext', { configurable: true, get: () => { throw new Error('broken'); } });
    const refused = await fetch(`${base}/v3/me`, { headers: { authorization: `Bearer ${first.token}`, 'x-device': 'a'.repeat(32) } });
    assert.equal(refused.status, 401);
    assert.equal(((await refused.json()) as { error: string }).error, 'agent_key_local_only');
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});

// ---- A3 ----

test('A3: the public cookie and key routes take only JSON and no request from a foreign page', async () => {
  const b = await boot();
  for (const path of ['/v2/session', '/v2/pair', '/v2/emergency', '/v2/setup']) {
    const plain = await fetch(b.base + path, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ token: b.owner.token, code: 'X' }) });
    assert.equal(plain.status, 415, `${path} text/plain`);
    const form = await fetch(b.base + path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=x' });
    assert.equal(form.status, 415, `${path} form`);
    const foreign = await fetch(b.base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ token: b.owner.token }) });
    assert.equal(foreign.status, 403, `${path} foreign origin`);
    assert.equal(((await foreign.json()) as { error: string }).error, 'cross_origin');
    const site = await fetch(b.base + path, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, body: JSON.stringify({ token: b.owner.token }) });
    assert.equal(site.status, 403, `${path} cross-site`);
  }
  // The own page (Origin = this server) and native clients without Origin (app, Rechner-Agent) still sign in.
  const own = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', origin: b.base, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ token: b.owner.token }) });
  assert.equal(own.status, 200);
  const native = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: b.owner.token }) });
  assert.equal(native.status, 200);
  const pairing = await b.service.pairings.create();
  const paired = await fetch(`${b.base}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pairing.code, label: 'Android-App' }) });
  assert.equal(paired.status, 201);
});

test('A3: the router protects every public route itself, also a new one without a check of its own', async () => {
  const router = new Router().add(
    { method: 'POST', path: '/v9/new', public: true, run: async ({ req, res }) => json(res, 200, { got: await readJson(req) }) },
    { method: 'POST', path: '/v9/raw', public: true, rawBody: true, run: ({ res }) => json(res, 200, { ok: true }) },
  );
  const srv = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    const m = router.match(req.method ?? 'GET', url.pathname);
    if (!m || m === 'method') return json(res, 404, { error: 'not_found' });
    router.run({} as Service, req, res, url, m.route, m.params).catch((e: unknown) => {
      if (e instanceof HttpError) json(res, e.status, { error: e.code });
      else json(res, 500, { error: 'internal' });
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const send = async (path: string, headers: Record<string, string>, body = '{"a":1}'): Promise<{ status: number; error?: string }> => {
      const r = await fetch(base + path, { method: 'POST', headers, body });
      return { status: r.status, ...((await r.json()) as { error?: string }) };
    };
    assert.deepEqual(await send('/v9/new', { 'content-type': 'text/plain' }), { status: 415, error: 'json_required' });
    assert.deepEqual(await send('/v9/new', { 'content-type': 'application/x-www-form-urlencoded' }, 'a=1'), { status: 415, error: 'json_required' });
    assert.deepEqual(await send('/v9/new', { 'content-type': 'application/json', origin: 'https://evil.example' }), { status: 403, error: 'cross_origin' });
    assert.deepEqual(await send('/v9/new', { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }), { status: 403, error: 'cross_origin' });
    // Native clients (no Origin, no Sec-Fetch-Site) and the server's own page get through.
    assert.equal((await send('/v9/new', { 'content-type': 'application/json' })).status, 200);
    assert.equal((await send('/v9/new', { 'content-type': 'application/json', origin: base, 'sec-fetch-site': 'same-origin' })).status, 200);
    // A route with another body (the backup upload) skips only the JSON rule, never the origin rule.
    assert.equal((await send('/v9/raw', { 'content-type': 'application/octet-stream' }, 'x')).status, 200);
    assert.deepEqual(await send('/v9/raw', { 'content-type': 'application/octet-stream', origin: 'https://evil.example' }, 'x'), { status: 403, error: 'cross_origin' });
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
  }
});

test('A3: the application routes and the backup upload refuse a foreign page as well', async () => {
  const b = await boot();
  for (const path of ['/v3/apply', '/v3/apply/status', '/v2/setup/restore']) {
    const foreign = await fetch(b.base + path, { method: 'POST', headers: { 'content-type': path === '/v2/setup/restore' ? 'application/octet-stream' : 'application/json', origin: 'https://evil.example' }, body: '{}' });
    assert.equal(foreign.status, 403, path);
    assert.equal(((await foreign.json()) as { error: string }).error, 'cross_origin', path);
  }
});

// ---- A4 ----

test('A4: the owner with a mandatory but missing second factor gets only the set-up in the browser', async () => {
  const b = await boot();
  await b.service.mfa.markRequired();
  const cookie = await browser(b, b.owner.token);
  const me = await viaCookie(b, cookie, 'GET', '/v3/me');
  assert.equal(me.status, 200);
  const status = await viaCookie(b, cookie, 'GET', '/v2/mfa');
  assert.equal(status.status, 200);
  assert.equal(status.body.required, true);
  for (const [method, path] of [['GET', '/v2/tokens'], ['GET', '/v2/notes'], ['POST', '/v2/pairings'], ['GET', '/v3/devices']] as const) {
    const r = await viaCookie(b, cookie, method, path, method === 'POST' ? {} : undefined);
    assert.equal(r.status, 403, `${method} ${path}`);
    assert.equal(r.body.error, 'mfa_setup_required');
  }
  // The set-up itself works and opens the rest.
  const begin = await viaCookie(b, cookie, 'POST', '/v2/mfa/begin');
  assert.equal(begin.status, 201);
  const act = await viaCookie(b, cookie, 'POST', '/v2/mfa/activate', { code: codeOf(unbase32(begin.body.secret as string), b.clock.t) });
  assert.equal(act.status, 200);
  assert.equal((await viaCookie(b, cookie, 'GET', '/v2/tokens')).status, 200);
});

// ---- A5 ----

test('A5: wrong pairing codes count per /64, and other networks keep their tries', async () => {
  const b = await boot();
  for (let i = 1; i <= 10; i++) assert.equal(await b.service.pair('AAAA-AAAA', 'x', `2001:db8:1:2::${i.toString(16)}`), null);
  // Another address of the same /64 is the same sender.
  assert.equal(await b.service.pair('AAAA-AAAA', 'x', '2001:db8:1:2:ffff:ffff:ffff:ffff'), 'rate-limited');
  // Another /64 is not.
  assert.equal(await b.service.pair('AAAA-AAAA', 'x', '2001:db8:1:3::1'), null);
  // Senders in many networks do not lock out everybody at 200 wrong codes a minute any more.
  for (let i = 0; i < 250; i++) await b.service.pair('AAAA-AAAA', 'x', `2001:db8:${(i + 16).toString(16)}::1`);
  const code = await b.service.pairings.create();
  const r = await b.service.pair(code.code, 'Handy', '198.51.100.7');
  assert.ok(r && typeof r === 'object' && typeof r.token === 'string');
});

test('A5: wrong emergency and setup codes count per /64 too', async () => {
  const b = await boot();
  for (let i = 1; i <= 10; i++) await b.service.redeemEmergency('falsch', `2001:db8:5:6::${i}`);
  const r = await b.service.redeemEmergency('falsch', '2001:db8:5:6::abcd');
  assert.equal(r.ok ? 'ok' : r.reason, 'rate-limited');
  const other = await b.service.redeemEmergency('falsch', '2001:db8:5:7::1');
  assert.notEqual(other.ok ? 'ok' : other.reason, 'rate-limited');
});

// ---- A6 ----

test('A6: the automatic backup status is for admins only', async () => {
  const b = await boot();
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(b.dir, 'backup-status.json'), JSON.stringify({ lastAuto: '2026-11-01T03:00:00.000Z', lastAutoError: 'ENOSPC' }));
  const admin = await b.call(b.owner, 'GET', '/v2/backup/status');
  assert.equal(admin.status, 200);
  assert.equal(admin.body.lastAuto, '2026-11-01T03:00:00.000Z');
  assert.equal(admin.body.lastAutoError, 'ENOSPC');
  const anna = await b.member('Anna');
  const member = await b.call(anna, 'GET', '/v2/backup/status');
  assert.equal(member.status, 200);
  assert.equal(member.body.lastAuto, null);
  assert.equal(member.body.lastAutoError, null);
});

// ---- A7 ----

test('A7: JSON answers and errors say nosniff', async () => {
  const b = await boot();
  const ok = await fetch(`${b.base}/v2/health`);
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  const err = await fetch(`${b.base}/v2/notes`);
  assert.equal(err.status, 401);
  assert.equal(err.headers.get('x-content-type-options'), 'nosniff');
});
