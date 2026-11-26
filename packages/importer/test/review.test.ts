import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { convertExport, readZip, type SourceFile } from '../src/index.js';
import { crc32 } from '../src/zip.js';

// Fixes after the independent review of 2.6.0.

const f = (path: string, text: string): SourceFile => ({ path, data: strToU8(text) });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const png = (path: string): SourceFile => ({ path, data: PNG });
void createHash;

/** Builds a ZIP by hand (stored, no compression) so that names, sizes and checksums can be forged. */
function rawZip(entries: { name: string; data: Uint8Array; crc?: number; size?: number }[]): Uint8Array {
  const parts: number[] = [];
  const central: number[] = [];
  const u16 = (n: number): number[] => [n & 255, (n >> 8) & 255];
  const u32 = (n: number): number[] => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
  for (const e of entries) {
    const name = [...strToU8(e.name)];
    const crc = e.crc ?? crc32(e.data);
    const size = e.size ?? e.data.length;
    central.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(parts.length), ...name);
    parts.push(...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(crc), ...u32(size), ...u32(size), ...u16(name.length), ...u16(0), ...name, ...e.data);
  }
  return Uint8Array.from([...parts, ...central, ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(central.length), ...u32(parts.length), ...u16(0)]);
}

test('ZIP: repeated names, __proto__, a wrong stored size or checksum and too many zero files are refused', () => {
  const d = strToU8('x');
  assert.equal(readZip(rawZip([{ name: 'a.md', data: d }])).length, 1);
  assert.throws(() => readZip(rawZip([{ name: 'a.md', data: strToU8('1') }, { name: 'a.md', data: strToU8('2') }])), /Doppelter Eintrag/);
  assert.throws(() => readZip(rawZip([{ name: '__proto__', data: d }, { name: 'b.md', data: d }])), /Unzulässig/);
  assert.throws(() => readZip(rawZip([{ name: 'a.md', data: strToU8('abcdef'), crc: 12345 }])), /Beschädigt/);
  assert.throws(() => readZip(rawZip([{ name: 'a.md', data: strToU8('abcdef'), size: 3 }])), /Beschädigt|lesbar/);
  const many = zipSync(Object.fromEntries(Array.from({ length: 30 }, (_v, i) => [`z${i}.bin`, new Uint8Array(900_000)])));
  assert.throws(() => readZip(many, { maxEntries: 99, maxEntryBytes: 1e9, maxTotalBytes: 10_000_000, ratioFloorBytes: 1e9, maxRatio: 100 }), /zu groß/);
});

test('a canvas that is null, an array or has broken nodes does not stop the import', () => {
  for (const body of ['null', '[]', '{"nodes":[null,5,{"type":"text","text":"ok"}],"edges":[null]}', '"text"']) {
    const r = convertExport([f('.obsidian/x', ''), f('c.canvas', body), f('n.md', 'n')]);
    assert.equal(r.report.length, 3);
  }
});

test('other character sets are converted and reported, nothing turns into garbage', () => {
  const latin = new Uint8Array([71, 114, 0xf6, 0xdf, 101]);
  const utf16 = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0x20, 0x00, 0x00, 0x00]);
  const r = convertExport([{ path: 'a.txt', data: latin }, { path: 'b.md', data: utf16 }]);
  assert.equal(r.notes[0]?.content, 'Größe');
  assert.match(r.report[0]?.note ?? '', /Windows-1252/);
  assert.match(r.report[1]?.note ?? '', /UTF-16/);
});

test('text that contains control characters is not eaten by the link rewriting', () => {
  const text = 'Wert \u00000\u0000 Ende [[x]]';
  assert.equal(convertExport([f('a.md', text)]).notes[0]?.content, text);
});

test('link details are kept or reported, special characters in names do not break links', () => {
  const r = convertExport([
    f('a.md', 'Siehe [s](b.md#Abschnitt) und [y](<C|D.md>) und [x](C%23%20Notizen.md) und ![](bild) und ![[doc.pdf#page=3]]\n'),
    f('b.md', 'b'),
    f('C|D.md', 'cd'),
    f('C# Notizen.md', 'c'),
    { path: 'doc.pdf', data: strToU8('%PDF') },
  ]);
  const a = r.notes.find((n) => n.from === 'a.md')?.content ?? '';
  assert.match(a, /\[\[b#Abschnitt\|s\]\]/);
  assert.match(a, /\[y\]\(<C\|D\.md>\)/);
  assert.match(a, /\[x\]\(C%23%20Notizen\.md\)/);
  assert.ok(r.warnings.some((w) => w.includes('page=3')));
  assert.ok(r.warnings.some((w) => w.includes('bild')));
});

test('an inner fence of fewer backticks does not end a longer fence, so code stays code', () => {
  const src = '````\n```\n![](b.png)\n```\n````\n';
  assert.equal(convertExport([f('a.md', src), png('b.png')]).notes[0]?.content, src);
});

test('a very long line is reported instead of making the import slow', () => {
  const long = `${'['.repeat(40_000)}\n`;
  const t = Date.now();
  const r = convertExport([f('a.md', long)]);
  assert.ok(Date.now() - t < 2000);
  assert.equal(r.notes[0]?.content, long);
  assert.ok(r.warnings.some((w) => w.includes('lange Zeile')));
});

test('Logseq page names with encoded characters are decoded', () => {
  const r = convertExport([f('logseq/config.edn', '{}'), f('pages/What%3F.md', '- x')]);
  assert.equal(r.notes[0]?.path, 'What?.md');
});

test('long paths stay within 300 characters also after a collision number, and are cut between characters', () => {
  const name = `${'a'.repeat(310)}.md`;
  const r = convertExport([f(name, '1'), f(`${'A'.repeat(310)}.md`, '2'), f(`${'😀'.repeat(200)}.md`, '3')]);
  for (const n of r.notes) assert.ok(n.path.length <= 300, String(n.path.length));
  assert.equal(new Set(r.notes.map((n) => n.path.toLowerCase())).size, 3);
  assert.doesNotThrow(() => r.notes.forEach((n) => encodeURIComponent(n.path)));
});

test('the report names the real source file and says what was renamed', () => {
  const r = convertExport([f('B/a.md', '1'), f('B/A.md', '2'), f('Archiv/x.md', 'x')]);
  assert.deepEqual(r.report.map((e) => e.source), ['B/a.md', 'B/A.md', 'Archiv/x.md']);
  assert.match(r.report[1]?.note ?? '', /Pfad angepasst \(B\/A\.md -> B\/A \(2\)\.md\)/);
  const z = convertExport([f('Vault/a.md', 'a'), f('Vault/b.md', 'b')]);
  assert.deepEqual(z.report.map((e) => e.fate), ['imported', 'imported']);
  assert.ok(z.warnings.some((w) => w.includes('Oberster Ordner')));
});

test('a drive letter in an archive path is dropped', () => {
  assert.equal(convertExport([f('C:\\Windows\\x.md', 'x'), f('y.md', 'y')]).notes[0]?.path, 'Windows/x.md');
});

test('a canvas original that is too big is reported', () => {
  const r = convertExport([f('.obsidian/x', ''), f('c.canvas', JSON.stringify({ nodes: [{ type: 'text', text: 'x'.repeat(100) }] }))], { maxAttachmentBytes: 20 });
  assert.ok(r.warnings.some((w) => w.includes('Canvas-Original')));
});
