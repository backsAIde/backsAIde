import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { Client, must, totp } from './harness.js';
import { freshOwnerCode, login, removePerson, state, watchConsole } from './util.js';

/**
 * 7.2 windows: every dialog can be moved by its title bar and resized at the lower right corner, the title bar never
 * leaves the screen, a double-click on it puts the dialog back, the place is kept for the session, Escape still closes
 * and phones keep the full-width dialog. Checked on the sign-in dialog (own markup) and the command palette (the
 * shared `Dialog`). Test data only.
 */

test.describe.configure({ mode: 'serial' });

const W = 1280;
const H = 800;
let codes: string[] = [];
let token = '';
let fenjaId = '';
const base = (): string => state().base;

let owner: Page;
const ownerApi = async (method: 'GET' | 'PUT', path: string, body?: unknown): Promise<Record<string, unknown>> => {
  const r = await owner.request.fetch(`${base()}${path}`, { method, headers: { origin: base(), 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  expect(r.status(), `${method} ${path}`).toBeLessThan(300);
  return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
};

test.beforeAll(async ({ browser }) => {
  const s = state();
  // The owner stays signed in for the cockpit test (each one-time code works once).
  owner = await browser.newPage({ viewport: { width: W, height: H } });
  await login(owner, s.ownerToken, await freshOwnerCode());
  const made = await owner.request.fetch(`${base()}/v3/users`, { method: 'POST', headers: { origin: base(), 'content-type': 'application/json' }, data: JSON.stringify({ name: 'Fenja Fenster', role: 'member' }) });
  const m = (await made.json()) as { id: string; pairing: { code: string } };
  fenjaId = m.id;
  token = must(await new Client(base(), null, '').call<{ token: string }>('POST', '/v2/pair', { code: m.pairing.code, label: 'Fenja Laptop' }), 'pair').token;
  const pc = new Client(base(), token, 'f3f3'.repeat(8));
  const pb = must(await pc.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'mfa');
  codes = must(await pc.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(pb.secret) }), 'mfa on').backup;
});

type Box = { x: number; y: number; width: number; height: number };
async function box(l: Locator): Promise<Box> {
  const b = await l.boundingBox();
  if (!b) throw new Error('no box');
  return b;
}

/** Drags with the mouse from (x, y) by (dx, dy) in a few steps. */
async function drag(page: Page, x: number, y: number, dx: number, dy: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

async function grabGrip(page: Page, dialog: Locator, dx: number, dy: number): Promise<void> {
  const g = await box(dialog.locator('.dialog-grip'));
  await drag(page, g.x + g.width / 2, g.y + g.height / 2, dx, dy);
}

test('sign-in dialog: move, resize, edges, reset, remembered, Escape', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const errors = watchConsole(page);
  await page.goto(base());
  await page.getByRole('button', { name: 'Weiter', exact: true }).click(); // 7.2 welcome page
  await page.getByRole('button', { name: 'Weitere Möglichkeiten' }).click();
  const dialog = page.getByRole('dialog', { name: 'Weitere Möglichkeiten' });
  await expect(dialog).toBeVisible();
  const b0 = await box(dialog);
  expect(Math.abs(b0.x + b0.width / 2 - W / 2)).toBeLessThan(3); // centred at first

  // Move by the title bar.
  await grabGrip(page, dialog, -300, -60);
  const b1 = await box(dialog);
  expect(Math.abs(b1.x - (b0.x - 300))).toBeLessThan(3);
  expect(Math.abs(b1.y - Math.max(0, b0.y - 60))).toBeLessThan(3);
  // The heading works as title bar too.
  const h = await box(dialog.getByRole('heading', { name: 'Weitere Möglichkeiten' }));
  await drag(page, h.x + 20, h.y + h.height / 2, 100, 40);
  const b2 = await box(dialog);
  expect(Math.abs(b2.x - (b1.x + 100))).toBeLessThan(3);
  expect(Math.abs(b2.y - (b1.y + 40))).toBeLessThan(3);

  // Resize at the lower right corner.
  await drag(page, b2.x + b2.width - 4, b2.y + b2.height - 4, 160, -120);
  const b3 = await box(dialog);
  expect(b3.width).toBeGreaterThan(b2.width + 120);
  expect(b3.height).toBeLessThan(b2.height - 80);
  expect(Math.abs(b3.x - b2.x)).toBeLessThan(3); // the top left corner stays where it was
  expect(Math.abs(b3.y - b2.y)).toBeLessThan(3);

  // Never off the screen: the title bar stays reachable.
  await grabGrip(page, dialog, -3000, -3000);
  const b4 = await box(dialog);
  expect(b4.y).toBeGreaterThanOrEqual(0);
  expect(b4.x + b4.width).toBeGreaterThanOrEqual(79);
  await grabGrip(page, dialog, 5000, 5000);
  const b5 = await box(dialog);
  expect(b5.x).toBeLessThanOrEqual(W - 79);
  expect(b5.y).toBeLessThanOrEqual(H - 35);
  await expect(dialog.locator('.dialog-grip')).toBeInViewport();

  // Kept for the session: closing and opening brings it back at the same place and size.
  await grabGrip(page, dialog, -600, -400);
  const kept = await box(dialog);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Weitere Möglichkeiten' }).click();
  await expect(dialog).toBeVisible();
  const again = await box(dialog);
  expect(Math.abs(again.x - kept.x)).toBeLessThan(2);
  expect(Math.abs(again.y - kept.y)).toBeLessThan(2);
  expect(Math.abs(again.width - kept.width)).toBeLessThan(2);

  // Double-click on the title bar: back in the middle with the original size.
  await dialog.locator('.dialog-grip').dblclick();
  const back = await box(dialog);
  expect(Math.abs(back.x - b0.x)).toBeLessThan(3);
  expect(Math.abs(back.width - b0.width)).toBeLessThan(3);

  // Dragging does not close it (the pointer was released over the dark backdrop), Escape still does.
  await grabGrip(page, dialog, 0, 300);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // Nothing of it in browser storage.
  expect(await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).not.toContain('login-more');
  expect(errors).toEqual([]);
  await page.close();
});

test('command palette (shared Dialog): move, focus stays in the input, Escape closes', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const errors = watchConsole(page);
  await login(page, token, codes[0] ?? '');
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
  await page.keyboard.press('Control+P');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const input = dialog.getByRole('combobox');
  await expect(input).toBeFocused();
  const b0 = await box(dialog);
  await grabGrip(page, dialog, 200, 150);
  const b1 = await box(dialog);
  expect(Math.abs(b1.x - (b0.x + 200))).toBeLessThan(3);
  expect(Math.abs(b1.y - (b0.y + 150))).toBeLessThan(3);
  await expect(input).toBeFocused(); // grabbing the title bar does not take the focus away
  await page.keyboard.type('Einst');
  await expect(input).toHaveValue('Einst');
  // Tab stays inside.
  for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
  expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
  await page.close();
});

test.afterAll(async () => {
  const v = state().personalId;
  await ownerApi('PUT', `/v3/vaults/${v}/extensions/agenten-cockpit`, { enabled: false }).catch(() => undefined);
  await ownerApi('PUT', '/v3/admin/extensions/settings', { unisolated: false }).catch(() => undefined);
  await ownerApi('PUT', `/v3/vaults/${v}/extensions/restricted`, { on: true }).catch(() => undefined);
  await removePerson(owner, fenjaId);
  await owner.close();
  // The next spec signs in with the same TOTP step, and the server takes each code once: let the step move on.
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
});

test('Agenten-Cockpit: the question over the terminal (open a link?) can be moved, not resized (9.0.0)', async () => {
  test.setTimeout(120_000);
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../extensions/src/agenten-cockpit/manifest.json', import.meta.url)), 'utf8')) as { permissions: string[] };
  const v = state().personalId;
  const me = (await ownerApi('GET', '/v3/me')) as { user: { id: string } };
  await ownerApi('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
  await ownerApi('PUT', '/v3/admin/extensions/settings', { unisolated: true }); // test server only: plain command lines
  await ownerApi('PUT', `/v3/vaults/${v}/extensions/restricted`, { on: false });
  await ownerApi('PUT', `/v3/vaults/${v}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
  await ownerApi('PUT', `/v3/vaults/${v}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });
  // Today's briefing exists (the cockpit reads it; a missing one would show as a failed request).
  const d = new Date();
  const p2 = (n: number): string => String(n).padStart(2, '0');
  await ownerApi('PUT', `/v3/vaults/${v}/notes`, { path: `Agenten/Briefings/${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}.md`, content: '# Briefing\n', baseRev: null }).catch(() => undefined);
  const page = owner;
  const errors = watchConsole(page);
  await page.reload();
  await page.getByLabel('Tresor wählen').selectOption(v);
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
  await page.keyboard.press('Control+P');
  await page.getByRole('combobox', { name: 'Befehle' }).fill('Ansicht öffnen: Agenten-Cockpit');
  await page.keyboard.press('Enter');
  const f = page.frameLocator('.ext-view[data-ext="agenten-cockpit"] iframe');
  await f.getByRole('button', { name: '+ Terminal' }).click();
  const rows = f.locator('.term:not([hidden]) .xterm-rows');
  await expect(rows).toContainText('>', { timeout: 15_000 });
  // A program writes a marked link (OSC 8) whose text is not its address; the page asks before opening it.
  // The test command line has no PATH of its own on Windows: PowerShell by its full path.
  const ps = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
  const cmd = process.platform === 'win32'
    ? `"${ps}" -NoProfile -Command "Write-Host ([char]27+']8;;https://example.org/fenster'+[char]27+'\\BSA-'+'KLICK'+[char]27+']8;;'+[char]27+'\\')"`
    : `printf '\\033]8;;https://example.org/fenster\\033\\\\BSA-%s\\033]8;;\\033\\\\\\n' KLICK`;
  await f.locator('.term:not([hidden]) .xterm').click();
  await page.keyboard.type(cmd);
  // The test server's command line runs over pipes (no console): a line ends with \n (Ctrl+J), not with Enter's \r.
  await page.keyboard.press('Control+J');
  const line = rows.locator(':scope > div').filter({ hasText: /BSA-KLICK/ });
  await expect(line).toHaveCount(1, { timeout: 20_000 });
  // Where the link text stands (frame coordinates), moved into page coordinates.
  const r = await line.evaluate((row) => {
    const w = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    let full = '';
    const nodes: Text[] = [];
    for (let n = w.nextNode(); n; n = w.nextNode()) { nodes.push(n as Text); full += (n as Text).data; }
    let at = full.indexOf('BSA-KLICK') + 3;
    for (const t of nodes) {
      if (at < t.data.length) {
        const range = document.createRange();
        range.setStart(t, at);
        range.setEnd(t, at + 1);
        const b = range.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
      at -= t.data.length;
    }
    return null;
  });
  if (!r) throw new Error('link text not found');
  const fb = await box(page.locator('.ext-view[data-ext="agenten-cockpit"] iframe'));
  await page.mouse.move(fb.x + r.x - 4, fb.y + r.y);
  await page.mouse.move(fb.x + r.x, fb.y + r.y, { steps: 3 });
  await page.mouse.click(fb.x + r.x, fb.y + r.y);
  const dialog = page.getByRole('dialog', { name: 'Bestätigen' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('example.org');
  const b0 = await box(dialog);
  await grabGrip(page, dialog, -350, 200);
  const b1 = await box(dialog);
  expect(Math.abs(b1.x - (b0.x - 350))).toBeLessThan(3);
  expect(Math.abs(b1.y - (b0.y + 200))).toBeLessThan(3);
  // 9.0.0: a question shows no resize grip any more (only wide and sizable dialogs do); dragging the corner changes nothing.
  expect(await dialog.evaluate((d) => getComputedStyle(d).resize)).toBe('none');
  await drag(page, b1.x + b1.width - 4, b1.y + b1.height - 4, 150, 90);
  const b2 = await box(dialog);
  expect(Math.abs(b2.width - b1.width)).toBeLessThan(3);
  expect(Math.abs(b2.height - b1.height)).toBeLessThan(3);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await f.getByRole('button', { name: /beenden$/ }).first().click();
  expect(errors).toEqual([]);
});

test('phone: full width as before, no title bar strip', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await page.goto(base());
  await page.getByRole('button', { name: 'Weiter', exact: true }).click(); // 7.2 welcome page
  await page.getByRole('button', { name: 'Weitere Möglichkeiten' }).click();
  const dialog = page.getByRole('dialog', { name: 'Weitere Möglichkeiten' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.dialog-grip')).toBeHidden();
  const b = await box(dialog);
  expect(b.width).toBeGreaterThan(390 - 40);
  expect(await dialog.evaluate((d) => getComputedStyle(d).resize)).toBe('none');
  await page.close();
});
