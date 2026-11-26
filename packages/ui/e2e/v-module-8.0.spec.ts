import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 8.0.0: core + modules in a real browser. The admin takes the graph back for the server: the menu and the left bar
 * no longer offer it, the settings say "vom Admin nicht freigegeben". The person switches the Pinnwand off for
 * themself: the command palette no longer offers a new one. Everything comes back when switched on again.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();
const row = (name: string) => page.locator('.module-row').filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const api = async (method: 'GET' | 'PUT', path: string, body?: unknown) => {
  const r = await page.request.fetch(`${s().base}${path}`, { method, headers: { origin: s().base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
  return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
};

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  await login(page, s().ownerToken, await freshOwnerCode());
});

test.afterAll(async () => {
  await api('PUT', '/v3/admin/modules', { modules: { graph: true } }).catch(() => undefined);
  await api('PUT', '/v3/me/modules', { modules: { pinnwand: true } }).catch(() => undefined);
  await page.close();
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
});

test('the admin takes the graph back: menu, left bar and palette no longer offer it', async () => {
  await page.goto(s().base);
  await expect(page.getByRole('button', { name: 'Graph öffnen' }).first()).toBeVisible();
  await api('PUT', '/v3/admin/modules', { modules: { graph: false } });
  await page.reload();
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Graph öffnen' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Menü' }).click();
  await expect(page.getByRole('menuitem', { name: 'Notizen' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Vernetzung' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+P');
  await page.getByRole('combobox', { name: 'Befehle' }).fill('Graph öffnen');
  await expect(page.getByRole('option', { name: /Graph öffnen/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('the settings list the modules; the graph shows as not released; the administration has the module page', async () => {
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await page.getByRole('tab', { name: 'Module' }).click();
  await expect(page.locator('.module-row')).toHaveCount(15);
  await expect(row('Graph')).toContainText('vom Admin nicht freigegeben');
  await expect(row('Claude-Zugang').locator('input')).toBeDisabled();
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'Verwaltung' }).click();
  await page.getByRole('tab', { name: 'Module' }).click();
  // 15 modules (8.1.0: E-Mail) and the switch for further MCP servers (review 8.0.0, N3).
  await expect(page.locator('.module-row')).toHaveCount(16);
  await expect(row('Weitere MCP-Server erlauben').locator('input')).toBeChecked();
  await expect(row('Graph').locator('input')).not.toBeChecked();
  // Back on for the server with one click (the page reloads).
  await row('Graph').locator('input').check();
  await page.waitForLoadState('load');
  await expect(page.getByRole('button', { name: 'Graph öffnen' }).first()).toBeVisible({ timeout: 15_000 });
});

test('the person switches the Pinnwand off for themself: no new Pinnwand in the palette; on again it is back', async () => {
  await page.getByRole('button', { name: 'Menü' }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await page.getByRole('tab', { name: 'Module' }).click();
  await row('Pinnwand').locator('input').uncheck();
  await page.waitForLoadState('load');
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Control+P');
  await page.getByRole('combobox', { name: 'Befehle' }).fill('Neue Pinnwand');
  await expect(page.getByRole('option', { name: /Neue Pinnwand/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await api('PUT', '/v3/me/modules', { modules: { pinnwand: true } });
  await page.reload();
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
  await page.keyboard.press('Control+P');
  await page.getByRole('combobox', { name: 'Befehle' }).fill('Neue Pinnwand');
  await expect(page.getByRole('option', { name: /Neue Pinnwand/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
