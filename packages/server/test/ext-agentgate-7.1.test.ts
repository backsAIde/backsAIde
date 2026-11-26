import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { AGENT_KEY_LABEL, startAgentListener } from '../src/ext/agentgate.js';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 7.1 (Agenten-Cockpit): Claude Code in a person's terminal reaches that person's notes through the loopback agent
 * gateway. Claude gets only a gate secret (not a key of the key store); the gateway swaps it for the person's agent key,
 * which never leaves the server. Review 7.1: the gate secret opens nothing anywhere else and nothing on a locked server,
 * the agent key is refused outside the gateway, two starts at once make one key, scheduled runs get read-only tools.
 */

const COCKPIT: TestExtension = {
  manifest: {
    id: 'cockpit-test',
    name: 'Cockpit-Test',
    version: '1.0.0',
    author: 'Test',
    minAppVersion: '6.0.0',
    entries: { ui: 'ui.js' },
    permissions: ['process:terminal', 'process:run:claude', 'agent:config', 'ui:view'],
    contributes: { views: [{ id: 'cockpit', title: 'Cockpit' }] },
  },
};

let b: ExtBooted;
let web: Who;
let vault: string;
let gateSrv: Server;

const rpc = (method: string, params: unknown = {}) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });

async function mcp(url: string, token: string, body: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body });
  const text = await r.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: r.status, json };
}

/** The MCP configuration the server wrote for the person, read from the path in Claude's arguments. */
async function configOf(args: string[]): Promise<{ url: string; gate: string }> {
  const i = args.indexOf('--mcp-config');
  assert.ok(i >= 0, `no --mcp-config in ${args.join(' ')}`);
  const c = JSON.parse(await readFile(args[i + 1] as string, 'utf8')) as { mcpServers: { backsaide: { type: string; url: string; headers: { Authorization: string } } } };
  assert.equal(c.mcpServers.backsaide.type, 'http');
  return { url: c.mcpServers.backsaide.url, gate: c.mcpServers.backsaide.headers.Authorization.replace(/^Bearer /, '') };
}

const agentRecord = (userId: string) => b.service.ext.store.state.agentKeys[userId] as { keyId: string; token: string; gate: string };

before(async () => {
  b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100 } });
  gateSrv = await startAgentListener(b.service, 0, (req, res) => b.srv.emit('request', req, res));
  vault = b.vaultOf(b.owner.userId);
  assert.equal((await b.call(b.owner, 'GET', '/v3/me')).status, 200);
  web = await b.browser(b.owner);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } })).status, 200);
  assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
});

after(async () => {
  await new Promise<void>((r) => gateSrv.close(() => r()));
  await b.close();
});

test('Claude gets a gate secret, not a key; through the gateway it reads and writes the notes', async () => {
  const { url, gate } = await configOf(await b.service.ext.terminal.claudeArgs(b.owner.userId));
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  assert.match(gate, /^bsa-agent-[A-Za-z0-9_-]{40,}$/, 'a gate secret, no key of the key store');
  assert.ok(!gate.includes(agentRecord(b.owner.userId).token), 'the agent key is not in the file');
  const list = await mcp(url, gate, rpc('tools/list'));
  assert.equal(list.status, 200, JSON.stringify(list.json));
  const names = ((list.json.result as { tools: { name: string }[] }).tools).map((t) => t.name);
  assert.ok(names.includes('write_note') && names.includes('read_note'), names.join(','));
  const write = await mcp(url, gate, rpc('tools/call', { name: 'write_note', arguments: { path: 'Agenten/Gruss.md', content: 'Hallo vom Agenten' } }));
  assert.equal(write.status, 200);
  assert.ok(!(write.json.result as { isError?: boolean }).isError, JSON.stringify(write.json));
  const note = await b.call(b.owner, 'GET', `/v3/vaults/${vault}/note?path=${encodeURIComponent('Agenten/Gruss.md')}`);
  assert.equal(note.status, 200);
  assert.match(note.body.content as string, /Hallo vom Agenten/);
  const devices = (await b.call(web, 'GET', '/v3/devices')).body;
  assert.ok(JSON.stringify(devices).includes(AGENT_KEY_LABEL), 'the agent key is a device of the person');
});

test('gate secret and agent key work only through the gateway; the gateway serves only /mcp and only gate secrets', async () => {
  const { url, gate } = await configOf(await b.service.ext.terminal.claudeArgs(b.owner.userId));
  const key = agentRecord(b.owner.userId).token;
  // The gate secret is no key: refused on the main listener.
  assert.equal((await mcp(`${b.base}/mcp`, gate, rpc('tools/list'))).status, 401);
  assert.equal((await fetch(`${b.base}/v3/me`, { headers: { authorization: `Bearer ${gate}` } })).status, 401);
  // The agent key itself (never handed out) is refused outside the gateway too.
  const main = await mcp(`${b.base}/mcp`, key, rpc('tools/list'));
  assert.equal(main.status, 401);
  assert.equal(main.json.error, 'agent_key_local_only');
  // On the gateway: neither a normal key nor the agent key itself, only the gate secret.
  for (const t of [b.owner.token, key]) {
    const r = await mcp(url, t, rpc('tools/list'));
    assert.equal(r.status, 401);
    assert.equal(r.json.error, 'agent_key_required');
  }
  assert.equal((await fetch(url.replace(/\/mcp$/, '/v3/me'), { headers: { authorization: `Bearer ${gate}` } })).status, 404);
  const fwd = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${gate}`, 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: rpc('ping') });
  assert.equal(fwd.status, 200);
});

test('a revoked agent key is replaced at the next start; the old gate secret stops working', async () => {
  const first = await configOf(await b.service.ext.terminal.claudeArgs(b.owner.userId));
  await b.service.revokeToken(agentRecord(b.owner.userId).keyId);
  assert.notEqual((await mcp(first.url, first.gate, rpc('tools/list'))).status, 200);
  const second = await configOf(await b.service.ext.terminal.claudeArgs(b.owner.userId));
  assert.notEqual(second.gate, first.gate);
  assert.equal((await mcp(second.url, second.gate, rpc('tools/list'))).status, 200);
  assert.equal((await mcp(first.url, first.gate, rpc('tools/list'))).status, 401);
  const audit = (await b.call(web, 'GET', '/v3/admin/extensions/audit')).body.entries as { what: string; detail: string }[];
  assert.ok(audit.some((e) => e.what === 'agent.key' && /renewed/.test(e.detail)));
});

test('two starts at once make one key (review 7.1, finding 3)', async () => {
  await b.service.revokeToken(agentRecord(b.owner.userId).keyId);
  const all = await Promise.all([1, 2, 3].map(() => b.service.ext.terminal.claudeArgs(b.owner.userId).then(configOf)));
  assert.equal(new Set(all.map((c) => c.gate)).size, 1);
  const labels = (b.service.tokens() as { label: string }[]).filter((t) => t.label === AGENT_KEY_LABEL);
  assert.equal(labels.length, 1, 'exactly one valid agent key');
});

test('scheduled runs may use only the read-only notes tools without asking; agents must exist', async () => {
  const sched = await b.service.ext.terminal.claudeArgs(b.owner.userId, { scheduled: true });
  const at = sched.indexOf('--allowedTools');
  assert.ok(at >= 0);
  const allowed = sched.slice(at + 1).filter((a) => a.startsWith('mcp__'));
  assert.ok(allowed.includes('mcp__backsaide__read_note') && allowed.includes('mcp__backsaide__search_notes'));
  assert.ok(!allowed.some((a) => /write_note|append_note/.test(a)), 'no writing without someone watching');
  assert.ok(!(await b.service.ext.terminal.claudeArgs(b.owner.userId)).includes('--allowedTools'), 'interactive: Claude asks');
  assert.equal((await b.rpc(b.owner, vault, 'cockpit-test', 'agent.write', { kind: 'agents', name: 'helfer.md', content: '---\nname: helfer\n---\nHilft.' })).status, 200);
  assert.deepEqual((await b.service.ext.terminal.claudeArgs(b.owner.userId, { agent: 'helfer' })).slice(-2), ['--agent', 'helfer']);
  await assert.rejects(b.service.ext.terminal.claudeArgs(b.owner.userId, { agent: 'fehlt' }), (e: { code?: string }) => e.code === 'not_found');
  for (const bad of ['../x', '-p', 'a b', '.hidden']) await assert.rejects(b.service.ext.terminal.claudeArgs(b.owner.userId, { agent: bad }), (e: { code?: string }) => e.code === 'bad_request', bad);
  assert.equal((await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { agent: 'helfer' })).status, 400);
  assert.equal((await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', agent: 'fehlt' })).status, 404);
});

test('a locked server (after a restart): the gateway answers 503 and the gate secret unlocks nothing (review 7.1, finding 2)', async () => {
  const { gate } = await configOf(await b.service.ext.terminal.claudeArgs(b.owner.userId));
  const again = new Service({ dataDir: b.dir });
  assert.equal(again.isLocked, true);
  const srv = createHttpServer(again, mcpHandler(again));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const g = await startAgentListener(again, 0, (req, res) => srv.emit('request', req, res));
  try {
    const viaGate = await mcp(`http://127.0.0.1:${(g.address() as AddressInfo).port}/mcp`, gate, rpc('tools/list'));
    assert.equal(viaGate.status, 503);
    assert.notEqual((await mcp(`${base}/mcp`, gate, rpc('tools/list'))).status, 200);
    assert.equal(again.isLocked, true, 'still locked');
  } finally {
    await new Promise<void>((r) => g.close(() => r()));
    await new Promise<void>((r) => srv.close(() => r()));
    await again.close();
  }
});

test('without a gateway Claude starts without notes; the limits are only on the admin page', async () => {
  const plain = await extBoot([COCKPIT], { term: { backend: 'pipe' } });
  try {
    const w = await plain.browser(plain.owner);
    assert.equal((await plain.call(w, 'PUT', '/v3/admin/extensions/settings', { unisolated: true })).status, 200);
    assert.deepEqual(await plain.service.ext.terminal.claudeArgs(plain.owner.userId), []);
  } finally {
    await plain.close();
  }
  const member = await b.member('Mila');
  const list = await b.call(member, 'GET', `/v3/vaults/${b.vaultOf(member.userId)}/extensions`);
  assert.equal(list.status, 200);
  assert.equal(list.body.limits, undefined, 'server-wide numbers not for members');
  assert.ok((await b.call(web, 'GET', '/v3/admin/extensions')).body.limits);
});
