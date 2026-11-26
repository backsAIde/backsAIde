import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.5 "Aufgaben zuweisen" in the browser: a task line `- [ ] @[Name] …` shows under "Meine Aufgaben" in the Aufgaben
 * tab of the left sidebar, "Aufgaben pro Person" counts it for the person and lists a name that matches no member apart,
 * and `@` in a task line of the editor suggests the vault's members. Own vault "Aufgaben-Test"; test data only.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
let vault = '';
let me = '';

const base = (): string => state().base;
const api = async (method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, body?: unknown) => {
  const r = await page.request.fetch(`${base()}${path}`, { method, headers: { origin: base(), 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
  return (await r.json().catch(() => ({}))) as Record<string, unknown>;
};
const put = (path: string, content: string) => api('PUT', `/v3/vaults/${vault}/notes`, { path, content, baseRev: null });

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
  me = String(((await api('GET', '/v3/me')).user as { name: string }).name);
  vault = String(((await api('POST', '/v3/vaults', { name: 'Aufgaben-Test' })).vault as { id: string }).id);
  await put('Plan.md', `# Plan\n\n- [ ] @[${me}] Kapitel 3 prüfen 📅 2026-12-01\n- [ ] @Niemand fremde Aufgabe\n- [x] @[${me}] schon erledigt\n`);
  await page.goto(base());
  await expect(page.locator('.ws')).toBeVisible();
  await page.getByLabel('Tresor wählen').selectOption(vault);
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
});

test.afterAll(async () => {
  // Leave the server as the other specs expect it: the Dateien tab, the personal vault, no test vault (the layout and
  // the chosen vault are kept on the server, so the specs after this one would start in "Aufgaben-Test").
  await page.getByRole('tab', { name: 'Dateien' }).click().catch(() => undefined);
  await page.getByLabel('Tresor wählen').selectOption(state().personalId).catch(() => undefined);
  await page.waitForTimeout(1500);
  await api('DELETE', `/v3/vaults/${vault}`).catch(() => undefined);
  await page.close();
});

test('Meine Aufgaben shows the task assigned to me, done ones only on request', async () => {
  await page.getByRole('tab', { name: 'Aufgaben' }).click();
  await page.getByLabel('Aufgaben-Filter').selectOption('mine');
  const list = page.locator('.tasks-pane .my-tasks');
  await expect(list.locator('li.task', { hasText: 'Kapitel 3 prüfen' })).toBeVisible();
  await expect(list.locator('li.task', { hasText: 'fremde Aufgabe' })).toHaveCount(0);
  await expect(list.locator('li.task', { hasText: 'schon erledigt' })).toHaveCount(0);
  await list.getByLabel('Erledigte zeigen').check();
  await expect(list.locator('li.task', { hasText: 'schon erledigt' })).toBeVisible();
  // A click on the note name opens it.
  await list.locator('li.task', { hasText: 'Kapitel 3 prüfen' }).locator('a.internal').click();
  await expect(page.locator('.group.on .inline-title')).toHaveText('Plan');
});

test('Aufgaben pro Person counts per member and lists unknown names apart', async () => {
  await page.getByLabel('Aufgaben-Filter').selectOption('people');
  const view = page.locator('.tasks-pane .task-overview');
  const mine = view.locator(`details[data-person="${me}"]`);
  await expect(mine.locator('summary')).toContainText('1 offen, 1 erledigt');
  const nobody = view.locator('details[data-person="Niemand"]');
  await expect(nobody).toContainText('kein Mitglied');
});

test('"@" in a task line suggests the members of the vault', async () => {
  const editor = page.locator('.group.on .cm-content');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n- [ ] Neue Aufgabe @');
  const option = page.locator('.cm-tooltip-autocomplete li', { hasText: me });
  await expect(option).toBeVisible();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
