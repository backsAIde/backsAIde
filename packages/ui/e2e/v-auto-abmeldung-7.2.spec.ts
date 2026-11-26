import { expect, test, type Page } from '@playwright/test';
import { totp } from './harness.js';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.2: the person switches the idle sign-out of the browser off in Einstellungen, Sitzung. A dialog of the app warns
 * ("auf eigene Gefahr") and asks for the access key and a code of the authenticator app; the server checks both. A wrong
 * code is refused, the right one switches it off; then the page does not sign out when idle (times shortened through
 * the page's test hook `window.__bsaIdle`). On again (no confirmation): the page signs out after the idle time.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();
const nextStep = (): Promise<void> => new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
const setIdle = (t: { idle?: number; warn?: number }): Promise<void> => page.evaluate((x) => void ((window as unknown as { __bsaIdle: unknown }).__bsaIdle = x), t);
/** The wrong code below is refused on purpose (403); every other failed request still counts. */
const realErrors = (): string[] => errors.filter((e) => e !== '403 PUT /v3/me/auto-abmeldung');

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  test.setTimeout(120_000);
  // The spec before may have used this TOTP step (the server takes each code once).
  await nextStep();
  await login(page, s().ownerToken, await freshOwnerCode());
  // The test server has several people: then switching it off is forbidden until the admin allows it (7.2b).
  expect((await page.request.fetch(`${s().base}/v3/admin/auto-abmeldung`, { method: 'PUT', headers: { origin: s().base, 'content-type': 'application/json' }, data: JSON.stringify({ allowed: true }) })).status()).toBe(200);
});

test.afterAll(async () => {
  // Whatever happened: the owner's idle sign-out is on again for the specs after this one.
  await page.request.fetch(`${s().base}/v3/me/auto-abmeldung`, { method: 'PUT', headers: { origin: s().base, 'content-type': 'application/json' }, data: JSON.stringify({ on: true }) }).catch(() => undefined);
  await page.request.fetch(`${s().base}/v3/admin/auto-abmeldung`, { method: 'PUT', headers: { origin: s().base, 'content-type': 'application/json' }, data: JSON.stringify({ allowed: false }) }).catch(() => undefined);
  await page.close();
  await nextStep();
});

test('switching off: warning dialog, a wrong code is refused, key and right code switch it off; no idle sign-out then', async () => {
  test.setTimeout(150_000);
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await page.getByRole('tab', { name: 'Sitzung' }).click();
  await expect(page.getByRole('heading', { name: 'Automatische Abmeldung bei Untätigkeit' })).toBeVisible();
  await expect(page.locator('[data-auto-signout-state]')).toHaveAttribute('data-auto-signout-state', 'on');

  await page.getByRole('button', { name: 'Automatische Abmeldung ausschalten …' }).click();
  const dlg = page.getByRole('dialog', { name: 'Automatische Abmeldung ausschalten' });
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('[data-auto-signout-warning]')).toContainText('Auf eigene Gefahr.');
  await expect(dlg.locator('[data-auto-signout-warning]')).toContainText('Jeder, der an dieses Gerät kommt, kann deine Notizen lesen, ändern und löschen.');
  // Cancel keeps it on.
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dlg).toBeHidden();
  await page.getByRole('button', { name: 'Automatische Abmeldung ausschalten …' }).click();
  await dlg.getByLabel('Dein Zugangsschlüssel').fill(s().ownerToken);
  const valid = [-1, 0, 1, 2].map((d) => totp(s().ownerSecret, d));
  await dlg.getByLabel('Code aus der Authenticator-App').fill(['000000', '111111', '222222'].find((c) => !valid.includes(c)) ?? '333333');
  await dlg.getByRole('button', { name: 'Abmeldung ausschalten' }).click();
  await expect(dlg.getByRole('alert')).toContainText('Der Code aus der Authenticator-App stimmt nicht');
  await expect(dlg).toBeVisible();

  // A code of a step the sign-in did not use yet (it took the next step; one step later this is the one after).
  await nextStep();
  await dlg.getByLabel('Code aus der Authenticator-App').fill(totp(s().ownerSecret, 1));
  await dlg.getByRole('button', { name: 'Abmeldung ausschalten' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.locator('[data-auto-signout-state]')).toHaveAttribute('data-auto-signout-state', 'off');
  await expect(page.getByRole('button', { name: 'Automatische Abmeldung einschalten' })).toBeVisible();

  // Idle with short times: no warning, no sign-out.
  await setIdle({ idle: 4000, warn: 2000 });
  await page.waitForTimeout(9000);
  await expect(page.getByRole('dialog', { name: 'Abmeldung wegen Untätigkeit' })).toHaveCount(0);
  await expect(page.getByLabel('Zugangsschlüssel')).toHaveCount(0);
  await expect(page.locator('[data-auto-signout-state]')).toHaveAttribute('data-auto-signout-state', 'off');
  expect(realErrors()).toEqual([]);
});

test('on again without confirmation: the page signs out after the idle time', async () => {
  test.setTimeout(60_000);
  await page.getByRole('button', { name: 'Automatische Abmeldung einschalten' }).evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.locator('[data-auto-signout-state]')).toHaveAttribute('data-auto-signout-state', 'on');
  await expect(page.getByRole('dialog', { name: 'Abmeldung wegen Untätigkeit' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Zugangsschlüssel')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/ohne Eingabe abgemeldet/)).toBeVisible();
  await setIdle({});
  expect(realErrors()).toEqual([]);
});
