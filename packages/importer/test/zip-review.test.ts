import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { crc32 as zcrc32, deflateRawSync } from 'node:zlib';
import { readZip, type SourceFile } from '../src/index.js';
import * as zip from '../src/zip.js';

// Fixes after the independent review of 5.6.2 (.planning/neuansatz/07-gegenkontrolle-5.6.2.md, findings 2 and 8).

const MB = 1024 * 1024;

interface Raw {
  name: string;
  /** The bytes as they lie in the file (already deflated for method 8). */
  data: Uint8Array;
  method?: number;
  size?: number;
  packed?: number;
  crc?: number;
}

/** Builds a ZIP by hand, so methods, sizes and checksums are exactly as given. */
function rawZip(entries: Raw[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const crc = e.crc ?? zcrc32(e.data);
    const size = e.size ?? e.data.length;
    const packed = e.packed ?? e.data.length;
    const method = e.method ?? 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(packed, 20);
    c.writeUInt32LE(size, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, name);
    parts.push(local, name, Buffer.from(e.data));
    offset += 30 + name.length + e.data.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, eocd]);
}

/** Five honest entries of 200 MB zeros each (deflated to a few hundred KB) plus the given padding entry. */
function paddedBomb(padding: Raw): Buffer {
  const zeros = Buffer.alloc(200 * MB);
  const packed = deflateRawSync(zeros, { level: 9 });
  const crc = zcrc32(zeros);
  const bombs = [1, 2, 3, 4, 5].map((i): Raw => ({ name: `null${i}.bin`, data: packed, method: 8, size: zeros.length, crc }));
  return rawZip([...bombs, padding]);
}

test('finding 2: an honest ZIP bomb with a stored padding entry (6 MB to over 1 GB) is refused before anything is unpacked', () => {
  const file = paddedBomb({ name: 'polster.bin', data: randomBytes(5 * MB) });
  assert.ok(file.length < 7 * MB, `${file.length}`);
  const t = Date.now();
  assert.throws(() => readZip(file), /Packverhältnis/);
  assert.ok(Date.now() - t < 2000, 'judged by the directory, not by unpacking a gigabyte');
});

test('finding 2: a deflated padding entry with a low ratio does not hide the bomb either', () => {
  const random = randomBytes(5 * MB);
  const file = paddedBomb({ name: 'polster.bin', data: deflateRawSync(random, { level: 0 }), method: 8, size: random.length, crc: zcrc32(random) });
  assert.throws(() => readZip(file), /Packverhältnis/);
});

test('finding 2: well compressible but normal files still read', () => {
  const text = Buffer.from('| Spalte | Wert |\n'.repeat(400_000)); // 7 MB of a table, compresses about 1000 times
  const files = readZip(rawZip([{ name: 'tabelle.md', data: deflateRawSync(text), method: 8, size: text.length, crc: zcrc32(text) }]));
  assert.equal(files[0]?.data.length, text.length);
});

/** Largest pause (ms) of the event loop while `fn` runs. */
async function longestPause(fn: () => Promise<unknown>): Promise<number> {
  let last = performance.now();
  let worst = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
  }, 2);
  try {
    await fn();
  } finally {
    clearInterval(timer);
  }
  return Math.max(worst, performance.now() - last);
}

test('finding 2: the server reader lets other work run while a large upload is unpacked, with a lower limit', async () => {
  const readZipAsync = (zip as { readZipAsync?: (b: Uint8Array) => Promise<SourceFile[]> }).readZipAsync;
  assert.ok(readZipAsync, 'there is an async reader for the server');
  const a = randomBytes(60 * MB);
  const b = randomBytes(60 * MB);
  const file = rawZip([{ name: 'a.bin', data: a }, { name: 'b.bin', data: deflateRawSync(b, { level: 1 }), method: 8, size: b.length, crc: zcrc32(b) }]);
  const blocking = await longestPause(async () => readZip(file));
  let files: SourceFile[] = [];
  const pause = await longestPause(async () => (files = await readZipAsync(file)));
  assert.equal(files.length, 2);
  assert.ok(blocking > 150, `the plain reader blocks (${Math.round(blocking)} ms), so this test can see a difference`);
  // Relative to the blocking reader, so a busy machine does not decide (both pauses grow under load).
  assert.ok(pause < Math.max(100, blocking / 3), `longest pause ${Math.round(pause)} ms (blocking reader ${Math.round(blocking)} ms)`);
  // Uploads through the web page may unpack to 300 MB at most (1 GB for a local import).
  const claims = rawZip([1, 2].map((i): Raw => ({ name: `${i}.bin`, data: new Uint8Array(1), size: 160 * MB, packed: 160 * MB })));
  await assert.rejects(readZipAsync(claims), /entpackt zu groß/);
  assert.throws(() => readZip(claims), /Inhaltsverzeichnis/, 'the local reader keeps its larger limit');
});

test('finding 8: names that clean to the same path are refused, also NFC and NFD forms', () => {
  const d = Buffer.from('x');
  assert.throws(() => readZip(rawZip([{ name: 'a/b.md', data: d }, { name: 'a//b.md', data: d }])), /Doppelter Eintrag/);
  assert.throws(() => readZip(rawZip([{ name: 'a/b.md', data: d }, { name: './a/b.md', data: d }])), /Doppelter Eintrag/);
  assert.throws(() => readZip(rawZip([{ name: 'a\\b.md', data: d }, { name: 'a/b.md', data: d }])), /Doppelter Eintrag/);
  assert.throws(() => readZip(rawZip([{ name: 'Bär.md'.normalize('NFC'), data: d }, { name: 'Bär.md'.normalize('NFD'), data: d }])), /Doppelter Eintrag/);
  assert.equal(readZip(rawZip([{ name: 'a/b.md', data: d }, { name: 'a/c.md', data: d }])).length, 2);
});

test('test gaps: a stored entry whose size differs from its packed size, and an unknown compression method', () => {
  const d = Buffer.from('abcdef');
  assert.throws(() => readZip(rawZip([{ name: 'a.md', data: d, size: 3 }])), /Beschädigter Eintrag/, 'stored, 6 bytes in the file but 3 claimed');
  assert.throws(() => readZip(rawZip([{ name: 'a.md', data: d, size: 9, packed: 6 }])), /Beschädigter Eintrag/);
  assert.throws(() => readZip(rawZip([{ name: 'a.md', data: d, method: 12 }])), /Keine lesbare ZIP-Datei/, 'bzip2 and others are not read');
  assert.throws(() => readZip(rawZip([{ name: 'a.md', data: d, method: 99 }])), /Keine lesbare ZIP-Datei/);
});
