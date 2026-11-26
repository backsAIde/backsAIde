import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BUNDLED_EXTENSIONS } from '../src/ext/bundled.generated.js';
import { defaultCatalog } from '../src/ext/catalog.js';
import { extBoot } from './support/ext-boot.js';

/** Our own bundled extensions on the server (6.9): the catalogue takes all of them, their server parts run in the sandbox. */

test('the bundled catalogue holds our five extensions and refuses none', () => {
  const c = defaultCatalog({});
  assert.deepEqual(c.refused, []);
  assert.deepEqual(c.list().map((e) => e.manifest.id).sort(), ['agenten-cockpit', 'aufgaben', 'fussnoten', 'tabellen', 'wortzahl']);
  assert.ok(c.get('aufgaben')?.server?.includes('faellig'));
});

test('Aufgaben: the server part answers code block queries and the due list from the index, with the reader rights', async () => {
  const b = await extBoot(BUNDLED_EXTENSIONS.map((e) => ({ manifest: e.manifest as Record<string, unknown>, ...(e.server ? { server: e.server } : {}) })), { sandbox: { idleMs: 5000 } });
  try {
    const v = b.vaultOf(b.owner.userId);
    const put = (path: string, content: string) => b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null });
    assert.equal((await put('Projekte/a.md', '- [ ] Alt 📅 2026-11-01\n- [ ] Später 📅 2099-01-01\n- [x] Fertig 📅 2026-11-02')).status, 200);
    const web = await b.browser(b.owner);
    assert.equal((await b.enable(web, v, 'aufgaben')).status, 200);
    const q = await b.rpc(b.owner, v, 'aufgaben', 'server.call', { name: 'query', args: { source: 'offen\nfällig bis heute', now: '2026-11-19' } });
    assert.equal(q.status, 200, JSON.stringify(q.body));
    assert.deepEqual((q.body.result as { tasks: { text: string }[] }).tasks.map((t) => t.text), ['Alt']);
    const cli = await b.call(b.owner, 'POST', `/v3/vaults/${v}/ext/aufgaben/cli/faellig`, { input: { now: '2026-11-19' } });
    assert.deepEqual((cli.body.result as { text: string }[]).map((t) => t.text), ['Alt']);
  } finally {
    await b.close();
  }
});

test('command line: `ext` lists and runs extension commands with the key of the person', async () => {
  const { extCommand } = await import('../src/ext/cli.js');
  const b = await extBoot(BUNDLED_EXTENSIONS.map((e) => ({ manifest: e.manifest as Record<string, unknown>, ...(e.server ? { server: e.server } : {}) })), { sandbox: { idleMs: 5000 } });
  try {
    const v = b.vaultOf(b.owner.userId);
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'a.md', content: '- [ ] Fällig 📅 2026-01-01', baseRev: null });
    const web = await b.browser(b.owner);
    assert.equal((await b.enable(web, v, 'aufgaben')).status, 200);
    const env = { BACKSAIDE_URL: b.base, BACKSAIDE_TOKEN: b.owner.token };
    const lines: string[] = [];
    assert.equal(await extCommand([], env, (l) => lines.push(l)), 0);
    assert.match(lines.join('\n'), /aufgaben faellig/);
    lines.length = 0;
    assert.equal(await extCommand(['aufgaben', 'faellig', '--input', '{"now":"2026-11-19"}'], env, (l) => lines.push(l)), 0);
    assert.match(lines.join('\n'), /"text": "Fällig"/);
    assert.equal(await extCommand(['aufgaben', 'gibtsnicht'], env, () => undefined), 1);
  } finally {
    await b.close();
  }
});
