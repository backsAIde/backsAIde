import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ASSIGNEES, assignedTo, assigneeKey, extractMeta, taskAssignees } from '../src/index.js';

/** 7.5 "Aufgaben zuweisen": the assignment syntax in task lines (`@Name`, `@[Name with spaces]`, `@Name_With_Spaces`). */

test('7.5 assign: one word, several names, bracket form, underscore form', () => {
  assert.deepEqual(taskAssignees('@Paula Kapitel 3 prüfen'), ['Paula']);
  assert.deepEqual(taskAssignees('Kapitel 3 prüfen @Paula @Timo'), ['Paula', 'Timo']);
  assert.deepEqual(taskAssignees('Review @[Paula Muster] und @Jörg'), ['Paula Muster', 'Jörg']);
  assert.deepEqual(taskAssignees('Review @Paula_Muster'), ['Paula_Muster']);
  assert.equal(assigneeKey('Paula_Muster'), assigneeKey('paula  muster'));
  assert.ok(assignedTo('Review @Paula_Muster', 'Paula Muster'));
  assert.ok(assignedTo('Review @[PAULA muster]', 'Paula Muster'));
  assert.ok(!assignedTo('Review @Paula', 'Paula Muster'));
});

test('7.5 assign: punctuation, repeats and the order as written', () => {
  assert.deepEqual(taskAssignees('Bis Freitag (@Timo, @Paula).'), ['Timo', 'Paula']);
  assert.deepEqual(taskAssignees('@Paula fragt @paula und @PAULA'), ['Paula']);
  assert.deepEqual(taskAssignees('@Timo @[Paula Muster] @Anna'), ['Timo', 'Paula Muster', 'Anna']);
  assert.deepEqual(taskAssignees('@anna-lena.'), ['anna-lena']);
});

test('7.5 assign: e-mail addresses, escapes, links and lone @ are no assignments', () => {
  assert.deepEqual(taskAssignees('Mail an paula@example.com schicken'), []);
  assert.deepEqual(taskAssignees('Escaped \\@Paula bleibt Text'), []);
  assert.deepEqual(taskAssignees('Ein @ allein und @[] leer'), []);
  assert.deepEqual(taskAssignees('Link @[Paula](https://example.com)'), []);
  assert.deepEqual(taskAssignees('@[[Paula]] ist ein Wiki-Link'), []);
  assert.deepEqual(taskAssignees('@[Name\nüber Zeilen]'), []);
});

test('7.5 assign: inline code and code blocks never count', () => {
  assert.deepEqual(taskAssignees('Befehl `@Paula` und ``@Timo ` x`` aber @Anna'), ['Anna']);
  assert.deepEqual(taskAssignees('Offener `Backtick @Paula'), ['Paula']);
  const meta = extractMeta('- [ ] @Paula echt\n```\n- [ ] @Timo im Codeblock\n```\n- [ ] `@Otto` im Code\n');
  assert.deepEqual(meta.tasks.map((t) => taskAssignees(t.text)), [['Paula'], []]);
});

test('7.5 assign: limits (names per task, name length) and long hostile lines stay fast', () => {
  const many = Array.from({ length: 50 }, (_, i) => `@P${i}`).join(' ');
  assert.equal(taskAssignees(many).length, MAX_ASSIGNEES);
  assert.deepEqual(taskAssignees(`@[${'x'.repeat(81)}]`), []);
  const t0 = Date.now();
  taskAssignees('`'.repeat(200_000));
  taskAssignees('` ``'.repeat(50_000));
  taskAssignees('@'.repeat(200_000));
  taskAssignees(`@${'a'.repeat(200_000)}`);
  assert.ok(Date.now() - t0 < 1000, 'hostile lines must not block');
});
