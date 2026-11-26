import { test } from 'node:test';
import { baseToAnsicht, exportJsonCanvas, importJsonCanvas, parseAnsicht, parseBase, parsePinnwand, serializePinnwand } from '@backsaide/core';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { checkBalance, convertExport, detectFormat, formatReport, readZip, type SourceFile } from '../src/index.js';

const f = (path: string, text: string): SourceFile => ({ path, data: strToU8(text) });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const png = (path: string): SourceFile => ({ path, data: PNG });
const sha = (d: Uint8Array): string => createHash('sha256').update(d).digest('hex');

test('plain Markdown stays byte for byte and every file is accounted for', () => {
  const r = convertExport([f('a.md', '# A\n\nText mit [[B]] und #tag\n'), f('Ordner/B.md', 'B\n')]);
  assert.equal(r.format, 'markdown');
  assert.deepEqual(r.notes.map((n) => [n.path, n.content]), [['a.md', '# A\n\nText mit [[B]] und #tag\n'], ['Ordner/B.md', 'B\n']]);
  assert.deepEqual(r.report.map((e) => e.fate), ['imported', 'imported']);
});

test('program folders and system files are skipped and reported, not dropped', () => {
  const r = convertExport([f('.obsidian/app.json', '{}'), f('.DS_Store', ''), f('n.md', 'x')]);
  assert.equal(r.format, 'obsidian');
  assert.equal(r.report.length, 3);
  assert.equal(r.report.filter((e) => e.fate === 'skipped').length, 2);
  assert.equal(r.notes.length, 1);
});

test('Obsidian pictures and files become attachments, links point at the hash', () => {
  const r = convertExport([
    f('.obsidian/x', ''),
    f('Notiz.md', 'Bild: ![[Foto.png]] und ![[Foto.png|300]] und ![alt](anhang/Foto%20zwei.png) und [[Plan.pdf]]\n```\n![[Foto.png]]\n```\n'),
    png('Foto.png'),
    png('anhang/Foto zwei.png'),
    { path: 'Plan.pdf', data: strToU8('%PDF-1.4 test') },
  ]);
  const h = sha(PNG);
  const h2 = sha(strToU8('%PDF-1.4 test'));
  assert.equal(r.notes[0]?.content, `Bild: ![Foto.png](bsa:${h}) und ![Foto.png](bsa:${h}) und ![alt](bsa:${h}) und [Plan.pdf](bsa:${h2})\n\`\`\`\n![[Foto.png]]\n\`\`\`\n`);
  assert.equal(r.attachments.length, 3);
  assert.equal(r.report.find((e) => e.source === 'Notiz.md')?.fate, 'converted');
});

test('a link to a missing picture stays as written and is reported', () => {
  const r = convertExport([f('n.md', 'x ![[weg.png]] y ![](weg2.png)\n')]);
  assert.equal(r.notes[0]?.content, 'x ![[weg.png]] y ![](weg2.png)\n');
  assert.equal(r.warnings.length, 2);
});

test('Markdown links between notes become wiki links, embedded notes become links', () => {
  const r = convertExport([f('A.md', 'Siehe [Zwei](Ordner/Zwei.md) und ![[Zwei]]\n'), f('Ordner/Zwei.md', 'z')]);
  assert.equal(r.notes[0]?.content, 'Siehe [[Ordner/Zwei|Zwei]] und [[Zwei]]\n');
});

test('canvas becomes a readable note and the original is kept as an attachment', () => {
  const canvas = JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'Idee' }, { id: 'b', type: 'file', file: 'Notiz.md' }], edges: [{ fromNode: 'a', toNode: 'b', label: 'führt zu' }] });
  const r = convertExport([f('.obsidian/x', ''), f('Plan.canvas', canvas), f('Notiz.md', 'n')]);
  const note = r.notes.find((n) => n.from === 'Plan.canvas');
  assert.ok(note?.content.includes('Idee') && note.content.includes('[[Notiz]]') && note.content.includes('Karte 1 → Notiz (führt zu)'));
  assert.match(note?.content ?? '', /\[Plan\.canvas\]\(bsa:[0-9a-f]{64}\)/);
  assert.equal(r.attachments.length, 1);
  assert.equal(r.report.length, 3);
});

test('a broken canvas is skipped with a reason', () => {
  const r = convertExport([f('.obsidian/x', ''), f('kaputt.canvas', '{nope')]);
  assert.equal(r.report.find((e) => e.source === 'kaputt.canvas')?.fate, 'skipped');
});

test('Logseq: namespaces, journals, properties, tasks and block references', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const r = convertExport([
    f('logseq/config.edn', '{}'),
    f('pages/Haus___Garten.md', `type:: projekt\nstatus:: offen\n\n- TODO Rasen mähen\n- DONE Zaun streichen\n- Wichtiger Satz\n  id:: ${id}\n`),
    f('journals/2026_11_08.md', `- Heute ((${id})) und {{embed ((${id}))}}\n- LATER Anruf\n`),
    f('whiteboards/x.edn', '{}'),
  ]);
  assert.equal(r.format, 'logseq');
  const page = r.notes.find((n) => n.path === 'Haus/Garten.md');
  assert.equal(page?.content, '---\ntype: projekt\nstatus: offen\n---\n\n- [ ] Rasen mähen\n- [x] Zaun streichen\n- Wichtiger Satz\n');
  const day = r.notes.find((n) => n.path === 'Journale/2026-11-08.md');
  assert.equal(day?.content, '- Heute „Wichtiger Satz ([[Haus/Garten]])“ und > Wichtiger Satz ([[Haus/Garten]])\n- [ ] Anruf\n');
  assert.equal(r.report.filter((e) => e.fate === 'skipped').length, 2);
});

test('TextBundle: text and assets, info.json skipped', () => {
  const r = convertExport([
    f('Reise.textbundle/info.json', '{"version":2}'),
    f('Reise.textbundle/text.md', '# Reise\n![](assets/bild.png)\n'),
    png('Reise.textbundle/assets/bild.png'),
  ]);
  assert.equal(r.format, 'textbundle');
  assert.equal(r.notes[0]?.path, 'Reise.md');
  assert.equal(r.notes[0]?.content, `# Reise\n![bild.png](bsa:${sha(PNG)})\n`);
  assert.equal(r.report.length, 3);
});

test('Joplin export with resources folder', () => {
  const r = convertExport([f('Buch/Notiz.md', 'Bild ![](../_resources/abc.png)\n'), png('_resources/abc.png')]);
  assert.equal(r.format, 'joplin');
  assert.equal(r.notes[0]?.content, `Bild ![abc.png](bsa:${sha(PNG)})\n`);
});

test('a single top folder of a zipped vault is removed', () => {
  const r = convertExport([f('Vault/.obsidian/a', ''), f('Vault/x.md', 'x')]);
  assert.equal(r.notes[0]?.path, 'x.md');
});

test('names that differ only by case, and .txt files, get safe unique note paths', () => {
  const r = convertExport([f('a.md', '1'), f('A.md', '2'), f('b.txt', '3')]);
  assert.deepEqual(r.notes.map((n) => n.path).sort(), ['A (2).md', 'a.md', 'b.md']);
  assert.equal(r.report.find((e) => e.source === 'b.txt')?.fate, 'converted');
});

test('too big, empty and unsafe files are skipped with a reason', () => {
  const r = convertExport([f('../raus.md', 'x'), { path: 'leer.bin', data: new Uint8Array() }, { path: 'gross.bin', data: new Uint8Array(20) }, f('ok.md', 'ok')], { maxAttachmentBytes: 10 });
  assert.equal(r.report.filter((e) => e.fate === 'skipped').length, 3);
  assert.equal(r.notes.length, 1);
});

test('dates option writes the change date into the front matter', () => {
  const day = Date.UTC(2026, 10, 8);
  const r = convertExport([{ ...f('a.md', 'x'), mtime: day }, { ...f('b.md', '---\ntitle: B\n---\nx'), mtime: day }], { dates: true });
  assert.equal(r.notes[0]?.content, '---\nupdated: 2026-11-08\n---\n\nx');
  assert.equal(r.notes[1]?.content, '---\nupdated: 2026-11-08\ntitle: B\n---\nx');
});

test('the balance check refuses a report that does not add up', () => {
  assert.throws(() => checkBalance(2, [{ source: 'a', fate: 'imported' }]), /Bilanz/);
  assert.throws(() => checkBalance(2, [{ source: 'a', fate: 'imported' }, { source: 'a', fate: 'imported' }]), /Bilanz/);
});

test('ZIP reading: normal archive works, Zip-Slip and bombs are refused', () => {
  const ok = readZip(zipSync({ 'v/a.md': strToU8('hi'), 'v/dir/': new Uint8Array() }));
  assert.deepEqual(ok.map((x) => x.path), ['v/a.md']);
  assert.throws(() => readZip(zipSync({ '../evil.md': strToU8('x') })), /unsicher/);
  assert.throws(() => readZip(zipSync({ 'big.bin': new Uint8Array(5 * 1024 * 1024) }), { maxEntries: 9, maxEntryBytes: 1e9, maxTotalBytes: 1e9, ratioFloorBytes: 1024 * 1024, maxRatio: 100 }), /Packverhältnis/);
  // A big, honest text file is not a bomb under the default limits.
  assert.equal(readZip(zipSync({ 't.md': strToU8('| a | b |\n'.repeat(300_000)) })).length, 1);
  assert.throws(() => readZip(strToU8('kein zip')), /ZIP/);
  assert.throws(() => readZip(zipSync({ 'a.md': strToU8('x'), 'b.md': strToU8('y') }), { maxEntries: 1, maxEntryBytes: 1e9, maxTotalBytes: 1e9, ratioFloorBytes: 1e9, maxRatio: 100 }), /zu viele/);
});

test('control characters and backslashes in names are cleaned, the report names the original', () => {
  const r = convertExport([f('Ordner\\Seite\u0001.md', 'x'), f('y.md', 'y')]);
  assert.equal(r.notes[0]?.path, 'Ordner/Seite.md');
  assert.equal(r.report[0]?.source, 'Ordner\\Seite\u0001.md');
});

test('importing the same files twice gives the same result', () => {
  const src = [f('.obsidian/x', ''), f('a.md', '![[p.png]]'), png('p.png')];
  assert.deepEqual(convertExport(src), convertExport(src));
});

test('format detection and report text', () => {
  assert.equal(detectFormat([f('x.md', '')]), 'markdown');
  const r = convertExport([f('.obsidian/a', ''), f('n.md', 'x')]);
  assert.match(formatReport(r), /Quelldateien: 2 = übernommen 1 \+ umgewandelt 0 \+ übersprungen 1/);
});

test('6.8: a valid JSON Canvas becomes a Pinnwand with every card and connection', () => {
  const canvas = JSON.stringify({
    nodes: [
      { id: 'a', type: 'text', text: 'Idee [[Notiz]]', x: 0, y: 0, width: 250, height: 60 },
      { id: 'b', type: 'file', file: 'Notiz.md', x: 300, y: 0, width: 400, height: 400 },
    ],
    edges: [{ id: 'e', fromNode: 'a', toNode: 'b', label: 'führt zu' }],
  });
  const r = convertExport([f('.obsidian/x', ''), f('Pläne/Plan.canvas', canvas), f('Notiz.md', 'n')]);
  const note = r.notes.find((n) => n.from === 'Pläne/Plan.canvas');
  assert.equal(note?.path, 'Pläne/Plan.pinnwand');
  assert.equal(note?.content, serializePinnwand(importJsonCanvas(canvas)));
  assert.deepEqual(JSON.parse(exportJsonCanvas(parsePinnwand(note?.content ?? ''))), JSON.parse(canvas));
  assert.equal(r.attachments.length, 0);
  assert.equal(r.report.find((e) => e.source === 'Pläne/Plan.canvas')?.fate, 'converted');
});

test('review 6.8c: file cards of an imported canvas point at the paths the notes get in the vault', () => {
  const canvas = JSON.stringify({
    nodes: [
      { id: 'a', type: 'file', file: 'Texte/Brief.txt', x: 0, y: 0, width: 400, height: 400 },
      { id: 'b', type: 'file', file: 'Pläne/Unter.canvas', x: 500, y: 0, width: 400, height: 400 },
      { id: 'c', type: 'file', file: 'Sichten/Liste.base', x: 1000, y: 0, width: 400, height: 400 },
      { id: 'd', type: 'file', file: 'notiz.MD', x: 1500, y: 0, width: 400, height: 400 },
      { id: 'e', type: 'file', file: 'Fehlt.md', x: 2000, y: 0, width: 400, height: 400 },
    ],
    edges: [],
  });
  const sub = JSON.stringify({ nodes: [{ id: 'x', type: 'text', text: 'x', x: 0, y: 0, width: 10, height: 10 }], edges: [] });
  // A ZIP with a top folder (removed on import), a .txt note (becomes .md), a canvas and a base (new extensions).
  const r = convertExport([f('Tresor/.obsidian/x', ''), f('Tresor/Pläne/Plan.canvas', canvas), f('Tresor/Pläne/Unter.canvas', sub), f('Tresor/Texte/Brief.txt', 'b'), f('Tresor/Sichten/Liste.base', 'views:\n  - type: table\n'), f('Tresor/Notiz.md', 'n')]);
  const plan = r.notes.find((n) => n.from === 'Tresor/Pläne/Plan.canvas');
  const files = parsePinnwand(plan?.content ?? '').nodes.map((n) => n.fields.find(([k]) => k === 'datei')?.[1]);
  assert.deepEqual(files, ['Texte/Brief.md', 'Pläne/Unter.pinnwand', 'Sichten/Liste.ansicht', 'Notiz.md', 'Fehlt.md']);
  for (const p of files.slice(0, 4)) assert.ok(r.notes.some((n) => n.path === p), String(p));
});

test('6.8: an Obsidian base becomes an Ansicht with the same views; an unreadable one stays a file', () => {
  const base = 'views:\n  - type: table\n    name: Alle\n    order: [file.name, status]\n';
  const r = convertExport([f('.obsidian/x', ''), f('Sichten/Projekte.base', base), f('Kaputt.base', 'views: [\n')]);
  const note = r.notes.find((n) => n.from === 'Sichten/Projekte.base');
  assert.equal(note?.path, 'Sichten/Projekte.ansicht');
  assert.equal(note?.content, baseToAnsicht(base));
  assert.equal(JSON.stringify(parseAnsicht(note?.content ?? '').views), JSON.stringify(parseBase(base).views));
  assert.equal(r.notes.some((n) => n.from === 'Kaputt.base'), false);
  assert.equal(r.attachments.some((a) => a.name === 'Kaputt.base'), true);
});
