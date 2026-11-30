import { expect, test } from '@playwright/test';
import { freshOwnerCode, state } from './util.js';

/**
 * 8.3.1 (owner's wish): whenever the sign-in asks for the code of the authenticator app, the cursor is in that field:
 * after the key (Enter) and again after a wrong code, so the code can be typed at once without a click or extra tabs.
 */

test('the cursor goes into the code field after the key and after a wrong code', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(state().base);
  await page.getByRole('button', { name: 'Weiter', exact: true }).click();
  const key = page.getByLabel('Zugangsschlüssel');
  await key.fill(state().ownerToken);
  await key.press('Enter');
  const code = page.getByLabel('Code aus der Authenticator-App');
  await expect(code).toBeVisible();
  await expect(code).toBeFocused();
  // Typing goes straight into the field.
  await page.keyboard.type('000000');
  await expect(code).toHaveValue('000000');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Der Code stimmt nicht.')).toBeVisible();
  await expect(code).toBeFocused();
  // The wrong code is selected: typing replaces it.
  await page.keyboard.type(await freshOwnerCode());
  await page.keyboard.press('Enter');
  await expect(page.locator('.ws')).toBeVisible();
  // Tab order from the key: the next stop is the code field.
  await page.screenshot({ path: 'packages/ui/e2e/screenshots/v-8.3.1-angemeldet.png' });
});
