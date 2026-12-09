import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 9.1.0 Text aus Foto in the real page against the real server: off by default, switched on only through the confirmed
 * notice, a chosen picture without a connected Rechner-Agent ends in a clear message with the way forward, and nothing of
 * it lands in the browser's storage. (Recognition itself needs Claude Code on a PC; the server tests cover it with a fake.)
 */

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../extensions/src/agenten-cockpit/manifest.json', import.meta.url)), 'utf8')) as { permissions: string[] };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
const s = () => state();
const api = async (method: 'GET' | 'PUT', path: string, body?: unknown) => {
  const r = await page.request.fetch(`${s().base}${path}`, { method, headers: { origin: s().base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
  return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
};
const nextStep = (): Promise<void> => new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  await nextStep();
  await login(page, s().ownerToken, await freshOwnerCode());
  const me = (await api('GET', '/v3/me')) as { user: { id: string } };
  await api('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: false });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
  await page.reload();
});

test.afterAll(async () => {
  await api('PUT', '/v3/me/texterkennung', { on: false }).catch(() => undefined);
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: false }).catch(() => undefined);
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: true }).catch(() => undefined);
  await page.close();
  await nextStep();
});

test('off by default; on only with the confirmed notice; without an agent a clear message; nothing in browser storage', async () => {
  expect((await api('GET', '/v3/me/texterkennung')).on).toBe(false);
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Text aus Foto' }).click();
  const dialog = page.locator('[data-ocr-dialog]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('läuft mit Claude Code');
  await expect(dialog.locator('[data-ocr-notice]')).toContainText('Anthropic');
  await expect(dialog.locator('[data-ocr-on]')).toBeDisabled();
  await dialog.locator('[data-ocr-confirm]').check();
  await dialog.locator('[data-ocr-on]').click();
  await expect(dialog.getByRole('button', { name: 'Bild wählen' })).toBeVisible();
  expect((await api('GET', '/v3/me/texterkennung')).on).toBe(true);

  await dialog.locator('[data-ocr-file]').setInputFiles({ name: 'zettel.png', mimeType: 'image/png', buffer: PNG });
  await expect(dialog.locator('[data-ocr-error]')).toContainText(/Rechner/);
  await expect(dialog.locator('[data-ocr-text]')).toHaveCount(0);

  const stored = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].join(' '));
  expect(stored).not.toMatch(/ocr|texterkennung|foto/i);
  await dialog.getByRole('button', { name: 'Schließen' }).click();
  await expect(dialog).toHaveCount(0);
  // The only expected failure in the console is the answer "your computer is not connected".
  expect(errors.filter((e) => !/^409 POST \/v3\/vaults\/[0-9a-f]+\/texterkennung$/.test(e) && !/\/ext\/agenten-cockpit\/rpc$/.test(e))).toEqual([]);
});
