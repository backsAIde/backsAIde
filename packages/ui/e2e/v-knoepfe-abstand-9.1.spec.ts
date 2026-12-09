import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state } from './util.js';

/**
 * 9.1.0 (owner 06.12.2026): buttons never touch each other or the text above them. Every page of Verwaltung,
 * Einstellungen and Schlüssel, each tab, at 390, 820 and 1440 px: a button (or a link styled as one) keeps at least
 * 4 px from the element before it, side by side and stacked. Screenshots for the eye in e2e/screenshots.
 */


let page: Page;

/** Pairs of a button and the element right before it that are closer than 4 px. */
async function touching(p: Page): Promise<string[]> {
  return p.evaluate(() => {
    const out: string[] = [];
    const seen = (e: Element): boolean => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden';
    };
    const name = (e: Element): string => `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? `.${e.className.trim().split(/\s+/).join('.')}` : ''} "${(e.textContent ?? '').trim().slice(0, 30)}"`;
    // The element next to `el` in reading order, `dir` -1 before, +1 after; when `el` has none, the one next to its
    // container (a button at the start of a box sits right below what comes before the box).
    const neighbour = (el: Element, dir: -1 | 1): { from: Element; to: Element } | null => {
      let cur: Element | null = el;
      while (cur && cur !== document.body) {
        let n: Element | null = dir < 0 ? cur.previousElementSibling : cur.nextElementSibling;
        while (n && !seen(n)) n = dir < 0 ? n.previousElementSibling : n.nextElementSibling;
        if (n) return { from: cur, to: n };
        const parent: HTMLElement | null = cur.parentElement;
        // Stop at a box with its own frame or padding: its edge keeps the distance.
        if (!parent || parseFloat(getComputedStyle(parent).paddingTop) > 0 || parseFloat(getComputedStyle(parent).borderTopWidth) > 0) return null;
        cur = parent;
      }
      return null;
    };
    const isButton = (e: Element): boolean => e.matches('button, a.btn');
    for (const b of document.querySelectorAll('main button, main a.btn, .body button, .body a.btn')) {
      if (!seen(b) || b.closest('[role="tablist"], .tabbar, .seg, .menu, .graph-tools, [role="toolbar"], .cm-editor, .tabs')) continue;
      for (const dir of [-1, 1] as const) {
        const pair = neighbour(b, dir);
        if (!pair) continue;
        // A following button is checked from its own side.
        if (dir > 0 && (isButton(pair.to) || pair.to.querySelector('button, a.btn') === pair.to.firstElementChild)) continue;
        const r = (dir < 0 ? b : pair.to).getBoundingClientRect();
        const a = (dir < 0 ? pair.to : b).getBoundingClientRect();
        const sideBySide = r.top < a.bottom - 2 && r.bottom > a.top + 2;
        const gap = sideBySide ? (dir < 0 ? r.left - a.right : r.left - a.right) : r.top - a.bottom;
        if (gap > -1 && gap < 4) out.push(dir < 0 ? `${name(pair.to)} → ${name(b)} (${sideBySide ? 'side' : 'stacked'} ${gap.toFixed(1)} px)` : `${name(b)} → ${name(pair.to)} (${sideBySide ? 'side' : 'stacked'} ${gap.toFixed(1)} px)`);
      }
    }
    return [...new Set(out)];
  });
}

async function openPage(item: string): Promise<void> {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
  await page.waitForTimeout(400);
}

/** The tabs of the page in front (names), from the tab row or, on a narrow screen, from its choice list. */
async function tabNames(): Promise<string[]> {
  return page.locator('.body [role="tablist"]').first().locator('[role="tab"]').evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()));
}

async function openTab(name: string): Promise<void> {
  const sel = page.locator('.body select.tabs-select').first();
  if (await sel.isVisible().catch(() => false)) await sel.selectOption({ label: name });
  else await page.locator('.body [role="tablist"]').first().getByRole('tab', { name, exact: true }).click();
  await page.waitForTimeout(700);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await login(page, state().ownerToken, await freshOwnerCode());
});

test.afterAll(async () => {
  await page.close();
});

for (const width of [1440, 820, 390]) {
  test(`buttons keep their distance at ${width} px (Verwaltung, Einstellungen, Schlüssel)`, async () => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width, height: 900 });
    const found: string[] = [];
    for (const item of ['Verwaltung', 'Einstellungen', 'Schlüssel', 'Übersicht', 'Papierkorb', 'Über backsAIde und Export']) {
      await openPage(item);
      const tabs = await tabNames();
      for (const tab of tabs.length > 0 ? tabs : ['']) {
        if (tab) await openTab(tab);
        for (const f of await touching(page)) found.push(`${item} › ${tab}: ${f}`);
        if (item === 'Verwaltung' && (tab === 'Zustand' || tab === 'Sicherung' || tab === 'Personen')) {
          await page.screenshot({ path: `packages/ui/e2e/screenshots/knoepfe-9.1-${tab.toLowerCase()}-${width}.png`, fullPage: true });
          // The place the owner pointed at (06.12.2026): "Speichern" and "Neu laden" under "Aufwecken aus dem Standby".
          const wake = page.getByRole('heading', { name: 'Aufwecken aus dem Standby' });
          if (tab === 'Zustand' && (await wake.count()) > 0) {
            await wake.scrollIntoViewIfNeeded();
            await page.screenshot({ path: `packages/ui/e2e/screenshots/knoepfe-9.1-aufwecken-${width}.png` });
          }
        }
      }
    }
    expect(found).toEqual([]);
  });
}
