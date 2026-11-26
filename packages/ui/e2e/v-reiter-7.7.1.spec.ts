import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.7.1 (owner, screenshot 25.11.): a long note title in a tab was cut on both sides without "…". The title starts at
 * the left edge of the tab and ends with "…". A screenshot for the owner goes to SHOTS.
 */

const SHOTS = process.env.BSA_TAB_SHOTS ?? join(import.meta.dirname, 'screenshots', 'reiter-7.7.1');

test('a long title in a note tab starts at the left and ends with an ellipsis', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = watchConsole(page);
  await login(page, state().ownerToken, await freshOwnerCode());
  const path = 'Mods und Plugins für Claude Code und noch viel mehr Text.md';
  const r = await page.request.fetch(`${state().base}/v3/vaults/${state().personalId}/notes`, {
    method: 'PUT',
    headers: { origin: state().base, 'content-type': 'application/json' },
    data: JSON.stringify({ path, content: '# Lang\n', baseRev: null }),
  });
  expect(r.status()).toBeLessThan(300);
  await page.goto(`${state().base}/open?vault=${state().personalId}&file=${encodeURIComponent(path)}`);
  const tab = page.locator('.otab.on button[role="tab"]');
  await expect(tab).toContainText('Mods und Plugins');
  const m = await tab.evaluate((el) => {
    const cs = getComputedStyle(el);
    const range = document.createRange();
    const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').includes('Mods'));
    if (!text) return null;
    range.setStart(text, 0);
    range.setEnd(text, 1);
    return {
      display: cs.display,
      ellipsis: cs.textOverflow,
      cut: el.scrollWidth > el.clientWidth,
      firstLeft: range.getBoundingClientRect().left,
      boxLeft: el.getBoundingClientRect().left,
    };
  });
  expect(m).not.toBeNull();
  expect(m?.display).toBe('block');
  expect(m?.ellipsis).toBe('ellipsis');
  expect(m?.cut, 'the title is longer than the tab').toBe(true);
  // The first letter is inside the tab, not pushed out to the left.
  expect(m!.firstLeft).toBeGreaterThanOrEqual(m!.boxLeft);
  // The tab ends inside the visible row (not cut off by it), so its "…" can be seen.
  const row = await page.locator('.tabs-open').first().boundingBox();
  const box = await page.locator('.otab.on').boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(row!.x + row!.width + 1);
  mkdirSync(SHOTS, { recursive: true });
  await page.locator('.tabbar').first().screenshot({ path: `${SHOTS}/reiter.png` });
  expect(errors).toEqual([]);
  await page.close();
});
