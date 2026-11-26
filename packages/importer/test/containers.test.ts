import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { strToU8 } from 'fflate';
import { convertExport, formatReport, type SourceFile } from '../src/index.js';
import { readTar } from '../src/tar.js';

const f = (path: string, text: string): SourceFile => ({ path, data: strToU8(text) });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const sha = (d: Uint8Array): string => createHash('sha256').update(d).digest('hex');
const md5 = (d: Uint8Array): string => createHash('md5').update(d).digest('hex');

const enex = (notes: string): string => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd">\n<en-export export-date="20261108T100000Z" application="Evernote" version="11.21.5">${notes}</en-export>`;

test('Evernote: text, tags, dates, an image and a PDF come through with working links', () => {
  const pdf = strToU8('%PDF-1.4 test');
  const xml = enex(`<note><title>Reise / Plan</title><created>20260101T120000Z</created><updated>20260102T130000Z</updated><tag>urlaub</tag><tag>zwei worte</tag>
<content><![CDATA[<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd"><en-note><div>Hallo <b>Welt</b></div><div><en-todo checked="true"/>gebucht</div><div><en-media hash="${md5(PNG)}" type="image/png"/></div><div><en-media hash="${md5(pdf)}" type="application/pdf"/></div></en-note>]]></content>
<resource><data encoding="base64">${Buffer.from(PNG).toString('base64').replace(/(.{8})/g, '$1\n')}</data><mime>image/png</mime><resource-attributes><file-name>foto.png</file-name></resource-attributes></resource>
<resource><data encoding="base64">${Buffer.from(pdf).toString('base64')}</data><mime>application/pdf</mime><resource-attributes><file-name>Plan.pdf</file-name></resource-attributes></resource></note>`);
  const r = convertExport([{ path: 'Urlaub.enex', data: strToU8(xml) }]);
  assert.equal(r.format, 'evernote');
  assert.equal(r.notes.length, 1);
  const n = r.notes[0];
  assert.equal(n?.path, 'Urlaub/Reise - Plan.md');
  assert.match(n?.content ?? '', /^---\ncreated: 2026-01-01\nupdated: 2026-01-02\ntags: \["urlaub", "zwei-worte"\]\n---\n\nHallo \*\*Welt\*\*/);
  assert.ok(n?.content.includes(`![foto.png](bsa:${sha(PNG)})`));
  assert.ok(n?.content.includes(`[Plan.pdf](bsa:${sha(pdf)})`));
  assert.ok(n?.content.includes('[x] gebucht'));
  assert.equal(r.attachments.length, 2);
  assert.equal(r.report.length, 1);
  assert.equal(r.report[0]?.fate, 'converted');
  assert.match(r.report[0]?.note ?? '', /1 Notizen, 2 Anhänge/);
});

test('Evernote: hostile XML (external entity, truncated file) is harmless or refused', () => {
  const evil = enex('<!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><note><title>&xxe;</title><content><![CDATA[<en-note>&xxe;</en-note>]]></content></note>');
  const r = convertExport([{ path: 'x.enex', data: strToU8(evil) }]);
  assert.ok(!r.notes.some((n) => n.content.includes('root:')));
  const cut = convertExport([{ path: 'y.enex', data: strToU8(enex('<note><title>a</title>').replace('</en-export>', '')) }, f('ok.md', 'ok')]);
  assert.equal(cut.report.find((e) => e.source === 'y.enex')?.fate, 'skipped');
  assert.equal(cut.notes.length, 1);
  assert.equal(convertExport([f('kaputt.enex', 'kein xml')]).report[0]?.fate, 'skipped');
});

test('Keep: list, labels, image; archived and deleted are skipped, HTML copy and Labels.txt are not extra notes', () => {
  const note = { title: 'Einkauf', listContent: [{ text: 'Milch', isChecked: true }, { text: 'Brot', isChecked: false }], labels: [{ name: 'haushalt' }], attachments: [{ filePath: 'foto.jpg', mimetype: 'image/jpeg' }], isTrashed: false, isArchived: false, isPinned: true, createdTimestampUsec: 1767268800000000, userEditedTimestampUsec: 1767355200000000 };
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const r = convertExport([
    f('Takeout/Keep/Einkauf.json', JSON.stringify(note)),
    f('Takeout/Keep/Einkauf.html', '<html>kopie</html>'),
    { path: 'Takeout/Keep/foto.jpg', data: jpg },
    f('Takeout/Keep/Alt.json', JSON.stringify({ ...note, title: 'Alt', isArchived: true })),
    f('Takeout/Keep/Weg.json', JSON.stringify({ ...note, title: 'Weg', isTrashed: true })),
    f('Takeout/Keep/Labels.txt', 'haushalt'),
  ]);
  assert.equal(r.format, 'keep');
  assert.equal(r.notes.length, 1);
  assert.match(r.notes[0]?.content ?? '', /tags: \["haushalt"\]/);
  assert.match(r.notes[0]?.content ?? '', /- \[x\] Milch\n- \[ \] Brot/);
  assert.ok(r.notes[0]?.content.includes(`![foto.jpg](bsa:${sha(jpg)})`));
  assert.equal(r.report.length, 6);
  assert.equal(r.report.filter((e) => e.fate === 'skipped').length, 4);
  const all = convertExport([f('Alt.json', JSON.stringify({ ...note, isArchived: true }))], { keepArchived: true });
  assert.equal(all.notes.length, 1);
});

test('Roam: outline, block references, to-dos, daily pages; online files are reported', () => {
  const pages = [
    { title: 'Projekt', 'edit-time': 1767355200000, children: [{ string: 'Idee', uid: 'abcdefghi', children: [{ string: '{{[[TODO]]}} Aufgabe' }] }, { string: 'Siehe ((abcdefghi)) und __kursiv__ ![](https://firebasestorage.googleapis.com/v0/b/x.png?alt=media)' }] },
    { title: 'November 8th, 2026', children: [{ string: 'Heute [[Projekt]]' }] },
  ];
  const r = convertExport([f('graph.json', JSON.stringify(pages))]);
  assert.equal(r.format, 'roam');
  const p = r.notes.find((n) => n.path.endsWith('Projekt.md'));
  assert.ok(p?.content.includes('- Idee\n  - [ ] Aufgabe'));
  assert.ok(p?.content.includes('„Idee ([[Projekt]])“ und *kursiv*'));
  assert.ok(r.notes.some((n) => n.path === 'graph/Journale/2026-11-08.md'));
  assert.match(r.report[0]?.note ?? '', /firebasestorage/);
});

test('Simplenote and Standard Notes', () => {
  const sn = convertExport([f('notes.json', JSON.stringify({ activeNotes: [{ id: '1', content: 'Titel\nText', creationDate: '2026-01-01T10:00:00.000Z', lastModified: '2026-01-02T10:00:00.000Z', tags: ['a'] }], trashedNotes: [{ id: '2', content: 'Weg' }] }))]);
  assert.equal(sn.notes.length, 1);
  assert.match(sn.notes[0]?.content ?? '', /tags: \["a"\]\n---\n\nTitel\nText/);
  assert.match(sn.report[0]?.note ?? '', /1 Notizen aus dem Simplenote-Papierkorb nicht/);
  const st = convertExport([f('std.json', JSON.stringify({ items: [{ content_type: 'Note', content: { title: 'Klar', text: 'Inhalt' }, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' }, { content_type: 'Note', content: '004:verschluesselt' }, { content_type: 'Tag', content: {} }] }))]);
  assert.equal(st.notes.length, 1);
  assert.match(st.report[0]?.note ?? '', /1 Notizen sind verschlüsselt/);
});

function tar(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const out: number[] = [];
  for (const e of entries) {
    const head = new Uint8Array(512);
    head.set(strToU8(e.name).slice(0, 100), 0);
    head.set(strToU8(`${e.data.length.toString(8).padStart(11, '0')}\0`), 124);
    head[156] = 48;
    head.set(strToU8('ustar\0'), 257);
    out.push(...head, ...e.data, ...new Uint8Array((512 - (e.data.length % 512)) % 512));
  }
  out.push(...new Uint8Array(1024));
  return Uint8Array.from(out);
}

test('Joplin JEX: folders, notes, resource links, tar reader limits', () => {
  const id = (c: string): string => c.repeat(32);
  const folder = `Ordner\n\nid: ${id('a')}\nparent_id: \ntype_: 2`;
  const note = `Meine Notiz\n\nText mit ![bild](:/${id('c')}) und [datei](:/${id('d')})\n\nid: ${id('b')}\nparent_id: ${id('a')}\ncreated_time: 2026-01-01T00:00:00.000Z\nupdated_time: 2026-01-02T00:00:00.000Z\ntype_: 1`;
  const res = (c: string, title: string, ext: string, mime: string): string => `${title}\n\nid: ${id(c)}\nmime: ${mime}\nfile_extension: ${ext}\ntype_: 4`;
  const jex = tar([
    { name: `${id('a')}.md`, data: strToU8(folder) },
    { name: `${id('b')}.md`, data: strToU8(note) },
    { name: `${id('c')}.md`, data: strToU8(res('c', 'bild', 'png', 'image/png')) },
    { name: `${id('d')}.md`, data: strToU8(res('d', 'datei', 'pdf', 'application/pdf')) },
    { name: `resources/${id('c')}.png`, data: PNG },
    { name: `resources/${id('d')}.pdf`, data: strToU8('%PDF-1.4 x') },
  ]);
  const r = convertExport([{ path: 'backup.jex', data: jex }]);
  assert.equal(r.format, 'jex');
  assert.equal(r.notes.length, 1);
  assert.equal(r.notes[0]?.path, 'backup/Ordner/Meine Notiz.md');
  assert.ok(r.notes[0]?.content.includes(`![bild](bsa:${sha(PNG)})`));
  assert.equal(r.attachments.length, 2);
  assert.throws(() => readTar(strToU8('x'.repeat(1000))), /TAR/);
  assert.throws(() => readTar(jex.slice(0, 700)), /TAR/);
  assert.throws(() => readTar(jex, { maxEntries: 2, maxTotalBytes: 1e9 }), /zu viele/);
});

test('HTML file becomes a note; Notion HTML export loses its ids and keeps links and pictures working', () => {
  const single = convertExport([f('seite.html', '<html><head><title>Titel</title></head><body><p>Hallo <b>du</b></p></body></html>')]);
  assert.equal(single.notes[0]?.content, '# Titel\n\nHallo **du**\n');
  const idA = 'a'.repeat(32);
  const idB = 'b'.repeat(32);
  const r = convertExport([
    f(`Export/Start ${idA}.html`, `<html><body><header><h1 class="page-title">Start</h1></header><p>Weiter: <a href="Start%20${idA}/Unterseite%20${idB}.html">Unterseite</a> <img src="Start%20${idA}/bild.png"></p></body></html>`),
    f(`Export/Start ${idA}/Unterseite ${idB}.html`, '<html><body><h1>Unterseite</h1><p>Text</p></body></html>'),
    { path: `Export/Start ${idA}/bild.png`, data: PNG },
  ]);
  assert.equal(r.format, 'notion');
  assert.deepEqual(r.notes.map((n) => n.path).sort(), ['Start.md', 'Start/Unterseite.md']);
  assert.ok(r.notes.find((n) => n.path === 'Start.md')?.content.includes('[Unterseite]([[Start/Unterseite|Unterseite]])'.replace('[Unterseite]([[Start/Unterseite|Unterseite]])', '[[Start/Unterseite|Unterseite]]')));
  assert.ok(r.notes.find((n) => n.path === 'Start.md')?.content.includes(`bsa:${sha(PNG)}`));
  assert.equal(r.report.length, 3);
  assert.match(formatReport(r), /Quelldateien: 3/);
});

test('mixed input keeps the balance: containers, notes and unknown files in one run', () => {
  const r = convertExport([f('a.md', 'x'), f('plain.json', '{"nur":"daten"}'), f('leer.enex', enex('')), { path: 'bild.png', data: PNG }]);
  assert.equal(r.report.length, 4);
  assert.equal(r.report.find((e) => e.source === 'leer.enex')?.fate, 'skipped');
  assert.equal(r.report.find((e) => e.source === 'plain.json')?.fate, 'imported');
});
