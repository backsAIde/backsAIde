import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * Review 6.9c (R69C-5): a view type of an extension gets the rows of an Ansicht computed with a reader that is the
 * person's rights AND the extension's folders: cells, links, backlinks and formulas never name a note outside them.
 */

const BV: TestExtension = {
  manifest: {
    id: 'bv', name: 'BV', version: '1.0.0', author: 'T', minAppVersion: '6.0.0', entries: { ui: 'ui.js' },
    permissions: ['notes:read:Projekte', 'ui:view'], contributes: { baseViews: [{ id: 'k', title: 'K' }] },
  },
};

let b: ExtBooted;
let owner: Who;
let web: Who;
let vault: string;

before(async () => {
  b = await extBoot([BV]);
  owner = b.owner;
  vault = b.vaultOf(owner.userId);
  assert.equal((await b.call(owner, 'GET', '/v3/me')).status, 200);
  web = await b.browser(owner);
  assert.equal((await b.enable(web, vault, 'bv')).status, 200);
  const put = async (path: string, content: string): Promise<void> => assert.ok((await b.service.notes.write(null, vault, path, content, null)).ok);
  await put('Projekte/Plan.md', '---\nstatus: offen\n---\nSiehe [[Kündigung Müller]] und [[Projekte/Ziel]].');
  await put('Projekte/Ziel.md', 'Ziel');
  await put('Privat/Kündigung Müller.md', 'Zurück zu [[Plan]]');
});

after(async () => {
  await b.close();
});

const SOURCE = 'views:\n  - type: ext:bv:k\n    order: [file.name, file.backlinks, file.links, status, formula.zahl]\nformulas:\n  zahl: file.backlinks.length\n';

test('R69C-5: rows for a view type of an extension are computed with the person\'s rights and the extension\'s folders', async () => {
  // The person sees everything; the extension only "Projekte".
  const mine = await b.call(owner, 'POST', `/v3/vaults/${vault}/base`, { source: SOURCE });
  assert.equal(mine.status, 200);
  assert.ok(JSON.stringify(mine.body).includes('Privat/'), 'control: the person sees the private note');
  const forExt = await b.call(owner, 'POST', `/v3/vaults/${vault}/base`, { source: SOURCE, ext: 'bv' });
  assert.equal(forExt.status, 200, JSON.stringify(forExt.body));
  const text = JSON.stringify(forExt.body);
  assert.equal(text.includes('Privat/'), false, `the extension's rows name a note outside its folders: ${text.slice(0, 600)}`);
  const rows = forExt.body.rows as { path: string }[];
  assert.deepEqual(rows.map((r) => r.path).sort(), ['Projekte/Plan.md', 'Projekte/Ziel.md']);
  // An extension that does not run here, or declares no view type, gets nothing.
  assert.equal((await b.call(owner, 'POST', `/v3/vaults/${vault}/base`, { source: SOURCE, ext: 'gibtsnicht' })).status, 404);
});
