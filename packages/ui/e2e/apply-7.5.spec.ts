import { expect, test } from '@playwright/test';
import { totp } from './harness.js';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.5 "Bewerbung mit Freigabe" in the browser: the admin switches applications on in the Verwaltung; a person finds
 * the link on the welcome page, applies (the consent box is not ticked, the button waits for it), saves the status link
 * shown once; the admin sees the application with its consent and accepts it; the person picks up the pairing code
 * exactly once through the link, pairs in the browser and must set up the second factor first. Test data only.
 */

test('apply → admin accepts → pick up the code once → pairing with mandatory 2FA', async ({ page, browser }) => {
  const s = state();
  const errors = watchConsole(page);
  await login(page, s.ownerToken, await freshOwnerCode());
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Verwaltung' }).click();
  await page.getByRole('tab', { name: /^Bewerbungen/ }).click();
  const on = page.getByLabel('Bewerbungen annehmen');
  await expect(on).not.toBeChecked();
  // 9.0.0: the reload after the switch comes back late (slow line); the text typed in the meantime stays.
  let slow = true;
  await page.route('**/v3/admin/applications', async (route) => {
    if (slow && route.request().method() === 'GET') await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await on.check();
  await expect(page.getByText(`${s.base}/bewerben`)).toBeVisible();
  const intro = page.getByLabel(/Kurzer Begrüßungstext/);
  await intro.fill('Willkommen in der Test-Runde.');
  await page.waitForTimeout(2000);
  slow = false;
  await expect(intro).toHaveValue('Willkommen in der Test-Runde.');
  await page.getByRole('button', { name: 'Text speichern' }).click();
  await expect(page.getByText('Gespeichert.')).toBeVisible();

  // The applicant, in a browser of their own.
  const ctx = await browser.newContext({ locale: 'de-DE' });
  const anna = await ctx.newPage();
  const annaErrors = watchConsole(anna);
  await anna.goto(s.base);
  await anna.getByRole('link', { name: 'Noch kein Konto? Hier bewerben' }).click();
  await expect(anna).toHaveURL(`${s.base}/bewerben`);
  await expect(anna.getByText('Willkommen in der Test-Runde.')).toBeVisible();
  await anna.getByLabel('Name *').fill('Anna Anwärterin');
  await anna.getByLabel('Nachricht (freiwillig)').fill('Ich lese gern mit.');
  await anna.getByLabel('Kontakt (freiwillig)').fill('anna@example.org');
  const consent = anna.getByRole('checkbox', { name: /freiwillig/ });
  const age = anna.getByRole('checkbox', { name: /mindestens 16 Jahre/ });
  await expect(consent).not.toBeChecked();
  await expect(age).not.toBeChecked();
  await expect(anna.getByRole('button', { name: 'Bewerbung senden' })).toBeDisabled();
  await expect(anna.getByText(/Ich mache diese Angaben freiwillig und willige ein/)).toBeVisible();
  await expect(anna.locator('a[href="/legal/datenschutz"]').first()).toBeVisible();
  await consent.check();
  // 7.5.0: without the second box (at least 16 years old) the button still waits.
  await expect(anna.getByRole('button', { name: 'Bewerbung senden' })).toBeDisabled();
  await age.check();
  await anna.getByRole('button', { name: 'Bewerbung senden' }).click();
  await expect(anna.getByRole('heading', { name: 'Bewerbung gesendet' })).toBeVisible();
  const link = ((await anna.locator('[data-status-link]').textContent()) ?? '').trim();
  expect(link).toMatch(/\/bewerben-status#[A-Za-z0-9_-]{43}$/);
  // Nothing of it in the browser's storage.
  expect(await anna.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  await anna.goto(link);
  await expect(anna.getByText('Eingegangen, noch nicht entschieden')).toBeVisible();

  // The admin sees it (count on the tab, consent) and accepts.
  await page.getByRole('tab', { name: 'Übersicht' }).click();
  await page.getByRole('tab', { name: /^Bewerbungen/ }).click();
  await expect(page.getByRole('tab', { name: 'Bewerbungen (1)' })).toBeVisible();
  const item = page.locator('li.application', { hasText: 'Anna Anwärterin' });
  await expect(item).toContainText('Ich lese gern mit.');
  await expect(item).toContainText('anna@example.org');
  await expect(item).toContainText(/Einwilligung erteilt am .*, Textversion /);
  await item.getByRole('button', { name: 'Annehmen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Annehmen' }).click();
  await expect(page.getByText('Keine offenen Bewerbungen.')).toBeVisible();
  await page.getByRole('tab', { name: 'Benutzer' }).click();
  await expect(page.getByRole('list').getByText('Anna Anwärterin')).toBeVisible();
  await expect(page.getByText(/Einwilligung erteilt am/).first()).toBeVisible();

  // The applicant picks up the code exactly once and pairs.
  await anna.reload();
  await expect(anna.getByText('Angenommen', { exact: true })).toBeVisible();
  await anna.getByRole('button', { name: 'Koppelcode abholen' }).click();
  const code = ((await anna.locator('[data-pairing-code]').textContent()) ?? '').trim();
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const again = await anna.request.post(`${s.base}/v3/apply/pickup`, { headers: { origin: s.base, 'content-type': 'application/json' }, data: { token: link.split('#')[1] } });
  expect(again.status()).toBe(409);
  await anna.getByRole('link', { name: 'Jetzt anmelden' }).click();
  await anna.getByRole('button', { name: 'Jetzt verbinden' }).click();
  await expect(anna.getByRole('heading', { name: 'Zwei-Faktor einrichten' })).toBeVisible();
  expect((await anna.request.get(`${s.base}/v3/vaults`)).status()).toBe(403);
  await anna.getByRole('button', { name: 'Zwei-Faktor einrichten' }).click();
  const secret = ((await anna.locator('code.secret').first().textContent()) ?? '').trim();
  await anna.getByLabel('2. Den 6-stelligen Code aus der App eingeben').fill(totp(secret));
  await anna.getByRole('button', { name: 'Bestätigen und einschalten' }).click();
  await expect(anna.getByText('Deine Notfall-Codes')).toBeVisible();
  await anna.getByRole('button', { name: 'Aufgeschrieben' }).click();
  await expect(anna.locator('.ws')).toBeVisible();
  // Her own data names the consent.
  const mine = (await (await anna.request.get(`${s.base}/v3/me/export`)).json()) as { einwilligungBewerbung: { text: string } | null };
  expect(mine.einwilligungBewerbung?.text).toMatch(/^Ich mache diese Angaben freiwillig/);

  // Switched off again for the specs after this one.
  await page.getByRole('tab', { name: /^Bewerbungen/ }).click();
  await page.getByLabel('Bewerbungen annehmen').uncheck();
  await expect(page.getByLabel('Bewerbungen annehmen')).not.toBeChecked();
  expect(errors).toEqual([]);
  expect(annaErrors).toEqual([]);
  await ctx.close();
});
