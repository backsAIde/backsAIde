import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runQuery } from '../src/index.js';

/**
 * Independent review of 6.4 (core/query). Each test is an attack proof that FAILS on the reviewed code (c74577f).
 * None of these queries contains a regular expression, so the page runs them itself, without the server's time limit
 * (search.ts: only `regex: true` goes to the server). A `query` block in a shared note therefore runs them in every
 * reader's browser.
 */

const doc = (path: string, content: string) => ({ path, content, mtime: 0, ctime: 0 });

test('R64-4a: `line:(tag:x)` is quadratic (every line rescans every tag) - a 2,000-line note must not take seconds', () => {
  // Measured on the review PC: 20,000 lines with one tag each took 317 s; 4,000 lines 10.6 s; 2,000 lines about 2.5 s.
  const content = Array.from({ length: 2000 }, (_, i) => `#t${i}`).join('\n');
  const t0 = performance.now();
  const r = runQuery('line:(tag:zzz)', [doc('Tags.md', content)]);
  const took = performance.now() - t0;
  assert.equal(r.total, 0);
  assert.ok(took < 1000, `line:(tag:zzz) over one 2,000-line note took ${Math.round(took)} ms`);
});

test('R64-4b: nested units `line:(line:x)` are quadratic (each inner unit filters all lines again)', () => {
  // Measured: 20,000 lines took 6.8 s; 40 levels of nesting are allowed.
  const content = 'x\n'.repeat(20_000);
  const t0 = performance.now();
  runQuery('line:(line:zzz)', [doc('Lang.md', content)]);
  const took = performance.now() - t0;
  assert.ok(took < 1000, `line:(line:zzz) over one 20,000-line note took ${Math.round(took)} ms`);
});

test('R64-5: memory amplification - a 866-character query must not allocate hundreds of MB of match positions', () => {
  // Each distinct word inside a unit caches ALL its positions (Doc.positions) and matched notes keep those caches until
  // the query ends. 40 words a, aa, aaa, ... over 1 MB notes of "a": ~520 MB per note (measured: 1.57 GB for 3 notes).
  const big = 'a'.repeat(1_000_000);
  const words = Array.from({ length: 40 }, (_, i) => 'a'.repeat(i + 1)).join(' ');
  // One big matching note first; 63 small ones after it, so the engine's own `check` (every 64 notes) runs while the
  // big note's position caches are still held. (70 big notes crash a 4 GB Node heap - tried.)
  const docs = [doc('Big.md', big), ...Array.from({ length: 70 }, (_, i) => doc(`N${i}.md`, 'b'))];
  const h0 = process.memoryUsage().heapUsed;
  let peak = 0;
  const check = (): void => {
    peak = Math.max(peak, process.memoryUsage().heapUsed - h0);
  };
  runQuery(`line:(${words})`, docs, { limit: 1, check });
  assert.ok(peak < 100e6, `heap grew by ${Math.round(peak / 1e6)} MB for one 1 MB note and an 866-character query`);
});

test('R64-6: [a] highlights the property a, not the "a:" inside another key such as "data:"', () => {
  const r = runQuery('[a]', [doc('F.md', '---\ndata: 1\na: 2\n---\nText')]);
  assert.equal(r.total, 1);
  const s = r.hits[0]?.snippets[0];
  assert.equal(s?.text, 'a: 2', `snippet shows ${JSON.stringify(s)}`);
});
