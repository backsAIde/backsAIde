import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { Client, must, totp } from './harness.js';
import { FakeNative } from './fake-native.js';
import { serverNote, state, watchConsole } from './util.js';

/**
 * The Android app's page (6.3) on the shared core, in Chromium with a stand-in for the app's native side (fake-native.ts,
 * same message protocol as the Java bridge): sign-in with key and code through the native side, live editing over the
 * HTTP rounds next to a browser on the WebSocket, offline editing across an app restart with a later merge, the
 * mobile toolbar, and the presence switch. Test data only. Runs before x-live.spec.ts (it uses its own vault).
 */

test.describe.configure({ mode: 'serial' });

const NOTE = 'Unterwegs.md';
let vault = '';
let ownerSid = '';
/** The app's own key (one key is one device). */
let appToken = '';
let owner: Client;
const fake = new FakeNative();

test.beforeAll(async () => {
  const s = state();
  owner = new Client(s.base, null, '');
  must(await owner.call('POST', '/v2/session', { token: s.ownerToken, code: s.ownerCodes[8] }), 'owner session');
  vault = must(await owner.call<{ vault: { id: string } }>('POST', '/v3/vaults', { name: 'Handy' }), 'vault').vault.id;
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: NOTE, content: 'Start', baseRev: null }), 'note');
  ownerSid = /bsa_session=([^;]+)/.exec(owner.cookie)?.[1] ?? '';
  appToken = must(await owner.call<{ token: string }>('POST', '/v2/tokens', { label: 'Handy' }), 'app key').token;
});

const editorText = (p: Page): Promise<string> =>
  p.locator('.cm-content').evaluate((el) =>
    [...el.querySelectorAll('.cm-line')]
      .map((line) => {
        const c = line.cloneNode(true) as HTMLElement;
        c.querySelectorAll('.cm-ySelectionCaret, .cm-ySelectionInfo, .cm-widgetBuffer').forEach((x) => x.remove());
        return (c.textContent ?? '').replace(/​/g, '');
      })
      .join('\n')
      .trim(),
  );

async function typeAtEnd(p: Page, text: string): Promise<void> {
  await p.locator('.cm-content').click();
  await p.keyboard.press('Control+End');
  await p.keyboard.type(text, { delay: 5 });
}

async function openApp(browser: Browser): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1000, height: 800 }, hasTouch: true });
  const page = await ctx.newPage();
  await fake.attach(page);
  const errors = watchConsole(page);
  await page.goto(state().base);
  return { ctx, page, errors };
}

async function openInApp(page: Page): Promise<void> {
  await expect(page.locator('.ws')).toBeVisible();
  await page.getByLabel('Tresor wählen').selectOption({ value: vault });
  await page.getByRole('treeitem', { name: 'Unterwegs' }).click();
  await expect(page.locator('.inline-title')).toHaveText('Unterwegs');
}

async function openInBrowser(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ locale: 'de-DE' });
  await ctx.addCookies([{ name: 'bsa_session', value: ownerSid, url: state().base, httpOnly: true, sameSite: 'Strict' }]);
  const page = await ctx.newPage();
  await page.goto(state().base);
  await expect(page.locator('.ws')).toBeVisible();
  await page.getByLabel('Tresor wählen').selectOption({ value: vault });
  await page.getByRole('treeitem', { name: 'Unterwegs' }).click();
  await expect(page.locator('.statusbar .conn')).toHaveText('Live');
  return { ctx, page };
}

test('the app signs in through its native side (key, then a code) and edits live next to a browser', async ({ browser }) => {
  const s = state();
  const app = await openApp(browser);
  await app.page.getByLabel('Serveradresse').fill(s.base);
  await app.page.getByLabel('Zugangsschlüssel').fill(appToken);
  await app.page.getByRole('button', { name: 'Öffnen' }).click();
  await expect(app.page.getByLabel('Code aus der Authenticator-App')).toBeVisible();
  await app.page.getByLabel('Code aus der Authenticator-App').fill(s.ownerCodes[7] ?? '');
  await app.page.getByRole('button', { name: 'Öffnen' }).click();
  await openInApp(app.page);
  await expect(app.page.locator('.statusbar .conn')).toHaveText('Live');
  // The device secret came with the approval and stays on the native side.
  expect(fake.secret).not.toBe('');
  expect(await app.page.evaluate(() => document.documentElement.outerHTML.includes('deviceSecret'))).toBe(false);
  const web = await openInBrowser(browser);
  await Promise.all([typeAtEnd(app.page, ' vom Handy'), typeAtEnd(web.page, ' vom PC')]);
  await expect(async () => expect(await editorText(app.page)).toBe(await editorText(web.page))).toPass({ timeout: 15_000 });
  const text = await editorText(app.page);
  expect(text).toContain('vom Handy');
  expect(text).toContain('vom PC');
  await expect.poll(async () => (await serverNote(web.page, vault, NOTE)).content.trim(), { timeout: 10_000 }).toBe(text);
  // Nothing went from the app page to the server by itself: only the native side sent requests.
  expect(fake.sent.some((p) => p.includes('/sync'))).toBe(true);
  expect(app.errors).toEqual([]);
  await web.ctx.close();
  await app.ctx.close();
});

test('offline in the app: typing survives an app restart and merges with what the browser wrote meanwhile', async ({ browser }) => {
  const app = await openApp(browser);
  await openInApp(app.page);
  await expect(app.page.locator('.statusbar .conn')).toHaveText('Live');
  fake.offline = true;
  await expect(app.page.locator('.statusbar .conn')).toHaveText(/Offline/, { timeout: 10_000 });
  await typeAtEnd(app.page, ' offline eins');
  // Let the document reach the store (saved after a short pause), then "restart" the app.
  await app.page.waitForTimeout(1500);
  await app.page.reload();
  await openInApp(app.page);
  await expect(app.page.locator('.cm-content')).toContainText('offline eins');
  await typeAtEnd(app.page, ' offline zwei');
  const web = await openInBrowser(browser);
  await typeAtEnd(web.page, ' browser');
  await app.page.waitForTimeout(1000);
  fake.offline = false;
  await expect(app.page.locator('.statusbar .conn')).toHaveText('Live', { timeout: 15_000 });
  await expect(async () => expect(await editorText(app.page)).toBe(await editorText(web.page))).toPass({ timeout: 15_000 });
  const text = await editorText(web.page);
  for (const w of ['offline eins', 'offline zwei', 'browser', 'vom Handy', 'vom PC']) expect(text).toContain(w);
  expect(text.split('offline eins').length).toBe(2);
  await expect.poll(async () => (await serverNote(web.page, vault, NOTE)).content.trim(), { timeout: 10_000 }).toBe(text);
  // The outbox of the note is empty again.
  expect([...fake.lists.entries()].filter(([k, v]) => k.startsWith('out:') && v.length > 0)).toEqual([]);
  // The offline copy of the vault and the note's document are in the native store, nothing in browser storage.
  expect([...fake.store.keys()].some((k) => k === `vault:${vault}`)).toBe(true);
  expect([...fake.store.keys()].some((k) => k.startsWith(`y:${vault}:`))).toBe(true);
  expect(await app.page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length])).toEqual([0, 0, 0]);
  expect(app.errors).toEqual([]);
  await web.ctx.close();
  await app.ctx.close();
});

test('the app starts without a connection from its offline copy and shows the notes', async ({ browser }) => {
  fake.offline = true;
  const app = await openApp(browser);
  await openInApp(app.page);
  await expect(app.page.locator('.cm-content')).toContainText('offline zwei');
  fake.offline = false;
  await app.ctx.close();
});

test('the mobile toolbar formats in the editor', async ({ browser }) => {
  const app = await openApp(browser);
  await openInApp(app.page);
  await expect(app.page.locator('.statusbar .conn')).toHaveText('Live');
  await app.page.locator('.cm-content').click();
  await app.page.keyboard.press('Control+End');
  await app.page.keyboard.press('Enter');
  await app.page.keyboard.type('Aufgabe');
  await app.page.getByRole('toolbar', { name: 'Formatieren' }).getByRole('button', { name: 'Aufgabe' }).click();
  await expect(app.page.locator('.cm-content')).toContainText('[ ] Aufgabe');
  await expect.poll(async () => (await owner.call<{ content: string }>('GET', `/v3/vaults/${vault}/note?path=${encodeURIComponent(NOTE)}`)).body.content, { timeout: 10_000 }).toContain('- [ ] Aufgabe');
  await app.ctx.close();
});

test('presence can be switched off in the settings and is kept on the server', async ({ browser }) => {
  const web = await openInBrowser(browser);
  await web.page.getByRole('button', { name: /Menü/ }).click();
  await web.page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await web.page.getByRole('tab', { name: 'Meine Daten' }).click();
  const group = web.page.getByRole('group', { name: 'Anwesenheit' });
  await group.getByRole('button', { name: 'Aus' }).click();
  await expect(group.getByRole('button', { name: 'Aus' })).toHaveAttribute('aria-pressed', 'true');
  expect((await owner.call<{ presence: boolean }>('GET', '/v3/me')).body.presence).toBe(false);
  await group.getByRole('button', { name: 'An' }).click();
  await expect.poll(async () => (await owner.call<{ presence: boolean }>('GET', '/v3/me')).body.presence).toBe(true);
  await web.ctx.close();
});

// ---------------------------------------------------------------------------------------------------------------- 6.4

/** Every banner text the page showed (a banner lasts 7 s and the next one replaces it). */
async function recordBanners(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __banners: string[] }).__banners = seen;
    new MutationObserver(() => {
      document.querySelectorAll('.banners .banner span').forEach((s) => {
        const t = s.textContent ?? '';
        if (t && !seen.includes(t)) seen.push(t);
      });
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
}
const banners = (p: Page): Promise<string[]> => p.evaluate(() => (window as unknown as { __banners?: string[] }).__banners ?? []);

async function pickVault(p: Page, id: string): Promise<void> {
  await expect(p.locator('.ws')).toBeVisible();
  await p.getByLabel('Tresor wählen').selectOption({ value: id });
}

async function newNote(p: Page, name: string): Promise<void> {
  await p.getByRole('button', { name: 'Neue Notiz', exact: true }).click();
  await p.locator('#prompt-input').fill(name);
  await p.getByRole('button', { name: 'Anlegen' }).click();
  await expect(p.locator('.inline-title')).toHaveText(name);
}

async function noteMenu(p: Page, item: string): Promise<void> {
  await p.getByRole('button', { name: 'Weitere Aktionen' }).click();
  await p.getByRole('menuitem', { name: item }).click();
}

async function renameInTree(p: Page, from: string, to: string): Promise<void> {
  // F2 renames the open note (the hotkey of the work area).
  await p.getByRole('treeitem', { name: from, exact: true }).click();
  await expect(p.locator('.inline-title')).toHaveText(from);
  await p.keyboard.press('F2');
  await expect(p.locator('#prompt-input')).toHaveValue(from);
  await p.locator('#prompt-input').fill(to);
  await p.getByRole('button', { name: 'Umbenennen' }).click();
  await expect(p.getByRole('treeitem', { name: to, exact: true })).toBeVisible();
}

async function deleteOpen(p: Page): Promise<void> {
  await noteMenu(p, 'In den Papierkorb');
  await p.getByRole('dialog').getByRole('button', { name: 'In den Papierkorb' }).click();
}

const reconnect = async (p: Page, f: FakeNative): Promise<void> => {
  f.offline = false;
  await p.evaluate(() => window.dispatchEvent(new Event('online')));
};

const noteOf = (c: Client, v: string, path: string): Promise<{ status: number; body: { content?: string; rev?: number } }> => c.call<{ content?: string; rev?: number }>('GET', `/v3/vaults/${v}/note?path=${encodeURIComponent(path)}`);

test('6.4 offline in the app: create, edit, rename and delete, across a restart; on reconnect the server has it all', async ({ browser }) => {
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Weg.md', content: 'kann weg', baseRev: null }), 'note');
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Alt.md', content: 'alter Name', baseRev: null }), 'note');
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1000, height: 800 }, hasTouch: true });
  const page = await ctx.newPage();
  await fake.attach(page);
  await recordBanners(page);
  const errors = watchConsole(page);
  await page.goto(state().base);
  await pickVault(page, vault);
  // Opened once with a connection: the app keeps the document (needed to edit or delete an existing note offline).
  await page.getByRole('treeitem', { name: 'Weg', exact: true }).click();
  await expect(page.locator('.statusbar .conn')).toHaveText('Live');
  await page.waitForTimeout(2500); // the offline copy of the vault is written
  fake.offline = true;
  await expect(page.locator('.statusbar .conn')).toHaveText(/Offline/, { timeout: 10_000 });

  await newNote(page, 'Neu offline');
  await expect.poll(() => banners(page)).toContainEqual(expect.stringContaining('offline angelegt'));
  await expect(page.locator('.statusbar')).toContainText('Offline angelegt, wird übertragen');
  await typeAtEnd(page, 'erster Satz');
  await expect(page.locator('.notebar .state')).toHaveText('Offline gespeichert', { timeout: 5000 });
  await noteMenu(page, 'Umbenennen oder verschieben');
  await page.locator('#prompt-input').fill('Neu umbenannt');
  await page.getByRole('button', { name: 'Umbenennen' }).click();
  await expect(page.getByRole('treeitem', { name: 'Neu umbenannt', exact: true })).toBeVisible();
  await expect(page.getByRole('treeitem', { name: 'Neu offline', exact: true })).toHaveCount(0);
  await renameInTree(page, 'Alt', 'Alt neu');
  await expect(page.getByRole('treeitem', { name: 'Alt', exact: true })).toHaveCount(0);
  await page.getByRole('treeitem', { name: 'Weg', exact: true }).click();
  await deleteOpen(page);
  await expect(page.getByRole('treeitem', { name: 'Weg', exact: true })).toHaveCount(0);
  // The queue is in the native store, nothing in browser storage.
  expect(JSON.parse(fake.store.get(`ops:${vault}`) ?? '[]')).toHaveLength(3);
  expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length])).toEqual([0, 0, 0]);

  // Restart of the app, still offline: everything is still shown, the new note can be opened.
  await page.reload();
  await pickVault(page, vault);
  await expect(page.getByRole('treeitem', { name: 'Neu umbenannt', exact: true })).toBeVisible();
  await expect(page.getByRole('treeitem', { name: 'Alt neu', exact: true })).toBeVisible();
  await expect(page.getByRole('treeitem', { name: 'Weg', exact: true })).toHaveCount(0);
  await page.getByRole('treeitem', { name: 'Neu umbenannt', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('erster Satz');

  await reconnect(page, fake);
  await expect.poll(async () => (await noteOf(owner, vault, 'Neu umbenannt.md')).body.content ?? '', { timeout: 20_000 }).toContain('erster Satz');
  await expect.poll(() => fake.store.get(`ops:${vault}`), { timeout: 20_000 }).toBe('[]');
  expect((await noteOf(owner, vault, 'Neu offline.md')).status).toBe(404);
  expect((await noteOf(owner, vault, 'Alt neu.md')).body.content).toBe('alter Name');
  expect((await noteOf(owner, vault, 'Alt.md')).status).toBe(404);
  expect((await noteOf(owner, vault, 'Weg.md')).status).toBe(404);
  // The created note now has its id: it opens live.
  await expect(page.locator('.statusbar .conn')).toHaveText('Live', { timeout: 15_000 });
  expect(errors).toEqual([]);
  await ctx.close();
});

test('6.4 conflicts after offline steps: a taken name gets a copy, a changed note is not deleted, a taken rename target gets a suffix', async ({ browser }) => {
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Geaendert.md', content: 'v1', baseRev: null }), 'note');
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Quelle.md', content: 'aus der Quelle', baseRev: null }), 'note');
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1000, height: 800 }, hasTouch: true });
  const page = await ctx.newPage();
  await fake.attach(page);
  await recordBanners(page);
  await page.goto(state().base);
  await pickVault(page, vault);
  await page.getByRole('treeitem', { name: 'Geaendert', exact: true }).click();
  await expect(page.locator('.statusbar .conn')).toHaveText('Live');
  await page.waitForTimeout(2500);
  fake.offline = true;
  await expect(page.locator('.statusbar .conn')).toHaveText(/Offline/, { timeout: 10_000 });
  await deleteOpen(page);
  await expect(page.getByRole('treeitem', { name: 'Geaendert', exact: true })).toHaveCount(0);
  await newNote(page, 'Doppelt');
  await typeAtEnd(page, 'vom Handy offline');
  await expect(page.locator('.notebar .state')).toHaveText('Offline gespeichert', { timeout: 5000 });
  await renameInTree(page, 'Quelle', 'Ziel');
  // Meanwhile in the browser: the same new name, the deleted note changed, the rename target made.
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Doppelt.md', content: 'vom Browser', baseRev: null }), 'note');
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Ziel.md', content: 'Ziel vom Browser', baseRev: null }), 'note');
  const cur = must(await noteOf(owner, vault, 'Geaendert.md'), 'note');
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Geaendert.md', content: 'v2 vom Browser', baseRev: cur.rev ?? 0 }), 'note');

  await reconnect(page, fake);
  await expect.poll(() => banners(page), { timeout: 20_000 }).toContainEqual(expect.stringContaining('„Doppelt“ gab es auf dem Server schon'));
  await expect.poll(() => fake.store.get(`ops:${vault}`), { timeout: 20_000 }).toBe('[]');
  const all = await banners(page);
  expect(all.some((t) => t.includes('„Geaendert“ wurde nicht gelöscht'))).toBe(true);
  expect(all.some((t) => t.includes('„Ziel (2)“'))).toBe(true);
  // Server: nothing lost, nothing silently replaced.
  expect((await noteOf(owner, vault, 'Doppelt.md')).body.content).toBe('vom Browser');
  const list = must(await owner.call<{ notes: { path: string }[] }>('GET', `/v3/vaults/${vault}/notes`), 'list').notes.map((n) => n.path);
  const copy = list.find((p) => p.startsWith('Doppelt (Konflikt'));
  expect(copy).toBeTruthy();
  expect((await noteOf(owner, vault, copy ?? '')).body.content).toContain('vom Handy offline');
  expect((await noteOf(owner, vault, 'Geaendert.md')).body.content).toBe('v2 vom Browser');
  expect((await noteOf(owner, vault, 'Ziel.md')).body.content).toBe('Ziel vom Browser');
  expect((await noteOf(owner, vault, 'Ziel (2).md')).body.content).toBe('aus der Quelle');
  expect((await noteOf(owner, vault, 'Quelle.md')).status).toBe(404);
  // The note that was not deleted is back in the app.
  await expect(page.getByRole('treeitem', { name: 'Geaendert', exact: true })).toBeVisible({ timeout: 15_000 });
  await ctx.close();
});

test('6.4 rights lost for offline creates: rescued into the personal vault (vault gone at start, and write right taken)', async ({ browser }) => {
  const s = state();
  const gone = must(await owner.call<{ vault: { id: string } }>('POST', '/v3/vaults', { name: 'Projekt' }), 'vault').vault.id;
  const lower = must(await owner.call<{ vault: { id: string } }>('POST', '/v3/vaults', { name: 'Projekt Zwei' }), 'vault').vault.id;
  const made = must(await owner.call<{ id: string; pairing: { code: string } }>('POST', '/v3/users', { name: 'Mia Mobil', role: 'member' }), 'user');
  for (const v of [gone, lower]) must(await owner.call('PUT', `/v3/vaults/${v}/members/${made.id}`, { role: 'editor' }), 'member');
  const paired = must(await new Client(s.base, null, '').call<{ token: string }>('POST', '/v2/pair', { code: made.pairing.code, label: 'Mia Handy' }), 'pair');
  const dev = 'e2e5'.repeat(8);
  const mia = new Client(s.base, paired.token, dev);
  const mb = must(await mia.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'mia mfa');
  must(await mia.call('POST', '/v2/mfa/activate', { code: totp(mb.secret) }), 'mia mfa on');
  const personal = must(await mia.call<{ vaults: { id: string; kind: string }[] }>('GET', '/v3/me'), 'me').vaults.find((v) => v.kind === 'personal')?.id ?? '';
  // Mia's phone: its own native side with her key, device and device secret.
  const miaFake = new FakeNative(dev);
  miaFake.server = s.base;
  miaFake.token = paired.token;
  miaFake.secret = mia.secret;
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1000, height: 800 }, hasTouch: true });
  const page = await ctx.newPage();
  await miaFake.attach(page);
  await recordBanners(page);
  await page.goto(s.base);
  for (const v of [gone, lower]) {
    await pickVault(page, v);
    await expect(page.locator('.explorer')).toContainText('Noch keine Notizen');
    await page.waitForTimeout(2500);
  }
  miaFake.offline = true;
  await pickVault(page, lower);
  await newNote(page, 'Leseplan');
  await typeAtEnd(page, 'Text im Lese-Tresor');
  await expect(page.locator('.notebar .state')).toHaveText('Offline gespeichert', { timeout: 5000 });
  await pickVault(page, gone);
  await newNote(page, 'Geheimplan');
  await typeAtEnd(page, 'Text im verschwundenen Tresor');
  await expect(page.locator('.notebar .state')).toHaveText('Offline gespeichert', { timeout: 5000 });
  // Meanwhile: Mia leaves "Projekt" and may only read in "Projekt Zwei".
  must(await owner.call('PUT', `/v3/vaults/${gone}/members/${made.id}`, { role: null }), 'leave');
  must(await owner.call('PUT', `/v3/vaults/${lower}/members/${made.id}`, { role: 'reader' }), 'reader');
  // The app starts again with a connection: "Projekt" is gone, its offline note goes to Mia's own vault first.
  miaFake.offline = false;
  await page.reload();
  await expect(page.locator('.ws')).toBeVisible();
  await expect.poll(async () => (await noteOf(mia, personal, 'Gerettet/Projekt/Geheimplan.md')).body.content ?? '', { timeout: 20_000 }).toContain('Text im verschwundenen Tresor');
  expect(miaFake.store.get(`ops:${gone}`)).toBe('[]');
  // "Projekt Zwei": the create is refused (403), the note goes to Mia's own vault as well.
  await pickVault(page, lower);
  await expect.poll(async () => (await noteOf(mia, personal, 'Gerettet/Projekt Zwei/Leseplan.md')).body.content ?? '', { timeout: 20_000 }).toContain('Text im Lese-Tresor');
  expect((await noteOf(owner, lower, 'Leseplan.md')).status).toBe(404);
  await expect.poll(() => miaFake.store.get(`ops:${lower}`), { timeout: 10_000 }).toBe('[]');
  const all = await banners(page);
  expect(all.some((t) => t.includes('Den Tresor „Projekt“ gibt es für dich nicht mehr'))).toBe(true);
  expect(all.some((t) => t.includes('In „Projekt Zwei“ darfst du keine Notiz mehr anlegen'))).toBe(true);
  await ctx.close();
});

test('6.4 the account page in the app makes no keys (they are made in the browser), the native side refuses it too', async ({ browser }) => {
  const app = await openApp(browser);
  await expect(app.page.locator('.ws')).toBeVisible();
  await app.page.getByRole('button', { name: /Menü/ }).click();
  await app.page.getByRole('menuitem', { name: 'Schlüssel' }).click();
  await expect(app.page.getByText('Neue Schlüssel erzeugst du im Browser')).toBeVisible();
  await expect(app.page.getByRole('button', { name: 'Erzeugen', exact: true })).toHaveCount(0);
  const r = await app.page.evaluate(async () => {
    const w = window as unknown as { bsaBridge: { postMessage(m: string): void; onmessage: ((e: { data: unknown }) => void) | null } };
    return new Promise<string>((resolve) => {
      const before = w.bsaBridge.onmessage;
      w.bsaBridge.onmessage = (e) => { w.bsaBridge.onmessage = before; resolve(String(e.data)); };
      w.bsaBridge.postMessage(JSON.stringify({ id: 99_999, op: 'request', method: 'POST', path: '/v2/tokens', body: '{"label":"x"}' }));
    });
  });
  expect((JSON.parse(r) as { status: number }).status).toBe(400);
  await app.ctx.close();
});

test('6.5 in the app (WebView stand-in, touch): graph, PDF viewer without frames, math, Mermaid, layout from the server', async ({ browser }) => {
  // A one-page PDF and a note with an embed, math and a diagram, written by the owner.
  const text = 'BT /F1 18 Tf 30 120 Td (Handy PDF) Tj ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let pdf = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = Buffer.from(pdf, 'latin1');
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const up = await fetch(`${state().base}/v3/vaults/${vault}/files/${hash}`, { method: 'PUT', headers: { cookie: owner.cookie, origin: state().base, 'x-file-name': 'Mobil.pdf' }, body: bytes });
  expect(up.status).toBeLessThan(300);
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Mobil.md', content: '# Mobil\n\n$a^2+b^2=c^2$\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n![[Mobil.pdf]]\n\nSiehe [[Unterwegs]].\n', baseRev: null }), 'note');
  const app = await openApp(browser);
  await pickVault(app.page, vault);
  await app.page.getByRole('treeitem', { name: 'Mobil' }).tap();
  await app.page.getByRole('button', { name: 'Lesen', exact: true }).tap();
  const art = app.page.locator('.group.on article.reading');
  await expect(art.locator('.katex')).toBeVisible();
  await expect(art.locator('.mermaid-block.drawn svg')).toBeVisible({ timeout: 15000 });
  await expect(art.locator('.pdf-embed canvas.pdf-page')).toBeVisible({ timeout: 15000 });
  await art.locator('a[data-pdf-open]').tap();
  await expect(app.page.locator('.pdf-view .textLayer')).toContainText('Handy PDF', { timeout: 15000 });
  expect(await app.page.locator('iframe, embed, object').count()).toBe(0);
  // The graph with touch: a tap on the canvas, the picture is drawn.
  await app.page.getByRole('button', { name: 'Graph öffnen' }).first().tap();
  const gl = app.page.locator('.group.on canvas.graph-gl');
  await expect(gl).toHaveAttribute('data-frames', /[1-9]/);
  await app.page.locator('.group.on canvas.graph-top').tap();
  // The layout of the app is kept on the server too (the app key belongs to the owner: the same person's work area).
  await expect.poll(async () => JSON.stringify((await owner.call('GET', `/v3/vaults/${vault}/workspace`)).body), { timeout: 5000 }).toContain('"kind":"graph"');
  expect([...fake.store.keys()].filter((k) => /workspace|layout|bookmark/i.test(k))).toEqual([]);
  expect(app.errors).toEqual([]);
  await app.ctx.close();
});

test('6.8 a Pinnwand in the app: live over the HTTP rounds, a card moved reaches the server, exports go through "save as"', async ({ browser }) => {
  const board = '{\n  "format": "backsaide-pinnwand",\n  "version": 1,\n  "karten": [\n    {"id":"a1","art":"text","text":"Am Handy","x":0,"y":0,"breite":240,"hoehe":120},\n    {"id":"b2","art":"text","text":"Zweite","x":400,"y":0,"breite":240,"hoehe":120}\n  ],\n  "verbindungen": [\n    {"id":"e1","von":"a1","nach":"b2"}\n  ]\n}\n';
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Handy.pinnwand', content: board, baseRev: null }), 'board');
  const app = await openApp(browser);
  await pickVault(app.page, vault);
  await app.page.getByRole('treeitem', { name: 'Handy.pinnwand' }).tap();
  const b = app.page.locator('.group.on .pinnwand');
  await expect(b).toHaveAttribute('data-editable', '1', { timeout: 15_000 });
  await expect(b.locator('.pw-card')).toHaveCount(2);
  const box = await b.locator('.pw-card[data-id="a1"]').boundingBox();
  if (!box) throw new Error('no card');
  await app.page.mouse.move(box.x + 6, box.y + 5);
  await app.page.mouse.down();
  for (let i = 1; i <= 6; i++) await app.page.mouse.move(box.x + 6, box.y + 5 + i * 20);
  await app.page.mouse.up();
  await expect.poll(async () => {
    const t = (await owner.call<{ content: string }>('GET', `/v3/vaults/${vault}/note?path=${encodeURIComponent('Handy.pinnwand')}`)).body.content;
    return (JSON.parse(t) as { karten: { id: string; y: number }[] }).karten.find((k) => k.id === 'a1')?.y ?? 0;
  }, { timeout: 15_000 }).toBeGreaterThan(0);
  // Exports leave through the native "save as", never as a blob download inside the WebView.
  let downloads = 0;
  app.page.on('download', () => downloads++);
  await b.locator('[data-export-menu]').click();
  await b.locator('[data-export="png"]').click();
  await expect.poll(() => fake.saved.length, { timeout: 10_000 }).toBeGreaterThan(0);
  const png = fake.saved.at(-1);
  expect(png?.name).toBe('Handy.png');
  expect(png?.mime).toBe('image/png');
  expect(png?.bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  await b.locator('[data-export-menu]').click();
  await b.locator('[data-export="canvas"]').click();
  await expect.poll(() => fake.saved.length, { timeout: 10_000 }).toBeGreaterThan(1);
  expect(JSON.parse(fake.saved.at(-1)?.bytes.toString('utf8') ?? '{}').edges[0].fromNode).toBe('a1');
  expect(downloads).toBe(0);
  expect([...fake.store.keys()].filter((k) => /pinnwand|export/i.test(k))).toEqual([]);
  expect(app.errors).toEqual([]);
  await app.ctx.close();
});

test('6.8 exports in the app: a note as Word, an Ansicht as Excel and the vault as an Umzug package, all through "save as"', async ({ browser }) => {
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Export/Handy-Bericht.md', content: '# Bericht\n\nVom **Handy** exportiert.\n\n- [x] fertig\n', baseRev: null }), 'note');
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Export/Liste.base', content: 'views:\n  - type: table\n    name: Liste\n    order: [file.name]\n', baseRev: null }), 'base');
  const app = await openApp(browser);
  await pickVault(app.page, vault);
  let downloads = 0;
  app.page.on('download', () => downloads++);
  const before = fake.saved.length;
  // A note through the dialog of the note's menu (command palette).
  await app.page.getByRole('treeitem', { name: 'Handy-Bericht' }).tap();
  await expect(app.page.locator('.group.on .inline-title')).toHaveText('Handy-Bericht');
  await app.page.locator('body').press('Control+p');
  await app.page.getByRole('combobox', { name: 'Befehle' }).fill('Notiz exportieren');
  await app.page.keyboard.press('Enter');
  await app.page.getByRole('dialog').locator('[data-export-format="docx"]').click();
  await expect.poll(() => fake.saved.length, { timeout: 10_000 }).toBe(before + 1);
  const docx = fake.saved.at(-1);
  expect(docx?.name).toBe('Handy-Bericht.docx');
  expect(docx?.mime).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  expect(docx?.bytes.subarray(0, 2).toString()).toBe('PK');
  // The Ansicht's export menu: the workbook is built by the server and saved by the app.
  await app.page.getByRole('treeitem', { name: 'Liste.base' }).tap();
  const view = app.page.locator('.group.on .base-view.full');
  await view.locator('[data-view-export-menu]').click();
  await view.locator('[data-view-export="xlsx"]').click();
  await expect.poll(() => fake.saved.length, { timeout: 10_000 }).toBe(before + 2);
  expect(fake.saved.at(-1)?.name).toBe('Liste.xlsx');
  // The vault as a Joplin package: the server answers with as=json, the bridge saves it.
  await app.page.getByRole('button', { name: /Menü/ }).click();
  await app.page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await app.page.getByRole('tab', { name: 'Tresor' }).click();
  await app.page.locator('[data-umzug-target]').selectOption('joplin');
  await app.page.locator('[data-umzug-run]').click();
  await expect.poll(() => fake.saved.length, { timeout: 15_000 }).toBe(before + 3);
  const zip = fake.saved.at(-1);
  expect(zip?.name).toMatch(/^backsAIde-joplin-Handy-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(zip?.mime).toBe('application/zip');
  expect(fake.sent.some((p) => p.includes('/export?target=joplin&as=json'))).toBe(true);
  await expect(app.page.locator('[data-umzug] [role="status"]')).toHaveText('Gespeichert.');
  expect(downloads).toBe(0);
  expect(await app.page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length])).toEqual([0, 0, 0]);
  expect(app.errors).toEqual([]);
  await app.ctx.close();
});
