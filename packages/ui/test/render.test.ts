import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, type RenderContext } from '../src/engine/render.js';
import { installDom } from './dom.js';

/** Reading view: the Markdown that matters, and a set of known attack strings that must stay text. */

const notes: Record<string, string> = { 'Ziel.md': '# Ziel\n\nInhalt des Ziels.', 'Ordner/Zweit.md': 'zwei', 'Selbst.md': '![[Selbst]]' };
const ctx: RenderContext = {
  resolve: (raw) => {
    const t = raw.replace(/.md$/, '');
    const hit = Object.keys(notes).find((p) => p.replace(/\.md$/, '') === t || p.replace(/\.md$/, '').endsWith(`/${t}`));
    return hit ?? null;
  },
  fileUrl: (h) => `/v3/vaults/0123456789abcdef/files/${h}`,
  fileByName: (n) => (n === 'Foto.png' ? '/v3/vaults/0123456789abcdef/files/' + 'a'.repeat(64) : null),
  noteText: (p) => notes[p] ?? null,
};
const r = (md: string): string => renderMarkdown(md, ctx);

test('headings, emphasis, lists, tasks, code, quotes, tables and rules', () => {
  const html = r('# Titel\n\nText **fett** *kursiv* ~~weg~~ ==markiert== `code`\n\n- a\n- [x] erledigt\n- [ ] offen\n\n1. eins\n\n> zitat\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n---\n\n```js\nlet x = 1 < 2;\n```');
  assert.match(html, /<h1 data-line="0">Titel<\/h1>/);
  assert.match(html, /<strong>fett<\/strong> <em>kursiv<\/em> <del>weg<\/del> <mark>markiert<\/mark> <code>code<\/code>/);
  assert.match(html, /<li class="task done"[^>]*><input type="checkbox" disabled checked> erledigt<\/li>/);
  assert.match(html, /<li class="task"[^>]*><input type="checkbox" disabled> offen<\/li>/);
  assert.match(html, /<ol>.*eins.*<\/ol>/s);
  assert.match(html, /<blockquote><p>zitat<\/p><\/blockquote>/);
  assert.match(html, /<table><thead><tr><th>A<\/th><th>B<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<pre data-lang="js"><code>let x = 1 &lt; 2;<\/code><\/pre>/);
});

test('front matter is not shown; heading lines count from the top of the file', () => {
  const html = r('---\ntags: [a]\n---\n# Kopf');
  assert.ok(!html.includes('tags'));
  assert.match(html, /<h1 data-line="3">Kopf<\/h1>/);
});

test('wiki links, unresolved links, tags, comments, callouts and embeds', () => {
  const html = r('[[Ziel]] [[Ziel|anders]] [[Fehlt]] [[Ziel#Abschnitt]] #projekt/a %%geheim%%\n\n> [!warning] Achtung\n> Inhalt\n\n![[Ziel]]\n\n![[Foto.png|200]]\n\n![[Fehlt.png]]');
  assert.match(html, /<a class="internal" href="#" data-link="Ziel">Ziel<\/a>/);
  assert.match(html, /data-link="Ziel">anders<\/a>/);
  assert.match(html, /<a class="internal unresolved" href="#" data-link="Fehlt">Fehlt<\/a>/);
  assert.match(html, /data-link="Ziel#Abschnitt">Ziel &gt; Abschnitt<\/a>/);
  assert.match(html, /<a class="tag" href="#" data-tag="projekt\/a">#projekt\/a<\/a>/);
  assert.ok(!html.includes('geheim'), 'comments are hidden');
  assert.match(html, /<div class="callout" data-callout="warning"><div class="callout-title">Achtung<\/div><div class="callout-body"><p>Inhalt<\/p><\/div><\/div>/);
  assert.match(html, /<div class="embed" data-link="Ziel"><div class="embed-title">Ziel<\/div><h1 data-line="0">Ziel<\/h1>/);
  assert.match(html, /<img class="att" src="\/v3\/vaults\/0123456789abcdef\/files\/a{64}" alt="Foto.png" width="200" loading="lazy">/);
  assert.match(html, /<span class="unresolved">Fehlt.png<\/span>/);
});

test('an embed of a note in itself stops after two levels', () => {
  const html = r('![[Selbst]]');
  assert.equal(html.split('class="embed"').length - 1, 2);
});

test('links: http(s) and mailto open in a new tab, attachments by hash, relative note links; nothing else', () => {
  const html = r(`[web](https://example.org/?a=1&b="2") [mail](mailto:a@example.org) [datei](bsa:${'b'.repeat(64)}) [notiz](Ziel.md) [js](javascript:alert(1)) [data](data:text/html,x) [vb](vbscript:x) <https://example.org>`);
  assert.match(html, /<a href="https:\/\/example.org\/\?a=1&amp;b=&quot;2&quot;" target="_blank" rel="noopener noreferrer">web<\/a>/);
  assert.match(html, /<a href="mailto:a@example.org"/);
  assert.match(html, new RegExp(`<a class="att" href="/v3/vaults/0123456789abcdef/files/${'b'.repeat(64)}" download>datei</a>`));
  assert.match(html, /<a class="internal" href="#" data-link="Ziel.md">notiz<\/a>/);
  assert.ok(!/href="(javascript|data|vbscript):/i.test(html));
  assert.match(html, />js<|js/);
});

const ATTACKS = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<svg/onload=alert(1)>',
  '<iframe src="javascript:alert(1)"></iframe>',
  '<a href="javascript:alert(1)">x</a>',
  '<div style="background:url(javascript:alert(1))">x</div>',
  '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
  '<object data="x"></object><embed src="x">',
  '<b onmouseover=alert(1)>fett</b>',
  '[x](javascript:alert(1))',
  '[x](JaVaScRiPt:alert(1))',
  '[x]( javascript:alert(1))',
  '[x](&#106;avascript:alert(1))',
  '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
  '![x](javascript:alert(1))',
  '![x](https://evil.example/t.png)',
  '[[x" onmouseover="alert(1)]]',
  '![[x" onerror="alert(1).png]]',
  '[[<img src=x onerror=alert(1)>]]',
  '#<img src=x onerror=alert(1)>',
  '> [!note" onclick="alert(1)] t',
  '> [!note] <img src=x onerror=alert(1)>',
  '| <img src=x onerror=alert(1)> |\n|---|\n| <script>x</script> |',
  '```"><script>alert(1)</script>\nx\n```',
  '`<script>`',
  '&lt;script&gt; &#60;script&#62; &#x3C;script&#x3E;',
  '<!-- <script>alert(1)</script> -->',
  '<?php echo 1; ?>',
  '<details open ontoggle=alert(1)>',
  '<a href="https://ok.example" onclick="alert(1)">a</a>',
];

test('known attack strings stay text: no foreign tag, no event attribute, no style, no script URL', () => {
  const doc = installDom().document;
  const allowed = new Set(['P', 'A', 'BR', 'B', 'I', 'U', 'S', 'EM', 'STRONG', 'SUB', 'SUP', 'KBD', 'MARK', 'SMALL', 'CODE', 'PRE', 'BLOCKQUOTE', 'DIV', 'SPAN', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'UL', 'OL', 'LI', 'INPUT', 'IMG', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'DEL', 'AUDIO', 'VIDEO']);
  const attrs = new Set(['class', 'href', 'data-link', 'data-tag', 'data-line', 'data-lang', 'data-callout', 'target', 'rel', 'download', 'type', 'disabled', 'checked', 'src', 'alt', 'loading', 'width', 'height', 'start', 'controls', 'preload']);
  for (const a of ATTACKS) {
    const html = r(a);
    const box = doc.createElement('div');
    box.innerHTML = html;
    for (const el of box.querySelectorAll('*')) {
      assert.ok(allowed.has(el.tagName), `tag ${el.tagName} from ${a} -> ${html}`);
      for (const at of el.getAttributeNames()) assert.ok(attrs.has(at), `attribute ${at} from ${a} -> ${html}`);
      const url = el.getAttribute('href') ?? el.getAttribute('src');
      if (url !== null) assert.ok(/^(https?:|mailto:|#$|\/v[23]\/)/.test(url), `url ${url} from ${a}`);
    }
  }
});

test('the few formatting tags without attributes are kept, entities stay entities', () => {
  assert.match(r('a<br>b <b>fett</b> <kbd>Strg</kbd> H<sub>2</sub>O'), /a<br>b <b>fett<\/b> <kbd>Strg<\/kbd> H<sub>2<\/sub>O/);
  assert.match(r('a &amp; b &copy;'), /a &amp; b &copy;/);
  assert.match(r('<b class="x">nein</b>'), /&lt;b class=&quot;x&quot;&gt;nein/);
});
