import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCss, unescapeCss } from '@backsaide/core';
import { installDom } from './dom.js';

const win = installDom() as unknown as { DOMParser: unknown };
(globalThis as Record<string, unknown>).DOMParser ??= win.DOMParser;
const { snippetCss, composed } = await import('../src/workspace/tools65.js');
const { scopedCss, cleanSvg } = await import('../src/engine/rich.js');

/**
 * Independent review 6.5c, page side. Each test asserts the SECURE behaviour; a failing test is a proven finding of
 * REVIEW-6.5.md (R65C-…).
 */

const FOREIGN = /(?:url|image-set|src)\s*\(\s*["']?(?:https?:)?\/\//i;

test('R65C-6: CSS snippet sanitiser must not let an escaped url( through (server pass + page pass + browser unescape)', () => {
  // Four backslashes: each sanitiser pass removes one level of escaping and checks only what it sees then.
  const input = 'body{background:\\\\\\\\75rl(https://evil.example/leak)}';
  const stored = sanitizeCss(input).css; // server (workspace.ts cleanSnippets)
  const page = snippetCss([{ name: 'x', css: stored, on: true }]); // page (tools65.ts) puts this into <style>
  const browserSees = unescapeCss(page); // what the CSS tokenizer makes of the escapes
  assert.ok(!FOREIGN.test(browserSees), `foreign address survives: ${JSON.stringify(page)} -> ${JSON.stringify(browserSees)}`);
});

test('R65C-6b: one sanitiser pass is not idempotent (double-escaped @import / url survive a single pass)', () => {
  const once = sanitizeCss('@\\\\69mport "https://evil.example/x.css"; a{b:\\\\75rl(https://evil.example/y)}').css;
  assert.ok(!FOREIGN.test(unescapeCss(once)) && !/@import/i.test(unescapeCss(once)), `single pass output ${JSON.stringify(once)}`);
});

test('R65C-7: scoped SVG styles must not reach the rest of the page through native CSS nesting', () => {
  const css = '#bsa-mmd-1{fill:red; :root:has(&) .sidebar{display:none} body:has(&) *{visibility:hidden}}';
  const out = scopedCss(css, 'bsa-mmd-1');
  assert.ok(!/:root|body/.test(out), `kept: ${out}`);
});

test('R65C-8: SVG clean-up must catch escaped url( in style attributes', () => {
  const svg = cleanSvg('<svg xmlns="http://www.w3.org/2000/svg" id="s"><rect style="fill:red;background-image:\\75rl(https://evil.example/p)" width="1" height="1"/></svg>');
  const style = svg?.querySelector('rect')?.getAttribute('style') ?? '';
  assert.ok(!FOREIGN.test(unescapeCss(style)), `style kept: ${style}`);
});

test('R65C-9 (info): note composer template must insert text literally ($& and $\' are not replacement patterns)', () => {
  const out = composed('Preis $& und $\' Ende', '# {{newTitle}}\n{{content}}', { fromTitle: 'A', newTitle: 'B', date: new Date(0) });
  assert.ok(out.includes("Preis $& und $' Ende"), JSON.stringify(out));
});

test('control: plain foreign url(), @import, image-set and data:svg are removed', () => {
  for (const bad of ['a{b:url(https://e.x/1)}', '@import url(https://e.x/a.css);', 'a{b:image-set("https://e.x/1" 1x)}', 'a{b:url(data:image/svg+xml;base64,PHN2Zz4=)}', 'a{b:u\\72l(//e.x/1)}', '@font-face{src:url(https://e.x/f.woff2)}']) {
    const out = sanitizeCss(bad).css;
    assert.ok(!FOREIGN.test(unescapeCss(out)) && !/@import|svg/i.test(out), `${bad} -> ${out}`);
  }
});
