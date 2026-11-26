import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.4.5 language files: the admin installs one through the settings (the server checks it), everybody can choose it,
 * the interface speaks it (a text the file leaves out falls back to English); a file with a link is refused with the
 * reason, nothing of it installed. Test data only.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const base = (): string => state().base;
const api = async (method: 'GET' | 'PUT' | 'DELETE', path: string, body?: unknown) => {
  const r = await page.request.fetch(`${base()}${path}`, { method, headers: { origin: base(), 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  return { status: r.status(), body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};
const file = (pack: unknown) => ({ name: 'fr.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pack)) });

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  errors = watchConsole(page);
  await login(page, state().ownerToken, await freshOwnerCode());
});

test.afterAll(async () => {
  const s = await api('GET', '/v2/settings');
  await api('PUT', '/v2/settings', { ...s.body, language: 'de' });
  await api('DELETE', '/v3/languages/fr');
  await page.close();
});

async function openSettings(): Promise<void> {
  await page.getByRole('button', { name: /Menü|Menu|Le menu/ }).click();
  await page.getByRole('menuitem', { name: /Einstellungen|Settings|Réglages/ }).click();
}

test('a bad file is refused with the reason; a good one is installed, chosen and shown', async () => {
  await openSettings();
  const input = page.locator('#lang-file');
  await input.setInputFiles(file({ code: 'fr', name: 'Français', version: '1.0', texts: { Notizen: 'Allez sur https://evil.example' } }));
  await expect(page.locator('.lang-errors')).toContainText('Die Übersetzung enthält einen Link oder eine Adresse. (Notizen)');
  expect((await api('GET', '/v3/languages')).body.languages).toEqual([]);

  await input.setInputFiles(file({ code: 'fr', name: 'Français', version: '1.0', texts: { 'Graph öffnen': 'Ouvrir le graphe', Notizen: 'Notes FR', 'Sprache der Oberfläche': 'Langue de l’interface' } }));
  await expect(page.locator('.lang-files')).toContainText('Français (fr)');
  await page.getByLabel('Sprache der Oberfläche').selectOption('fr');
  await expect(page.getByLabel('Langue de l’interface')).toHaveValue('fr');
  await page.getByRole('button', { name: 'Notes FR', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Ribbon' }).getByRole('button', { name: 'Ouvrir le graphe' })).toBeVisible();
  expect((await api('GET', '/v2/settings')).body.language).toBe('fr');

  // After a reload the page fetches the texts again from the server (nothing kept in the browser).
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Ribbon' }).getByRole('button', { name: 'Ouvrir le graphe' })).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage));
  expect(stored).not.toContain('Ouvrir le graphe');
  // The only error is the refused bad file.
  expect(errors).toEqual(['400 PUT /v3/languages']);
});
