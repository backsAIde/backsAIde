import { expect, test, type Page } from '@playwright/test';
import { must } from './harness.js';
import { freshOwnerCode, login, serverNote, state, watchConsole } from './util.js';

/**
 * 6.7 in the browser: a .base file as table (sorting, groups, summaries, editing a cell), cards, list and Kanban
 * (moving a card changes the property), the toolbar search, CSV export, a `base` block and an embedded base in a note,
 * Dataview and Tasks blocks, the vault-wide task list and a Markdown Kanban board. Own vault "Basen"; test data only.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
let vault = '';

const base = (): string => state().base;
const api = async (p: Page, method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown) => {
  const r = await p.request.fetch(`${base()}${path}`, { method, headers: { origin: base(), 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  return { status: r.status(), body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};
const put = (path: string, content: string) => api(page, 'PUT', `/v3/vaults/${vault}/notes`, { path, content, baseRev: null });

const BASE = `filters:
  and:
    - file.inFolder("Projekte")
formulas:
  doppelt: budget * 2
views:
  - type: table
    name: Tabelle
    order: [file.name, status, budget, formula.doppelt]
    sort:
      - property: budget
        direction: DESC
    summaries:
      budget: Sum
  - type: cards
    name: Karten
    order: [file.name, status]
  - type: list
    name: Liste
    order: [file.name, budget]
  - type: kanban
    name: Board
    groupBy:
      property: status
    groupOrder: [offen, fertig]
    order: [file.name]
`;

async function openNote(name: string): Promise<void> {
  await page.keyboard.press('Control+o');
  await page.getByRole('combobox', { name: 'Schnellwechsler' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(page.locator('.group.on .inline-title')).toHaveText(name);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  const s = state();
  // All backup codes are taken by earlier files, and a time code works once: the code of the next window; if an earlier
  // file (wz-66) spent that one moments ago, the code of the window after the next 30-second boundary.
  for (let attempt = 0; ; attempt++) {
    try {
      await login(page, s.ownerToken, await freshOwnerCode());
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
      await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    }
  }
  vault = String(((await api(page, 'POST', '/v3/vaults', { name: 'Basen' })).body.vault as { id: string }).id);
  await put('Projekte/Alpha.md', '---\nstatus: offen\nbudget: 10\n---\nAlpha.\n');
  await put('Projekte/Beta.md', '---\nstatus: fertig\nbudget: 30\n---\nBeta.\n');
  await put('Projekte/Gamma.md', '---\nstatus: offen\nbudget: 20\n---\nGamma.\n');
  await put('Projekte.base', BASE);
  await put('Übersicht.md', '# Übersicht\n\n![[Projekte.base#Liste]]\n\n```base\nfilters: \'status == "fertig"\'\nviews:\n  - type: table\n    order: [file.name, budget]\n```\n\n```dataview\nTABLE budget FROM "Projekte" WHERE budget > 15 SORT budget ASC\n```\n\n```tasks\nnot done\n```\n\n- [ ] Rechnung schreiben 📅 2026-01-10\n');
  await put('Board.md', '---\nkanban-plugin: board\n---\n\n## Todo\n\n- [ ] Karte A\n- [ ] Karte B\n\n## Erledigt\n\n- [x] Karte C\n');
  const settings = (await api(page, 'GET', '/v2/settings')).body;
  const vaults = (settings.vaults ?? {}) as Record<string, unknown>;
  vaults[vault] = { defaultMode: 'live', newNoteFolder: '', readableWidth: false, spellcheck: false, showProperties: true };
  must({ status: (await api(page, 'PUT', '/v2/settings', { ...settings, vaults, lastVault: vault })).status, body: {} }, 'settings');
  await page.reload();
  await page.getByLabel('Tresor wählen').selectOption(vault);
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
});

test.afterAll(async () => {
  await page.close();
});

test('a .base file: table sorted by the view, summaries, header sorting, toolbar search', async () => {
  await openNote('Projekte.base');
  const view = page.locator('.group.on .base-view.full');
  await expect(view.locator('.base-table tbody tr')).toHaveCount(3);
  await expect(view.locator('.base-table tbody tr td[data-col="file.name"]')).toHaveText(['Beta.md', 'Gamma.md', 'Alpha.md']);
  await expect(view.locator('.base-table tbody tr td[data-col="formula.doppelt"]')).toHaveText(['60', '40', '20']);
  await expect(view.locator('.base-summary td').nth(2)).toHaveText('60');
  await view.locator('th[data-col="file.name"] button').click();
  await expect(view.locator('.base-table tbody tr td[data-col="file.name"]')).toHaveText(['Alpha.md', 'Beta.md', 'Gamma.md']);
  await view.getByLabel('In den Ergebnissen suchen').fill('Gam');
  await expect(view.locator('.base-table tbody tr')).toHaveCount(1);
  await view.getByLabel('In den Ergebnissen suchen').fill('');
  await expect(view.locator('.base-table tbody tr')).toHaveCount(3);
});

test('editing a cell writes the property into the note text', async () => {
  const view = page.locator('.group.on .base-view.full');
  const cell = view.locator('tr[data-path="Projekte/Alpha.md"] td[data-col="budget"] .base-edit');
  await cell.dblclick();
  const input = view.locator('tr[data-path="Projekte/Alpha.md"] td[data-col="budget"] input');
  await input.fill('15');
  await input.press('Enter');
  await expect(view.locator('tr[data-path="Projekte/Alpha.md"] td[data-col="formula.doppelt"]')).toHaveText('30');
  await expect.poll(async () => (await serverNote(page, vault, 'Projekte/Alpha.md')).content).toBe('---\nstatus: offen\nbudget: 15\n---\nAlpha.\n');
});

test('CSV export downloads the rows as shown', async () => {
  const view = page.locator('.group.on .base-view.full');
  // 6.8: CSV is one entry of the view's "Exportieren" menu.
  await view.locator('[data-view-export-menu]').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), view.locator('[data-base-csv]').click()]);
  expect(dl.suggestedFilename()).toBe('Projekte.csv');
  const text = await (await dl.createReadStream()).toArray();
  expect(Buffer.concat(text as Buffer[]).toString('utf8')).toMatch(/^file name,status,budget,doppelt\r\n/);
});

test('cards, list and Kanban views; moving a card changes the grouped property', async () => {
  const view = page.locator('.group.on .base-view.full');
  await view.locator('[data-base-view-tab="Karten"]').click();
  await expect(view.locator('.base-cards .base-card')).toHaveCount(3);
  await view.locator('[data-base-view-tab="Liste"]').click();
  await expect(view.locator('ul.base-list > li')).toHaveCount(3);
  await view.locator('[data-base-view-tab="Board"]').click();
  await expect(view.locator('.base-kanban-col')).toHaveCount(2);
  await expect(view.locator('.base-kanban-col[data-group="offen"] .base-kanban-card')).toHaveCount(2);
  await view.locator('.base-kanban-card[data-path="Projekte/Gamma.md"]').dragTo(view.locator('.base-kanban-col[data-group="fertig"]'));
  await expect(view.locator('.base-kanban-col[data-group="fertig"] .base-kanban-card')).toHaveCount(2);
  await expect.poll(async () => (await serverNote(page, vault, 'Projekte/Gamma.md')).content).toContain('status: fertig');
  await view.locator('.base-kanban-card[data-path="Projekte/Beta.md"] select').selectOption({ label: 'offen' });
  await expect.poll(async () => (await serverNote(page, vault, 'Projekte/Beta.md')).content).toContain('status: offen');
});

test('a note with an embedded base, a base block, Dataview and Tasks blocks (reading view and live preview)', async () => {
  await openNote('Übersicht');
  const host = page.locator('.group.on .note');
  // Live preview (default mode of this vault): the blocks show their views.
  await expect(host.locator('.base-embed[data-kind="base"]').first()).toBeVisible();
  await host.getByRole('button', { name: 'Lesen' }).click();
  const embeds = host.locator('article .base-embed');
  await expect(embeds).toHaveCount(4);
  await expect(embeds.nth(0).locator('ul.base-list > li')).toHaveCount(3);
  await expect(embeds.nth(1).locator('.base-table tbody tr td[data-col="file.name"]')).toHaveText(['Gamma.md']);
  await expect(embeds.nth(2).locator('.base-table tbody tr')).toHaveCount(2);
  const task = embeds.nth(3).locator('li.task', { hasText: 'Rechnung schreiben' });
  await expect(task).toBeVisible();
  await task.locator('input[type="checkbox"]').check();
  await expect.poll(async () => (await serverNote(page, vault, 'Übersicht.md')).content).toMatch(/- \[x\] Rechnung schreiben 📅 2026-01-10 ✅ \d{4}-\d{2}-\d{2}/);
});

test('the vault-wide task list and a Markdown Kanban board', async () => {
  await put('Aufgaben.md', '- [ ] Zahnarzt anrufen 📅 2026-02-01\n');
  await page.getByRole('tab', { name: 'Aufgaben' }).click();
  await expect(page.locator('.tasks-pane li.task', { hasText: 'Zahnarzt anrufen' })).toBeVisible();
  await openNote('Board');
  await page.locator('.group.on .note').getByRole('button', { name: 'Lesen' }).click();
  const board = page.locator('.group.on .base-kanban.board');
  await expect(board.locator('.base-kanban-col')).toHaveCount(2);
  await board.locator('[data-card="Karte A"] select').selectOption({ label: 'Erledigt' });
  await expect.poll(async () => (await serverNote(page, vault, 'Board.md')).content, { timeout: 10_000 }).toBe('---\nkanban-plugin: board\n---\n\n## Todo\n\n- [ ] Karte B\n\n## Erledigt\n\n- [x] Karte C\n- [ ] Karte A\n');
  expect(errors).toEqual([]);
});
