import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 8.8.0: "Gefällt dir backsAIde?" at the start of the page. The server says when it is due (tested in
 * packages/server/test/bewertung-8.8.test.ts); here the page: the three choices go to the server, "Jetzt bewerten" opens
 * GitHub by the click itself, no second dialog when "Was ist neu" comes first, and nothing is kept in the browser.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
let due = true;
let news = false;
const sent: unknown[] = [];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await browser.newPage({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
  errors = watchConsole(page);
  await page.route('**/v3/me/bewertung', async (r) => {
    if (r.request().method() === 'POST') {
      sent.push(r.request().postDataJSON());
      await r.fulfill({ json: { due: false } });
    } else await r.fulfill({ json: { due } });
  });
  await page.route('**/v3/me/neuigkeiten?**', (r) =>
    r.fulfill({ json: { current: '8.8.0', unseen: news ? [{ version: '8.8.0', date: '2026-12-06', kind: ['features'], items: ['Neu'] }] : [] } }),
  );
  await page.context().route('https://github.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<title>GitHub</title>' }));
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

const dialog = () => page.getByRole('dialog', { name: 'Gefällt dir backsAIde?' });

test('due: the prompt comes at the start with three choices; "Später" tells the server and closes it', async () => {
  await expect(dialog()).toBeVisible();
  const link = dialog().getByRole('link', { name: /Jetzt bewerten/ });
  await expect(link).toHaveAttribute('href', 'https://github.com/backsAIde/backsAIde/discussions');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(dialog().getByRole('button', { name: 'Nicht mehr anzeigen' })).toBeVisible();
  await page.screenshot({ path: 'packages/ui/e2e/screenshots/v-8.8-bewertung-handy.png' });
  await dialog().getByRole('button', { name: 'Später' }).click();
  await expect(dialog()).toHaveCount(0);
  await expect.poll(() => sent.at(-1)).toEqual({ wahl: 'spaeter' });
});

test('"Nicht mehr anzeigen" and "Jetzt bewerten" (opens GitHub in a new window) go to the server', async () => {
  await page.reload();
  await dialog().getByRole('button', { name: 'Nicht mehr anzeigen' }).click();
  await expect.poll(() => sent.at(-1)).toEqual({ wahl: 'nie' });
  await page.reload();
  const popup = page.waitForEvent('popup');
  await dialog().getByRole('link', { name: /Jetzt bewerten/ }).click();
  expect((await popup).url()).toBe('https://github.com/backsAIde/backsAIde/discussions');
  await expect(dialog()).toHaveCount(0);
  await expect.poll(() => sent.at(-1)).toEqual({ wahl: 'jetzt' });
});

test('not due, or "Was ist neu" first: no prompt; the browser keeps nothing of it', async () => {
  due = false;
  await page.reload();
  await expect(page.locator('.ws')).toBeVisible();
  await page.waitForTimeout(800);
  await expect(dialog()).toHaveCount(0);
  due = true;
  news = true;
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Was ist neu' })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(dialog()).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toMatch(/bewert/i);
  expect(errors).toEqual([]);
});
