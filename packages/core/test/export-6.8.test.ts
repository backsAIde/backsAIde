import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, strFromU8, unzipSync } from 'fflate';
import {
  ZipError, colName, crc32, docxParts, imageRefs, imageSize, looksLikeFormula, mediaRefs, noteToDocx, noteToEnml, noteToPlainText, parseInline, parseNote, sheetName,
  sniffImage, tableRows, toHtmlDocument, toJsonRows, toXlsx, toXlsxTable, xlsxParts, xmlText, zipFiles, type BaseResult, type ExportImage,
} from '../src/index.js';
import { elements, parseXml, textOf } from './support/xmltree.js';

/** Exports of 6.8 in the core: ZIP writer, block model, plain text, DOCX, XLSX, ENML, Ansicht tables. */

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));

test('zip: entries come back with fflate, stored and deflated, UTF-8 names, CRC-32 of the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const text = 'Grüße '.repeat(100);
  for (const deflate of [undefined, (d: Uint8Array) => deflateSync(d)]) {
    const z = zipFiles([{ name: 'Ordner/Ä.txt', data: text }, { name: 'b.bin', data: new Uint8Array([1, 2, 3]) }], deflate ? { deflate } : {});
    const files = unzipSync(z);
    assert.equal(strFromU8(files['Ordner/Ä.txt']!), text);
    assert.deepEqual([...files['b.bin']!], [1, 2, 3]);
  }
  for (const bad of ['../x', '/abs', 'a\\b', 'a//b', 'a/./b', 'x\u0000y', '']) assert.throws(() => zipFiles([{ name: bad, data: 'x' }]), ZipError, bad);
  assert.throws(() => zipFiles([{ name: 'A.txt', data: '1' }, { name: 'a.txt', data: '2' }]), ZipError);
});

test('markdown: blocks, nested lists with tasks, quotes and callouts, tables, code, comments and front matter', () => {
  const n = parseNote([
    '---', 'tags: [a, b]', 'status: offen', '---', '# Titel', '', 'Absatz mit **fett** und *kursiv*, ==Mark== und ~~weg~~.', 'Zweite Zeile %%versteckt%% sichtbar.',
    '', '- eins', '  - [x] erledigt', '  - [ ] offen', '- zwei', '', '3. drei', '4. vier', '', '> [!note] Hinweis', '> Text im Callout', '',
    '| A | B |', '|---|---|', '| [[x\\|y]] | `c|d` |', '', '```js', 'let a = 1;', '%% bleibt %%', '```', '', '%%', 'ganzer', 'Kommentar', '%%', 'Ende', '', '---', '$$', 'x^2', '$$',
  ].join('\n'));
  assert.deepEqual(n.properties, { tags: ['a', 'b'], status: 'offen' });
  const kinds = n.blocks.map((b) => b.t);
  assert.deepEqual(kinds, ['heading', 'para', 'list', 'list', 'quote', 'table', 'code', 'para', 'hr', 'math']);
  const list = n.blocks[2];
  assert.ok(list?.t === 'list' && !list.ordered && list.items.length === 2);
  const inner = list.items[0]?.children[0];
  assert.ok(inner?.t === 'list' && inner.items[0]?.task === 'x' && inner.items[1]?.task === ' ');
  const ol = n.blocks[3];
  assert.ok(ol?.t === 'list' && ol.ordered && ol.start === 3);
  const q = n.blocks[4];
  assert.ok(q?.t === 'quote' && q.callout === 'note');
  const tb = n.blocks[5];
  assert.ok(tb?.t === 'table' && tb.rows[0]?.length === 2);
  const code = n.blocks[6];
  assert.ok(code?.t === 'code' && code.lang === 'js' && code.text.includes('%% bleibt %%'));
  const plain = noteToPlainText(['Zweite Zeile %%versteckt%% sichtbar.', '%%', 'ganzer', '%%', 'Ende'].join('\n'));
  assert.equal(plain, 'Zweite Zeile  sichtbar.\nEnde\n');
});

test('markdown: inline links, embeds, pictures, auto links and escapes', () => {
  const c = parseInline('[[Ziel#Kap|Text]] ![[Bild.png|200]] ![alt](bsa:' + 'a'.repeat(64) + ') [web](https://example.org/a_b) <https://example.org> https://example.org/x. \\*kein\\*', 0);
  const kinds = c.filter((x) => x.t !== 'text').map((x) => x.t);
  assert.deepEqual(kinds, ['wiki', 'embed', 'image', 'link', 'link', 'link']);
  const bare = c.filter((x) => x.t === 'link')[2];
  assert.ok(bare?.t === 'link' && bare.href === 'https://example.org/x');
  assert.ok(c.some((x) => x.t === 'text' && x.s.includes('*kein*')));
});

test('markdown: the parser stays linear on hostile input', () => {
  for (const evil of ['*'.repeat(200_000), '[['.repeat(100_000), '[a]('.repeat(60_000), '`'.repeat(100_000), '_a'.repeat(100_000), '- '.repeat(1) + '  - x\n'.repeat(5000), '> '.repeat(5000) + 'x']) {
    const t0 = performance.now();
    parseNote(evil);
    assert.ok(performance.now() - t0 < 1500, `slow on ${JSON.stringify(evil.slice(0, 10))}`);
  }
});

test('plain text: no marks, links as text with their address, embedded notes only through the context', () => {
  const md = '# Kopf\n\nText mit [Link](https://example.org) und [[Notiz|Anzeige]].\n\n![[Geheim]]\n\n![[Offen]]\n\n- [ ] Aufgabe\n- [x] erledigt\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
  const ctx = { noteText: (t: string) => (t === 'Offen' ? { name: 'Offen', text: 'Eingebetteter **Text**' } : null) };
  const out = noteToPlainText(md, ctx);
  assert.match(out, /^Kopf\n\nText mit Link \(https:\/\/example\.org\) und Anzeige\.\n\nGeheim\n\nEingebetteter Text\n\n- \[ \] Aufgabe\n- \[x\] erledigt\n\na\tb\n1\t2\n$/);
  // A hidden note and a missing one give the same text (the name), never the content.
  assert.equal(noteToPlainText('![[Geheim]]', ctx), noteToPlainText('![[Gibtsnicht]]', ctx).replace('Gibtsnicht', 'Geheim'));
  // Embeds in embeds stop at the reading view's depth.
  const deep = noteToPlainText('![[A]]', { noteText: (t) => ({ name: t, text: `${t}-Text ![[${t}${t}]]` }) });
  assert.equal(deep, 'A-Text\n\nAA-Text AAAA\n');
});

const xmlParts = (parts: { name: string; data: Uint8Array | string }[]) => parts.filter((p) => /\.(xml|rels)$/.test(p.name)).map((p) => ({ name: p.name, xml: typeof p.data === 'string' ? p.data : strFromU8(p.data) }));

test('docx: every part is well-formed XML, with styles, numbering, links, tables, pictures and the content types', () => {
  const img: ExportImage = { bytes: PNG, mime: 'image/png', name: 'Bild.png' };
  const md = '---\nstatus: offen\n---\n# Überschrift <script>\n\nText & mehr mit [Web](https://example.org/?a=1&b=2), [böse](javascript:alert(1)) und `code`.\n\n![[Bild.png]]\n\n![x](bsa:' + 'b'.repeat(64) + ')\n\n1. eins\n2. zwei\n\n- [x] fertig\n  - tiefer\n\n> Zitat\n\n```\nlet a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 |\n\n---\n\nSteuerzeichen:\u0001\u0008 Ende\n';
  const parts = docxParts(md, { image: (s) => (s === 'Bild.png' ? img : null) }, { title: 'Meine Notiz', when: new Date('2026-11-19T10:00:00Z') });
  const names = parts.map((p) => p.name);
  for (const n of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml', 'word/media/image1.png']) assert.ok(names.includes(n), n);
  for (const p of xmlParts(parts)) parseXml(p.xml);
  const doc = parseXml(xmlParts(parts).find((p) => p.name === 'word/document.xml')!.xml).root;
  const text = textOf(doc);
  assert.match(text, /Überschrift <script>/);
  assert.match(text, /Steuerzeichen: Ende/);
  assert.ok(!text.includes('\u0001'));
  const rels = xmlParts(parts).find((p) => p.name === 'word/_rels/document.xml.rels')!.xml;
  assert.match(rels, /Target="https:\/\/example\.org\/\?a=1&amp;b=2" TargetMode="External"/);
  assert.ok(!/javascript:/.test(rels), 'only web links become hyperlinks');
  assert.equal(elements(doc).filter((e) => e.name === 'w:drawing').length, 1, 'one picture: the missing one stays its alt text');
  assert.equal(elements(doc).filter((e) => e.name === 'w:tbl').length, 2, 'property table and the note table');
  // Every table row has as many cells as the grid.
  for (const tbl of elements(doc).filter((e) => e.name === 'w:tbl')) {
    const cols = elements(tbl).filter((e) => e.name === 'w:gridCol').length;
    for (const tr of elements(tbl).filter((e) => e.name === 'w:tr')) assert.equal(tr.children.filter((c) => typeof c !== 'string' && c.name === 'w:tc').length, cols);
  }
  // Two numbering instances: the bullet list and the numbered list (own start).
  const numbering = parseXml(xmlParts(parts).find((p) => p.name === 'word/numbering.xml')!.xml).root;
  assert.equal(elements(numbering).filter((e) => e.name === 'w:num').length, 2);
  const file = noteToDocx(md, {}, { title: 'x', deflate: (d) => deflateSync(d) });
  assert.ok(Object.keys(unzipSync(file)).includes('word/document.xml'));
  assert.deepEqual(imageRefs(md).sort(), ['Bild.png', `bsa:${'b'.repeat(64)}`].sort());
});

test('docx: embedded notes only through the context; hidden and missing look the same', () => {
  const ctx = { noteText: (t: string) => (t === 'Offen' ? { name: 'Offen', text: 'Inhalt offen' } : null) };
  const doc = (md: string): string => textOf(parseXml(xmlParts(docxParts(md, ctx, { title: 'T' })).find((p) => p.name === 'word/document.xml')!.xml).root);
  assert.match(doc('![[Offen]]'), /Inhalt offen/);
  assert.equal(doc('![[Geheim]]').replace('Geheim', 'X'), doc('![[Fehlt]]').replace('Fehlt', 'X'));
});

test('xlsx: well-formed parts, header bold, numbers as values, no formula ever, formula-like text with quote prefix', () => {
  const rows = [['Name', 'Wert', 'Ja'], ['=HYPERLINK("http://x")', 3.5, true], ['+1', -2, false], ['@SUM(A1)', null, null], ['\tTab', 0, true], ['normal', 1e21, false]];
  const parts = xlsxParts([{ name: 'Tabelle: [1]', rows }]);
  for (const p of xmlParts(parts)) parseXml(p.xml);
  const sheet = xmlParts(parts).find((p) => p.name === 'xl/worksheets/sheet1.xml')!.xml;
  assert.ok(!/<f[ >]/.test(sheet), 'no formula element');
  const cells = elements(parseXml(sheet).root).filter((e) => e.name === 'c');
  const byRef = new Map(cells.map((c) => [c.attrs.r, c]));
  assert.equal(byRef.get('A2')?.attrs.s, '2');
  assert.equal(byRef.get('A3')?.attrs.s, '2');
  assert.equal(byRef.get('A4')?.attrs.s, '2');
  assert.equal(byRef.get('A5')?.attrs.s, '2');
  assert.equal(byRef.get('A6')?.attrs.s, undefined);
  assert.equal(byRef.get('B2')?.attrs.t, undefined);
  assert.equal(textOf(byRef.get('B2')!), '3.5');
  assert.equal(byRef.get('C2')?.attrs.t, 'b');
  assert.equal(byRef.get('A1')?.attrs.s, '1');
  const book = xmlParts(parts).find((p) => p.name === 'xl/workbook.xml')!.xml;
  assert.match(book, /name="Tabelle   1 "|name="Tabelle\s+1\s*"/);
  assert.ok(looksLikeFormula('=1') && looksLikeFormula('-x') && !looksLikeFormula('x=1'));
  assert.equal(colName(0), 'A');
  assert.equal(colName(25), 'Z');
  assert.equal(colName(26), 'AA');
  assert.equal(colName(16383), 'XFD');
  const taken = new Set<string>();
  assert.equal(sheetName('a'.repeat(40), taken), 'a'.repeat(31));
  assert.equal(sheetName('a'.repeat(40), taken), `${'a'.repeat(29)} 2`);
  assert.equal(sheetName('', taken), 'Tabelle');
  assert.ok(Object.keys(unzipSync(toXlsx([{ name: 'x', rows }]))).includes('xl/styles.xml'));
});

const RESULT: BaseResult = {
  views: [{ name: 'Alle', type: 'table' }],
  view: { index: 0, name: 'Alle', type: 'table', options: {}, groupBy: null, sort: [], limit: null, summaries: {} },
  columns: [{ id: 'file.name', label: 'Name', kind: 'file' }, { id: 'note.preis', label: 'Preis', kind: 'note' }, { id: 'note.x', label: 'Name', kind: 'note' }],
  rows: [
    { path: 'a.md', props: {}, cells: [{ t: 'link', text: 'a', path: 'a.md' }, { t: 'num', v: 2, text: '2' }, { t: 'text', text: '=cmd|"/c calc"!A1' }] },
    { path: 'b.md', props: {}, cells: [{ t: 'link', text: '<b>', path: 'b.md' }, { t: 'null', text: '' }, { t: 'list', items: [{ t: 'text', text: 'x' }, { t: 'num', v: 1, text: '1' }], text: 'x, 1' }] },
  ],
  groups: null,
  summaries: null,
  total: 2,
  errors: [],
};

test('Ansicht tables: JSON rows with unique labels, escaped HTML, spreadsheet rows, XLSX without formulas', () => {
  const j = JSON.parse(toJsonRows(RESULT)) as { columns: string[]; rows: Record<string, unknown>[] };
  assert.deepEqual(j.columns, ['Name', 'Preis', 'Name (2)']);
  assert.deepEqual(j.rows[1], { Name: '<b>', Preis: null, 'Name (2)': ['x', 1] });
  const html = toHtmlDocument(RESULT, 'Bücher <i>');
  assert.ok(!html.includes('<b>') && html.includes('&lt;b&gt;') && html.includes('Bücher &lt;i&gt;'));
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.deepEqual(tableRows(RESULT)[1], ['a', 2, '=cmd|"/c calc"!A1']);
  const grouped: BaseResult = { ...RESULT, groups: [{ key: { t: 'text', text: 'G' }, value: 'G', rows: [1, 0], summaries: null }] };
  assert.deepEqual(tableRows(grouped).map((r) => r[0]), ['Gruppe', 'G', 'G']);
  assert.equal(tableRows(grouped)[1]?.[1], '<b>');
  const files = unzipSync(toXlsxTable(RESULT, 'Bücher'));
  const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
  assert.ok(!/<f[ >]/.test(sheet));
  assert.match(sheet, /s="2"><is><t xml:space="preserve">=cmd/);
});

test('ENML: only elements of enml2.dtd, no id/class/events, web links only, to-dos and media by MD5', () => {
  const allowed = new Set(['en-note', 'en-media', 'en-todo', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'b', 'i', 's', 'a', 'br', 'span', 'div']);
  const md = '# T <script>alert(1)</script>\n\n<b onclick="x">roh</b> [x](javascript:alert(1)) [ok](https://example.org) [[Andere]] ==m==\n\n- [ ] auf\n- [x] zu\n\n![[Bild.png]] ![[Fehlt.png]]\n\n| a |\n|---|\n| b |\n\n```\n<i>code</i>\n```\n';
  const enml = noteToEnml(md, { resource: (s) => (s === 'Bild.png' ? { md5: 'd41d8cd98f00b204e9800998ecf8427e', mime: 'image/png' } : null) });
  const { root, doctype } = parseXml(enml);
  assert.equal(root.name, 'en-note');
  assert.match(doctype ?? '', /enml2\.dtd/);
  for (const e of elements(root)) {
    assert.ok(allowed.has(e.name), e.name);
    for (const a of Object.keys(e.attrs)) {
      assert.ok(!/^(id|class|on)/i.test(a), a);
      if (a === 'href') assert.match(e.attrs[a]!, /^https?:|^mailto:/);
    }
  }
  const media = elements(root).filter((e) => e.name === 'en-media');
  assert.equal(media.length, 1);
  assert.equal(media[0]?.attrs.hash, 'd41d8cd98f00b204e9800998ecf8427e');
  assert.deepEqual(elements(root).filter((e) => e.name === 'en-todo').map((e) => e.attrs.checked), ['false', 'true']);
  assert.match(textOf(root), /<script>alert\(1\)<\/script>/);
  assert.deepEqual(mediaRefs(md), ['Bild.png', 'Fehlt.png']);
  assert.equal(noteToEnml('', { resource: () => null }).endsWith('<en-note><div><br/></div></en-note>'), true);
});

test('xml helpers: control characters dropped, picture size and type from the bytes', () => {
  assert.equal(xmlText('a\u0000b\u001fc<&>'), 'abc&lt;&amp;&gt;');
  assert.deepEqual(imageSize(PNG), { w: 1, h: 1 });
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(new TextEncoder().encode('<svg>')), null);
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 5, 0, 7, 0]);
  assert.deepEqual(imageSize(gif), { w: 5, h: 7 });
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 9, 0, 11, 3]);
  assert.deepEqual(imageSize(jpeg), { w: 11, h: 9 });
});
