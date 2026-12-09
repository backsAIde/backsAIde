import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachKind, folderOf, imageName } from '../src/ext/term/files.js';
import { projectNameOk } from '../src/rechner/protocol.js';

/**
 * 9.1.0 (owner's wish 08.12.): documents for Claude through the cockpit ("+" on the phone, drop, paste). Every kind by
 * its content; programs, scripts and look-alikes are refused, whatever their name says.
 */
const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const ZIP = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0]);
/**
 * A real stored ZIP archive (local entries, central directory, end record) with the given entries. `unpacked` overrides
 * the declared size of an entry, `junk` is put between the data and the central directory.
 */
interface Entry { name: string; data: string; unpacked?: number; packed?: number }
function zip(entries: Entry[], junk: Uint8Array = new Uint8Array(0), comment = ''): Uint8Array {
  const parts: number[] = [];
  const central: number[] = [];
  const u16 = (x: number): number[] => [x & 0xff, (x >> 8) & 0xff];
  const u32 = (x: number): number[] => [x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff];
  for (const e of entries) {
    const name = [...enc(e.name)];
    const data = [...enc(e.data)];
    const at = parts.length;
    parts.push(...u32(0x04034b50), ...u16(10), ...u16(0), ...u16(0), ...u32(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...name, ...data);
    central.push(...u32(0x02014b50), ...u16(20), ...u16(10), ...u16(0), ...u16(0), ...u32(0), ...u32(0), ...u32(e.packed ?? data.length), ...u32(e.unpacked ?? data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(at), ...name);
  }
  parts.push(...junk);
  const offset = parts.length;
  const note = [...enc(comment)];
  return Uint8Array.from([...parts, ...central, ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(central.length), ...u32(offset), ...u16(note.length), ...note]);
}
const OOXML = zip([{ name: '[Content_Types].xml', data: '<Types/>' }, { name: 'word/document.xml', data: '<w:document/>' }]);
const ODT = zip([{ name: 'mimetype', data: 'application/vnd.oasis.opendocument.text' }, { name: 'content.xml', data: '<office/>' }]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

test('pictures stay pictures, in bilder, whatever the name', () => {
  assert.deepEqual(attachKind(PNG, 'foto.pdf'), { ext: 'png', folder: 'bilder' });
  assert.deepEqual(attachKind(PNG, null), { ext: 'png', folder: 'bilder' });
});

test('PDF by its header, Office files as ZIP with a matching name, text as clean UTF-8', () => {
  assert.deepEqual(attachKind(enc('%PDF-1.7\n...'), 'Rechnung.PDF'), { ext: 'pdf', folder: 'dateien' });
  assert.deepEqual(attachKind(enc('%PDF-1.4'), null), { ext: 'pdf', folder: 'dateien' }, 'the header alone counts');
  for (const e of ['docx', 'xlsx', 'pptx']) assert.deepEqual(attachKind(OOXML, `brief.${e.toUpperCase()}`), { ext: e, folder: 'dateien' });
  for (const e of ['odt', 'ods', 'odp']) assert.deepEqual(attachKind(ODT, `brief.${e}`), { ext: e, folder: 'dateien' });
  assert.deepEqual(attachKind(enc('# Titel\nÄrger, Öl, Übung'), 'notiz.md'), { ext: 'md', folder: 'dateien' });
  assert.deepEqual(attachKind(enc('a;b\n1;2'), 'liste.csv'), { ext: 'csv', folder: 'dateien' });
  assert.deepEqual(attachKind(enc('{"a":1}'), 'x.json'), { ext: 'json', folder: 'dateien' });
  assert.deepEqual(attachKind(enc('hallo'), 'x.markdown'), { ext: 'md', folder: 'dateien' });
});

test('refused: programs, scripts, plain ZIP, binary under a text name, empty files', () => {
  assert.equal(attachKind(enc('MZ\x90\x00'), 'setup.exe'), null);
  assert.equal(attachKind(enc('MZ\x90\x00'), 'setup.pdf'), null, 'a program named .pdf is not a PDF');
  assert.equal(attachKind(enc('#!/bin/sh\nrm -rf ~'), 'run.sh'), null);
  assert.equal(attachKind(enc('Write-Host hi'), 'x.ps1'), null);
  assert.equal(attachKind(enc('<script>alert(1)</script>'), 'x.html'), null);
  assert.equal(attachKind(enc('<svg onload=alert(1)>'), 'x.svg'), null);
  assert.equal(attachKind(ZIP, 'archiv.zip'), null, 'a plain ZIP is not an Office file');
  // Security review 9.1.0 (L1): any ZIP renamed .docx, a ZIP bomb, an Office file under the other family's name.
  assert.equal(attachKind(ZIP, 'brief.docx'), null, 'a ZIP without [Content_Types].xml is no Word file');
  assert.equal(attachKind(zip([{ name: 'programm.exe', data: 'MZ' }]), 'brief.docx'), null);
  assert.equal(attachKind(zip([{ name: '[Content_Types].xml', data: 'x', unpacked: 300 * 1024 * 1024 }]), 'bombe.docx'), null, 'more than 200 MiB unpacked');
  assert.equal(attachKind(zip([{ name: '[Content_Types].xml', data: 'x', unpacked: 0xffffffff }]), 'bombe.xlsx'), null, 'unknown size (ZIP64) counts as too much');
  // Re-check 9.1.0: the marker only as content or comment, a fake directory header in front of the real one, an entry
  // that claims 0 bytes but holds data.
  assert.equal(attachKind(zip([{ name: 'a.txt', data: '[Content_Types].xml' }], new Uint8Array(0), '[Content_Types].xml'), 'x.docx'), null, 'the marker must be an entry name');
  const fake = Uint8Array.from([0x50, 0x4b, 0x01, 0x02, ...new Array(20).fill(0), 1, 0, 0, 0]);
  assert.equal(attachKind(zip([{ name: '[Content_Types].xml', data: 'x', unpacked: 300 * 1024 * 1024 }], fake), 'bombe.docx'), null, 'a fake header does not hide the real size');
  assert.equal(attachKind(zip([{ name: '[Content_Types].xml', data: 'x' }, { name: 'b', data: 'yyyy', unpacked: 0 }]), 'x.docx'), null, '0 bytes declared but data inside');
  assert.equal(attachKind(zip([{ name: 'content.xml', data: 'x' }, { name: 'mimetype', data: 'application/vnd.oasis.opendocument.text' }]), 'x.odt'), null, 'mimetype must come first');
  const cut = OOXML.slice(0, OOXML.length - 1);
  assert.equal(attachKind(cut, 'x.docx'), null, 'a cut archive');
  assert.equal(attachKind(OOXML, 'brief.odt'), null);
  assert.equal(attachKind(ODT, 'brief.docx'), null);
  // Security review 9.1.0 (L2): text with terminal controls or bidi overrides.
  assert.equal(attachKind(enc('hallo\x1b]8;;https://x\x07link\x1b]8;;\x07'), 'x.md'), null, 'OSC 8 link');
  assert.equal(attachKind(enc('\x1b[2Jweg'), 'x.txt'), null, 'clear screen');
  assert.equal(attachKind(enc('a\u0085b'), 'x.txt'), null, 'C1 control');
  assert.equal(attachKind(enc('a‮b'), 'x.txt'), null, 'right-to-left override');
  assert.equal(attachKind(enc('a⁦b⁩'), 'x.csv'), null, 'bidi isolate');
  assert.deepEqual(attachKind(enc('a\tb\r\nc\n'), 'x.csv'), { ext: 'csv', folder: 'dateien' }, 'tab and line ends are fine');
  assert.equal(attachKind(enc('rm -rf ~ #\rls -la'), 'x.txt'), null, 'a lone carriage return hides text on screen');
  assert.equal(attachKind(enc('a\u200fb'), 'x.txt'), null, 'direction mark');
  assert.equal(attachKind(ZIP, 'brief.txt'), null, 'a ZIP under a text name contains NUL and is refused');
  assert.equal(attachKind(ZIP, null), null);
  assert.equal(attachKind(Uint8Array.from([0x68, 0x00, 0x69]), 'x.txt'), null, 'NUL bytes are not text');
  assert.equal(attachKind(Uint8Array.from([0xff, 0xfe, 0x41]), 'x.txt'), null, 'not valid UTF-8');
  assert.equal(attachKind(new Uint8Array(0), 'x.txt'), null);
  assert.equal(attachKind(enc('hallo'), 'x'), null, 'text needs one of the text names');
});

test('the server picks the name; its extension decides the folder (helper and agent check the same)', () => {
  const d = new Date(2026, 11, 8, 15, 30, 0);
  assert.match(imageName('Rechnung März.pdf', 'pdf', d), /^Rechnung-Marz-20261208-153000-[0-9a-f]{6}\.pdf$/);
  assert.match(imageName(null, 'docx', d), /^datei-20261208-/);
  assert.match(imageName(null, 'png', d), /^bild-20261208-/);
  assert.equal(folderOf('a-20261208-153000-abcdef.pdf'), 'dateien');
  assert.equal(folderOf('a.jpg'), 'bilder');
  assert.equal(folderOf('a.exe'), null);
  assert.equal(folderOf('a.PDF'), null, 'only the lower-case names the server makes');
});

test('no project may be called "dateien" (the folder of the documents), as before "bilder"', () => {
  assert.equal(projectNameOk('dateien'), false);
  assert.equal(projectNameOk('Dateien'), false);
  assert.equal(projectNameOk('bilder'), false);
  assert.equal(projectNameOk('dateien-alt'), true);
});
