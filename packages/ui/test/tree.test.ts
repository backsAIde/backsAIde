import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRows, dirOf, joinPath, withParents } from '../src/tree.js';

const notes = [
  { path: 'Haus/Küche/Rezept.md', title: 'Rezept' },
  { path: 'Haus/Liste.md', title: 'Liste' },
  { path: 'Pi/Plan.md', title: 'Plan' },
  { path: 'Frei.md', title: 'Frei' },
];

test('folders first, then notes, collapsed by default', () => {
  const rows = buildRows(notes, [], new Set());
  assert.deepEqual(rows.map((r) => `${r.kind}:${r.name}:${r.depth}`), ['folder:Haus:0', 'folder:Pi:0', 'note:Frei:0']);
  assert.equal(rows[0]?.count, 2);
});

test('expanding a folder shows its subfolders before its notes', () => {
  const rows = buildRows(notes, [], new Set(['Haus']));
  assert.deepEqual(rows.map((r) => `${r.kind}:${r.name}:${r.depth}`), ['folder:Haus:0', 'folder:Küche:1', 'note:Liste:1', 'folder:Pi:0', 'note:Frei:0']);
});

test('"all" shows every folder open: folder, subfolder, then notes', () => {
  const rows = buildRows(notes, [], 'all');
  assert.deepEqual(rows.map((r) => `${r.kind}:${r.name}:${r.depth}`), ['folder:Haus:0', 'folder:Küche:1', 'note:Rezept:2', 'note:Liste:1', 'folder:Pi:0', 'note:Plan:1', 'note:Frei:0']);
});

test('an empty folder shows up and parents are created', () => {
  const rows = buildRows([], ['A/B'], new Set(['A']));
  assert.deepEqual(rows.map((r) => `${r.kind}:${r.name}:${r.depth}:${r.count}`), ['folder:A:0:0', 'folder:B:1:0']);
});

test('path helpers', () => {
  assert.equal(dirOf('A/B/c.md'), 'A/B');
  assert.equal(dirOf('c.md'), '');
  assert.equal(joinPath('', 'x.md'), 'x.md');
  assert.equal(joinPath('A', 'x.md'), 'A/x.md');
  assert.deepEqual(withParents('A/B'), ['A', 'A/B']);
  assert.deepEqual(withParents(''), []);
});
