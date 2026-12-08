import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { totp } from './harness.js';
import { login, state, watchConsole } from './util.js';

/** Two people with different rights, and an admin who brings a new person in with a pairing code and 2FA. */

test('a reader sees the shared note without edit controls, and the server refuses a write anyway', async ({ page }) => {
  const s = state();
  const errors = watchConsole(page);
  await login(page, s.readerToken, s.readerCodes[0] ?? '');
  await page.getByLabel('Tresor wählen').selectOption({ label: 'Team (geteilt) · nur lesen' });
  await page.getByRole('treeitem', { name: 'Teamplan' }).click();
  await expect(page.locator('.inline-title')).toHaveText('Teamplan');
  await expect(page.locator('.state')).toHaveText('Nur lesen');
  await expect(page.getByRole('button', { name: 'Bearbeiten' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Löschen' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Neue Notiz' })).toHaveCount(0);
  await expect(page.locator('.cm-content')).toHaveCount(0);
  await expect(page.locator('article.reading')).toContainText('Nur zum Lesen für Rita.');
  const note = await page.request.get(`${s.base}/v3/vaults/${s.teamId}/note?path=Teamplan.md`);
  const rev = ((await note.json()) as { rev: number; write: boolean });
  expect(rev.write).toBe(false);
  const w = await page.request.put(`${s.base}/v3/vaults/${s.teamId}/notes`, { headers: { origin: s.base }, data: { path: 'Teamplan.md', content: 'überschrieben', baseRev: rev.rev } });
  expect(w.status()).toBe(403);
  const create = await page.request.put(`${s.base}/v3/vaults/${s.teamId}/notes`, { headers: { origin: s.base }, data: { path: 'Neu.md', content: 'x', baseRev: null } });
  expect(create.status()).toBe(403);
  // The owner's personal vault does not even exist for her.
  expect((await page.request.get(`${s.base}/v3/vaults/${s.personalId}/notes`)).status()).toBe(404);
  // In her own vault she writes.
  await page.getByLabel('Tresor wählen').selectOption({ index: 0 });
  await expect(page.getByRole('button', { name: '+ Neue Notiz' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an admin creates a user; the new person pairs in the browser and has to set up 2FA first', async ({ page, browser }) => {
  const s = state();
  await login(page, s.ownerToken, s.ownerCodes[1] ?? '');
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Verwaltung' }).click();
  // 9.0 (audit P2.9): licence and source code (AGPL-3.0 § 13) stay under "Über" and in the footer; the administration
  // no longer repeats the Software block. The member limit (default 10) is in the backend.
  await expect(page.getByRole('heading', { name: 'Verwaltung', level: 2 })).toBeVisible();
  await expect(page.locator('.page').getByRole('link', { name: /^https:\/\/github\.com\/backsAIde\/backsAIde\/tree\/v\d+\.\d+\.\d+$/ })).toHaveCount(0);
  // 7.4: the administration opens on the overview; people are one tab further.
  await page.getByRole('tab', { name: 'Benutzer' }).click();
  await expect(page.getByLabel(/Höchstzahl der Personen/)).toHaveValue('10');
  await page.getByLabel('Name der neuen Person').fill('Nora Neu');
  await page.getByRole('button', { name: 'Anlegen und Koppelcode erzeugen' }).click();
  const code = (await page.locator('[data-pairing-code]').textContent())?.trim() ?? '';
  expect(code).toMatch(/^[A-Z0-9-]{6,}$/);
  await expect(page.getByRole('list').getByText('Nora Neu')).toBeVisible();
  // 7.0: the About page names the licence, the source code and the disclaimer; no price page any more.
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Preise' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Über backsAIde und Export' }).click();
  await expect(page.getByText(/Lizenz: AGPL-3.0/).first()).toBeVisible();
  await expect(page.getByText(/ohne jede Gewährleistung/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'info@backsaide.de' })).toHaveAttribute('href', 'mailto:info@backsaide.de');
  await expect(page.locator('main a[href^="https://github.com/backsAIde/backsAIde/tree/v"]')).toBeVisible();

  const ctx = await browser.newContext();
  const nora = await ctx.newPage();
  const errors = watchConsole(nora);
  await nora.goto(s.base);
  await nora.getByRole('button', { name: 'Weiter', exact: true }).click(); // 7.2 welcome page
  await nora.getByRole('button', { name: 'Weitere Möglichkeiten' }).click();
  await nora.getByLabel('Koppelcode (z. B. ABCD-EFGH)').fill(code);
  await nora.getByRole('button', { name: 'Anmelden' }).click();
  await expect(nora.getByRole('heading', { name: 'Zwei-Faktor einrichten' })).toBeVisible();
  // Nothing else works before the second factor is set up.
  expect((await nora.request.get(`${s.base}/v3/vaults`)).status()).toBe(403);
  await nora.getByRole('button', { name: 'Zwei-Faktor einrichten' }).click();
  const secret = ((await nora.locator('code.secret').first().textContent()) ?? '').trim();
  await nora.getByLabel('2. Den 6-stelligen Code aus der App eingeben').fill(totp(secret));
  await nora.getByRole('button', { name: 'Bestätigen und einschalten' }).click();
  await expect(nora.getByText('Deine Notfall-Codes')).toBeVisible();
  await nora.getByRole('button', { name: 'Aufgeschrieben' }).click();
  await expect(nora.locator('.ws')).toBeVisible();
  await expect(nora.locator('.welcome h2')).toHaveText('Notizen');
  // Her browser is one device record of hers (7.0: no seats any more); the old licence view still answers.
  const lic = (await (await page.request.get(`${s.base}/v2/license`)).json()) as { server: { state: string }; devices: { label: string }[] };
  expect(lic.server.state).toBe('licensed');
  expect(lic.devices.some((d) => d.label === 'Browser von Nora Neu')).toBe(true);
  await nora.screenshot({ path: join(import.meta.dirname, 'screenshots', 'new-user.png') });
  expect(errors).toEqual([]);
  await ctx.close();
});
