import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 9.1.0 (phone test 08.12.): every main-menu entry reached from every other view, and the ways back to the notes (menu
 * "Notizen", toolbar "Notizen", logo, Android back key). Afterwards a note or the file list is in sight, the menu is
 * closed and nothing sticks out sideways.
 */

async function putNote(page: Page, path: string, content: string): Promise<void> {
  const s = state();
  const r = await page.request.fetch(`${s.base}/v3/vaults/${s.personalId}/notes`, {
    method: 'PUT',
    headers: { origin: s.base, 'content-type': 'application/json' },
    data: JSON.stringify({ path, content, baseRev: null }),
  });
  expect(r.status()).toBeLessThan(300);
}

const ENTRIES = ['Notizen', 'Übersicht', 'Vernetzung', 'Papierkorb', 'Skills', 'Schlüssel', 'Verwaltung', 'Einstellungen', 'Über backsAIde und Export'] as const;
type Entry = (typeof ENTRIES)[number];

/** What is in sight: the heading of a page, the graph, a note or the file list. */
async function view(page: Page): Promise<string> {
  return page.evaluate(() => {
    const vis = (el: Element | null): boolean => !!el && (el as HTMLElement).offsetParent !== null && getComputedStyle(el).visibility !== 'hidden';
    const h = document.querySelector('main.main h2');
    if (vis(h)) return `page:${(h?.textContent ?? '').replace(/Beta$/, '').trim()}`;
    if (vis(document.querySelector('.group.on .graph-view'))) return 'graph';
    const title = document.querySelector('.group.on .inline-title');
    if (vis(title)) return `note:${title?.textContent ?? ''}`;
    if (vis(document.querySelector('aside.side [role="tree"]'))) return 'files';
    return 'other';
  });
}

const expected: Record<Entry, (v: string) => boolean> = {
  Notizen: (v) => v.startsWith('note:') || v === 'files',
  Übersicht: (v) => v === 'page:Übersicht',
  Vernetzung: (v) => v === 'graph',
  Papierkorb: (v) => v === 'page:Papierkorb',
  Skills: (v) => v === 'page:Skills',
  Schlüssel: (v) => v === 'page:Schlüssel',
  Verwaltung: (v) => v === 'page:Verwaltung',
  Einstellungen: (v) => v === 'page:Einstellungen',
  'Über backsAIde und Export': (v) => v.startsWith('page:Über'),
};

async function pick(page: Page, e: Entry): Promise<void> {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: e, exact: e !== 'Über backsAIde und Export' }).click();
  await expect(page.locator('nav.menu')).toHaveCount(0);
}

async function settle(page: Page, ok: (v: string) => boolean): Promise<string> {
  let v = '';
  for (let i = 0; i < 20; i++) {
    v = await view(page);
    if (ok(v)) return v;
    await page.waitForTimeout(100);
  }
  return v;
}

async function noOverflow(page: Page): Promise<number> {
  return page.evaluate(() => (document.scrollingElement?.scrollWidth ?? 0) - innerWidth);
}

for (const size of [
  { name: 'phone width', use: { viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true } },
  { name: 'wide window', use: { viewport: { width: 1280, height: 800 } } },
]) {
  test.describe(size.name, () => {
    test.use(size.use);

    test('every menu entry from every view, and back to the notes', async ({ page }) => {
      test.setTimeout(240_000);
      const errors = watchConsole(page);
      await login(page, state().ownerToken, await freshOwnerCode());
      const s = state();
      const name = `Navi ${size.name === 'phone width' ? 'Handy' : 'Breit'}`;
      await putNote(page, `${name}.md`, `# ${name}\n\nText.\n`);
      await page.goto(`${s.base}/open?vault=${s.personalId}&file=${encodeURIComponent(`${name}.md`)}`);
      await expect(page.locator('.inline-title')).toHaveText(name);
      const problems: string[] = [];
      for (const from of ENTRIES) {
        for (const to of ENTRIES) {
          await pick(page, from);
          const a = await settle(page, expected[from]);
          if (!expected[from](a)) problems.push(`menu ${from}: shows ${a}`);
          await pick(page, to);
          const b = await settle(page, expected[to]);
          if (!expected[to](b)) problems.push(`${from} -> ${to}: shows ${b}`);
          const o = await noOverflow(page);
          if (o > 0) problems.push(`${to}: ${o}px sideways`);
        }
      }
      // The ways back from every view.
      const ways: Record<string, () => Promise<void>> = {
        toolbar: () => page.getByRole('button', { name: 'Notizen', exact: true }).click(),
        logo: () => page.locator('header.top').getByRole('button', { name: 'backsAIde, zur Startseite' }).click(),
        back: async () => {
          await page.evaluate(() => (window as unknown as { __bsaBack?: () => boolean }).__bsaBack?.());
        },
      };
      for (const [way, run] of Object.entries(ways)) {
        for (const from of ENTRIES) {
          await pick(page, from);
          await settle(page, expected[from]);
          await run();
          // Back and the logo (wide window, by design) return to the work area as it was: the graph tab counts as well.
          const fine = (x: string): boolean => expected.Notizen(x) || ((way === 'back' || (way === 'logo' && size.name === 'wide window')) && x === 'graph');
          const v = await settle(page, fine);
          if (!fine(v)) problems.push(`${way} from ${from}: shows ${v}`);
          if (await page.locator('nav.menu').count()) problems.push(`${way} from ${from}: menu open`);
        }
      }
      // Back key with the menu open: the menu closes first.
      await page.getByRole('button', { name: 'Menü', exact: true }).click();
      await page.evaluate(() => (window as unknown as { __bsaBack?: () => boolean }).__bsaBack?.());
      if (await page.locator('nav.menu').count()) problems.push('back key with the menu open: menu stays open');
      // Back key with a dialog open on a page: the dialog closes, the page stays.
      await pick(page, 'Über backsAIde und Export');
      await page.getByRole('button', { name: 'Was ist neu' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.evaluate(() => (window as unknown as { __bsaBack?: () => boolean }).__bsaBack?.());
      if (await page.getByRole('dialog').count()) problems.push('back key with a dialog open: dialog stays open');
      const after = await view(page);
      if (!after.startsWith('page:Über')) problems.push(`back key with a dialog open: shows ${after}`);
      if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape');
      expect(problems).toEqual([]);
      expect(errors).toEqual([]);
    });
  });
}
