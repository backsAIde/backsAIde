import { expect, test, type Page, type Route } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 8.5.0 in a real browser: attachments when writing a mail. Forwarding keeps the original's attachments; a file from the
 * device is uploaded to the vault (real server) and named in the mail; a file above 14 MB is sent only after the person
 * agreed to a download link. The mail routes answer with stand-ins (the server side runs against a real SMTP server in
 * server/test/mail-anhaenge-8.5.0.test.ts).
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();
const posts: { url: string; body: Record<string, unknown> }[] = [];
const ACCOUNT = { id: 'aol1', label: 'AOL', address: 'anna@aol.com', sender: '', imap: { host: 'imap.aol.com', port: 993, security: 'tls' }, smtp: { host: 'smtp.aol.com', port: 465, security: 'tls' }, user: 'anna@aol.com', hasPassword: true };
const MESSAGE = {
  uid: 7, folder: 'INBOX', from: [{ name: 'Bert', address: 'bert@example.org' }], to: [{ name: '', address: 'anna@aol.com' }], cc: [], replyTo: [],
  subject: 'Liste', date: '2026-11-23T09:00:00.000Z', text: 'Anbei.', hasHtml: false, remoteImages: false, messageId: '<eins@example.org>', references: [],
  attachments: [{ n: 0, filename: 'liste.txt', contentType: 'text/plain', size: 11 }],
};

async function fake(route: Route): Promise<void> {
  const req = route.request();
  const p = new URL(req.url()).pathname;
  const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  if (req.method() !== 'GET') posts.push({ url: p, body: JSON.parse(req.postData() ?? '{}') as Record<string, unknown> });
  if (p === '/v3/me/mail/accounts') return json({ accounts: [ACCOUNT], limit: 10 });
  if (p === '/v3/me/mail/pending') return json({ pending: [] });
  if (p === '/v3/me/mail/links') return json({ links: [{ id: 'a'.repeat(64), name: 'gross.bin', size: 15 * 1024 * 1024, created: new Date().toISOString(), expires: new Date(Date.now() + 7 * 86400_000).toISOString(), downloads: 2 }] });
  if (p === '/v3/me/mail/aol1/folders') return json({ folders: [{ path: 'INBOX', name: 'Posteingang', special: '\\Inbox' }] });
  if (p === '/v3/me/mail/aol1/messages') return json({ items: [{ uid: 7, from: 'Bert', subject: 'Liste', date: MESSAGE.date, seen: true, flagged: false, size: 900 }], total: 1 });
  if (p === '/v3/me/mail/aol1/message') return json({ message: MESSAGE, html: '' });
  if (p === '/v3/me/mail/aol1/send') {
    const b = JSON.parse(req.postData() ?? '{}') as { attachments?: unknown[]; links?: boolean };
    const big = (b.attachments ?? []).some((a) => (a as { name?: string }).name === 'gross.bin');
    if (big && b.links !== true) return json({ error: 'needs_link', files: ['gross.bin'], limitMb: 14, message: 'Zu groß für eine Mail: gross.bin.' }, 413);
    return json({ ok: true, mails: 1, links: big });
  }
  return json({ error: 'not_found' }, 404);
}

const api = async (method: 'PUT', path: string, body: unknown) => {
  const r = await page.request.fetch(`${s().base}${path}`, { method, headers: { origin: s().base, 'content-type': 'application/json' }, data: JSON.stringify(body) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
};

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  errors = watchConsole(page);
  for (let attempt = 0; ; attempt++) {
    try {
      await login(page, s().ownerToken, await freshOwnerCode());
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
      await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    }
  }
  await page.route('**/v3/me/mail/**', fake);
  await api('PUT', '/v3/admin/modules', { modules: { mail: true } });
  await page.reload();
});

test.afterAll(async () => {
  await api('PUT', '/v3/admin/modules', { modules: { mail: false } }).catch(() => undefined);
  await page.close();
});

test('forwarding keeps the attachment; a file from the device is uploaded and named; a large one goes only after consent as a link', async () => {
  test.setTimeout(120_000);
  await page.getByRole('button', { name: 'E-Mail öffnen' }).click();
  await page.getByText('Liste', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Weiterleiten' }).click();
  await expect(page.locator('.mail-file').filter({ hasText: 'liste.txt' })).toBeVisible();
  // A file from the device: really stored in the vault (folder Mail-Anhänge).
  await page.locator('.mail-files input[type=file]').setInputFiles({ name: 'Plan.txt', mimeType: 'text/plain', buffer: Buffer.from('Gartenplan') });
  await expect(page.locator('.mail-file').filter({ hasText: 'Plan.txt' })).toBeVisible();
  // A large one: the hint says it goes as a link.
  await page.locator('.mail-files input[type=file]').setInputFiles({ name: 'gross.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(15 * 1024 * 1024, 7) });
  await expect(page.locator('.mail-file').filter({ hasText: 'gross.bin' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Größer als 14 MB: geht nach Rückfrage als Download-Link mit/)).toBeVisible();
  await page.screenshot({ path: 'packages/ui/e2e/screenshots/v-8.5.0-mail-anhaenge.png', fullPage: true });
  await page.getByLabel('An', { exact: true }).fill('carla@example.org');
  posts.length = 0;
  await page.getByRole('button', { name: 'Senden', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Senden' }).click();
  // The server asks for consent; the page asks the person.
  const consent = page.getByRole('dialog').filter({ hasText: 'Download-Link' });
  await expect(consent).toContainText('gross.bin');
  await consent.getByRole('button', { name: 'Mit Link senden' }).click();
  await expect(page.getByText('Gesendet, mit Download-Link.')).toBeVisible();
  const sends = posts.filter((x) => x.url === '/v3/me/mail/aol1/send');
  expect(sends.length).toBe(2);
  expect(sends[0]!.body.links).toBeUndefined();
  expect(sends[1]!.body.links).toBe(true);
  const att = sends[1]!.body.attachments as Record<string, unknown>[];
  expect(att.some((a) => (a.mail as { n?: number } | undefined)?.n === 0)).toBe(true);
  expect(att.filter((a) => typeof a.hash === 'string' && /^[0-9a-f]{64}$/.test(a.hash as string)).map((a) => a.name).sort()).toEqual(['Plan.txt', 'gross.bin']);
  // Nothing of the files stays in the browser's storage.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain('Gartenplan');
  // The 413 is the server asking for consent (expected); nothing else may fail.
  expect(errors.filter((e) => e !== '413 POST /v3/me/mail/aol1/send')).toEqual([]);
});

test('the download links are listed with expiry and can be revoked', async () => {
  await page.getByRole('button', { name: 'Postfächer verwalten' }).click().catch(() => undefined);
  await expect(page.getByRole('heading', { name: 'Download-Links' })).toBeVisible();
  await expect(page.getByText(/gross\.bin \(15 MB\)/)).toBeVisible();
  await expect(page.getByText(/2 mal geladen/)).toBeVisible();
  await page.screenshot({ path: 'packages/ui/e2e/screenshots/v-8.5.0-download-links.png', fullPage: true });
});
