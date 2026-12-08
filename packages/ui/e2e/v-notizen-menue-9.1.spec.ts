import { expect, test } from '@playwright/test';
import { freshOwnerCode, login, state } from './util.js';

/** 9.1.0 (phone test 08.12.): with the graph open, "Notizen" in the main menu must bring the note back, not just close the menu. */
test.describe('phone width', () => {
  test.use({ viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true });

  test('menu "Notizen" leaves the graph view', async ({ page }) => {
    await login(page, state().ownerToken, await freshOwnerCode());
    const s = state();
    const r = await page.request.fetch(`${s.base}/v3/vaults/${s.personalId}/notes`, {
      method: 'PUT',
      headers: { origin: s.base, 'content-type': 'application/json' },
      data: JSON.stringify({ path: 'Menü Probe.md', content: '# Menü Probe\n\nText.\n', baseRev: null }),
    });
    expect(r.status()).toBeLessThan(300);
    await page.goto(`${s.base}/open?vault=${s.personalId}&file=${encodeURIComponent('Menü Probe.md')}`);
    await expect(page.locator('.inline-title')).toHaveText('Menü Probe');
    const menu = page.getByRole('button', { name: 'Menü', exact: true });
    await menu.click();
    await page.getByRole('menuitem', { name: 'Vernetzung' }).click();
    await expect(page.locator('.inline-title')).toBeHidden();
    await menu.click();
    await page.getByRole('menuitem', { name: 'Notizen' }).click();
    await expect(page.locator('.inline-title')).toHaveText('Menü Probe');
  });
});
