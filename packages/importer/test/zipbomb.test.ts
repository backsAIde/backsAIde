import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import { readZip } from '../src/index.js';
import { crc32 } from '../src/zip.js';

/** Overwrites fields of every central directory entry, as a crafted archive would. */
function lie(zip: Uint8Array, fields: { size?: number; packed?: number; crc?: number }): Uint8Array {
  const b = zip.slice();
  const v = new DataView(b.buffer);
  let found = 0;
  for (let at = 0; at + 4 <= b.length; at++) {
    if (v.getUint32(at, true) !== 0x02014b50) continue;
    found++;
    if (fields.crc !== undefined) v.setUint32(at + 16, fields.crc, true);
    if (fields.packed !== undefined) v.setUint32(at + 20, fields.packed, true);
    if (fields.size !== undefined) v.setUint32(at + 24, fields.size, true);
  }
  assert.ok(found > 0, 'central directory entries found');
  return b;
}

test('an entry that unpacks to more than its header claims is refused, not cut to size', () => {
  // 8 MB of the same byte pack to a few kilobytes; the header claims 10 bytes and the CRC of those first 10 bytes.
  const real = new Uint8Array(8 * 1024 * 1024).fill(0x41);
  const zip = zipSync({ 'bomb.md': real }, { level: 9 });
  assert.ok(zip.length < 64 * 1024);
  const crafted = lie(zip, { size: 10, crc: crc32(real.subarray(0, 10)) });
  assert.throws(() => readZip(crafted), /Beschädigter Eintrag/);
});

test('packed sizes that add up to more than the file are refused before anything is unpacked', () => {
  // A tiny file whose five entries claim 180 MB each from 1 MB packed passes the size and ratio checks; the old reader then
  // reserved the claimed 900 MB before it found that the data is not there.
  const zip = zipSync({ 'a.md': strToU8('a'), 'b.md': strToU8('b'), 'c.md': strToU8('c'), 'd.md': strToU8('d'), 'e.md': strToU8('e') });
  const crafted = lie(zip, { size: 180 * 1024 * 1024, packed: 1024 * 1024 });
  assert.throws(() => readZip(crafted), /Inhaltsverzeichnis/);
});

test('an entry that unpacks to less than its header claims is refused', () => {
  const zip = zipSync({ 'a.md': strToU8('hallo welt') });
  assert.throws(() => readZip(lie(zip, { size: 11 })), /Beschädigter Eintrag/);
});

test('honest archives still read, stored and deflated, also empty files and larger ones', () => {
  const big = strToU8('Zeile mit Inhalt\n'.repeat(200_000));
  const files = readZip(zipSync({ 'a.md': strToU8('hallo'), 'leer.md': new Uint8Array(0), 'gross.md': big, 'roh.bin': [new Uint8Array([1, 2, 3]), { level: 0 }] }));
  const byName = new Map(files.map((f) => [f.path, f.data]));
  assert.equal(new TextDecoder().decode(byName.get('a.md')), 'hallo');
  assert.equal(byName.get('leer.md')?.length, 0);
  assert.deepEqual(byName.get('gross.md'), big);
  assert.deepEqual([...(byName.get('roh.bin') ?? [])], [1, 2, 3]);
});

test('names with non-ASCII bytes but without the UTF-8 flag are still refused, not guessed', () => {
  const b = zipSync({ 'x.md': strToU8('hallo') }).slice();
  const v = new DataView(b.buffer);
  for (let at = 0; at + 4 <= b.length; at++) {
    if (v.getUint32(at, true) !== 0x02014b50) continue;
    v.setUint16(at + 8, v.getUint16(at + 8, true) & ~0x800, true);
    b[at + 46] = 0xe4; // 'ä' in a legacy code page
  }
  assert.throws(() => readZip(b), /Beschädigter Eintrag/);
});
