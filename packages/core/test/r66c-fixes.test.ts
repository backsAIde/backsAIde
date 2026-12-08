import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, parseDate, renderFormat, renderTemplate, sanitizeCss } from '../src/index.js';

/** Fixes of review 6.6c (core), beyond the reviewer's own tests in review-6.6c-independent.test.ts. */

test('R66C-2: a number of variable width followed by a digit as text is ambiguous and refused', () => {
  assert.equal(parseDate('2026111', 'Y1MD'), null);
  assert.equal(parseDate('111', 'Y1Y'), null);
  assert.equal(parseDate('19[1]1', 'D[1]M'), null);
  // Fixed widths before the digit stay fine.
  const d = parseDate('2026111', 'YYYY1MM');
  assert.equal(d?.getFullYear(), 2026);
  assert.equal(d?.getMonth(), 10);
});

test('R66C-2: the scanner gives the same dates as before for the usual formats', () => {
  const at = new Date(2026, 10, 9, 7, 5, 3);
  const formats: [string, 'en' | 'de'][] = [
    ['YYYY-MM-DD', 'en'], ['D. MMMM YYYY', 'de'], ['dddd, D. MMMM YYYY HH:mm', 'de'], ['Do MMMM YYYY', 'en'], ['MMM D, YYYY h:mm A', 'en'],
    ['YYYY-[W]WW', 'en'], ['gggg-[W]ww', 'en'], ['YYYY-DDDD', 'en'], ['YYYYMMDDHHmmss', 'en'], ['X', 'en'], ['ddd, DD.MM.YY', 'de'], ['Mo [Monat]', 'de'],
  ];
  for (const [f, loc] of formats) {
    const s = formatDate(at, f, loc);
    const back = parseDate(s, f, loc);
    assert.ok(back, `${f}: ${s}`);
    assert.equal(formatDate(back, f, loc), s, f);
  }
});

test('R66C-2: parsing stays fast for random formats and texts (linear scanner with a step limit)', () => {
  const tokens = ['Y', 'YYYY', 'M', 'MM', 'D', 'DD', 'H', 'm', 's', 'x', 'X', 'Do', 'dd', 'ddd', 'MMM', 'A', '1', '-', '.', ' ', 'SSS', 'Z'];
  let seed = 7;
  const rnd = (n: number): number => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  // The slowest single parse counts (a backtracking parser took seconds for one call); the sum would depend on load.
  let worst = 0;
  let worstCase: [string, string] = ['', ''];
  for (let i = 0; i < 3000; i++) {
    const f = Array.from({ length: 1 + rnd(30) }, () => tokens[rnd(tokens.length)]).join('');
    const text = Array.from({ length: rnd(120) }, () => '1234567890aM.-'[rnd(14)]).join('');
    for (const x of [text, '1'.repeat(rnd(150))]) {
      const t0 = performance.now();
      parseDate(x, f);
      const ms = performance.now() - t0;
      if (ms > worst) [worst, worstCase] = [ms, [x, f]];
    }
  }
  // A slow input stays slow; a single pause of the machine (garbage collection, load) does not repeat: time it again.
  if (worst >= 100) {
    worst = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      parseDate(...worstCase);
      worst = Math.min(worst, performance.now() - t0);
    }
  }
  assert.ok(worst < 100, `slowest parse took ${Math.round(worst)} ms`);
});

test('R66C-3: templates of 200 000 characters full of openers without (near) closers render in linear time', async () => {
  const ctx = { title: 'Notiz', path: 'Ordner/Notiz.md', now: new Date(2026, 10, 19, 10, 30) };
  const never = async (): Promise<string | null> => null;
  const cases = [
    '<%'.repeat(100_000),
    '{{'.repeat(100_000),
    '{{<%'.repeat(50_000),
    `${'{{'.repeat(99_990)}}}`,
    `${'<%'.repeat(99_990)}%>`,
    `${'{{\n'.repeat(66_000)}}}`,
  ];
  for (const src of cases) {
    assert.equal(src.length <= 200_000, true);
    const t0 = performance.now();
    const r = await renderTemplate(src, ctx, never);
    const f = await renderFormat(src, { now: ctx.now }, never);
    const t = performance.now() - t0;
    assert.ok(t < 200, `${JSON.stringify(src.slice(0, 8))}…: ${Math.round(t)} ms`);
    assert.ok(r.warnings.length <= 101, `${r.warnings.length} warnings`);
    assert.equal(f.text.length > 0, true);
  }
});

test('R66C-3: closed tags after many unclosed openers still work', async () => {
  const ctx = { title: 'Notiz', path: 'Ordner/Notiz.md', now: new Date(2026, 10, 19, 10, 30) };
  const r = await renderTemplate('{{ {{title}} {{title}} <%%> <% tp.file.title %> <%', ctx, async () => null);
  assert.equal(r.text, '{{ Notiz Notiz <%%> Notiz <%');
});

test('R66C-4: only the allowed at-rules stay; every other one goes with its whole block', () => {
  const keep = [
    '@media (max-width: 600px) { .a { color: red; } }',
    '@supports (display: grid) { .a { display: grid; } }',
    '@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }',
    '@layer base { .a { color: red; } }',
    '@font-face { font-family: X; src: url(/v3/vaults/0123456789abcdef/files/abc.woff2); }',
    '@MEDIA print { .a { color: red; } }',
    '.a::after { content: "mail@example.org"; }',
  ];
  for (const k of keep) assert.deepEqual(sanitizeCss(k), { css: k, removed: [] }, k);
  const drop: [string, string][] = [
    ['@container (min-width: 1px) { .a { color: red; } } .b{color:blue}', ' .b{color:blue}'],
    ['@page { margin: 0 } .b{}', ' .b{}'],
    ['.a{color:red} @import "https://evil.example/x.css"; .b{}', '.a{color:red}  .b{}'],
    ['@import url(data:text/css;base64,QQ==); .b{}', ' .b{}'],
    ['@media print { @import "/x.css"; .a{color:red} }', '@media print {  .a{color:red} }'],
    ['@-moz-document url-prefix() { .a { color: red; } }', ''],
  ];
  for (const [d, want] of drop) {
    const r = sanitizeCss(d);
    assert.equal(r.css, want, d);
    assert.ok(r.removed.length > 0, d);
  }
  // A foreign font in an allowed @font-face loses its src declaration.
  const font = sanitizeCss('@font-face { font-family: X; src: url(https://evil.example/f.woff2); }');
  assert.ok(!font.css.includes('evil.example'), font.css);
});

test('R66C-4: nested at-rules cannot re-form a removed one, and the scan stays linear', () => {
  for (const s of ['@im@import;port "https://evil.example/x.css";', '@@import;import "//evil.example/x.css";', '@imp@im@import;port;ort "//e/x.css";', `${'@a'.repeat(20)}import "//evil.example/x.css";`]) {
    const out = sanitizeCss(s).css;
    assert.ok(!out.includes('@'), `${s} -> ${out}`);
  }
  const big = '@media{'.repeat(9000) + '@x;'.repeat(3000);
  const t0 = performance.now();
  sanitizeCss(big);
  assert.ok(performance.now() - t0 < 500);
});

test('O-2 (review 6.6c): the output limit holds while working, not only at the end', async () => {
  const now = new Date(2026, 10, 19, 10, 30);
  // 22 000 titles of 1000 characters would be 22 MB; work stops right after the 1 MB limit.
  const big = { title: 'T'.repeat(1000), path: 'Ordner/Notiz.md', now };
  const r = await renderTemplate('{{title}}'.repeat(22_000), big, async () => null);
  assert.equal(r.text.length, 1_000_000);
  assert.ok(r.warnings.includes('Ergebnis zu groß, abgeschnitten.'));
  let asked = 0;
  const f = await renderFormat('{{VALUE}}'.repeat(22_000), { now }, async () => (asked++, 'A'.repeat(1000)));
  assert.equal(f.text.length, 1_000_000);
  assert.equal(asked, 1);
  assert.ok(f.warnings.includes('Ergebnis zu groß, abgeschnitten.'));
  // Work stops at the limit: the title is read about 1000 times, not 22 000 times.
  let reads = 0;
  const counted = { path: 'Ordner/Notiz.md', now, get title(): string {
    reads++;
    return 'T'.repeat(1000);
  } };
  await renderTemplate('{{title}}'.repeat(22_000), counted, async () => null);
  assert.ok(reads <= 1001, `title read ${reads} times`);
});
