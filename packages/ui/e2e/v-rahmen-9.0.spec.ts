import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 9.0.0 part B (app frame): with the keyboard open over a note only the note and its formatting bar stay (app audit
 * P1.1), a link to a missing note names it and offers to create it (design audit P3.7), the quick switcher is centred and
 * never wider than the window (P1.7), and on a phone the tabs become a choice list (P1.8).
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 860 }, hasTouch: true });
  errors = watchConsole(page);
  test.setTimeout(120_000);
  await login(page, s().ownerToken, await freshOwnerCode());
  await page.request.put(`${s().base}/v3/vaults/${s().personalId}/notes`, { headers: { origin: s().base }, data: { path: 'Rahmen 9.0.md', content: '# Rahmen\n\nEin [[Gibt es nicht 9]] Link.\n', baseRev: null } });
});

test.afterAll(async () => {
  await page.setViewportSize({ width: 1280, height: 860 }).catch(() => undefined);
  await page.close();
});

test('quick switcher: centred and at most 560 px wide; on a phone never wider than the window', async () => {
  for (const [w, h] of [[1280, 860], [390, 800]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(s().base);
    await expect(page.locator('.ws')).toBeVisible();
    await page.getByRole('button', { name: 'Schnellwechsler', exact: true }).last().click();
    const box = await page.locator('.overlay.top .dialog').boundingBox();
    expect(box).not.toBeNull();
    expect(box?.width ?? 999).toBeLessThanOrEqual(Math.min(560, w - 32) + 1);
    expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) / 2 - w / 2), `${w}: ${JSON.stringify(box)}`).toBeLessThan(3);
    await page.keyboard.press('Escape');
  }
});

test('quick switcher: Enter takes what the field holds, even before the list caught up (slow device)', async () => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(s().base);
  await expect(page.locator('.ws')).toBeVisible();
  await page.getByRole('button', { name: 'Schnellwechsler', exact: true }).last().click();
  const field = page.getByRole('combobox', { name: 'Schnellwechsler' });
  await expect(field).toBeFocused();
  // The text is in the field, but no input event ran yet: the list still shows the empty query.
  await field.evaluate((el) => { (el as HTMLInputElement).value = 'Rahmen 9.0'; });
  await page.keyboard.press('Enter');
  await expect(page.locator('.inline-title')).toHaveText('Rahmen 9.0');
});

test('a link to a missing note names it and offers a new note with this name', async () => {
  await page.setViewportSize({ width: 1280, height: 860 });
  // A direct link (as from another app) to a note that is not there.
  await page.goto(`${s().base}/open?file=${encodeURIComponent('Gibt es nicht 9')}`);
  await expect(page.locator('.ws')).toBeVisible();
  const info = page.locator('.missing-note');
  await expect(info).toContainText('Die Notiz „Gibt es nicht 9“ gibt es nicht (mehr).');
  await info.getByRole('button', { name: 'Neue Notiz mit diesem Namen' }).click();
  await expect(page.locator('.inline-title')).toHaveText('Gibt es nicht 9');
});

test('phone: the properties of a note start folded, the text gets the room; a tap opens them', async () => {
  await page.request.put(`${s().base}/v3/vaults/${s().personalId}/notes`, { headers: { origin: s().base }, data: { path: 'Eigenschaften 9.0.md', content: '---\nstatus: offen\ntags: [a]\n---\n# Text\n', baseRev: null } });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${s().base}/open?file=${encodeURIComponent('Eigenschaften 9.0')}`);
  const head = page.locator('.props-head');
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.props-body')).toHaveCount(0);
  await head.click();
  await expect(page.locator('.props-body')).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 860 });
});

test('phone: the tabs of a page are a full-width choice list', async () => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(s().base);
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  const sel = page.locator('select.tabs-select').first();
  await expect(sel).toBeVisible();
  await expect(page.locator('.tabs.tabs-c').first()).toBeHidden();
  const box = await sel.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(300);
  await page.setViewportSize({ width: 1280, height: 860 });
  await expect(sel).toBeHidden();
  await expect(page.locator('.tabs.tabs-c').first()).toBeVisible();
});

test('keyboard open over a note (412 x 530): only the note and the formatting bar, at least 250 px to write', async () => {
  await page.setViewportSize({ width: 412, height: 860 });
  await page.goto(s().base);
  await expect(page.locator('.ws')).toBeVisible();
  await page.getByRole('button', { name: 'Schnellwechsler', exact: true }).last().click();
  await expect(page.getByRole('combobox', { name: 'Schnellwechsler' })).toBeFocused(); // typed before the focus, letters get lost
  await page.keyboard.type('Rahmen 9.0');
  await page.keyboard.press('Enter');
  await expect(page.locator('.inline-title')).toHaveText('Rahmen 9.0');
  await page.locator('.cm-content').click();
  // The keyboard takes the lower part of the screen: the visible height shrinks while the editor has the focus.
  await page.setViewportSize({ width: 412, height: 530 });
  await expect(page.locator('html')).toHaveClass(/kb-open/);
  for (const q of ['header.top', '.tabbar', '.note > .notebar', '.note > .statusbar']) await expect(page.locator(q).first()).toBeHidden();
  await expect(page.locator('.mobile-toolbar')).toBeVisible();
  const ed = await page.locator('.cm-editor').boundingBox();
  expect(ed?.height ?? 0).toBeGreaterThanOrEqual(250);
  // Keyboard closed again: everything is back.
  await page.setViewportSize({ width: 412, height: 860 });
  await expect(page.locator('html')).not.toHaveClass(/kb-open/);
  await expect(page.locator('header.top')).toBeVisible();
  expect(errors).toEqual([]);
});
