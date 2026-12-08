import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installDom } from './dom.js';

/**
 * 9.0.0 (design audit P2.4, P3.8): the page hands its design tokens to extension frames (the Agenten-Cockpit draws with
 * them) as checked --bsa-* properties: inline in the frame document and later in a `theme` message. Only colours and a
 * length pass; nothing else can reach the frame's CSS.
 */

installDom();
const { cleanTokens, tokenCss, TOKEN_NAMES } = await import('../src/ext/theme-tokens.js');
const { frameDocument } = await import('../src/ext/frame.js');

test('tokens: only known names with a colour (or the radius as a length) pass', () => {
  assert.deepEqual(cleanTokens({ bg: ' #F7F5EC ', accent: 'rgba(87, 70, 175, 0.22)', radius: '6px', text: '#1C1B1A' }), { bg: '#F7F5EC', accent: 'rgba(87, 70, 175, 0.22)', radius: '6px', text: '#1C1B1A' });
  const bad = cleanTokens({
    bg: 'red;}body{background:url(//x)',
    text: 'url(//evil)',
    muted: '#123456;',
    line: 'expression(x)',
    radius: '6px;color:red',
    accent: '/* */#fff',
    evil: '#ffffff',
    surface: 7,
  });
  assert.deepEqual(bad, {});
  assert.deepEqual(cleanTokens(null), {});
  assert.deepEqual(cleanTokens('x'), {});
  for (const n of ['bg', 'surface', 'text', 'muted', 'line', 'line-strong', 'accent', 'on-accent', 'accent-soft', 'danger', 'ok', 'radius']) assert.ok((TOKEN_NAMES as readonly string[]).includes(n), n);
});

test('tokens become one prefixed rule; the frame document carries them before the extension sheet', () => {
  assert.equal(tokenCss({ bg: '#111014', accent: '#A594F9' }), ':root{--bsa-bg:#111014;--bsa-accent:#A594F9}');
  assert.equal(tokenCss({}), '');
  assert.equal(tokenCss({ bg: '</style><script>' }), '');
  const doc = frameDocument('agenten-cockpit', 'style.css', 'dark', 'Tm9uY2UxMjM0NTY3ODk', 'RmFjZU5vbmNlMTIzNDU2', { bg: '#111014', text: '</style>' });
  assert.match(doc, /<html lang="de" data-theme="dark">/);
  assert.ok(doc.includes('<style>:root{--bsa-bg:#111014}</style><link rel="stylesheet"'), doc);
  assert.doesNotMatch(doc, /<\/style><\/style>|--bsa-text/);
  // Without tokens (older callers) the document is as before: no style element.
  assert.doesNotMatch(frameDocument('x', undefined, 'light'), /<style>/);
});

test('the frame runtime takes the theme message itself and never relays it to the extension worker', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/ext/frame-runtime.ts', import.meta.url), 'utf8');
  const at = src.indexOf("if (m.type === 'theme')");
  assert.ok(at > 0);
  const block = src.slice(at, src.indexOf('return;', at));
  assert.match(block, /dataset\.theme = m\.theme === 'dark' \? 'dark' : 'light'/);
  assert.match(block, /tokenCss\(m\.tokens\)/);
  assert.doesNotMatch(block, /sendWorker/);
});
