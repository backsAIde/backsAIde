import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installDom } from './dom.js';

/** The page side of extensions (6.9): the HTML cleaner and the frame document. */

installDom();
const { sanitizeExtHtml } = await import('../src/ext/sanitize.js');
const { frameDocument } = await import('../src/ext/frame.js');

test('extension HTML: scripts, handlers, styles, links, frames, forms and images go; plain formatting stays', () => {
  const attacks = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="https://evil.example.net">x</a>',
    '<iframe src="https://evil.example.net"></iframe>',
    '<svg><script>alert(1)</script></svg>',
    '<div style="background:url(https://evil.example.net/x)">x</div>',
    '<form action="https://evil.example.net"><input name=a></form>',
    '<style>body{display:none}</style>',
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    '<template><img src=x onerror=alert(1)></template>',
    '<object data="x"></object><embed src="x">',
    '<base href="https://evil.example.net/">',
    '<meta http-equiv="refresh" content="0;url=https://evil.example.net">',
    '<details open ontoggle=alert(1)><summary>s</summary></details>',
    '<button onclick=alert(1) formaction="https://evil.example.net">b</button>',
  ];
  for (const a of attacks) {
    const out = sanitizeExtHtml(a);
    assert.doesNotMatch(out, /<script|onerror|onclick|ontoggle|javascript:|https?:|<iframe|<svg|<math|<style|style=|<form|<img|<object|<embed|<base|<meta|formaction|href=/i, `${a} -> ${out}`);
  }
  assert.equal(sanitizeExtHtml('<ul class="bsa-x-list app-header"><li class="bsa-x-done">a <b>b</b></li></ul>'), '<ul class="bsa-x-list"><li class="bsa-x-done">a <b>b</b></li></ul>');
  assert.equal(sanitizeExtHtml('<span data-link="Projekte/Plan">Plan</span>'), '<span data-link="Projekte/Plan">Plan</span>');
  assert.equal(sanitizeExtHtml('<input type="text" value="x" checked>'), '<input checked="" type="checkbox" disabled="">');
});

test('the frame document: only our runtime with a nonce, the extension only as a Worker, no network', () => {
  // Review 6.9c (R69C-4): no file of the extension is a script of the document; it runs in a Worker from a Blob.
  const doc = frameDocument('wortzahl', undefined, 'light', 'Tm9uY2UxMjM0NTY3ODk', 'RmFjZU5vbmNlMTIzNDU2');
  const csp = /content="([^"]+)"/.exec(doc)?.[1]?.replace(/&#39;|&quot;/g, "'") ?? '';
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /img-src data:/);
  assert.match(csp, /frame-src 'none'/);
  assert.match(csp, /form-action 'none'/);
  // 8.4.0: plus the face widget's own nonce (security review N3), handed to the runtime only.
  assert.match(csp, /script-src 'nonce-Tm9uY2UxMjM0NTY3ODk' 'nonce-RmFjZU5vbmNlMTIzNDU2'(;|$)/);
  assert.match(csp, /worker-src blob:(;|$)/);
  assert.doesNotMatch(csp, /ext\/wortzahl\/[^;]*;[^;]*script/);
  assert.doesNotMatch(doc, /<script>/);
  assert.equal((doc.match(/<script /g) ?? []).length, 1);
  assert.match(doc, /<script nonce="Tm9uY2UxMjM0NTY3ODk" data-face-nonce="RmFjZU5vbmNlMTIzNDU2" src="[^"]*\/ext\/_runtime\/frame\.js">/);
  assert.doesNotMatch(doc, /ui\.js/);
  // Every frame gets its own nonce; names never break out of their attribute.
  assert.notEqual(/nonce-([^']+)'/.exec(frameDocument('x', undefined, 'light'))?.[1], /nonce-([^']+)'/.exec(frameDocument('x', undefined, 'light'))?.[1]);
  assert.doesNotMatch(frameDocument('x"><script>', 'b"><x.css', 'dark'), /"><script>|"><x/);
});
