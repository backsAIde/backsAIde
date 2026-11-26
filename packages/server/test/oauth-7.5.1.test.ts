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


/**
 * 7.5.1: a reconnected Claude keeps the rights the person gave the connection it replaces (before, every /mcp sign-in
 * fell back to "append"), and connections get names that tell them apart.
 */
test('a reconnected Claude takes over the rules of the replaced connection', async () => {
  const { base, key, service } = await boot();
  const connect = async (k: string): Promise<string> => {
    const { code, verifier } = await getCode(base, k);
    const t = await tokenReq(base, { code, code_verifier: verifier });
    assert.equal(t.status, 200);
    return ((await t.json()) as Record<string, string>).access_token!;
  };
  const claudeKey = (): string => service.devices.devices().filter((d) => d.kind === 'claude').map((d) => d.owner!)[0]!;
  await connect(key);
  const firstId = claudeKey();
  const owner = service.users.owner().id;
  const vault = service.vaults.personalOf(owner)!.id;
  await service.vaults.setClaudeRule(firstId, vault, '', 'write');
  await service.vaults.setClaudeRule(firstId, vault, 'Privat', 'none');
  await connect(key);
  const secondId = claudeKey();
  assert.notEqual(secondId, firstId);
  // Limiting rules apply at once; "write" (more than the default) only waits as an offer (security review 7.5.1).
  const show = (l: { folder: string; access: string }[]): string[] => l.map((r) => `${r.folder}=${r.access}`).sort();
  assert.deepEqual(show(service.vaults.claudeRules(secondId)), ['Privat=none']);
  assert.deepEqual(show(service.vaults.claudeOffers(secondId)), ['=write']);
  assert.deepEqual(service.vaults.claudeRules(firstId), [], 'the replaced key keeps no rules');
  // The person takes the offer over with one click; then it is a rule and the offer is gone.
  await service.vaults.answerClaudeOffers(secondId, true);
  assert.deepEqual(show(service.vaults.claudeRules(secondId)), ['=write', 'Privat=none']);
  assert.deepEqual(service.vaults.claudeOffers(secondId), []);
});

test('a dropped offer leaves the default; a third reconnect does not carry old offers along', async () => {
  const { base, key, service } = await boot();
  const connect = async (): Promise<void> => {
    const { code, verifier } = await getCode(base, key);
    assert.equal((await tokenReq(base, { code, code_verifier: verifier })).status, 200);
  };
  const claudeKey = (): string => service.devices.devices().filter((d) => d.kind === 'claude').map((d) => d.owner!)[0]!;
  const vault = service.vaults.personalOf(service.users.owner().id)!.id;
  await connect();
  await service.vaults.setClaudeRule(claudeKey(), vault, '', 'write');
  await connect();
  const second = claudeKey();
  assert.equal(service.vaults.claudeOffers(second).length, 1);
  await service.vaults.answerClaudeOffers(second, false);
  assert.deepEqual(service.vaults.claudeRules(second), []);
  assert.deepEqual(service.vaults.claudeOffers(second), []);
  await connect();
  assert.deepEqual(service.vaults.claudeOffers(claudeKey()), []);
  assert.deepEqual((service.vaults.dir.claudeOffers ?? []).length, 0, 'no offers of revoked keys stay behind');
});

test('a connection allowed with another key starts with the defaults (nothing is copied across keys)', async () => {
  const { base, key, service } = await boot();
  const { code, verifier } = await getCode(base, key);
  assert.equal((await tokenReq(base, { code, code_verifier: verifier })).status, 200);
  const firstId = service.devices.devices().find((d) => d.kind === 'claude')!.owner!;
  const vault = service.vaults.personalOf(service.users.owner().id)!.id;
  await service.vaults.setClaudeRule(firstId, vault, '', 'write');
  const other = await service.addToken('PC 2');
  const g = await getCode(base, other.token);
  assert.equal((await tokenReq(base, { code: g.code, code_verifier: g.verifier })).status, 200);
  const secondId = service.devices.devices().filter((d) => d.kind === 'claude').map((d) => d.owner!).find((id) => id !== firstId)!;
  assert.deepEqual(service.vaults.claudeRules(secondId), []);
});

test('claudeKeyName: client, local time and the approving device, at most 60 characters', async () => {
  const { claudeKeyName } = await import('../src/oauth.js');
  const at = new Date(2026, 10, 24, 17, 5);
  assert.equal(claudeKeyName('Claude', 'Browser', at), 'Claude · 24.11.2026 17:05 · über Browser');
  assert.equal(claudeKeyName(undefined, undefined, at), 'Claude · 24.11.2026 17:05');
  assert.equal(claudeKeyName('<script>x', '', at), 'scriptx · 24.11.2026 17:05');
  assert.ok(claudeKeyName('C'.repeat(80), 'D'.repeat(80), at).length <= 60);
});
