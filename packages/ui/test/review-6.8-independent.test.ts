import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardSvg, wrapText } from '../src/pinnwand/export.js';
import { resolveFile, safeUrl, type CardHost } from '../src/pinnwand/Cards.js';
import { color, type Card, type Edge } from '../src/pinnwand/model.js';
import { cleanFileName } from '../src/download.js';

/**
 * Independent review of 6.8 (page). Tests named "R68-n" reproduce a finding and FAIL on the 6.8 candidate; tests
 * named "control" check that an attack is blocked and pass.
 */

const card = (p: Partial<Card>): Card => ({ id: 'c', art: 'text', x: 0, y: 0, w: 250, h: 120, farbe: null, text: '', datei: '', abschnitt: '', url: '', titel: '', hintergrund: '', hintergrundStil: '', z: 0, ...p });

/** A host whose person may read only `Offen.md` and the attachment `bild.png`. */
function host(): CardHost {
  const notes = new Map([['Offen.md', { path: 'Offen.md', content: 'Offener Inhalt' }]]);
  const ws = { notes, source: { fileUrl: (h: string) => `/files/${h}` } } as unknown as CardHost['ws'];
  return { ws, path: 'Board.pinnwand', files: [{ hash: 'h1', name: 'bild.png' }], engine: null, openLink: () => undefined, say: () => undefined };
}

// ---------------------------------------------------------------- R68-8: export text wrapping backtracks

test('R68-8a: wrapText (PNG/SVG/PDF export of text and note cards) is linear on "[[" + long text', () => {
  const t = performance.now();
  wrapText(`[[${'a'.repeat(20_000)}`, 200, 5);
  const ms = performance.now() - t;
  assert.ok(ms < 200, `20,000 characters took ${ms.toFixed(0)} ms (quadratic; a 400 KB card freezes the tab for minutes)`);
});

test('R68-8b: wrapText is linear on a run of "["', () => {
  const t = performance.now();
  wrapText('['.repeat(1_500), 200, 5);
  const ms = performance.now() - t;
  assert.ok(ms < 200, `1,500 "[" took ${ms.toFixed(0)} ms (cubic)`);
});

// ---------------------------------------------------------------- R68-9: export file names keep bidi controls

test('R68-9 (page part): export file names drop Unicode bidi/format controls (U+202E spoofs the extension)', () => {
  const name = cleanFileName('Rechnung‮gnp.exe');
  assert.ok(!/[‎‏‪-‮⁦-⁩]/.test(name), JSON.stringify(name));
});

// ---------------------------------------------------------------- controls

test('control: a hidden note and a missing file resolve the same (null), attachments only from the readable list', () => {
  const h = host();
  assert.equal(resolveFile(h, 'Geheim/Gehalt.md'), null);
  assert.equal(resolveFile(h, 'Gibt es nicht.md'), null);
  assert.deepEqual(resolveFile(h, 'Offen.md'), { kind: 'note', path: 'Offen.md' });
  assert.equal(resolveFile(h, 'Geheim/anderes.png'), null);
});

test('control: the exported SVG escapes card text, titles and labels and shows hidden files as "not found"', async () => {
  const h = host();
  const cards = [
    card({ id: 'a', text: '<script>alert(1)</script> "x" & y' }),
    card({ id: 'g', art: 'gruppe', titel: '</text><script>alert(2)</script>', x: -50, y: -50, w: 600, h: 400 }),
    card({ id: 'f', art: 'datei', datei: 'Geheim/Gehalt.md', x: 300 }),
    card({ id: 'o', art: 'datei', datei: 'Offen.md', x: 600 }),
    card({ id: 'l', art: 'link', url: 'javascript:alert(3)', x: 900 }),
  ];
  const edges: Edge[] = [{ id: 'e', von: 'a', nach: 'f', vonSeite: null, nachSeite: null, vonEnde: 'keins', nachEnde: 'pfeil', farbe: null, beschriftung: '"><script>alert(4)</script>', z: 0 }];
  const { svg } = await boardSvg(h, cards, edges);
  assert.ok(!/<script/i.test(svg), svg);
  assert.ok(!svg.includes('javascript:alert(3)"'), 'javascript: URL must not become an attribute');
  assert.ok(svg.includes('Offener Inhalt'));
  assert.ok(!svg.includes('Gehalt</text>') || svg.includes('Geheim/Gehalt.md'));
});

test('control: link cards accept only http(s); colours only presets or hex', () => {
  for (const u of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', ' javascript:alert(1)', 'blob:https://a/b']) assert.equal(safeUrl(u), null, u);
  assert.equal(safeUrl('https://example.org/a?b'), 'https://example.org/a?b');
  for (const c of ['red;background:url(x)', '#fff;x', 'var(--x)', '7', '#ggg']) assert.equal(color(c), null, c);
  assert.equal(color('#a1B2c3'), '#a1B2c3');
});

test('control: export file names lose path parts and reserved characters', () => {
  assert.equal(cleanFileName('..\\..\\Windows\\win.ini'), 'win.ini');
  assert.equal(cleanFileName('a\u0000b\nc.svg'), 'a b c.svg');
  assert.equal(cleanFileName('x'.repeat(500)).length, 120);
});
