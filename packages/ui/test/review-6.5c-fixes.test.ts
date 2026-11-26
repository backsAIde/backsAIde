import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCss } from '@backsaide/core';
import { installDom } from './dom.js';

const win = installDom() as unknown as { DOMParser: unknown };
(globalThis as Record<string, unknown>).DOMParser ??= win.DOMParser;
const { scopedCss, cleanSvg } = await import('../src/engine/rich.js');
const { composed } = await import('../src/workspace/tools65.js');

/** Fixes of review 6.5c on the page side, beyond the reviewer's own attack tests. */

test('R65C-6: the CSS sanitiser is idempotent and leaves no escape; normal snippets keep their meaning', () => {
  const inputs = [
    'body{background:\\\\\\\\75rl(https://evil.example/leak)}', '@\\\\69mport "x"; a{color:red}', '.a::before{content:"\\201C"}',
    '.callout{border:1px solid var(--accent);padding:4px}', 'a{b:\\\\\\\\\\\\\\\\75rl(/ok.png)}', 'h1{font-size:2em}\\',
  ];
  for (const x of inputs) {
    const once = sanitizeCss(x).css;
    assert.equal(sanitizeCss(once).css, once, x);
    assert.ok(!once.includes('\\'), `${x} -> ${once}`);
  }
  assert.equal(sanitizeCss('.a::before{content:"\\201C"}').css, '.a::before{content:"“"}');
  assert.equal(sanitizeCss('.callout{border:1px solid var(--accent);padding:4px}').css, '.callout{border:1px solid var(--accent);padding:4px}');
});

test('R65C-7: diagram styles: fixed or sticky positioning, nesting and page selectors go; normal Mermaid rules stay', () => {
  assert.equal(scopedCss('#d{position:fixed;inset:0;z-index:99}', 'd'), '');
  assert.equal(scopedCss('#d .x{position: sticky}', 'd'), '');
  assert.equal(scopedCss('#d{fill:red; & .a{fill:blue}}', 'd'), '');
  assert.equal(scopedCss('#d html{color:red}', 'd'), '');
  assert.equal(scopedCss('#d .node rect{fill:#eee;stroke:#333}', 'd'), '#d .node rect{fill:#eee;stroke:#333}');
  assert.equal(scopedCss('@keyframes dash{to{stroke-dashoffset:0}}', 'd'), '@keyframes dash{to{stroke-dashoffset:0}}');
});

test('R65C-8: a style attribute is written back without escapes; escaped url( in other attributes goes', () => {
  const svg = cleanSvg('<svg xmlns="http://www.w3.org/2000/svg" id="s"><rect style="fill:\\72 ed" width="1" height="1"/><rect fill="\\75rl(https://e.x/p)" width="1" height="1"/></svg>');
  const rects = svg?.querySelectorAll('rect');
  assert.equal(rects?.[0]?.getAttribute('style'), 'fill:red');
  assert.equal(rects?.[1]?.getAttribute('fill'), null);
});

test('R65C-9: composed fills the template in one pass (a title holding {{content}} stays text)', () => {
  const out = composed('Inhalt $1', '# {{newTitle}} von {{fromTitle}}\n{{date:YYYY}}\n{{content}}', { fromTitle: '{{content}}', newTitle: 'B', date: new Date(2026, 0, 2) });
  assert.equal(out, '# B von {{content}}\n2026\nInhalt $1');
});
