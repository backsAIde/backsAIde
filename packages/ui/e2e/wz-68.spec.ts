import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { Client, must, totp } from './harness.js';
import { freshOwnerCode, login, serverNote, state, watchConsole } from './util.js';

/**
 * 6.8 Pinnwand in the browser: a board with every kind of card, a hidden file shown like a missing one, adding and
 * editing cards, connections, undo, two people moving cards at the same time, 500 cards measured in frames per second,
 * the exports (PNG, SVG, JSON Canvas, Markdown), an Obsidian canvas file converted, and a board embedded in a note.
 * Own vault "Pinnwände"; test data only.
 */

test.describe.configure({ mode: 'serial' });
// Like the graph measurement (6.5): Chromium with the graphics card; BSA_E2E_SOFTWARE_GL=1 measures without.
test.use({ launchOptions: { args: process.env.BSA_E2E_SOFTWARE_GL ? [] : ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11', '--enable-gpu-rasterization'] } });

let page: Page;
let errors: string[] = [];
let vault = '';
let paulaSid = '';

const base = (): string => state().base;
const api = async (p: Page, method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown) => {
  const r = await p.request.fetch(`${base()}${path}`, { method, headers: { origin: base(), 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  return { status: r.status(), body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};
const put = (path: string, content: string) => api(page, 'PUT', `/v3/vaults/${vault}/notes`, { path, content, baseRev: null });

const card = (id: string, fields: string): string => `    {"id":"${id}",${fields}}`;
const board = (cards: string[], edges: string[] = []): string => `{\n  "format": "backsaide-pinnwand",\n  "version": 1,\n  "karten": [\n${cards.join(',\n')}\n  ],\n  "verbindungen": [${edges.length ? `\n${edges.join(',\n')}\n  ` : ''}]\n}\n`;

const PLAN = board([
  card('gruppe1', '"art":"gruppe","x":-40,"y":-80,"breite":1400,"hoehe":620,"farbe":"4","titel":"Projekt Alpha"'),
  card('text1', '"art":"text","text":"# Idee\\n\\nEin **wichtiger** Punkt","x":0,"y":0,"breite":260,"hoehe":160,"farbe":"1"'),
  card('notiz1', '"art":"datei","datei":"Projekt.md","x":320,"y":0,"breite":300,"hoehe":220'),
  card('geheim1', '"art":"datei","datei":"Geheim/Gehalt.md","x":660,"y":0,"breite":300,"hoehe":220'),
  card('fehlt1', '"art":"datei","datei":"Gibt es nicht.md","x":1000,"y":0,"breite":300,"hoehe":220'),
  card('link1', '"art":"link","url":"https://example.org/seite","x":0,"y":300,"breite":300,"hoehe":120'),
], ['    {"id":"kante1","von":"text1","vonSeite":"rechts","nach":"notiz1","nachSeite":"links","beschriftung":"führt zu"}']);

const BIG = board(Array.from({ length: 500 }, (_, i) => card(`k${i}`, `"art":"text","text":"Karte ${i} mit **etwas** Text","x":${(i % 25) * 300},"y":${Math.floor(i / 25) * 200},"breite":260,"hoehe":140`)));

async function openNote(p: Page, name: string): Promise<void> {
  await p.keyboard.press('Control+o');
  await p.getByRole('combobox', { name: 'Schnellwechsler' }).fill(name);
  await p.keyboard.press('Enter');
  await expect(p.locator('.group.on .inline-title')).toHaveText(name);
}

const boardOf = (p: Page) => p.locator('.group.on .pinnwand');

async function openAs(browser: Browser, sid: string, name: string): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: 'bsa_session', value: sid, url: base(), httpOnly: true, sameSite: 'Strict' }]);
  const p = await ctx.newPage();
  const errs = watchConsole(p);
  await p.goto(base());
  await expect(p.locator('.ws')).toBeVisible();
  await p.getByLabel('Tresor wählen').selectOption(vault);
  await openNote(p, name);
  return { ctx, page: p, errors: errs };
}

/** Drags a card by (dx, dy) screen pixels, grabbed at a point where the card itself (no link, no handle) is on top. */
async function dragCard(p: Page, id: string, dx: number, dy: number): Promise<void> {
  const at = await boardOf(p).locator(`.pw-card[data-id="${id}"]`).evaluate((el) => {
    const r = el.getBoundingClientRect();
    for (let fy = 0.1; fy < 1; fy += 0.1) {
      for (let fx = 0.1; fx < 1; fx += 0.1) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        const hit = document.elementFromPoint(x, y);
        if (hit && hit.closest('.pw-card') === el && !hit.closest('a,button,.pw-handle,.pw-resize')) return { x, y };
      }
    }
    return null;
  });
  if (!at) throw new Error(`card ${id} cannot be grabbed`);
  const { x, y } = at;
  await p.mouse.move(x, y);
  await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(x + (dx * i) / 8, y + (dy * i) / 8);
  await p.mouse.up();
}

const cardsOf = (text: string): Record<string, Record<string, unknown>> => Object.fromEntries((JSON.parse(text) as { karten: Record<string, unknown>[] }).karten.map((k) => [String(k.id), k]));

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  const s = state();
  for (let attempt = 0; ; attempt++) {
    try {
      await login(page, s.ownerToken, await freshOwnerCode());
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
      await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    }
  }
  vault = String(((await api(page, 'POST', '/v3/vaults', { name: 'Pinnwände' })).body.vault as { id: string }).id);
  await put('Projekt.md', '# Projekt\n\nDer **Plan** für Alpha.\n');
  await put('Geheim/Gehalt.md', '# Gehalt\n\nGEHEIM 5000\n');
  await put('Plan.pinnwand', PLAN);
  await put('Groß.pinnwand', BIG);
  await put('Mit Pinnwand.md', '# Übersicht\n\n![[Plan.pinnwand]]\n');
  await put('Alt.canvas', readFileSync(join(import.meta.dirname, '..', '..', 'core', 'test', 'fixtures', 'canvas', 'jsoncanvas-sample.canvas'), 'utf8'));
  await put('Liste.base', 'filters: file.inFolder("Geheim") || file.name == "Projekt.md"\nviews:\n  - type: table\n    name: Alle\n    order: [file.name]\n');
  // Paula edits the boards but may not see the folder "Geheim".
  const made = (await api(page, 'POST', '/v3/users', { name: 'Paula Pinn', role: 'member' })).body as { id: string; pairing: { code: string } };
  must({ status: (await api(page, 'PUT', `/v3/vaults/${vault}/members/${made.id}`, { role: 'editor' })).status, body: {} }, 'member');
  must({ status: (await api(page, 'PUT', `/v3/vaults/${vault}/rules`, { userId: made.id, folder: 'Geheim', role: 'none' })).status, body: {} }, 'rule');
  const paired = must(await new Client(s.base, null, '').call<{ token: string }>('POST', '/v2/pair', { code: made.pairing.code, label: 'Paula Laptop' }), 'pair');
  const pc = new Client(s.base, paired.token, 'e2e8'.repeat(8));
  const pb = must(await pc.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'mfa');
  const pa = must(await pc.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(pb.secret) }), 'mfa on');
  const web = new Client(s.base, null, '');
  must(await web.call('POST', '/v2/session', { token: paired.token, code: pa.backup[0] }), 'paula session');
  paulaSid = /bsa_session=([^;]+)/.exec(web.cookie)?.[1] ?? '';
  const settings = (await api(page, 'GET', '/v2/settings')).body;
  must({ status: (await api(page, 'PUT', '/v2/settings', { ...settings, lastVault: vault })).status, body: {} }, 'settings');
  await page.reload();
  await page.getByLabel('Tresor wählen').selectOption(vault);
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
});

test.afterAll(async () => {
  await page.close();
});

test('a board shows every kind of card, the group, the connection and its label', async () => {
  await openNote(page, 'Plan.pinnwand');
  const b = boardOf(page);
  await expect(b).toHaveAttribute('data-editable', '1');
  await expect(b.locator('.pw-card')).toHaveCount(6);
  await expect(b.locator('.pw-card[data-id="text1"] h1')).toHaveText('Idee');
  await expect(b.locator('.pw-card[data-id="text1"] strong')).toHaveText('wichtiger');
  await expect(b.locator('.pw-card[data-id="notiz1"]')).toContainText('Der Plan für Alpha.');
  await expect(b.locator('.pw-card[data-id="geheim1"]')).toContainText('GEHEIM 5000');
  await expect(b.locator('.pw-card[data-id="fehlt1"] .pw-missing')).toHaveText('Datei nicht gefunden: Gibt es nicht.md');
  const link = b.locator('.pw-card[data-id="link1"] a');
  await expect(link).toHaveAttribute('href', 'https://example.org/seite');
  await expect(link).toHaveAttribute('rel', /noopener/);
  // No frames: the page's CSP has frame-src 'none'; a web card is a link card.
  await expect(b.locator('iframe')).toHaveCount(0);
  await expect(b.locator('.pw-card[data-id="gruppe1"] .pw-group-label')).toHaveText('Projekt Alpha');
  await expect(b.locator('.pw-edge[data-edge="kante1"] .pw-edge-line')).toHaveCount(1);
  await expect(b.locator('.pw-edge-label')).toHaveText('führt zu');
});

test('a file the person may not see looks exactly like a missing file; nothing of it is fetched', async ({ browser }) => {
  const p = await openAs(browser, paulaSid, 'Plan.pinnwand');
  const requests: string[] = [];
  p.page.on('request', (r) => requests.push(r.url()));
  const b = boardOf(p.page);
  await expect(b.locator('.pw-card')).toHaveCount(6);
  const hidden = b.locator('.pw-card[data-id="geheim1"]');
  const missing = b.locator('.pw-card[data-id="fehlt1"]');
  await expect(hidden.locator('.pw-missing')).toHaveText('Datei nicht gefunden: Geheim/Gehalt.md');
  await expect(hidden).not.toContainText('GEHEIM');
  const shape = async (l: typeof hidden) => l.evaluate((el) => el.innerHTML.replace(/data-id="[^"]*"/, '').replace(/Geheim\/Gehalt\.md|Gibt es nicht\.md/, 'X').replace(/(left|top|width|height): [^;]*;/g, ''));
  expect(await shape(hidden)).toBe(await shape(missing));
  await p.page.waitForTimeout(500);
  expect(requests.filter((u) => /Gehalt/i.test(decodeURIComponent(u)))).toEqual([]);
  expect(p.errors).toEqual([]);
  await p.ctx.close();
});

test('adding a text card, editing it, a connection by dragging a handle, undo and redo', async () => {
  const b = boardOf(page);
  const vp = b.locator('.pw-viewport');
  const box = await vp.boundingBox();
  if (!box) throw new Error('no board');
  // Double click on the empty board below the cards: a new text card in edit mode.
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height - 120);
  const area = b.locator('.pw-textarea');
  await expect(area).toBeVisible();
  await area.fill('Neue Karte vom Test');
  await area.press('Escape');
  await expect.poll(async () => (await serverNote(page, vault, 'Plan.pinnwand')).content, { timeout: 10_000 }).toContain('Neue Karte vom Test');
  const after = cardsOf((await serverNote(page, vault, 'Plan.pinnwand')).content);
  const newId = Object.keys(after).find((id) => after[id]?.text === 'Neue Karte vom Test') ?? '';
  expect(newId).toMatch(/^[0-9a-f]{16}$/);
  // Connect the link card to the new card through its bottom handle.
  const from = b.locator('.pw-card[data-id="link1"]');
  await from.hover();
  const handle = from.locator('.pw-handle-unten');
  const hb = await handle.boundingBox();
  const tb = await b.locator(`.pw-card[data-id="${newId}"]`).boundingBox();
  if (!hb || !tb) throw new Error('no handle or target');
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await serverNote(page, vault, 'Plan.pinnwand')).content, { timeout: 10_000 }).toMatch(new RegExp(`"von":"link1","vonSeite":"unten","nach":"${newId}"`));
  // Undo takes the connection away again, redo brings it back.
  await vp.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await serverNote(page, vault, 'Plan.pinnwand')).content, { timeout: 10_000 }).not.toContain('"von":"link1"');
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await serverNote(page, vault, 'Plan.pinnwand')).content, { timeout: 10_000 }).toContain('"von":"link1"');
  // Colour through the selection bar.
  await b.locator(`.pw-card[data-id="${newId}"]`).click();
  await b.locator('[data-sel="color"]').click();
  await b.locator('[data-color="5"]').click();
  await expect.poll(async () => cardsOf((await serverNote(page, vault, 'Plan.pinnwand')).content)[newId]?.farbe, { timeout: 10_000 }).toBe('5');
});

test('two people move different cards at the same time; both moves end up everywhere', async ({ browser }) => {
  const other = await openAs(browser, paulaSid, 'Plan.pinnwand');
  const before = cardsOf((await serverNote(page, vault, 'Plan.pinnwand')).content);
  await Promise.all([dragCard(page, 'text1', 0, 120), dragCard(other.page, 'link1', 200, 0)]);
  await expect.poll(async () => {
    const now = cardsOf((await serverNote(page, vault, 'Plan.pinnwand')).content);
    return [Number(now.text1?.y) > Number(before.text1?.y), Number(now.link1?.x) > Number(before.link1?.x)];
  }, { timeout: 10_000 }).toEqual([true, true]);
  const server = cardsOf((await serverNote(page, vault, 'Plan.pinnwand')).content);
  for (const p of [page, other.page]) {
    await expect(boardOf(p).locator('.pw-card[data-id="text1"]')).toHaveCSS('top', `${String(server.text1?.y)}px`);
    await expect(boardOf(p).locator('.pw-card[data-id="link1"]')).toHaveCSS('left', `${String(server.link1?.x)}px`);
  }
  expect(other.errors).toEqual([]);
  await other.ctx.close();
});

test('exports: PNG, SVG, JSON Canvas and a Markdown outline', async () => {
  const b = boardOf(page);
  const grab = async (format: string): Promise<{ name: string; data: Buffer }> => {
    await b.locator('[data-export-menu]').click();
    const [dl] = await Promise.all([page.waitForEvent('download'), b.locator(`[data-export="${format}"]`).click()]);
    const chunks = (await (await dl.createReadStream()).toArray()) as Buffer[];
    return { name: dl.suggestedFilename(), data: Buffer.concat(chunks) };
  };
  const png = await grab('png');
  expect(png.name).toBe('Plan.png');
  expect(png.data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png.data.length).toBeGreaterThan(5000);
  const svg = await grab('svg');
  expect(svg.name).toBe('Plan.svg');
  expect(svg.data.toString('utf8')).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  expect(svg.data.toString('utf8')).toContain('Projekt Alpha');
  expect(svg.data.toString('utf8')).not.toContain('<script');
  const canvas = await grab('canvas');
  expect(canvas.name).toBe('Plan.canvas');
  const jc = JSON.parse(canvas.data.toString('utf8')) as { nodes: { id: string; type: string }[]; edges: { fromNode: string; label?: string }[] };
  expect(jc.nodes.find((n) => n.id === 'gruppe1')?.type).toBe('group');
  expect(jc.edges.find((e) => e.fromNode === 'text1')?.label).toBe('führt zu');
  const md = await grab('markdown');
  expect(md.name).toBe('Plan.md');
  expect(md.data.toString('utf8')).toContain('# Plan');
});

test('500 cards: panning stays smooth (frames per second measured)', async () => {
  await openNote(page, 'Groß.pinnwand');
  const b = boardOf(page);
  await expect(b).toHaveAttribute('data-cards', '500');
  const fps = await b.locator('.pw-viewport').evaluate(async (el) => {
    let frames = 0;
    const t0 = performance.now();
    await new Promise<void>((done) => {
      const tick = (): void => {
        frames++;
        el.dispatchEvent(new WheelEvent('wheel', { deltaX: 12, deltaY: 6, bubbles: true, cancelable: true }));
        if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
        else done();
      };
      requestAnimationFrame(tick);
    });
    return (frames * 1000) / (performance.now() - t0);
  });
  test.info().annotations.push({ type: 'fps', description: `500 Karten, Schwenken: ${fps.toFixed(1)} Bilder/s` });
  console.log(`[6.8] 500 cards panning: ${fps.toFixed(1)} fps`);
  expect(fps).toBeGreaterThan(process.env.BSA_E2E_SOFTWARE_GL || process.env.BSA_E2E_CPU_LOAD ? 15 : 30);
  // Zooming out shows more cards; the page still answers.
  await b.locator('button[aria-label="Alles zeigen"]').click();
  await expect(b.locator('.pw-card').first()).toBeVisible();
});

test('an Obsidian canvas file is shown read-only and converted into a Pinnwand with one click', async () => {
  await openNote(page, 'Alt.canvas');
  const view = page.locator('.group.on .pw-canvas-file');
  await expect(view.locator('.pw-card')).toHaveCount(5);
  await expect(view.locator('.pinnwand')).toHaveAttribute('data-editable', '0');
  await view.locator('[data-convert]').click();
  await expect(page.locator('.group.on .inline-title')).toHaveText('Alt.pinnwand');
  const made = await serverNote(page, vault, 'Alt.pinnwand');
  expect(made.content).toMatch(/^\{\n {2}"format": "backsaide-pinnwand"/);
  expect(Object.keys(cardsOf(made.content))).toHaveLength(5);
});

test('a board embedded in a note shows read-only in the reading view', async () => {
  await openNote(page, 'Mit Pinnwand');
  await page.locator('.group.on .notebar').getByRole('button', { name: 'Lesen' }).click();
  const emb = page.locator('.group.on .reading .pinnwand.pw-embedded');
  await expect(emb.locator('.pw-card[data-id="text1"]')).toBeVisible({ timeout: 15_000 });
  await expect(emb).toHaveAttribute('data-editable', '0');
  expect(errors).toEqual([]);
});

test('an Obsidian base is shown read-only and converted into an Ansicht that shows the same rows', async () => {
  await openNote(page, 'Liste.base');
  const view = page.locator('.group.on .pw-canvas-file');
  await expect(view.locator('.base-table tbody tr')).toHaveCount(2);
  await expect(page.locator('.group.on .notebar .seg')).toHaveCount(0);
  await view.locator('[data-convert-base]').click();
  await expect(page.locator('.group.on .inline-title')).toHaveText('Liste.ansicht');
  await expect(page.locator('.group.on .base-view.full .base-table tbody tr')).toHaveCount(2);
  const made = await serverNote(page, vault, 'Liste.ansicht');
  expect(JSON.parse(made.content)).toMatchObject({ format: 'backsaide-ansicht', version: 1, ansichten: [{ art: 'tabelle', name: 'Alle', spalten: ['file.name'] }] });
  expect(errors).toEqual([]);
});
