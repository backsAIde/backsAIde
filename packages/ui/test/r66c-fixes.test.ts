import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyLinkContent, parseDirectLink } from '../src/workspace/flows.js';

/** Fixes of review 6.6c (page side), beyond the reviewer's own tests in review-6.6c-independent.test.ts. */

test('O-5 (review 6.6c): the heading of a direct link is one line', () => {
  const l = parseDirectLink('/daily', `?append=true&heading=${encodeURIComponent('Log\n## Zweite\r\nDritte')}&content=x`);
  assert.equal(l?.heading, 'Log ## Zweite Dritte');
  const out = applyLinkContent('# Tag\n', 'x', 'append', l?.heading ?? null);
  assert.equal(out.split('\n').filter((s) => s.startsWith('#')).length, 2, out);
  assert.equal(parseDirectLink('/daily', '?content=x')?.heading, null);
});

test('R66C-6: the page keeps the versions of a share it shows and hands them back on clearing', async () => {
  const { installDom } = await import('./dom.js');
  installDom();
  const { readShare } = await import('../src/app/App.js');
  const v = 'aaaaaaaaaaaaaaaa,0123456789abcdef';
  assert.equal(readShare(JSON.stringify({ kind: 'share', text: 'x', v }))?.seen, v);
  for (const bad of ['', 'zz', 'aaaaaaaaaaaaaaaa,', `${'0123456789abcdef,'.repeat(20)}0123456789abcdef`, 5]) assert.equal(readShare(JSON.stringify({ kind: 'share', text: 'x', v: bad }))?.seen, undefined, String(bad));
});
