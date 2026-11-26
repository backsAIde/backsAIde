import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteToDocx, noteToEnml, noteToPlainText, parseInline, parseNote, sheetName, toXlsx } from '../src/index.js';

/**
 * Independent review of the 6.8 exports (core), fixed in the next commit. Each test that is not labelled "confirmed safe" demonstrates a defect
 * and fails on commit 3aa8152.
 */

// R68X-2: parseInline is quadratic on a run of "[" followed by one "]" far away: every "[" searches forward to that
// "]" (find(']') succeeds, so the "missing" memo never kicks in), then the match is rejected and the next "[" repeats
// the scan. Used by ENEX on the server (blocks the event loop) and by DOCX/TXT in the page.
test('R68X-2: parseInline stays linear on "[[[[…]" (300 kB within 1.5 s)', () => {
  const src = `${'['.repeat(300_000)}]`;
  const t0 = Date.now();
  parseInline(src, 0);
  const ms = Date.now() - t0;
  assert.ok(ms < 1500, `parseInline took ${ms} ms for 300 kB`);
});

// R68X-6: embedded notes have a depth limit (2) but no total budget: a note that embeds itself k times expands to
// k + k² copies of itself (TXT and DOCX). A shared note with a few hundred `![[Self]]` lines freezes the exporting tab.
test('R68X-6: note export bounds the embed fan-out (self-embedding note)', () => {
  const md = '![[A]]\n\n'.repeat(60);
  const ctx = { noteText: (t: string) => (t === 'A' ? { name: 'A', text: md } : null) };
  const txt = noteToPlainText(md, ctx);
  assert.ok(txt.length < 200 * md.length, `plain text grew from ${md.length} to ${txt.length} characters`);
});

test('R68X-6b: DOCX of a self-embedding note is bounded too', () => {
  const md = '![[A]]\n\n'.repeat(60);
  const ctx = { noteText: (t: string) => (t === 'A' ? { name: 'A', text: md } : null) };
  const docx = noteToDocx(md, ctx, { title: 'A' });
  assert.ok(docx.length < 2_000_000, `DOCX is ${docx.length} bytes for a ${md.length} byte note`);
});

// R68X-7: a pipe table with only a header row gives `<tbody></tbody>`; enml2.dtd (XHTML 1.0 transitional) has
// `<!ELEMENT tbody (tr)+>`, so the ENML is invalid and Evernote rejects the note.
test('R68X-7: ENML never writes an empty <tbody> (enml2.dtd: tbody (tr)+)', () => {
  const enml = noteToEnml('| Name | Wert |\n| --- | --- |\n', { resource: () => null });
  assert.ok(!/<tbody><\/tbody>/.test(enml), enml);
});

// R68X-8: sheetName strips apostrophes at both ends *before* cutting to 31 characters, so the cut can leave a trailing
// apostrophe, which Excel does not allow in a sheet name (the workbook needs repair / is refused).
test('R68X-8: sheet names never start or end with an apostrophe after cutting to 31 characters', () => {
  const name = sheetName(`${'a'.repeat(30)}'bcd`, new Set());
  assert.ok(name.length <= 31);
  assert.ok(!/^'|'$/.test(name), `sheet name ${JSON.stringify(name)} ends with an apostrophe`);
});

// R68X-9: docxParts collects the body with `body.push(...w.blocks(...))` (and blocks/paraOf with `out.push(...)`,
// table with `Math.max(...rows.map(...))`): spreading >~120k items into one call throws RangeError, so the DOCX export
// of a long note (here 200,000 short paragraphs, 600 kB) or a long table fails.
test('R68X-9: DOCX of a long note (200,000 paragraphs) does not throw', () => {
  assert.doesNotThrow(() => noteToDocx('x\n\n'.repeat(200_000), {}, { title: 'Lang' }));
});

test('R68X-9b: DOCX of a long table (150,000 rows) does not throw', () => {
  assert.doesNotThrow(() => noteToDocx(`| a |\n| --- |\n${'| x |\n'.repeat(150_000)}`, {}, { title: 'Tabelle' }));
});

// ---- confirmed safe (pass) ----

test('confirmed safe: XLSX has no <f> element even for formula-like text', () => {
  const bytes = toXlsx([{ name: 'T', rows: [['h'], ['=1+1'], ['+cmd|x'], ['@SUM(A1)'], ['-2+3']] }]);
  const s = Buffer.from(bytes).toString('latin1');
  assert.ok(!s.includes('<f>') && !s.includes('<f '));
});

test('confirmed safe: ENML drops javascript:/data: links and has no id/class/on* attributes', () => {
  const enml = noteToEnml('[x](javascript:alert(1)) [y](data:text/html,1) <a id="q" onclick="x">z</a> ![i](data:image/png;base64,AA==)', { resource: () => null });
  const tags = enml.match(/<[a-z][^>]*>/gi) ?? [];
  for (const t of tags) assert.ok(!/\s(id|class|on[a-z]+)=|href="(javascript|data):|src=/i.test(t), t);
  assert.equal(parseNote('').blocks.length, 0);
});
