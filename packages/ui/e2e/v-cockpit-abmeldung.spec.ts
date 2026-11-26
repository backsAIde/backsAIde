import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.2 (Pi test 21.11.2026): the idle sign-out ended Claude Code in the Agenten-Cockpit, and an image dragged onto the
 * cockpit opened a new tab. Now a warning counts down one minute before ("Angemeldet bleiben" keeps the session), the
 * sign-in page names the real idle time, the terminal survives the idle sign-out and comes back after a new sign-in,
 * and an image dropped onto the terminal lands on the server with its path in the terminal. The times are shortened
 * through the page's test hook (`window.__bsaIdle`, only shorter times count). The test server runs terminals
 * unisolated (admin switch, tests only); the tab is a command line, not Claude Code.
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
const term = () => cockpit().locator('.term:not([hidden]) .xterm-rows');
const nextStep = (): Promise<void> => new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
const setIdle = (t: { idle?: number; warn?: number }): Promise<void> => page.evaluate((x) => void ((window as unknown as { __bsaIdle: unknown }).__bsaIdle = x), t);

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  errors = watchConsole(page);
  // The spec before may have used this TOTP step (the server takes each code once).
  await nextStep();
  await login(page, s().ownerToken, await freshOwnerCode());
  const me = (await api('GET', '/v3/me')) as { user: { id: string } };
  await api('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: true });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: false });
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
  await api('PUT', `/v3/vaults/${s().personalId}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });
});

/**
 * The cockpit reads today's briefing note at start; without one that read is a 404 of the extension call. The note is
 * not written here (v-cockpit-ausbau creates it as new), so only that answer is left out of the console watch.
 */
const realErrors = (): string[] => errors.filter((e) => !/^404 POST \/v3\/vaults\/[0-9a-f]+\/ext\/agenten-cockpit\/rpc$/.test(e));

test.afterAll(async () => {
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/agenten-cockpit`, { enabled: false }).catch(() => undefined);
  await api('PUT', '/v3/admin/extensions/settings', { unisolated: false }).catch(() => undefined);
  await api('PUT', `/v3/vaults/${s().personalId}/extensions/restricted`, { on: true }).catch(() => undefined);
  await page.close();
  // The next spec signs in with the same TOTP step, and the server takes each code once: let the step move on.
  await nextStep();
});

test('a warning counts down before the idle sign-out; "Angemeldet bleiben" keeps the session; the terminal survives it', async () => {
  test.setTimeout(150_000);
  await page.goto(`${s().base}/?fenster=agenten-cockpit/cockpit&tresor=${s().personalId}`);
  await setIdle({ idle: 9000, warn: 5000 });
  const f = cockpit();
  await f.getByRole('button', { name: '+ Terminal' }).click();
  await expect(term()).toContainText('>', { timeout: 15_000 });
  await f.locator('.term:not([hidden]) .xterm').click();
  await page.keyboard.type('echo vor-der-abmeldung');
  await page.keyboard.press('Control+J');
  await expect.poll(async () => ((await term().textContent()) ?? '').split('vor-der-abmeldung').length - 1, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);

  // No input: the warning comes with a countdown; staying closes it and the page stays signed in.
  const warning = page.getByRole('dialog', { name: 'Abmeldung wegen Untätigkeit' });
  await expect(warning).toBeVisible({ timeout: 15_000 });
  await expect(warning.getByRole('timer')).toContainText(/In \d Sekunden?/);
  // Clicked without Playwright's scrolling into view (a scroll counts as input itself and would close the warning first).
  await warning.getByRole('button', { name: 'Angemeldet bleiben' }).evaluate((b) => (b as HTMLButtonElement).click());
  await expect(warning).toBeHidden();
  await page.waitForTimeout(3000);
  expect(page.url()).not.toContain('abgemeldet');
  await expect(f.getByRole('button', { name: '+ Terminal' })).toBeVisible();

  // Now nobody answers: signed out, the sign-in page says after how long and that the terminal keeps running.
  await expect(warning).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Zugangsschlüssel')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/nach 1 Minute ohne Eingabe abgemeldet/)).toBeVisible();
  await expect(page.getByText(/laufenden Terminals .* laufen noch 30 Minuten weiter/)).toBeVisible();

  // A new full sign-in with the same key: the cockpit lists the terminal again and attaches it with its output.
  await nextStep();
  await login(page, s().ownerToken, await freshOwnerCode());
  await setIdle({});
  // The server lists the left terminal for this new browser session (same person, same key, signed in afresh).
  await expect.poll(async () => ((await api('GET', `/v3/vaults/${s().personalId}/ext/agenten-cockpit/terminal`)).sessions as { title: string }[]).map((x) => x.title)).toEqual(['Terminal 1']);
  expect(((await api('GET', '/v3/admin/extensions/audit')).entries as { what: string }[]).some((e) => e.what === 'terminal.orphan')).toBe(true);
  await page.goto(`${s().base}/?fenster=agenten-cockpit/cockpit&tresor=${s().personalId}`);
  await expect(cockpit().locator('.tabbtn')).toHaveText([/^Terminal 1/], { timeout: 15_000 });
  await expect(term()).toContainText('vor-der-abmeldung', { timeout: 15_000 });
  expect(realErrors()).toEqual([]);
});

test('an image dropped onto the terminal opens no tab; it lands on the server and its path goes into the terminal', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a30000000049454e44ae426082', 'hex');
  const file = join(tmpdir(), `bsa-e2e-${Date.now()}.png`);
  writeFileSync(file, png);
  const before = page.context().pages().length;
  const url = page.url();
  const box = await cockpit().locator('.term:not([hidden]) .xterm-screen').boundingBox();
  if (!box) throw new Error('no terminal on screen');
  const at = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  // A real drag with a file from outside the browser, over the DevTools protocol (a script cannot make a trusted drop).
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: [file], dragOperationsMask: 1 };
  await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at, data });
  await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...at, data });
  await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...at, data });
  await expect(cockpit().locator('#hint')).toContainText('Bild abgelegt', { timeout: 15_000 });
  // The test's command line runs over pipes and shows a line once it ends (Ctrl+J, see v-cockpit-einfuegen).
  await cockpit().locator('.term:not([hidden]) .xterm').click();
  await page.keyboard.press('Control+J');
  await expect(term()).toContainText(/bilder[\\/]bsa-e2e-\d+-\d{8}-\d{6}-[0-9a-f]{6}\.png"/, { timeout: 10_000 });
  expect(page.context().pages().length).toBe(before);
  expect(page.url()).toBe(url);
  // 7.4.4: the first click asks, the second ends the session.
  await cockpit().getByRole('button', { name: 'Terminal 1 beenden' }).click();
  await expect(cockpit().getByRole('button', { name: 'Terminal 1 beenden' })).toHaveText('Wirklich beenden?');
  // A quick double click does not count as the second click (security review 7.4.4).
  await new Promise((r) => setTimeout(r, 350));
  await cockpit().getByRole('button', { name: 'Terminal 1 beenden' }).click();
  await expect(cockpit().locator('.tabbtn')).toHaveCount(0);
  expect(realErrors()).toEqual([]);
});
