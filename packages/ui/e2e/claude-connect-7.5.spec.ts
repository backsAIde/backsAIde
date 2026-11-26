import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { Client, must, totp } from './harness.js';
import { pathAllowed } from './fake-native.js';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.5: connecting Claude without the long access key. A member who joined by pairing code (never saw a key) opens the
 * sign-in page Claude sends them to, taps "Code anzeigen", types that code in backsAIde under Schlüssel > Claude >
 * "Anmeldung bestätigen", sees where the page was opened, confirms, and the sign-in page goes on by itself to the
 * consent. The redirect to claude.ai is caught here; the code is then exchanged with the PKCE verifier. Test data only.
 */

test.describe.configure({ mode: 'serial' });

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
let clientId = '';
let owner: Page;
let memberSid = '';
/** The member's authenticator secret: allowing needs a fresh code of the app (7.5.1). */
let memberSecret = '';
let member: { ctx: BrowserContext; page: Page; errors: string[] } | null = null;

const base = (): string => state().base;

async function openAs(browser: Browser, sid: string): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([{ name: 'bsa_session', value: sid, url: base(), httpOnly: true, sameSite: 'Strict' }]);
  const p = await ctx.newPage();
  const errs = watchConsole(p);
  await p.goto(base());
  await expect(p.locator('.ws')).toBeVisible();
  return { ctx, page: p, errors: errs };
}

/** The member's keys page, tab "Claude". */
async function openClaudeTab(p: Page): Promise<void> {
  await p.getByRole('button', { name: /Menü/ }).click();
  await p.getByRole('menuitem', { name: 'Schlüssel' }).click();
  await p.getByRole('tab', { name: 'Claude' }).click();
  await expect(p.getByRole('heading', { name: 'Anmeldung bestätigen' })).toBeVisible();
}

/** Claude's side: a fresh browser (no session) on the sign-in page, redirect to claude.ai caught. */
async function claudeSide(browser: Browser): Promise<{ ctx: BrowserContext; page: Page; verifier: string; callback: Promise<URL> }> {
  const ctx = await browser.newContext({ locale: 'de-DE' });
  const page = await ctx.newPage();
  let done: (u: URL) => void = () => undefined;
  const callback = new Promise<URL>((r) => (done = r));
  // The redirect to Claude's callback is seen as a request (Playwright does not route the target of a redirect, so the
  // request event is used); everything else of claude.ai is answered locally.
  page.on('request', (r) => {
    if (r.url().startsWith(REDIRECT)) done(new URL(r.url()));
  });
  await ctx.route('https://claude.ai/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Claude</p>' }));
  // Like the real Claude: register first (dynamic client registration); only registered redirect origins may receive
  // the browser after the consent form (form-action of the page policy).
  const reg = await page.request.post(`${base()}/oauth/register`, { data: { client_name: 'Claude e2e', redirect_uris: [REDIRECT] } });
  expect(reg.status()).toBe(201);
  clientId = String(((await reg.json()) as { client_id: string }).client_id);
  const verifier = randomBytes(32).toString('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'e2e' });
  await page.goto(`${base()}/oauth/authorize?${q}`);
  await expect(page.getByRole('heading', { name: 'Mit Claude verbinden' })).toBeVisible();
  // The old way stays available.
  await expect(page.getByRole('heading', { name: 'Mit Schlüssel anmelden' })).toBeVisible();
  await expect(page.locator('input[name="key"]')).toBeVisible();
  await page.getByRole('button', { name: 'Code anzeigen' }).click();
  await expect(page.locator('.code')).toHaveText(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  return { ctx, page, verifier, callback };
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  owner = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const s = state();
  for (let attempt = 0; ; attempt++) {
    try {
      await login(owner, s.ownerToken, await freshOwnerCode());
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
      await owner.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    }
  }
  // A member who joins by pairing code, sets up the second factor and has a browser session; nobody types a key.
  const r = await owner.request.fetch(`${base()}/v3/users`, { method: 'POST', headers: { origin: base(), 'content-type': 'application/json' }, data: JSON.stringify({ name: 'Clara Konnektor', role: 'member' }) });
  const made = (await r.json()) as { id: string; pairing: { code: string } };
  const paired = must(await new Client(s.base, null, '').call<{ token: string }>('POST', '/v2/pair', { code: made.pairing.code, label: 'Clara Handy' }), 'pair');
  const pc = new Client(s.base, paired.token, 'cc75'.repeat(8));
  const pb = must(await pc.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'mfa');
  const pa = must(await pc.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(pb.secret) }), 'mfa on');
  memberSecret = pb.secret;
  const web = new Client(s.base, null, '');
  must(await web.call('POST', '/v2/session', { token: paired.token, code: pa.backup[0] }), 'member session');
  memberSid = /bsa_session=([^;]+)/.exec(web.cookie)?.[1] ?? '';
  expect(memberSid).not.toBe('');
});

test.afterAll(async () => {
  await member?.ctx.close();
  await owner.close();
});

test('the app may call the confirm routes (same path rule as the Android side)', () => {
  expect(pathAllowed('POST', '/v3/claude-connect/check')).toBe(true);
  expect(pathAllowed('POST', '/v3/claude-connect/confirm')).toBe(true);
});

test('a member confirms the Claude sign-in on their signed-in device; the page goes on by itself and Claude gets a key', async ({ browser }) => {
  member = await openAs(browser, memberSid);
  await openClaudeTab(member.page);
  const claude = await claudeSide(browser);
  const code = (await claude.page.locator('.code').innerText()).trim();

  const input = member.page.getByLabel('Code von der Anmeldeseite');
  await input.fill(code.toLowerCase());
  await member.page.getByRole('button', { name: 'Prüfen' }).click();
  const dialog = member.page.getByRole('alertdialog', { name: 'Claude verbinden?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`Code: ${code.replace('-', '')}`);
  await expect(dialog).toContainText('Chrome');
  await expect(dialog).toContainText('Bestätige nur, wenn du selbst gerade an deinem eigenen Computer oder Handy Claude verbindest');
  await expect(dialog).toContainText('Niemand, auch kein Admin, fragt dich jemals nach diesem Code.');
  await expect(dialog).toContainText('Anfrage von: Claude e2e');
  // Allowing needs a fresh code of the authenticator app (the next time step: the activation used the current one).
  await expect(dialog.getByRole('button', { name: 'Claude verbinden' })).toBeDisabled();
  await dialog.getByLabel('Code aus der Authenticator-App').fill(totp(memberSecret, 1));
  await dialog.getByRole('button', { name: 'Claude verbinden' }).click();
  await expect(member.page.getByText('Bestätigt. Die Anmeldeseite geht gleich von selbst weiter.')).toBeVisible();

  // The waiting page refreshes itself (no script) and shows the consent.
  await expect(claude.page.getByRole('heading', { name: 'Claude erlauben?' })).toBeVisible({ timeout: 15_000 });
  await claude.page.getByRole('button', { name: 'Erlauben' }).click();
  const cb = await claude.callback;
  expect(cb.searchParams.get('state')).toBe('e2e');
  const t = await fetch(`${base()}/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, redirect_uri: REDIRECT, code: cb.searchParams.get('code') ?? '', code_verifier: claude.verifier }).toString(),
  });
  expect(t.status).toBe(200);
  expect(((await t.json()) as { token_type: string }).token_type).toBe('Bearer');
  await claude.ctx.close();

  // The new Claude connection shows up under "Was Claude darf" after a reload of the tab.
  await member.page.reload();
  await openClaudeTab(member.page);
  await expect(member.page.getByRole('heading', { name: 'Was Claude darf' })).toBeVisible();
  expect(member.errors).toEqual([]);
});

test('a wrong code is refused; "Ablehnen" sends Claude back with access_denied', async ({ browser }) => {
  if (!member) member = await openAs(browser, memberSid);
  await openClaudeTab(member.page);
  const claude = await claudeSide(browser);
  const code = (await claude.page.locator('.code').innerText()).trim().replace('-', '');
  const input = member.page.getByLabel('Code von der Anmeldeseite');
  await input.fill(code.startsWith('A') ? `B${code.slice(1)}` : `A${code.slice(1)}`);
  await member.page.getByRole('button', { name: 'Prüfen' }).click();
  await expect(member.page.getByText('Der Code stimmt nicht oder ist abgelaufen.')).toBeVisible();
  await input.fill(code);
  await member.page.getByRole('button', { name: 'Prüfen' }).click();
  await member.page.getByRole('alertdialog', { name: 'Claude verbinden?' }).getByRole('button', { name: 'Ablehnen' }).click();
  await expect(member.page.getByText('Abgelehnt. Claude wurde nicht verbunden.')).toBeVisible();
  const cb = await claude.callback;
  expect(cb.searchParams.get('error')).toBe('access_denied');
  await claude.ctx.close();
});
