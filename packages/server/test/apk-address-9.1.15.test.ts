import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ID_SERVER, readServer, stampServer } from '../src/apk-address.js';
import { downloadHandler } from '../src/download.js';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';

const MAGIC = Buffer.from('APK Sig Block 42', 'latin1');

/** A minimal file with the layout of a signed APK: entries, signing block (4096 aligned like apksigner), central directory, end record. */
function fakeApk(): Buffer {
  const entries = Buffer.alloc(1000, 7);
  const sig = Buffer.alloc(100, 9);
  const pairs = [{ id: 0x7109871a, value: sig }];
  let total = 8 + 12 + sig.length + 8 + 16;
  const pad = 4096 - (total % 4096);
  pairs.push({ id: 0x42726577, value: Buffer.alloc(pad - 12) });
  total += pad;
  const block = Buffer.alloc(total);
  block.writeBigUInt64LE(BigInt(total - 8), 0);
  let p = 8;
  for (const x of pairs) {
    block.writeBigUInt64LE(BigInt(4 + x.value.length), p);
    block.writeUInt32LE(x.id, p + 8);
    x.value.copy(block, p + 12);
    p += 12 + x.value.length;
  }
  block.writeBigUInt64LE(BigInt(total - 8), p);
  MAGIC.copy(block, p + 8);
  const cd = Buffer.alloc(46, 3);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt32LE(entries.length + block.length, 16);
  return Buffer.concat([entries, block, cd, eocd]);
}

test('9.1.15: the address goes into the signing block; entries, signature pair and central directory stay as they were', () => {
  const apk = fakeApk();
  const out = stampServer(apk, 'https://probe.example.org');
  assert.equal(readServer(out), 'https://probe.example.org');
  assert.deepEqual(out.subarray(0, 1000), apk.subarray(0, 1000), 'zip entries untouched');
  assert.ok(out.includes(Buffer.alloc(100, 9)), 'the signature pair is kept');
  const eocd = out.length - 22;
  const cd = out.readUInt32LE(eocd + 16);
  assert.deepEqual(out.subarray(cd, eocd), Buffer.alloc(46, 3), 'central directory untouched');
  assert.deepEqual(out.subarray(cd - 16, cd), MAGIC);
  assert.equal((cd - 1000) % 4096, 0, 'block stays 4096 aligned');
  // A second address replaces the first; nothing piles up.
  const again = stampServer(out, 'https://other.example.org');
  assert.equal(readServer(again), 'https://other.example.org');
  assert.equal(again.indexOf(Buffer.from('probe.example.org')), -1);
  const id = Buffer.alloc(4);
  id.writeUInt32LE(ID_SERVER);
  assert.equal(again.indexOf(id), again.lastIndexOf(id));
});

test('9.1.15: other shapes and files without a signing block stay unchanged', () => {
  const apk = fakeApk();
  for (const bad of ['', 'probe.example.org', 'https://x.org/path', 'https://x.org"><script>', `https://${'a'.repeat(300)}`]) {
    assert.equal(stampServer(apk, bad), apk, bad);
  }
  const plain = Buffer.from('PK-fake-apk-bytes');
  assert.equal(stampServer(plain, 'https://probe.example.org'), plain);
  assert.equal(readServer(plain), '');
});

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

test('9.1.15: the download carries the address it was fetched from, and the page shows that file\'s checksum', async () => {
  const apk = fakeApk();
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-a-')) });
  await service.initialize('Test');
  const srv = createHttpServer(service, downloadHandler({ version: '9.9.9', data: apk.toString('base64') }));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const got = Buffer.from(await (await fetch(`${base}/download/backsaide.apk`)).arrayBuffer());
  assert.equal(readServer(got), base);
  const html = await (await fetch(`${base}/download`)).text();
  assert.ok(html.includes(createHash('sha256').update(got).digest('hex')));
});
