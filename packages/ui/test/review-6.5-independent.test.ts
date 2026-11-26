import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom.js';

const win = installDom();
// cleanSvg parses with DOMParser.
(globalThis as unknown as { DOMParser: unknown }).DOMParser = (win as unknown as { DOMParser: unknown }).DOMParser;
// KaTeX refuses to draw in quirks mode; the real page has a doctype.
Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true });

/**
 * Independent review of package 6.5, page side. The findings (todo when found) are fixed; the controls hold.
 */

let answer: (url: string) => { status: number; body: unknown } = () => ({ status: 599, body: {} });
(globalThis as unknown as { fetch: unknown }).fetch = async (url: string) => {
  const a = answer(String(url));
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'content-type': 'application/json' } });
};

// ---------------------------------------------------------------------------------------------------------------
// R65-5: the snippet NAME goes into a CSS comment; `*/` is removed only once, so `**//` closes the comment and the
// rest of the name is CSS that never passed sanitizeCss (second layer of the snippet rules bypassed).

test('R65-5: a snippet name cannot break out of its comment and add unsanitised CSS', async () => {
  const { snippetCss } = await import('../src/workspace/tools65.js');
  const { sanitizeCss } = await import('@backsaide/core');
  // The server keeps such a name (it only strips control characters and < >).
  const name = '**// } * { background: url(https://evil.example/x) !important } @import "https://evil.example/a.css"; /*';
  const css = snippetCss([{ name, css: 'a { color: red }', on: true }]);
  assert.ok(!css.includes('evil.example'), `foreign address in the page CSS: ${css}`);
  assert.equal(sanitizeCss(css).removed.length, 0, 'the CSS put into the page is what the sanitiser lets through');
});

// ---------------------------------------------------------------------------------------------------------------
// R65-6: since the 6.4c F5 fix every 401 outside /v2/login and /v2/session counts as a lost session and reloads the
// page. A wrong TOTP code when switching 2FA off (POST /v2/mfa/disable answers 401 totp_invalid) now reloads the page
// instead of saying "Der Code stimmt nicht."

test('R65-6: a wrong code answer (401 totp_invalid) is not taken for a lost session', async () => {
  const api = await import('../src/api.js');
  let lost = 0;
  api.onSessionLost(() => lost++);
  answer = (url) => (url === '/v2/mfa/disable' ? { status: 401, body: { error: 'totp_invalid' } } : { status: 200, body: {} });
  await assert.rejects(api.api('POST', '/v2/mfa/disable', { code: '000000' }));
  api.onSessionLost(null);
  assert.equal(lost, 0, 'the page must not restart for a mistyped code');
});

test('control: a real lost session (401 unauthorized) still ends the page session', async () => {
  const api = await import('../src/api.js');
  let lost = 0;
  api.onSessionLost(() => lost++);
  answer = () => ({ status: 401, body: { error: 'unauthorized' } });
  await assert.rejects(api.api('GET', '/v3/vaults/1111111111111111/workspace'));
  api.onSessionLost(null);
  assert.equal(lost, 1);
});

// ---------------------------------------------------------------------------------------------------------------
// R65-7 (defence in depth): cleanSvg is documented as cleaning "Mermaid's output, or anything", but a <style> in the
// SVG stays a document-wide stylesheet once the SVG is in the page. Mermaid 11.17 scopes its own CSS under the
// diagram id, so this is not reachable through Mermaid today; any other caller would let a note restyle the page.

test('R65-7: CSS inside a cleaned SVG cannot style the page outside the drawing', async () => {
  const { cleanSvg } = await import('../src/engine/rich.js');
  const svg = cleanSvg('<svg xmlns="http://www.w3.org/2000/svg" id="d1"><style>body { display: none } .dialog { opacity: 0 }</style><rect width="1" height="1"/></svg>');
  assert.ok(svg);
  const css = svg.querySelector('style')?.textContent ?? '';
  for (const rule of css.split('}').map((r) => r.trim()).filter(Boolean)) assert.match(rule, /^#d1[\s>]/, `unscoped rule: ${rule}`);
});

// ---------------------------------------------------------------------------------------------------------------
// Controls (pass today).

test('control: cleanSvg removes script, foreignObject, event handlers, outside links and foreign addresses', async () => {
  const { cleanSvg } = await import('../src/engine/rich.js');
  const svg = cleanSvg(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="alert(1)">
    <script>alert(2)</script>
    <foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(3)"/></div></foreignObject>
    <a href="javascript:alert(4)"><text>x</text></a>
    <use href="https://evil.example/s.svg#a"/><use xlink:href="data:image/svg+xml,&lt;svg onload=alert(5)&gt;"/>
    <rect fill="url(https://evil.example/p)" style="background:url(https://evil.example/q)" onclick="alert(6)"/>
    <animate attributeName="href" to="javascript:alert(7)"/><set attributeName="onmouseover" to="alert(8)"/>
    <style>@import "https://evil.example/a.css"; rect { fill: url(https://evil.example/r) }</style>
  </svg>`);
  assert.ok(svg);
  const out = svg.outerHTML;
  for (const bad of ['alert', 'javascript', 'evil.example', 'foreignObject', '<script', '<animate', '<set', '<a ']) assert.ok(!out.includes(bad), `${bad} removed: ${out}`);
});

test('control: KaTeX runs untrusted (no \\href, \\url, \\htmlClass, \\includegraphics output)', async () => {
  const { renderMath } = await import('../src/engine/rich.js');
  const katex = (await import('katex')).default;
  const el = document.createElement('span');
  el.className = 'math math-inline';
  el.dataset.tex = '\\href{javascript:alert(1)}{x} \\url{https://evil.example} \\htmlClass{dialog}{y} \\htmlStyle{position:fixed}{z} \\includegraphics{https://evil.example/i.png}';
  renderMath(el, katex as never);
  const html = el.innerHTML;
  assert.equal(el.dataset.done, '1', 'drawn by KaTeX');
  assert.ok(!/href="javascript/i.test(html), html);
  assert.ok(!/<a\b/.test(html), 'no link element');
  assert.ok(!/<img\b/.test(html), 'no picture');
  for (const s of el.querySelectorAll('[style]')) assert.ok(!/position/i.test(s.getAttribute('style') ?? ''), 'no style from the note');
  assert.equal(el.querySelectorAll('.dialog').length, 0, 'no class from the note');
});

test('control: the reading view escapes math and Mermaid sources into data attributes', async () => {
  const { renderMarkdown } = await import('../src/engine/render.js');
  const html = renderMarkdown('$x" onmouseover="alert(1)$\n\n```mermaid\ngraph TD\nA["</div><img src=x onerror=alert(2)>"]\n```\n', { resolve: () => null, fileUrl: (h: string) => `/f/${h}`, fileByName: () => null, noteText: () => null, query: () => ({ pending: true }) });
  const host = document.createElement('div');
  host.innerHTML = html;
  assert.equal(host.querySelectorAll('img').length, 0);
  for (const el of host.querySelectorAll('*')) for (const a of el.getAttributeNames()) assert.ok(!a.startsWith('on'), `event attribute ${a}`);
});

test('control: cssclasses of a shared note give only plain class names, never the app\'s own', async () => {
  const { noteClasses } = await import('../src/workspace/tools65.js');
  const got = noteClasses('---\ncssclasses: [wide, "x\\" onclick=alert(1)", dialog, "a b", .ok, url(x)]\n---\n', new Set(['dialog']));
  assert.deepEqual(got.filter((c) => !/^-?[A-Za-z_][A-Za-z0-9_-]*$/.test(c)), []);
  assert.ok(!got.includes('dialog'));
});
