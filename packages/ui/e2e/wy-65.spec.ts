import { expect, test, type Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { zipSync, strToU8 } from 'fflate';
import { login, state, watchConsole } from './util.js';

/**
 * 6.5 in the browser: layout, bookmarks and workspaces kept on the server (nothing in browser storage), tab groups and
 * splits, page preview, outgoing links, graph with 10,000 notes (frame rate measured), math and Mermaid with their XSS
 * sets, PDF viewer without frames, CSS snippets that can neither run script nor reach a foreign address (CSP), Tag
 * Wrangler, file recovery, English interface.
 */

test.describe.configure({ mode: 'serial' });
// The graph measurement wants the GPU of the machine (Chromium's software renderer is the fallback when there is none).
test.use({ launchOptions: { args: process.env.BSA_E2E_SOFTWARE_GL ? [] : ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-gpu-rasterization'] } });

let page: Page;
let errors: string[] = [];
let listener: Server;
const leaks: string[] = [];
let foreign = '';

test.beforeAll(async ({ browser }) => {
  // A foreign address that records every request (a CSS snippet or a diagram must never reach it).
  listener = createServer((req, res) => {
    leaks.push(req.url ?? '');
    res.writeHead(200, { 'content-type': 'image/png', 'access-control-allow-origin': '*' });
    res.end();
  });
  await new Promise<void>((r) => listener.listen(0, '127.0.0.1', r));
  foreign = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  errors = watchConsole(page);
  const s = state();
  await login(page, s.ownerToken, s.ownerCodes[3] ?? '');
  // Earlier specs may have left another vault as the last one opened.
  await page.getByLabel('Tresor wählen').selectOption(s.personalId);
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
});

test.afterAll(async () => {
  // Leave the owner's work area as it was for the specs after this one.
  await api('PUT', `/v3/vaults/${state().personalId}/workspace`, { layout: null, bookmarks: [], workspaces: [], homepage: null, recent: [], snippets: [] }).catch(() => undefined);
  await page.close();
  listener.close();
});

const base = (): string => state().base;
const api = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, body?: unknown) => {
  const r = await page.request.fetch(`${base()}${path}`, { method, headers: { origin: base(), 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  return { status: r.status(), body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};
const put = (path: string, content: string) => api('PUT', `/v3/vaults/${state().personalId}/notes`, { path, content, baseRev: null });

/** Reload and wait until the work area stands (the saved layout is applied once the notes are there). */
async function reload(): Promise<void> {
  await page.reload();
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
  await page.waitForTimeout(600);
}

async function openNote(name: string): Promise<void> {
  await page.keyboard.press('Control+o');
  await page.getByRole('combobox', { name: 'Schnellwechsler' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(page.locator('.group.on .inline-title')).toHaveText(name);
}

async function command(name: string): Promise<void> {
  await page.keyboard.press('Control+p');
  await page.getByRole('combobox', { name: 'Befehle' }).fill(name);
  await page.keyboard.press('Enter');
}

test('tab groups and the layout live on the server: split, reload, same layout; nothing in browser storage', async () => {
  await openNote('Start');
  await command('Rechts teilen');
  await expect(page.locator('.group')).toHaveCount(2);
  await openNote('Einkauf');
  await command('Graph öffnen');
  await expect(page.locator('.group.on canvas.graph-gl')).toBeVisible();
  // The saved layout on the server: two groups, notes as `note`.
  await expect.poll(async () => JSON.stringify((await api('GET', `/v3/vaults/${state().personalId}/workspace`)).body.layout ?? {}), { timeout: 5000 }).toContain('"kind":"graph"');
  const saved = (await api('GET', `/v3/vaults/${state().personalId}/workspace`)).body;
  expect(JSON.stringify(saved.layout)).toContain('"note":"Start.md"');
  const storage = await page.evaluate(async () => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage), idb: (await indexedDB.databases?.())?.map((d) => d.name) ?? [] }));
  expect(storage).toEqual({ local: [], session: [], idb: [] });
  await reload();
  await expect(page.locator('.group')).toHaveCount(2);
  await expect(page.locator('.group').nth(0).getByRole('tab')).toHaveText(['Start']);
  await expect(page.locator('.group').nth(1).getByRole('tab')).toHaveText(['Einkauf', 'Graph']);
  // Back to one group for the following tests.
  await page.locator('.group').nth(1).getByRole('button', { name: 'Tab-Gruppe: Aktionen' }).click();
  await page.getByRole('menuitem', { name: 'Alle Tabs der Gruppe schließen' }).click();
  await expect(page.locator('.group')).toHaveCount(1);
});

test('both sidebars change width by dragging, also with the left one scrolled to its end; no sideways scrolling', async () => {
  for (const name of ['Linke Seitenleiste', 'Rechte Seitenleiste']) {
    const b = page.locator('.group.on .tabbar').getByRole('button', { name, exact: true });
    if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  }
  const left = page.locator('aside.side.left');
  // 7.1 (Pi test 21.11.2026): a long tag list scrolled to its end took the handle out of sight, and the handle itself
  // made the left sidebar scroll sideways.
  await left.evaluate((el) => {
    const d = document.createElement('div');
    d.className = 'e2e-tall';
    d.style.height = '3000px';
    el.appendChild(d);
    el.scrollTop = el.scrollHeight;
  });
  for (const side of ['left', 'right'] as const) {
    const aside = page.locator(`aside.side.${side}`);
    const hb = (await page.locator(`.resizer.${side}`).boundingBox())!;
    const w0 = (await aside.boundingBox())!.width;
    const x = hb.x + hb.width / 2;
    const y = hb.y + hb.height / 2;
    expect(await page.evaluate(([px, py]) => (document.elementFromPoint(px!, py!) as HTMLElement | null)?.className ?? '', [x, y])).toContain('resizer');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + (side === 'left' ? -60 : 60), y, { steps: 5 });
    await page.mouse.up();
    expect(Math.abs((await aside.boundingBox())!.width - (w0 - 60))).toBeLessThanOrEqual(2);
  }
  expect(await left.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await left.evaluate((el) => el.querySelector('.e2e-tall')?.remove());
});

test('bookmarks, workspaces, recent notes and the homepage are kept on the server and come back', async () => {
  await openNote('Einkauf');
  await command('Lesezeichen setzen');
  await page.locator('#prompt-input').fill('Einkaufszettel');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: 'Lesezeichen' }).click();
  await expect(page.getByRole('list', { name: 'Lesezeichen' })).toContainText('Einkaufszettel');
  await command('Arbeitsbereiche verwalten');
  await page.getByLabel('Name des Arbeitsbereichs').fill('Einkaufen');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  await page.getByRole('tab', { name: 'Zuletzt' }).click();
  await expect(page.getByRole('list', { name: 'Zuletzt geöffnet' })).toContainText('Einkauf');
  await expect.poll(async () => JSON.stringify((await api('GET', `/v3/vaults/${state().personalId}/workspace`)).body), { timeout: 5000 }).toContain('Einkaufen');
  await reload();
  await page.getByRole('tab', { name: 'Lesezeichen' }).click();
  await expect(page.getByRole('list', { name: 'Lesezeichen' })).toContainText('Einkaufszettel');
  await page.getByRole('list', { name: 'Lesezeichen' }).getByRole('button', { name: /Einkaufszettel/ }).click();
  await expect(page.locator('.group.on .inline-title')).toHaveText('Einkauf');
});

test('page preview on a link of the reading view; outgoing links with unlinked mentions', async () => {
  await put('Vorschau.md', 'Hier geht es zum [[Start]]. Auch Einkauf wird erwähnt.\n');
  await openNote('Vorschau');
  await page.getByRole('button', { name: 'Lesen', exact: true }).click();
  await page.locator('article.reading a[data-link]').first().hover();
  await expect(page.getByRole('tooltip')).toContainText('Willkommen');
  await page.mouse.move(5, 5);
  await page.locator('.ws-main').click({ position: { x: 300, y: 400 } });
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Ausgehend' }).click();
  await expect(page.locator('aside.right')).toContainText('Unverlinkte Erwähnungen');
  await expect(page.locator('aside.right')).toContainText('Einkauf');
});

test('math with KaTeX (fonts from this server) and Mermaid in strict mode; XSS attempts stay harmless', async () => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.evaluate(() => {
    (window as unknown as { __pwned?: number }).__pwned = 0;
  });
  page.on('dialog', (d) => {
    errors.push(`dialog: ${d.message()}`);
    void d.dismiss();
  });
  const note = [
    'Inline $E=mc^2$ und Block:',
    '',
    '$$\\int_0^1 x^2\\,dx$$',
    '',
    `$\\href{javascript:window.__pwned=1}{klick}$ $\\url{javascript:alert(1)}$ $\\htmlClass{x}{y}$ $\\includegraphics{${foreign}/k.png}$`,
    '',
    '```mermaid',
    'flowchart LR',
    '  A["<img src=x onerror=window.__pwned=2>"] --> B[Start]',
    `  click A "javascript:window.__pwned=3"`,
    `  C["<a href='javascript:alert(1)'>x</a>"] --> D(("${foreign}/m.png"))`,
    '  class B internal-link;',
    '```',
    '',
    '```mermaid',
    '%%{init: {"securityLevel": "loose", "flowchart": {"htmlLabels": true}}}%%',
    'flowchart TD',
    '  E["<b onmouseover=window.__pwned=4>fett</b>"] --> F',
    `  style F fill:url(${foreign}/s.png)`,
    '```',
  ].join('\n');
  expect((await put('Mathe.md', note)).status).toBe(200);
  await openNote('Mathe');
  await page.getByRole('button', { name: 'Lesen', exact: true }).click();
  const art = page.locator('.group.on article.reading');
  await expect(art.locator('.katex').first()).toBeVisible();
  await expect(art.locator('.math-block .katex-display')).toHaveCount(1);
  // The first diagram draws; the forged second one (init directive asking for loose mode and HTML labels) either
  // draws in strict mode or ends with a parse error: both are safe.
  await expect(art.locator('.mermaid-block.drawn svg').first()).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => art.locator('.mermaid-block[data-done]').count()).toBe(2);
  // Nothing of the attempts made it in: no javascript: links, no event attributes, no foreign images, no HTML in SVG.
  const bad = await art.evaluate((el) => ({
    js: [...el.querySelectorAll('[href]')].filter((a) => /javascript:/i.test(a.getAttribute('href') ?? '')).length,
    xlink: [...el.querySelectorAll('*')].filter((a) => /javascript:/i.test(a.getAttribute('xlink:href') ?? '')).length,
    on: [...el.querySelectorAll('*')].filter((n) => [...n.attributes].some((a) => a.name.startsWith('on'))).length,
    fo: el.querySelectorAll('foreignObject, script, iframe, img').length,
  }));
  expect(bad).toEqual({ js: 0, xlink: 0, on: 0, fo: 0 });
  // Clicking everything in the diagrams and the formulas runs nothing.
  for (const n of await art.locator('.mermaid-block svg g.node:not(.internal-link), .katex a').all()) await n.click({ force: true, timeout: 1000 }).catch(() => undefined);
  await art.locator('.mermaid-block svg').first().hover();
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBe(0);
  // Internal link of the diagram opens the note.
  await art.locator('.mermaid-block .internal-link').first().click();
  await expect(page.locator('.group.on .inline-title')).toHaveText('Start');
  // KaTeX fonts and styles only from this server; nothing reached the foreign address.
  expect(requests.filter((u) => !u.startsWith(base()) && !u.startsWith('data:'))).toEqual([]);
  expect(requests.some((u) => /\/fonts\/KaTeX_.*\.woff2$/.test(u))).toBe(true);
  expect(leaks).toEqual([]);
});

/** A small valid PDF with one page of text (offsets computed). */
function pdf(text: string): Buffer {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${`BT /F1 18 Tf 30 120 Td (${text}) Tj ET`.length} >>\nstream\nBT /F1 18 Tf 30 120 Td (${text}) Tj ET\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

test('PDF: viewer with pdf.js (worker from this server, no frames), text layer, embed with page', async () => {
  const bytes = pdf('Hallo PDF Welt');
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const up = await page.request.fetch(`${base()}/v3/vaults/${state().personalId}/files/${hash}`, { method: 'PUT', headers: { origin: base(), 'x-file-name': 'Handbuch.pdf' }, data: bytes });
  expect(up.status()).toBeLessThan(300);
  await put('Mit PDF.md', 'Siehe ![[Handbuch.pdf#page=1]] und [[Handbuch.pdf]].\n');
  await reload();
  await openNote('Mit PDF');
  await page.getByRole('button', { name: 'Lesen', exact: true }).click();
  await expect(page.locator('.group.on .pdf-embed canvas.pdf-page')).toBeVisible({ timeout: 15000 });
  await page.locator('.group.on article.reading a[data-pdf-open]').first().click();
  await expect(page.locator('.pdf-view .pdf-slot canvas')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.pdf-view .textLayer')).toContainText('Hallo PDF Welt');
  expect(await page.locator('iframe, embed, object').count()).toBe(0);
  await page.getByLabel('Im PDF suchen').fill('Welt');
  await page.keyboard.press('Enter');
  await expect(page.locator('.pdf-bar')).toContainText('Seiten: 1');
});

test('CSS snippets: CSS applies, but no foreign address and no script; the page CSP blocks a forged style too', async () => {
  const violations: string[] = [];
  await page.exposeFunction('__violation', (v: string) => violations.push(v));
  const evil = [
    '.markdown-rendered h1 { color: rgb(200, 0, 0); }',
    `.markdown-rendered p { background: url(${foreign}/leak?a); }`,
    `@import url("${foreign}/import.css");`,
    `@font-face { font-family: x; src: url(${foreign}/f.woff2); }`,
    `.markdown-rendered { background-image: \\75 rl(${foreign}/esc); }`,
    '.x { width: expression(alert(1)); behavior: url(x.htc); }',
    '</style><script>window.__pwned = 5</script>',
  ].join('\n');
  const r = await api('PUT', `/v3/vaults/${state().personalId}/workspace`, { snippets: [{ name: 'Böse', css: evil, on: true }] });
  const stored = (r.body.snippets as { css: string }[])[0]?.css ?? '';
  expect(stored).toContain('rgb(200, 0, 0)');
  expect(stored).not.toContain('127.0.0.1');
  expect(stored).not.toMatch(/@import|expression|behavior|<script/);
  await reload();
  await put('Gestaltet.md', '# Rote Überschrift\n\nText\n');
  await openNote('Gestaltet');
  await page.getByRole('button', { name: 'Lesen', exact: true }).click();
  await expect(page.locator('.group.on article.reading h1')).toHaveCSS('color', 'rgb(200, 0, 0)');
  await page.evaluate(() => document.addEventListener('securitypolicyviolation', (e) => void (window as unknown as { __violation(v: string): void }).__violation(`${e.violatedDirective} ${e.blockedURI}`)));
  // A style element with foreign addresses forged into the page (as a broken sanitiser would let through): the CSP
  // stops every load.
  await page.evaluate((f) => {
    const s = document.createElement('style');
    s.textContent = `@import url("${f}/import2.css"); .reading p { background: url(${f}/leak2); } @font-face { font-family: y; src: url(${f}/f2.woff2); } .reading p { font-family: y; }`;
    document.head.appendChild(s);
    const img = new Image();
    img.src = `${f}/img`;
  }, foreign);
  await page.waitForTimeout(800);
  expect(leaks).toEqual([]);
  expect(violations.some((v) => v.startsWith('img-src') || v.startsWith('style-src') || v.startsWith('font-src'))).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned ?? 0)).toBe(0);
  // `cssclasses`: a plain class gets applied, a class of the app itself does not.
  await put('Klassen.md', '---\ncssclasses: [breit, overlay]\n---\nText\n');
  await openNote('Klassen');
  await expect(page.locator('.group.on .note')).toHaveClass(/\bbreit\b/);
  await expect(page.locator('.group.on .note')).not.toHaveClass(/\boverlay\b/);
  await api('PUT', `/v3/vaults/${state().personalId}/workspace`, { snippets: [] });
});

test('Tag Wrangler renames a tag in all notes; file recovery shows the change and restores', async () => {
  await put('Tag A.md', 'Eins #reise/sommer\n');
  await put('Tag B.md', '---\ntags: [reise]\n---\nZwei\n');
  await reload();
  await page.getByRole('tab', { name: 'Tags' }).click();
  await page.getByRole('button', { name: 'Tag #reise umbenennen' }).click();
  await page.getByLabel('Neuer Name').fill('urlaub');
  await page.getByRole('dialog').getByRole('button', { name: 'Weiter', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('2 Notizen betroffen, 2 werden geändert.');
  await page.getByRole('dialog').getByRole('button', { name: 'Umbenennen', exact: true }).click();
  await expect.poll(async () => ((await api('GET', `/v3/vaults/${state().personalId}/note?path=Tag%20A.md`)).body.content as string) ?? '').toBe('Eins #urlaub/sommer\n');
  // The server renames note after note: under load Tag A can be done before Tag B (seen in the load run of 6.6).
  await expect.poll(async () => (await api('GET', `/v3/vaults/${state().personalId}/note?path=Tag%20B.md`)).body.content).toBe('---\ntags: [urlaub]\n---\nZwei\n');
  // File recovery of "Tag A": the version before the rename, with the change shown, then restored.
  await openNote('Tag A');
  await command('Dateiwiederherstellung');
  const dlg = page.getByRole('dialog', { name: 'Dateiwiederherstellung' });
  await dlg.locator('.versions-list button').first().click();
  await expect(dlg.locator('.diff .d-del')).toContainText('#reise/sommer');
  await expect(dlg.locator('.diff .d-add')).toContainText('#urlaub/sommer');
  await dlg.getByRole('button', { name: 'Wiederherstellen' }).click();
  await expect.poll(async () => (await api('GET', `/v3/vaults/${state().personalId}/note?path=Tag%20A.md`)).body.content).toBe('Eins #reise/sommer\n');
});

test('English interface: the person switches the language (kept on the server)', async () => {
  await page.getByRole('button', { name: /Menü/ }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await page.getByLabel('Sprache der Oberfläche').selectOption('en');
  // 7.4.4: the top bar speaks the chosen language right away.
  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Ribbon' }).getByRole('button', { name: 'Open graph view' })).toBeVisible();
  await reload();
  await expect(page.getByRole('tab', { name: 'Bookmarks' })).toBeVisible();
  const settings = await api('GET', '/v2/settings');
  expect(settings.body.language).toBe('en');
  await api('PUT', '/v2/settings', { ...settings.body, language: 'de' });
  await reload();
  await expect(page.getByRole('tab', { name: 'Lesezeichen' })).toBeVisible();
});

test('graph with 10,000 notes: frame rate while the layout runs, while panning and while zooming (measured)', async () => {
  // 7.4.5: the import of 10,000 notes alone takes about a minute on the test PC (one encrypted file with fsync each).
  test.setTimeout(420_000);
  const errorsBefore = errors.length;
  const made = await api('POST', '/v3/vaults', { name: 'Graph' });
  const vid = (made.body.vault as { id: string }).id;
  const N = 10_000;
  const files: Record<string, Uint8Array> = {};
  for (let i = 0; i < N; i++) files[`Ordner ${i % 40}/Notiz ${i}.md`] = strToU8(`Text [[Notiz ${(i * 7 + 3) % N}]] und [[Notiz ${(i * 13 + 5) % N}]] #t${i % 30}\n`);
  const zip = zipSync(files, { level: 1 });
  const ti = Date.now();
  const imp = await page.request.fetch(`${base()}/v3/vaults/${vid}/import?name=graph.zip`, { method: 'POST', headers: { origin: base(), 'content-type': 'application/zip' }, data: Buffer.from(zip), timeout: 180_000 });
  expect(imp.status()).toBe(200);
  console.log(`GRAPH-IMPORT ${N} notes: ${Date.now() - ti} ms`);
  const tr = Date.now();
  await reload();
  await page.getByLabel('Tresor wählen').selectOption(vid);
  await expect(page.locator('.welcome')).toContainText('10.000 Notizen', { timeout: 60_000 });
  console.log(`GRAPH-OPEN-VAULT: ${Date.now() - tr} ms`);
  const dom = await page.evaluate(() => ({ all: document.querySelectorAll('*').length, rows: document.querySelectorAll('.tree [role="treeitem"], .tree .row-item, .navitem').length }));
  console.log(`GRAPH-DOM ${JSON.stringify(dom)}`);
  // 7.4.5: a large vault starts with its folders closed (10,000 notes had put 10,040 tree rows, 40,000 elements, on the page).
  expect(dom.rows).toBeLessThan(200);
  const t0 = Date.now();
  // 7.4.5: the palette input by its label, not by role: with 10,000 notes a role query computes the accessible name of
  // every element of the page and took most of a minute in the test tool, not in backsAIde (CPU profile).
  await page.keyboard.press('Control+p');
  await page.locator('input[aria-label="Befehle"]').fill('Graph öffnen');
  await page.keyboard.press('Enter');
  const gl = page.locator('.group.on canvas.graph-gl');
  await expect(gl).toHaveAttribute('data-nodes', String(N), { timeout: 60_000 });
  const opened = Date.now() - t0;
  console.log(`GRAPH-OPEN: ${opened} ms`);
  const webgl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'));
  // Let the first layout settle a little, then measure while the simulation runs and while panning.
  await page.waitForTimeout(1000);
  const fps = async (ms: number, act: () => Promise<void>): Promise<number> => {
    const f0 = Number(await gl.getAttribute('data-frames'));
    const s0 = Date.now();
    await act();
    const rest = ms - (Date.now() - s0);
    if (rest > 0) await page.waitForTimeout(rest);
    return ((Number(await gl.getAttribute('data-frames')) - f0) * 1000) / (Date.now() - s0);
  };
  const box = (await page.locator('.group.on canvas.graph-top').boundingBox()) ?? { x: 400, y: 200, width: 600, height: 400 };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const running = await fps(3000, async () => undefined);
  const costs: string[] = [];
  for (let i = 0; i < 5; i++) {
    costs.push((await gl.getAttribute('data-cost')) ?? '');
    await page.waitForTimeout(200);
  }
  const renderer = await page.evaluate(() => {
    const g = document.createElement('canvas').getContext('webgl');
    const ext = g?.getExtension('WEBGL_debug_renderer_info');
    return g && ext ? String(g.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'none';
  });
  console.log('GRAPH-COST step,draw,names ms:', costs.join(' | '), 'renderer:', renderer);
  // Input on every frame of the page (as a hand on a touchpad gives it), so the count shows what the drawing manages,
  // not how fast the test can send events: panning by dragging, then zooming with the wheel, 3 s each.
  const drive = (kind: 'pan' | 'zoom', ms: number): Promise<number> => page.evaluate(({ kind, ms, x, y }) => new Promise<number>((done) => {
    const c = document.querySelector<HTMLCanvasElement>('.group.on canvas.graph-top');
    const g = document.querySelector<HTMLCanvasElement>('.group.on canvas.graph-gl');
    if (!c || !g) return done(0);
    const f0 = Number(g.dataset.frames);
    const t0 = performance.now();
    const opts = (px: number, py: number): PointerEventInit => ({ pointerId: 7, clientX: px, clientY: py, bubbles: true, button: 0, buttons: 1, pointerType: 'mouse' });
    if (kind === 'pan') c.dispatchEvent(new PointerEvent('pointerdown', opts(x, y)));
    let i = 0;
    const step = (): void => {
      const t = performance.now() - t0;
      if (t >= ms) {
        if (kind === 'pan') c.dispatchEvent(new PointerEvent('pointerup', opts(x, y)));
        return done(((Number(g.dataset.frames) - f0) * 1000) / t);
      }
      i++;
      if (kind === 'pan') c.dispatchEvent(new PointerEvent('pointermove', opts(x + 150 * Math.cos(i / 10), y + 100 * Math.sin(i / 10))));
      else c.dispatchEvent(new WheelEvent('wheel', { clientX: x + 300, clientY: y + 200, deltaY: i % 40 < 20 ? -40 : 40, bubbles: true, cancelable: true }));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), { kind, ms, x: box.x + 12, y: box.y + 12 });
  const panning = await drive('pan', 3000);
  const zooming = await drive('zoom', 3000);
  void cx;
  void cy;
  test.info().annotations.push({ type: 'graph-10k', description: JSON.stringify({ nodes: N, webgl, openedMs: opened, fpsSimulating: Math.round(running), fpsPanning: Math.round(panning), fpsZooming: Math.round(zooming) }) });
  console.log(`GRAPH-10K ${JSON.stringify({ nodes: N, webgl, openedMs: opened, fpsSimulating: Math.round(running), fpsPanning: Math.round(panning), fpsZooming: Math.round(zooming) })}`);
  // The big vault goes again (the specs after this one see the vaults of the harness only).
  await page.getByLabel('Tresor wählen').selectOption(state().personalId);
  expect((await api('DELETE', `/v3/vaults/${vid}`)).status).toBe(200);
  // Target 30 fps on a PC with a GPU (measured here on an Intel HD Graphics 520); with Chromium's software renderer
  // (BSA_E2E_SOFTWARE_GL=1, no GPU) the picture drops its resolution while moving; under full CPU load
  // (BSA_E2E_CPU_LOAD=1, the robustness run) the bar is lower too.
  expect(panning).toBeGreaterThan(process.env.BSA_E2E_SOFTWARE_GL || process.env.BSA_E2E_CPU_LOAD ? 8 : 30);
  expect(zooming).toBeGreaterThan(process.env.BSA_E2E_SOFTWARE_GL || process.env.BSA_E2E_CPU_LOAD ? 8 : 30);
  expect(errors.slice(errorsBefore).filter((e) => !/WebGL|GPU stall|GL Driver/i.test(e))).toEqual([]);
});
