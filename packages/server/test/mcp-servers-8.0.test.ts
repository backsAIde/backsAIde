import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import { cleanMcpServers, mcpNameOk, mcpServersConfig, mcpTokenOk, mcpUrlOk } from '@backsaide/core';
import { openPty } from '../src/ext/term/pty.js';
import { loadConfig, pairRechner, RechnerAgent } from '../src/rechner/agent.js';
import { parseToAgent } from '../src/rechner/protocol.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 8.0.0 (owner's wish 25.11.2026): further MCP servers for Claude in the cockpit. Web addresses only, keys kept on the
 * server and never sent back to the page; new Claude sessions on the person's computer get them beside backsAIde.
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
const FAKE = `process.stdout.write('ARGS=' + JSON.stringify(process.argv.slice(2)) + '\\n'); setInterval(() => {}, 1000);`;

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

describe('checks', () => {
  test('names, addresses and keys', () => {
    for (const ok of ['kalender', 'mail-1', 'a']) assert.ok(mcpNameOk(ok), ok);
    for (const bad of ['', 'Kalender', 'backsaide', 'claude', 'a b', '-x', 'x'.repeat(33), 7]) assert.ok(!mcpNameOk(bad), String(bad));
    assert.ok(mcpUrlOk('https://mcp.example.org/mcp'));
    for (const bad of ['http://mcp.example.org', 'https://user:pw@example.org/', 'file:///etc/passwd', 'javascript:alert(1)', 'nix', `https://x.org/${'a'.repeat(2000)}`]) assert.ok(!mcpUrlOk(bad), bad);
    assert.ok(mcpTokenOk('abc.DEF-123_xyz'));
    for (const bad of ['', ' a', 'a\nb', 'a\r', 'ä', 'x'.repeat(4097)]) assert.ok(!mcpTokenOk(bad), JSON.stringify(bad));
    const list = cleanMcpServers([{ name: 'a', url: 'https://a.org' }, { name: 'a', url: 'https://b.org' }, { name: 'claude', url: 'https://c.org' }, { name: 'b', url: 'http://b.org' }, ...Array.from({ length: 20 }, (_, i) => ({ name: `n${i}`, url: 'https://n.org' }))]);
    assert.equal(list.length, 10);
    assert.equal(list[0]?.url, 'https://a.org');
    assert.deepEqual(mcpServersConfig([{ name: 'k', url: 'https://k.org/mcp', token: 'T' }]), { k: { type: 'http', url: 'https://k.org/mcp', headers: { Authorization: 'Bearer T' } } });
  });

  test('protocol: the agent drops bad entries', () => {
    const base = { t: 'open', id: 'a'.repeat(32), cols: 80, rows: 24, token: 'abc.def_ghi-jklmnopqrstu', agent: null, project: null };
    const m = parseToAgent(JSON.stringify({ ...base, mcp: [{ name: 'gut', url: 'https://gut.org' }, { name: 'boese', url: 'file:///x' }, { name: 'backsaide', url: 'https://x.org' }] })) as { mcp: { name: string }[] };
    assert.deepEqual(m.mcp.map((x) => x.name), ['gut']);
    assert.deepEqual((parseToAgent(JSON.stringify(base)) as { mcp: unknown[] }).mcp, []);
  });
});

describe('on a server with the person\'s computer', () => {
  let b: ExtBooted;
  let web: Who;
  let vault: string;
  let agent: RechnerAgent;

  before(async () => {
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 5000 }, rechnerExtensions: ['cockpit-test'] } });
    vault = b.vaultOf(b.owner.userId);
    web = await b.browser(b.owner);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
    const dir = await mkdtemp(join(tmpdir(), 'bsa-rechner-mcp-'));
    const code = await b.call(web, 'POST', '/v2/pairings');
    const cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir, max: 3 });
    const secrets = (await loadConfig(dir))!.secrets;
    agent = new RechnerAgent(cfg, secrets, dir, {
      spawn: (_cmd, args, o) => openPty(process.execPath, ['-e', FAKE, '--', ...args], { ...o, backend: 'pipe' }),
      claudePath: 'claude-test',
      claudeHome: join(dir, 'claude-home'),
      log: () => undefined,
      retryMs: () => 100,
    });
    void agent.start();
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
  });
  after(async () => {
    agent?.stop();
    await b.close();
  });

  test('adding: checked, the key is never sent back; only in the browser; removing', async () => {
    assert.equal((await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'Kalender', url: 'https://k.org' })).status, 400);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'kalender', url: 'http://k.org' })).status, 400);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'kalender', url: 'https://k.org/mcp', token: 'a\nb' })).status, 400);
    assert.equal((await b.call(b.owner, 'PUT', '/v3/me/mcp-servers', { name: 'kalender', url: 'https://k.org/mcp' })).status, 403, 'browser only');
    assert.equal((await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'kalender', url: 'https://k.org/mcp', token: 'GEHEIM-123' })).status, 200);
    const list = await b.call(web, 'GET', '/v3/me/mcp-servers');
    assert.deepEqual(list.body.servers, [{ name: 'kalender', url: 'https://k.org/mcp', key: true }]);
    assert.ok(!JSON.stringify(list.body).includes('GEHEIM'));
    // Changing the address keeps the key unless a new one comes.
    await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'kalender', url: 'https://k.org/v2' });
    assert.equal(b.service.users.mcpServers(b.owner.userId)[0]?.token, 'GEHEIM-123');
    await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'tmp', url: 'https://t.org' });
    assert.equal((await b.call(web, 'DELETE', '/v3/me/mcp-servers/tmp')).status, 200);
    assert.equal(((await b.call(web, 'GET', '/v3/me/mcp-servers')).body.servers as unknown[]).length, 1);
  });

  test('a new Claude session on the computer gets the server beside backsAIde', async () => {
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: web.cookie ?? '', origin: b.base } });
    let text = '';
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as { t: string; d?: string };
      if (m.t === 'out' && m.d) text += m.d;
    });
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ session: open.body.id }));
    await until(() => /ARGS=.*\n/.test(text), 'started');
    ws.close();
    const args = JSON.parse(/ARGS=(.*)\r?\n/.exec(text)?.[1] ?? '[]') as string[];
    const file = args[args.indexOf('--mcp-config') + 1] ?? '';
    const cfg = JSON.parse(await readFile(file, 'utf8')) as { mcpServers: Record<string, { url: string; headers?: Record<string, string> }> };
    assert.ok(cfg.mcpServers.backsaide, 'backsAIde itself');
    assert.equal(cfg.mcpServers.kalender?.url, 'https://k.org/v2');
    assert.equal(cfg.mcpServers.kalender?.headers?.Authorization, 'Bearer GEHEIM-123');
  });

  test('without the cockpit module: adding is closed, the own list stays visible (review 8.0.0, M2)', async () => {
    await b.call(web, 'PUT', '/v3/me/modules', { modules: { cockpit: false } });
    assert.equal((await b.call(web, 'GET', '/v3/me/mcp-servers')).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'neu', url: 'https://n.org' })).status, 404);
    await b.call(web, 'PUT', '/v3/me/modules', { modules: { cockpit: true } });
  });
});
