import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileError, FileStore, sniffMime } from '../src/vault/files.js';
import { CryptoError, newDataKey } from '../src/crypto/envelope.js';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest of a picture')]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('jfif data')]);
const GIF = Buffer.from('GIF89a-and-more');
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 data')]);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

async function open(limits?: { maxFileBytes?: number; maxTotalBytes?: number }, key = newDataKey()) {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-f-'));
  return { dir, key, store: await FileStore.open(dir, key, limits) };
}

test('a file comes back unchanged and is named by its content hash', async () => {
  const { store } = await open();
  const m = await store.put(PNG, 'Foto.png');
  assert.equal(m.hash, sha(PNG));
  assert.equal(m.size, PNG.length);
  assert.equal(m.mime, 'image/png');
  assert.equal(m.inline, true);
  const back = await store.get(m.hash);
  assert.deepEqual(back?.data, PNG);
  assert.equal(back?.meta.name, 'Foto.png');
  assert.deepEqual(store.list().map((x) => x.hash), [m.hash]);
});

test('only real raster images are shown inline, whatever the name claims', async () => {
  assert.equal(sniffMime(PNG), 'image/png');
  assert.equal(sniffMime(JPG), 'image/jpeg');
  assert.equal(sniffMime(GIF), 'image/gif');
  assert.equal(sniffMime(WEBP), 'image/webp');
  const { store } = await open();
  for (const [name, data] of [
    ['bild.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['seite.png', Buffer.from('<html><script>alert(1)</script></html>')],
    ['x.jpg', Buffer.from('%PDF-1.7 not an image')],
  ] as const) {
    const m = await store.put(data, name);
    assert.equal(m.inline, false, name);
    assert.equal(m.mime, 'application/octet-stream', name);
  }
});

test('the same bytes are stored once', async () => {
  const { store, dir } = await open();
  await store.put(PNG, 'a.png');
  const used = store.usedBytes;
  const again = await store.put(PNG, 'ganz-anders.png');
  assert.equal(store.list().length, 1);
  assert.equal(store.usedBytes, used);
  // Review 8.2 (B5): the stored record keeps the first name; the caller gets back the name it gave.
  assert.equal(store.meta(again.hash)?.name, 'a.png', 'the first name stays');
  assert.equal(again.name, 'ganz-anders.png');
  assert.equal((await readdir(dir)).filter((f) => f.endsWith('.bin')).length, 1);
});

test('disk holds no plaintext, no name and no content hash', async () => {
  const { store, dir } = await open();
  const secret = Buffer.concat([PNG, Buffer.from('GEHEIMER-INHALT')]);
  const m = await store.put(secret, 'Steuererklärung.png');
  for (const f of await readdir(dir)) {
    assert.ok(!f.includes(m.hash), 'file name must not reveal the content hash');
    const raw = (await readFile(join(dir, f))).toString('latin1');
    assert.ok(!raw.includes('GEHEIMER') && !raw.includes('Steuer'), f);
  }
});

test('limits: empty, too big for one file, store full', async () => {
  const { store } = await open({ maxFileBytes: 100, maxTotalBytes: 150 });
  await assert.rejects(store.put(Buffer.alloc(0), 'leer'), (e: unknown) => e instanceof FileError && e.code === 'bad_size');
  await assert.rejects(store.put(Buffer.alloc(101, 1), 'gross'), (e: unknown) => e instanceof FileError && e.code === 'too_large');
  await store.put(Buffer.alloc(100, 2), 'eins');
  await assert.rejects(store.put(Buffer.alloc(100, 3), 'zwei'), (e: unknown) => e instanceof FileError && e.code === 'store_full');
  await store.put(Buffer.alloc(100, 2), 'eins nochmal'); // already there: costs nothing
});

test('names are cleaned: no folders, no control characters, shortened, never empty', async () => {
  const { store } = await open();
  assert.equal((await store.put(Buffer.from('1'), '../../etc/passwd')).name, 'passwd');
  assert.equal((await store.put(Buffer.from('2'), 'a\r\nb\u0000c.txt')).name, 'abc.txt');
  assert.equal((await store.put(Buffer.from('3'), 'x'.repeat(500))).name.length, 200);
  assert.equal((await store.put(Buffer.from('4'), '   ')).name, 'Datei');
  assert.equal((await store.put(Buffer.from('5'), 'D:\\Fotos\\Erika\\bild.png')).name, 'bild.png');
});

test('survives reopening, and a wrong key cannot read it', async () => {
  const { store, dir, key } = await open();
  const m = await store.put(JPG, 'j.jpg');
  const again = await FileStore.open(dir, key);
  assert.deepEqual((await again.get(m.hash))?.data, JPG);
  assert.equal(again.usedBytes, store.usedBytes);
  // Review 8.2 (B4): records that do not open are skipped (logged), never read and never deleted.
  const wrong = await FileStore.open(dir, newDataKey(), {}, () => undefined);
  assert.equal(wrong.list().length, 0);
  assert.equal(await wrong.get(m.hash), null);
  assert.deepEqual((await (await FileStore.open(dir, key)).get(m.hash))?.data, JPG);
});

test('a damaged or swapped file is detected', async () => {
  const { store, dir, key } = await open();
  const a = await store.put(Buffer.concat([PNG, Buffer.from('A')]), 'a.png');
  const b = await store.put(Buffer.concat([PNG, Buffer.from('B')]), 'b.png');
  const bins = (await readdir(dir)).filter((f) => f.endsWith('.bin')).sort();
  const [x, y] = bins as [string, string];
  const xb = await readFile(join(dir, x));
  const yb = await readFile(join(dir, y));
  await writeFile(join(dir, x), yb);
  await writeFile(join(dir, y), xb);
  const swapped = await FileStore.open(dir, key);
  await assert.rejects(swapped.get(a.hash), CryptoError);
  await assert.rejects(swapped.get(b.hash), CryptoError);
  await writeFile(join(dir, x), Buffer.from('garbage'));
  await writeFile(join(dir, y), Buffer.from('garbage'));
  const broken = await FileStore.open(dir, key);
  await assert.rejects(broken.get(a.hash), CryptoError);
  await assert.rejects(broken.get(b.hash), CryptoError);
});

test('an unknown or malformed hash gives null, never a path escape', async () => {
  const { store } = await open();
  assert.equal(await store.get('0'.repeat(64)), null);
  assert.equal(await store.get('../../../etc/passwd'), null);
  assert.equal(await store.get(''), null);
});
