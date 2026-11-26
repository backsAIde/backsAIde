import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { MODULE_IDS, MODULES, PRESETS, RELEASE_NEEDED, cleanSwitches, moduleOn, modulesFor, presetSwitches, releasedSwitches } from '@backsaide/core';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';

/**
 * 8.0.0 (owner, 25.11.2026): core + modules. The admin releases modules for the server, each person can switch released
 * ones off for themself. Off: routes answer 404 module_off, Claude tools are absent. A server from 7.x keeps everything;
 * only a fresh setup waits for a start suggestion. Claude inside the cockpit does not depend on the Claude module.
 */

describe('the module list', () => {
  test('fifteen modules, each with a name and a line; presets name only known modules', () => {
    assert.equal(MODULES.length, 15);
    assert.deepEqual(MODULES.map((m) => m.id), [...MODULE_IDS]);
    for (const m of MODULES) assert.ok(m.name && m.info, m.id);
    for (const list of Object.values(PRESETS)) for (const id of list) assert.ok((MODULE_IDS as readonly string[]).includes(id), id);
    assert.equal(presetSwitches('notizen').cockpit, false);
    assert.equal(presetSwitches('agent').cockpit, true);
    assert.equal(presetSwitches('team').chat, true);
  });

  test('missing means released; a person switches off only for themself; server-only modules have no personal switch', () => {
    assert.equal(moduleOn('graph', undefined, undefined), true, 'a 7.x server keeps everything');
    assert.equal(moduleOn('graph', { graph: false }, undefined), false);
    assert.equal(moduleOn('graph', {}, { graph: false }), false);
    assert.equal(moduleOn('claude', {}, { claude: false }), true, 'the Claude module is the admin\'s choice');
    assert.equal(moduleOn('claude', { claude: false }, {}), false);
    assert.deepEqual(cleanSwitches({ graph: false, nix: true, chat: 'ja', pdf: true }), { graph: false, pdf: true });
    assert.equal(Object.keys(modulesFor(undefined, undefined)).length, 15);
  });

  test('8.1.0: a module new since 8.0 is not released until the admin decides; presets decide it', () => {
    assert.ok(RELEASE_NEEDED.has('mail'));
    assert.equal(moduleOn('mail', undefined, undefined), false, 'an update switches nothing new on');
    assert.equal(moduleOn('mail', { graph: true }, undefined), false);
    assert.equal(moduleOn('mail', { mail: true }, undefined), true);
    assert.equal(moduleOn('mail', { mail: true }, { mail: false }), false);
    assert.deepEqual(releasedSwitches(undefined), { mail: false });
    assert.equal(presetSwitches('notizen').mail, false);
    assert.equal(presetSwitches('agent').mail, true);
  });
});

describe('modules on a server', () => {
  let b: ExtBooted;
  let web: Who;
  let anna: Who;
  let annaWeb: Who;
  let vault: string;

  before(async () => {
    b = await extBoot([]);
    web = await b.browser(b.owner);
    anna = await b.member('Anna');
    annaWeb = await b.browser(anna);
    vault = b.vaultOf(b.owner.userId);
  });
  after(async () => b.close());

  test('a server without module settings (from 7.x) shows everything and waits for nothing', async () => {
    const me = await b.call(web, 'GET', '/v3/me');
    assert.equal(me.status, 200);
    const mods = me.body.modules as Record<string, boolean>;
    assert.ok(MODULE_IDS.every((id) => mods[id] === !RELEASE_NEEDED.has(id)));
    assert.equal((me.body.modulesFree as Record<string, boolean>).mail, false, 'the page shows mail as not released');
    assert.equal(me.body.modulesPending, undefined);
  });

  test('a fresh setup waits for a start suggestion; taking one ends the wait and sets the modules', async () => {
    await b.service.users.markModulesPending();
    assert.equal((await b.call(web, 'GET', '/v3/me')).body.modulesPending, true);
    assert.equal((await b.call(annaWeb, 'GET', '/v3/me')).body.modulesPending, undefined, 'only admins learn it');
    assert.equal((await b.call(annaWeb, 'PUT', '/v3/admin/modules', { preset: 'agent' })).status, 403);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/modules', { preset: 'quatsch' })).status, 400);
    const r = await b.call(web, 'PUT', '/v3/admin/modules', { preset: 'agent' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.pending, false);
    const me = (await b.call(web, 'GET', '/v3/me')).body;
    assert.equal(me.modulesPending, undefined);
    assert.equal((me.modules as Record<string, boolean>).cockpit, true);
    assert.equal((me.modules as Record<string, boolean>).chat, false);
    const list = await b.call(web, 'GET', '/v3/admin/modules');
    assert.equal((list.body.modules as unknown[]).length, 15);
    // An existing server is never put back into waiting.
    await b.service.users.markModulesPending();
    assert.equal(b.service.users.modulesPending(), false);
  });

  test('a module off for the server: its routes answer 404 module_off, for everyone', async () => {
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { aufgaben: false } });
    for (const who of [web, annaWeb]) {
      const r = await b.call(who, 'GET', '/v3/tasks/mine');
      assert.equal(r.status, 404);
      assert.equal(r.body.error, 'module_off');
    }
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { aufgaben: true } });
    assert.equal((await b.call(web, 'GET', '/v3/tasks/mine')).status, 200);
  });

  test('a person switches a module off only for themself; a server-only module cannot be switched by a person', async () => {
    const r = await b.call(annaWeb, 'PUT', '/v3/me/modules', { modules: { aufgaben: false, claude: false } });
    assert.equal(r.status, 200);
    assert.equal((r.body.modules as Record<string, boolean>).aufgaben, false);
    assert.equal((r.body.modules as Record<string, boolean>).claude, true);
    assert.equal((await b.call(annaWeb, 'GET', '/v3/tasks/mine')).status, 404);
    assert.equal((await b.call(web, 'GET', '/v3/tasks/mine')).status, 200, 'the owner is not affected');
    await b.call(annaWeb, 'PUT', '/v3/me/modules', { modules: { aufgaben: true } });
    assert.equal((await b.call(annaWeb, 'GET', '/v3/tasks/mine')).status, 200);
  });

  test('Claude: tools of a module that is off are absent; the Claude module off closes /mcp for connectors', async () => {
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const C: Who = { token: claude.token, device: '', userId: b.owner.userId };
    const names = async (): Promise<string[]> => {
      const r = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      return ((r.body.result as { tools: { name: string }[] }).tools ?? []).map((t) => t.name);
    };
    assert.ok((await names()).includes('tasks'));
    await b.call(web, 'PUT', '/v3/me/modules', { modules: { aufgaben: false, skills: false } });
    const off = await names();
    assert.ok(!off.includes('tasks') && !off.includes('skills_catalog'));
    assert.ok(off.includes('read_note'), 'core tools stay');
    const call = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'tasks', arguments: { vault: 'Persönlich' } } });
    assert.equal((call.body.error as { message: string }).message, 'Unknown tool');
    const skills = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 3, method: 'skills/list' });
    assert.deepEqual((skills.body.result as { skills: unknown[] }).skills, []);
    await b.call(web, 'PUT', '/v3/me/modules', { modules: { aufgaben: true, skills: true } });

    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { claude: false } });
    const closed = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 4, method: 'tools/list' });
    assert.equal(closed.status, 404);
    assert.equal(closed.body.error, 'module_off');
    // Claude on the person's computer (cockpit) keeps working with the Claude module off, while the cockpit is on.
    const device = await b.service.addToken('Test-PC', { userId: b.owner.userId });
    await b.service.ext.agentGate.registerRechner(device.id, b.owner.userId, Date.now());
    const pc: Who = { token: await b.service.ext.agentGate.rechnerToken(device.id), device: '', userId: b.owner.userId };
    assert.equal((await b.call(pc, 'POST', '/mcp', { jsonrpc: '2.0', id: 5, method: 'tools/list' })).status, 200);
    await b.call(web, 'PUT', '/v3/me/modules', { modules: { cockpit: false } });
    assert.equal((await b.call(pc, 'POST', '/mcp', { jsonrpc: '2.0', id: 6, method: 'tools/list' })).status, 404);
    await b.call(web, 'PUT', '/v3/me/modules', { modules: { cockpit: true } });
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { claude: true } });
    assert.equal((await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 7, method: 'tools/list' })).status, 200);
  });

  test('switching off deletes nothing: a note written by a module stays and comes back', async () => {
    const put = await b.call(web, 'PUT', `/v3/vaults/${vault}/notes`, { path: 'Aufgaben.md', content: '- [ ] Milch\n', baseRev: null });
    assert.ok(put.status < 300);
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { aufgaben: false } });
    assert.equal((await b.call(web, 'GET', `/v3/vaults/${vault}/tasks`)).status, 404);
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { aufgaben: true } });
    const tasks = await b.call(web, 'GET', `/v3/vaults/${vault}/tasks`);
    assert.equal(tasks.status, 200);
    assert.ok(JSON.stringify(tasks.body).includes('Milch'));
  });

  test('the public application page follows the server switch', async () => {
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { bewerbungen: false } });
    const r = await b.call(null, 'GET', '/v3/apply');
    assert.equal(r.status, 404);
    assert.equal(r.body.error, 'module_off');
    await b.call(web, 'PUT', '/v3/admin/modules', { modules: { bewerbungen: true } });
    assert.equal((await b.call(null, 'GET', '/v3/apply')).status, 200);
  });
});
