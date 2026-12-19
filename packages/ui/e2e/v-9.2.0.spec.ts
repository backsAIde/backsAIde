import { expect, test, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 9.2.0 in a real browser: invitation links on an ordinary server (link once, the invitation page with only a name),
 * the attachment limit per vault (off by default) and the help videos (every place listed, upload, button on the tab).
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();
const shot = (name: string) => page.screenshot({ path: join(import.meta.dirname, 'screenshots', `v920-${name}.png`) });

async function admin(tab: string): Promise<void> {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Verwaltung' }).click();
  await page.getByRole('tab', { name: tab, exact: true }).click();
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  await login(page, s().ownerToken, await freshOwnerCode());
});

test.afterAll(async () => {
  await page.close();
});

test('invitation link: made once in Verwaltung, redeemed with a name only', async ({ browser }) => {
  await admin('Einladungen');
  await expect(page.getByRole('heading', { name: 'Per Link einladen' })).toBeVisible();
  await expect(page.locator('[data-il-examples]')).toBeChecked();
  await page.getByLabel('Für wen (nur für dich, freiwillig)').fill('Testperson');
  await page.getByRole('button', { name: 'Einladungslink erstellen' }).click();
  const link = ((await page.locator('[data-invite-link]').textContent()) ?? '').trim();
  expect(link).toMatch(/\/einladung#[A-Za-z0-9_-]{43}$/);
  await expect(page.locator('[data-invite-row="offen"]')).toHaveCount(1);
  await shot('einladungen');

  const ctx = await browser.newContext();
  const guest = await ctx.newPage();
  const guestErrors = watchConsole(guest);
  await guest.goto(link);
  await expect(guest.getByRole('heading', { name: 'Einladung zu backsAIde' })).toBeVisible();
  await expect(guest.locator('.probe-rules')).toHaveCount(0);
  await guest.locator('#inv-name').fill('Ines Eingeladen');
  await guest.screenshot({ path: join(import.meta.dirname, 'screenshots', 'v920-einladung-seite.png') });
  await guest.getByRole('button', { name: 'Zugang einrichten' }).click();
  await expect(guest.locator('[data-invite-ready]')).toBeVisible();
  await guest.screenshot({ path: join(import.meta.dirname, 'screenshots', 'v920-einladung-fertig.png') });
  expect(guestErrors).toEqual([]);
  await ctx.close();

  await page.reload();
  await admin('Einladungen');
  await expect(page.locator('[data-invite-row="eingelöst"]')).toContainText('Ines Eingeladen');
});

test('storage limit: off by default, on and off again', async () => {
  await admin('Speicher');
  await expect(page.locator('[data-speicher-on]')).not.toBeChecked();
  await expect(page.locator('#sp-mb')).toBeDisabled();
  await page.locator('[data-speicher-on]').check();
  await page.locator('#sp-mb').fill('250');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText(/höchstens 250 MB Anhänge je Tresor/).first()).toBeVisible();
  await shot('speicher');
  const r = (await (await page.request.get(`${s().base}/v3/admin/speicher`, { headers: { origin: s().base } })).json()) as { vaultMaxMb: number | null };
  expect(r.vaultMaxMb).toBe(250);
  await page.locator('[data-speicher-on]').uncheck();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Keine Grenze je Tresor.').first()).toBeVisible();
});

test('help videos: every place listed; an upload puts the button on the notes tab', async () => {
  await admin('Hilfe-Videos');
  await expect(page.locator('[data-hilfe-slot]')).toHaveCount(23);
  await expect(page.locator('[data-hilfe-slot="notizen"]')).toContainText('kein Video');
  await shot('hilfe-videos');
  const file = join(import.meta.dirname, 'test-results', 'v920.mp4');
  await writeFile(file, Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(300, 1)]));
  await page.locator('[data-hilfe-slot="notizen"] input[accept="video/mp4"]').setInputFiles(file);
  await expect(page.locator('[data-hilfe-slot="notizen"]')).toContainText('eigenes Video');
  await page.goto(s().base);
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
  // The start page without a note, then with a note open.
  await expect(page.locator('[data-help-icon="notizen"]').first()).toBeVisible();
  await page.getByRole('treeitem', { name: 'Start' }).click();
  await expect(page.locator('[data-help-icon="notizen"]').first()).toBeVisible();
  await page.locator('[data-help-icon="notizen"]').first().click();
  await expect(page.locator('video[data-help-video="notizen"]')).toBeVisible();
  await shot('hilfe-reiter');
  await page.keyboard.press('Escape');
  await page.request.delete(`${s().base}/v3/admin/hilfe/notizen/video`, { headers: { origin: s().base } });
  expect(errors).toEqual([]);
});
