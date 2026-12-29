import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, serverNote, state, watchConsole } from './util.js';

/**
 * 9.1.0 (security review, "Zurück-Taste als Stapel"): the browser's back button takes the steps of the Android back
 * key (menu, dialog, page back to the notes, note history) and only then leaves backsAIde; the address stays clean and
 * the history does not grow. And a new note made in the browser without a connection waits in the page (never in
 * browser storage), warns before closing and reaches the server once the connection is back.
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

/** Opens a note while online, so the editor (loaded on first use) is in the page before the connection goes. */
async function warmEditor(page: Page, name: string): Promise<void> {
  await putNote(page, `${name}.md`, `# ${name}
`);
  const item = page.locator('aside.side [role="tree"]').getByRole('treeitem', { name, exact: true });
  await expect(item).toBeVisible({ timeout: 15_000 });
  await item.click();
  await expect(page.locator('.cm-content')).toBeVisible();
}

const BEFORE = 'data:text/html,<title>vorher</title><p>vorher</p>';

/** The browser's back button (a history step of the browser, not a call into the page). */
async function browserBack(page: Page): Promise<void> {
  await page.goBack({ waitUntil: 'commit' }).catch(() => null);
  await page.waitForTimeout(300);
}

test.describe('wide window', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('browser back closes the menu and a dialog, returns to the notes, walks the note history, then leaves', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchConsole(page);
    await page.goto(BEFORE);
    await login(page, state().ownerToken, await freshOwnerCode());
    const s = state();
    await putNote(page, 'Zurück A.md', '# Zurück A\n');
    await putNote(page, 'Zurück B.md', '# Zurück B\n');
    const tree = page.locator('aside.side [role="tree"]');
    await expect(tree.getByRole('treeitem', { name: 'Zurück A', exact: true })).toBeVisible({ timeout: 15_000 });
    await tree.getByRole('treeitem', { name: 'Zurück A', exact: true }).click();
    await expect(page.locator('.group.on .inline-title')).toHaveText('Zurück A');
    await tree.getByRole('treeitem', { name: 'Zurück B', exact: true }).click();
    await expect(page.locator('.group.on .inline-title')).toHaveText('Zurück B');
    const entries = await page.evaluate(() => history.length);

    // The menu closes first.
    await page.getByRole('button', { name: 'Menü', exact: true }).click();
    await expect(page.locator('nav.menu')).toHaveCount(1);
    await browserBack(page);
    await expect(page.locator('nav.menu')).toHaveCount(0);
    expect(page.url()).toBe(`${s.base}/`);

    // A page goes back to the notes.
    await page.getByRole('button', { name: 'Menü', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Einstellungen', exact: true }).click();
    await expect(page.locator('main.main h2').first()).toContainText('Einstellungen');
    await browserBack(page);
    await expect(page.locator('.group.on .inline-title')).toHaveText('Zurück B');

    // A dialog closes, the note stays.
    await page.getByRole('button', { name: 'Schnellwechsler' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await browserBack(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.group.on .inline-title')).toHaveText('Zurück B');

    // The note history.
    await browserBack(page);
    await expect(page.locator('.group.on .inline-title')).toHaveText('Zurück A');
    expect(page.url()).toBe(`${s.base}/`);
    // No endless entries: the guard is laid on again in place.
    expect(await page.evaluate(() => history.length)).toBe(entries);

    // Nothing left to go back to: the browser leaves backsAIde as usual.
    // 9.2.1: a spec that ran before may have left a note open in the saved workspace; back rightly shows that one first.
    // Every step must lead somewhere else, a back key without effect fails here.
    const where = async (): Promise<string> => (page.url().startsWith('data:') ? 'left' : (await page.locator('.group.on .inline-title').allTextContents()).join());
    for (let at = await where(), i = 0; at !== 'left' && i < 5; i++) {
      await browserBack(page);
      await expect.poll(where).not.toBe(at);
      at = await where();
    }
    await expect.poll(() => page.url(), { timeout: 10_000 }).toMatch(/^data:/);
    expect(errors).toEqual([]);
  });

  test('a new note made offline waits in the page, warns before closing and reaches the server', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchConsole(page);
    await login(page, state().ownerToken, await freshOwnerCode());
    const s = state();
    await warmEditor(page, 'Vorher offen 1');
    const ctx = page.context();
    const name = 'Offline im Browser';
    const secret = 'Geheimer Offline-Text 4711';

    await ctx.setOffline(true);
    await page.getByRole('button', { name: 'Schnellwechsler' }).first().click();
    await page.getByRole('dialog').locator('input').first().fill(name);
    await page.keyboard.press('Enter');
    await expect(page.locator('.group.on .inline-title')).toHaveText(name);
    await expect(page.locator('.banner[data-hint="unsent"]')).toContainText('Noch nicht gespeichert – Seite nicht schließen, bis die Verbindung zurück ist.');
    await expect(page.locator('.banner.say')).not.toContainText('Die Notiz konnte nicht angelegt werden.');
    await page.locator('.cm-content').click();
    await page.keyboard.type(secret);
    await page.waitForTimeout(2_500);

    // Backend duty: the text is in no browser storage.
    const stored = await page.evaluate(async () => {
      const all: string[] = [];
      for (const st of [localStorage, sessionStorage]) for (let i = 0; i < st.length; i++) all.push(`${st.key(i)}=${st.getItem(st.key(i) ?? '')}`);
      all.push(document.cookie);
      const dbs = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : [];
      return { text: all.join('\n'), dbs: dbs.map((d) => d.name ?? '') };
    });
    expect(stored.text).not.toContain(secret);
    expect(stored.text).not.toContain(name);
    expect(stored.dbs).toEqual([]);
    expect((await ctx.cookies()).map((c) => c.value).join(' ')).not.toContain('Offline');

    // Closing the page asks first (the text lives in this page only).
    let asked = '';
    page.once('dialog', (d) => {
      asked = d.type();
      void d.dismiss();
    });
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => asked).toBe('beforeunload');
    expect(page.isClosed()).toBe(false);

    // Connection back: the note goes to the server with the text typed offline, the warning goes away.
    await ctx.setOffline(false);
    await expect.poll(async () => (await serverNote(page, s.personalId, `${name}.md`)).content, { timeout: 30_000 }).toContain(secret);
    await expect(page.locator('.banner[data-hint="unsent"]')).toHaveCount(0, { timeout: 15_000 });
    expect(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|net::ERR|Failed to fetch/.test(e))).toEqual([]);
  });

  test('a note made offline under a name another device took meanwhile becomes a conflict copy', async ({ page }) => {
    test.setTimeout(120_000);
    await login(page, state().ownerToken, await freshOwnerCode());
    const s = state();
    await warmEditor(page, 'Vorher offen 2');
    const ctx = page.context();
    const name = 'Zwei Geräte offline';
    await ctx.setOffline(true);
    await page.getByRole('button', { name: 'Schnellwechsler' }).first().click();
    await page.getByRole('dialog').locator('input').first().fill(name);
    await page.keyboard.press('Enter');
    await expect(page.locator('.group.on .inline-title')).toHaveText(name);
    await page.locator('.cm-content').click();
    await page.keyboard.type('vom Browser');
    await page.waitForTimeout(2_500);
    // Another device creates the same name (the request goes past the offline page).
    await page.route('**/v3/vaults/*/notes', (r) => r.abort('internetdisconnected'));
    await ctx.setOffline(false);
    await putNote(page, `${name}.md`, 'vom anderen Gerät');
    await page.unroute('**/v3/vaults/*/notes');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(async () => {
      const r = await page.request.get(`${s.base}/v3/vaults/${s.personalId}/changes?since=0`);
      const b = (await r.json()) as { changes: { path: string; content?: string }[] };
      return b.changes.filter((c) => c.path.startsWith(name) && c.path !== `${name}.md`).map((c) => c.content ?? '').join(' | ');
    }, { timeout: 30_000 }).toBe('vom Browser');
    await expect(page.locator('.banner[data-hint="unsent"]')).toHaveCount(0, { timeout: 15_000 });
    expect((await serverNote(page, s.personalId, `${name}.md`)).content).toBe('vom anderen Gerät');
  });
});
