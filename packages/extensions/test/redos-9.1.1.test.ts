import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTasks } from '../src/agenten-cockpit/zentrale.js';
import { parseQuery, parseTask } from '../src/aufgaben/logic.js';
import { tableAt } from '../src/tabellen/logic.js';

/** 9.1.1: SonarCloud S8786 (super-linear regex) in the bundled extensions; same results, linear on the worst case. */

const LIMIT = 250;
const timed = (f: () => unknown): number => {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
};
const blanks = ' '.repeat(50_000);

test('cockpit task lines: same parse, linear on blanks before a line separator', () => {
  assert.deepEqual(parseTasks('- [ ] Aufgabe\n  * [x]   erledigt  \n- [x]  \ntext'), [
    { line: 0, done: false, text: 'Aufgabe' },
    { line: 1, done: true, text: 'erledigt' },
    { line: 2, done: true, text: '' },
  ]);
  const ms = timed(() => parseTasks(`- [x]${blanks}a b`));
  assert.ok(ms < LIMIT, `${ms} ms`);
});

test('Aufgaben task line: same parse, linear on blanks before a line separator', () => {
  const t = parseTask('  1. [x] fertig 📅 2026-12-09');
  assert.equal(t?.done, true);
  assert.equal(t?.due, '2026-12-09');
  assert.ok(parseTask('- [x]  '), 'a task with only blanks after the box is still a task');
  assert.equal(parseTask('- [ ]x'), null);
  const ms = timed(() => parseTask(`- [x]${blanks}a b`));
  assert.ok(ms < LIMIT, `${ms} ms`);
});

test('Aufgaben query pfad:/enthält: same filters, linear on blanks before a line separator', () => {
  const task = (path: string, text: string) => ({ path, text }) as never;
  const p = parseQuery('pfad:   projekte/', '2026-12-09');
  assert.deepEqual(p.errors, []);
  assert.equal(p.filters.length, 1);
  assert.equal(p.filters[0]?.(task('Projekte/a.md', 'x')), true);
  assert.equal(p.filters[0]?.(task('Privat/a.md', 'x')), false);
  const e = parseQuery('enthält: steuer', '2026-12-09');
  assert.equal(e.filters[0]?.(task('a.md', 'Steuer machen')), true);
  assert.deepEqual(parseQuery('pfad:', '2026-12-09').errors, ['pfad:']);
  for (const k of ['pfad:', 'enthält:']) {
    const ms = timed(() => parseQuery(`${k}${blanks}a b`, '2026-12-09'));
    assert.ok(ms < LIMIT, `${k} ${ms} ms`);
  }
});

test('Tabellen delimiter row: same detection, linear on "-" + blanks', () => {
  for (const d of ['|---|---|', '| :-- | --: |', '|-|', '| --- | :-: |  ']) assert.ok(tableAt(`| a | b |\n${d}\n| 1 | 2 |`, 3), d);
  for (const d of ['| a | b |', '| -x- |', '|  |']) assert.equal(tableAt(`| a | b |\n${d}\n| 1 | 2 |`, 3), null, d);
  const ms = timed(() => tableAt(`| a |\n|-${blanks}x`, 2));
  assert.ok(ms < LIMIT, `${ms} ms`);
});
