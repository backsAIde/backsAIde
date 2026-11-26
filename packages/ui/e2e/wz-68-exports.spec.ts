import { createHash } from 'node:crypto';
import { expect, test, type Browser, type Download, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { Client, must, totp } from './harness.js';
import { freshOwnerCode, login, state, watchConsole } from './util.js';

/**
 * 6.8 exports in the browser: the "Exportieren" dialog of a note (Markdown, text, HTML, Word), the export menu of an
 * Ansicht (CSV, Excel, Markdown, JSON, HTML, .base), a folder from the file explorer, the vault's "Umzug in anderes
 * Programm" in the settings, and the same for a member who may not read a folder: nothing hidden in any file. Own vault
 * "Exporte"; test data only.
 */

test.describe.configure({ mode: 'serial' });

let page: Page;
let errors: string[] = [];
let vault = '';
let erikaSid = '';

const base = (): string => state().base;
const api = async (p: Page, method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown) => {
  const r = await p.request.fetch(`${base()}${path}`, { method, headers: { origin: base(), 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  return { status: r.status(), body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
};
const put = (path: string, content: string) => api(page, 'PUT', `/v3/vaults/${vault}/notes`, { path, content, baseRev: null });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const SECRET_PNG = Buffer.concat([PNG, Buffer.from('GEHEIMBILD')]);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

async function got(d: Download): Promise<{ name: string; bytes: Buffer }> {
  const chunks = (await (await d.createReadStream()).toArray()) as Buffer[];
  return { name: d.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

async function openNote(p: Page, name: string): Promise<void> {
  await p.keyboard.press('Control+o');
  await p.getByRole('combobox', { name: 'Schnellwechsler' }).fill(name);
  await p.keyboard.press('Enter');
  await expect(p.locator('.group.on .inline-title')).toHaveText(name);
}

async function command(p: Page, name: string): Promise<void> {
  await p.locator('body').press('Control+p');
  await p.getByRole('combobox', { name: 'Befehle' }).fill(name);
  await p.keyboard.press('Enter');
}

const everything = (zip: Buffer): string => Object.entries(unzipSync(new Uint8Array(zip))).map(([k, v]) => `${k}\n${Buffer.from(v).toString('latin1')}`).join('\n');

test.beforeAll(async ({ browser }) => {
  test.setTimeout(150_000);
  page = await browser.newPage({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  errors = watchConsole(page);
  const s = state();
  for (let attempt = 0; ; attempt++) {
    try {
      await login(page, s.ownerToken, await freshOwnerCode());
      break;
    } catch (e) {
      if (attempt >= 2) throw e;
      await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
    }
  }
  vault = String(((await api(page, 'POST', '/v3/vaults', { name: 'Exporte' })).body.vault as { id: string }).id);
  for (const [name, data, folder] of [['bild.png', PNG, 'Projekt'], ['geheim.png', SECRET_PNG, 'Geheim']] as const) {
    const up = await page.request.fetch(`${base()}/v3/vaults/${vault}/files/${sha(data)}?folder=${encodeURIComponent(folder)}`, { method: 'PUT', headers: { origin: base(), 'x-file-name': name }, data });
    expect(up.status()).toBe(200);
  }
  await put('Projekt/Bericht.md', `---\nstatus: offen\ntags: [bericht]\n---\n# Bericht\n\nText mit **fett**, [[Lohn]] und [[Fehlt]].\n\n![[Anhang]]\n\n![Bild](bsa:${sha(PNG)})\n\n- [x] erledigt\n- [ ] offen\n`);
  await put('Projekt/Anhang.md', 'Eingebetteter Absatz.\n');
  await put('2026-11-19.md', '- Tag\n');
  await put('Liste.base', 'views:\n  - type: table\n    name: Liste\n    order: [file.name, status]\n');
  await put('Geheim/Lohn.md', `---\nstatus: STRENG-GEHEIM\n---\nSTRENG-GEHEIM ![[geheim.png]]\n`);
  // Erika edits the vault but may not see the folder "Geheim".
  const made = (await api(page, 'POST', '/v3/users', { name: 'Erika Export', role: 'member' })).body as { id: string; pairing: { code: string } };
  must({ status: (await api(page, 'PUT', `/v3/vaults/${vault}/members/${made.id}`, { role: 'editor' })).status, body: {} }, 'member');
  must({ status: (await api(page, 'PUT', `/v3/vaults/${vault}/rules`, { userId: made.id, folder: 'Geheim', role: 'none' })).status, body: {} }, 'rule');
  const paired = must(await new Client(s.base, null, '').call<{ token: string }>('POST', '/v2/pair', { code: made.pairing.code, label: 'Erika Laptop' }), 'pair');
  const pc = new Client(s.base, paired.token, 'e2e9'.repeat(8));
  const pb = must(await pc.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'mfa');
  const pa = must(await pc.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(pb.secret) }), 'mfa on');
  const web = new Client(s.base, null, '');
  must(await web.call('POST', '/v2/session', { token: paired.token, code: pa.backup[0] }), 'erika session');
  erikaSid = /bsa_session=([^;]+)/.exec(web.cookie)?.[1] ?? '';
  const settings = (await api(page, 'GET', '/v2/settings')).body;
  must({ status: (await api(page, 'PUT', '/v2/settings', { ...settings, lastVault: vault })).status, body: {} }, 'settings');
  await page.reload();
  await page.getByLabel('Tresor wählen').selectOption(vault);
  await expect(page.locator('.ws-main .tabbar').first()).toBeVisible();
});

test.afterAll(async () => {
  await page.close();
});

test('note: the export dialog saves Markdown, text, HTML and Word', async () => {
  await openNote(page, 'Bericht');
  const save = async (format: string): Promise<{ name: string; bytes: Buffer }> => {
    await command(page, 'Notiz exportieren');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('„Bericht“ exportieren');
    const [d] = await Promise.all([page.waitForEvent('download'), dialog.locator(`[data-export-format="${format}"]`).click()]);
    return got(d);
  };
  const md = await save('md');
  expect(md.name).toBe('Bericht.md');
  expect(md.bytes.toString()).toContain('[[Lohn]]');
  const txt = await save('txt');
  expect(txt.name).toBe('Bericht.txt');
  expect(txt.bytes.toString()).toMatch(/^Bericht\n\nText mit fett, Lohn und Fehlt\.\n\nEingebetteter Absatz\./);
  const html = await save('html');
  const h = html.bytes.toString();
  expect(h).toContain('Content-Security-Policy');
  expect(h).toContain('src="data:image/png;base64,');
  expect(h).not.toContain('/v3/');
  const docx = await save('docx');
  expect(docx.name).toBe('Bericht.docx');
  const parts = unzipSync(new Uint8Array(docx.bytes));
  expect(strFromU8(parts['word/document.xml']!)).toContain('Eingebetteter Absatz.');
  expect(Object.keys(parts)).toContain('word/media/image1.png');
  expect(errors).toEqual([]);
});

test('Ansicht: the export menu saves CSV, Excel, Markdown, JSON, HTML and the .base file', async () => {
  await openNote(page, 'Liste.base');
  const view = page.locator('.group.on .base-view.full');
  await expect(view.locator('[data-total]')).toBeVisible();
  const save = async (format: string): Promise<{ name: string; bytes: Buffer }> => {
    await view.locator('[data-view-export-menu]').click();
    const [d] = await Promise.all([page.waitForEvent('download'), view.locator(`[data-view-export="${format}"]`).click()]);
    return got(d);
  };
  expect((await save('csv')).bytes.toString()).toMatch(/^file name,status\r\n/);
  const x = await save('xlsx');
  expect(x.name).toBe('Liste.xlsx');
  expect(strFromU8(unzipSync(new Uint8Array(x.bytes))['xl/worksheets/sheet1.xml']!)).toContain('Bericht.md');
  expect((await save('markdown')).bytes.toString()).toContain('| file name | status |');
  expect(JSON.parse((await save('json')).bytes.toString()).columns).toEqual(['file name', 'status']);
  expect((await save('html')).bytes.toString()).toContain('<table class="bsa-table">');
  expect((await save('base')).bytes.toString()).toContain('order: [file.name, status]');
  expect(errors).toEqual([]);
});

test('folder from the file explorer and the vault\'s Umzug in the settings', async () => {
  // 7.4.4: Shift+right-click exports; a plain right-click keeps the browser's menu.
  await page.getByRole('treeitem', { name: 'Projekt' }).click({ button: 'right', modifiers: ['Shift'] });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Ordner „Projekt“ exportieren');
  const [d] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-export-format="obsidian"]').click()]);
  const zip = await got(d);
  expect(zip.name).toMatch(/^backsAIde-obsidian-Exporte-Projekt-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(Object.keys(unzipSync(new Uint8Array(zip.bytes))).sort()).toEqual(['Anhänge/bild.png', 'LIES-MICH.txt', 'Projekt/Anhang.md', 'Projekt/Bericht.md']);
  await page.getByRole('button', { name: /Menü/ }).click();
  await page.getByRole('menuitem', { name: 'Einstellungen' }).click();
  await page.getByRole('tab', { name: 'Tresor' }).click();
  await expect(page.locator('[data-umzug]')).toContainText('Umzug in anderes Programm');
  await page.locator('[data-umzug-target]').selectOption('logseq');
  const [u] = await Promise.all([page.waitForEvent('download'), page.locator('[data-umzug-run]').click()]);
  const logseq = Object.keys(unzipSync(new Uint8Array((await got(u)).bytes)));
  expect(logseq).toContain('journals/2026_11_19.md');
  expect(logseq).toContain('pages/Bericht.md');
  expect(logseq).toContain('assets/bild.png');
  await expect(page.locator('[data-umzug] [role="status"]')).toHaveText('Der Download hat begonnen.');
  expect(errors).toEqual([]);
});

async function asErika(browser: Browser): Promise<{ page: Page; errors: string[]; close(): Promise<void> }> {
  const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  await ctx.addCookies([{ name: 'bsa_session', value: erikaSid, url: base(), httpOnly: true, sameSite: 'Strict' }]);
  const p = await ctx.newPage();
  const errs = watchConsole(p);
  await p.goto(base());
  await expect(p.locator('.ws')).toBeVisible();
  await p.getByLabel('Tresor wählen').selectOption(vault);
  return { page: p, errors: errs, close: () => ctx.close() };
}

test('a member without the folder "Geheim": every export path leaves it out, hidden links look like missing ones', async ({ browser }) => {
  const e = await asErika(browser);
  const p = e.page;
  for (const target of ['markdown', 'obsidian', 'logseq', 'notion', 'joplin', 'enex']) {
    await p.locator('[data-export-folder]').click();
    const dialog = p.getByRole('dialog');
    const [d] = await Promise.all([p.waitForEvent('download'), dialog.locator(`[data-export-format="${target}"]`).click()]);
    const file = await got(d);
    const all = target === 'enex' ? file.bytes.toString('utf8') : everything(file.bytes);
    for (const secret of ['STRENG-GEHEIM', 'GEHEIMBILD', 'geheim.png', 'Lohn.md']) expect(all, `${target}: ${secret}`).not.toContain(secret);
  }
  await openNote(p, 'Bericht');
  await command(p, 'Notiz exportieren');
  const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('dialog').locator('[data-export-format="html"]').click()]);
  const html = (await got(d)).bytes.toString();
  const link = (name: string): string => (html.match(new RegExp(`<a class="internal unresolved"[^>]*>${name}</a>`)) ?? [''])[0].replace(name, 'X');
  expect(link('Lohn')).not.toBe('');
  expect(link('Lohn')).toBe(link('Fehlt'));
  // A folder she may not read answers like a missing one; the page says so instead of saving a broken file.
  const check = await p.request.get(`${base()}/v3/vaults/${vault}/export?folder=Geheim&as=check`);
  expect(check.status()).toBe(404);
  expect(e.errors).toEqual([]);
  await e.close();
});
