import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, serverNote, state, watchConsole } from './util.js';

/**
 * 7.1 cockpit at full scale: steering keys and Claude's own commands, a renamed tab that keeps its name
 * after a reload, the log of sent commands (also as a note), today's briefing from its note, and the skill package.
 * The test server runs terminals unisolated (admin switch, tests only); the tabs are command lines, not Claude Code.
 */

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../extensions/src/agenten-cockpit/manifest.json', import.meta.url)), 'utf8')) as { permissions: string[] };

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();
const api = async (method: 'GET' | 'PUT', path: string, body?: unknown) => {
  const r = await page.request.fetch(`${s().base}${path}`, { method, headers: { origin: s().base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
  return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
};
const today = (): string => {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const cockpit = () => page.frameLocator('iframe').first();
async function openCockpit(): Promise<void> {
  await page.goto(`${s().base}/?fenster=agenten-cockpit/cockpit&tresor=${s().personalId}`);
  await expect(cockpit().getByRole('button', { name: '+ Terminal' })).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  await login(page, s().ownerToken, await freshOwnerCode());
  const me = (await api('GET', '/v3/me')) as { user: { id: string } };
  await api('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: true });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: false });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
  await api('PUT', `/v3/vaults/${s().personalId}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });
  await api('PUT', `/v3/vaults/${s().personalId}/notes`, { path: `Agenten/Briefings/${today()}.md`, content: '# Briefing\n\n## Heute wichtig\n- Steuererklärung <b>abgeben</b>\n', baseRev: null });
});

test.afterAll(async () => {
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: false }).catch(() => undefined);
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: false }).catch(() => undefined);
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: true }).catch(() => undefined);
  await page.close();
  // The next spec signs in with the same TOTP step, and the server takes each code once: let the step move on.
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
});

test('steering keys and Claude commands are there; today\'s briefing shows as text', async () => {
  await openCockpit();
  const f = cockpit();
  for (const name of ['Pfeil hoch (Auswahl in Claudes Menüs)', 'Modell', 'Plugins', 'Hilfe']) await expect(f.getByRole('button', { name, exact: true })).toBeVisible();
  // 9.0.0 (design audit P1.3, P2.1): no group "Konto" any more; without a session the steering keys are disabled.
  for (const name of ['Verbrauch', 'Status', 'Rechte']) await expect(f.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(f.getByRole('button', { name: 'Pfeil hoch (Auswahl in Claudes Menüs)', exact: true })).toBeDisabled();
  await expect(f.getByRole('button', { name: 'Seite ↑', exact: true })).toBeDisabled();
  await expect(f.locator('#usage')).toHaveText('Verbrauch: noch keine Angabe');
  // The briefing is shown as text: the tag in the note stays text.
  // The question row (rename, work folder) stays hidden until asked for (Pi test 21.11.2026: it showed from the start).
  await expect(f.locator('#ask')).toBeHidden();
  await expect(f.locator('#brief-text')).toContainText('Steuererklärung <b>abgeben</b>');
  expect(await f.locator('#brief-text b').count()).toBe(0);
});

test('the skill package lands in the skills folder; skills one already has stay as they are', async () => {
  const f = cockpit();
  await f.getByRole('button', { name: 'Skill-Paket einrichten' }).click();
  await expect(f.locator('#hint')).toContainText('Eingerichtet: morgen-briefing');
  // 9.0.0 (design audit P1.4): the skills show in the Skills box of the Kommandozentrale (the quick start is gone).
  await expect(f.locator('#z-skills')).toContainText('/morgen-briefing');
  await expect(f.locator('#z-skills')).toContainText('/erklaer-mir');
  await f.getByRole('button', { name: 'Skill-Paket einrichten' }).click();
  await expect(f.locator('#hint')).toContainText('Alle Skills des Pakets hast du schon');
});

test('a renamed tab keeps its name after a reload; a sent command lands in the log and in Agenten/Verlauf.md', async () => {
  let f = cockpit();
  await f.getByRole('button', { name: '+ Terminal' }).click();
  await expect(f.locator('.term:not([hidden]) .xterm-rows')).toContainText('>', { timeout: 15_000 });
  // 9.0.0 (design audit P2.3): the tab's actions are in its menu (9.1.0: tap the active tab again); the keys work now.
  await expect(f.getByRole('button', { name: 'Pfeil hoch (Auswahl in Claudes Menüs)', exact: true })).toBeEnabled();
  await expect(f.locator('.tmore')).toHaveCount(0);
  await f.locator('.tab.on .tabbtn').click();
  await f.getByRole('button', { name: 'Umbenennen' }).click();
  await expect(f.locator('#tabmenu')).toBeHidden();
  await f.locator('#ask-in').fill('Steuern 2026');
  await f.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(f.locator('.tabbtn')).toHaveText([/^Steuern 2026/]);
  await f.getByRole('button', { name: 'Kontext', exact: true }).click();
  await f.locator('details.log summary').click();
  await expect(f.locator('#log')).toContainText('Steuern 2026 · Kontext');
  await expect.poll(async () => (await serverNote(page, s().personalId, 'Agenten/Verlauf.md')).content, { timeout: 5000 }).toContain('Steuern 2026 · Kontext');
  // Steering keys are not logged.
  await f.getByRole('button', { name: 'Pfeil hoch (Auswahl in Claudes Menüs)', exact: true }).click();
  expect((await serverNote(page, s().personalId, 'Agenten/Verlauf.md')).content).not.toContain('↑');

  await page.reload();
  f = cockpit();
  await expect(f.locator('.tabbtn')).toHaveText([/^Steuern 2026/], { timeout: 15_000 });
  // 7.4.4: a running session ends only on the second click (the first one asks).
  await f.getByRole('button', { name: 'Steuern 2026 beenden' }).click();
  await expect(f.getByRole('button', { name: 'Steuern 2026 beenden' })).toHaveText('Wirklich beenden?');
  await expect(f.locator('.tabbtn')).toHaveCount(1);
  // A quick double click does not count as the second click (security review 7.4.4).
  await new Promise((r) => setTimeout(r, 350));
  await f.getByRole('button', { name: 'Steuern 2026 beenden' }).click();
  await expect(f.locator('.tabbtn')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('typing and clicking in the cockpit count as activity for the idle sign-out (Pi test 21.11.2026)', async () => {
  await openCockpit();
  await page.evaluate(() => {
    const w = window as unknown as { acts: number };
    w.acts = 0;
    window.addEventListener('bsa-activity', () => (w.acts += 1));
  });
  await cockpit().locator('details.log summary').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { acts: number }).acts)).toBeGreaterThan(0);
});
