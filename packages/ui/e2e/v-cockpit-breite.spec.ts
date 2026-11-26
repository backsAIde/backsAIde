import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { COCKPIT_HTML, termsHtml } from '../../extensions/src/agenten-cockpit/view.js';

/**
 * 7.1 (Pi test 21.11.2026): the cockpit terminal must shrink with its window. xterm gives its screen a fixed pixel width
 * after each fit; inside a grid track of `auto` width that width held the track open, so a narrower window (phone turned,
 * window made smaller) kept the old column count and scrolled sideways. Here the cockpit's own markup and styles with a
 * stand-in of xterm's fixed-width screen.
 */

const css = readFileSync(new URL('../../extensions/src/agenten-cockpit/style.css', import.meta.url), 'utf8');

test('the terminal shrinks with a narrower window, no sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 800 });
  await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body>${COCKPIT_HTML}</body></html>`);
  await page.evaluate((html) => {
    document.getElementById('terms')!.innerHTML = html;
    // Stand-in for xterm: after a fit its screen has the width of the old window in pixels.
    const term = document.querySelector('.term')!;
    term.innerHTML = '<div class="xterm-screen" style="width:1460px;height:100px"></div>';
  }, termsHtml([{ key: 't1', id: 's1', title: 'Claude 1', program: 'claude', agent: null, state: 'läuft', note: '' }]));

  await page.setViewportSize({ width: 600, height: 800 });
  const m = await page.evaluate(() => ({ term: document.querySelector('.term')!.getBoundingClientRect().width, doc: document.documentElement.scrollWidth }));
  expect(m.term).toBeLessThanOrEqual(600);
  expect(m.doc).toBeLessThanOrEqual(600);
});
