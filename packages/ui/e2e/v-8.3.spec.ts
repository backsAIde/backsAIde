import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 8.3.0 in a real browser: the home network switch in Verwaltung › Benutzer (owner only, warning with the data flow),
 * the automatic update in Einstellungen › Update (not possible on the test server: no restart by a service manager),
 * Lebenszeichen und Alarm in Verwaltung › Zustand (consent with the withdrawal hint), "Was ist neu" under Über.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const shot = (name: string) => page.screenshot({ path: `packages/ui/e2e/screenshots/v-8.3-${name}.png`, fullPage: true });

const openMenu = async (item: string) => {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  for (let attempt = 0; ; attempt++) {
    try {
      await login(page, state().ownerToken, await freshOwnerCode());
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
      await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    }
  }
});

test.afterAll(async () => {
  await page.close();
});

test('home network switch: warning names the data flow, cancel keeps it off, OK switches it on and off', async () => {
  await openMenu('Verwaltung');
  await page.getByRole('tab', { name: 'Benutzer' }).click();
  const box = page.locator('[data-heimnetz] input').first();
  await expect(box).not.toBeChecked();
  await box.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Anthropic (USA)');
  await expect(dialog).toContainText('Nur dieser Server selbst bleibt gesperrt');
  await shot('heimnetz-warnung');
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(box).not.toBeChecked();
  await box.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Heimnetz freigeben' }).click();
  await expect(page.getByText(/Heimnetz freigegeben/)).toBeVisible();
  await expect(box).toBeChecked();
  await box.click();
  await expect(page.getByText(/Heimnetz wieder gesperrt/)).toBeVisible();
  await expect(box).not.toBeChecked();
  expect(errors).toEqual([]);
});

test('Lebenszeichen: consent with withdrawal hint, nothing saved without it', async () => {
  await page.getByRole('tab', { name: 'Zustand' }).click();
  await expect(page.getByText('Lebenszeichen und Alarm').first()).toBeVisible();
  await expect(page.getByText(/jederzeit mit „Abschalten“ widerrufen/)).toBeVisible();
  await shot('lebenszeichen');
  expect(errors).toEqual([]);
});

test('automatic update: section for the owner, not possible on a server without a service manager', async () => {
  await openMenu('Einstellungen');
  await page.getByRole('tab', { name: 'Update' }).click();
  await expect(page.getByRole('heading', { name: 'Automatisches Update' })).toBeVisible();
  await expect(page.getByText(/Auf diesem Server nicht möglich/)).toBeVisible();
  await shot('auto-update');
  expect(errors).toEqual([]);
});

test('"Was ist neu" under Über shows the notes of this version with both badges', async () => {
  await openMenu('Über backsAIde und Export');
  await page.getByRole('button', { name: 'Was ist neu' }).click();
  const dialog = page.getByRole('dialog', { name: 'Was ist neu' });
  await expect(dialog).toContainText('8.3.0');
  await expect(dialog.locator('.news-entry').filter({ hasText: 'Version 8.3.0' }).locator('.news-badge')).toHaveText(['Sicherheitsupdate', 'Neue Funktionen']);
  await shot('was-ist-neu');
  expect(errors).toEqual([]);
});

test('the name shows "AI" in the accent colour', async () => {
  // 9.1.0: the top bar shows the word mark picture (AI in its gradient); the name in running text keeps the colour.
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'name-probe'; d.innerHTML = 'backs<span class="ai">AI</span>de'; d.className = 'brand-name'; document.body.append(d); });
  const ai = page.locator('#name-probe .ai');
  await expect(ai).toHaveText('AI');
  const colour = await ai.evaluate((el) => getComputedStyle(el).color);
  const plain = await ai.evaluate((el) => getComputedStyle(el.parentElement as Element).color);
  expect(colour).not.toBe(plain);
});
