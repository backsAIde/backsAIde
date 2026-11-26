import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNote } from '../src/index.js';

const ms = (f: () => unknown): number => {
  const t0 = Date.now();
  f();
  return Date.now() - t0;
};

// Own finding while fixing R68B-1: `.*$` fails on a `\r` or U+2028 at the end and backtracks over the spaces before it.
test('R68B-1 (own): list items, callouts and headings with a long run of spaces before a CR or U+2028 stay linear', () => {
  for (const end of ['\r', ' ']) {
    for (const head of ['-', '1.', '> [!note]', '#']) {
      const text = head + ' '.repeat(60_000) + end;
      assert.ok(ms(() => parseNote(text)) < 1000, JSON.stringify(head + ' … ' + end));
    }
  }
});

test('R68B-1: the hand readers keep the meaning of headings, rules and table separators', () => {
  const blocks = parseNote('# Titel ##\n\n## \n\n#Kein\n\n- - -\n\n***\n\n| a | b |\n|:--|--:|\n| 1 | 2 |\n\n- eins\n- zwei').blocks;
  const kinds = blocks.map((b) => b.t);
  assert.deepEqual(kinds.slice(0, 2), ['heading', 'heading']);
  assert.equal(kinds[2], 'para');
  assert.ok(kinds.includes('table'));
  assert.equal(kinds.filter((k) => k === 'hr').length, 2);
  const h = blocks[0] as { t: 'heading'; level: number; c: { t: string; s?: string }[] };
  assert.equal(h.level, 1);
  assert.equal(h.c.map((x) => x.s ?? '').join(''), 'Titel');
});
