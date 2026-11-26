import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { login, serverNote, state, watchConsole } from './util.js';

/** A phone-sized screen (375 px): no sideways scrolling, sidebars as drawers, a note opens and can be edited. */

test.use({ viewport: { width: 375, height: 740 }, hasTouch: true, isMobile: true });

test('375 px wide: drawers instead of sidebars, nothing wider than the screen', async ({ page }) => {
  const s = state();
  const errors = watchConsole(page);
  await login(page, s.ownerToken, s.ownerCodes[2] ?? '');
  const wide = async (): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await wide()).toBeLessThanOrEqual(375);
  await expect(page.locator('aside.left')).toHaveCount(0);
  await page.getByRole('button', { name: 'Linke Seitenleiste' }).click();
  await expect(page.locator('aside.left.drawer')).toBeVisible();
  await page.getByRole('treeitem', { name: 'Start' }).click();
  await expect(page.locator('aside.left')).toHaveCount(0);
  await expect(page.locator('.inline-title')).toHaveText('Start');
  expect(await wide()).toBeLessThanOrEqual(375);
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nVom Handy.');
  // Live (6.2): the server writes the text back by itself.
  await expect(page.locator('.state')).toHaveText('Live');
  await expect.poll(async () => (await serverNote(page, state().personalId, 'Start.md')).content, { timeout: 10_000 }).toContain('Vom Handy.');
  await page.screenshot({ path: join(import.meta.dirname, 'screenshots', 'mobile-375.png') });
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  expect(await wide()).toBeLessThanOrEqual(375);
  await page.screenshot({ path: join(import.meta.dirname, 'screenshots', 'mobile-settings.png') });
  expect(errors).toEqual([]);
});
