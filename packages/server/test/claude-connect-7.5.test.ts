import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { mcpHandler } from '../src/mcp.js';
import { OAuthStore, browserName, normalizeLinkCode } from '../src/oauth.js';
import { Service } from '../src/service.js';

/**
 * 7.5: connecting Claude without the long access key. The sign-in page shows a short code; a device where the person is
 * already signed in (app or browser) types it, sees where the page was opened, and allows or refuses. Only the browser
 * that started gets on, only for its own OAuth request (and so its PKCE challenge), once, for 5 minutes.
 */

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

interface Client {
  token: string;
  device: string;
  userId: string;
  /** The authenticator secret (members with the second factor). */
  secret?: string;
}

type Body = Record<string, unknown>;

async function boot() {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-cc-'));
  const clock = { t: 1_800_000_000_000 };
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const store = new OAuthStore();
  const srv = createHttpServer(service, mcpHandler(service), undefined, undefined, store);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const secrets = new Map<string, string>();
  const call = async (c: Client, method: string, path: string, body?: unknown): Promise<{ status: number; body: Body }> => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${c.token}`,
        'x-device': c.device,
        ...(secrets.has(c.device) ? { 'x-device-secret': secrets.get(c.device) as string } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const issued = res.headers.get('x-device-secret');
    if (issued) secrets.set(c.device, issued);
    const text = await res.text();
    let parsed: Body = {};
    try {
      parsed = JSON.parse(text) as Body;
    } catch {
      /* empty */
    }
    return { status: res.status, body: parsed };
  };
  const owner: Client = { token: first.token, device: 'a'.repeat(32), userId: service.users.owner().id };
  let n = 0;
  /** A member who joined by pairing code (never saw a key) and set up the second factor, as required. */
  const member = async (name: string, withMfa = true): Promise<Client> => {
    const made = await service.createUser(name, 'member');
    const device = (++n).toString(16).padStart(32, '1');
    const pr = await fetch(`${base}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: made.pairing.code, label: `Handy ${name}` }) });
    assert.equal(pr.status, 201);
    const c: Client = { token: ((await pr.json()) as Body).token as string, device, userId: made.id };
    if (!withMfa) return c;
    const begin = await call(c, 'POST', '/v2/mfa/begin');
    const act = await call(c, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(clock.t / 30000)) });
    assert.equal(act.status, 200);
    clock.t += 30_000;
    return { ...c, secret: begin.body.secret as string };
  };
  /** A fresh code of the person's authenticator app (the next time step, so it was never used). */
  const totp = (c: Client): string => {
    clock.t += 30_000;
    return hotp(unbase32(c.secret as string), Math.floor(clock.t / 30000));
  };
  /** Confirms a code with a fresh authenticator code. */
  const allow = (c: Client, code: string) => call(c, 'POST', '/v3/claude-connect/confirm', { code, allow: true, totp: totp(c) });
  return { service, store, base, call, owner, member, totp, allow, clock };
}

const challengeOf = (v: string): string => createHash('sha256').update(v).digest('base64url');
const newVerifier = (): string => randomBytes(32).toString('base64url');
const reqIdOf = (html: string): string => /name="req" value="([^"]+)"/.exec(html)![1]!;
const codeOf = (html: string): string => /class="code"[^>]*>([A-Z0-9]{4})-([A-Z0-9]{4})</.exec(html)!.slice(1, 3).join('');
const cookieOf = (r: Response, name: string): string | undefined => (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]!).find((c) => c.startsWith(`${name}=`) && c.length > name.length + 1);

const form = (o: Record<string, string>, cookie?: string): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(o).toString(),
  redirect: 'manual',
});

/** Claude sends the browser to the sign-in page; the person picks "confirm on a device". */
async function start(base: string, verifier = newVerifier()): Promise<{ id: string; code: string; dev: string; verifier: string; html: string }> {
  const q = new URLSearchParams({ response_type: 'code', client_id: 'bsa-test', redirect_uri: REDIRECT, code_challenge: challengeOf(verifier), code_challenge_method: 'S256', state: 'xyz' });
  const a = await fetch(`${base}/oauth/authorize?${q}`);
  assert.equal(a.status, 200);
  const page = await a.text();
  assert.match(page, /action="\/oauth\/device"/, 'the sign-in page offers the device way');
  assert.match(page, /name="key"/, 'and still the key way');
  const id = reqIdOf(page);
  const d = await fetch(`${base}/oauth/device`, { ...form({ req: id }), headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' } });
  assert.equal(d.status, 200);
  const html = await d.text();
  assert.match(html, /http-equiv="refresh"/);
  const dev = cookieOf(d, 'bsa_oauth_dev');
  assert.ok(dev, 'the browser gets its own cookie');
  assert.match(d.headers.get('set-cookie') ?? '', /HttpOnly/);
  return { id, code: codeOf(html), dev, verifier, html };
}

const poll = (base: string, id: string, cookie?: string): Promise<Response> => fetch(`${base}/oauth/device?req=${encodeURIComponent(id)}`, { redirect: 'manual', ...(cookie ? { headers: { cookie } } : {}) });

async function consentAndToken(base: string, id: string, pollRes: Response, verifier: string): Promise<{ status: number; body: Body }> {
  const flow = cookieOf(pollRes, 'bsa_oauth');
  assert.ok(flow, 'the consent step gets its flow cookie');
  const c = await fetch(`${base}/oauth/consent`, form({ req: id, action: 'allow' }, flow));
  assert.equal(c.status, 302);
  const loc = new URL(c.headers.get('location')!);
  const code = loc.searchParams.get('code')!;
  const t = await fetch(`${base}/oauth/token`, form({ grant_type: 'authorization_code', client_id: 'bsa-test', redirect_uri: REDIRECT, code, code_verifier: verifier }));
  return { status: t.status, body: (await t.json()) as Body };
}

test('helpers: code form and browser name', () => {
  assert.equal(normalizeLinkCode(' abcd-efgh '), 'ABCDEFGH');
  assert.equal(browserName('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36'), 'Chrome · Android');
  assert.equal(browserName('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Gecko/20100101 Firefox/130.0'), 'Firefox · macOS');
});

test('happy path: a member paired by QR code connects Claude from the phone app, no key typed; the Claude key is theirs', async () => {
  const { base, call, member, service, allow } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  assert.match(s.code, /^[A-HJ-NP-Z2-9]{8}$/, 'unambiguous alphabet');
  // Still waiting: the same page with the same code.
  const w = await poll(base, s.id, s.dev);
  assert.equal(w.status, 200);
  assert.equal(codeOf(await w.text()), s.code);
  // The phone sees where the page was opened, typed with a dash and in lower case.
  const typed = `${s.code.slice(0, 4).toLowerCase()}-${s.code.slice(4)}`;
  const chk = await call(m, 'POST', '/v3/claude-connect/check', { code: typed });
  assert.equal(chk.status, 200);
  assert.equal(chk.body.browser, 'Chrome · Windows');
  assert.equal(chk.body.address, '127.0.0.1');
  assert.equal(chk.body.sameNetwork, true);
  assert.equal((await allow(m, typed)).status, 200);
  const p = await poll(base, s.id, s.dev);
  assert.equal(p.status, 200);
  assert.match(await p.text(), /name="action" value="allow"/, 'the consent page follows');
  const tok = await consentAndToken(base, s.id, p, s.verifier);
  assert.equal(tok.status, 200);
  const access = tok.body.access_token as string;
  const session = await service.authenticate(access, 't');
  assert.ok(session && session !== 'rate-limited' && session !== 'busy' && session !== 'admin_only');
  assert.ok(service.isMcpKey(session), 'a normal Claude key');
  assert.equal(session.userId, m.userId, 'it belongs to the member who confirmed');
  const dev = service.devices.devices().find((d) => d.kind === 'claude');
  assert.equal(dev?.owner, session.tokenId);
  // Still revocable like any Claude key.
  await service.revokeToken(session.tokenId);
  assert.equal(await service.authenticate(access, 't'), null);
});

test('the signed-in browser can confirm too', async () => {
  const { base, member, totp } = await boot();
  const m = await member('Mia');
  const sess = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: m.token, code: totp(m) }) });
  assert.equal(sess.status, 200);
  const cookie = (sess.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]!).join('; ');
  const s = await start(base);
  const r = await fetch(`${base}/v3/claude-connect/confirm`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: base }, body: JSON.stringify({ code: s.code, allow: true, totp: totp(m) }) });
  assert.equal(r.status, 200);
  const p = await poll(base, s.id, s.dev);
  assert.equal((await consentAndToken(base, s.id, p, s.verifier)).status, 200);
});

test('a wrong code is refused and the page keeps waiting', async () => {
  const { base, call, member } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  const wrong = s.code[0] === 'A' ? `B${s.code.slice(1)}` : `A${s.code.slice(1)}`;
  assert.equal((await call(m, 'POST', '/v3/claude-connect/check', { code: wrong })).body.error, 'unknown_code');
  assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: wrong, allow: true })).status, 404);
  assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: 'kurz', allow: true })).status, 404);
  const p = await poll(base, s.id, s.dev);
  assert.equal(p.status, 200);
  assert.doesNotMatch(await p.text(), /name="action"/);
});

test('a code expires after 5 minutes', async () => {
  const { base, call, member } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  const real = Date.now;
  Date.now = () => real() + 5 * 60_000 + 1000;
  try {
    assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true })).status, 404);
    const p = await poll(base, s.id, s.dev);
    assert.equal(p.status, 401);
    assert.doesNotMatch(await p.text(), /name="action"/);
  } finally {
    Date.now = real;
  }
});

test('single use: a confirmed code cannot be confirmed again, by nobody, and the page gets on only once', async () => {
  const { base, call, member, allow } = await boot();
  const a = await member('Anna');
  const b = await member('Ben');
  const s = await start(base);
  assert.equal((await allow(a, s.code)).status, 200);
  // Another person's device can neither take it over nor see it any more.
  assert.equal((await call(b, 'POST', '/v3/claude-connect/check', { code: s.code })).status, 404);
  assert.equal((await call(b, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true })).status, 404);
  assert.equal((await call(a, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true })).status, 404);
  const p1 = await poll(base, s.id, s.dev);
  assert.ok(cookieOf(p1, 'bsa_oauth'));
  const p2 = await poll(base, s.id, s.dev);
  assert.equal(p2.status, 401, 'the second pick-up finds nothing');
  assert.equal(cookieOf(p2, 'bsa_oauth'), undefined);
});

test('only the browser that started can go on: the code and request id alone are not enough', async () => {
  const { base, member, allow } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  assert.equal((await allow(m, s.code)).status, 200);
  const other = await poll(base, s.id);
  assert.equal(other.status, 401);
  assert.equal(cookieOf(other, 'bsa_oauth'), undefined);
  const forged = await poll(base, s.id, `bsa_oauth_dev=${randomBytes(32).toString('base64url')}`);
  assert.equal(cookieOf(forged, 'bsa_oauth'), undefined);
  // The real browser still can.
  assert.ok(cookieOf(await poll(base, s.id, s.dev), 'bsa_oauth'));
});

test('refused on the device: Claude gets access_denied', async () => {
  const { base, call, member } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: false })).status, 200);
  const p = await poll(base, s.id, s.dev);
  assert.equal(p.status, 302);
  assert.equal(new URL(p.headers.get('location')!).searchParams.get('error'), 'access_denied');
});

test('reserve keys and Claude keys can never confirm', async () => {
  const { base, call, owner, member, service, allow } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  const reserve = (await call(owner, 'POST', '/v2/reserve')).body.token as string;
  const r = await call({ token: reserve, device: 'e'.repeat(32), userId: owner.userId }, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'reserve_key');
  // A Claude key made by this very flow.
  assert.equal((await allow(m, s.code)).status, 200);
  const access = (await consentAndToken(base, s.id, await poll(base, s.id, s.dev), s.verifier)).body.access_token as string;
  const s2 = await start(base);
  // With the member's second factor on, a Claude key does not even get past the sign-in outside /mcp (401).
  const viaClaude = await call({ token: access, device: 'c'.repeat(32), userId: m.userId }, 'POST', '/v3/claude-connect/confirm', { code: s2.code, allow: true });
  assert.ok(viaClaude.status === 401 || viaClaude.status === 403, `status ${viaClaude.status}`);
  // Without a second factor (the owner here) it gets past the sign-in and the route refuses it.
  const ownerClaude = await service.addToken('Claude Test', { mcp: true, userId: owner.userId });
  const viaOwnerClaude = await call({ token: ownerClaude.token, device: 'd'.repeat(32), userId: owner.userId }, 'POST', '/v3/claude-connect/confirm', { code: s2.code, allow: true });
  assert.equal(viaOwnerClaude.status, 403);
  assert.equal(viaOwnerClaude.body.error, 'mcp_key');
  // Nothing happened to the second request.
  const p = await poll(base, s2.id, s2.dev);
  assert.doesNotMatch(await p.text(), /name="action"/);
});

test('a member who has not set up the second factor yet cannot confirm', async () => {
  const { base, call, member } = await boot();
  const m = await member('Neu', false);
  const s = await start(base);
  const r = await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'mfa_setup_required');
});

test('rate limits: guessing codes is stopped per person, starting codes per address', async () => {
  const { base, call, member } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  let limited = 0;
  for (let i = 0; i < 15; i++) {
    const r = await call(m, 'POST', '/v3/claude-connect/check', { code: 'ZZZZZZZZ' });
    if (r.status === 429) limited++;
  }
  assert.ok(limited >= 5, `limited=${limited}`);
  // Even the right code waits now.
  assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true })).status, 429);
  let started = 0;
  for (let i = 0; i < 12; i++) {
    const r = await fetch(`${base}/oauth/device`, form({ req: s.id }));
    await r.text();
    if (r.status === 429) started++;
  }
  assert.ok(started >= 2, `started=${started}`);
});

test('PKCE binding: the confirmed sign-in works only for its own request and only with its verifier', async () => {
  const { base, member, allow } = await boot();
  const m = await member('Mia');
  const s1 = await start(base);
  const s2 = await start(base);
  assert.notEqual(s1.code, s2.code);
  assert.equal((await allow(m, s1.code)).status, 200);
  // The browser of request 1 polls with request 2's id: nothing.
  const cross = await poll(base, s2.id, s1.dev);
  assert.equal(cookieOf(cross, 'bsa_oauth'), undefined);
  const p = await poll(base, s1.id, s1.dev);
  const flow = cookieOf(p, 'bsa_oauth')!;
  // The flow cookie of request 1 does not allow request 2.
  assert.equal((await fetch(`${base}/oauth/consent`, form({ req: s2.id, action: 'allow' }, flow))).status, 401);
  // Request 1 with a foreign verifier: refused; with its own: a key.
  const c = await fetch(`${base}/oauth/consent`, form({ req: s1.id, action: 'allow' }, flow));
  const code = new URL(c.headers.get('location')!).searchParams.get('code')!;
  const tok = (v: string) => fetch(`${base}/oauth/token`, form({ grant_type: 'authorization_code', client_id: 'bsa-test', redirect_uri: REDIRECT, code, code_verifier: v }));
  assert.equal((await tok(s2.verifier)).status, 400);
  assert.equal((await tok(s1.verifier)).status, 200);
});

test('switching back to the key way ends the code', async () => {
  const { base, call, member } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  const k = await fetch(`${base}/oauth/device`, form({ req: s.id, mode: 'key' }, s.dev));
  assert.equal(k.status, 200);
  assert.match(await k.text(), /name="key"/);
  assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true })).status, 404);
});

test('a revoked confirming device does not get the request through', async () => {
  const { base, member, service, allow } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  assert.equal((await allow(m, s.code)).status, 200);
  const keyId = service.users.devicesOf(m.userId).find((d) => d.kind !== 'reserve')!.keyId;
  await service.revokeToken(keyId);
  const p = await poll(base, s.id, s.dev);
  assert.equal(p.status, 401);
  assert.equal(cookieOf(p, 'bsa_oauth'), undefined);
});

// ---- 7.5.1 (security review): allowing needs a fresh authenticator code; the confirming device sees the client ----

test('allowing needs a fresh authenticator code: without, malformed or wrong it is refused and the code keeps waiting', async () => {
  const { base, call, member, totp } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  const without = await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true });
  assert.equal(without.status, 400);
  assert.equal(without.body.error, 'totp_required');
  // A backup code is not taken here either (only the app's time based code).
  assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true, totp: 'ABC123-DEF456' })).body.error, 'totp_required');
  const right = totp(m);
  const wrong = right === '000000' ? '111111' : '000000';
  const bad = await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true, totp: wrong });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error, 'totp_invalid');
  // Nothing happened: the sign-in page still waits, and the right code still works.
  const p = await poll(base, s.id, s.dev);
  assert.doesNotMatch(await p.text(), /name="action"/);
  assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true, totp: right })).status, 200);
  assert.match(await (await poll(base, s.id, s.dev)).text(), /name="action" value="allow"/);
});

test('a used authenticator code (same time step) is refused a second time', async () => {
  const { base, call, member, totp } = await boot();
  const m = await member('Mia');
  const s1 = await start(base);
  const s2 = await start(base);
  const code = totp(m);
  assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: s1.code, allow: true, totp: code })).status, 200);
  const again = await call(m, 'POST', '/v3/claude-connect/confirm', { code: s2.code, allow: true, totp: code });
  assert.equal(again.status, 401);
  assert.equal(again.body.error, 'totp_invalid');
  assert.doesNotMatch(await (await poll(base, s2.id, s2.dev)).text(), /name="action"/);
});

test('refusing needs no authenticator code', async () => {
  const { base, call, member } = await boot();
  const m = await member('Mia');
  const s = await start(base);
  assert.equal((await call(m, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: false })).status, 200);
  assert.equal((await poll(base, s.id, s.dev)).status, 302);
});

test('a person without the second factor (server that does not require it) cannot allow', async () => {
  const { base, call, owner } = await boot();
  const s = await start(base);
  const r = await call(owner, 'POST', '/v3/claude-connect/confirm', { code: s.code, allow: true, totp: '123456' });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, 'mfa_required');
  assert.doesNotMatch(await (await poll(base, s.id, s.dev)).text(), /name="action"/);
});

test('the check shows the client as it registered here (name, time) and the age of the request', async () => {
  const { base, call, member } = await boot();
  const m = await member('Mia');
  const reg = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude <b>x</b>', redirect_uris: [REDIRECT] }) });
  assert.equal(reg.status, 201);
  const client = (await reg.json()) as { client_id: string; client_name: string };
  assert.equal(client.client_name, 'Claude bxb', 'only plain characters are kept');
  const verifier = newVerifier();
  const q = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: challengeOf(verifier), code_challenge_method: 'S256' });
  const page = await (await fetch(`${base}/oauth/authorize?${q}`)).text();
  const d = await fetch(`${base}/oauth/device`, form({ req: reqIdOf(page) }));
  const code = codeOf(await d.text());
  const chk = await call(m, 'POST', '/v3/claude-connect/check', { code });
  assert.equal(chk.status, 200);
  const c = chk.body.client as { name: string; registeredAt: number };
  assert.equal(c.name, 'Claude bxb');
  assert.ok(Math.abs(c.registeredAt - Date.now()) < 60_000);
  assert.equal(typeof chk.body.ageSeconds, 'number');
  assert.equal(chk.body.totpRequired, true);
  // A client id never registered here (or before a restart): shown as unknown.
  const s = await start(base);
  assert.equal((await call(m, 'POST', '/v3/claude-connect/check', { code: s.code })).body.client, null);
});

test('rate limit buckets: full of active senders, a new one waits; expired ones make room; an active limit is never reset', async () => {
  const { MAX_BUCKETS } = await import('../src/oauth.js');
  const store = new OAuthStore();
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  try {
    for (let i = 0; i < 3; i++) assert.equal(store.allow('victim', 3), true);
    assert.equal(store.allow('victim', 3), false);
    for (let i = 0; i < MAX_BUCKETS - 1; i++) assert.equal(store.allow(`x${i}`, 3), true);
    // Full of active buckets: a new sender waits, the victim's limit is still counted (not reset by eviction).
    assert.equal(store.allow('newcomer', 3), false);
    assert.equal(store.allow('victim', 3), false);
    // A minute later all have expired: room again.
    now += 61_000;
    assert.equal(store.allow('newcomer', 3), true);
    assert.equal(store.allow('victim', 3), true);
  } finally {
    Date.now = real;
  }
});
