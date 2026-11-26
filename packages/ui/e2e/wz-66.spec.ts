import { expect, test, type Browser, type Page } from '@playwright/test';
import { FakeNative } from './fake-native.js';
import { Client, must, totp } from './harness.js';
import { login, state, watchConsole } from './util.js';

/**
 * 6.6 in the browser: templates with the safe Templater subset and a prompt dialog, daily notes created once by two
 * pages at the same moment, the calendar, slash commands, QuickAdd capture, unique notes, direct links (no change
 * without a confirmation, nothing without a session) and the Android share target in the app stand-in. Own vault
 * "Ablauf"; test data only.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
let vault = '';
const VAULT = 'Ablauf';
const pad = (n: number): string => String(n).padStart(2, '0');
const ymd = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = ymd(new Date());

const base = (): string => state().base;
const api = async (p: Page, method: 'GET' | 'PUT' | 'POST' | 'DELETE', path: string, body?: unknown) => {
  const r = await p.request.fetch(`${base()}${path}`, { method, headers: { origin: base(), 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  return { status: r.status(), body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};
const note = async (path: string): Promise<{ status: number; content: string }> => {
  const r = await api(page, 'GET', `/v3/vaults/${vault}/note?path=${encodeURIComponent(path)}`);
  return { status: r.status, content: String(r.body.content ?? '') };
};
const put = (path: string, content: string) => api(page, 'PUT', `/v3/vaults/${vault}/notes`, { path, content, baseRev: null });
const notesNamed = async (rx: RegExp): Promise<string[]> => ((await api(page, 'GET', `/v3/vaults/${vault}/notes`)).body.notes as { path: string }[]).map((n) => n.path).filter((p) => rx.test(p));

async function command(p: Page, name: string): Promise<void> {
  await p.locator('body').press('Control+p');
  await p.getByPlaceholder('Befehl suchen …').fill(name);
  await p.keyboard.press('Enter');
}

async function openVault(p: Page): Promise<void> {
  await p.getByLabel('Tresor wählen').selectOption(vault);
  await expect(p.locator('.ws-main .tabbar').first()).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  errors = watchConsole(page);
  const s = state();
  await login(page, s.ownerToken, s.ownerCodes[4] ?? '');
  vault = String(((await api(page, 'POST', '/v3/vaults', { name: VAULT })).body.vault as { id: string }).id);
  await put('Vorlagen/Tag.md', '---\nstatus: offen\ntags:\n  - journal\n---\n# {{title}}\nDatum: {{date:DD.MM.YYYY}}\nMorgen: <% tp.date.now("YYYY-MM-DD", 1) %>\n');
  await put('Vorlagen/Besprechung.md', '---\nart: besprechung\n---\n## Besprechung mit <% tp.system.prompt("Mit wem?") %>\n<%* globalThis.__bsaPwned = 1 %>\n<% tp.file.title %>\n');
  await put('Ziel.md', '---\ntags:\n  - alt\n---\nErste Zeile\n');
  await put('Eingang.md', '# Eingang\n\n## Neu\n- alt\n');
  // Settings of this vault (on the server, as the page keeps them).
  const settings = (await api(page, 'GET', '/v2/settings')).body;
  const vaults = (settings.vaults ?? {}) as Record<string, unknown>;
  vaults[vault] = {
    defaultMode: 'source', newNoteFolder: '', readableWidth: true, spellcheck: false, showProperties: true,
    flows: {
      templates: { folder: 'Vorlagen', dateFormat: 'YYYY-MM-DD', timeFormat: 'HH:mm', templater: true },
      daily: { format: 'YYYY-MM-DD', folder: 'Journal', template: 'Vorlagen/Tag', openOnStart: false },
      weekly: { format: 'gggg-[W]ww', folder: '', template: '', enabled: false },
      unique: { format: 'YYYYMMDDHHmm', folder: 'Zettel', template: '' },
      calendar: { weekStart: 'monday', confirmCreate: true, weekNumbers: true },
      choices: [{ id: 'inbox', name: 'Eingang', kind: 'capture', target: 'Eingang', format: '- {{DATE:YYYY}} {{VALUE}}', position: 'after', after: '## Neu', task: true, template: '', fileName: '', folder: '' }],
    },
  };
  must({ status: (await api(page, 'PUT', '/v2/settings', { ...settings, vaults, lastVault: vault })).status, body: {} }, 'settings');
  await page.reload();
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
  await openVault(page);
});

test.afterAll(async () => {
  await page.close();
});

test('templates: insert with properties merged, a prompt dialog, script commands left as text, nothing runs', async () => {
  await page.getByRole('treeitem', { name: 'Ziel' }).click();
  await expect(page.locator('.cm-content')).toBeVisible();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await command(page, 'Vorlage einfügen');
  await page.getByPlaceholder('Vorlage suchen …').fill('Bespr');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Mit wem?' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Mit wem?' }).fill('Erika {{date}} <% tp.file.title %>');
  await page.keyboard.press('Enter');
  await expect(page.locator('.banner').filter({ hasText: 'Skript-Befehle' })).toBeVisible();
  await expect.poll(async () => (await note('Ziel.md')).content, { timeout: 10_000 }).toContain('## Besprechung mit');
  const text = (await note('Ziel.md')).content;
  // Properties merged into the note's block (lists joined), the body at the cursor, the answer as plain text.
  expect(text).toMatch(/^---\ntags:\n {2}- alt\nart: besprechung\n---\nErste Zeile\n/);
  expect(text).toContain('## Besprechung mit Erika {{date}} <% tp.file.title %>\n<%* globalThis.__bsaPwned = 1 %>\nZiel\n');
  expect(await page.evaluate(() => (globalThis as Record<string, unknown>).__bsaPwned)).toBeUndefined();
});

test('daily note: two pages open today\'s note at the same moment, exactly one note with the template', async ({ browser }) => {
  const cookies = await page.context().cookies();
  const other = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await other.addCookies(cookies);
  const p2 = await other.newPage();
  await p2.goto(base());
  await expect(p2.locator('.ws-main .tabbar').first()).toBeVisible();
  if ((await p2.getByLabel('Tresor wählen').inputValue()) !== vault) await openVault(p2);
  await Promise.all([command(page, 'Tagesnotiz von heute öffnen'), command(p2, 'Tagesnotiz von heute öffnen')]);
  for (const p of [page, p2]) await expect(p.locator('.inline-title')).toHaveText(today);
  const daily = await notesNamed(/^Journal\//i);
  expect(daily).toEqual([`Journal/${today}.md`]);
  const d = new Date();
  const tomorrow = ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
  const content = (await note(`Journal/${today}.md`)).content;
  expect(content).toBe(`---\nstatus: offen\ntags:\n  - journal\n---\n# ${today}\nDatum: ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}\nMorgen: ${tomorrow}\n`);
  await other.close();
});

test('calendar: dot on today, a click on another day asks first and then creates that daily note', async () => {
  await command(page, 'Kalender zeigen');
  const cal = page.locator('.calendar');
  await expect(cal).toBeVisible();
  await expect(cal.locator('.cal-day.today .dots')).toHaveText(/•/);
  // A day without a note: the first day of the shown month that is not today.
  const d = new Date();
  const other = d.getDate() === 1 ? 2 : 1;
  const otherYmd = ymd(new Date(d.getFullYear(), d.getMonth(), other));
  await cal.locator('.cal-day:not(.other) button').filter({ hasText: new RegExp(`^${other}`) }).first().click();
  await expect(page.getByText(`Notiz „${otherYmd}“ anlegen?`)).toBeVisible();
  expect((await note(`Journal/${otherYmd}.md`)).status).toBe(404);
  await page.getByRole('button', { name: 'Anlegen' }).click();
  await expect(page.locator('.inline-title')).toHaveText(otherYmd);
  expect((await note(`Journal/${otherYmd}.md`)).status).toBe(200);
});

test('slash command in the editor: "/" opens the commands, Enter runs one and the typed text goes', async () => {
  await page.getByRole('treeitem', { name: 'Ziel' }).click();
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\nHeute ist /datumein', { delay: 10 });
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('Aktuelles Datum einfügen');
  // CodeMirror ignores Enter for 75 ms after the list changed (interactionDelay), as a person would not press it sooner.
  await page.waitForTimeout(200);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await note('Ziel.md')).content, { timeout: 10_000 }).toContain(`Heute ist ${today}`);
  expect((await note('Ziel.md')).content).not.toContain('/datum');
});

test('QuickAdd capture and unique note', async () => {
  await command(page, 'QuickAdd: Eingang');
  await page.getByRole('textbox', { name: 'Text', exact: true }).fill('Milch kaufen');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect.poll(async () => (await note('Eingang.md')).content).toBe(`# Eingang\n\n## Neu\n- alt\n- [ ] ${new Date().getFullYear()} Milch kaufen\n`);
  await command(page, 'Neue eindeutige Notiz');
  await expect(page.locator('.inline-title')).toHaveText(/^\d{12}$/);
  expect(await notesNamed(/^Zettel\/\d{12}\.md$/)).toHaveLength(1);
});

test('direct links: /new waits for a confirmation, GET alone changes nothing, /open opens at once', async ({ browser }) => {
  const link = `${base()}/new?vault=${encodeURIComponent(VAULT)}&file=Per%20Link&content=${encodeURIComponent('Hallo aus dem Link')}`;
  // The address alone (a GET, also by any other site) writes nothing.
  const raw = await page.request.get(link);
  expect(raw.status()).toBe(200);
  expect((await note('Per Link.md')).status).toBe(404);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Direktlink bestätigen' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');
  expect((await note('Per Link.md')).status).toBe(404);
  await page.getByRole('button', { name: 'Ausführen' }).click();
  await expect(page.locator('.inline-title')).toHaveText('Per Link');
  expect((await note('Per Link.md')).content).toBe('Hallo aus dem Link');
  // Cancelled: nothing happens. Append to the daily note under a heading after confirming.
  await page.goto(`${base()}/new?vault=${VAULT}&file=Nie&content=x`);
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  expect((await note('Nie.md')).status).toBe(404);
  // Review 6.6c (R66C-5): the dialog shows the whole text and its length, also behind a long run of spaces.
  const long = `Einkauf${' '.repeat(2500)}VERSTECKT-ENDE`;
  await page.goto(`${base()}/new?vault=${VAULT}&file=Lang&content=${encodeURIComponent(long)}`);
  await expect(page.locator('pre.link-content')).toContainText('VERSTECKT-ENDE');
  await expect(page.locator('.link-count')).toContainText(`${long.length} Zeichen werden geschrieben`);
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  expect((await note('Lang.md')).status).toBe(404);
  await page.goto(`${base()}/daily?vault=${VAULT}&append=true&heading=Log&content=${encodeURIComponent('Anruf Sam')}`);
  await page.getByRole('button', { name: 'Ausführen' }).click();
  await expect.poll(async () => (await note(`Journal/${today}.md`)).content).toContain('## Log\nAnruf Sam\n');
  await page.goto(`${base()}/open?vault=${VAULT}&file=Eingang`);
  await expect(page.locator('.inline-title')).toHaveText('Eingang');
  // Without a session: the sign-in, nothing written.
  const stranger = await browser.newPage();
  await stranger.goto(`${base()}/new?vault=${VAULT}&file=Fremd&content=x`);
  await expect(stranger.getByRole('button', { name: 'Weiter', exact: true })).toBeVisible();
  await stranger.close();
  expect((await note('Fremd.md')).status).toBe(404);
  // A cross-site POST cannot create either (the server's same-origin rule for cookie requests).
  const cross = await page.request.fetch(`${base()}/v3/vaults/${vault}/notes/ensure`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, data: JSON.stringify({ path: 'Fremd.md', content: 'x' }) });
  expect(cross.status()).toBe(403);
  expect((await note('Fremd.md')).status).toBe(404);
  expect(errors.filter((e) => !/403 POST \/v3\/vaults\/[0-9a-f]+\/notes\/ensure/.test(e))).toEqual([]);
});

/** A picture (1×1 PNG) for the share test. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function appPage(browser: Browser, fake: FakeNative): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 860 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage();
  await fake.attach(p);
  await p.goto(base());
  return p;
}

test('Android share: text and a picture into the chosen vault through the app; offline keeps it', async ({ browser }) => {
  const s = state();
  const owner = new Client(s.base, null, '');
  must(await owner.call('POST', '/v2/session', { token: s.ownerToken, code: s.ownerCodes[5] }), 'owner session');
  const appToken = must(await owner.call<{ token: string }>('POST', '/v2/tokens', { label: 'Teilen' }), 'app key').token;
  const fake = new FakeNative('c0d1'.repeat(8));
  // Sign in through the app's native side (key, then a code from the authenticator).
  let p = await appPage(browser, fake);
  await p.getByLabel('Serveradresse').fill(s.base);
  await p.getByLabel('Zugangsschlüssel').fill(appToken);
  await p.getByRole('button', { name: 'Öffnen' }).click();
  await expect(p.getByLabel('Code aus der Authenticator-App')).toBeVisible();
  await p.getByLabel('Code aus der Authenticator-App').fill(totp(s.ownerSecret, 1)); // the next step: the current one may be spent by the setup (one use per code)
  await p.getByRole('button', { name: 'Öffnen' }).click();
  await expect(p.locator('.ws')).toBeVisible();
  await p.context().close();
  fake.share = { kind: 'share', subject: 'Ein Artikel', text: 'https://example.org/artikel', images: [{ name: 'Foto.png', mime: 'image/png', bytes: PNG }], v: 'aaaaaaaaaaaaaaaa' };
  // Offline: the dialog comes from the app's offline copy, saving keeps the share (pictures need the server).
  fake.offline = true;
  p = await appPage(browser, fake);
  await expect(p.getByRole('heading', { name: 'Geteilt: in backsAIde speichern' })).toBeVisible({ timeout: 15_000 });
  await p.getByRole('button', { name: 'Speichern' }).click();
  await expect(p.locator('.banner').filter({ hasText: 'Bilder brauchen eine Verbindung' })).toBeVisible();
  expect(fake.share).not.toBeNull();
  await p.context().close();
  // Online: the vault is chosen in the dialog, a new note with the text and the picture.
  fake.offline = false;
  p = await appPage(browser, fake);
  await expect(p.getByRole('heading', { name: 'Geteilt: in backsAIde speichern' })).toBeVisible({ timeout: 15_000 });
  await expect(p.getByRole('textbox', { name: 'Text', exact: true })).toHaveValue('Ein Artikel\n\nhttps://example.org/artikel');
  await p.getByLabel('Tresor', { exact: true }).selectOption(vault);
  await expect(p.getByRole('heading', { name: 'Geteilt: in backsAIde speichern' })).toBeVisible();
  await p.getByLabel('Ziel', { exact: true }).selectOption('new');
  await p.getByLabel('Name (leer: Datum und Uhrzeit)').fill('Geteilter Artikel');
  await p.getByRole('button', { name: 'Speichern' }).click();
  await expect(p.locator('.banner').filter({ hasText: 'Gespeichert in' })).toBeVisible();
  const saved = await note('Geteilter Artikel.md');
  expect(saved.content).toMatch(/^Ein Artikel\n\nhttps:\/\/example\.org\/artikel\n\n!\[Foto\.png\]\(bsa:[0-9a-f]{64}\)$/);
  expect(fake.share).toBeNull();
  // Review 6.6c (R66C-6): the page clears only the version it showed.
  expect(fake.clearedWith).toBe('aaaaaaaaaaaaaaaa');
  // Everything went through the native side with its key; the page never sent a request itself.
  expect(fake.sent.some((x) => x.startsWith(`PUT /v3/vaults/${vault}/files/`))).toBe(true);
  await p.context().close();
});
