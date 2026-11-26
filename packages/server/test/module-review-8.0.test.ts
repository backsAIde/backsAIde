import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';

/**
 * 8.0.0, security review: M1 the Claude module closes every route for Claude keys, and no new Claude connection can
 * be made; M2 people keep seeing their own data with a module off, and the information file names their switches and
 * further MCP servers (never the keys); N3 the admin decides whether further MCP servers may be used.
 */

describe('review 8.0.0', () => {
  let b: ExtBooted;
  let web: Who;
  let vault: string;

  before(async () => {
    b = await extBoot([]);
    web = await b.browser(b.owner);
    vault = b.vaultOf(b.owner.userId);
    await b.call(web, 'PUT', `/v3/vaults/${vault}/notes`, { path: 'Geheim.md', content: 'Inhalt\n', baseRev: null });
  });
  after(async () => b.close());

  test('M1: with the Claude module off a Claude key gets nothing over REST either; no new Claude keys or sign-ins', async () => {
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const C: Who = { token: claude.token, device: 'c'.repeat(32), userId: b.owner.userId };
    assert.equal((await b.call(C, 'GET', `/v3/vaults/${vault}/notes`)).status, 200);
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { claude: false } });
    const r = await b.call(C, 'GET', `/v3/vaults/${vault}/notes`);
    assert.equal(r.status, 404);
    assert.equal(r.body.error, 'module_off');
    assert.equal((await b.call(web, 'POST', '/v2/tokens', { label: 'Claude 2', mcp: true })).status, 404);
    assert.equal((await b.call(null, 'GET', '/.well-known/oauth-authorization-server')).status, 404);
    assert.equal((await b.call(web, 'POST', '/v3/claude-connect/check', { code: 'x' })).status, 404);
    // People themselves are not affected.
    assert.equal((await b.call(web, 'GET', `/v3/vaults/${vault}/notes`)).status, 200);
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { claude: true } });
    assert.equal((await b.call(C, 'GET', `/v3/vaults/${vault}/notes`)).status, 200);
  });

  test('M2: own MCP list and own skills stay visible with the module off; the information file names switches, not keys', async () => {
    await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'kalender', url: 'https://k.org/mcp', token: 'GEHEIM-9' });
    await b.call(web, 'PUT', '/v3/me/modules', { modules: { cockpit: false } });
    const list = await b.call(web, 'GET', '/v3/me/mcp-servers');
    assert.equal(list.status, 200);
    assert.equal((list.body.servers as unknown[]).length, 1);
    assert.equal((await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'neu', url: 'https://n.org' })).status, 404, 'adding needs the module');
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { skills: false } });
    assert.equal((await b.call(web, 'GET', '/v2/skills')).status, 200, 'the person still sees the library');
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    assert.equal((await b.call({ token: claude.token, device: 'd'.repeat(32), userId: b.owner.userId }, 'GET', '/v2/skills')).status, 404, 'Claude does not');
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { skills: true } });
    const info = await b.call(web, 'GET', '/v3/me/export');
    const text = JSON.stringify(info.body);
    assert.ok(text.includes('kalender') && text.includes('https://k.org/mcp'), 'names and addresses');
    assert.ok(text.includes('cockpit'), 'switched-off modules');
    assert.ok(!text.includes('GEHEIM-9'), 'never the key');
    await b.call(web, 'PUT', '/v3/me/modules', { modules: { cockpit: true } });
  });

  test('N3: the admin forbids further MCP servers: adding refused, Claude gets none, the list stays visible', async () => {
    const r = await b.call(web, 'PUT', '/v3/admin/modules', { mcpExtra: false });
    assert.equal(r.status, 200);
    assert.equal((await b.call(web, 'GET', '/v3/admin/modules')).body.mcpExtra, false);
    const add = await b.call(web, 'PUT', '/v3/me/mcp-servers', { name: 'neu', url: 'https://n.org' });
    assert.equal(add.status, 403);
    assert.equal(add.body.error, 'mcp_extra_off');
    assert.deepEqual(b.service.users.mcpServersForClaude(b.owner.userId), []);
    const list = await b.call(web, 'GET', '/v3/me/mcp-servers');
    assert.equal(list.body.allowed, false);
    assert.equal((list.body.servers as unknown[]).length, 1);
    await b.call(web, 'PUT', '/v3/admin/modules', { mcpExtra: true });
    assert.equal(b.service.users.mcpServersForClaude(b.owner.userId).length, 1);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/modules', { mcpExtra: 'ja' })).status, 400);
  });
});
