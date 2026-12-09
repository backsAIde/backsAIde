import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, serverNote, state, watchConsole } from './util.js';

/**
 * 9.1.0 (phone test 08.12.): tabs (notes, graph, Pinnwand) opened, switched and closed down to the last one; drawers,
 * quick switcher and commands closed with Esc, a swipe and the back key; editing without a connection. Nothing may
 * stick, stick out sideways or get lost.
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

const back = (page: Page): Promise<unknown> => page.evaluate(() => (window as unknown as { __bsaBack?: () => boolean }).__bsaBack?.());
const sideways = (page: Page): Promise<number> => page.evaluate(() => (document.scrollingElement?.scrollWidth ?? 0) - innerWidth);

async function swipe(page: Page, sel: string, dx: number): Promise<void> {
  await page.locator(sel).first().evaluate((el, d) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const t = (cx: number): Touch => new Touch({ identifier: 1, target: el, clientX: cx, clientY: y });
    el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t(x)], changedTouches: [t(x)] }));
    el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [t(x + d)] }));
  }, dx);
}

for (const size of [
  { name: 'phone width', short: 'Handy', narrow: true, use: { viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true } },
  { name: 'wide window', short: 'Breit', narrow: false, use: { viewport: { width: 1280, height: 800 } } },
]) {
  test.describe(size.name, () => {
    test.use(size.use);

    test('tabs, drawers, switcher and offline editing', async ({ page }) => {
      test.setTimeout(180_000);
      const errors = watchConsole(page);
      await login(page, state().ownerToken, await freshOwnerCode());
      const s = state();
      const p = (n: number): string => `Reiter ${size.short} ${n}`;
      const long = `Reiter ${size.short} mit einem sehr langen Titel, der auf einem Handy niemals in eine Zeile passt und umbrechen muss`;
      for (const n of [1, 2, 3]) await putNote(page, `Ordner ${size.short}/Unterordner mit langem Namen/${p(n)}.md`, `# ${p(n)}\n\n[[${p(n === 3 ? 1 : n + 1)}]]\n`);
      await putNote(page, `${long}.md`, '# lang\n\nText.\n');
      const problems: string[] = [];
      const check = async (what: string): Promise<void> => {
        const o = await sideways(page);
        if (o > 0) problems.push(`${what}: ${o}px sideways`);
        const top = await page.locator('header.top').boundingBox();
        const under = await page.evaluate((bottom) => {
          // Elements drawn over the top bar (not inside it, not an open dialog or menu).
          const hit: string[] = [];
          for (let x = 5; x < innerWidth; x += 20) {
            const el = document.elementFromPoint(x, bottom - 4);
            if (el && !el.closest('header.top') && !el.closest('.overlay, nav.menu, .menu-scrim, .scrim, aside.drawer')) hit.push(`${el.tagName}.${el.className}`);
          }
          return [...new Set(hit)];
        }, (top?.y ?? 0) + (top?.height ?? 0));
        if (under.length) problems.push(`${what}: over the top bar: ${under.join(', ')}`);
      };

      await page.goto(`${s.base}/open?vault=${s.personalId}&file=${encodeURIComponent(`${long}.md`)}`);
      await expect(page.locator('.inline-title')).toBeVisible();
      await check('long title');
      // Several notes in tabs (the quick switcher, Ctrl+Enter = new tab on a keyboard; pinned on a phone).
      for (const n of [1, 2, 3]) {
        await page.getByRole('button', { name: 'Schnellwechsler' }).first().click();
        await page.getByRole('dialog').getByRole('combobox').or(page.getByRole('dialog').locator('input')).first().fill(p(n));
        await page.keyboard.press('Control+Enter');
        await expect(page.locator('.group.on .inline-title')).toHaveText(p(n));
        await check(`note ${n}`);
      }
      // Graph and Pinnwand as tabs.
      await page.getByRole('button', { name: 'Menü', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Vernetzung' }).click();
      await expect(page.locator('.group.on .graph-view')).toBeVisible();
      await check('graph');
      const tabs = page.locator('.group.on .otab');
      const count = await tabs.count();
      // Switch through every tab.
      for (let i = 0; i < count; i++) {
        await tabs.nth(i).getByRole('tab').click();
        await expect(tabs.nth(i)).toHaveClass(/\bon\b/);
        await check(`tab ${i}`);
      }
      // Close the graph tab: a note comes to the front.
      await page.locator('.group.on .otab', { hasText: 'Graph' }).locator('button.x').click();
      await expect(page.locator('.group.on .inline-title')).toBeVisible();
      // Close all tabs one by one; the last one leaves the start view with "Neue Notiz".
      for (let guard = 0; guard < 20 && (await tabs.count()) > 0; guard++) {
        await tabs.first().locator('button.x').click();
        await check(`after closing, ${await tabs.count()} left`);
      }
      await expect(page.locator('.group.on .welcome')).toBeVisible();
      if (size.narrow) {
        // Back key with no tab: the file list opens.
        await back(page);
        await expect(page.locator('aside.side.left')).toBeVisible();
        await check('file list');
        // Swipe to close the left drawer (back again would leave the app).
        await swipe(page, 'aside.side.left', -120);
        await expect(page.locator('aside.side.left')).toHaveCount(0);
        await page.getByRole('button', { name: 'Rechte Seitenleiste' }).first().click();
        await expect(page.locator('aside.side.right')).toBeVisible();
        await check('right drawer');
        await swipe(page, 'aside.side.right', 120);
        await expect(page.locator('aside.side.right')).toHaveCount(0);
        // Menu with a swipe.
        await page.getByRole('button', { name: 'Menü', exact: true }).click();
        await swipe(page, 'nav.menu', -120);
        await expect(page.locator('nav.menu')).toHaveCount(0);
      }
      // Quick switcher and commands: Esc and the back key close them.
      for (const name of ['Schnellwechsler', 'Befehle']) {
        await page.getByRole('button', { name, exact: true }).first().click();
        await expect(page.locator('.overlay')).toBeVisible();
        await check(name);
        await page.keyboard.press('Escape');
        await expect(page.locator('.overlay')).toHaveCount(0);
        await page.getByRole('button', { name, exact: true }).first().click();
        await back(page);
        await expect(page.locator('.overlay')).toHaveCount(0);
      }
      // Search in the left sidebar, then Esc.
      await page.getByRole('button', { name: 'Befehle', exact: true }).first().click();
      await page.getByRole('dialog').locator('input').first().fill('In allen Notizen suchen');
      await page.keyboard.press('Enter');
      await page.locator('[data-search]').fill(p(2));
      await expect(page.locator('aside.side.left')).toContainText(p(2));
      await check('search');
      await page.locator('aside.side.left .results button.link[title$="' + p(2) + '.md"]').click();
      await expect(page.locator('.group.on .inline-title')).toHaveText(p(2));
      if (size.narrow) await expect(page.locator('aside.side.left')).toHaveCount(0);

      // Offline: an existing note and a new note.
      const ctx = page.context();
      const path2 = `Ordner ${size.short}/Unterordner mit langem Namen/${p(2)}.md`;
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+End');
      await ctx.setOffline(true);
      await page.keyboard.type(' offline eins');
      await page.waitForTimeout(6_000);
      const says = await page.locator('.banner.say').allTextContents();
      await ctx.setOffline(false);
      await expect.poll(async () => (await serverNote(page, s.personalId, path2)).content, { timeout: 20_000 }).toContain('offline eins');
      await check('after offline');
      // A new note while offline.
      await ctx.setOffline(true);
      await page.getByRole('button', { name: 'Schnellwechsler' }).first().click();
      const neu = `Neu offline ${size.short}`;
      await page.getByRole('dialog').locator('input').first().fill(neu);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(3_000);
      const afterNew = { banner: await page.locator('.banner').allTextContents(), title: await page.locator('.group.on .inline-title').textContent().catch(() => null) };
      await ctx.setOffline(false);
      console.log(JSON.stringify({ says, afterNew }));
      // 9.1.0: in the browser a new note made offline waits in the page (with a warning) and goes once the connection is back.
      expect(afterNew.title).toBe(neu);
      expect(afterNew.banner.join(' ')).toContain('Noch nicht gespeichert');
      expect(afterNew.banner.join(' ')).not.toContain('Die Notiz konnte nicht angelegt werden.');
      await expect.poll(async () => (await serverNote(page, s.personalId, `${neu}.md`)).status, { timeout: 30_000 }).toBe(200);
      await expect(page.locator('.banner[data-hint="unsent"]')).toHaveCount(0, { timeout: 15_000 });
      await check('after offline new note');
      expect(problems).toEqual([]);
      expect(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|net::ERR|Failed to fetch/.test(e))).toEqual([]);
    });
  });
}
