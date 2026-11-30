import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { INSTRUCTIONS } from '../src/mcp.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';

/**
 * 8.5.0: Claude in a chat cannot check a signature, and the identity fingerprint is public. The person's Kontrollwort
 * (kept in the encrypted settings) lets Claude tell the real server from one under the same name. The page never sees
 * the word, and writing the other settings does not lose it.
 */

let b: ExtBooted;
let web: Who;

before(async () => {
  b = await extBoot([]);
  web = await b.browser(b.owner);
});
after(() => b?.close());

test('the Kontrollwort is set in the browser only, never shown to the page, and kept when settings are written', async () => {
  assert.deepEqual((await b.call(web, 'GET', '/v3/me/kontrollwort')).body, { set: false });
  // Only from a browser session: a device or Claude key cannot set it.
  assert.equal((await b.call(b.owner, 'PUT', '/v3/me/kontrollwort', { word: 'Apfelbaum-77' })).status, 403);
  for (const bad of ['kurz', ' Leerzeichen-vorne', 'x'.repeat(61), 'Zeile\numbruch', 42]) assert.equal((await b.call(web, 'PUT', '/v3/me/kontrollwort', { word: bad })).status, 400, String(bad));
  assert.equal((await b.call(web, 'PUT', '/v3/me/kontrollwort', { word: 'Apfelbaum-77' })).status, 200);
  assert.deepEqual((await b.call(web, 'GET', '/v3/me/kontrollwort')).body, { set: true });

  // The page's settings: without the word, also when it writes them back as a whole (with a forged field).
  const s = (await b.call(web, 'GET', '/v2/settings')).body as Record<string, unknown>;
  assert.ok(!JSON.stringify(s).includes('Apfelbaum'));
  assert.equal((await b.call(web, 'PUT', '/v2/settings', { ...s, theme: 'dark', _kontrollwort: 'Fremdwort-1' })).status, 200);
  assert.equal(await b.service.kontrollwort(b.owner.userId), 'Apfelbaum-77');
  assert.ok(!JSON.stringify((await b.call(web, 'GET', '/v2/settings')).body).includes('wort'));

  // Claude gets it through server_ausweis, with the identity fingerprint.
  const r = await b.call(b.owner, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'server_ausweis', arguments: {} } });
  const text = (r.body as { result: { content: { text: string }[] } }).result.content[0]!.text;
  assert.match(text, /Kontrollwort: Apfelbaum-77/);
  assert.ok(text.includes(`Ausweis-Fingerabdruck: ${b.service.ausweis.fingerprint}`), text);
  assert.match(INSTRUCTIONS, /server_ausweis/);

  // Removing it.
  assert.equal((await b.call(web, 'PUT', '/v3/me/kontrollwort', { word: null })).status, 200);
  assert.equal(await b.service.kontrollwort(b.owner.userId), null);
});
