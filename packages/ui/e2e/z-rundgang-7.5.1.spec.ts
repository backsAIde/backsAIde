import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.5.1: a walk through the work area like a person does it. Every view that can be opened as a tab is opened, then
 * another tab is shown, then the view again, three rounds. Found in the installer test on a test VM (24.11.2026): showing
 * the graph tab a second time emptied the whole page ("Cannot destructure property 'ws' of undefined"); the single
 * tests always opened each view only once. Page errors and console errors fail the walk.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
// The work area layout before the walk: put back afterwards, so later specs find their own layout (wy-65).
let layoutBefore: unknown = null;
const s = () => state();
const wsUrl = (): string => `${s().base}/v3/vaults/${s().personalId}/workspace`;
const put = (path: string, content: string) =>
  page.request.put(`${s().base}/v3/vaults/${s().personalId}/notes`, { headers: { origin: s().base }, data: { path, content, baseRev: null } });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  await login(page, s().ownerToken, await freshOwnerCode());
  layoutBefore = ((await (await page.request.get(wsUrl(), { headers: { origin: s().base } })).json()) as { layout?: unknown }).layout ?? null;
  // Own names: other specs make notes called "Start" (the quick switcher would pick one of those).
  for (const [path, content] of [['Rundgang/Rundgang-Anfang.md', '# Rundgang-Anfang\n\n[[Rundgang-Ziel]]\n'], ['Rundgang/Rundgang-Ziel.md', '# Rundgang-Ziel\n']] as const) {
    const r = await put(path, content);
    expect([200, 201, 409], `${path}: ${r.status()} ${await r.text()}`).toContain(r.status());
  }
  await page.goto(s().base);
  await expect(page.locator('.ws')).toBeVisible();
});

test.afterAll(async () => {
  await page.request.put(wsUrl(), { headers: { origin: s().base }, data: { layout: layoutBefore } }).catch(() => undefined);
  await page.close();
});

const ribbon = (label: string) => page.locator('nav.ribbon').getByRole('button', { name: label, exact: true });

test('graph: open, show another tab, show the graph again (three rounds)', async () => {
  // A direct link names the vault: earlier specs leave the page in another vault (x-app makes one), where the quick
  // switcher would make a new empty note instead.
  await page.goto(`${s().base}/open?vault=${s().personalId}&file=${encodeURIComponent('Rundgang/Rundgang-Anfang')}`);
  await expect(page.locator('.inline-title')).toHaveText('Rundgang-Anfang', { timeout: 15_000 });
  await expect(page.locator('.cm-content')).toContainText('Rundgang-Ziel', { timeout: 15_000 });
  await ribbon('Graph öffnen').click();
  await expect(page.locator('.group.on canvas.graph-gl')).toBeVisible();
  for (let round = 0; round < 3; round++) {
    await page.locator('.group.on .tabbar').getByText('Rundgang-Anfang', { exact: true }).click();
    await expect(page.locator('.cm-content')).toContainText('Rundgang-Ziel', { timeout: 15_000 });
    await page.locator('.group.on .tabbar').getByText('Graph', { exact: true }).click();
    await expect(page.locator('.group.on canvas.graph-gl'), `round ${round + 1}`).toBeVisible();
    await expect(page.locator('.ws')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('every ribbon view twice, the page stays', async () => {
  for (const label of ['Lokalen Graph öffnen', 'Lesezeichen', 'Zuletzt geöffnet', 'Kalender', 'Tagesnotiz von heute öffnen', 'Graph öffnen']) {
    for (let i = 0; i < 2; i++) {
      await ribbon(label).click();
      await page.keyboard.press('Escape');
      await expect(page.locator('.ws'), `${label} #${i + 1}`).toBeVisible();
    }
  }
  expect(errors).toEqual([]);
});
