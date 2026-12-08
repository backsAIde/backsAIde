import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.7.0: the chat drawer of the Agenten-Cockpit in a real browser: the overview on top, the chats below; the drawer
 * folds away and back, its height steps through Klein, Mittel, Groß, Ganz, and both are kept for the person over a
 * reload (extension storage on the server, nothing in the browser). A new chat opens a folded drawer again.
 */

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../extensions/src/agenten-cockpit/manifest.json', import.meta.url)), 'utf8')) as { permissions: string[] };

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();
const api = async (method: 'GET' | 'PUT', path: string, body?: unknown) => {
  const r = await page.request.fetch(`${s().base}${path}`, { method, headers: { origin: s().base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
  return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
};
const cockpit = () => page.frameLocator('iframe').first();

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  errors = watchConsole(page);
  await login(page, s().ownerToken, await freshOwnerCode());
  const me = (await api('GET', '/v3/me')) as { user: { id: string } };
  await api('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
  // A stand-in "claude" (the test runner's Node) for the question about the Claude app.
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: false });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
  await api('PUT', `/v3/vaults/${s().personalId}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });
});

test.afterAll(async () => {
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: false }).catch(() => undefined);
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: false, programs: {} }).catch(() => undefined);
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: true }).catch(() => undefined);
  await page.close();
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
});

test('the overview stands above the chats; the drawer folds, changes height and keeps both over a reload', async () => {
  await page.goto(`${s().base}/?fenster=agenten-cockpit/cockpit&tresor=${s().personalId}`);
  const f = cockpit();
  const zentrale = f.locator('#zentrale');
  const tabsBar = f.locator('header.top');
  await expect(zentrale).toBeVisible();
  // The overview first, then the chats (tabs) below it.
  const zy = (await zentrale.boundingBox())?.y ?? 0;
  const ty = (await tabsBar.boundingBox())?.y ?? 0;
  expect(zy).toBeLessThan(ty);

  // A shell tab, so there is a terminal to measure.
  await f.getByRole('button', { name: '+ Terminal' }).click();
  const term = f.locator('.term:not([hidden])');
  await expect(term).toBeVisible();

  // Height: Ganz → Klein → Mittel; the terminal gets the fixed heights.
  const size = f.locator('#drawer-size');
  await expect(size).toHaveText('Höhe: Ganz');
  await size.click();
  await expect(size).toHaveText('Höhe: Klein');
  await expect.poll(async () => Math.round((await term.boundingBox())?.height ?? 0)).toBe(260);
  await size.click();
  await expect(size).toHaveText('Höhe: Mittel');
  await expect.poll(async () => Math.round((await term.boundingBox())?.height ?? 0)).toBe(420);

  // Fold: the terminal area goes, the button names the number of chats.
  const toggle = f.locator('#drawer-toggle');
  await toggle.click();
  await expect(f.locator('#drawer')).toBeHidden();
  // 9.0.0: a symbol button; folded it shows "Chats · n" next to the arrow.
  await expect(toggle).toHaveText('Chats · 1');

  // Kept for the person: after a reload still folded and at Mittel.
  await page.reload();
  const g = cockpit();
  await expect(g.locator('#drawer-toggle')).toHaveText(/^Chats · \d/, { timeout: 15_000 });
  await expect(g.locator('#drawer')).toBeHidden();
  await g.locator('#drawer-toggle').click();
  await expect(g.locator('#drawer')).toBeVisible();
  await expect(g.locator('#drawer-size')).toHaveText('Höhe: Mittel');

  // Folded again, a new chat opens the drawer by itself.
  await g.locator('#drawer-toggle').click();
  await expect(g.locator('#drawer')).toBeHidden();
  await g.getByRole('button', { name: '+ Terminal' }).click();
  await expect(g.locator('#drawer')).toBeVisible();
  await expect(g.locator('#drawer-toggle')).toHaveText('Chats einklappen');

  // Back to the default for the other specs; the tabs end.
  await g.locator('#drawer-size').click();
  await g.locator('#drawer-size').click();
  await expect(g.locator('#drawer-size')).toHaveText('Höhe: Ganz');
  for (let i = 0; i < 4 && (await g.getByRole('button', { name: /beenden$/ }).count()) > 0; i++) {
    await g.getByRole('button', { name: /beenden$/ }).first().click();
    const ok = g.getByRole('button', { name: /^Ja/ });
    if ((await ok.isVisible().catch(() => false)) && (await ok.isEnabled().catch(() => false))) await ok.click(); // 9.0.0: the steering key "Ja" is disabled once no session runs
  }
  expect(errors).toEqual([]);
});

test('Claude in the Claude app only after a yes; the answer is kept and only then the flag goes to the server', async () => {
  const sent: boolean[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/ext\/agenten-cockpit\/terminal$/.test(r.url())) sent.push((JSON.parse(r.postData() ?? '{}') as { app?: boolean }).app === true);
  });
  await page.goto(`${s().base}/?fenster=agenten-cockpit/cockpit&tresor=${s().personalId}`);
  const f = cockpit();
  await expect(f.locator('#app-toggle')).toHaveText('Claude-App: aus', { timeout: 15_000 });
  await expect(f.locator('#app-ask')).toBeHidden();
  await f.getByRole('button', { name: '+ Claude' }).click();
  await expect(f.locator('#app-ask')).toBeVisible();
  await f.getByRole('button', { name: 'Ja, zeigen' }).click();
  await expect(f.locator('#app-ask')).toBeHidden();
  await expect(f.locator('#app-toggle')).toHaveText('Claude-App: an');
  await page.reload();
  const g = cockpit();
  await expect(g.locator('#app-toggle')).toHaveText('Claude-App: an', { timeout: 15_000 });
  await g.getByRole('button', { name: '+ Claude' }).click();
  await expect(g.locator('#app-ask')).toBeHidden();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent).toEqual([false, true]);
  // Off again with one click (9.0.0: in the menu of the active tab); the tabs end.
  await g.getByRole('button', { name: /^Aktionen für / }).click();
  await g.locator('#app-toggle').click();
  await expect(g.locator('#app-toggle')).toHaveText('Claude-App: aus');
  for (let i = 0; i < 4 && (await g.getByRole('button', { name: /beenden$/ }).count()) > 0; i++) {
    await g.getByRole('button', { name: /beenden$/ }).first().click();
    const ok = g.getByRole('button', { name: /^Ja/ });
    if ((await ok.isVisible().catch(() => false)) && (await ok.isEnabled().catch(() => false))) await ok.click(); // 9.0.0: the steering key "Ja" is disabled once no session runs
  }
  expect(errors).toEqual([]);
});
