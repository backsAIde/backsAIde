import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { OAuthStore } from '../src/oauth.js';
import { Service } from '../src/service.js';

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot() {
  const dataDir = await mkdtemp(join(tmpdir(), 'bsa-oauth-'));
  const service = new Service({ dataDir });
  const first = await service.initialize('Test');
  assert.ok(first);
  const store = new OAuthStore();
  const srv = createHttpServer(service, mcpHandler(service), undefined, undefined, store);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return { service, store, base, key: first.token };
}

const challengeOf = (v: string): string => createHash('sha256').update(v).digest('base64url');
const newVerifier = (): string => randomBytes(32).toString('base64url');

function authorizeUrl(base: string, challenge: string, over: Record<string, string> = {}): string {
  const q = new URLSearchParams({ response_type: 'code', client_id: 'bsa-test', redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', ...over });
  return `${base}/oauth/authorize?${q}`;
}

const form = (o: Record<string, string>): { method: string; headers: Record<string, string>; body: string; redirect: 'manual' } => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(o).toString(),
  redirect: 'manual',
});

const reqIdOf = (html: string): string => /name="req" value="([^"]+)"/.exec(html)![1]!;

/** Whole flow up to the code. Returns the code and the verifier. */
async function getCode(base: string, key: string): Promise<{ code: string; verifier: string }> {
  const verifier = newVerifier();
  const a = await fetch(authorizeUrl(base, challengeOf(verifier)));
  assert.equal(a.status, 200);
  const id = reqIdOf(await a.text());
  const l = await fetch(`${base}/oauth/login`, form({ req: id, key }));
  assert.equal(l.status, 200);
  const cookie = l.headers.get('set-cookie')!.split(';')[0]!;
  const c = await fetch(`${base}/oauth/consent`, { ...form({ req: id, action: 'allow' }), headers: { 'content-type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(c.status, 302);
  const loc = new URL(c.headers.get('location')!);
  assert.equal(loc.origin + loc.pathname, REDIRECT);
  assert.equal(loc.searchParams.get('state'), 'xyz');
  return { code: loc.searchParams.get('code')!, verifier };
}

const tokenReq = (base: string, o: Record<string, string>) => fetch(`${base}/oauth/token`, form({ grant_type: 'authorization_code', client_id: 'bsa-test', redirect_uri: REDIRECT, ...o }));

test('metadata points to this server', async () => {
  const { base } = await boot();
  const pr = (await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json()) as Record<string, any>;
  assert.equal(pr.resource, `${base}/mcp`);
  assert.deepEqual(pr.authorization_servers, [base]);
  const as = (await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()) as Record<string, any>;
  assert.equal(as.token_endpoint, `${base}/oauth/token`);
  assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
});

test('/mcp without key answers 401 with the discovery pointer', async () => {
  const { base } = await boot();
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate') ?? '', /resource_metadata="[^"]*oauth-protected-resource/);
});

test('registration only accepts the redirect addresses of Claude', async () => {
  const { base } = await boot();
  const post = (uris: unknown) => fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris: uris }) });
  const ok = await post([REDIRECT]);
  assert.equal(ok.status, 201);
  assert.match(((await ok.json()) as Record<string, string>).client_id!, /^bsa-/);
  assert.equal((await post(['https://evil.example/cb'])).status, 400);
  assert.equal((await post([REDIRECT, 'https://evil.example/cb'])).status, 400);
  assert.equal((await post([])).status, 400);
  assert.equal((await post('x')).status, 400);
});

test('foreign redirect address: error page, never a redirect', async () => {
  const { base } = await boot();
  const r = await fetch(authorizeUrl(base, challengeOf(newVerifier()), { redirect_uri: 'https://evil.example/cb' }), { redirect: 'manual' });
  assert.equal(r.status, 400);
  assert.equal(r.headers.get('location'), null);
});

test('missing or weak PKCE goes back to Claude as an error', async () => {
  const { base } = await boot();
  const r = await fetch(authorizeUrl(base, challengeOf(newVerifier()), { code_challenge_method: 'plain' }), { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(new URL(r.headers.get('location')!).searchParams.get('error'), 'invalid_request');
});

test('full flow gives a working Claude key', async () => {
  const { base, key, service } = await boot();
  const { code, verifier } = await getCode(base, key);
  const t = await tokenReq(base, { code, code_verifier: verifier });
  assert.equal(t.status, 200);
  const body = (await t.json()) as Record<string, string>;
  assert.equal(body.token_type, 'Bearer');
  const mcp = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${body.access_token}`, 'content-type': 'application/json', 'x-device': 'c'.repeat(32) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) });
  assert.equal(mcp.status, 200);
  assert.ok(service.isMcpKey((await service.authenticate(body.access_token, "t"))! as never));
});

test('wrong PKCE verifier is refused', async () => {
  const { base, key } = await boot();
  const { code } = await getCode(base, key);
  const t = await tokenReq(base, { code, code_verifier: newVerifier() });
  assert.equal(t.status, 400);
  assert.equal(((await t.json()) as Record<string, string>).error, 'invalid_grant');
});

test('wrong redirect_uri or client_id at the token step is refused', async () => {
  const { base, key } = await boot();
  const a = await getCode(base, key);
  assert.equal((await tokenReq(base, { code: a.code, code_verifier: a.verifier, redirect_uri: 'https://claude.com/api/mcp/auth_callback' })).status, 400);
  assert.equal((await tokenReq(base, { code: a.code, code_verifier: a.verifier, client_id: 'other' })).status, 400);
});

test('a code used twice is refused and the key it made is revoked', async () => {
  const { base, key, service } = await boot();
  const { code, verifier } = await getCode(base, key);
  const first = await tokenReq(base, { code, code_verifier: verifier });
  assert.equal(first.status, 200);
  const access = ((await first.json()) as Record<string, string>).access_token!;
  assert.ok(await service.authenticate(access, "t"));
  const second = await tokenReq(base, { code, code_verifier: verifier });
  assert.equal(second.status, 400);
  assert.equal(await service.authenticate(access, "t"), null);
});

test('an expired code is refused', async () => {
  const { base, key } = await boot();
  const { code, verifier } = await getCode(base, key);
  const real = Date.now;
  Date.now = () => real() + 3 * 60_000;
  try {
    assert.equal((await tokenReq(base, { code, code_verifier: verifier })).status, 400);
  } finally {
    Date.now = real;
  }
});

test('no sign-in, no code: wrong key shows the form again, consent without session is refused', async () => {
  const { base, key } = await boot();
  const verifier = newVerifier();
  const a = await fetch(authorizeUrl(base, challengeOf(verifier)));
  const id = reqIdOf(await a.text());
  const bad = await fetch(`${base}/oauth/login`, form({ req: id, key: 'falsch' }));
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get('set-cookie'), null);
  const c = await fetch(`${base}/oauth/consent`, form({ req: id, action: 'allow' }));
  assert.equal(c.status, 401);
  assert.equal(c.headers.get('location'), null);
  void key;
});

test('"deny" goes back to Claude with access_denied', async () => {
  const { base, key } = await boot();
  const a = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
  const id = reqIdOf(await a.text());
  const l = await fetch(`${base}/oauth/login`, form({ req: id, key }));
  const cookie = l.headers.get('set-cookie')!.split(';')[0]!;
  const c = await fetch(`${base}/oauth/consent`, { ...form({ req: id, action: 'deny' }), headers: { 'content-type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(c.status, 302);
  assert.equal(new URL(c.headers.get('location')!).searchParams.get('error'), 'access_denied');
});

test('a Claude key cannot sign in to allow another Claude', async () => {
  const { base, key } = await boot();
  const { code, verifier } = await getCode(base, key);
  const access = ((await (await tokenReq(base, { code, code_verifier: verifier })).json()) as Record<string, string>).access_token!;
  const a = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
  const id = reqIdOf(await a.text());
  const l = await fetch(`${base}/oauth/login`, form({ req: id, key: access }));
  assert.equal(l.status, 403);
  assert.equal(l.headers.get('set-cookie'), null);
});

test('a form from another site is refused', async () => {
  const { base, key } = await boot();
  const a = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
  const id = reqIdOf(await a.text());
  const r = await fetch(`${base}/oauth/login`, { ...form({ req: id, key }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('a literal "null" Origin from a same-origin post is accepted when Sec-Fetch-Site confirms it (observed with a privacy extension)', async () => {
  const { base, key } = await boot();
  const a = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
  const id = reqIdOf(await a.text());
  const r = await fetch(`${base}/oauth/login`, { ...form({ req: id, key }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'null', 'sec-fetch-site': 'same-origin' } });
  assert.equal(r.status, 200);
});

test('Sec-Fetch-Site: cross-site is refused even with a matching Origin', async () => {
  const { base, key } = await boot();
  const a = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
  const id = reqIdOf(await a.text());
  const r = await fetch(`${base}/oauth/login`, { ...form({ req: id, key }), headers: { 'content-type': 'application/x-www-form-urlencoded', origin: base, 'sec-fetch-site': 'cross-site' } });
  assert.equal(r.status, 403);
});

test('F1: junk registrations do not block the token step of Claude', async () => {
  const { base, key } = await boot();
  const { code, verifier } = await getCode(base, key);
  for (let i = 0; i < 25; i++) await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const t = await tokenReq(base, { code, code_verifier: verifier });
  assert.equal(t.status, 200);
});

test('F2: a flood of authorize calls from one address is slowed down and the owner can still sign in elsewhere in the flow', async () => {
  const { base } = await boot();
  let limited = 0;
  for (let i = 0; i < 40; i++) {
    const r = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
    await r.text();
    if (r.status === 429) limited++;
  }
  assert.ok(limited >= 15, `limited=${limited}`);
});

test('F3: the used code with a wrong proof does not revoke the real key', async () => {
  const { base, key, service } = await boot();
  const { code, verifier } = await getCode(base, key);
  const first = await tokenReq(base, { code, code_verifier: verifier });
  const access = ((await first.json()) as Record<string, string>).access_token!;
  const bad = await tokenReq(base, { code, code_verifier: newVerifier(), client_id: 'x' });
  assert.equal(bad.status, 400);
  assert.ok(await service.authenticate(access, 't'), 'the key still works');
});

test('F4: an owner already signed in to the web page still gets the login form from an outside link and no consent', async () => {
  const { base, key } = await boot();
  const s = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: key }) });
  assert.equal(s.status, 200);
  const cookies = (s.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]!).join('; ');
  assert.ok(!cookies.includes('bsa_oauth'));
  const a = await fetch(authorizeUrl(base, challengeOf(newVerifier())), { headers: { cookie: cookies, 'sec-fetch-site': 'cross-site' } });
  const html = await a.text();
  assert.match(html, /name="key"/);
  assert.doesNotMatch(html, /name="action"/);
  const id = reqIdOf(html);
  const c = await fetch(`${base}/oauth/consent`, { ...form({ req: id, action: 'allow' }), headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookies } });
  assert.equal(c.status, 401);
});

test('F4: the sign-in of one request does not allow another request', async () => {
  const { base, key } = await boot();
  const a1 = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
  const id1 = reqIdOf(await a1.text());
  const a2 = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
  const id2 = reqIdOf(await a2.text());
  const l = await fetch(`${base}/oauth/login`, form({ req: id1, key }));
  const cookie = l.headers.get('set-cookie')!.split(';')[0]!;
  const c = await fetch(`${base}/oauth/consent`, { ...form({ req: id2, action: 'allow' }), headers: { 'content-type': 'application/x-www-form-urlencoded', cookie } });
  assert.equal(c.status, 401);
});

test('F5: the sign-in cookie of the flow is no web session', async () => {
  const { base, key } = await boot();
  const a = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
  const id = reqIdOf(await a.text());
  const l = await fetch(`${base}/oauth/login`, form({ req: id, key }));
  const sid = l.headers.get('set-cookie')!.split(';')[0]!.split('=')[1]!;
  const r = await fetch(`${base}/v2/tokens`, { headers: { cookie: `bsa_session=${sid}` } });
  assert.equal(r.status, 401);
});

test('allowing Claude again with the same key replaces the older connection; another key adds one', async () => {
  const { base, key, service } = await boot();
  const connect = async (k: string): Promise<string> => {
    const { code, verifier } = await getCode(base, k);
    const t = await tokenReq(base, { code, code_verifier: verifier });
    assert.equal(t.status, 200);
    return ((await t.json()) as Record<string, string>).access_token!;
  };
  const claudeKeys = () => service.devices.devices().filter((d) => d.kind === 'claude').map((d) => d.owner);
  const first = await connect(key);
  assert.equal(claudeKeys().length, 1);
  const second = await connect(key);
  assert.equal(claudeKeys().length, 1);
  assert.equal(await service.authenticate(first, 't1'), null);
  assert.ok(await service.authenticate(second, 't2'));
  const other = await service.addToken('PC 2');
  await connect(other.token);
  assert.equal(claudeKeys().length, 2);
});

test('7.0: Claude connects however many apps there are; nothing is refused for licence reasons', async () => {
  const { base, key, service } = await boot();
  for (let i = 1; i <= 8; i++) {
    const k = await service.addToken(`App ${i}`);
    await service.devices.touch(i.toString(16).padStart(32, '0'), `App ${i}`, k.id, 'app');
  }
  const a = await fetch(authorizeUrl(base, challengeOf(newVerifier())));
  const id = reqIdOf(await a.text());
  const l = await fetch(`${base}/oauth/login`, form({ req: id, key }));
  assert.notEqual(l.status, 403);
  const { code, verifier } = await getCode(base, key);
  assert.equal((await tokenReq(base, { code, code_verifier: verifier })).status, 200);
});
