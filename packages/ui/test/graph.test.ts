import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGraph, localGraph, settle, withoutOrphans } from '../src/graph-model.js';

const notes = [
  { path: 'Start.md', content: '[[Rezept]] und [[Küche/Einkauf|Liste]] und [[Fehlt noch]]' },
  { path: 'Küche/Rezept.md', content: 'zurück zu [[Start]], doppelt [[Start]]' },
  { path: 'Küche/Einkauf.md', content: '' },
  { path: 'Allein.md', content: 'keine Links' },
];

test('links by name and by path, with label, counted once; missing targets become ghosts', () => {
  const g = buildGraph(notes);
  const id = (p: string) => g.nodes.findIndex((n) => n.id === p);
  const has = (a: string, b: string) => g.edges.some((e) => (e.a === id(a) && e.b === id(b)) || (e.a === id(b) && e.b === id(a)));
  assert.ok(has('Start.md', 'Küche/Rezept.md'));
  assert.ok(has('Start.md', 'Küche/Einkauf.md'));
  assert.ok(has('Start.md', '?Fehlt noch'));
  assert.equal(g.edges.length, 3);
  assert.equal(g.nodes.find((n) => n.id === '?Fehlt noch')?.ghost, true);
  assert.equal(g.nodes.find((n) => n.id === 'Start.md')?.degree, 3);
  assert.deepEqual(g.folders, ['', 'Küche']);
});

test('without ghosts, missing targets are left out', () => {
  const g = buildGraph(notes, false);
  assert.equal(g.nodes.some((n) => n.ghost), false);
  assert.equal(g.edges.length, 2);
});

test('local graph keeps the note and its neighbours only', () => {
  const g = localGraph(buildGraph(notes), 'Küche/Rezept.md');
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ['Küche/Rezept.md', 'Start.md']);
  assert.equal(g.edges.length, 1);
  assert.equal(localGraph(buildGraph(notes), 'gibt es nicht').nodes.length, 0);
});

test('orphans can be hidden', () => {
  const g = withoutOrphans(buildGraph(notes));
  assert.equal(g.nodes.some((n) => n.id === 'Allein.md'), false);
  assert.equal(g.edges.length, 3);
  for (const e of g.edges) assert.ok(g.nodes[e.a] && g.nodes[e.b]);
});

test('the layout calms down, keeps nodes apart and linked nodes close', () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ path: `n${i}.md`, content: `[[n${(i * 7) % 300}]] [[n${(i + 1) % 300}]]` }));
  const g = buildGraph(many);
  const t0 = Date.now();
  const steps = settle(g, 400);
  assert.ok(Date.now() - t0 < 5000, 'fast enough');
  assert.ok(steps <= 400);
  for (const n of g.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  const d = (a: number, b: number) => Math.hypot(g.nodes[a]!.x - g.nodes[b]!.x, g.nodes[a]!.y - g.nodes[b]!.y);
  const linked = g.edges.slice(0, 50).map((e) => d(e.a, e.b));
  const avgLinked = linked.reduce((s, x) => s + x, 0) / linked.length;
  let far = 0;
  for (let i = 0; i < 50; i++) far += d(i, (i + 150) % 300);
  assert.ok(avgLinked < far / 50, 'linked notes lie closer than random pairs');
  let tooClose = 0;
  for (let i = 0; i < g.nodes.length; i++) for (let j = i + 1; j < g.nodes.length; j++) if (d(i, j) < 2) tooClose++;
  assert.ok(tooClose < 5, `overlapping dots: ${tooClose}`);
});
