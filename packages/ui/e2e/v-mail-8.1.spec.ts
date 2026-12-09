import { expect, test, type Page, type Route } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 8.1.0: the module E-Mail in a real browser. The server's mail part is tested against a local IMAP and SMTP server
 * (server/test/mail-8.1.test.ts); here the page talks to stand-in answers for /v3/me/mail, so the shipped server never
 * reaches a mail server: release, setup with the provider filled in from the address, the list, reading a mail with HTML
 * in a sandboxed frame without its script, replying and sending only after the confirmation.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();
const posts: { url: string; body: Record<string, unknown> }[] = [];
let accounts: Record<string, unknown>[] = [];

const ACCOUNT = { id: 'aol1', label: 'AOL', address: 'anna@aol.com', sender: '', imap: { host: 'imap.aol.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.aol.com', port: 465, security: 'tls' }, user: 'anna@aol.com', hasPassword: true };
const MESSAGE = {
  uid: 7, folder: 'INBOX', from: [{ name: 'Bert', address: 'bert@example.org' }], to: [{ name: '', address: 'anna@aol.com' }], cc: [], replyTo: [],
  subject: 'Hallo Anna', date: '2026-11-23T09:00:00.000Z', text: 'Grüße aus dem Test.', hasHtml: true, remoteImages: true, messageId: '<eins@example.org>', references: [],
  attachments: [{ n: 0, filename: 'liste.txt', contentType: 'text/plain', size: 11 }],
};
// What the server would send for the frame (cleaned; the script is there to prove the sandbox blocks it anyway).
const HTML = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"></head><body><p id="t">Grüße <b>aus</b> dem Test.</p><script>parent.document.title='GEHACKT'</script></body></html>`;

async function fake(route: Route): Promise<void> {
  const req = route.request();
  const url = new URL(req.url());
  const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const p = url.pathname;
  if (req.method() !== 'GET') posts.push({ url: p, body: JSON.parse(req.postData() ?? '{}') as Record<string, unknown> });
  if (p === '/v3/me/mail/accounts') return json({ accounts, limit: 10 });
  // 8.2.0 / 8.5.0: prepared mails and download links, empty here.
  if (p === '/v3/me/mail/pending') return json({ pending: [] });
  if (p === '/v3/me/mail/links') return json({ links: [] });
  if (p === '/v3/me/mail/providers') return json({ providers: [{ id: 'aol', name: 'AOL', domains: ['aol.com'], imap: ACCOUNT.imap, smtp: ACCOUNT.smtp, hint: 'AOL verlangt ein App-Passwort.' }], limit: 10 });
  if (p.startsWith('/v3/me/mail/accounts/') && req.method() === 'PUT') {
    accounts = [ACCOUNT];
    return json({ account: ACCOUNT });
  }
  if (p === '/v3/me/mail/aol1/folders') return json({ folders: [{ path: 'INBOX', name: 'Posteingang', special: '\\Inbox' }, { path: 'Sent', name: 'Gesendet', special: '\\Sent' }] });
  if (p === '/v3/me/mail/aol1/messages') return json({ items: [{ uid: 7, from: 'Bert', subject: 'Hallo Anna', date: MESSAGE.date, seen: false, flagged: false, size: 900 }], total: 1 });
  if (p === '/v3/me/mail/aol1/message') return json({ message: MESSAGE, html: HTML });
  if (p === '/v3/me/mail/aol1/send' || p === '/v3/me/mail/aol1/draft') return json({ ok: true });
  return json({ error: 'not_found' }, 404);
}

const api = async (method: 'PUT', path: string, body: unknown) => {
  const r = await page.request.fetch(`${s().base}${path}`, { method, headers: { origin: s().base, 'content-type': 'application/json' }, data: JSON.stringify(body) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
};

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  errors = watchConsole(page);
  await login(page, s().ownerToken, await freshOwnerCode());
  await page.route('**/v3/me/mail/**', fake);
});

test.afterAll(async () => {
  await api('PUT', '/v3/admin/modules', { modules: { mail: false } }).catch(() => undefined);
  await page.close();
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
});

test('not released after the update; released by the admin it appears in the left bar', async () => {
  await page.goto(s().base);
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'E-Mail öffnen' })).toHaveCount(0);
  await api('PUT', '/v3/admin/modules', { modules: { mail: true } });
  await page.reload();
  await expect(page.getByRole('button', { name: 'E-Mail öffnen' })).toBeVisible();
});

test('the first mailbox: the address fills in AOL and its hint; the password goes only to the server', async () => {
  await page.getByRole('button', { name: 'E-Mail öffnen' }).click();
  await expect(page.getByRole('heading', { name: 'Postfächer' })).toBeVisible();
  await page.getByLabel('E-Mail-Adresse').fill('anna@aol.com');
  await expect(page.getByText('AOL verlangt ein App-Passwort.')).toBeVisible();
  await expect(page.getByLabel('Name des Postfachs')).toHaveValue('AOL');
  await expect(page.getByLabel('Benutzername')).toHaveValue('anna@aol.com');
  await page.getByLabel('Passwort oder App-Passwort').fill('app-pass-123');
  await page.getByRole('button', { name: 'Prüfen und speichern' }).click();
  await expect.poll(() => posts.some((x) => x.url.startsWith('/v3/me/mail/accounts/'))).toBe(true);
  const put = posts.find((x) => x.url.startsWith('/v3/me/mail/accounts/'));
  expect(put?.body.password).toBe('app-pass-123');
  expect((put?.body.imap as { host: string }).host).toBe('imap.aol.com');
  // Nothing of it in the browser's storage.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain('app-pass-123');
  await expect(page.locator('.mail-acc-row')).toHaveCount(1);
  await page.getByRole('button', { name: 'Zurück zur Post' }).click();
});

test('the list and a mail: HTML in a sandboxed frame whose script does not run; remote pictures only by click', async () => {
  await expect(page.getByRole('button', { name: 'Posteingang' })).toBeVisible();
  await page.locator('.mail-item').filter({ hasText: 'Hallo Anna' }).click();
  await expect(page.getByRole('heading', { name: 'Hallo Anna' })).toBeVisible();
  const frame = page.locator('iframe.mail-frame');
  await expect(frame).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  await expect(page.frameLocator('iframe.mail-frame').locator('#t')).toHaveText('Grüße aus dem Test.');
  await page.waitForTimeout(300);
  expect(await page.title()).not.toBe('GEHACKT');
  await expect(page.getByRole('link', { name: 'Mit Bildern in neuem Fenster öffnen' })).toHaveAttribute('target', '_blank');
  await expect(page.getByRole('link', { name: /liste\.txt/ })).toHaveAttribute('download', 'liste.txt');
});

test('replying: addressed and quoted; sending only after the confirmation, cancelling sends nothing', async () => {
  await page.getByRole('button', { name: 'Antworten', exact: true }).click();
  await expect(page.getByLabel('An', { exact: true })).toHaveValue('bert@example.org');
  await expect(page.getByLabel('Betreff')).toHaveValue('AW: Hallo Anna');
  await expect(page.getByLabel('Text', { exact: true })).toHaveValue(/> Grüße aus dem Test\./);
  posts.length = 0;
  await page.getByRole('button', { name: 'Senden', exact: true }).click();
  await expect(page.getByText(/Diese Mail jetzt senden\?/)).toBeVisible();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  expect(posts.filter((x) => x.url.endsWith('/send'))).toHaveLength(0);
  await page.getByRole('button', { name: 'Senden', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Senden' }).click();
  await expect(page.getByText('Gesendet.')).toBeVisible();
  const sent = posts.find((x) => x.url.endsWith('/send'));
  expect(sent?.body.confirm).toBe(true);
  expect(sent?.body.to).toEqual(['bert@example.org']);
  expect(sent?.body.inReplyTo).toBe('<eins@example.org>');
  // The planted script in the mail is blocked by the sandbox: that message is expected, nothing else.
  expect(errors.filter((e) => !/Blocked script execution in .about:srcdoc/.test(e))).toEqual([]);
});
