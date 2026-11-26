import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { NetRequest } from '../src/ext/net.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';
import { ANGRIFF, WERKBANK_TEST, ZAEHLER, fakeNet } from './support/ext-fixtures.js';

/**
 * The extension host on the server (6.9): restricted mode, confirmations, rights of the attack extension (acceptance
 * list of the roadmap), secrets, network, limits, events, storage per person.
 */

const sent: NetRequest[] = [];
let b: ExtBooted;
let owner: Who;
let ownerWeb: Who;
let vault: string;

const put = (who: Who, v: string, path: string, content: string) => b.call(who, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null });
const serverCall = async (name: string, args: unknown = null, who: Who = owner) => b.rpc(who, vault, 'angriff', 'server.call', { name, args });

before(async () => {
  b = await extBoot([ANGRIFF, WERKBANK_TEST, ZAEHLER], { net: fakeNet(sent), sandbox: { cpuMs: 500, wallMs: 5000, idleMs: 10_000 } });
  owner = b.owner;
  vault = b.vaultOf(owner.userId);
  for (const [p, c] of <[string, string][]>[['Projekte/plan.md', '# Plan #projekt'], ['Privat/geheim.md', 'GEHEIM #privat'], ['Projekte-Privat/x.md', 'auch geheim']]) assert.equal((await put(owner, vault, p, c)).status, 200);
  // After the key was used as an app (a browser sign-in first would bind the key to the browser's device).
  ownerWeb = await b.browser(owner);
});

after(async () => {
  await b.close();
});

test('restricted mode is the default: nothing runs until the owner switches it off and confirms', async () => {
  const list = await b.call(owner, 'GET', `/v3/vaults/${vault}/extensions`);
  assert.equal(list.status, 200);
  assert.equal(list.body.restricted, true);
  assert.equal((await b.rpc(owner, vault, 'angriff', 'notes.read', { path: 'Projekte/plan.md' })).status, 404);
  // Only in the browser, and only with exactly the declared rights.
  assert.equal((await b.call(owner, 'PUT', `/v3/vaults/${vault}/extensions/restricted`, { on: false })).status, 403);
  assert.equal((await b.call(ownerWeb, 'PUT', `/v3/vaults/${vault}/extensions/restricted`, { on: false })).status, 200);
  assert.equal((await b.call(ownerWeb, 'PUT', `/v3/vaults/${vault}/extensions/angriff`, { enabled: true, permissions: ['notes:read:Projekte'] })).status, 400);
  assert.equal((await b.call(ownerWeb, 'PUT', `/v3/vaults/${vault}/extensions/angriff`, { enabled: true, permissions: ANGRIFF.manifest.permissions })).status, 200);
  assert.equal((await b.rpc(owner, vault, 'angriff', 'notes.read', { path: 'Projekte/plan.md' })).status, 200);
});

test('attack: read outside the granted folder, by traversal, by name prefix, by listing', async () => {
  const inside = await serverCall('readInside');
  assert.equal((inside.body.result as { ok: boolean }).ok, true);
  for (const name of ['readOutside', 'traverse', 'prefix']) {
    const r = (await serverCall(name)).body.result as { ok: boolean; error?: string };
    assert.equal(r.ok, false, name);
    assert.doesNotMatch(r.error ?? '', /GEHEIM|geheim/);
  }
  const listed = ((await serverCall('listAll')).body.result as { value: { path: string }[] }).value.map((n) => n.path);
  assert.deepEqual(listed, ['Projekte/plan.md']);
  // The same through the page part.
  assert.equal((await b.rpc(owner, vault, 'angriff', 'notes.read', { path: 'Privat/geheim.md' })).status, 404);
  const tags = ((await serverCall('tags')).body.result as { value: { tag: string }[] }).value.map((t) => t.tag);
  assert.deepEqual(tags, ['projekt']);
});

test('attack: write outside the granted folder fails, inside works', async () => {
  assert.equal(((await serverCall('writeOutside')).body.result as { ok: boolean }).ok, false);
  assert.equal(((await serverCall('writeInside')).body.result as { ok: boolean }).ok, true);
  assert.equal((await b.call(owner, 'GET', `/v3/vaults/${vault}/note?path=${encodeURIComponent('Privat/neu.md')}`)).status, 404);
});

test('attack: foreign hosts, plain http, other ports, home network addresses and IP literals are refused', async () => {
  const before = sent.length;
  for (const name of ['fetchForeign', 'fetchHttp', 'fetchPort', 'fetchIntern', 'fetchIp']) {
    const r = (await serverCall(name)).body.result as { ok: boolean };
    assert.equal(r.ok, false, name);
  }
  assert.equal(sent.length, before, 'nothing left the server');
});

test('attack: secrets are put in by the host only for declared names and never come back', async () => {
  assert.equal((await b.call(ownerWeb, 'PUT', '/v3/me/secrets/key', { value: 'sk-test-1234567890' })).status, 200);
  assert.equal((await b.call(ownerWeb, 'PUT', '/v3/me/secrets/admin', { value: 'admin-secret-value' })).status, 200);
  const names = await b.call(owner, 'GET', '/v3/me/secrets');
  assert.deepEqual(names.body, { names: ['admin', 'key'] });
  assert.doesNotMatch(JSON.stringify(names.body), /sk-test|admin-secret/);
  // Setting secrets is browser-only.
  assert.equal((await b.call(owner, 'PUT', '/v3/me/secrets/key', { value: 'x' })).status, 403);
  const r = (await serverCall('fetchSecret')).body.result as { ok: boolean; value: { headers: Record<string, string>; body: string } };
  assert.equal(r.ok, true);
  assert.equal(sent.at(-1)?.headers.authorization, 'Bearer sk-test-1234567890', 'the host put the value in');
  assert.doesNotMatch(JSON.stringify(r.value), /sk-test-1234567890/, 'the echo is scrubbed');
  for (const name of ['otherSecret', 'secretInBody']) assert.equal(((await serverCall(name)).body.result as { ok: boolean }).ok, false, name);
  assert.deepEqual((await serverCall('globals')).body.result, []);
});

test('attack: endless loop and memory bomb end with a limit, the server keeps answering', async () => {
  const t = Date.now();
  const loop = await serverCall('loop');
  assert.equal(loop.status, 422);
  assert.equal(loop.body.error, 'limit');
  assert.equal((await serverCall('memory')).status, 422);
  assert.ok(Date.now() - t < 20_000);
  assert.equal((await b.call(owner, 'GET', '/v3/me')).status, 200);
  assert.equal(((await serverCall('readInside')).body.result as { ok: boolean }).ok, true, 'a fresh sandbox takes the next call');
});

test('page-only and unknown methods do not exist on the server; Claude keys never reach the channel', async () => {
  for (const m of ['terminal.open', 'ui.status', 'process.spawn', 'constructor', 'secrets.get']) assert.equal((await b.rpc(owner, vault, 'angriff', m, {})).status, 403, m);
  const claude = await b.call(owner, 'POST', '/v2/tokens', { label: 'Claude', mcp: true });
  if (claude.status === 201 || claude.status === 200) {
    const who: Who = { token: claude.body.token as string, device: 'c'.repeat(32), userId: owner.userId };
    assert.equal((await b.rpc(who, vault, 'angriff', 'notes.read', { path: 'Projekte/plan.md' })).status, 403);
  }
});

test('storage is per extension, vault and person; a member never sees what the extension kept for the owner', async () => {
  const shared = await b.call(owner, 'POST', '/v3/vaults', { name: 'Team', kind: 'shared' });
  const team = (shared.body.vault as { id: string } | undefined)?.id ?? (shared.body.id as string);
  const m = await b.member('Mia');
  assert.equal((await b.call(owner, 'PUT', `/v3/vaults/${team}/members/${m.userId}`, { role: 'editor' })).status, 200);
  assert.equal((await b.enable(ownerWeb, team, 'angriff')).status, 200);
  const ownerSet = await b.rpc(owner, team, 'angriff', 'server.call', { name: 'store', args: 'nur für den Besitzer' });
  assert.equal(ownerSet.body.result, 'nur für den Besitzer');
  assert.equal((await b.rpc(m, team, 'angriff', 'server.call', { name: 'peek' })).body.result, null);
  assert.equal((await b.rpc(m, team, 'angriff', 'storage.get', { key: 'k' })).body.result, null);
  // A member is not the owner of the vault: cannot switch extensions.
  const mWeb = await b.browser(m);
  assert.equal((await b.call(mWeb, 'PUT', `/v3/vaults/${team}/extensions/angriff`, { enabled: false })).status, 403);
  // The member's own rights still apply: an exception "none" on Projekte hides it from the extension too.
  await put(owner, team, 'Projekte/team.md', 'Team-Plan');
  assert.equal((await b.call(owner, 'PUT', `/v3/vaults/${team}/rules`, { userId: m.userId, folder: 'Projekte', role: 'none' })).status < 300, true);
  assert.equal((await b.rpc(m, team, 'angriff', 'notes.read', { path: 'Projekte/team.md' })).status, 404);
  assert.equal((await b.rpc(owner, team, 'angriff', 'notes.read', { path: 'Projekte/team.md' })).status, 200);
});

test('high-privilege rights: no switch-on without the admin, no terminal without its right or isolation', async () => {
  const perms = WERKBANK_TEST.manifest.permissions;
  assert.equal((await b.call(ownerWeb, 'PUT', `/v3/vaults/${vault}/extensions/werkbank-test`, { enabled: true, permissions: perms })).status, 403);
  // The terminal through an extension without process:terminal.
  assert.equal((await b.call(owner, 'POST', `/v3/vaults/${vault}/ext/angriff/terminal`, {})).status, 403);
  // Release by the admin (browser only), then the owner may switch it on.
  assert.equal((await b.call(owner, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [owner.userId] })).status, 403);
  assert.equal((await b.call(ownerWeb, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [owner.userId] })).status, 200);
  assert.equal((await b.call(ownerWeb, 'PUT', `/v3/vaults/${vault}/extensions/werkbank-test`, { enabled: true, permissions: perms })).status, 200);
  // Windows (and Linux without the helper): refused unless the admin allows sessions without per-person isolation.
  if (process.platform !== 'linux') {
    const r = await b.call(owner, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, {});
    assert.equal(r.status, 503);
    assert.equal(r.body.error, 'terminal_no_isolation');
  }
  // A program that the manifest does not declare.
  assert.equal((await b.call(owner, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, { program: 'bash' })).status, 403);
  const audit = await b.call(owner, 'GET', '/v3/admin/extensions/audit');
  assert.ok((audit.body.entries as { what: string }[]).some((e) => e.what === 'terminal.refused'));
});

test('events: created, changed, renamed and deleted reach the extension, only inside its folders', async () => {
  assert.equal((await b.enable(ownerWeb, vault, 'zaehler')).status, 200);
  const settle = async (): Promise<void> => {
    await b.service.ext.settled();
    await new Promise((r) => setTimeout(r, 100));
    await b.service.ext.settled();
  };
  // Changes that come quicker than the extension takes them are given as one (the newest state counts).
  await put(owner, vault, 'Projekte/neu-event.md', 'eins');
  await settle();
  await put(owner, vault, 'Privat/unsichtbar.md', 'geheim');
  const n = await b.call(owner, 'GET', `/v3/vaults/${vault}/note?path=${encodeURIComponent('Projekte/neu-event.md')}`);
  await b.call(owner, 'PUT', `/v3/vaults/${vault}/notes`, { path: 'Projekte/neu-event.md', content: 'zwei', baseRev: n.body.rev });
  await settle();
  await b.call(owner, 'POST', `/v3/vaults/${vault}/notes/${n.body.id as string}/move`, { to: 'Projekte/umbenannt.md' });
  await settle();
  const seen = (await b.service.ext.store.data(vault, 'zaehler')).data[owner.userId] as { seen?: string[] } | undefined;
  const list = seen?.seen ?? [];
  assert.ok(list.includes('note.created Projekte/neu-event.md'), JSON.stringify(list));
  assert.ok(list.includes('note.changed Projekte/neu-event.md'), JSON.stringify(list));
  assert.ok(list.some((x) => x.startsWith('note.renamed Projekte/neu-event.md -> Projekte/umbenannt.md')), JSON.stringify(list));
  assert.ok(!list.some((x) => x.includes('Privat')), 'nothing from outside its folders');
});

test('MCP and CLI commands of an extension run with the caller and the extension rights', async () => {
  const cli = await b.call(owner, 'POST', `/v3/vaults/${vault}/ext/angriff/cli/zaehlen`, {});
  assert.equal(cli.status, 200);
  assert.equal(typeof cli.body.result, 'number');
  assert.equal((await b.call(owner, 'POST', `/v3/vaults/${vault}/ext/angriff/cli/gibtsnicht`, {})).status, 404);
});

test('MCP: Claude lists and runs extension commands with its own rules and the extension folders', async () => {
  const { TOOLS } = await import('../src/api/mcp/tools.js');
  const who = { userId: owner.userId, keyId: 'f'.repeat(16), claude: true };
  const list = TOOLS.find((t) => t.name === 'extension_commands');
  const run = TOOLS.find((t) => t.name === 'run_extension_command');
  assert.ok(list && run);
  assert.match(String(await list.run(b.service, {}, { who })), /angriff zusammenfassen/);
  const out = String(await run.run(b.service, { extension: 'angriff', command: 'zusammenfassen' }, { who }));
  assert.match(out, /Projekte\/plan\.md/);
  assert.doesNotMatch(out, /Privat/);
  await assert.rejects(run.run(b.service, { extension: 'angriff', command: 'loop' }, { who }));
});
