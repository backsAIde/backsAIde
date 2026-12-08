import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.5.0 "Sicherung und Zustand" in the browser: the Zustand tab with its checks and 30-day strip, the backup centre
 * ("Jetzt sichern", restore test, the second place set by the owner), the admin banner and the status address for
 * Uptime Kuma (made, polled, switched off). 7.5.1: the e2e server has its first backup folder from the environment
 * (BSA_BACKUP_DIR, set by the harness), so it looks like a configured server; a first backup that is only pending is no
 * reason for the banner, a second place that went away is. The folders are fresh temporary folders outside the data
 * folder; test data only.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
let second = '';

const base = (): string => state().base;

async function openAdminTab(name: string): Promise<void> {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Verwaltung' }).click();
  await page.getByRole('tab', { name }).click();
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  for (let attempt = 0; ; attempt++) {
    try {
      await login(page, state().ownerToken, await freshOwnerCode());
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
      await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    }
  }
});

test.afterAll(async () => {
  await page.close();
  if (second) await rm(second, { recursive: true, force: true }).catch(() => undefined);
});

test('a first backup that is only pending shows no banner; the Zustand tab shows the checks', async () => {
  await page.goto(base());
  await expect(page.locator('.ws')).toBeVisible();
  // A real problem of the test machine (e.g. its disk over 90 %) may show; the pending backup must not.
  await expect(page.locator('[data-zustand-banner]', { hasText: 'Sicherung' })).toHaveCount(0);
  await openAdminTab('Zustand');
  const checks = page.getByLabel('Prüfungen');
  await expect(checks.locator('li[data-check="backup"]')).toBeVisible();
  await expect(checks.locator('li[data-check="disk"]')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Verlauf (30 Tage)' })).toBeVisible();
});

test('backup centre: folder from the environment, second place, "Jetzt sichern", history and a passed restore test', async () => {
  test.setTimeout(90_000);
  second = await mkdtemp(join(tmpdir(), 'bsa-e2e-zweiter-ort-'));
  await page.getByRole('tab', { name: 'Sicherung' }).click();
  await expect(page.getByText('(festgelegt in der Server-Umgebung, BSA_BACKUP_DIR)', { exact: false })).toBeVisible();
  // A path that is not a full path is refused with a reason.
  await page.getByLabel('Zweiter Ordner (leer = aus)').fill('relativ/ordner');
  await page.locator('label:has(input[name="second"]) + button').click();
  await expect(page.getByText('Bitte den vollständigen Pfad angeben', { exact: false })).toBeVisible();
  await page.getByLabel('Zweiter Ordner (leer = aus)').fill(second);
  await page.locator('label:has(input[name="second"]) + button').click();
  await expect(page.getByText('Gespeichert.')).toBeVisible();
  await page.getByRole('button', { name: 'Jetzt sichern' }).click();
  await expect(page.getByRole('cell', { name: 'geschrieben und geprüft' }).first()).toBeVisible({ timeout: 30_000 });
  // The cell above may be an older row; the new backup is done (and copied) once this one shows.
  await expect(page.getByRole('cell', { name: 'kopiert' }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Rücksicherung testen' })).toBeEnabled({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Rücksicherung testen' }).click();
  await expect(page.getByText(/Rücksicherungs-Test vom .*: bestanden/)).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: 'packages/ui/e2e/screenshots/zustand-7.5-sicherung.png', fullPage: true });
});

test('status address: made once, answers only the state (the backup green right after the run), off again', async () => {
  await page.getByRole('tab', { name: 'Zustand' }).click();
  await page.getByRole('button', { name: 'Statusadresse erzeugen' }).click();
  const url = (await page.locator('[data-status-url]').textContent()) ?? '';
  expect(url).toMatch(/\/v3\/status\/[A-Za-z0-9_-]{43}$/);
  const r = await page.request.get(url);
  expect([200, 503]).toContain(r.status());
  const body = (await r.json()) as { status: string; checks: { name: string; state: string }[] };
  expect(Object.keys(body).sort()).toEqual(['checks', 'status']);
  // 7.5.1: the checks run again right after a backup, so the address does not wait 10 minutes for "green".
  expect(body.checks.find((c) => c.name === 'backup')?.state).toBe('green');
  await page.screenshot({ path: 'packages/ui/e2e/screenshots/zustand-7.5-zustand.png', fullPage: true });
  await page.getByRole('button', { name: 'Abschalten' }).click();
  // The heartbeat section below says "Ausgeschaltet." too (8.3.0): only the status address's own line counts.
  await expect(page.locator('p:not([data-lebenszeichen])').filter({ hasText: /^Ausgeschaltet\.$/ })).toBeVisible();
  expect((await page.request.get(url)).status()).toBe(404);
});

test('a second place that went away is a real problem: the banner says so and leads to the Zustand tab', async () => {
  await rm(second, { recursive: true, force: true });
  await page.goto(base());
  const banner = page.locator('[data-zustand-banner]');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Zweiter Ort');
  await banner.getByRole('button', { name: 'Zustand ansehen' }).click();
  await expect(page.getByRole('tab', { name: 'Zustand' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByLabel('Prüfungen').locator('li[data-check="second"]')).toHaveAttribute('data-state', 'yellow');
  // The second place off again: the other specs see a server without problems.
  await page.getByRole('tab', { name: 'Sicherung' }).click();
  await page.getByLabel('Zweiter Ordner (leer = aus)').fill('');
  await page.locator('label:has(input[name="second"]) + button').click();
  await expect(page.getByText('Gespeichert.')).toBeVisible();
  await page.goto(base());
  await expect(page.locator('.ws')).toBeVisible();
  // Only real problems of the test machine itself (e.g. its disk) may remain.
  await expect(page.locator('[data-zustand-banner]', { hasText: 'Zweiter Ort' })).toHaveCount(0);
  // The one refusal is the relative path typed on purpose in the backup-centre test.
  expect(errors.filter((e) => e !== '400 PUT /v3/admin/sicherung/ziele')).toEqual([]);
});
