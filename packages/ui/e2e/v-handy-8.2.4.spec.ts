import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 8.2.4 (demo video on a phone): the "⋯" of the tab group lay on the close cross of the second tab, and the status line
 * of a note ("Rückverweise · Wörter · Zeichen", "Live") lay on the formatting bar. On a phone width nothing of that may
 * overlap; on a wide window the tab row stays one line.
 */

const SHOTS = join(import.meta.dirname, 'screenshots');

async function putNote(page: Page, path: string, content: string): Promise<void> {
  const s = state();
  const r = await page.request.fetch(`${s.base}/v3/vaults/${s.personalId}/notes`, {
    method: 'PUT',
    headers: { origin: s.base, 'content-type': 'application/json' },
    data: JSON.stringify({ path, content, baseRev: null }),
  });
  expect(r.status()).toBeLessThan(300);
}

type Box = { x: number; y: number; width: number; height: number };
const overlap = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const box = async (l: Locator): Promise<Box> => {
  const b = await l.boundingBox();
  if (!b) throw new Error('not visible');
  return b;
};

/** The element a tap in the middle of the locator really hits is the locator itself (or inside it). */
const hitsItself = (l: Locator): Promise<boolean> =>
  l.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top && (top === el || el.contains(top));
  });

test.describe('phone width', () => {
  test.use({ viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true });

  test('tab crosses, tab menu, status line and formatting bar do not overlap', async ({ page }) => {
    const errors = watchConsole(page);
    await login(page, state().ownerToken, await freshOwnerCode());
    const s = state();
    await putNote(page, 'Holzliste.md', '# Holzliste\n\nBretter, Latten und Schrauben für den Bau.\n');
    await putNote(page, 'Holzliste Bestellung.md', '# Bestellung\n\n[[Holzliste]] bestellen.\n');
    await page.goto(`${s.base}/open?vault=${s.personalId}&file=${encodeURIComponent('Holzliste.md')}`);
    await expect(page.locator('.inline-title')).toHaveText('Holzliste');
    // A second tab: a pinned tab keeps its place, so the next note opens beside it.
    await page.locator('.group.on .group-menu > button').click();
    await page.getByRole('menuitem', { name: 'Tab anheften' }).click();
    await page.getByRole('button', { name: 'Linke Seitenleiste' }).click();
    await page.getByRole('treeitem', { name: 'Holzliste Bestellung' }).click();
    await expect(page.locator('.inline-title')).toHaveText('Holzliste Bestellung');
    const tabs = page.locator('.group.on .otab');
    await expect(tabs).toHaveCount(2);
    const n = await tabs.count();
    const menu = page.locator('.group.on .group-menu > button');
    for (let i = 0; i < n; i++) {
      const x = tabs.nth(i).locator('button.x');
      expect(overlap(await box(x), await box(menu)), `cross of tab ${i + 1} under the tab menu`).toBe(false);
      await x.scrollIntoViewIfNeeded();
      expect(await hitsItself(x), `cross of tab ${i + 1} reachable`).toBe(true);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

    // Status line and formatting bar (edit mode on a touch screen).
    await expect(page.locator('.mobile-toolbar')).toBeVisible();
    await expect(page.locator('.statusbar .wc')).toContainText('Wörter');
    const bar = await box(page.locator('.mobile-toolbar'));
    for (const sel of ['.statusbar .wc', '.statusbar .backlinks-count', '.statusbar .conn']) {
      const l = page.locator(sel);
      if (await l.count()) expect(overlap(await box(l), bar), `${sel} over the formatting bar`).toBe(false);
    }
    for (const b of await page.locator('.mobile-toolbar button').all()) {
      if (!(await b.isVisible())) continue;
      const r = await box(b);
      if (r.x + r.width > 360) continue;
      expect(await hitsItself(b), `${await b.getAttribute('aria-label')} reachable`).toBe(true);
    }
    await page.screenshot({ path: join(SHOTS, 'handy-8.2.4.png') });
    expect(errors).toEqual([]);
  });

  test('9.1.0: a long note title stays inside the screen with the editor and the bars', async ({ page }) => {
    const errors = watchConsole(page);
    await login(page, state().ownerToken, await freshOwnerCode());
    const s = state();
    const name = 'Halte fest, die Blisterliste muss ganz ohne Server lauffähig sein und bleiben';
    await putNote(page, `${name}.md`, '');
    await page.goto(`${s.base}/open?vault=${s.personalId}&file=${encodeURIComponent(`${name}.md`)}`);
    await expect(page.locator('.inline-title')).toHaveText(name);
    const width = page.viewportSize()?.width ?? 0;
    // The title wraps (owner's wish): it is taller than one line and shows in full, no "…".
    const title = page.locator('.inline-title');
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis')).toBe(true);
    expect((await box(title)).height).toBeGreaterThan(40);
    for (const q of ['.note > .notebar', '.inline-title', '.note .editor-host', '.note > .mobile-toolbar']) {
      const b = await box(page.locator(q).first());
      expect(b.x + b.width, q).toBeLessThanOrEqual(width + 1);
    }
    expect(errors).toEqual([]);
  });
});

test('wide window: the tab row stays one line with the tab menu beside the tabs', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await login(page, state().ownerToken, await freshOwnerCode());
  const s = state();
  await putNote(page, 'Breit.md', '# Breit\n\nEin Fenster am PC.\n');
  await page.goto(`${s.base}/open?vault=${s.personalId}&file=${encodeURIComponent('Breit.md')}`);
  await expect(page.locator('.inline-title')).toHaveText('Breit');
  const tabsRow = await box(page.locator('.group.on .tabs-open'));
  const menu = await box(page.locator('.group.on .group-menu > button'));
  expect(Math.abs(tabsRow.y + tabsRow.height / 2 - (menu.y + menu.height / 2))).toBeLessThan(6);
  const status = await box(page.locator('.statusbar'));
  const note = await box(page.locator('.note'));
  expect(status.y + status.height).toBeLessThanOrEqual(note.y + note.height + 1);
  await page.screenshot({ path: join(SHOTS, 'breit-8.2.4.png') });
  await page.close();
});
