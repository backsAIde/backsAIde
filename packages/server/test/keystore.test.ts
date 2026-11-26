import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keystore } from '../src/crypto/keystore.js';
import { CryptoError } from '../src/crypto/envelope.js';

async function tmpFile(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'bsa-ks-')), 'keys.json');
}

test('create, reload, unlock with the right token only', async () => {
  const p = await tmpFile();
  const { dataKey } = await Keystore.create(p, 'tok-a', 'Handy');
  const store = await Keystore.load(p);
  assert.deepEqual((await store.unlock('tok-a'))?.dataKey, dataKey);
  assert.equal(await store.unlock('falsch'), null);
});

test('second token reaches the same data key; revoking removes access', async () => {
  const p = await tmpFile();
  const { store, dataKey } = await Keystore.create(p, 'tok-a', 'Handy');
  const idB = await store.addEntry(dataKey, 'tok-b', 'Pi');
  assert.deepEqual((await store.unlock('tok-b'))?.dataKey, dataKey);
  await store.removeEntry(idB);
  assert.equal(await store.unlock('tok-b'), null);
  assert.notEqual(await store.unlock('tok-a'), null);
});

test('the last entry cannot be removed', async () => {
  const { store, id } = await Keystore.create(await tmpFile(), 'tok-a', 'Handy');
  await assert.rejects(store.removeEntry(id), CryptoError);
});

test('damaged keystore file is refused', async () => {
  const p = await tmpFile();
  await writeFile(p, '{"v":1,"entries":[{"id":1}]}');
  await assert.rejects(Keystore.load(p), CryptoError);
});

test('labels are listed without secrets', async () => {
  const { store } = await Keystore.create(await tmpFile(), 'tok-a', 'Handy');
  assert.deepEqual(store.list().map((e) => e.label), ['Handy']);
  assert.ok(!JSON.stringify(store.list()).includes('blob'));
});
