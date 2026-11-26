import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractMeta } from '../src/index.js';
import { linkScanners } from '../src/meta.js';

/**
 * 6.8 (found while fixing review 6.8x R68X-1): the link expressions of the metadata backtracked quadratically on a long
 * run of `[`, so one hostile line blocked the server's index on every write and every export. The scanners that
 * replace them must find exactly what the expressions found (fuzz comparison) and stay linear.
 */

const WIKI = /(!?)\[\[([^\]\n]+?)\]\]/g;
const MD_LINK = /(!?)\[([^\]\n]*)\]\(\s*(<[^>\n]*>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)/g;
const FOOT_REF = /\[\^([^\]\s]+)\](?!:)/g;

const pick = (m: { index: number; 0: string; 1?: string; 2?: string; 3?: string }, groups: number): string => JSON.stringify([m.index, m[0], ...[m[1], m[2], m[3]].slice(0, groups).map((x) => x ?? '')]);

test('the link scanners find exactly what the old expressions found (random lines)', () => {
  const alphabet = ['[', ']', '(', ')', '!', '^', ':', ' ', '"', '<', '>', 'a', 'b', '#', '|', '\t', '[[', ']]', '](', 'bsa:'];
  let seed = 7;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  for (let k = 0; k < 20_000; k++) {
    let s = '';
    const len = 1 + rnd(24);
    for (let j = 0; j < len; j++) s += alphabet[rnd(alphabet.length)];
    assert.deepEqual(linkScanners.wikiHits(s).map((m) => pick(m, 2)), [...s.matchAll(WIKI)].map((m) => pick(m as never, 2)), `wiki ${JSON.stringify(s)}`);
    assert.deepEqual(linkScanners.mdLinkHits(s).map((m) => pick(m, 3)), [...s.matchAll(MD_LINK)].map((m) => pick(m as never, 3)), `md ${JSON.stringify(s)}`);
    assert.deepEqual(linkScanners.footRefHits(s).map((m) => pick(m, 1)), [...s.matchAll(FOOT_REF)].map((m) => pick(m as never, 1)), `foot ${JSON.stringify(s)}`);
  }
});

test('metadata of a hostile line stays linear (300 kB of brackets well under a second each)', () => {
  for (const evil of ['['.repeat(300_000), '[['.repeat(150_000), '!['.repeat(150_000), '[^'.repeat(150_000), `${'['.repeat(150_000)}](${'a'.repeat(150_000)}`, '[[a]][x](y) '.repeat(25_000)]) {
    const t0 = performance.now();
    extractMeta(evil);
    assert.ok(performance.now() - t0 < 1000, `slow on ${JSON.stringify(evil.slice(0, 12))}: ${Math.round(performance.now() - t0)} ms`);
  }
});
