import { devices, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { Client, must, totp } from './harness.js';
import { freshOwnerCode, login, serverNote, state, watchConsole } from './util.js';

/**
 * 7.1 speech: the device's dictation reaches the editor cleanly, and reading aloud uses only voices on the device.
 * Dictation tools write like this: Wispr Flow pastes (Ctrl+V), Windows voice typing and Gboard compose through the input
 * method (here Chromium's own IME input over the DevTools protocol: `Input.imeSetComposition`, `Input.insertText`).
 * Reading aloud is checked with a stand-in for `speechSynthesis` that records what would be spoken. Test data only.
 */

test.describe.configure({ mode: 'serial' });

let codes: string[] = [];
let token = '';
let vault = '';
const base = (): string => state().base;

test.beforeAll(async ({ browser }) => {
  const s = state();
  const ctx = await browser.newContext({ locale: 'de-DE' });
  const page = await ctx.newPage();
  await login(page, s.ownerToken, await freshOwnerCode());
  const made = await page.request.fetch(`${base()}/v3/users`, { method: 'POST', headers: { origin: base(), 'content-type': 'application/json' }, data: JSON.stringify({ name: 'Sina Sprache', role: 'member' }) });
  const m = (await made.json()) as { id: string; pairing: { code: string } };
  await ctx.close();
  token = must(await new Client(base(), null, '').call<{ token: string }>('POST', '/v2/pair', { code: m.pairing.code, label: 'Sina Laptop' }), 'pair').token;
  const pc = new Client(base(), token, 'e2e9'.repeat(8));
  const pb = must(await pc.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'mfa');
  codes = must(await pc.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(pb.secret) }), 'mfa on').backup;
  const api = new Client(base(), null, '');
  must(await api.call('POST', '/v2/session', { token, code: codes[0] }), 'session');
  vault = must(await api.call<{ vaults: { id: string; kind: string }[] }>('GET', '/v3/me'), 'me').vaults.find((v) => v.kind === 'personal')?.id ?? '';
  for (const [path, content] of [
    ['Diktat.md', '# Diktat\n\nDas ist **fett** davor.\n'],
    ['Handy.md', '- Einkauf\n'],
    ['Vorlesen.md', '---\ntags: [geheim]\n---\n# Kapitel\n\nDas ist **wichtig** und steht in [[Plan|meinem Plan]].\nMehr unter https://example.com/x\n\n```js\nconst geheim = 1;\n```\n'],
  ]) must(await api.call('PUT', `/v3/vaults/${vault}/notes`, { path, content, baseRev: null }), path);
});

async function open(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Control+o');
  await page.getByRole('combobox', { name: 'Schnellwechsler' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(page.locator('.inline-title')).toHaveText(name);
}

async function endOfNote(page: Page): Promise<void> {
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
}

async function saved(page: Page, path: string, want: string): Promise<void> {
  await expect.poll(async () => (await serverNote(page, vault, path)).content, { timeout: 10_000 }).toBe(want);
}

async function signedIn(browser: Browser, code: string, opts: Parameters<Browser['newContext']>[0] = {}): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext({ locale: 'de-DE', ...opts });
  const page = await ctx.newPage();
  const errors = watchConsole(page);
  await login(page, token, code);
  return { ctx, page, errors };
}

test('Wispr Flow (paste) and Windows voice typing (input method) write into the editor exactly once', async ({ browser }) => {
  const { ctx, page, errors } = await signedIn(browser, codes[1] ?? '', { permissions: ['clipboard-read', 'clipboard-write'] });
  await open(page, 'Diktat');
  await endOfNote(page);
  // Wispr Flow: the recognised text on the clipboard, then Ctrl+V.
  const spoken = 'Größere Übungen für Ärzte, Öl und Straße. Fragezeichen? „Zitat“ – Ende!';
  await page.evaluate((t) => navigator.clipboard.writeText(t), spoken);
  await page.keyboard.press('Control+v');
  await saved(page, 'Diktat.md', `# Diktat\n\nDas ist **fett** davor.\n${spoken}`);
  // Windows voice typing: the words grow in a composition, then the result is committed.
  const cdp = await ctx.newCDPSession(page);
  await page.keyboard.press('Enter');
  for (const part of ['Neue', 'Neue Zeile', 'Neue Zeile mit', 'Neue Zeile mit Diktat']) {
    await cdp.send('Input.imeSetComposition', { text: part, selectionStart: part.length, selectionEnd: part.length });
  }
  await cdp.send('Input.insertText', { text: 'Neue Zeile mit Diktat.' });
  // Right after bold text on the same line (live preview hides the marks off the cursor line).
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await cdp.send('Input.imeSetComposition', { text: ' und', selectionStart: 4, selectionEnd: 4 });
  await cdp.send('Input.insertText', { text: ' und danach' });
  await saved(page, 'Diktat.md', `# Diktat\n\nDas ist **fett** davor. und danach\n${spoken}\nNeue Zeile mit Diktat.`);
  expect(errors).toEqual([]);
  await ctx.close();
});

test('Android (Gboard voice typing): word by word in a composition, on a phone-sized touch page', async ({ browser }) => {
  const { ctx, page, errors } = await signedIn(browser, codes[2] ?? '', { ...devices['Pixel 7'] });
  await open(page, 'Handy');
  await page.locator('.cm-content').tap();
  await page.keyboard.press('Control+End');
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Input.insertText', { text: '- ' });
  for (const word of ['Milch', 'und', 'Brot']) {
    for (let i = 1; i <= word.length; i++) await cdp.send('Input.imeSetComposition', { text: word.slice(0, i), selectionStart: i, selectionEnd: i });
    await cdp.send('Input.insertText', { text: `${word} ` });
  }
  await saved(page, 'Handy.md', '- Einkauf\n- Milch und Brot ');
  expect(errors).toEqual([]);
  await ctx.close();
});

/** Records what would be spoken; `online` voices only when asked (like Chrome's Google voices). */
const speechStub = (onlyOnline: boolean): string => `(() => {
  const said = []; window.__said = said; window.__cancelled = 0;
  const voices = [
    { name: 'Google Deutsch', lang: 'de-DE', localService: false, default: false, voiceURI: 'g' },
    ${onlyOnline ? '' : "{ name: 'Microsoft Hedda', lang: 'de-DE', localService: true, default: false, voiceURI: 'h' },"}
    { name: 'Microsoft Zira', lang: 'en-US', localService: true, default: true, voiceURI: 'z' },
  ];
  class U { constructor(t) { this.text = t; this.voice = null; this.lang = ''; this.onend = null; } }
  window.SpeechSynthesisUtterance = U;
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
    getVoices: () => voices,
    speak: (u) => said.push({ text: u.text, voice: u.voice && u.voice.name, lang: u.lang }),
    cancel: () => { window.__cancelled++; },
    addEventListener() {}, removeEventListener() {},
  } });
})()`;

test('reading aloud: plain sentences with a voice on the device; stop; no device voice, no reading', async ({ browser }) => {
  const { ctx, page, errors } = await signedIn(browser, codes[3] ?? '');
  await page.addInitScript(speechStub(false));
  await page.reload();
  await expect(page.locator('.ws')).toBeVisible();
  await open(page, 'Vorlesen');
  await page.keyboard.press('Control+p');
  await page.getByRole('combobox', { name: 'Befehle' }).fill('Vorlesen (Auswahl');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __said: unknown[] }).__said.length)).toBeGreaterThan(0);
  const said = await page.evaluate(() => (window as unknown as { __said: { text: string; voice: string }[] }).__said);
  const all = said.map((s) => s.text).join(' ');
  expect(said.every((s) => s.voice === 'Microsoft Hedda')).toBe(true);
  expect(all).toContain('Kapitel.');
  expect(all).toContain('Das ist wichtig und steht in meinem Plan.');
  for (const bad of ['geheim', '**', '[[', 'https', 'const']) expect(all).not.toContain(bad);
  await page.keyboard.press('Control+p');
  await page.getByRole('combobox', { name: 'Befehle' }).fill('Vorlesen stoppen');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => (window as unknown as { __cancelled: number }).__cancelled)).toBeGreaterThan(0);
  // Only online voices (would send the text away): nothing is spoken, the page says why.
  await page.addInitScript(speechStub(true));
  await page.reload();
  await expect(page.locator('.ws')).toBeVisible();
  await open(page, 'Vorlesen');
  await page.getByRole('button', { name: 'Vorlesen', exact: true }).click();
  await expect(page.getByText('keine deutsche Vorlesestimme installiert')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __said: unknown[] }).__said.length)).toBe(0);
  expect(errors).toEqual([]);
  await ctx.close();
});
