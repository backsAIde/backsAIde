import { expect, test } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 9.1.0 (privacy decision 10.11.2026): the graph shows no note titles at any zoom until the person switches on "Titel
 * anzeigen"; the switch is kept with the other graph settings on the server (workspace layout), not in the browser.
 */

test('graph: no titles by default at any zoom; "Titel anzeigen" shows them and is kept on the server', async ({ browser }) => {
  test.setTimeout(120_000);
  const s = state();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = watchConsole(page);
  // Every text drawn on a 2D canvas is recorded (the graph draws titles with fillText on its top canvas).
  await page.addInitScript(() => {
    const w = window as unknown as { __texts: string[] };
    w.__texts = [];
    const orig = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text: string, x: number, y: number, max?: number) {
      w.__texts.push(text);
      return max === undefined ? orig.call(this, text, x, y) : orig.call(this, text, x, y, max);
    };
  });
  await login(page, s.ownerToken, await freshOwnerCode());
  const api = async (method: 'GET', path: string) => {
    const r = await page.request.fetch(`${s.base}${path}`, { method, headers: { origin: s.base } });
    return (await r.json().catch(() => ({}))) as Record<string, unknown>;
  };
  await page.keyboard.press('Control+p');
  await page.getByRole('combobox', { name: 'Befehle' }).fill('Graph öffnen');
  await page.keyboard.press('Enter');
  const top = page.locator('.group.on canvas.graph-top');
  await expect(top).toBeVisible();
  // Default: off. Zoom far in (keyboard, away from the pointer so no node is hovered) and wait: no title is drawn.
  await page.mouse.move(2, 2);
  await top.focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press('+');
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as unknown as { __texts: string[] }).__texts.length)).toBe(0);
  await page.getByRole('button', { name: 'Graph-Einstellungen' }).click();
  const panel = page.getByRole('region', { name: 'Graph-Einstellungen' });
  await panel.locator('summary', { hasText: 'Anzeige' }).click();
  const box = panel.getByRole('checkbox', { name: 'Titel anzeigen' });
  await expect(box).not.toBeChecked();
  // The fade slider only matters with titles on.
  await expect(panel.getByText('Text ausblenden ab')).toHaveCount(0);
  await box.check();
  await expect(panel.getByText('Text ausblenden ab')).toBeVisible();
  await top.focus();
  await page.keyboard.press('+');
  // Titles of the notes in view are drawn now (which ones depends on the vault the earlier specs left behind).
  await expect.poll(() => page.evaluate(() => (window as unknown as { __texts: string[] }).__texts.length), { timeout: 5000 }).toBeGreaterThan(0);
  // Kept on the server with the layout.
  await expect.poll(async () => ((await api('GET', `/v3/vaults/${s.personalId}/workspace`)).layout as { graph?: { titles?: boolean } } | undefined)?.graph?.titles, { timeout: 5000 }).toBe(true);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain('titles');
  // Off again for the specs that follow.
  await box.uncheck();
  await expect.poll(async () => ((await api('GET', `/v3/vaults/${s.personalId}/workspace`)).layout as { graph?: { titles?: boolean } } | undefined)?.graph?.titles, { timeout: 5000 }).toBe(false);
  expect(errors).toEqual([]);
  await page.close();
});
