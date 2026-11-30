import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 8.5.0 in a real browser: Über shows the Server-Ausweis (the same fingerprint as /v2/health), the Kontrollwort is set
 * once, never shown again, the text for Claude can be copied; the page's settings never hold the word.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const shot = (name: string) => page.screenshot({ path: `packages/ui/e2e/screenshots/v-8.5.0-${name}.png`, fullPage: true });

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

test('Über shows the Server-Ausweis and sets the Kontrollwort once', async () => {
  const fp = ((await (await page.request.get(`${state().base}/v2/health`)).json()) as { ausweis: string }).ausweis;
  expect(fp).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Über backsAIde und Export' }).click();
  await expect(page.getByRole('heading', { name: 'Server-Ausweis' })).toBeVisible();
  await expect(page.getByText(fp.replace(/(.{4})(?=.)/g, '$1 '))).toBeVisible();
  await expect(page.getByText('Noch kein Kontrollwort festgelegt.')).toBeVisible();
  const field = page.getByLabel('Kontrollwort', { exact: true });
  await field.fill('kurz');
  await expect(page.getByRole('button', { name: 'Festlegen' })).toBeDisabled();
  await field.fill('Apfelbaum-77');
  await page.getByRole('button', { name: 'Festlegen' }).click();
  await expect(page.getByText(/Kontrollwort gespeichert/)).toBeVisible();
  await expect(page.getByText('Ein Kontrollwort ist festgelegt.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Text für Claude kopieren' })).toBeVisible();
  await expect(field).toHaveValue('');
  await shot('ausweis');
  // The page's settings never carry the word; nothing in the browser's storage either.
  const settings = await page.evaluate(async () => (await fetch('/v2/settings')).text());
  expect(settings).not.toContain('Apfelbaum');
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain('Apfelbaum');
  // After a reload only "set" is known.
  await page.reload();
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Über backsAIde und Export' }).click();
  await expect(page.getByText('Ein Kontrollwort ist festgelegt.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Text für Claude kopieren' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Entfernen' }).click();
  await expect(page.getByText('Noch kein Kontrollwort festgelegt.')).toBeVisible();
  expect(errors).toEqual([]);
});
