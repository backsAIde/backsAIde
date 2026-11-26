import { expect, test } from '@playwright/test';
import { state, watchConsole } from './util.js';

const base = (): string => state().base;

test('7.2 welcome page: what to have at hand first, Weiter (or Enter) leads to the key field', async ({ browser }) => {
  const page = await browser.newPage();
  const errors = watchConsole(page);
  await page.goto(base());
  await expect(page.getByRole('heading', { name: 'backsAIde' })).toBeVisible();
  await expect(page.getByText('Halte deinen Zugangsschlüssel und deine Authenticator-App bereit.')).toBeVisible();
  // No key field yet: the page only says what to have ready.
  await expect(page.getByLabel('Zugangsschlüssel')).toHaveCount(0);
  const next = page.getByRole('button', { name: 'Weiter', exact: true });
  await expect(next).toBeFocused();
  // One key press is enough (fewer clicks for people who find clicking hard).
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Zugangsschlüssel')).toBeVisible();
  await expect(page.getByLabel('Zugangsschlüssel')).toBeFocused();
  await page.screenshot({ path: 'packages/ui/e2e/screenshots/empfang-7.2-form.png' });
  await page.goto(base());
  await page.screenshot({ path: 'packages/ui/e2e/screenshots/empfang-7.2.png' });
  expect(errors).toEqual([]);
  await page.close();
});
