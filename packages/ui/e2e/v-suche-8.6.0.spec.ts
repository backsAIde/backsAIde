import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 8.6.0 (owner): one search for everything. In the quick switcher and in the search pane, functions and single
 * settings come first under "Funktionen"; picking one opens the exact setting (focused and outlined). Test data only.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  await login(page, state().ownerToken, await freshOwnerCode());
});

test.afterAll(async () => {
  await page.close();
});

test('quick switcher: "Abmeldezeit" offers the setting on top; Enter stays on the notes, choosing it opens Sitzung', async () => {
  await page.keyboard.press('Control+o');
  const box = page.getByRole('combobox', { name: 'Schnellwechsler' });
  await box.fill('Abmeldezeit');
  const first = page.locator('#palette-list [role=option]').first();
  await expect(first).toContainText('Automatische Abmeldung (Abmeldezeit)');
  await expect(first).toContainText('Einstellungen › Sitzung');
  await expect(page.locator('.palette-list .pal-group').first()).toHaveText('Funktionen');
  // Review LOW 5: what Enter would take is the new note, not the function on top; the arrows reach the function.
  await expect(page.locator('#palette-list [role=option][aria-selected=true]')).toContainText('Neue Notiz');
  await page.keyboard.press('ArrowDown');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Sitzung' })).toHaveAttribute('aria-selected', 'true');
  const h = page.getByRole('heading', { name: 'Automatische Abmeldung bei Untätigkeit' });
  await expect(h).toBeFocused();
  await expect(h).toHaveClass(/bsa-found/);
});

test('search pane: "Handy" shows "Gerät verbinden" above the notes; a click opens Schlüssel › Gerät verbinden', async () => {
  await notes();
  await page.keyboard.press('Control+Shift+F');
  await page.locator('[data-search]').fill('Handy');
  const fn = page.locator('.search-functions');
  await expect(fn).toBeVisible();
  await fn.getByRole('button', { name: 'Gerät verbinden (Handy, QR-Code)' }).click();
  await expect(page.getByRole('tab', { name: 'Gerät verbinden' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Neues Gerät verbinden' })).toBeFocused();
});

/** The search lives in the work area: back to the notes first (the top bar's "Notizen"). */
async function notes(): Promise<void> {
  await page.getByRole('button', { name: 'Notizen', exact: true }).first().click();
  await expect(page.locator('.ws')).toBeVisible();
}

test('admin settings: "Backup" leads to Verwaltung › Sicherung; search syntax shows no functions', async () => {
  await notes();
  await page.keyboard.press('Control+o');
  await page.getByRole('combobox', { name: 'Schnellwechsler' }).fill('Backup');
  await expect(page.locator('#palette-list [role=option]').first()).toContainText('Verwaltung › Sicherung');
  await page.locator('#palette-list [role=option]').first().click();
  await expect(page.getByRole('tab', { name: 'Sicherung' })).toHaveAttribute('aria-selected', 'true');
  await notes();
  await page.keyboard.press('Control+o');
  await page.getByRole('combobox', { name: 'Schnellwechsler' }).fill('tag:#x');
  await expect(page.locator('.palette-list .pal-group')).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
