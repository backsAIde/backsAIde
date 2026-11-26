import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.4 design: the top bar has three columns (menu left, logo exactly in the middle, notes and agent right), controls are
 * compact (32 px), the agent button sits in the top bar with the status of the person's computer, and the cockpit uses
 * the app's violet instead of brown. Screenshots go to test-results/design-7.4 for the visual check.
 */

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../extensions/src/agenten-cockpit/manifest.json', import.meta.url)), 'utf8')) as { permissions: string[] };
const shots = fileURLToPath(new URL('../test-results/design-7.4/', import.meta.url));

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();
const api = async (method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown) => {
  const r = await page.request.fetch(`${s().base}${path}`, { method, headers: { origin: s().base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
  return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
};
const setMode = async (mode: 'light' | 'dark'): Promise<void> => {
  await page.evaluate((m) => { document.documentElement.dataset.theme = m; }, mode);
  // Buttons fade their colours; the screenshot waits until they are done.
  await page.waitForTimeout(400);
};

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  errors = watchConsole(page);
  test.setTimeout(120_000);
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 500));
  await login(page, s().ownerToken, await freshOwnerCode());
  const me = (await api('GET', '/v3/me')) as { user: { id: string } };
  await api('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: true });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: false });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
  await api('PUT', `/v3/vaults/${s().personalId}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });
  const d = new Date();
  const p2 = (n: number): string => String(n).padStart(2, '0');
  await page.request.put(`${s().base}/v3/vaults/${s().personalId}/notes`, { headers: { origin: s().base }, data: { path: `Agenten/Briefings/${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}.md`, content: '# Briefing\n', baseRev: null } });
  await page.goto(s().base);
  await expect(page.locator('.ws')).toBeVisible();
});

test.afterAll(async () => {
  // The narrow screen folded the side bars away and the layout is kept on the server: open both again for later specs
  // (same as vorgaenge-7.2.spec.ts; without it the Vorgänge spec found no file tree).
  await page.setViewportSize({ width: 1280, height: 860 }).catch(() => undefined);
  await page.goto(s().base).catch(() => undefined);
  await page.locator('.ws').waitFor({ timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  for (const [side, name] of [['left', 'Linke Seitenleiste'], ['right', 'Rechte Seitenleiste']] as const) {
    if (!(await page.locator(`aside.side.${side}`).isVisible().catch(() => true))) await page.getByRole('button', { name }).first().click().catch(() => undefined);
  }
  await page.waitForTimeout(2500);
  await page.close();
});

// 7.4.2: on the wide notes page there is no top bar any more: menu and vault start the tab bar, the agent ends it, the
// middle reaches the top. 7.5.0 (owner): the logo has its own slim row at the very top, in the middle.
test('7.4.2 notes page: no top bar, logo, menu and agent in the tab bar; one surface', async () => {
  await expect(page.locator('header.top')).toHaveCount(0);
  // The middle starts as high as the sidebars (only the test server's banners are above), and fills the height.
  const tabbar = await page.locator('.tabbar').first().boundingBox();
  const side = await page.locator('.side.left').boundingBox();
  expect(Math.abs((tabbar?.y ?? 99) - (side?.y ?? 0))).toBeLessThan(2);
  const foot = await page.locator('footer.foot').boundingBox();
  const body = await page.locator('.body').boundingBox();
  expect(Math.abs((body?.y ?? 0) + (body?.height ?? 0) - (foot?.y ?? 0))).toBeLessThan(2);
  expect((foot?.y ?? 0) + (foot?.height ?? 0)).toBeGreaterThan(855);
  const menu = await page.locator('.tb-slot-left').getByRole('button', { name: 'Menü', exact: true }).boundingBox();
  expect(menu?.height ?? 99).toBeLessThanOrEqual(32);
  await expect(page.locator('footer.foot .brand')).toHaveCount(0);
  const row = await page.locator('.brand-row').boundingBox();
  const brand = await page.locator('.brand-row .brand').boundingBox();
  expect(Math.abs((brand?.x ?? 0) + (brand?.width ?? 0) / 2 - 640)).toBeLessThan(4);
  expect(row?.height ?? 99).toBeLessThanOrEqual(36);
  expect((row?.y ?? 99) + (row?.height ?? 0)).toBeLessThanOrEqual((tabbar?.y ?? 0) + 1);
  // Sidebar, tab bar and footer share one colour.
  await setMode('dark');
  const bgs = await page.evaluate(() => ['.side', '.tabbar', 'main.ws-main', 'footer.foot'].map((q) => getComputedStyle(document.querySelector(q) as Element).backgroundColor));
  expect(new Set(bgs).size).toBe(1);
  await setMode('light');
  const agent = page.locator('.tb-slot-right .agent-btn');
  await expect(agent).toBeVisible();
  // Action buttons are gradient pills (Uiverse design in the app colours).
  const pill = await agent.evaluate((b) => { const s = getComputedStyle(b); return { r: parseFloat(s.borderTopLeftRadius), img: s.backgroundImage }; });
  expect(pill.r).toBeGreaterThan(12);
  expect(pill.img).toContain('linear-gradient');
  // No computer connected in the test: the text says so (colour is never the only sign).
  await expect(agent).toHaveAttribute('title', /nicht verbunden/);
  for (const mode of ['light', 'dark'] as const) {
    await setMode(mode);
    await page.screenshot({ path: `${shots}notizen-${mode}.png` });
  }
  await setMode('light');
});

test('the menu opens below the menu button', async () => {
  const b = await page.getByRole('button', { name: 'Menü', exact: true }).boundingBox();
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  const m = await page.getByRole('menu', { name: 'Menü' }).boundingBox();
  expect(Math.abs((m?.x ?? 999) - (b?.x ?? 0))).toBeLessThan(8);
  expect(m?.y ?? 0).toBeGreaterThan((b?.y ?? 0) + (b?.height ?? 0));
  // Not cut off by the tab bar: its last entry is really visible.
  await expect(page.getByRole('menuitem', { name: 'Einstellungen' })).toBeInViewport();
  await page.screenshot({ path: `${shots}menue.png` });
  await page.keyboard.press('Escape');
  if (await page.getByRole('menu', { name: 'Menü' }).isVisible()) await page.locator('.menu-scrim').click();
});

test('the cockpit is violet, not brown, in both themes', async () => {
  await page.locator('.agent-btn').click();
  await expect(page.getByRole('tab', { name: 'Agenten-Cockpit' })).toHaveAttribute('aria-selected', 'true');
  const frame = page.frameLocator('iframe').first();
  await expect(frame.getByRole('button', { name: '+ Terminal' })).toBeVisible({ timeout: 20_000 });
  const bg = await frame.locator('body').evaluate((b) => getComputedStyle(b).backgroundColor);
  expect(bg).toBe('rgb(253, 252, 253)');
  await page.screenshot({ path: `${shots}cockpit-light.png` });
  const btn = await frame.getByRole('button', { name: '+ Terminal' }).evaluate((b) => { const s = getComputedStyle(b); return { r: parseFloat(s.borderTopLeftRadius), img: s.backgroundImage }; });
  expect(btn.r).toBeGreaterThan(12);
  expect(btn.img).toContain('linear-gradient');
  expect(errors).toEqual([]);
});

test('7.4.2 full screen: only the cockpit is left, the same button brings everything back', async () => {
  await setMode('dark');
  await page.getByRole('button', { name: 'Vollbild', exact: true }).click();
  for (const q of ['.ribbon', '.side', '.brand-row', '.tb-slot-left']) await expect(page.locator(q).first()).toBeHidden();
  const main = await page.locator('main.ws-main').boundingBox();
  expect(main?.width ?? 0).toBeGreaterThan(1270);
  expect(main?.height ?? 0).toBeGreaterThan(850);
  await page.screenshot({ path: `${shots}cockpit-vollbild-dark.png` });
  // Security review 7.4.2: reminders go, a warning (here a stand-in like "reserve key used") stays in sight.
  await expect(page.locator('.banners > .banner:not(.warn)').first()).toBeHidden();
  await page.evaluate(() => { const w = document.createElement('div'); w.className = 'banner warn'; w.id = 'test-warn'; w.textContent = 'Warnung'; document.querySelector('.banners')?.append(w); });
  await expect(page.locator('#test-warn')).toBeVisible();
  await page.evaluate(() => document.getElementById('test-warn')?.remove());
  await page.getByRole('button', { name: 'Vollbild', exact: true, pressed: true }).click();
  await expect(page.locator('footer.foot')).toBeVisible();
  await expect(page.locator('.tb-slot-left')).toBeVisible();
  await setMode('light');
});

test('narrow screen: the top bar stays (symbols only), the logo as a sign in the middle (7.4.5)', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator('header.top')).toBeVisible();
  await page.getByRole('button', { name: 'Notizen', exact: true }).click();
  const top = await page.locator('header.top').boundingBox();
  const mark = await page.locator('header.top .brand').boundingBox();
  expect(Math.abs((mark?.x ?? 0) + (mark?.width ?? 0) / 2 - ((top?.x ?? 0) + (top?.width ?? 0) / 2))).toBeLessThan(4);
  await expect(page.locator('header.top .brand-word')).toBeHidden();
  await expect(page.locator('.top .tb-label').first()).toBeHidden();
  await page.screenshot({ path: `${shots}handy.png` });
  await setMode('dark');
  await page.screenshot({ path: `${shots}handy-dark.png` });
  await setMode('light');
  await page.setViewportSize({ width: 1280, height: 860 });
});

// 7.4.2 (Meister, 23.11.): on the An/Aus switches the chosen part must stand out, not the other one.
test('7.4.2 switches: only the chosen part carries the gradient', async () => {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await page.getByRole('tab', { name: 'Meine Daten' }).click();
  const group = page.getByRole('group', { name: 'Anwesenheit' });
  const look = (name: string) => group.getByRole('button', { name, exact: true }).evaluate((b) => getComputedStyle(b).backgroundImage);
  expect(await group.getByRole('button', { name: 'An', exact: true }).getAttribute('aria-pressed')).toBe('true');
  expect(await look('An')).toContain('linear-gradient');
  expect(await look('Aus')).toBe('none');
  await page.screenshot({ path: `${shots}meine-daten.png` });
  // The top bar of this page: notes and agent at the right edge, not in the middle.
  const bar = await page.locator('header.top').boundingBox();
  const right = await page.locator('header.top .top-right').boundingBox();
  expect(Math.abs((bar?.x ?? 0) + (bar?.width ?? 0) - ((right?.x ?? 0) + (right?.width ?? 0)))).toBeLessThan(16);
  await page.getByRole('button', { name: 'Notizen', exact: true }).click();
});

// 7.4.2 UI review: tabs and group menu by keyboard, a dangerous confirmation starts on "Abbrechen".
test('7.4.2 review: tab arrows, group menu with Esc, revoking a device asks first', async () => {
  // Open two notes with the quick switcher (the side bars may be folded away by the narrow-screen test above).
  // A note in one tab (the switcher opens it in the current tab), the cockpit in a second one.
  await page.getByRole('button', { name: 'Schnellwechsler' }).first().click();
  await page.keyboard.type('Einkauf');
  await page.keyboard.press('Enter');
  const tabs = page.locator('.tabs-open').first().getByRole('tab');
  await expect(tabs.filter({ hasText: 'Einkauf' })).toHaveAttribute('aria-selected', 'true');
  await page.locator('.agent-btn').click();
  await expect(tabs.filter({ hasText: 'Agenten-Cockpit' })).toHaveAttribute('aria-selected', 'true');
  expect(await tabs.count()).toBeGreaterThanOrEqual(2);
  await tabs.filter({ hasText: 'Agenten-Cockpit' }).focus();
  await page.keyboard.press('Home');
  const first = tabs.first();
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  // Left from the first tab wraps round to the last.
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.last()).toBeFocused();
  // Only the chosen tab is in the Tab order.
  await expect(first).toHaveAttribute('tabindex', '-1');

  const more = page.getByRole('button', { name: 'Tab-Gruppe: Aktionen' }).first();
  await more.click();
  await expect(page.getByRole('menu', { name: 'Tab-Gruppe' }).getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Tab-Gruppe' })).toHaveCount(0);
  await expect(more).toBeFocused();

  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Verwaltung' }).click();
  await page.getByRole('tab', { name: 'Geräte' }).click();
  await page.locator('li', { has: page.getByRole('button', { name: /sperren$/ }) }).first().getByRole('button', { name: /sperren$/ }).click();
  const dlg = page.getByRole('dialog', { name: 'Bestätigen' });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dlg).toHaveCount(0);

  // Making someone admin asks first; Abbrechen leaves the role as it was.
  await page.getByRole('tab', { name: 'Benutzer' }).click();
  const role = page.getByLabel(`Rolle von ${s().readerName}`);
  await role.selectOption('admin');
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(role).toHaveValue('member');

  // Resetting the appearance asks first.
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await page.getByRole('button', { name: 'Auf Standardwerte zurücksetzen' }).click();
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dlg).toHaveCount(0);
  await page.getByRole('button', { name: 'Notizen', exact: true }).click();

  // Delete closes the focused tab and the focus stays in the tab row.
  const tabsNow = page.locator('.tabs-open').first().getByRole('tab');
  const before = await tabsNow.count();
  await page.locator('.tabs-open [role="tab"][aria-selected="true"]').first().focus();
  await page.keyboard.press('Delete');
  await expect(tabsNow).toHaveCount(before - 1);
  await expect(page.locator('.tabs-open [role="tab"]:focus')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('admin overview: version, disk, people, computers; Skills say beta', async () => {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Verwaltung' }).click();
  await expect(page.getByRole('tab', { name: 'Übersicht' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.stat-label', { hasText: 'Version' })).toBeVisible();
  await expect(page.locator('.stat-label', { hasText: 'Speicherplatz frei' })).toBeVisible();
  await expect(page.getByText('Gerade ist kein Rechner verbunden.')).toBeVisible();
  await page.screenshot({ path: `${shots}verwaltung.png` });
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Skills' }).click();
  await expect(page.getByRole('note')).toContainText('Beta-Phase');
  await page.getByRole('button', { name: 'Notizen', exact: true }).click();
  expect(errors).toEqual([]);
});
