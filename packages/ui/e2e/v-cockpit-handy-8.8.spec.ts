import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { COCKPIT_HTML, termsHtml } from '../../extensions/src/agenten-cockpit/view.js';

/**
 * 8.8.0 (phone test 06.12.2026): on a phone the cockpit terminal was a quarter of the screen ("Höhe: Klein" = 260 px,
 * and "Ganz" measured 100vh inside a frame that grows with its content), and the steering keys sat far above it. Now the
 * page tells the frame the visible height (--bsa-vh) and on a touch screen the terminal fills it, with the keys in one
 * row right under it. Here the cockpit's own markup and styles; the frame runtime sets --bsa-vh the same way.
 */

const css = readFileSync(new URL('../../extensions/src/agenten-cockpit/style.css', import.meta.url), 'utf8');

async function cockpit(page: Page, vh: number | null, size: 's0' | 's3'): Promise<void> {
  await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body>${COCKPIT_HTML}</body></html>`);
  await page.evaluate(
    ({ html, vh, size }) => {
      document.getElementById('terms')!.innerHTML = html;
      document.getElementById('dsz')!.innerHTML = `<i class="${size}"></i>`;
      document.getElementById('hint')!.textContent = 'Läuft auf „Werkstatt-PC“. Ein langer Hinweis, der am Handy mehrere Zeilen braucht und früher die Tasten nach oben schob.';
      if (vh !== null) document.documentElement.style.setProperty('--bsa-vh', `${vh}px`);
    },
    { html: termsHtml([{ key: 't1', id: 's1', title: 'Claude 1', program: 'claude', agent: null, state: 'läuft', note: '' }]), vh, size },
  );
}

const box = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => {
  const r = e.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, height: r.height };
});

test.describe('phone (touch screen)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 915 } });

  test('the terminal fills the visible pane even on "Klein"; the keys sit in one row right under it', async ({ page }) => {
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await cockpit(page, 700, 's0');
    const term = await box(page, '.term');
    expect(term.height).toBe(700 - 64);
    const keys = await box(page, '.keys');
    expect(keys.top).toBeGreaterThanOrEqual(term.bottom);
    expect(keys.top - term.bottom).toBeLessThan(20);
    expect(keys.height).toBeLessThan(60);
    const hint = await box(page, '#hint');
    expect(hint.top).toBeGreaterThanOrEqual(keys.bottom);
    await expect(page.locator('#drawer-size')).toBeHidden();
    // 9.0.0 (app audit P2.12, reduction filter): "Seite" instead of "Bild"; no own window on a phone.
    await expect(page.locator('button[data-id="kPgUp"]')).toHaveText('Seite ↑');
    await expect(page.locator('#popout')).toBeHidden();
  });

  test('a smaller visible pane (keyboard open) makes the terminal smaller, never below 240 px', async ({ page }) => {
    await cockpit(page, 420, 's3');
    expect((await box(page, '.term')).height).toBe(420 - 64);
    await page.evaluate(() => document.documentElement.style.setProperty('--bsa-vh', '200px'));
    expect((await box(page, '.term')).height).toBe(240);
  });
});

// 9.0.0 (app audit P1.7): a narrow screen with a mouse (emulator, DeX, a stylus) gets the phone layout too.
test('narrow screen without touch (412 px): phone layout, window and height hidden', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(false);
  await cockpit(page, 700, 's0');
  const term = await box(page, '.term');
  expect(term.height).toBe(700 - 64);
  const keys = await box(page, '.keys');
  expect(keys.top).toBeGreaterThanOrEqual(term.bottom);
  expect(keys.top - term.bottom).toBeLessThan(20);
  expect(keys.height).toBeLessThan(60);
  await expect(page.locator('#drawer-size')).toBeHidden();
  await expect(page.locator('#popout')).toBeHidden();
  await expect(page.locator('#drawer-toggle')).toBeVisible();
  // The head buttons stay on one line each (no "+ / Claude").
  const add = await box(page, 'button[data-action="new-claude"]');
  expect(add.height).toBeLessThan(40);
});

test('desktop (mouse): the height steps stay as before', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await cockpit(page, 700, 's0');
  expect((await box(page, '.term')).height).toBe(260);
  await expect(page.locator('#drawer-size')).toBeVisible();
  await expect(page.locator('#popout')).toBeVisible();
  const keys = await box(page, '.keys');
  const term = await box(page, '.term');
  expect(keys.bottom).toBeLessThanOrEqual(term.top);
});
