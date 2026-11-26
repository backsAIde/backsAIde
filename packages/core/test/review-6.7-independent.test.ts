import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Budget, LimitError, BaseError, docsFromTexts, makeHost, parseBase, parseDql, parseFrontMatter, runBase, setNoteProperty } from '../src/index.js';

/**
 * Independent review of 6.7 (Bases). Every test here fails on the reviewed commit because of the finding named in it.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** One formula over one note, the cell text (or "ERR:" + message). */
function cell(formula: string): string {
  const src = `formulas:\n  f: '${formula.replace(/'/g, "''")}'\nviews:\n  - type: table\n    order: [formula.f]\n`;
  const r = runBase(parseBase(src), makeHost(docsFromTexts([{ path: 'a.md', content: 'x' }])), { budget: new Budget() });
  const c = r.rows[0]?.cells[0];
  return c?.t === 'error' ? `ERR:${c.text}` : (c?.text ?? '');
}

// ---------------------------------------------------------------- R67-1: YAML parser super-linear time, outside the budget

test('R67-1: a 24 KB base with a multi-line flow list parses in well under the 1.5 s evaluation limit', () => {
  // A list written over many lines ("filters: [" ... "]"): gatherFlow/inlineValue re-scan the whole text with balanced()
  // and rebuild it for every further line, O(n^2) in characters. parseBase runs before any Budget check, so neither the
  // time nor the step limit applies; on the server the event loop is blocked for everybody (256 KB: minutes).
  const src = 'filters: [\n' + 'a,\n'.repeat(8000) + ']\n';
  const t0 = Date.now();
  try {
    parseBase(src);
  } catch {
    // An error is fine; only the time counts.
  }
  const ms = Date.now() - t0;
  assert.ok(ms < 1000, `parseBase took ${ms} ms for ${src.length} characters`);
});

test('R67-1: a multi-line quoted scalar parses in linear time too', () => {
  const src = 'filters: "\n' + 'a\n'.repeat(14_000) + '"\n';
  const t0 = Date.now();
  try {
    parseBase(src);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;
  assert.ok(ms < 1000, `parseBase took ${ms} ms for ${src.length} characters`);
});

// ---------------------------------------------------------------- R67-2: DQL clause regexes backtrack catastrophically

test('R67-2: parseDql of a 4.8 KB query returns quickly (no catastrophic backtracking in the "AS" column regex)', () => {
  // dataview.ts parseDql: /^([\s\S]+?)\s+AS\s+(...|([\p{L}\p{N}_ -]+))\s*$/iu on each TABLE column is a V8 (backtracking)
  // regex; " AS     " repeated makes it roughly cubic. 8000 characters (the REST limit) take ~20 s on one core, outside
  // the evaluation budget.
  const q = 'TABLE x' + ' AS     '.repeat(600) + '!';
  const t0 = Date.now();
  try {
    parseDql(q);
  } catch {
    // ignore
  }
  const ms = Date.now() - t0;
  assert.ok(ms < 1000, `parseDql took ${ms} ms for ${q.length} characters`);
});

// ---------------------------------------------------------------- R67-3: memory limit bypass, process out of memory

/**
 * Runs one formula with the default budget (memory: 64 MB of counted text and list items) in a child process with a
 * V8 heap of 384 MB, six times the budget. The budget must stop the formula (LimitError or a cell error) and the process
 * must stay well below that heap. On the reviewed code the child dies with "JavaScript heap out of memory" or peaks far
 * above the budget, because copies and joined/expanded strings are built before (or without) Budget.alloc.
 */
function runChild(formulas: Record<string, string>, show: string): { status: number | null; out: string; maxRssMb: number } {
  const lines = Object.entries(formulas).map(([k, v]) => `  ${k}: '${v.replace(/'/g, "''")}'`).join('\n');
  const src = `formulas:\n${lines}\nviews:\n  - type: table\n    order: [formula.${show}]\n`;
  const script = `
    import { Budget, docsFromTexts, makeHost, parseBase, runBase } from './packages/core/src/index.js';
    let what = 'ok';
    try {
      const r = runBase(parseBase(${JSON.stringify(src)}), makeHost(docsFromTexts([{ path: 'a.md', content: 'x' }])), { budget: new Budget() });
      what = JSON.stringify(r.rows[0]?.cells[0]).slice(0, 120);
    } catch (e) { what = 'thrown ' + (e && e.name) + ': ' + (e && e.message); }
    console.log('RESULT ' + what + ' MAXRSS ' + Math.round(process.resourceUsage().maxRSS / 1024));
  `;
  const r = spawnSync(process.execPath, ['--max-old-space-size=384', '--import', './scripts/test-register.mjs', '--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8', timeout: 180_000 });
  const out = `${r.stdout}\n${r.stderr}`;
  const m = /MAXRSS (\d+)/.exec(out);
  return { status: r.status, out: /FATAL.*/.exec(out)?.[0] ?? out.slice(0, 600), maxRssMb: m ? Number(m[1]) : Infinity };
}

const BIG = { S: '"x".repeat(1000000)', L: '"x".repeat(100000).split("")' };

test('R67-3: list copies (reverse/slice) inside map are counted against the memory budget', () => {
  const r = runChild({ ...BIG, f: 'formula.L.map(formula.L.reverse()).length' }, 'f');
  assert.equal(r.status, 0, `child crashed: ${r.out}`);
  assert.ok(r.maxRssMb < 384, `peak RSS ${r.maxRssMb} MB with a 64 MB budget: ${r.out}`);
});

test('R67-3: new strings from upper()/lower()/trim() inside map are counted against the memory budget', () => {
  const r = runChild({ ...BIG, f: 'formula.L.map(formula.S.upper()).length' }, 'f');
  assert.equal(r.status, 0, `child crashed: ${r.out}`);
  assert.ok(r.maxRssMb < 384, `peak RSS ${r.maxRssMb} MB with a 64 MB budget: ${r.out}`);
});

test('R67-3: a regex replacement with $` is expanded only within the memory budget', () => {
  // 20 000 times "$`" against a 20 000-character prefix: a 400 MB string, built before this.text() checks it.
  const r = runChild({ f: '"x".repeat(20000).replace(/$/, "$`".repeat(20000)).length' }, 'f');
  assert.equal(r.status, 0, `child crashed: ${r.out}`);
  assert.ok(r.maxRssMb < 384, `peak RSS ${r.maxRssMb} MB with a 64 MB budget: ${r.out}`);
});

test('R67-3: list.join() of a repeated big text is refused before the text is built', () => {
  // 450 references to one 1 MB text cost 450 counted list items; join() then builds 450 MB before alloc() refuses it.
  const r = runChild({ big: '"z".repeat(1000000)', f: '"a".repeat(450).split("").map(formula.big).join("").length' }, 'f');
  assert.equal(r.status, 0, `child crashed: ${r.out}`);
  assert.ok(r.maxRssMb < 384, `peak RSS ${r.maxRssMb} MB with a 64 MB budget: ${r.out}`);
});

// ---------------------------------------------------------------- R67-4: stack overflow escapes as an unhandled RangeError

test('R67-4: a long chain of formulas ends in a clean error, not in an unhandled RangeError', () => {
  // 200 formulas (the allowed maximum), each nested 20 deep and referring to the next one: the recursive interpreter
  // overflows the stack; RangeError is neither EvalError nor LimitError, so runBase throws it and the server answers 500
  // (MCP: an internal error) instead of a cell error or base_too_large.
  const lines: string[] = [];
  for (let i = 0; i < 200; i++) {
    let e = i === 199 ? '1' : `formula.f${i + 1}`;
    for (let k = 0; k < 20; k++) e = `if(true, ${e})`;
    lines.push(`  f${i}: '${e}'`);
  }
  const src = `formulas:\n${lines.join('\n')}\nviews:\n  - type: table\n    order: [formula.f0]\n`;
  let thrown: unknown = null;
  try {
    runBase(parseBase(src), makeHost(docsFromTexts([{ path: 'a.md', content: 'x' }])), { budget: new Budget() });
  } catch (e) {
    thrown = e;
  }
  assert.ok(thrown === null || thrown instanceof LimitError || thrown instanceof BaseError, `unexpected ${String(thrown)}`);
});

// ---------------------------------------------------------------- R67-5: inline edit changes the type of a text value

test('R67-5: a text typed into a table cell ("1e5", "1.") stays text in the note', () => {
  for (const v of ['1e5', '1E3', '1.']) {
    const next = setNoteProperty('---\na: 1\n---\nbody\n', 'code', v);
    assert.ok(next !== null);
    assert.equal(parseFrontMatter(next).properties.code, v, `wrote ${JSON.stringify(next.split('\n')[2])}`);
  }
});

// ---------------------------------------------------------------- R67-6: regex engine differs from JavaScript without an error

test('R67-6: the linear regex engine gives JavaScript\'s results or an error', () => {
  // Captures inside a quantified group are reset on every iteration in JavaScript.
  assert.equal(cell('"ab".replace(/(?:(a)|b)+/, "[$1]")'), 'ab'.replace(/(?:(a)|b)+/, '[$1]'));
  // Case-insensitive matching without "u" uses toUpperCase only: KELVIN SIGN does not match "k", dotless i not "I".
  assert.equal(cell('"k".replace(/\\u212A/i, "x")'), 'k'.replace(/\u212A/i, 'x'));
  assert.equal(cell('"I".replace(/\\u0131/i, "x")'), 'I'.replace(/\u0131/i, 'x'));
  // With "u", simple case folding: LONG S matches "s" and \w.
  assert.equal(cell('"\\u017F".replace(/s/iu, "x")'), '\u017F'.replace(/s/iu, 'x'));
  // "x{2}{2}" is a SyntaxError in JavaScript ("Nothing to repeat"), here silently another pattern.
  assert.match(cell('/x{2}{2}/.matches("xxxx")'), /^ERR:/);
});
