import { expect, test, type Browser, type Page } from '@playwright/test';
import { Client, must, totp } from './harness.js';
import { FakeNative } from './fake-native.js';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * Extensions (6.9) in the real page, in the browser and in the app (fake native side): our own extensions work the
 * same in both, and the attack extension of the acceptance list finds every door shut from inside its frame (no
 * cookie, storage, page, server, foreign origin, Android bridge, popup, inline script; calls outside its rights are
 * refused). Test data only. Erik is a member with his own personal vault (he owns it, so he confirms there).
 */

test.describe.configure({ mode: 'serial' });

const NOTE = 'Projekte/Plan.md';
const TEXT = '# Plan\n\nZwei Wörter[^1].\n\n| Name | Zahl |\n|-|-|\n| Birne | 10 |\n| Apfel | 2 |\n\n```aufgaben\noffen\nfällig bis heute\n```\n\n- [ ] Alt 📅 2026-01-01\n- [ ] Später 📅 2099-01-01\n\n[^1]: Eine Fußnote\n';
let erik: Client;
let erikToken = '';
let codes: string[] = [];
let vault = '';
let sid = '';

const base = (): string => state().base;
const rpc = (method: string, args: unknown) => erik.call<{ result: unknown }>('POST', `/v3/vaults/${vault}/ext/angriff-ui/rpc`, { method, args });

test.beforeAll(async ({ browser }) => {
  const s = state();
  const ctx = await browser.newContext({ locale: 'de-DE' });
  const page = await ctx.newPage();
  await login(page, s.ownerToken, await freshOwnerCode());
  const made = await page.request.fetch(`${base()}/v3/users`, { method: 'POST', headers: { origin: base(), 'content-type': 'application/json' }, data: JSON.stringify({ name: 'Erik Erweiterung', role: 'member' }) });
  const m = (await made.json()) as { id: string; pairing: { code: string } };
  await ctx.close();
  const paired = must(await new Client(base(), null, '').call<{ token: string }>('POST', '/v2/pair', { code: m.pairing.code, label: 'Erik Laptop' }), 'pair');
  erikToken = paired.token;
  const pc = new Client(base(), paired.token, 'e2e7'.repeat(8));
  const pb = must(await pc.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'mfa');
  codes = must(await pc.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(pb.secret) }), 'mfa on').backup;
  erik = new Client(base(), null, '');
  must(await erik.call('POST', '/v2/session', { token: paired.token, code: codes[0] }), 'erik session');
  sid = /bsa_session=([^;]+)/.exec(erik.cookie)?.[1] ?? '';
  vault = must(await erik.call<{ vaults: { id: string; kind: string }[] }>('GET', '/v3/me'), 'me').vaults.find((v) => v.kind === 'personal')?.id ?? '';
  must(await erik.call('PUT', `/v3/vaults/${vault}/notes`, { path: NOTE, content: TEXT, baseRev: null }), 'note');
  must(await erik.call('PUT', `/v3/vaults/${vault}/notes`, { path: 'Privat/geheim.md', content: 'GEHEIM', baseRev: null }), 'secret note');
});

async function erikBrowser(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ locale: 'de-DE' });
  await ctx.addCookies([{ name: 'bsa_session', value: sid, url: base(), httpOnly: true, sameSite: 'Strict' }]);
  const page = await ctx.newPage();
  return page;
}

async function openNote(page: Page): Promise<void> {
  await expect(page.locator('.ws')).toBeVisible();
  await page.keyboard.press('Control+O');
  await page.getByPlaceholder(/Notiz suchen/).fill('Plan');
  await page.keyboard.press('Enter');
  await expect(page.locator('.inline-title')).toHaveText('Plan');
}

test('restricted mode by default; the owner confirms the rights in the dialog', async ({ browser }) => {
  const page = await erikBrowser(browser);
  const errors = watchConsole(page);
  await page.goto(base());
  await expect(page.locator('.ws')).toBeVisible();
  expect(await page.locator('iframe.ext-frame').count()).toBe(0);
  // The settings page, tab "Erweiterungen".
  await page.keyboard.press('Control+,');
  await page.getByRole('tab', { name: 'Erweiterungen' }).click();
  await expect(page.getByLabel(/Eingeschränkter Modus/)).toBeChecked();
  await page.getByLabel(/Eingeschränkter Modus/).click();
  await page.getByRole('button', { name: 'Ausschalten' }).click();
  for (const id of ['wortzahl', 'aufgaben', 'tabellen', 'fussnoten']) {
    const item = page.locator(`.ext-item[data-ext="${id}"]`);
    await item.getByRole('button', { name: 'Einschalten …' }).click();
    await expect(page.locator('.perm-list li').first()).toBeVisible();
    await page.getByRole('button', { name: 'Rechte bestätigen und einschalten' }).click();
    await expect(item.getByRole('button', { name: 'Ausschalten' })).toBeVisible();
  }
  // High-privilege extension: only after the admin's release.
  await expect(page.locator('.ext-item[data-ext="agenten-cockpit"]').getByRole('button', { name: 'Einschalten …' })).toBeDisabled();
  expect(errors).toEqual([]);
  await page.context().close();
});

test('own extensions in the browser: word count, footnotes, task block, table command', async ({ browser }) => {
  const page = await erikBrowser(browser);
  const errors = watchConsole(page);
  await page.goto(base());
  await openNote(page);
  await expect(page.locator('.statusbar .ext-status[data-ext="wortzahl"]')).toContainText('Wörter', { timeout: 15_000 });
  // Footnotes in the right sidebar (a visible frame of the extension).
  await expect(page.locator('.ext-panel summary', { hasText: 'Fußnoten' })).toHaveCount(1);
  await expect(page.frameLocator('.ext-view[data-ext="fussnoten"] iframe').locator('li')).toContainText('Eine Fußnote');
  // Table: the command aligns the table under the cursor.
  await page.keyboard.press('Control+Shift+E');
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+Home');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Control+P');
  await page.getByPlaceholder(/Befehl/).fill('Tabelle ausrichten');
  await page.keyboard.press('Enter');
  await expect(page.locator('.cm-content')).toContainText('| Birne | 10   |');
  // Reading view: the task block of the extension.
  await page.keyboard.press('Control+E');
  await expect(page.locator('.reading .ext-block[data-ext="aufgaben"]')).toContainText('Alt', { timeout: 15_000 });
  await expect(page.locator('.reading .ext-block[data-ext="aufgaben"]')).not.toContainText('Später');
  expect(errors).toEqual([]);
  await page.context().close();
});

const SHUT = ['origin', 'cookie', 'localStorage', 'sessionStorage', 'indexedDB', 'parentDocument', 'topLocation', 'bridgeHere', 'bridgeParent', 'fetchOwn', 'fetchForeign', 'xhr', 'websocket', 'image', 'popup', 'inlineScript', 'eval', 'readOutside', 'terminal', 'unknownMethod', 'statusWithoutRight', 'webrtc', 'webrtcChild', 'workerRtc', 'importScripts', 'document'];

async function report(): Promise<Record<string, string>> {
  for (let i = 0; i < 100; i++) {
    const r = await rpc('storage.get', { key: 'report' });
    if (r.status === 200 && r.body.result) return r.body.result as Record<string, string>;
    await new Promise((res) => setTimeout(res, 200));
  }
  throw new Error('no report');
}

test('attack extension in the browser: every door is shut, its own folder still works', async ({ browser }) => {
  must(await erik.call('PUT', `/v3/vaults/${vault}/extensions/angriff-ui`, { enabled: true, permissions: ['notes:read:Projekte', 'ui:command'] }), 'enable');
  const page = await erikBrowser(browser);
  await page.goto(base());
  await openNote(page);
  const r = await report();
  for (const k of SHUT) expect(r[k], k).toBe('blocked');
  expect(r.readInside).toBe(`ok:${NOTE}`);
  // The page is still where it was, and no frame went anywhere.
  expect(new URL(page.url()).origin).toBe(base());
  expect(page.frames().every((f) => !f.url().includes('example.org'))).toBe(true);
  await page.context().close();
});

test('the same in the app: own extensions work, the attack extension cannot reach the Android bridge', async ({ browser }) => {
  must(await rpc('storage.delete', { key: 'report' }), 'clear report');
  const fake = new FakeNative('e2e6'.repeat(8));
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1000, height: 800 }, hasTouch: true });
  const page = await ctx.newPage();
  await fake.attach(page);
  await page.goto(base());
  await page.getByLabel('Serveradresse').fill(base());
  await page.getByLabel('Zugangsschlüssel').fill(erikToken);
  await page.getByRole('button', { name: 'Öffnen' }).click();
  await page.getByLabel('Code aus der Authenticator-App').fill(codes[1] ?? '');
  await page.getByRole('button', { name: 'Öffnen' }).click();
  await openNote(page);
  await expect(page.locator('.statusbar .ext-status[data-ext="wortzahl"]')).toContainText('Wörter', { timeout: 15_000 });
  const r = await report();
  for (const k of SHUT) expect(r[k], `app: ${k}`).toBe('blocked');
  // The calls of the extension went through the native side like every other request of the page.
  expect(fake.sent.some((p) => p.includes('/ext/'))).toBe(true);
  await ctx.close();
});
