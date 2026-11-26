import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, serverNote, state, watchConsole } from './util.js';

/**
 * 7.6.0: the Kommandozentrale at the top of the Agenten-Cockpit in a real browser: count tiles, today's tasks made
 * from the start list and ticked (the note changes on the server), the briefings of the last days, the project tile.
 * The test server runs terminals unisolated (admin switch, tests only).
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
const cockpit = () => page.frameLocator('iframe').first();

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  errors = watchConsole(page);
  await login(page, s().ownerToken, await freshOwnerCode());
  const me = (await api('GET', '/v3/me')) as { user: { id: string } };
  await api('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
  // Unisolated terminals with a stand-in "claude" (the test runner's Node), so Claude would start on the server.
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: false });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
  await api('PUT', `/v3/vaults/${s().personalId}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });
  for (const d of ['2026-11-20', '2026-11-22']) await api('PUT', `/v3/vaults/${s().personalId}/notes`, { path: `Agenten/Briefings/${d}.md`, content: `# Briefing ${d}\n`, baseRev: null });
});

test.afterAll(async () => {
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: false }).catch(() => undefined);
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: false, programs: {} }).catch(() => undefined);
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: true }).catch(() => undefined);
  await page.close();
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
});

test('the overview shows counts, the projects and older briefings', async () => {
  await page.goto(`${s().base}/?fenster=agenten-cockpit/cockpit&tresor=${s().personalId}`);
  const f = cockpit();
  await expect(f.getByText('Kommandozentrale', { exact: true })).toBeVisible();
  await expect(f.locator('#z-counts .tile')).toHaveCount(3);
  await expect(f.locator('#z-stand')).toContainText('Stand', { timeout: 15_000 });
  await expect(f.locator('#z-proj-where')).toContainText('auf dem Server', { ignoreCase: true });
  await expect(f.locator('#z-projects')).toContainText('Noch keine Projekte');
  await expect(f.getByRole('button', { name: '22.11.2026' })).toBeVisible();
  await f.getByRole('button', { name: '20.11.2026' }).click();
  await expect(f.locator('#brief-text')).toContainText('Briefing 2026-11-20');
  expect(errors).toEqual([]);
});

test('today\'s tasks: the start list is made, a click ticks a task in the note', async () => {
  const f = cockpit();
  await f.getByRole('button', { name: 'Liste anlegen' }).click();
  await expect(f.locator('#z-tasks')).toContainText('0 von 3 erledigt');
  await f.locator('#z-tasks button.task').first().click();
  await expect(f.locator('#z-tasks')).toContainText('1 von 3 erledigt');
  await expect.poll(async () => (await serverNote(page, s().personalId, 'Agenten/Tagesaufgaben.md')).content).toContain('- [x] Briefing lesen');
  expect(errors).toEqual([]);
});
