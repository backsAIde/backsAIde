import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test } from '@playwright/test';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 7.4.4: copying marked text out of the Agenten-Cockpit terminal with a real Ctrl+C. A key press over the DevTools
 * protocol does not copy (no edit command), so this test presses the real keys through Windows and reads the clipboard. It takes the keyboard of the machine, so it runs only on request (BSA_E2E_REAL_KEYS=1, Windows,
 * visible browser) and sends keys only when this test's own browser window is in front (fixtures/real-copy.ps1 checks
 * the browser and a marker in the window title right before the key press).
 * The terminal is a Windows command prompt in the test server's unisolated mode (admin switch, tests only).
 */

test.skip(process.env.BSA_E2E_REAL_KEYS !== '1' || process.platform !== 'win32', 'real key presses only on request, on Windows');

const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../extensions/src/agenten-cockpit/manifest.json', import.meta.url)), 'utf8')) as { permissions: string[] };
const script = fileURLToPath(new URL('./fixtures/real-copy.ps1', import.meta.url));

function realCopy(marker: string, keys: '^c' | '^+c' = '^c'): string {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Marker', marker, '-Keys', keys], { encoding: 'utf8' }).trim();
    return out.startsWith('CLIP:') ? Buffer.from(out.slice(5), 'base64').toString('utf8') : out;
  } catch (e) {
    return String((e as { stdout?: string }).stdout ?? e).trim();
  }
}

test('a real Ctrl+C copies marked text out of the cockpit terminal', async () => {
  test.setTimeout(120_000);
  // Its own visible browser. The sandboxed cockpit frame runs in its own process, where an emulated scale factor does
  // not reach: give the screen's real scale (BSA_E2E_SCALE, e.g. 2 at 200 % in Windows), or the frame is laid out at
  // twice the width of its window and the buttons lie outside.
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: Number(process.env.BSA_E2E_SCALE ?? '1'), locale: 'de-DE' });
  const page = await context.newPage();
  const s = state();
  const errors = watchConsole(page);
  const api = async (method: 'GET' | 'PUT', path: string, body?: unknown) => {
    const r = await page.request.fetch(`${s.base}${path}`, { method, headers: { origin: s.base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
    expect(r.status(), `${method} ${path}`).toBeLessThan(300);
    return r.json().catch(() => ({})) as Promise<Record<string, unknown>>;
  };
  try {
    await login(page, s.ownerToken, await freshOwnerCode());
    const me = (await api('GET', '/v3/me')) as { user: { id: string } };
    await api('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
    await api('PUT', '/v3/admin/extensions/settings', { unisolated: true });
    await api('PUT', `/v3/vaults/${s.personalId}/extensions/restricted`, { on: false });
    await api('PUT', `/v3/vaults/${s.personalId}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
    // No Claude Code on the test machine: the cockpit starts empty, the test opens a command line.
    await api('PUT', `/v3/vaults/${s.personalId}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });

    await page.goto(`${s.base}/?fenster=agenten-cockpit/cockpit&tresor=${s.personalId}`);
    const frame = page.frameLocator('iframe').first();
    await frame.getByRole('button', { name: '+ Terminal' }).click();
    const term = frame.locator('.term:not([hidden]) .xterm-rows');
    await expect(term).toContainText('>', { timeout: 15_000 });
    await frame.locator('.term:not([hidden]) .xterm').click();
    // Typing reaches the command line at all.
    await page.keyboard.type('echo vorab-123');
    // The test server's command line runs over pipes (no console): a line ends with \n (Ctrl+J), not with Enter's \r.
    await page.keyboard.press('Control+J');
    await expect.poll(async () => ((await term.textContent()) ?? '').split('vorab-123').length - 1, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    const word = `kopie${randomBytes(4).toString('hex')}`;
    await page.keyboard.type(`echo ${word}`);
    await page.keyboard.press('Control+J');
    await expect.poll(async () => ((await term.textContent()) ?? '').split(word).length - 1, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    // Mark the word with a double click near the end of its last line (the output of echo; the test server's command
    // line indents it).
    const box = await frame.locator('.term:not([hidden]) .xterm-rows > div', { hasText: word }).last().locator('span').last().boundingBox({ timeout: 5_000 });
    expect(box).not.toBeNull();
    await page.mouse.dblclick(box!.x + box!.width - 15, box!.y + box!.height / 2);
    const marker = `bsa-e2e-${randomBytes(6).toString('hex')}`;
    await page.evaluate((m) => (document.title = `${document.title} ${m}`), marker);
    await page.bringToFront();
    expect(realCopy(marker).trim()).toBe(word);
    // 7.4.5: Ctrl+Shift+C is not checked: Chrome keeps it for its developer tools (real-key test 7.4.4, the page never
    // got the key), so the cockpit names Ctrl+C only.
    // The cockpit reads today's briefing note at start; the test server has none (a 404 of the extension call, as in
    // v-cockpit-abmeldung).
    expect(errors.filter((e) => !/^404 POST \/v3\/vaults\/[0-9a-f]+\/ext\/agenten-cockpit\/rpc$/.test(e))).toEqual([]);
  } finally {
    // Back as the other specs expect it, also when the test failed.
    await api('PUT', `/v3/vaults/${s.personalId}/extensions/agenten-cockpit`, { enabled: false }).catch(() => undefined);
    await api('PUT', '/v3/admin/extensions/settings', { unisolated: false }).catch(() => undefined);
    await api('PUT', `/v3/vaults/${s.personalId}/extensions/restricted`, { on: true }).catch(() => undefined);
    await browser.close();
    // The next spec signs in with the same TOTP step, and the server takes each code once: let the step move on.
    await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 1000));
  }
});
