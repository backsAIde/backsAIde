import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeEntities, htmlToMarkdown } from '../src/html.js';

const md = (h: string, r = {}): string => htmlToMarkdown(h, r);

test('basic structure: headings, paragraphs, emphasis, lists, quotes, rules', () => {
  const out = md('<h1>Titel</h1><p>Ein <b>fetter</b> und <i>schiefer</i> und <s>weg</s> Text.</p><ul><li>eins</li><li>zwei<ul><li>innen</li></ul></li></ul><ol start="3"><li>c</li><li>d</li></ol><blockquote><p>Zitat</p></blockquote><hr>');
  assert.equal(out, '# Titel\n\nEin **fetter** und *schiefer* und ~~weg~~ Text.\n\n- eins\n- zwei\n  - innen\n\n3. c\n4. d\n\n> Zitat\n\n---\n');
});

test('links, images, code and preformatted text', () => {
  const out = md('<p>Siehe <a href="https://x.de/a b">Seite</a> und <code>a`b</code></p><img src="b.png" alt="Bild"><pre>zeile 1\n  zeile 2</pre>');
  assert.equal(out, 'Siehe [Seite](https://x.de/a%20b) und ``` a`b ```\n\n![Bild](b.png)\n\n```\nzeile 1\n  zeile 2\n```\n'.replace('``` a`b ```', '`` a`b ``'));
});

test('tables become pipe tables, pipes inside cells are escaped', () => {
  const out = md('<table><tr><th>A</th><th>B</th></tr><tr><td>1 | 2</td><td><b>x</b></td></tr></table>');
  assert.equal(out, '| A | B |\n| --- | --- |\n| 1 \\| 2 | **x** |\n');
});

test('checkboxes and ENML to-dos', () => {
  assert.equal(md('<ul><li><input type="checkbox" checked> fertig</li><li><input type="checkbox"> offen</li></ul>'), '- [x] fertig\n- [ ] offen\n');
  assert.equal(md('<en-note><div><en-todo checked="true"/>erledigt</div><div><en-todo/>offen</div></en-note>'), '[x] erledigt\n\n[ ] offen\n');
});

test('media references go through the resolver; unresolved ones are reported, not invented', () => {
  const warn: string[] = [];
  const r = { media: (m: { hash?: string }) => (m.hash === 'abc' ? '![x](bsa:1)' : null), warn: (w: string) => void warn.push(w) };
  assert.equal(md('<en-note><div>A <en-media hash="abc" type="image/png"/> B</div><div><en-media hash="nope" type="image/png"/></div></en-note>', r), 'A ![x](bsa:1) B\n');
  assert.equal(warn.length, 1);
});

test('nothing active survives: scripts, styles, javascript links, data images, doctype entities', () => {
  const warn: string[] = [];
  const out = md('<!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><body><script>alert(1)</script><style>p{}</style><p>ok <a href="javascript:alert(1)">klick</a> <img src="data:image/png;base64,AAAA" alt="b"></p>&xxe;</body>', { warn: (w: string) => void warn.push(w) });
  assert.ok(!out.includes('alert') && !out.includes('passwd') && !out.includes('javascript'));
  assert.match(out, /ok klick/);
  assert.equal(warn.length, 1);
});

test('entities and special characters', () => {
  assert.equal(decodeEntities('a &amp; b &lt; &#65; &#x42; &uuml; &unknown; &#0;'), 'a & b < A B ü &unknown; ');
  assert.equal(md('<p>1 * 2 _x_ [y] #nein</p><p># Kopf</p>'), '1 \\* 2 \\_x\\_ \\[y\\] #nein\n\n\\# Kopf\n');
});

test('broken and hostile input does not hang or crash', () => {
  const t = Date.now();
  md('<'.repeat(50_000));
  md('<div>'.repeat(5000) + 'x');
  md('<a href="' + 'x'.repeat(100_000));
  md('<table>' + '<tr><td>x'.repeat(2000));
  assert.ok(Date.now() - t < 5000);
  assert.equal(md('<p>offen <b>fett'), 'offen **fett**\n');
});
