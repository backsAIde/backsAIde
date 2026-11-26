import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedCssUrl, cleanCssClass, sanitizeCss } from '../src/index.js';

test('sanitizeCss keeps plain CSS and own-origin pictures', () => {
  const ok = '.markdown-rendered h1 { color: var(--h1-color); }\n.x { background: url("/v3/vaults/0123456789abcdef/files/' + 'a'.repeat(64) + '"); }\n.y{background:url(data:image/png;base64,iVBORw0KGgo=)}';
  const r = sanitizeCss(ok);
  assert.deepEqual(r.removed, []);
  assert.equal(r.css, ok);
});

test('sanitizeCss removes every way to load a foreign address or run script', () => {
  const attacks = [
    '.a{background:url(https://evil.example/x.png)}',
    '.a{background:url(//evil.example/x.png)}',
    String.raw`.a{background:u\72l(https://evil.example/x)}`,
    String.raw`.a{background:\75\72\6c(https://evil.example/x)}`,
    '@import url("https://evil.example/a.css");',
    '@import "https://evil.example/a.css";',
    '@font-face{font-family:x;src:url(https://evil.example/f.woff2)}',
    '.a{background-image:image-set("https://evil.example/a.png" 1x)}',
    '.a{background-image:-webkit-image-set(url(https://evil.example/a.png) 1x)}',
    '.a{width:expression(alert(1))}',
    '.a{behavior:url(x.htc)}',
    '.a{-moz-binding:url(x.xml#a)}',
    '.a{background:url(javascript:alert(1))}',
    '.a{background:url(data:image/svg+xml;base64,PHN2Zz4=)}',
    '.a{background:url(data:text/html,<script>alert(1)</script>)}',
    '.a{background:url(blob:https://x/y)}',
    '</style><script>alert(1)</script>',
    String.raw`.a{background:url(/\/evil.example/x)}`,
    '.a{cursor:url(https://evil.example/c.cur),auto}',
    '.a{list-style:url( "https://evil.example/x" )}',
  ];
  for (const a of attacks) {
    const r = sanitizeCss(a);
    assert.ok(r.removed.length > 0, a);
    assert.doesNotMatch(r.css, /evil\.example|expression|javascript|<|@import|behavior|binding|svg|blob:/i, a);
  }
});

test('allowedCssUrl and cleanCssClass', () => {
  assert.ok(allowedCssUrl('"bild.png"'));
  assert.ok(!allowedCssUrl('http://x/y'));
  assert.ok(!allowedCssUrl('HTTPS://x'));
  assert.ok(!allowedCssUrl(''));
  assert.equal(cleanCssClass('wide-page'), 'wide-page');
  assert.equal(cleanCssClass('a b'), null);
  assert.equal(cleanCssClass('x"><img'), null);
});
