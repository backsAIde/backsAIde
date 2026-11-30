import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Weckposten } from '../src/weckposten.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';

/**
 * 8.5.0 (owner, 30.11.2026: "beste machbare Lösung"): the Weckposten wakes a sleeping server for the person's devices on
 * the way. Only listed addresses, at most every 20 s each; the same answer for listed and unlisted ones.
 */

test('only listed addresses are woken, each at most every 20 s; the list is checked', async () => {
  let now = 1_000_000;
  const sent: string[][] = [];
  const w = new Weckposten(await mkdtemp(join(tmpdir(), 'bsa-weck-')), async (m) => (sent.push(m), m.length), () => now);
  assert.deepEqual(await w.set(['AA-BB-CC-DD-EE-01', 'aa:bb:cc:dd:ee:01'], 'https://posten.example.de/'), { macs: ['aa:bb:cc:dd:ee:01'], posten: 'https://posten.example.de' });
  assert.equal(await w.wake('aa:bb:cc:dd:ee:02'), false, 'not listed');
  assert.equal(await w.wake('AA:BB:CC:DD:EE:01'), true);
  assert.equal(await w.wake('aa:bb:cc:dd:ee:01'), false, 'not again within 20 s');
  now += 20_000;
  assert.equal(await w.wake('aa:bb:cc:dd:ee:01'), true);
  assert.deepEqual(sent, [['aa:bb:cc:dd:ee:01'], ['aa:bb:cc:dd:ee:01']]);
  await assert.rejects(w.set(['kaputt']), /bad_mac/);
  await assert.rejects(w.set([], 'http://unsicher.example.de'), /bad_posten/);
  await assert.rejects(w.set([], 'https://x.example.de/pfad'), /bad_posten/);
  await assert.rejects(w.set(Array.from({ length: 11 }, (_, i) => `aa:bb:cc:dd:ee:${String(i).padStart(2, '0')}`)), /bad_list/);
  // Kept across a restart.
  const again = new Weckposten((w as unknown as { dir: string }).dir);
  assert.deepEqual(await again.list(), { macs: ['aa:bb:cc:dd:ee:01'], posten: 'https://posten.example.de' });
});

let b: ExtBooted;
let web: Who;
before(async () => {
  b = await extBoot([]);
  web = await b.browser(b.owner);
});
after(() => b?.close());

test('the routes: the admin sets both, the devices learn the Weckposten, anybody may ask without learning the list', async () => {
  const put = await b.call(web, 'PUT', '/v3/admin/wecken', { macs: ['aa:bb:cc:dd:ee:03'], posten: 'https://posten.example.de' });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal((await b.call(b.owner, 'PUT', '/v3/admin/wecken', { macs: [] })).status, 403, 'browser only');
  const g = await b.call(web, 'GET', '/v3/admin/wecken');
  assert.deepEqual(g.body.macs, ['aa:bb:cc:dd:ee:03']);
  const info = await b.call(web, 'GET', '/v3/me/server-wake');
  assert.equal(info.status, 200, JSON.stringify(info.body));
  assert.equal(info.body.weckposten, 'https://posten.example.de');
  assert.ok(Array.isArray(info.body.macs));
  const ask = async (mac: string) => fetch(`${b.base}/v2/wecken`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mac }) });
  const listed = await ask('aa:bb:cc:dd:ee:03');
  const unlisted = await ask('aa:bb:cc:dd:ee:09');
  assert.equal(listed.status, 202);
  assert.equal(unlisted.status, 202);
  assert.equal(await listed.text(), await unlisted.text(), 'the same answer');
});
