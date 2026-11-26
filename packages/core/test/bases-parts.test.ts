import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ExprError, LinearRegExp, RegexError, YamlError, parseExpr, parseYaml } from '../src/index.js';

/** Parts of Bases (6.7): the linear regex engine against JavaScript's, the YAML reader, the expression parser. */

const meter = { step: (): void => undefined };

test('regex: same matches, replacements and splits as JavaScript on a fixed set', () => {
  const cases: [string, string, string][] = [
    ['a+b', '', 'xaaab'], ['(\\w+) (\\w+)', '', 'John Smith'], ['^\\d{4}-\\d{2}-\\d{2}$', '', '2024-01-02'], ['(a|ab)(c|bcd)(d*)', '', 'abcd'],
    ['a*?', 'g', 'aaa'], [',', 'g', 'a,b,,c'], ['\\b\\w', 'g', 'hello world'], ['x', 'i', 'aXbx'], ['[^a-c]+', 'g', 'abcdefabc'], ['(?:ab)+', '', 'xababab'],
    ['(?<y>\\d{4})', '', 'in 2024'], ['^b', 'm', 'a\nb'], ['a.c', 's', 'a\nc'], ['a{2,3}', 'g', 'aaaaaaa'], ['a{2,}?', '', 'aaaa'], ['', 'g', 'abc'],
    ['\\s+', 'g', ' a  b\tc '], ['[\\d.]+', 'g', 'v1.2 and 3'], ['\\u00e4', 'i', 'Ä'], ['(a)|(b)', 'g', 'ab'], ['[a-z]', 'gi', 'AbC'], ['\\.', 'g', 'a.b.c'],
  ];
  for (const [p, f, s] of cases) {
    const mine = new LinearRegExp(p, f);
    const js = new RegExp(p, f);
    const m = mine.exec(s, 0, meter);
    const j = new RegExp(p, f.replace('g', '')).exec(s);
    assert.equal(m ? s.slice(m.index, m.end) : null, j ? j[0] : null, `match ${p}`);
    assert.equal(mine.replace(s, '<$&|$1>', meter), s.replace(js, '<$&|$1>'), `replace ${p}`);
    assert.deepEqual(mine.split(s, 100, meter), s.split(new RegExp(p, f)).map((x) => x ?? ''), `split ${p}`);
  }
});

test('regex: random differential test against JavaScript (simple patterns, no catastrophic cases)', () => {
  let seed = 7;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const atoms = ['a', 'b', '.', '[ab]', '[^a]', '\\d', '\\w', '(a|b)', '(?:ab)', 'x'];
  const quants = ['', '', '*', '+', '?', '{1,2}', '*?', '+?'];
  for (let i = 0; i < 2000; i++) {
    let p = '';
    for (let k = 0; k < 1 + rnd(4); k++) p += (atoms[rnd(atoms.length)] ?? '') + (quants[rnd(quants.length)] ?? '');
    if (rnd(5) === 0) p = `^${p}`;
    if (rnd(5) === 0) p += '$';
    let s = '';
    for (let k = 0; k < rnd(12); k++) s += 'ab1x '[rnd(5)];
    const j = new RegExp(p).exec(s);
    const m = new LinearRegExp(p, '').exec(s, 0, meter);
    assert.equal(m ? `${m.index}:${s.slice(m.index, m.end)}` : null, j ? `${j.index}:${j[0]}` : null, `/${p}/ on ${JSON.stringify(s)}`);
  }
});

test('regex: unsupported features are errors, not silent differences', () => {
  for (const p of ['(a)\\1', '(?=a)', '(?!a)', '(?<=a)b', '(?<!a)b', '\\k<x>(?<x>a)']) assert.throws(() => new LinearRegExp(p, ''), RegexError, p);
  assert.throws(() => new LinearRegExp('a', 'y'), RegexError);
  assert.throws(() => new LinearRegExp('a{1001}', ''), RegexError);
  assert.throws(() => new LinearRegExp('x'.repeat(501), ''), RegexError);
});

test('regex: exponential patterns of ReDoS lists take linear time', () => {
  for (const p of ['^(a+)+$', '(a|aa)+$', '(.*a){12}', '^(\\w+\\s?)*$', '(a|a?)+b']) {
    const t0 = Date.now();
    new LinearRegExp(p, '').test(`${'a'.repeat(3000)}!`, meter);
    assert.ok(Date.now() - t0 < 1500, `${p} took ${Date.now() - t0} ms`);
  }
});

test('yaml: the block and flow forms of .base files', () => {
  const v = parseYaml(`# comment
filters:
  or:
    - file.hasTag("tag")
    - and:
        - file.hasTag("book")
        - 'status != "done"'
formulas:
  a: 'if(x, "y")'
  b: "(price / age).toFixed(2)"
  c: >
    folded
    text
  d: |
    line 1
    line 2
views:
  - type: table
    name: "My table"
    limit: 10
    order: [file.name, "note.age", 'x']
    groupBy: { property: note.age, direction: DESC }
    groupOrder:
      - Planned
      - null
`);
  assert.deepEqual(JSON.parse(JSON.stringify(v)), {
    filters: { or: ['file.hasTag("tag")', { and: ['file.hasTag("book")', 'status != "done"'] }] },
    formulas: { a: 'if(x, "y")', b: '(price / age).toFixed(2)', c: 'folded text\n', d: 'line 1\nline 2\n' },
    views: [{ type: 'table', name: 'My table', limit: 10, order: ['file.name', 'note.age', 'x'], groupBy: { property: 'note.age', direction: 'DESC' }, groupOrder: ['Planned', null] }],
  });
});

test('yaml: anchors, aliases, tags, duplicate keys, tabs and bombs are refused', () => {
  for (const s of ['a: &x 1\nb: *x\n', 'a: !!str 1\n', 'a: 1\na: 2\n', 'a:\n\t- 1\n', `a: ${'['.repeat(100)}${']'.repeat(100)}\n`]) assert.throws(() => parseYaml(s), YamlError, s);
  const big = `l:\n${'  - x\n'.repeat(30_000)}`;
  assert.throws(() => parseYaml(big), YamlError);
  const proto = parseYaml('__proto__: 1\nconstructor: 2\n') as Record<string, unknown>;
  assert.equal(Object.getPrototypeOf(proto), null);
  assert.equal(proto.__proto__, 1);
});

test('expressions: precedence, errors with positions, depth limit', () => {
  assert.deepEqual(parseExpr('a || b && c'), { t: 'bin', op: '||', a: { t: 'id', name: 'a' }, b: { t: 'bin', op: '&&', a: { t: 'id', name: 'b' }, b: { t: 'id', name: 'c' } } });
  assert.deepEqual(parseExpr('1 + 2 * 3'), { t: 'bin', op: '+', a: { t: 'lit', v: 1 }, b: { t: 'bin', op: '*', a: { t: 'lit', v: 2 }, b: { t: 'lit', v: 3 } } });
  assert.throws(() => parseExpr('a ='), ExprError);
  assert.throws(() => parseExpr('(a'), ExprError);
  assert.throws(() => parseExpr(`${'('.repeat(200)}1${')'.repeat(200)}`), ExprError);
  assert.throws(() => parseExpr('"unterminated'), ExprError);
  assert.deepEqual(parseExpr('status = "x" and y', { dql: true }), { t: 'bin', op: '&&', a: { t: 'bin', op: '==', a: { t: 'id', name: 'status' }, b: { t: 'lit', v: 'x' } }, b: { t: 'id', name: 'y' } });
});

test('no dynamic code in the Bases engine (no eval, Function, vm, import())', () => {
  const dir = join(import.meta.dirname, '../src/query/bases');
  for (const f of readdirSync(dir)) {
    // Comment lines dropped (they name what is not there); code is checked as written.
    const src = readFileSync(join(dir, f), 'utf8').split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
    assert.doesNotMatch(src, /(?<!\.)\beval\s*\(|new\s+Function\b|\bFunction\s*\(|node:vm|\bimport\s*\(|new\s+RegExp\b/, f);
  }
});

test('yaml: values over several lines (flow lists, quoted text with escapes) stop at their end (R67-1)', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(parseYaml("a: 'it''s\n  long'\nb: [1,\n  \"x]\",\n  2]\nc: \"q\\\"\n  r\"\nd: 4\n"))), { a: "it's long", b: [1, 'x]', 2], c: 'q" r', d: 4 });
});

test('regex: captures inside repeated groups and case folding agree with JavaScript (R67-6)', () => {
  let seed = 11;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const atoms = ['(a)', '(b)', '(a|b)', '(?:(a)|b)', '((a)b?)', 'x', '(\d)'];
  const quants = ['', '*', '+', '?', '{1,2}'];
  for (let i = 0; i < 1500; i++) {
    let p = '';
    for (let k = 0; k < 1 + rnd(3); k++) p += `${atoms[rnd(atoms.length)] ?? ''}${quants[rnd(quants.length)] ?? ''}`;
    let s = '';
    for (let k = 0; k < rnd(8); k++) s += 'abx1'[rnd(4)];
    assert.equal(new LinearRegExp(p, '').replace(s, '<$1|$2>', meter), s.replace(new RegExp(p), '<$1|$2>'), `/${p}/ on ${JSON.stringify(s)}`);
  }
  for (const [p, f, s] of [['K', 'i', 'k'], ['ı', 'i', 'I'], ['s', 'iu', 'ſ'], ['[a-z]+', 'i', 'ÄBC'], ['ä', 'i', 'Ä'], ['k', 'iu', 'K']] as const) {
    assert.equal(new LinearRegExp(p, f).test(s, meter), new RegExp(p, f).test(s), `/${p}/${f} on ${s}`);
  }
  for (const p of ['x{2}{2}', 'a**', 'a+*', 'a?+']) assert.throws(() => new LinearRegExp(p, ''), RegexError, p);
});
