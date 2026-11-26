import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { Client, must, totp } from './harness.js';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.5 Tresor-Chat in the browser: two people in a shared vault see each other in the chat tab (with the note the other
 * has open, its name only when they may read it), write to each other, get the unread number on the chat button,
 * see `[[Note]]` as an internal link and web addresses as plain text, a notice of the server set apart, and delete
 * their own message. Own vault "Chat-Test"; test data only.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
let vault = '';
let paulaSid = '';
let paula: { ctx: BrowserContext; page: Page; errors: string[] } | null = null;

const base = (): string => state().base;
const api = async (p: Page, method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown) => {
  const r = await p.request.fetch(`${base()}${path}`, { method, headers: { origin: base(), 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  return { status: r.status(), body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};
const put = (path: string, content: string) => api(page, 'PUT', `/v3/vaults/${vault}/notes`, { path, content, baseRev: null });

async function openNote(p: Page, name: string): Promise<void> {
  await p.keyboard.press('Control+o');
  await p.getByRole('combobox', { name: 'Schnellwechsler' }).fill(name);
  await p.keyboard.press('Enter');
  await expect(p.locator('.group.on .inline-title')).toHaveText(name);
}

async function openAs(browser: Browser, sid: string): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: 'bsa_session', value: sid, url: base(), httpOnly: true, sameSite: 'Strict' }]);
  const p = await ctx.newPage();
  const errs = watchConsole(p);
  await p.goto(base());
  await expect(p.locator('.ws')).toBeVisible();
  await p.getByLabel('Tresor wählen').selectOption(vault);
  await expect(p.locator('.ws-main .tabbar').first()).toBeVisible();
  return { ctx, page: p, errors: errs };
}

const chatTab = (p: Page) => p.locator('aside.side.right [role="tab"][data-tab="chat"]');
const chatPane = (p: Page) => p.locator('aside.side.right .chat-pane');

async function openChat(p: Page): Promise<void> {
  await p.locator('button.chat-btn').first().click();
  await expect(chatPane(p)).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  const s = state();
  for (let attempt = 0; ; attempt++) {
    try {
      await login(page, s.ownerToken, await freshOwnerCode());
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
      await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    }
  }
  vault = String(((await api(page, 'POST', '/v3/vaults', { name: 'Chat-Test' })).body.vault as { id: string }).id);
  await put('Plan.md', '# Plan\n\nWas wir vorhaben.\n');
  await put('Geheim/Gehalt.md', '# Gehalt\n\nGEHEIM 5000\n');
  // Paula writes in the vault but may not see the folder "Geheim".
  const made = (await api(page, 'POST', '/v3/users', { name: 'Paula Chat', role: 'member' })).body as { id: string; pairing: { code: string } };
  must({ status: (await api(page, 'PUT', `/v3/vaults/${vault}/members/${made.id}`, { role: 'editor' })).status, body: {} }, 'member');
  must({ status: (await api(page, 'PUT', `/v3/vaults/${vault}/rules`, { userId: made.id, folder: 'Geheim', role: 'none' })).status, body: {} }, 'rule');
  const paired = must(await new Client(s.base, null, '').call<{ token: string }>('POST', '/v2/pair', { code: made.pairing.code, label: 'Paula Laptop' }), 'pair');
  const pc = new Client(s.base, paired.token, 'e2e9'.repeat(8));
  const pb = must(await pc.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'mfa');
  const pa = must(await pc.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(pb.secret) }), 'mfa on');
  const web = new Client(s.base, null, '');
  must(await web.call('POST', '/v2/session', { token: paired.token, code: pa.backup[0] }), 'paula session');
  paulaSid = /bsa_session=([^;]+)/.exec(web.cookie)?.[1] ?? '';
  await page.reload();
  await page.getByLabel('Tresor wählen').selectOption(vault);
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
});

test.afterAll(async () => {
  await paula?.ctx.close();
  // Leave the server as the other specs expect it: the personal vault is the chosen one again (the choice is kept on the
  // server, and the specs after this one look for their notes there).
  await page.setViewportSize({ width: 1280, height: 900 }).catch(() => undefined);
  await page.getByLabel('Tresor wählen').selectOption(state().personalId).catch(() => undefined);
  await page.waitForTimeout(1500);
  await page.close();
});

test('two people see each other in the vault, with the open note only where it may be read', async ({ browser }) => {
  await openNote(page, 'Plan');
  paula = await openAs(browser, paulaSid);
  await openChat(paula.page);
  const people = chatPane(paula.page).locator('.chat-people');
  await expect(people.locator('.chat-person')).toHaveCount(1);
  await expect(people.locator('.chat-person button.link')).toHaveText('Plan');
  // The owner opens a note Paula may not read: for her it is just "a note", its name never reaches her page.
  await openNote(page, 'Gehalt');
  await expect(page.locator('.group.on .inline-title')).toHaveAttribute('title', 'Geheim/Gehalt.md');
  await expect(people.locator('.chat-person')).toContainText('eine Notiz');
  await expect(people).not.toContainText('Gehalt');
  // The owner sees Paula in the vault too.
  await openChat(page);
  await expect(chatPane(page).locator('.chat-person')).toContainText('Paula Chat');
});

test('they write to each other: unread number, sender and time, internal links, web addresses as text', async () => {
  const p = paula!.page;
  // The owner looks at another tab of the right sidebar: the unread number shows on the chat tab and the button.
  await page.locator('aside.side.right [role="tab"][data-tab="links"]').click();
  const input = chatPane(p).getByRole('textbox', { name: 'Nachricht' });
  await input.fill('Hallo! Siehe [[Plan]] und [[Gehalt]] und https://example.org/x <b>fett</b>');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  const mine = chatPane(p).locator('.chat-msg.mine');
  await expect(mine).toHaveCount(1);
  await expect(mine.locator('.chat-name')).toHaveText('Du');
  await expect(mine.locator('time')).toHaveCount(1);
  await expect(page.locator('button.chat-btn')).toHaveAttribute('aria-label', 'Chat, 1 ungelesen');
  await expect(chatTab(page)).toHaveText('Chat (1 neu)');
  await chatTab(page).click();
  const msg = chatPane(page).locator('.chat-msg').first();
  await expect(msg.locator('.chat-name')).toHaveText('Paula Chat');
  // For the owner both notes are readable, so both are links; the web address and the markup stay plain text.
  await expect(msg.locator('.chat-text button.link')).toHaveText(['Plan', 'Gehalt']);
  await expect(msg.locator('a')).toHaveCount(0);
  await expect(msg.locator('b')).toHaveCount(0);
  await expect(msg.locator('.chat-text')).toContainText('https://example.org/x <b>fett</b>');
  // For Paula, [[Gehalt]] is plain text: she may not read that note.
  await expect(mine.locator('.chat-text button.link')).toHaveText(['Plan']);
  await expect(mine.locator('.chat-text')).toContainText('[[Gehalt]]');
  await expect(page.locator('button.chat-btn')).toHaveCount(0);
  // The owner answers; Paula sees it while her chat is open, and her unread number stays at nothing.
  const own = chatPane(page).getByRole('textbox', { name: 'Nachricht' });
  await own.fill('Gern, ich schaue es mir an.\nZweite Zeile.');
  await own.press('Enter');
  await expect(chatPane(p).locator('.chat-msg:not(.mine)')).toContainText('Gern, ich schaue es mir an.');
  await expect(chatPane(p).locator('.chat-msg:not(.mine) .chat-text')).toHaveCSS('white-space', 'pre-wrap');
  // A link in a message opens the note.
  await chatPane(p).locator('.chat-msg.mine .chat-text button.link', { hasText: 'Plan' }).click();
  await expect(p.locator('.group.on .inline-title')).toHaveAttribute('title', 'Plan.md');
});

test('a notice of the server is set apart; only the sender deletes a message; nothing in browser storage', async () => {
  const p = paula!.page;
  await expect(chatPane(p).locator('.chat-retention')).toHaveCount(0);
  await chatPane(page).locator('.chat-retention select').selectOption('7');
  const notice = chatPane(p).locator('.chat-sys');
  await expect(notice).toContainText('hat die Löschfrist auf 7 Tage gestellt.');
  await expect(chatPane(p).locator('.chat-note')).toContainText('nach 7 Tagen');
  // No delete button on the owner's message for Paula; her own goes.
  await expect(chatPane(p).locator('.chat-msg:not(.mine) .chat-del')).toHaveCount(0);
  await chatPane(p).locator('.chat-msg.mine .chat-del').click();
  await expect(chatPane(p).locator('.chat-msg.mine')).toHaveCount(0);
  await expect(chatPane(page).locator('.chat-msg', { hasText: 'Hallo!' })).toHaveCount(0);
  // Nothing of the chat lies in the browser.
  for (const pg of [page, p]) {
    const stored = await pg.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage } }));
    expect(stored).not.toContain('Gern, ich schaue');
  }
  expect(paula!.errors).toEqual([]);
  expect(errors).toEqual([]);
});

test('keyboard: the chat tab is reached with the arrow keys and the field takes Shift+Enter as a new line', async () => {
  await page.locator('aside.side.right [role="tab"][data-tab="links"]').click();
  await page.locator('aside.side.right [role="tab"][data-tab="links"]').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(chatTab(page)).toBeFocused();
  await expect(chatPane(page)).toBeVisible();
  const input = chatPane(page).getByRole('textbox', { name: 'Nachricht' });
  await input.focus();
  await page.keyboard.type('eins');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('zwei');
  await expect(input).toHaveValue('eins\nzwei');
  await input.fill('');
});

test('narrow screen and dark theme: the chat opens as a drawer, fits the width, text stays readable', async () => {
  const p = paula!.page;
  await p.setViewportSize({ width: 390, height: 800 });
  await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await openChat(p);
  const pane = chatPane(p);
  await expect(pane.getByRole('textbox', { name: 'Nachricht' })).toBeVisible();
  const box = await pane.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390 + 1).toBe(true);
  const msg = pane.locator('.chat-msg').first();
  const [fg, bg] = await msg.evaluate((el) => [getComputedStyle(el.querySelector('.chat-text') ?? el).color, getComputedStyle(el).backgroundColor]);
  expect(fg).not.toBe(bg);
  await p.screenshot({ path: test.info().outputPath('chat-narrow-dark.png') });
  await page.screenshot({ path: test.info().outputPath('chat-wide-light.png') });
  await p.evaluate(() => { delete document.documentElement.dataset.theme; });
  await p.setViewportSize({ width: 1280, height: 900 });
});
