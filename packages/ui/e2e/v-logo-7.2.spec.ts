import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { contrastOf, freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.2 logo: the final logo (dark version on its tile, in both themes) on the welcome page, the sign-in form and in the
 * top bar; a click on it always leads to the start page. Favicon and web app icons are the new icon, the default accent
 * is the violet of the logo and readable (4.5:1) in light and dark. Screenshots for the owner go to SHOTS.
 */

const SHOTS = process.env.BSA_LOGO_SHOTS ?? join(import.meta.dirname, 'screenshots', 'logo-7.2');
const base = (): string => state().base;
const shot = async (page: Page, name: string): Promise<void> => {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const loaded = (page: Page, selector: string): Promise<boolean> =>
  page.locator(selector).first().evaluate((img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0);
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

test('7.2 logo on the welcome page and the sign-in form, click leads back to the start page', async ({ browser }) => {
  for (const scheme of ['light', 'dark'] as const) {
    const ctx = await browser.newContext({ locale: 'de-DE', colorScheme: scheme });
    const page = await ctx.newPage();
    const errors = watchConsole(page);
    await page.goto(base());
    const logo = page.getByRole('button', { name: 'backsAIde, zur Startseite' });
    await expect(logo).toBeVisible();
    // 9.1.8: phone and computer have pictures of their own; the hidden ones never load (lazy).
    await expect.poll(() => loaded(page, '.logo-card img:visible')).toBe(true);
    await expect(page.getByRole('heading', { name: 'backsAIde' })).toBeAttached();
    await shot(page, `empfang-${scheme}`);
    await page.getByRole('button', { name: 'Weiter', exact: true }).click();
    await expect(page.getByLabel('Zugangsschlüssel')).toBeVisible();
    await expect(logo).toBeVisible();
    await shot(page, `anmeldung-${scheme}`);
    await logo.click();
    await expect(page.getByRole('button', { name: 'Weiter', exact: true })).toBeVisible();
    await expect(page.getByLabel('Zugangsschlüssel')).toHaveCount(0);
    expect(errors).toEqual([]);
    await ctx.close();
  }
});

test('7.2 favicon and web app icons are the new icon', async ({ page }) => {
  await page.goto(base());
  expect(await page.locator('link[rel="icon"][type="image/svg+xml"]').getAttribute('href')).toBe('./icon.svg');
  const svg = await page.request.get(`${base()}/icon.svg`);
  expect(svg.status()).toBe(200);
  expect(svg.headers()['content-type']).toContain('image/svg+xml');
  expect(await svg.text()).toContain('#22D3EE');
  const manifest = (await (await page.request.get(`${base()}/manifest.webmanifest`)).json()) as { icons: { src: string; purpose: string }[] };
  expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
  for (const i of manifest.icons) expect((await page.request.get(`${base()}/${i.src.replace('./', '')}`)).status(), i.src).toBe(200);
  for (const p of ['/logo.svg', '/icon-32.png', '/apple-touch-icon.png']) expect((await page.request.get(`${base()}${p}`)).status(), p).toBe(200);
});

test('7.2 default accent is the violet of the logo, readable in light and dark', async ({ browser }) => {
  // 9.0.0 "Papier mit Lila": the accent of the light theme is a deeper violet (#5746af) for AA contrast on paper.
  for (const [scheme, want] of [['light', '#5746af'], ['dark', '#a594f9']] as const) {
    const ctx = await browser.newContext({ locale: 'de-DE', colorScheme: scheme });
    const page = await ctx.newPage();
    await page.goto(base());
    const v = await page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return { accent: s.getPropertyValue('--accent').trim().toLowerCase(), surface: s.getPropertyValue('--surface').trim(), bg: s.getPropertyValue('--bg').trim() };
    });
    expect(v.accent).toBe(want);
    expect(contrastOf(rgb(v.accent), rgb(v.surface))).toBeGreaterThanOrEqual(4.5);
    expect(contrastOf(rgb(v.accent), rgb(v.bg))).toBeGreaterThanOrEqual(4.5);
    // 9.0.0: the main button "Weiter" carries its text in --on-accent (paper white in light), readable on the violet.
    const btn = await page.getByRole('button', { name: 'Weiter', exact: true }).evaluate((b) => { const c = getComputedStyle(b); return { fg: c.color, bg: c.backgroundColor }; });
    const nums = (c: string): number[] => (c.match(/\d+/g) ?? []).slice(0, 3).map(Number);
    expect(contrastOf(nums(btn.fg), nums(btn.bg))).toBeGreaterThanOrEqual(4.5);
    await ctx.close();
  }
});

test('7.2 logo in the top bar, click leads to the start page from any page', async ({ browser }) => {
  const s = state();
  // One sign-in (a one-time code is used once); the theme follows the system setting ("Automatisch").
  const ctx = await browser.newContext({ locale: 'de-DE', colorScheme: 'light' });
  const page = await ctx.newPage();
  const errors = watchConsole(page);
  await login(page, s.ownerToken, await freshOwnerCode());
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // 7.4.5: at the top again (first in the tab bar of the notes page, in the middle of the top bar elsewhere).
    const brand = page.getByRole('button', { name: 'backsAIde, zur Startseite' });
    await expect(brand).toBeVisible();
    // 9.1.0: the word mark of the website, one picture per theme; the one of this theme shows and is loaded.
    expect(await loaded(page, '.brand .brand-wort:visible')).toBe(true);
    await shot(page, `app-${scheme}`);
    await page.getByRole('button', { name: 'Menü', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
    await expect(page.getByRole('heading', { name: 'Einstellungen' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Violett (Standard)' })).toBeVisible();
    await shot(page, `einstellungen-${scheme}`);
    await brand.click();
    await expect(page.getByRole('heading', { name: 'Einstellungen' })).toHaveCount(0);
    await expect(page.locator('.ws')).toBeVisible();
    await page.getByRole('button', { name: 'Menü', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Über backsAIde und Export' }).click();
    await expect(page.locator('.page .logo-card')).toBeVisible();
    if (scheme === 'light') await shot(page, 'ueber-light');
    await page.locator('.page .logo-card').click();
    await expect(page.locator('.ws')).toBeVisible();
  }
  expect(errors).toEqual([]);
  await ctx.close();
});
