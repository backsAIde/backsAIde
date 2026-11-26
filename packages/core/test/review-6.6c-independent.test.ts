import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, parseFrontMatter, renderFormat, renderTemplate, sanitizeCss } from '../src/index.js';

/**
 * Independent review 6.6c (core: templates, dates, CSS). FINDING tests assert the secure behaviour and FAIL on bd435e1;
 * CONTROL tests are attacks that held.
 */

const ctx = { title: 'Notiz', path: 'Ordner/Notiz.md', now: new Date(2026, 10, 19, 10, 30) };
const never = async (): Promise<string | null> => null;
const ms = async (f: () => unknown): Promise<number> => {
  const t = performance.now();
  await f();
  return performance.now() - t;
};

// ---------------------------------------------------------------- R66C-2: ReDoS in parseDate

test('FINDING R66C-2: parseDate backtracks exponentially when variable numbers are separated by a literal digit', async () => {
  // `Y1Y1…Y`: every Y is \d{1,6}, the literal "1" is also a digit, so the R66-1 guard (prevVar) is reset by the
  // literal and the expression has exponentially many ways to fail. 9 groups take seconds, 12 take minutes.
  const format = `${'Y1'.repeat(9)}Y`;
  const text = `${'1'.repeat(36)}a`;
  const t = await ms(() => parseDate(text, format));
  assert.ok(t < 250, `parseDate took ${Math.round(t)} ms`);
});

test('FINDING R66C-2b: a template in a shared vault freezes the page of whoever applies it (tp.date.now reference format)', async () => {
  // Another digit than in R66C-2, so V8 does not reuse that test's already tiered-up expression.
  const src = `<% tp.date.now("YYYY", 0, "${'2'.repeat(36)}a", "${'Y2'.repeat(9)}Y") %>`;
  const t = await ms(() => renderTemplate(src, ctx, never));
  assert.ok(t < 250, `rendering took ${Math.round(t)} ms`);
});

// ---------------------------------------------------------------- R66C-3: quadratic scanning in renderTemplate

test('FINDING R66C-3: renderTemplate is quadratic on unclosed `<%` tags (200 000 characters of template)', async () => {
  // 20 000 unclosed tags (40 000 characters) already take seconds; the full 200 000-character limit took ~110 s.
  const t = await ms(() => renderTemplate('<%'.repeat(20_000), ctx, never));
  assert.ok(t < 500, `rendering took ${Math.round(t)} ms`);
});

test('FINDING R66C-3b: renderTemplate and renderFormat are quadratic on unclosed `{{`', async () => {
  const a = await ms(() => renderTemplate('{{'.repeat(100_000), ctx, never));
  const b = await ms(() => renderFormat('{{'.repeat(100_000), { now: ctx.now }, never));
  assert.ok(a < 500 && b < 500, `renderTemplate ${Math.round(a)} ms, renderFormat ${Math.round(b)} ms`);
});

// ---------------------------------------------------------------- R66C-4: CSS sanitiser

test('FINDING R66C-4: an at-rule nested in another one survives: `@im@import;port "https://…"` becomes `@import "https://…"`', () => {
  for (const s of ['@im@import;port "https://evil.example/x.css";', '@imp@charset;ort "//evil.example/x.css";', '@-moz-docu@import;ment url-prefix(){a{}}']) {
    const out = sanitizeCss(s).css;
    assert.ok(!/@import|@-moz-document/i.test(out), `${s} -> ${out}`);
  }
});

test('CONTROL: CSS escapes, comments, `<` and loaders cannot smuggle a foreign address', () => {
  const attacks = [
    'a{background:u\\72l(https://evil.example/x)}',
    'a{background:\\\\75rl(https://evil.example/x)}',
    'a{background:u/**/rl(https://evil.example/x)}',
    'a{background:u<rl(https://evil.example/x)}',
    '@\\69mport "https://evil.example/x.css";',
    '@im/**/port url(https://evil.example/x.css);',
    'a{background:image-set("https://evil.example/x.png" 1x)}',
    'a{background:-webkit-cross-fade(url(/ok.png), url(//evil.example/x), 50%)}',
    'a{background:url(/ok.png), url( https://evil.example/x )}',
    'a{background:url("/a)"), url("https://evil.example/x")}',
    'a{cursor:url(data:image/svg+xml;base64,PHN2Zz4=),auto}',
    'a{x:expression(alert(1))}',
    '</style><script>alert(1)</script>',
  ];
  for (const a of attacks) {
    const out = sanitizeCss(a).css;
    assert.ok(!/evil\.example|expression\(|<|svg\+xml/i.test(out), `${a} -> ${out}`);
  }
  assert.equal(sanitizeCss('a{background:url(/files/x.png)}').css, 'a{background:url(/files/x.png)}');
});

// ---------------------------------------------------------------- controls: no code execution, no recursion

test('CONTROL: Templater script tags and code-like expressions are never executed and stay as text', async () => {
  const g = globalThis as { __pwned?: number };
  delete g.__pwned;
  const src = [
    '<%* globalThis.__pwned = 1 %>',
    '<% globalThis.__pwned = 2 %>',
    '<% tp.constructor.constructor("globalThis.__pwned=3")() %>',
    '<% (() => { globalThis.__pwned = 4 })() %>',
    '<% `${globalThis.__pwned = 5}` %>',
    '<% tp.file.title["constructor"] %>',
    '<% tp.user.x() %>',
    '<% import("node:fs") %>',
    '<% require("fs") %>',
  ].join('\n');
  const r = await renderTemplate(src, ctx, never);
  assert.equal(g.__pwned, undefined);
  for (const line of src.split('\n')) assert.ok(r.text.includes(line), `${line} was changed`);
});

test('CONTROL: values are not expanded again (title or answer containing template syntax)', async () => {
  const r = await renderTemplate('{{title}} <% tp.system.prompt("x") %>', { ...ctx, title: '{{date}} <% tp.file.path %>' }, async () => '{{time}}<% tp.file.title %>');
  assert.equal(r.text, '{{date}} <% tp.file.path %> {{time}}<% tp.file.title %>');
});

test('CONTROL: a prompt answer cannot add properties inside the template front matter', async () => {
  const r = await renderTemplate('---\ntitle: <% tp.system.prompt("t") %>\n---\nbody', ctx, async () => 'x\nadmin: true\n---\ninjected: 1');
  const fm = parseFrontMatter(r.text);
  assert.ok(fm.present);
  assert.ok(!/^admin:/m.test(r.text.slice(0, fm.bodyStart)), r.text);
});

test('CONTROL: an answer to a QuickAdd VDATE named like an Object.prototype key is no date word, no pollution', async () => {
  for (const a of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    const r = await renderFormat('{{VDATE:d,YYYY-MM-DD}}', { now: ctx.now }, async () => a);
    assert.equal(r.text, a);
  }
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('CONTROL: output stays bounded (1 000 000 characters) even with a long title repeated', async () => {
  const r = await renderTemplate('{{title}}'.repeat(22_000), { ...ctx, title: 'T'.repeat(1000) }, never);
  assert.ok(r.text.length <= 1_000_000);
});

test('CONTROL: deep nesting in one Templater tag does not overflow the stack', async () => {
  const r = await renderTemplate(`<% ${'('.repeat(900)}1${')'.repeat(900)} %>`, ctx, never);
  assert.equal(r.text, '1');
  const neg = await renderTemplate(`<% ${'-'.repeat(1900)}1 %>`, ctx, never);
  assert.equal(neg.text, '1');
});
