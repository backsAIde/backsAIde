import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Budget, DEFAULT_BUDGET, LimitError, docsFromTexts, inlineFields, makeHost, parseBase, parseDql, parseExpr, parseFrontMatter, parseTasksQuery, runBase, runDql,
  setNoteProperty, toCsv, type BaseResult,
} from '../src/index.js';

/**
 * Independent review 6.7c (Bases, Dataview, Tasks). Tests named R67C-n fail on the reviewed commit (fe69509) because of
 * the finding named in them; tests named "control" pass and document attacks that are blocked.
 */

const ms = (fn: () => unknown): number => {
  const t0 = Date.now();
  try {
    fn();
  } catch {
    // only the time counts here
  }
  return Date.now() - t0;
};

// ---------------------------------------------------------------- R67C-1: YAML key scan is quadratic

test('R67C-1: a base whose line is "a", 25 000 spaces, "b" parses in well under the 1.5 s evaluation limit', () => {
  // yaml.ts keyOf(): /^([^#]*?)\s*:(\s|$)/ — the lazy [^#]*? and \s* both take the spaces, so a line without a colon is
  // tried in O(n^2). parseBase runs before any budget step and cannot be interrupted: 80 000 spaces took 34 s here,
  // 256 KB (the allowed size) takes minutes, with the whole server blocked. Anyone who may read a vault can send it
  // (POST /base {source}, MCP base_query {base}) or store it as a .base file every viewer opens.
  const src = `a${' '.repeat(25_000)}b`;
  const t = ms(() => parseBase(src));
  assert.ok(t < 500, `parseBase took ${t} ms`);
});

// ---------------------------------------------------------------- R67C-2: inline field scan

test('R67C-2: inline fields of a 150 KB note are read in well under the 1.5 s evaluation limit', () => {
  // host.ts inlineFields(): /[[(]([…]{0,99}?)::\s*([^\])]{0,500})[\])]/gu — \s* and [^\])]{0,500} overlap on spaces,
  // so every "[a::" followed by 500 spaces and no closing bracket costs ~250 000 backtracking steps. A note of a writer
  // (6 MB allowed) blocks the server for over a minute on the first DQL query after each save (run by anybody).
  const line = `[a:: ${' '.repeat(495)}`.repeat(300);
  assert.equal(line.length, 150_000);
  const t = ms(() => inlineFields(line));
  assert.ok(t < 300, `inlineFields took ${t} ms`);
});

// ---------------------------------------------------------------- R67C-3: answer size not bounded by the budget

function totalText(r: BaseResult): number {
  let n = 0;
  for (const row of r.rows) for (const c of row.cells) n += c.text.length;
  return n;
}

test('R67C-3: 100 columns of one 99 000-character formula over 20 rows make an answer far beyond the memory budget', () => {
  // The memory budget counts what formulas create (once per row, memo), but every shown column copies the cell text
  // again (up to CELL_TEXT = 100 000 characters per cell) and nothing bounds the sum: 20 rows x 100 columns x 99 000 =
  // 198 million characters here, without any LimitError. On the server JSON.stringify / toCsv / toMarkdown then build
  // it outside metered() (no time budget either): with a few hundred rows the answer exceeds V8's string limit, and a
  // handful of parallel requests by one reader exhausts the heap.
  const order = Array.from({ length: 100 }, () => 'formula.big').join(', ');
  const src = `formulas:\n  big: '"x".repeat(99000)'\nviews:\n  - type: table\n    order: [${order}]\n`;
  const docs = docsFromTexts(Array.from({ length: 20 }, (_, i) => ({ path: `n${i}.md`, content: 'x' })));
  let total = 0;
  try {
    total = totalText(runBase(parseBase(src), makeHost(docs), { budget: new Budget() }));
  } catch (e) {
    if (!(e instanceof LimitError)) throw e;
  }
  assert.ok(total <= DEFAULT_BUDGET.memory, `the answer holds ${total} characters, the memory budget is ${DEFAULT_BUDGET.memory}`);
});

test('R67C-3 (DQL): `this` properties cost nothing in the budget and repeat in every column of every row', () => {
  // DQL computes the cells of all rows (the server cuts to maxRows only afterwards); a TABLE of 780 columns `this.big`
  // reads the property without any allocation counted.
  const big = 'y'.repeat(99_000);
  const docs = docsFromTexts([
    { path: 'self.md', content: `---\nbig: ${big}\n---\n` },
    ...Array.from({ length: 5 }, (_, i) => ({ path: `n${i}.md`, content: 'x' })),
  ]);
  const q = `TABLE WITHOUT ID ${Array.from({ length: 780 }, () => 'this.big').join(', ')}`;
  assert.ok(q.length <= 8000);
  let total = 0;
  try {
    const r = runDql(parseDql(q), makeHost(docs, { thisPath: 'self.md' }), new Budget());
    if (r.kind !== 'task') total = totalText(r.result);
  } catch (e) {
    if (!(e instanceof LimitError)) throw e;
  }
  assert.ok(total <= DEFAULT_BUDGET.memory, `the answer holds ${total} characters, the memory budget is ${DEFAULT_BUDGET.memory}`);
});

// ---------------------------------------------------------------- R67C-4: max()/min()/hasTag() flatten uncounted

test('R67C-4: file.hasTag() over 100 references to one 100 000-item list handles 10 million items outside the budget', () => {
  // evaluate.ts fileMethod('hasTag'): all().flatMap(...).map(toText…) and call('max'|'min'): args.map(evaluate).flat()
  // copy every item of every argument; neither copy is counted by Budget.alloc and no step is counted per item, so
  // references to one memoized list multiply into hundreds of MB and seconds of CPU that neither the memory nor the
  // step/time limit sees (max() with 300 such arguments materializes 30 M items, then dies in the spread with a
  // RangeError). With a 5 MB budget the 2.6 MB list itself passes; the 10 M-item copies must not.
  const args = Array.from({ length: 100 }, () => 'formula.l').join(', ');
  const src = `formulas:\n  l: '"x".repeat(99999).split("").map(index)'\n  m: 'file.hasTag(${args})'\nviews:\n  - type: table\n    order: [formula.m]\n`;
  const budget = new Budget({ ...DEFAULT_BUDGET, memory: 5_000_000, timeMs: 120_000 });
  let shown = '';
  const t0 = Date.now();
  try {
    const r = runBase(parseBase(src), makeHost(docsFromTexts([{ path: 'a.md', content: 'x' }])), { budget });
    const c = r.rows[0]?.cells[0];
    shown = c?.t === 'error' ? 'error' : (c?.text ?? '');
  } catch (e) {
    if (!(e instanceof LimitError)) throw e;
    shown = 'limit';
  }
  const took = Date.now() - t0;
  assert.ok(shown === 'error' || shown === 'limit', `hasTag() returned "${shown}" after ${took} ms; the budget saw ${budget.used.memory} units of memory and ${budget.used.steps} steps`);
});

// ---------------------------------------------------------------- R67C-6: U+2028 in an edited property

test('R67C-6: setting a property to text with U+2028 (pasted from a PDF or Word) makes the whole front matter unreadable', () => {
  // edit.ts yamlScalar() replaces only CR/LF; JSON.stringify keeps U+2028/U+2029 raw, and frontmatter.ts then refuses
  // the block (ok: false): every property of the note (here "status") disappears from bases, search and the index, and
  // the next POST /property answers "the properties of this note cannot be read".
  const next = setNoteProperty('---\ntitle: a\nstatus: open\n---\nbody\n', 'title', 'x y');
  assert.ok(next !== null);
  const fm = parseFrontMatter(next);
  assert.ok(fm.ok, `front matter after the edit: ${JSON.stringify(next)}`);
  assert.equal(fm.properties.status, 'open');
});

// ---------------------------------------------------------------- R67C-5: CSV formula injection with ';'

test('R67C-5: a CSV cell "Bericht;=HYPERLINK(…)" is not neutralized for spreadsheets that split at ";" (German Excel)', () => {
  // toCsv() quotes only cells with `,` `"` CR LF and checks only the first character. Excel in a German locale opens
  // .csv files with ";" as the separator: the cell splits and "=HYPERLINK(…)" becomes a live formula.
  const r: BaseResult = {
    views: [{ name: 'T', type: 'table' }],
    view: { index: 0, name: 'T', type: 'table', options: {}, groupBy: null, sort: [], limit: null, summaries: {} },
    columns: [{ id: 'title', label: 'title', kind: 'note' }],
    rows: [{ path: 'a.md', cells: [{ t: 'text', text: 'Bericht;=HYPERLINK(A1;A2)' }], props: {} }],
    groups: null,
    summaries: null,
    total: 1,
    errors: [],
  };
  const line = toCsv(r).split('\r\n')[1] ?? '';
  const quoted = line.startsWith('"') && line.endsWith('"');
  assert.ok(quoted || !/;\s*[=+\-@]/.test(line), `CSV line: ${line}`);
});

// ---------------------------------------------------------------- controls (pass)

test('control: the own regex engine stays linear and inside the step budget for classic ReDoS patterns', () => {
  const budget = new Budget({ ...DEFAULT_BUDGET, steps: 2_000_000 });
  for (const pat of ['/(a+)+$/', '/(a|aa)*b/', '/(a*)*b/', '/(?:a?){30}a{30}/']) {
    const src = `formulas:\n  f: '${pat}.matches("${'a'.repeat(3000)}!")'\nviews:\n  - type: table\n    order: [formula.f]\n`;
    const t = ms(() => runBase(parseBase(src), makeHost(docsFromTexts([{ path: 'a.md', content: 'x' }])), { budget: new Budget({ ...DEFAULT_BUDGET, steps: 5_000_000 }) }));
    assert.ok(t < 1500, `${pat}: ${t} ms`);
  }
  void budget;
});

test('control: no code execution or prototype access from formulas', () => {
  const docs = docsFromTexts([{ path: 'a.md', content: '---\n__proto__: x\nconstructor: y\n---\n' }]);
  for (const f of ['constructor', 'this.constructor', 'file.constructor', '"".constructor', '[].constructor', 'note.__proto__', 'file.properties.__proto__', 'eval("1")', 'Function("return 1")', 'globalThis', 'process']) {
    const src = `formulas:\n  f: '${f}'\nviews:\n  - type: table\n    order: [formula.f]\n`;
    const r = runBase(parseBase(src), makeHost(docs), { budget: new Budget() });
    const c = r.rows[0]?.cells[0];
    assert.ok(c, f);
    assert.ok(!/\[native code\]|\[object Object\]|^function|^class /i.test(c.text), `${f} -> ${c.text}`);
  }
  // YAML keys like __proto__ are plain keys.
  const spec = parseBase('formulas:\n  __proto__: "1"\n  constructor: "2"\nviews:\n  - type: table\n    order: [formula.__proto__]\n');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(spec.formulas.size, 2);
});

test('control: deep nesting gives a clean error, never a crash', () => {
  assert.throws(() => parseExpr('('.repeat(5000) + '1' + ')'.repeat(5000)));
  assert.throws(() => parseTasksQuery('('.repeat(3000) + 'done' + ')'.repeat(3000), Date.now()), (e: unknown) => e instanceof Error);
});

test('control: property edits cannot inject YAML (newlines, ---, quotes, key look-alikes)', () => {
  const base = '---\ntitle: a\n---\nbody\n';
  for (const v of ['x\n---\nevil: 1', 'x\r\nevil: 1', '"quoted"', "it's", '---', '- item', 'a: b', 'x # c', '[a, b]', '{a: 1}', '&anchor', '*alias', '!!js/function', 'yes', '1e5']) {
    const next = setNoteProperty(base, 'title', v);
    assert.ok(next !== null, v);
    const fm = parseFrontMatter(next);
    assert.ok(fm.ok, `${JSON.stringify(v)} -> ${next}`);
    assert.deepEqual(Object.keys(fm.properties).sort(), ['title'], `${JSON.stringify(v)} -> ${next}`);
    assert.ok(next.endsWith('---\nbody\n'), next);
  }
  assert.equal(setNoteProperty(base, 'a\nb', 'x'), null);
  assert.equal(setNoteProperty(base, '__proto__', 'x')?.includes('__proto__: x'), true);
  assert.equal(({} as Record<string, unknown>).x, undefined);
});
