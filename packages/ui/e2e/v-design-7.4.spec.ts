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

// 9.0.0 (design audit P1.9): one top bar on every page (it was missing on the wide notes page since 7.4.2): menu at the
// top left, the logo beside it, notes and agent on the right; banners and the work area below it.
test('9.0.0 notes page: one top bar with menu, logo and agent; the work area below it', async () => {
  const top = await page.locator('header.top').boundingBox();
  expect(top).not.toBeNull();
  const menu = await page.locator('header.top .top-left').getByRole('button', { name: 'Menü', exact: true }).boundingBox();
  const brand = await page.locator('header.top .brand').boundingBox();
  expect((menu?.x ?? 99)).toBeLessThan(24);
  expect((brand?.x ?? 0)).toBeGreaterThan((menu?.x ?? 0) + (menu?.width ?? 0) - 1);
  expect(brand?.height ?? 0).toBeGreaterThanOrEqual(24);
  // 9.1.0 (owner): the word mark of the website (one picture per theme) instead of icon and text.
  const word = await page.locator('header.top .brand-wort:visible').boundingBox();
  expect(word?.height ?? 0).toBeGreaterThanOrEqual(30);
  // The middle starts as high as the sidebars, below the top bar (and the test server's banners), and fills the height.
  const tabbar = await page.locator('.tabbar').first().boundingBox();
  const side = await page.locator('.side.left').boundingBox();
  expect(Math.abs((tabbar?.y ?? 99) - (side?.y ?? 0))).toBeLessThan(2);
  expect(tabbar?.y ?? 0).toBeGreaterThanOrEqual((top?.y ?? 0) + (top?.height ?? 0) - 1);
  const foot = await page.locator('footer.foot').boundingBox();
  const body = await page.locator('.body').boundingBox();
  expect(Math.abs((body?.y ?? 0) + (body?.height ?? 0) - (foot?.y ?? 0))).toBeLessThan(2);
  expect((foot?.y ?? 0) + (foot?.height ?? 0)).toBeGreaterThan(855);
  await expect(page.locator('footer.foot .brand')).toHaveCount(0);
  await expect(page.locator('.brand-row')).toHaveCount(0);
  await expect(page.locator('.tb-slot-left')).toHaveCount(0);
  // Sidebar, tab bar and footer share one colour.
  await setMode('dark');
  const bgs = await page.evaluate(() => ['header.top', '.side', '.tabbar', 'main.ws-main', 'footer.foot'].map((q) => getComputedStyle(document.querySelector(q) as Element).backgroundColor));
  expect(new Set(bgs).size).toBe(1);
  await setMode('light');
  const agent = page.locator('header.top .top-right .agent-btn');
  // App audit P2.7: the word "Agent" always shows.
  await expect(agent).toContainText('Agent');
  await expect(agent).toBeVisible();
  // 9.1.0 (owner's wish): the dot is red while no computer is connected (none is in this test), green when one is.
  await expect(agent.locator('.dot')).toHaveClass(/\boff\b/);
  expect(await agent.locator('.dot').evaluate((d) => getComputedStyle(d).backgroundColor)).toBe(await page.evaluate(() => { const p = document.createElement('i'); p.style.color = 'var(--danger)'; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; }));
  // 9.0.0 "Papier mit Lila": action buttons are quiet, a 1px frame, 6px corners, no gradient (was: Uiverse pills).
  const pill = await agent.evaluate((b) => { const s = getComputedStyle(b); return { r: parseFloat(s.borderTopLeftRadius), img: s.backgroundImage, frame: parseFloat(s.borderTopWidth) }; });
  expect(pill.r).toBeLessThanOrEqual(8);
  expect(pill.img).toBe('none');
  expect(pill.frame).toBeGreaterThanOrEqual(1);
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

// 9.0.0 (design audit P2.4, P2.2, P3.8): the cockpit draws with the app's tokens (paper and violet), one main button,
// quiet buttons without gradient, and it follows the app's theme live.
test('the cockpit uses the app tokens and button levels, and follows the theme live', async () => {
  await page.locator('.agent-btn').click();
  await expect(page.getByRole('tab', { name: 'Agenten-Cockpit' })).toHaveAttribute('aria-selected', 'true');
  const frame = page.frameLocator('iframe').first();
  await expect(frame.getByRole('button', { name: '+ Terminal' })).toBeVisible({ timeout: 20_000 });
  const bg = (): Promise<string> => frame.locator('body').evaluate((b) => getComputedStyle(b).backgroundColor);
  const pageBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().toLowerCase());
  expect(pageBg).toBe('#f7f5ec');
  expect(await bg()).toBe('rgb(247, 245, 236)');
  await page.screenshot({ path: `${shots}cockpit-light.png` });
  const look = (name: string) => frame.getByRole('button', { name, exact: true }).evaluate((b) => { const s = getComputedStyle(b); return { bg: s.backgroundColor, img: s.backgroundImage, shadow: s.textShadow, wrap: s.whiteSpace }; });
  const quiet = await look('+ Terminal');
  expect(quiet.img).toBe('none');
  expect(quiet.shadow).toBe('none');
  expect(quiet.bg).toBe('rgb(255, 252, 240)');
  expect(quiet.wrap).toBe('nowrap');
  const main = await look('+ Claude');
  expect(main.bg).toBe('rgb(87, 70, 175)');
  expect(main.img).toBe('none');
  // Live: dark in the app makes the cockpit dark at once (it kept its first theme before).
  await setMode('dark');
  await expect.poll(bg).toBe('rgb(17, 16, 20)');
  await expect(frame.locator('html')).toHaveAttribute('data-theme', 'dark');
  await setMode('light');
  await expect.poll(bg).toBe('rgb(247, 245, 236)');
  expect(errors).toEqual([]);
});

test('7.4.2 full screen: only the cockpit is left, the same button brings everything back', async () => {
  await setMode('dark');
  await page.getByRole('button', { name: 'Vollbild', exact: true }).click();
  for (const q of ['.ribbon', '.side', 'header.top']) await expect(page.locator(q).first()).toBeHidden();
  const main = await page.locator('main.ws-main').boundingBox();
  expect(main?.width ?? 0).toBeGreaterThan(1270);
  expect(main?.height ?? 0).toBeGreaterThan(850);
  await page.screenshot({ path: `${shots}cockpit-vollbild-dark.png` });
  // Security review 7.4.2: reminders go, a warning (here a stand-in like "reserve key used") stays in sight.
  await expect(page.locator('.banners > .banner:not(.warn)').first()).toBeHidden();
  await page.evaluate(() => { const w = document.createElement('div'); w.className = 'banner warn'; w.id = 'test-warn'; w.textContent = 'Warnung'; let b = document.querySelector('.banners'); if (!b) { b = document.createElement('div'); b.className = 'banners'; document.querySelector('header.top')?.after(b); } b.append(w); });
  await expect(page.locator('#test-warn')).toBeVisible();
  await page.evaluate(() => document.getElementById('test-warn')?.remove());
  await page.getByRole('button', { name: 'Vollbild', exact: true, pressed: true }).click();
  await expect(page.locator('footer.foot')).toBeVisible();
  await expect(page.locator('header.top')).toBeVisible();
  await setMode('light');
});

test('narrow screen: the top bar stays, menu at the top left, logo 36 px with its word mark (9.0.0)', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator('header.top')).toBeVisible();
  await page.getByRole('button', { name: 'Notizen', exact: true }).click();
  const menu = await page.locator('header.top').getByRole('button', { name: 'Menü', exact: true }).boundingBox();
  expect(menu?.x ?? 99).toBeLessThan(16);
  // 9.1.0: the word mark fits between menu and the buttons on the right.
  await expect(page.locator('header.top .brand-wort:visible')).toHaveCount(1);
  await expect(page.locator('header.top .agent-btn')).toContainText('Agent');
  // Nothing of the top bar runs out of the window.
  const right = await page.locator('header.top .top-right').boundingBox();
  expect((right?.x ?? 0) + (right?.width ?? 0)).toBeLessThanOrEqual(391);
  await expect(page.locator('.top .tb-label').first()).toBeHidden();
  await page.screenshot({ path: `${shots}handy.png` });
  await setMode('dark');
  await page.screenshot({ path: `${shots}handy-dark.png` });
  await setMode('light');
  await page.setViewportSize({ width: 1280, height: 860 });
});

// 7.4.2 (owner, 23.11.): on the An/Aus switches the chosen part must stand out, not the other one.
test('7.4.2 switches: only the chosen part stands out (9.0.0: tint instead of gradient)', async () => {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await page.getByRole('tab', { name: 'Meine Daten' }).click();
  const group = page.getByRole('group', { name: 'Anwesenheit' });
  const look = (name: string) => group.getByRole('button', { name, exact: true }).evaluate((b) => { const s = getComputedStyle(b); return { bg: s.backgroundColor, img: s.backgroundImage }; });
  expect(await group.getByRole('button', { name: 'An', exact: true }).getAttribute('aria-pressed')).toBe('true');
  const on = await look('An');
  const off = await look('Aus');
  expect(on.img).toBe('none');
  expect(off.img).toBe('none');
  expect(on.bg).not.toBe(off.bg);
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

// 8.8.0 (phone test 06.12.2026): on a phone the cockpit in front hides the tab row (more room for the terminal), and the
// Notizen button, which did nothing there, brings the last note back; the cockpit stays open as a tab.
test('8.8 phone: the cockpit hides the tab row, the Notizen button brings the last note back', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('button', { name: 'Schnellwechsler' }).first().click();
  await expect(page.getByRole('combobox', { name: 'Schnellwechsler' })).toBeFocused(); // typed before the focus, letters get lost
  await page.keyboard.type('Einkauf');
  await page.keyboard.press('Enter');
  const row = page.locator('.tabs-open').first();
  await expect(row.getByRole('tab', { name: /Einkauf/ })).toHaveAttribute('aria-selected', 'true');
  await page.locator('.agent-btn').click();
  // The cockpit loads its extension first; on a busy machine that takes longer than the default wait.
  await expect(row).toBeHidden({ timeout: 15_000 });
  await page.screenshot({ path: `${shots}handy-cockpit-ohne-reiter-8.8.png` });
  await page.getByRole('button', { name: 'Notizen', exact: true }).click();
  await expect(row).toBeVisible();
  await expect(row.getByRole('tab', { name: /Einkauf/ })).toHaveAttribute('aria-selected', 'true');
  await expect(row.getByRole('tab', { name: /Agenten-Cockpit/ })).toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 860 });
});

// 8.8.0 (phone test 06.12.2026): the side drawers close with a swipe towards their edge; scrolling up or down does not.
test('8.8 phone: a swipe to the left closes the left drawer, a swipe up and down does not', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  const drawer = page.locator('aside.side.left');
  if (!(await drawer.isVisible())) await page.getByRole('button', { name: 'Linke Seitenleiste' }).first().click();
  await expect(drawer).toBeVisible();
  const swipe = (x0: number, y0: number, x1: number, y1: number) => drawer.evaluate((el, [a, b, c, d]) => {
    const touch = (x: number, y: number) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
    el.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(a, b)], changedTouches: [touch(a, b)], bubbles: true }));
    el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch(c, d)], bubbles: true }));
  }, [x0, y0, x1, y1]);
  await swipe(200, 300, 190, 600);
  await expect(drawer).toBeVisible();
  await swipe(300, 400, 120, 420);
  await expect(drawer).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 860 });
});

// 8.8.0 phone test: the menu of the top bar closes with a swipe to the left as well.
test('8.8 phone: a swipe to the left closes the top bar menu', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole('button', { name: 'Menü', exact: true }).first().click();
  const menu = page.locator('nav.menu');
  await expect(menu).toBeVisible();
  const swipe = (x0: number, y0: number, x1: number, y1: number) => menu.evaluate((el, [a, b, c, d]) => {
    const touch = (x: number, y: number) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
    el.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(a, b)], changedTouches: [touch(a, b)], bubbles: true }));
    el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch(c, d)], bubbles: true }));
  }, [x0, y0, x1, y1]);
  await swipe(200, 200, 195, 500);
  await expect(menu).toBeVisible();
  await swipe(300, 300, 100, 310);
  await expect(menu).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 860 });
});

// 8.8.0 phone test: the logo brings everything back to the start.
test('8.8 phone: the logo closes menu and drawer and brings the note back from the cockpit', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.locator('.agent-btn').click();
  const row = page.locator('.tabs-open').first();
  await expect(row).toBeHidden();
  await page.getByRole('button', { name: 'Menü', exact: true }).first().click();
  await expect(page.locator('nav.menu')).toBeVisible();
  await page.getByRole('button', { name: 'backsAIde, zur Startseite' }).first().click({ force: true });
  // The open menu covers the page, so the first tap only closes it; the next one goes home.
  await expect(page.locator('nav.menu')).toBeHidden();
  await page.getByRole('button', { name: 'backsAIde, zur Startseite' }).first().click();
  await expect(row).toBeVisible();
  await expect(row.getByRole('tab', { name: /Agenten-Cockpit/ })).toHaveAttribute('aria-selected', 'false');
  const drawer = page.locator('aside.side.left');
  await page.getByRole('button', { name: 'Linke Seitenleiste' }).first().click();
  await expect(drawer).toBeVisible();
  await page.getByRole('button', { name: 'backsAIde, zur Startseite' }).first().click();
  await expect(drawer).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 860 });
});

// 8.8.0 security review: on a wide screen, coming back to the notes from another page keeps the tab that was in front
// (the Notizen button changes the tab only when the notes page is already shown).
test('8.8 wide: back from another page through Notizen keeps the cockpit in front', async () => {
  await page.locator('.agent-btn').click();
  const row = page.locator('.tabs-open').first();
  await expect(row.getByRole('tab', { name: /Agenten-Cockpit/ })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Menü', exact: true }).first().click();
  await page.getByRole('menuitem', { name: /Einstellungen/ }).first().click();
  await page.getByRole('button', { name: 'Notizen', exact: true }).click();
  await expect(row.getByRole('tab', { name: /Agenten-Cockpit/ })).toHaveAttribute('aria-selected', 'true');
  // The logo keeps the layout of a wide screen as well (security review 8.8.0).
  await page.getByRole('button', { name: 'Menü', exact: true }).first().click();
  await page.getByRole('menuitem', { name: /Einstellungen/ }).first().click();
  await page.getByRole('button', { name: 'backsAIde, zur Startseite' }).first().click();
  await expect(row.getByRole('tab', { name: /Agenten-Cockpit/ })).toHaveAttribute('aria-selected', 'true');
});
