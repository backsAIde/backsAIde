import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.2 Vorgänge in the left sidebar: the sidebar is split (tabs above, Vorgänge below), a Vorgang made over REST shows
 * in the short list, a click opens it in a tab to read (text stays text), the line between both parts moves with the
 * keyboard and the mouse and keeps its place after a reload, and the agent button of the ribbon opens the cockpit.
 */

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../extensions/src/agenten-cockpit/manifest.json', import.meta.url)), 'utf8')) as { permissions: string[] };

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
let vorgangId = '';
const s = () => state();
const api = async (method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown) => {
  const r = await page.request.fetch(`${s().base}${path}`, { method, headers: { origin: s().base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
  return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
};
const bar = () => page.getByRole('separator', { name: 'Höhe der Vorgänge ändern' });
const share = async (): Promise<number> => Number(await bar().getAttribute('aria-valuenow'));

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  test.setTimeout(120_000);
  // The spec before (v-sprache) signs in with the code of the next TOTP step and does not wait; the server takes each
  // code once. Wait for a fresh step, so the code used here (one step ahead) was never used before.
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 500));
  await login(page, s().ownerToken, await freshOwnerCode());
  const me = (await api('GET', '/v3/me')) as { user: { id: string } };
  await api('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: true });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: false });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
  await api('PUT', `/v3/vaults/${s().personalId}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });
  // The cockpit reads today's briefing when it opens; without the note that read answers 404 (a console error).
  const d = new Date();
  const p2 = (n: number): string => String(n).padStart(2, '0');
  await page.request.put(`${s().base}/v3/vaults/${s().personalId}/notes`, { headers: { origin: s().base }, data: { path: `Agenten/Briefings/${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}.md`, content: '# Briefing\n', baseRev: null } });
  const made = await api('POST', '/v3/vorgaenge', {
    quelle: 'pc',
    titel: 'E2E: Steuer-Ordner aufräumen',
    befehle: ['git status', 'npm test -- --grep steuer'],
    eintraege: [
      { wer: 'du', text: 'Bitte den Ordner <b>Steuern</b> aufräumen.' },
      { wer: 'werkzeug', text: 'list_notes Steuern/' },
      { wer: 'claude', text: 'Erledigt: 3 Notizen verschoben.' },
    ],
  });
  vorgangId = String(made.id ?? '');
  expect(vorgangId).not.toBe('');
  await page.goto(s().base);
  await expect(page.locator('.ws')).toBeVisible();
  // The left side bar keeps the tab an earlier spec chose (the layout is stored on the server): the file tree is shown here.
  await page.locator('aside.side.left').getByRole('tab', { name: 'Dateien' }).click();
});

test.afterAll(async () => {
  // The narrow screen folded the side bars away and the layout is kept on the server: open both again for later specs.
  await page.setViewportSize({ width: 1280, height: 900 }).catch(() => undefined);
  await page.goto(s().base).catch(() => undefined);
  // Wait until the workspace is drawn: checked too early, an open side bar looked closed and the click below then
  // folded it away (22.11.2026: six later specs found no file tree).
  await page.locator('.ws').waitFor({ timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  for (const [side, name] of [['left', 'Linke Seitenleiste'], ['right', 'Rechte Seitenleiste']] as const) {
    if (!(await page.locator(`aside.side.${side}`).isVisible().catch(() => true))) await page.getByRole('button', { name }).first().click().catch(() => undefined);
  }
  await page.waitForTimeout(2500);
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: false }).catch(() => undefined);
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: false }).catch(() => undefined);
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: true }).catch(() => undefined);
  await page.close();
  // The next spec signs in with the same TOTP step, and the server takes each code once: let the step move on.
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
});

test('the left sidebar is split: files above, the Vorgang from REST below with source, title and last commands', async () => {
  const side = page.locator('aside.side.left');
  await expect(side.getByRole('navigation', { name: 'Dateien' })).toBeVisible();
  const list = side.getByRole('region', { name: 'Vorgänge' });
  await expect(list).toBeVisible();
  const item = list.locator(`[data-vorgang="${vorgangId}"]`);
  await expect(item).toContainText('E2E: Steuer-Ordner aufräumen');
  await expect(item.locator('.vg-src')).toHaveText('PC');
  await expect(item.locator('.vg-cmd')).toHaveCount(2);
  await expect(item.locator('.vg-cmd').last()).toContainText('npm test -- --grep steuer');
  // The file tree sits above the list.
  const tree = await side.getByRole('navigation', { name: 'Dateien' }).boundingBox();
  const box = await list.boundingBox();
  expect(tree && box && tree.y < box.y).toBe(true);
});

test('a click opens the whole Vorgang in a tab; its text stays text', async () => {
  await page.locator(`[data-vorgang="${vorgangId}"]`).click();
  const view = page.locator('.vorgang-view');
  await expect(view.getByRole('heading', { name: 'E2E: Steuer-Ordner aufräumen' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'E2E: Steuer-Ordner aufräumen' })).toHaveAttribute('aria-selected', 'true');
  const entries = view.locator('.vg-e');
  await expect(entries).toHaveCount(3);
  await expect(entries.nth(0)).toContainText('Du');
  await expect(entries.nth(0)).toContainText('Bitte den Ordner <b>Steuern</b> aufräumen.');
  expect(await view.locator('.vg-text b').count()).toBe(0);
  await expect(entries.nth(1)).toHaveClass(/werkzeug/);
  await expect(entries.nth(2)).toContainText('Claude');
  await expect(page.locator(`[data-vorgang="${vorgangId}"]`)).toHaveAttribute('aria-current', 'page');
  await view.getByRole('button', { name: 'Aktualisieren' }).click();
  await expect(entries).toHaveCount(3);
  await page.screenshot({ path: fileURLToPath(new URL('./screenshots/vorgaenge-7.2.png', import.meta.url)) });
});

test('the dividing line moves with the keyboard and the mouse and keeps its place after a reload', async () => {
  const start = await share();
  await bar().focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(share).toBe(start + 5);
  await page.keyboard.press('Home');
  await expect.poll(share).toBe(15);
  const b = await bar().boundingBox();
  const side = await page.locator('.side-split').boundingBox();
  if (!b || !side) throw new Error('no box');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, side.y + side.height * 0.4, { steps: 5 });
  await page.mouse.up();
  const moved = await share();
  expect(moved).toBeGreaterThan(30);
  expect(moved).toBeLessThan(50);
  // The share is kept with the layout on the server (the save waits a moment after the last change).
  await page.waitForTimeout(2500);
  await page.reload();
  await expect(page.locator('.ws')).toBeVisible();
  await expect.poll(share, { timeout: 10_000 }).toBe(moved);
});

test('7.4: the agent button sits in the top bar and opens the Agenten-Cockpit at once', async () => {
  const icon = await page.locator('.ribbon .icon').first().boundingBox();
  expect(icon?.width ?? 0).toBeGreaterThanOrEqual(34);
  await expect(page.locator('.ribbon .icon[aria-label^="Agent"]')).toHaveCount(0);
  const agent = page.locator('header.top .agent-btn');
  await expect(agent).toBeVisible();
  await agent.click();
  await expect(page.getByRole('tab', { name: 'Agenten-Cockpit' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.frameLocator('iframe').first().getByRole('button', { name: '+ Terminal' })).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test('narrow screen: the drawer shows files and Vorgänge; opening a Vorgang closes the drawer', async () => {
  await page.setViewportSize({ width: 420, height: 800 });
  await page.getByRole('button', { name: 'Linke Seitenleiste' }).first().click();
  const side = page.locator('aside.side.left.drawer');
  await expect(side.getByRole('navigation', { name: 'Dateien' })).toBeVisible();
  await side.locator(`[data-vorgang="${vorgangId}"]`).click();
  await expect(side).toHaveCount(0);
  await expect(page.locator('.vorgang-view').getByRole('heading', { name: 'E2E: Steuer-Ordner aufräumen' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });
});

// ---- 7.2, later the same day: our own (movable) confirmation dialogs, the two switches, MCP reports ----

let claudeToken = '';
const nativeDialogs: string[] = [];
const mcp = async (name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> => {
  const r = await fetch(`${s().base}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${claudeToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const b = (await r.json()) as { result?: { isError?: boolean; content?: { text?: string }[] }; error?: { message?: string } };
  return { text: b.result?.content?.map((c) => c.text ?? '').join('\n') ?? b.error?.message ?? '', isError: b.result?.isError === true || !!b.error };
};
const confirmDialog = () => page.getByRole('dialog', { name: 'Bestätigen' });
const openMenu = async (item: string): Promise<void> => {
  await page.getByRole('button', { name: 'Menü', exact: true }).click();
  await page.getByRole('menuitem', { name: item }).click();
};

test('a Vorgang reported by Claude over MCP (Bearer key) is marked "gemeldet: Du" and "gemeldet von Claude am PC"', async () => {
  // After the narrow screen the left sidebar may be folded away: open it again.
  if (!(await page.locator('aside.side.left').isVisible())) await page.getByRole('button', { name: 'Linke Seitenleiste' }).first().click();
  await expect(page.locator('aside.side.left [data-vg-reload]')).toBeVisible();
  // No native browser dialog may show up from here on (they cannot be moved).
  page.on('dialog', (d) => { nativeDialogs.push(d.message()); void d.dismiss(); });
  // 8.2.1 (audit A1): a Claude key needs a fresh code of the authenticator app.
  const key = (await api('POST', '/v2/tokens', { label: 'E2E Claude Vorgänge', mcp: true, code: await freshOwnerCode() })) as { id: string; token: string };
  claudeToken = key.token;
  // Review 8.2 (C1): Vorgänge quote every vault, so the connection also needs the read right on every vault the owner
  // sees (the earlier specs made several); appending in the personal one is what lets it report.
  const { vaults } = (await api('GET', '/v3/vaults')) as { vaults: { id: string }[] };
  for (const v of vaults) await api('PUT', `/v3/devices/${key.id}/claude`, { vault: v.id, access: v.id === s().personalId ? 'append' : 'read' });
  const r = await mcp('vorgang_melden', { titel: 'E2E: per MCP gemeldet', verlauf: 'Du: Bitte die Steuer prüfen.\nClaude: Geprüft, alles da.' });
  expect(r.isError, r.text).toBe(false);
  const id = /id ([A-Za-z0-9-]+)/.exec(r.text)?.[1] ?? '';
  expect(id).not.toBe('');
  await page.locator('[data-vg-reload]').click();
  await page.locator(`[data-vorgang="${id}"]`).click();
  const view = page.locator('.vorgang-view');
  await expect(view.getByRole('heading', { name: 'E2E: per MCP gemeldet' })).toBeVisible();
  await expect(view.locator('.vg-e.du .vg-who')).toContainText('gemeldet: Du');
  await expect(view.locator('[data-vg-herkunft="mcp"]')).toHaveText('gemeldet von Claude am PC');
});

test('"Diesen Vorgang löschen" asks in our own movable dialog; cancel keeps it, OK closes the tab and updates the list', async () => {
  await page.locator(`[data-vorgang="${vorgangId}"]`).click();
  const view = page.locator('.vorgang-view');
  await expect(view.getByRole('heading', { name: 'E2E: Steuer-Ordner aufräumen' })).toBeVisible();
  await view.getByRole('button', { name: 'Diesen Vorgang löschen' }).click();
  const dlg = confirmDialog();
  await expect(dlg).toContainText('Diesen Vorgang endgültig löschen?');
  await expect(dlg.locator('.dialog-grip')).toBeVisible();
  await expect(dlg).toHaveClass(/movable/);
  // Drag it by the title bar: it moves with the pointer.
  const before = await dlg.boundingBox();
  const g = await dlg.locator('.dialog-grip').boundingBox();
  if (!before || !g) throw new Error('no box');
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 + 120, g.y + g.height / 2 + 60, { steps: 5 });
  await page.mouse.up();
  const after = await dlg.boundingBox();
  // 9.0.0: a centred dialog may start on a half pixel (its sticky button row changes the height): one pixel of play.
  expect(Math.abs((after?.x ?? 0) - before.x - 120)).toBeLessThanOrEqual(1);
  expect(Math.abs((after?.y ?? 0) - before.y - 60)).toBeLessThanOrEqual(1);
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dlg).toHaveCount(0);
  expect((await page.request.get(`${s().base}/v3/vorgaenge/${vorgangId}`)).status()).toBe(200);
  await view.getByRole('button', { name: 'Diesen Vorgang löschen' }).click();
  await confirmDialog().getByRole('button', { name: 'Endgültig löschen' }).click();
  await expect(page.getByRole('tab', { name: 'E2E: Steuer-Ordner aufräumen' })).toHaveCount(0);
  await expect(page.locator(`[data-vorgang="${vorgangId}"]`)).toHaveCount(0);
  expect((await page.request.get(`${s().base}/v3/vorgaenge/${vorgangId}`)).status()).toBe(404);
  expect(nativeDialogs).toEqual([]);
});

test('settings: both Vorgänge switches are kept on the server (also after a reload) and take effect; "Alle Vorgänge löschen" asks first', async () => {
  const vg = async () => (await api('GET', '/v3/vorgaenge')) as { vorgaenge: unknown[]; ausCockpit: boolean; fuerClaude: boolean };
  await openMenu('Einstellungen');
  await page.getByRole('tab', { name: 'Meine Daten' }).click();
  const sync = page.getByRole('group', { name: 'Cockpit-Sitzungen als Vorgänge speichern' });
  const forClaude = page.getByRole('group', { name: 'Claude-Verbindungen dürfen Vorgänge lesen und melden' });
  await expect(sync.getByRole('button', { name: 'An' })).toHaveAttribute('aria-pressed', 'true');
  await expect(forClaude.getByRole('button', { name: 'An' })).toHaveAttribute('aria-pressed', 'true');
  await sync.getByRole('button', { name: 'Aus' }).click();
  await forClaude.getByRole('button', { name: 'Aus' }).click();
  await expect(sync.getByRole('button', { name: 'Aus' })).toHaveAttribute('aria-pressed', 'true');
  await expect(forClaude.getByRole('button', { name: 'Aus' })).toHaveAttribute('aria-pressed', 'true');
  expect(await vg()).toMatchObject({ ausCockpit: false, fuerClaude: false });
  // The route takes effect: Claude connections get no Vorgänge any more.
  const off = await mcp('vorgaenge_liste', {});
  expect(off.isError).toBe(true);
  expect(off.text).toContain('switched off Vorgänge');
  await page.reload();
  await expect(page.locator('.ws')).toBeVisible();
  await openMenu('Einstellungen');
  await page.getByRole('tab', { name: 'Meine Daten' }).click();
  await expect(sync.getByRole('button', { name: 'Aus' })).toHaveAttribute('aria-pressed', 'true');
  await expect(forClaude.getByRole('button', { name: 'Aus' })).toHaveAttribute('aria-pressed', 'true');
  await sync.getByRole('button', { name: 'An' }).click();
  await forClaude.getByRole('button', { name: 'An' }).click();
  await expect(forClaude.getByRole('button', { name: 'An' })).toHaveAttribute('aria-pressed', 'true');
  expect(await vg()).toMatchObject({ ausCockpit: true, fuerClaude: true });
  const on = await mcp('vorgaenge_liste', {});
  expect(on.isError, on.text).toBe(false);

  // "Alle Vorgänge löschen": our own dialog; cancel deletes nothing, OK deletes all.
  await api('POST', '/v3/vorgaenge', { quelle: 'pc', titel: 'E2E: noch einer', eintraege: [{ wer: 'claude', text: 'x' }] });
  const count = (await vg()).vorgaenge.length;
  expect(count).toBeGreaterThan(0);
  await page.locator('[data-vg-drop-all]').click();
  await expect(confirmDialog()).toContainText('Alle deine Vorgänge endgültig löschen?');
  await expect(confirmDialog().locator('.dialog-grip')).toBeVisible();
  await confirmDialog().getByRole('button', { name: 'Abbrechen' }).click();
  expect((await vg()).vorgaenge.length).toBe(count);
  await page.locator('[data-vg-drop-all]').click();
  await confirmDialog().getByRole('button', { name: 'Alle löschen' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Gelöscht:' })).toHaveText(`Gelöscht: ${count} Vorgänge.`);
  expect((await vg()).vorgaenge).toEqual([]);
  expect(nativeDialogs).toEqual([]);
});

test('administration: deleting a person asks in our own dialog and names the system account and "sudo userdel -r"', async () => {
  await openMenu('Verwaltung');
  await page.getByRole('tab', { name: 'Benutzer' }).click();
  const row = page.locator('li.user-row').filter({ hasText: s().readerName });
  await row.getByRole('button', { name: 'Löschen' }).click();
  const dlg = confirmDialog();
  await expect(dlg).toContainText(`„${s().readerName}“ endgültig löschen?`);
  await expect(dlg).toContainText(/Linux-Systemkonto der Person auf dem Server \(bsu-[0-9a-zA-Z_-]{12},/);
  await expect(dlg).toContainText(/sudo userdel -r bsu-[0-9a-zA-Z_-]{12}/);
  await expect(dlg.locator('.dialog-grip')).toBeVisible();
  // Only looked at: the reader is needed by later specs.
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(row).toBeVisible();
  expect(nativeDialogs).toEqual([]);
  expect(errors).toEqual([]);
});
