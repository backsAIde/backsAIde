import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { colours, contrastOf, login, serverNote, state, watchConsole } from './util.js';

/**
 * The owner's work in the browser, in one session: sign-in, editing with live preview, link completion and following,
 * renaming with link update, quick switcher, command palette, reading view, XSS set, browser storage, both themes.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const shots = join(import.meta.dirname, 'screenshots');

test.beforeAll(async ({ browser }) => {
  mkdirSync(shots, { recursive: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  errors = watchConsole(page);
});

test.afterAll(async () => {
  await page.close();
});

const editor = () => page.locator('.cm-content');

async function openNote(name: string): Promise<void> {
  await page.keyboard.press('Control+o');
  await page.getByRole('combobox', { name: 'Schnellwechsler' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(page.locator('.inline-title')).toHaveText(name);
}

test('sign-in with key and one-time code; the session is an HttpOnly cookie', async () => {
  const s = state();
  await login(page, s.ownerToken, s.ownerCodes[0] ?? '');
  const cookies = await page.context().cookies();
  const session = cookies.find((c) => c.name === 'bsa_session');
  expect(session?.httpOnly).toBe(true);
  expect(session?.sameSite).toBe('Strict');
  await expect(page.getByRole('tree', { name: 'Ordner und Notizen' })).toContainText('Start');
});

test('quick switcher opens a note by a part of its name', async () => {
  await openNote('Einkauf');
  await expect(page.locator('.cm-content')).toContainText('Milch, Brot');
});

test('live preview hides the marks off the cursor line, link completion offers the notes, the link is followed', async () => {
  await page.keyboard.press('Alt+n');
  await page.locator('#prompt-input').fill('Testnotiz');
  await page.keyboard.press('Enter');
  await expect(page.locator('.inline-title')).toHaveText('Testnotiz');
  await editor().click();
  await page.keyboard.type('# Überschrift\n\nDas ist **fett** und ==markiert==.\n\nSiehe [[Pla');
  const option = page.locator('.cm-tooltip-autocomplete li', { hasText: 'Plan' }).first();
  await expect(option).toBeVisible();
  // CodeMirror ignores Enter for a few milliseconds after the list opens (against accidental picks).
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await page.keyboard.type(' und #thema\n\nletzte Zeile');
  // Off the cursor: no "**", no "# ", no "[[" visible, the link is shown as a link.
  const firstLine = page.locator('.cm-line').first();
  await expect(firstLine).toHaveText('Überschrift');
  await expect(page.locator('.cm-line', { hasText: 'Das ist' })).toHaveText('Das ist fett und markiert.');
  await expect(page.locator('.cm-lp-strong')).toHaveText('fett');
  await expect(page.locator('.cm-lp-wiki')).toHaveText('Plan');
  // Saved on the server with the full Markdown (live since 6.2: the server writes it back by itself).
  await expect(page.locator('.state')).toHaveText('Live');
  await expect.poll(async () => (await serverNote(page, state().personalId, 'Testnotiz.md')).content, { timeout: 10_000 }).toContain('letzte Zeile');
  const saved = await serverNote(page, state().personalId, 'Testnotiz.md');
  expect(saved.content).toContain('Das ist **fett** und ==markiert==.');
  expect(saved.content).toContain('[[Plan]]');
  await page.screenshot({ path: join(shots, 'live-preview-light.png') });
  // A click on the link follows it.
  await page.locator('.cm-lp-wiki').click();
  await expect(page.locator('.inline-title')).toHaveText('Plan');
  // The backlinks pane of Plan lists the new note.
  await expect(page.locator('aside.right')).toContainText('Testnotiz');
  await page.getByRole('button', { name: 'Zurück' }).first().click();
  await expect(page.locator('.inline-title')).toHaveText('Testnotiz');
});

test('the properties editor writes the front matter', async () => {
  await openNote('Plan');
  const props = page.getByRole('region', { name: 'Eigenschaften' }).or(page.locator('section.props'));
  await expect(props).toContainText('status');
  await page.getByLabel('Name der neuen Eigenschaft').fill('prioritaet');
  await page.getByRole('button', { name: 'Hinzufügen' }).click();
  await page.getByLabel('prioritaet', { exact: true }).fill('hoch');
  await page.getByLabel('prioritaet', { exact: true }).press('Tab');
  await expect.poll(async () => (await serverNote(page, state().personalId, 'Projekte/Plan.md')).content, { timeout: 10_000 }).toContain('prioritaet: hoch');
  const n = await serverNote(page, state().personalId, 'Projekte/Plan.md');
  expect(n.content).toMatch(/^---\n[\s\S]*prioritaet: hoch\n[\s\S]*---\n/);
  expect(n.content).toContain('# Plan');
});

test('renaming a note updates the links in other notes on the server', async () => {
  await openNote('Plan');
  await page.keyboard.press('Control+p');
  await page.getByRole('combobox', { name: 'Befehle' }).fill('umbenennen');
  await page.keyboard.press('Enter');
  const input = page.locator('#prompt-input');
  await input.fill('Projekte/Großer Plan');
  await page.keyboard.press('Enter');
  await expect(page.locator('.inline-title')).toHaveText('Großer Plan');
  await expect(page.locator('.banner', { hasText: 'mit Links angepasst' })).toBeVisible();
  const start = await serverNote(page, state().personalId, 'Start.md');
  expect(start.content).toContain('[[Großer Plan]]');
  const test = await serverNote(page, state().personalId, 'Testnotiz.md');
  expect(test.content).toContain('[[Großer Plan]]');
});

test('command palette runs commands; the outline jumps to a heading', async () => {
  await openNote('Großer Plan');
  await page.keyboard.press('Control+p');
  await page.getByRole('combobox', { name: 'Befehle' }).fill('Gliederung');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('list', { name: 'Gliederung' })).toContainText('Ziele');
  await page.getByRole('list', { name: 'Gliederung' }).getByRole('button', { name: 'Ziele' }).click();
  await expect(page.locator('.cm-activeLine')).toContainText('Ziele');
});

test('reading view renders the note; XSS attempts stay text', async () => {
  const s = state();
  const evil = [
    '# Angriff',
    '<script>window.__xss = 1</script>',
    '<img src=x onerror="window.__xss = 2">',
    '[klick](javascript:window.__xss=3)',
    '[daten](data:text/html,<script>alert(1)</script>)',
    '![bild](javascript:alert(1))',
    '<svg onload="window.__xss = 4"><circle r="5"/></svg>',
    '<a href="javascript:alert(1)">a</a> <iframe src="https://example.org"></iframe>',
    '[[" onmouseover="window.__xss=5]]',
    '![[" onerror="window.__xss=6.png]]',
    '> [!note" onclick="window.__xss=7] Titel',
    '> [!warning] <b onclick="window.__xss=9">Titel</b>\n> Inhalt mit <script>x</script>',
    '| a | <b onclick="x()">b</b> |\n|---|---|\n| `<script>` | **<i>ok</i>** |',
    '`<img src=x onerror=alert(1)>` <b>fett</b> <i onclick="x()">kursiv</i>',
    '```html\n<script>window.__xss=8</script>\n```',
    '![[Angriff]]',
  ].join('\n\n');
  const put = await page.request.put(`${s.base}/v3/vaults/${s.personalId}/notes`, { headers: { origin: s.base }, data: { path: 'Angriff.md', content: evil, baseRev: null } });
  expect(put.status()).toBe(200);
  await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  await openNote('Angriff');
  // Live preview with widgets (the table is rendered by the same safe renderer).
  await expect(page.locator('.cm-content')).toContainText('<script>window.__xss = 1</script>');
  await page.getByRole('button', { name: 'Lesen', exact: true }).click();
  const article = page.locator('article.reading');
  await expect(article).toBeVisible();
  await expect(article).toContainText('<script>window.__xss = 1</script>');
  await page.mouse.move(10, 10);
  await article.evaluate((root) => root.querySelectorAll('*').forEach((e) => { for (const type of ['mouseover', 'focus', 'load', 'error']) e.dispatchEvent(new Event(type, { bubbles: true })); }));
  await article.locator('.callout-title').first().click({ timeout: 2000 });
  const report = await article.evaluate((root) => ({
    xss: (window as unknown as { __xss?: number }).__xss ?? null,
    scripts: root.querySelectorAll('script, iframe, svg, object, embed').length,
    handlers: [...root.querySelectorAll('*')].filter((e) => [...e.attributes].some((a) => a.name.startsWith('on') || a.name === 'style')).length,
    badLinks: [...root.querySelectorAll('a[href]')].map((a) => a.getAttribute('href') ?? '').filter((h) => !/^(https?:|mailto:|#$|\/v[23]\/)/.test(h)),
    badImages: [...root.querySelectorAll('img')].map((i) => i.getAttribute('src') ?? '').filter((s) => !/^\/v[23]\//.test(s)),
  }));
  expect(report).toEqual({ xss: null, scripts: 0, handlers: 0, badLinks: [], badImages: [] });
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? null)).toBeNull();
});

test('search view: Obsidian syntax with highlighted lines, regex over the server, query blocks render results', async () => {
  const s = state();
  const put = async (path: string, content: string) => expect((await page.request.put(`${s.base}/v3/vaults/${s.personalId}/notes`, { headers: { origin: s.base }, data: { path, content, baseRev: null } })).status()).toBe(200);
  await put('Suche/Kaffee.md', 'Kaffee trinken\n- [ ] Kaffee kaufen #einkauf\n- [x] Kaffee gemahlen');
  await put('Suche/Tee.md', 'Tee trinken <b>fett</b>');
  await put('Suche/Abfrage.md', 'Oben\n\n```query\ntask-todo:kaffee\n```\n\n```query\n/kaf+ee\\s+ge/\n```\n');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
  await page.getByRole('tab', { name: 'Suche' }).click();
  const box = page.getByLabel('In allen Notizen suchen');
  await box.fill('task-todo:kaffee');
  const pane = page.locator('.search-pane');
  await expect(pane.getByRole('status')).toHaveText('1 Treffer');
  await expect(pane.locator('.results li')).toHaveCount(1);
  await expect(pane.locator('.results mark').first()).toHaveText('Kaffee');
  await expect(pane.locator('.snippet').first()).toContainText('Kaffee kaufen');
  await box.fill('trinken -kaffee');
  await expect(pane.locator('.results li')).toHaveCount(1);
  await expect(pane.locator('.results')).toContainText('<b>fett</b>');
  expect(await pane.locator('.results b').count()).toBe(0);
  await box.fill('/(/');
  await expect(pane.getByRole('alert')).toHaveText('Der reguläre Ausdruck ist ungültig.');
  await box.fill('/kaf+ee\\s+ka/');
  await expect(pane.getByRole('status')).toHaveText('1 Treffer', { timeout: 5000 });
  await expect(pane.locator('.results mark').first()).toHaveText('Kaffee ka');
  // Sort order and fuzzy mode.
  await box.fill('trinken');
  await pane.getByLabel('Sortierung').selectOption('name-desc');
  await expect(pane.locator('.results li > button.link').first()).toHaveText('Tee');
  await pane.getByRole('button', { name: '≈' }).click();
  await box.fill('kafee');
  await expect(pane.locator('.results li > button.link').first()).toHaveText('Kaffee');
  await pane.getByRole('button', { name: '≈' }).click();
  // A click on a matching line opens the note.
  await box.fill('gemahlen');
  await pane.locator('.snippet').first().click();
  // 9.0.0: the jump to the line comes a moment later; a quick switcher opened right away keeps the focus.
  await page.keyboard.press('Control+o');
  await page.waitForTimeout(300);
  await expect(page.getByRole('combobox', { name: 'Schnellwechsler' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.inline-title')).toHaveText('Kaffee');
  // The query blocks: in the reading view and in the live preview.
  await openNote('Abfrage');
  const lp = page.locator('.cm-content .query-embed');
  await expect(lp.first()).toContainText('1 Treffer');
  await page.getByRole('button', { name: 'Lesen', exact: true }).click();
  const blocks = page.locator('article.reading .query-embed');
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(0)).toContainText('Kaffee kaufen');
  // 6.5 (review 6.4c, F2): a regex block runs on the server only after a click.
  await blocks.nth(1).getByRole('button', { name: 'Ausführen' }).click();
  await expect(blocks.nth(1)).toContainText('Kaffee gemahlen', { timeout: 5000 });
  await blocks.nth(0).getByRole('link', { name: 'Kaffee' }).click();
  await expect(page.locator('.inline-title')).toHaveText('Kaffee');
  await page.getByRole('button', { name: 'Bearbeiten' }).click();
});

test('nothing of the notes or keys is kept in browser storage', async () => {
  const s = state();
  const found = await page.evaluate(async () => {
    const dbs = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : [];
    return { local: localStorage.length, session: sessionStorage.length, idb: dbs.length, caches: typeof caches === 'undefined' ? 0 : (await caches.keys()).length };
  });
  expect(found).toEqual({ local: 0, session: 0, idb: 0, caches: 0 });
  const html = await page.content();
  expect(html).not.toContain(s.ownerToken);
});

test('light and dark theme: text keeps a contrast of at least 4.5:1', async () => {
  for (const mode of ['Hell', 'Dunkel'] as const) {
    await page.getByRole('button', { name: 'Menü', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
    await page.getByRole('button', { name: mode, exact: true }).click();
    await page.getByRole('button', { name: 'Notizen', exact: true }).click();
    await openNote('Großer Plan');
    await page.evaluate(() => new Promise((r) => setTimeout(r, 200)));
    await page.screenshot({ path: join(shots, `workspace-${mode === 'Hell' ? 'light' : 'dark'}.png`) });
    for (const sel of ['.cm-line', '.muted', '.row-item .nm', '.tab', 'button.primary', '.crumb', '.statusbar', '.pane-body h3', '.state']) {
      for (const c of await colours(page, sel)) {
        if (!c.text || c.bg.length < 3) continue;
        const ratio = contrastOf(c.fg, c.bg);
        expect(ratio, `${mode}: ${sel} "${c.text}" ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  }
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Automatisch', exact: true }).click();
});

test('keyboard only: the explorer is a tree with arrow keys, dialogs keep the focus', async () => {
  await page.getByRole('button', { name: 'Notizen', exact: true }).click().catch(() => undefined);
  // 6.5: the sidebar keeps its tab (here: search from an earlier test), as in Obsidian.
  await page.getByRole('tab', { name: 'Dateien' }).click();
  const tree = page.getByRole('tree', { name: 'Ordner und Notizen' });
  await tree.getByRole('treeitem').first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('role'));
  expect(focused).toBe('treeitem');
  await page.keyboard.press('Control+p');
  await expect(page.getByRole('dialog', { name: 'Befehle' })).toBeVisible();
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Befehle' })).toHaveCount(0);
  expect(errors.filter((e) => !/favicon/.test(e)), 'no console errors (also no CSP violations)').toEqual([]);
});
