import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { insertCapture, parseFrontMatter, renderFormat, renderTemplate, type Ask, type TemplateContext } from '../src/index.js';

/**
 * Independent review of 6.6 (templates, Templater subset, QuickAdd format, dates). Attack tests assert the SECURE
 * behaviour: those marked FINDING fail on the reviewed code; CONTROL tests are attacks that held.
 */

const ctx = (over: Partial<TemplateContext> = {}): TemplateContext => ({ title: 'Notiz', path: 'Ordner/Notiz.md', now: new Date(2026, 10, 19, 10, 30), ...over });
const answer = (a: string | null): Ask => async () => a;

/** Runs a snippet in a child process with a hard time limit, so a catastrophic case cannot hang the test runner. */
function runsWithin(ms: number, code: string): { done: boolean; ms: number } {
  const t = Date.now();
  const src = fileURLToPath(new URL('../src/index.ts', import.meta.url)).replace(/\\/g, '/');
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `const m = await import(${JSON.stringify(`file:///${src.replace(/^\//, '')}`)});\n${code}`], { timeout: ms, encoding: 'utf8' });
  return { done: r.status === 0 && !r.error, ms: Date.now() - t };
}

// ---------------------------------------------------------------- FINDINGS

test('R66-1 FINDING: a shared template cannot freeze the page through tp.date.now reference parsing (ReDoS in parseDate)', () => {
  // A co-member writes this into a note of the template folder; every member who applies the template (Templater is on by
  // default) runs parseDate(reference, refFmt) with both strings chosen by the attacker. `x` is \d{1,15} per token.
  const tpl = `<% tp.date.now("YYYY", 0, "${'1'.repeat(60)}a", "${'x'.repeat(30)}") %>`;
  const r = runsWithin(8000, `const out = await m.renderTemplate(${JSON.stringify(tpl)}, { title: 't', path: 't.md', now: new Date() }, async () => null); if (!out) process.exit(1);`);
  assert.ok(r.done, `renderTemplate did not finish within 8 s (catastrophic backtracking in parseDate), ran ${r.ms} ms`);
});

test('R66-1b FINDING: parseDate itself stays linear for ambiguous formats', () => {
  const r = runsWithin(8000, `m.parseDate('${'1'.repeat(60)}a', '${'x'.repeat(30)}');`);
  assert.ok(r.done, `parseDate did not finish within 8 s, ran ${r.ms} ms`);
});

test('R66-2 FINDING: whitespace control <%_ does not take quadratic time on long whitespace runs', async () => {
  // out.replace(/\\s+$/, '') on a 60k-space run that does not end the text is O(n^2) in V8.
  const src = `${' '.repeat(60_000)}x<%_ "a" %>`;
  const t = Date.now();
  const r = await renderTemplate(src, ctx(), answer(''));
  const ms = Date.now() - t;
  assert.equal(r.text, `${' '.repeat(60_000)}xa`);
  assert.ok(ms < 1000, `rendering took ${ms} ms (a template of 200k characters takes minutes)`);
});

test('R66-3 FINDING: a (multi-line) prompt answer cannot create front matter / inject properties', async () => {
  const r = await renderTemplate("<% tp.system.prompt('Text', '', false, true) %>\nBody", ctx(), answer('---\ncssclasses: evil\npublish: true\n---'));
  const fm = parseFrontMatter(r.text);
  assert.equal(fm.present, false, `answer became front matter: ${JSON.stringify(fm.properties)}`);
});

test('R66-3b FINDING: a captured / shared text put at the top of a note without properties does not become properties', () => {
  const out = insertCapture('Body\n', '---\ncssclasses: evil\n---', 'top');
  assert.equal(parseFrontMatter(out).present, false, `captured text became front matter in: ${JSON.stringify(out)}`);
});

test('R66-4 FINDING: VDATE answers that are Object.prototype keys are no dates (no "Invalid date" in the note)', async () => {
  for (const a of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    const r = await renderFormat('{{VDATE:due,YYYY-MM-DD}}', { now: new Date(2026, 10, 19) }, answer(a));
    assert.notEqual(r.text, 'Invalid date', `answer "${a}" was taken as a date word`);
  }
});

// ---------------------------------------------------------------- CONTROLS (attacks that held)

test('CONTROL: the child-process harness itself finishes for a normal date (so R66-1 timeouts are real)', () => {
  const r = runsWithin(8000, `if (!m.parseDate('2026-11-19', 'YYYY-MM-DD')) process.exit(1); const o = await m.renderTemplate('<% tp.date.now("YYYY", 0, "2026-11-19", "YYYY-MM-DD") %>', { title: 't', path: 't.md', now: new Date() }, async () => null); if (o.text !== '2026') process.exit(1);`);
  assert.ok(r.done, `harness failed (${r.ms} ms)`);
});

test('CONTROL: titles, answers and shared values are never expanded again (no recursive expansion)', async () => {
  const evilTitle = '{{date}} <% tp.system.prompt("x") %> {{VALUE}}';
  let asked = 0;
  const ask: Ask = async () => {
    asked++;
    return '{{time}} <% tp.file.path %>';
  };
  const r = await renderTemplate('{{title}}|<% tp.file.title %>|<% tp.system.prompt("q") %>', ctx({ title: evilTitle }), ask);
  assert.equal(r.text, `${evilTitle}|${evilTitle}|{{time}} <% tp.file.path %>`);
  assert.equal(asked, 1);
  const f = await renderFormat('{{VALUE}}|{{TITLE}}', { now: new Date(), value: '{{DATE}}{{VALUE:x}}', title: '{{TIME}}' }, answer('nope'));
  assert.equal(f.text, '{{DATE}}{{VALUE:x}}|{{TIME}}');
});

test('CONTROL: interpreter escapes stay literal text (constructor, __proto__, Function, globals, template literals)', async () => {
  const tags = [
    '<% tp.constructor.constructor("return process")() %>',
    '<% "a".constructor %>',
    '<% tp.file.title.constructor %>',
    '<% tp["constructor"] %>',
    '<% __proto__ %>',
    '<% globalThis.process.exit(1) %>',
    '<% `${process.exit(1)}` %>',
    '<%* process.exit(1) %>',
    '<% tp.file.include("[[Geheim]]") %>',
    '<% tp.user.x() %>',
    '<% (x => 1)() %>',
    '<% tp.date.now.call(null) %>',
    '<% tp.system.prompt.apply(null, []) %>',
  ];
  for (const tag of tags) {
    const r = await renderTemplate(tag, ctx(), answer('x'));
    assert.equal(r.text, tag, tag);
    assert.ok(r.warnings.length >= 1, tag);
  }
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('CONTROL: answers inside the template front matter cannot add properties', async () => {
  const r = await renderTemplate('---\ntitle: <% tp.system.prompt("t", "", false, true) %>\ntags: [a]\n---\nBody', ctx(), answer('x\nevil: 1\r\nmore: 2'));
  const fm = parseFrontMatter(r.text);
  assert.ok(fm.present && fm.ok);
  assert.deepEqual(Object.keys(fm.properties).sort(), ['tags', 'title']);
});

test('CONTROL: core date offsets and huge Templater offsets do not crash or hang', async () => {
  const r = await renderTemplate('{{date+999999y:YYYY}} <% tp.date.now("YYYY", 999999999) %> <% tp.date.now("YYYY", "P999999999Y") %>', ctx(), answer(''));
  assert.equal(typeof r.text, 'string');
});
