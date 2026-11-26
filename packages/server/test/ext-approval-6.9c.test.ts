import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * Review 6.9c (R69C-2 and observation 10): the admin release names the rights it covers, and a scheduled program that
 * is running ends at once when the release is withdrawn (like a terminal session). Mode without per-person isolation,
 * switched on by the admin for the test only; the "program" is Node waiting 60 seconds.
 */

const LANG: TestExtension = {
  manifest: {
    id: 'lang-lauf',
    name: 'Langer Lauf',
    version: '1.0.0',
    author: 'Test',
    minAppVersion: '6.0.0',
    entries: { ui: 'ui.js' },
    permissions: ['process:run:fake', 'schedule', 'ui:view'],
    contributes: {
      views: [{ id: 'v', title: 'V' }],
      schedules: [{ id: 'lang', title: 'Lang', run: { program: 'fake', args: ['-e', 'setTimeout(Date.now, 60000)'], params: {}, timeout: 120 } }],
    },
  },
};

let b: ExtBooted;
let owner: Who;
let web: Who;
let vault: string;

before(async () => {
  b = await extBoot([LANG]);
  owner = b.owner;
  vault = b.vaultOf(owner.userId);
  assert.equal((await b.call(owner, 'GET', '/v3/me')).status, 200);
  web = await b.browser(owner);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { fake: process.execPath } })).status, 200);
});

after(async () => {
  await b.close();
});

test('the release is stored with its rights; the admin sees which; a different set of rights is refused', async () => {
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/lang-lauf/approval', { users: [owner.userId], perms: ['process:terminal'] })).status, 409);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/lang-lauf/approval', { users: [owner.userId], perms: ['process:run:fake'] })).status, 200);
  const admin = await b.call(web, 'GET', '/v3/admin/extensions');
  assert.deepEqual((admin.body.admin as { approvals: Record<string, Record<string, string[]>> }).approvals['lang-lauf'], { [owner.userId]: ['process:run:fake'] });
  const audit = (await b.call(web, 'GET', '/v3/admin/extensions/audit?kind=security')).body.entries as { what: string; ext: string }[];
  assert.ok(audit.some((e) => e.what === 'approval' && e.ext === 'lang-lauf'), 'the release is a security entry');
});

test('a running scheduled program ends at once when the admin withdraws the release', async () => {
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/lang-lauf/approval', { users: [owner.userId] })).status, 200);
  assert.equal((await b.enable(web, vault, 'lang-lauf')).status, 200);
  assert.equal((await b.rpc(owner, vault, 'lang-lauf', 'schedule.set', { id: 'lang', on: true, every: 60, params: {} })).status, 200);
  const started = Date.now();
  const run = b.rpc(owner, vault, 'lang-lauf', 'schedule.runNow', { id: 'lang' });
  await new Promise((r) => setTimeout(r, 800));
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/lang-lauf/approval', { users: [] })).status, 200);
  const r = await run;
  const took = Date.now() - started;
  assert.notEqual(r.status, 200, JSON.stringify(r.body));
  assert.ok(took < 10_000, `the program ran on for ${took} ms after the release was withdrawn`);
  const audit = (await b.call(web, 'GET', '/v3/admin/extensions/audit?kind=security')).body.entries as { what: string }[];
  assert.ok(audit.some((e) => e.what === 'run.stopped'), JSON.stringify(audit.map((e) => e.what)));
});
