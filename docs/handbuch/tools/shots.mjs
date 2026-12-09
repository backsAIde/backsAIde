// Takes the screenshots of the 8.2 handbooks from a fresh local test server (own data folder, example notes, test keys).
//   node --import tsx docs/handbuch/tools/shots.mjs [--lang de|en] [--only name,name]
// One pass per language: German UI -> bilder/v8-<name>.png, English UI -> bilder/en-v8-<name>.png (list: bilder/LISTE-8.2.md).
// Needs dist/backsaide-server.cjs (npm run build:ui && npm run build:server) and Playwright's Chromium (devDependency).
// Everything shown is made up here (shots-content.mjs): example notes, the people "Anna" and "Ben", the address
// notizen.meine-firma.de. The mail pictures use stand-in answers for /v3/me/mail (as the e2e test v-mail-8.1 does), so no
// mail server is reached.
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { EN, EN_SECURITY } from '../../../packages/ui/src/i18n-en.ts';
import { C } from './shots-content.mjs';

const OUT = 'docs/handbuch/bilder';
const arg = (k) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const LANGS = arg('--lang') ? [arg('--lang')] : ['de', 'en'];
const ONLY = arg('--only') ? new Set(arg('--only').split(',')) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(OUT, { recursive: true });

// ---- TOTP (RFC 6238) for the test server's second factor ----
const b32 = (s) => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let v = 0;
  const out = [];
  for (const ch of s.replace(/[\s=-]/g, '').toUpperCase()) {
    v = (v << 5) | A.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((v >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
};
const totpAt = (secret, step) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', b32(secret)).update(b).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
};
const usedStep = new Map();
/** A code no request has used yet (the server takes every 30-second step once per person). */
async function freshCode(secret) {
  for (;;) {
    const step = Math.floor(Date.now() / 30000);
    if ((usedStep.get(secret) ?? -1) < step && Date.now() % 30000 < 27000) {
      usedStep.set(secret, step);
      return totpAt(secret, step);
    }
    await sleep(1000);
  }
}

async function pass(lang, port) {
  const L = (de) => (lang === 'en' ? (EN[de] ?? EN_SECURITY[de] ?? de) : de);
  const c = C[lang];
  const BASE = `http://127.0.0.1:${port}`;
  const data = mkdtempSync(join(tmpdir(), 'bsa-hb-'));
  const backup = mkdtempSync(join(tmpdir(), 'bsa-hb-backup-'));
  const server = spawn(process.execPath, ['dist/backsaide-server.cjs', 'serve'], {
    env: { ...process.env, BSA_DATA: data, BSA_PORT: String(port), BSA_HOST: '127.0.0.1', BSA_UPDATE_CHECK: 'off', BSA_BACKUP_DIR: backup, BSA_SETUP_CODE_FILE: join(data, 'code.txt') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  // The browser language decides the format of date fields (the context locale alone left 12/26/2026 in German shots).
  const browser = await chromium.launch({ args: [`--lang=${lang === 'en' ? 'en-US' : 'de-DE'}`] });
  const made = [];
  const failed = [];
  const ctxs = [];
  const newCtx = async (opts = {}) => {
    const ctx = await browser.newContext({ locale: lang === 'en' ? 'en-US' : 'de-DE', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, ...opts });
    ctxs.push(ctx);
    return ctx;
  };
  const prefix = lang === 'en' ? 'en-v8-' : 'v8-';
  const want = (name) => !ONLY || ONLY.has(name);
  const shot = async (page, name, opts = {}) => {
    // 9.0.0: the test server warns about the machine it runs on (disk, wake from standby); the band is not part of the
    // picture. "Später" puts it away for this person until the content changes, as a reader would.
    const later = page.locator('.banner').getByRole('button', { name: L('Später'), exact: true });
    if (await later.isVisible().catch(() => false)) await later.click().catch(() => undefined);
    await sleep(opts.wait ?? 700);
    // No picture of a half-loaded screen: wait until every loading mark is gone (up to 10 s), else the step fails and
    // shows up in the list of failed pictures instead of landing in a handbook.
    const busy = page.locator('[aria-busy="true"]:visible, .loading:visible, .pw-loading:visible, .spinner:visible, .skeleton:visible');
    const until = Date.now() + 10000;
    while ((await busy.count().catch(() => 0)) > 0) {
      if (Date.now() > until) throw new Error(`${name}: screen still loading after 10 s`);
      await sleep(250);
    }
    const file = join(OUT, `${prefix}${name}.png`);
    // The test server's own address would show as 127.0.0.1:port; the pictures show the example address instead.
    await page.evaluate(() => {
      const re = /https?:\/\/(127\.0\.0\.1|localhost):\d+/g;
      const to = 'https://notizen.meine-firma.de';
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const v = n.nodeValue.replace(re, to);
        if (v !== n.nodeValue) n.nodeValue = v;
      }
      for (const i of document.querySelectorAll('input, textarea')) {
        const v = i.value.replace(re, to);
        if (v !== i.value) i.value = v;
      }
    }).catch(() => undefined);
    await page.screenshot({ path: file, ...(opts.clip ? { clip: opts.clip } : {}) });
    made.push(name);
    console.log(`[${lang}] shot ${name}`);
  };
  const step = async (name, fn) => {
    if (!want(name)) return;
    try {
      await fn();
    } catch (e) {
      failed.push(name);
      console.error(`[${lang}] FAILED ${name}: ${e instanceof Error ? e.message.split('\n').slice(0, 3).join(' | ') : e}`);
    }
  };

  try {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(`${BASE}/v2/health`)).ok) break;
      } catch {
        /* starting */
      }
      if (i > 150) throw new Error(`server did not start:\n${log}`);
      await sleep(100);
    }
    await sleep(300);
    const setupCode = readFileSync(join(data, 'code.txt'), 'utf8').trim();

    // ---- first start in the browser: the setup code ----
    {
      const ctx = await newCtx();
      const p = await ctx.newPage();
      await p.goto(BASE);
      await p.getByLabel('Einrichtungscode').waitFor();
      await step('einrichtung-code', () => shot(p, 'einrichtung-code'));
      await ctx.close();
    }
    const setup = await (await fetch(`${BASE}/v2/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: setupCode }) })).json();
    const ownerToken = setup.token;
    if (!ownerToken) throw new Error(`setup: ${JSON.stringify(setup)}`);

    // ---- the owner's browser ----
    const O = await newCtx();
    const call = async (ctx, method, path, body) => {
      const r = await ctx.request.fetch(BASE + path, { method, headers: { origin: BASE, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
      const text = await r.text();
      if (r.status() >= 300) throw new Error(`${method} ${path}: ${r.status()} ${text.slice(0, 200)}`);
      try {
        return text ? JSON.parse(text) : {};
      } catch {
        return { text };
      }
    };
    const api = (method, path, body) => call(O, method, path, body);
    // A request as a device with its key (the app, Claude): bearer and device id, as the clients send them.
    const bearer = async (token, method, path, body, device = '') => {
      const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...(device ? { 'x-device': device } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await r.text();
      if (r.status >= 300) throw new Error(`${method} ${path}: ${r.status} ${text.slice(0, 200)}`);
      try {
        return text ? JSON.parse(text) : {};
      } catch {
        return { text };
      }
    };
    await api('POST', '/v2/session', { token: ownerToken });
    await api('POST', '/v2/operator', { kind: 'person', ...c.operator, accepted: true, publish: false });
    try {
      await api('PUT', '/v2/settings', { language: lang });
    } catch (e) {
      console.log(`[${lang}] language before 2FA: ${e.message}`);
    }
    const page = await O.newPage();
    await page.goto(BASE);
    await page.getByRole('button', { name: L('Zwei-Faktor einrichten') }).first().click();
    const secretEl = page.locator('code.secret');
    await secretEl.waitFor();
    const ownerSecret = (await secretEl.textContent()).trim();
    await step('zweifaktor-einrichten', () => shot(page, 'zweifaktor-einrichten'));
    const act = await api('POST', '/v2/mfa/activate', { code: await freshCode(ownerSecret) });
    const ownerCodes = [...act.backup];

    // ---- the sign-in page (fresh browser, no session) ----
    await step('anmeldung', async () => {
      const ctx = await newCtx();
      const p = await ctx.newPage();
      await p.goto(BASE);
      const next = p.getByRole('button', { name: 'Weiter', exact: true });
      if (await next.isVisible({ timeout: 3000 }).catch(() => false)) await next.click();
      await p.getByLabel('Zugangsschlüssel').waitFor();
      await shot(p, 'anmeldung');
      await ctx.close();
    });

    // ---- example data ----
    await api('PUT', '/v3/admin/modules', { preset: 'team', modules: { cockpit: true, skills: true, mail: true, chat: true, bewerbungen: false } });
    await api('PUT', '/v2/settings', { language: lang });
    const me = await api('GET', '/v3/me');
    const personal = me.vaults.find((v) => v.kind === 'personal').id;
    await api('PATCH', `/v3/users/${me.user.id}`, { name: c.owner });
    if (c.personalVault) await api('PATCH', `/v3/vaults/${personal}`, { name: c.personalVault });
    const ownerName = c.owner;
    const put = (vault, path, content) => api('PUT', `/v3/vaults/${vault}/notes`, { path, content, baseRev: null });
    for (const [p, content] of Object.entries(c.notes)) await put(personal, p, content);
    // Further edits of one note, so its versions list has entries.
    for (const content of c.versions) {
      const cur = await api('GET', `/v3/vaults/${personal}/note?path=${encodeURIComponent(c.versionNote)}`);
      await api('PUT', `/v3/vaults/${personal}/notes`, { path: c.versionNote, content, baseRev: cur.rev });
      await sleep(1100);
    }
    // A note in the trash.
    const gone = await put(personal, c.trashNote, c.trashContent);
    await api('DELETE', `/v3/vaults/${personal}/notes/${gone.note?.id ?? gone.id}`).catch((e) => console.log(`[${lang}] trash: ${e.message}`));
    // A reserve key exists, so its reminder does not cover the pictures.
    const rk = await api('POST', '/v2/reserve');
    await api('POST', '/v2/reserve/confirm', { id: rk.id }).catch((e) => console.log(`[${lang}] reserve: ${e.message}`));

    // The second person "Ben" with his own key and second factor; a shared vault with both of them.
    const ben = await api('POST', '/v3/users', { name: c.ben, role: 'member' });
    const benPaired = await (await fetch(`${BASE}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: ben.pairing.code, label: c.benDevice }) })).json();
    const benDev = 'b0b0'.repeat(8);
    const bb = await bearer(benPaired.token, 'POST', '/v2/mfa/begin', undefined, benDev);
    const ba = await bearer(benPaired.token, 'POST', '/v2/mfa/activate', { code: await freshCode(bb.secret) }, benDev);
    const B = await newCtx();
    await call(B, 'POST', '/v2/session', { token: benPaired.token, code: ba.backup[0] });
    await call(B, 'PUT', '/v2/settings', { language: lang });
    const team = (await api('POST', '/v3/vaults', { name: c.teamVault })).vault.id;
    await api('PUT', `/v3/vaults/${team}/members/${ben.id}`, { role: 'editor' });
    const third = await api('POST', '/v3/users', { name: c.third, role: 'member' });
    await api('PUT', `/v3/vaults/${team}/members/${third.id}`, { role: 'reader' });
    for (const [p, content] of Object.entries(c.teamNotes(ownerName, c.ben))) await put(team, p, content);
    for (const [who, text] of c.chat) {
      await call(who === 'ben' ? B : O, 'POST', `/v3/vaults/${team}/chat`, { text });
      await sleep(1200);
    }

    // The phone app (paired) and a Claude connection with rules, each used once.
    const pr = await api('POST', '/v2/pairings', { code: await freshCode(ownerSecret) });
    const phone = await (await fetch(`${BASE}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pr.code, label: c.phone }) })).json();
    await bearer(phone.token, 'GET', '/v3/me', undefined, 'a1a1'.repeat(8)).catch((e) => console.log(`[${lang}] phone: ${e.message}`));
    const claude = await api('POST', '/v2/tokens', { label: 'Claude', mcp: true, code: await freshCode(ownerSecret) });
    await api('PUT', `/v3/devices/${claude.id}/claude`, { vault: personal, folder: c.claudeFolder, access: 'append' }).catch((e) => console.log(`[${lang}] rule 1: ${e.message}`));
    await api('PUT', `/v3/devices/${claude.id}/claude`, { vault: team, folder: '', access: 'read' }).catch((e) => console.log(`[${lang}] rule 2: ${e.message}`));
    await bearer(claude.token, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Claude', version: '1' } } }).catch((e) => console.log(`[${lang}] mcp: ${e.message}`));
    // Vorgänge (cases reported from the PC and by Claude).
    for (const v of c.vorgaenge) await api('POST', '/v3/vorgaenge', v).catch((e) => console.log(`[${lang}] vorgang: ${e.message}`));
    // A downloaded backup, so the reminder to download one does not cover the pictures.
    await O.request.get(`${BASE}/v2/backup`, { headers: { origin: BASE } }).then((r) => r.status() >= 300 && console.log(`[${lang}] backup: ${r.status()}`));

    // ---- the work area ----
    await page.goto(BASE);
    await page.locator('.ws').waitFor();
    await sleep(1500);
    const openNote = async (name) => {
      await page.keyboard.press('Control+o');
      await page.getByRole('combobox', { name: L('Schnellwechsler') }).fill(name);
      await sleep(400);
      await page.keyboard.press('Enter');
      await page.locator('.group.on .inline-title').filter({ hasText: name }).waitFor({ timeout: 10000 });
      await sleep(600);
    };
    const ribbon = (label) => page.locator('nav.ribbon').getByRole('button', { name: L(label), exact: true });
    const rightTab = (id) => page.locator(`aside.side.right [role="tab"][data-tab="${id}"]`);
    const leftTab = (label) => page.locator('aside.side.left').getByRole('tab', { name: L(label), exact: true });

    await step('arbeitsbereich', async () => {
      await openNote(c.mainNote);
      await rightTab('links').click().catch(() => undefined);
      await shot(page, 'arbeitsbereich', { wait: 1200 });
    });
    await step('seitenleiste', async () => {
      const r = await page.locator('nav.ribbon').boundingBox();
      await shot(page, 'seitenleiste', { clip: { x: 0, y: 0, width: Math.ceil(r.x + r.width + 2), height: Math.ceil(Math.min(900, r.y + r.height + 4)) } });
    });
    await step('dateibaum', async () => {
      await leftTab('Dateien').click().catch(() => undefined);
      // The first click selects the folder and folds it, the second unfolds it again (it stays selected).
      const folder = page.getByRole('treeitem', { name: new RegExp(`^${c.folderToRename}`) }).first();
      await folder.click();
      await sleep(400);
      if ((await folder.getAttribute('aria-expanded')) === 'false') await folder.click();
      await sleep(400);
      await page.locator('[data-rename-folder]').hover();
      const box = await page.locator('aside.side.left').boundingBox();
      await shot(page, 'dateibaum', { clip: { x: box.x, y: 0, width: box.width, height: 620 } });
    });
    await step('ordner-umbenennen', async () => {
      await page.locator('[data-rename-folder]').click();
      await page.getByRole('dialog').waitFor();
      await shot(page, 'ordner-umbenennen');
      await page.keyboard.press('Escape');
    });
    await step('notiz-bearbeiten', async () => {
      await openNote(c.mainNote);
      await page.locator('.group.on .cm-content').click();
      await page.keyboard.press('Control+End');
      await shot(page, 'notiz-bearbeiten');
    });
    await step('notiz-lesen', async () => {
      await openNote(c.mainNote);
      await page.getByRole('button', { name: L('Lesen'), exact: true }).first().click();
      await shot(page, 'notiz-lesen');
      await page.getByRole('button', { name: L('Bearbeiten'), exact: true }).first().click().catch(() => undefined);
    });
    await step('eigenschaften', async () => {
      await openNote(c.propsNote);
      await page.getByRole('region', { name: L('Eigenschaften') }).first().waitFor();
      await shot(page, 'eigenschaften');
    });
    await step('schnellwechsler', async () => {
      await page.keyboard.press('Control+o');
      await page.getByRole('combobox', { name: L('Schnellwechsler') }).fill(c.switcherQuery);
      await shot(page, 'schnellwechsler');
      await page.keyboard.press('Escape');
    });
    await step('befehle', async () => {
      await page.keyboard.press('Control+p');
      await page.getByRole('combobox', { name: L('Befehle') }).fill(c.commandQuery);
      await shot(page, 'befehle');
      await page.keyboard.press('Escape');
    });
    await step('suche', async () => {
      await leftTab('Suche').click();
      const input = page.locator('[data-search]');
      await input.fill(c.searchQuery);
      await input.press('Enter');
      await shot(page, 'suche', { wait: 1500 });
      await leftTab('Dateien').click();
    });
    await step('graph', async () => {
      await ribbon('Graph öffnen').click();
      await page.locator('.group.on canvas.graph-gl').waitFor();
      await shot(page, 'graph', { wait: 3000 });
    });
    await step('kalender', async () => {
      await ribbon('Tagesnotiz von heute öffnen').click();
      await sleep(1200);
      await ribbon('Kalender').click();
      await shot(page, 'kalender', { wait: 1200 });
    });
    await step('pinnwand', async () => {
      await openNote(c.boardName);
      await page.locator('.group.on .pinnwand').waitFor();
      await shot(page, 'pinnwand', { wait: 1500 });
    });
    await step('abfrage', async () => {
      await openNote(c.baseName);
      await page.locator('.group.on [data-convert-base]').click();
      await page.locator('.group.on .base-view.full').first().waitFor();
      await shot(page, 'abfrage', { wait: 1500 });
    });
    await step('versionen', async () => {
      await openNote(c.versionNote.replace(/\.md$/, '').split('/').pop());
      await page.keyboard.press('Control+p');
      await page.getByRole('combobox', { name: L('Befehle') }).fill(L('Dateiwiederherstellung'));
      await sleep(400);
      await page.keyboard.press('Enter');
      const dlg = page.getByRole('dialog', { name: L('Dateiwiederherstellung') });
      await dlg.waitFor();
      await sleep(800);
      await dlg.locator('li button, li').nth(1).click().catch(() => undefined);
      await shot(page, 'versionen', { wait: 1000 });
      await page.keyboard.press('Escape');
    });
    await step('aufgaben', async () => {
      await page.getByLabel(L('Tresor wählen')).selectOption(team);
      await page.locator('.ws-main .tabbar').first().waitFor();
      await sleep(1200);
      await openNote(c.taskNote);
      await leftTab('Aufgaben').click();
      await page.getByLabel(L('Aufgaben-Filter')).selectOption('people');
      await sleep(1000);
      for (const d of await page.locator('.tasks-pane .task-overview details').all()) await d.evaluate((e) => (e.open = true));
      await shot(page, 'aufgaben', { wait: 1500 });
      await leftTab('Dateien').click();
    });
    await step('chat', async () => {
      await page.getByLabel(L('Tresor wählen')).selectOption(team).catch(() => undefined);
      await sleep(800);
      // Ben is in the vault too (presence).
      const bp = await B.newPage();
      await bp.goto(BASE);
      await bp.locator('.ws').waitFor();
      await bp.getByLabel(L('Tresor wählen')).selectOption(team);
      await sleep(1500);
      await page.locator('button.chat-btn').first().click();
      await page.locator('aside.side.right .chat-pane').waitFor();
      await shot(page, 'chat', { wait: 1500 });
    });
    // Back to the personal vault.
    await page.getByLabel(L('Tresor wählen')).selectOption(personal).catch(() => undefined);
    await sleep(1500);

    await step('vorgaenge', async () => {
      await page.goto(BASE);
      await page.locator('.ws').waitFor();
      await sleep(1500);
      await page.locator('aside.side.left .vg-item').first().click();
      await page.locator('.vorgang-view').waitFor();
      await shot(page, 'vorgaenge', { wait: 1000 });
    });

    // ---- pages from the menu ----
    const menu = async (item) => {
      await page.goto(BASE);
      await page.locator('.ws').waitFor();
      await sleep(800);
      await page.getByRole('button', { name: L('Menü') }).first().click();
      await page.getByRole('menuitem', { name: L(item), exact: true }).click();
      await sleep(1000);
    };
    const tab = async (label) => {
      await page.getByRole('tab', { name: L(label), exact: true }).first().click();
      await sleep(900);
    };
    await step('papierkorb', async () => {
      await menu('Papierkorb');
      await shot(page, 'papierkorb');
    });
    await step('einstellungen', async () => {
      await menu('Einstellungen');
      await tab('Aussehen');
      await shot(page, 'einstellungen');
    });
    await step('import', async () => {
      await menu('Einstellungen');
      await tab('Import');
      await page.getByLabel(L('Exportdatei zum Importieren wählen')).setInputFiles({ name: c.importFile, mimeType: 'text/markdown', buffer: Buffer.from(c.importContent) });
      await page.getByRole('button', { name: L('Prüfen (Trockenlauf)') }).click();
      await shot(page, 'import', { wait: 2500 });
    });
    await step('export', async () => {
      await menu('Über backsAIde und Export');
      await page.getByText(L('Umzug in anderes Programm')).first().scrollIntoViewIfNeeded().catch(() => undefined);
      await shot(page, 'export');
    });
    await step('geraete', async () => {
      await menu('Schlüssel');
      await tab('Geräte');
      await shot(page, 'geraete');
    });
    await step('koppeln-code', async () => {
      await menu('Schlüssel');
      await tab('Gerät verbinden');
      await page.getByRole('button', { name: L('Anderes Gerät (Code)') }).click();
      await shot(page, 'koppeln-code');
    });
    await step('claude-rechte', async () => {
      await menu('Schlüssel');
      await tab('Claude');
      await page.getByRole('heading', { name: L('Was Claude darf') }).evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await shot(page, 'claude-rechte');
    });
    await step('tresore-mitglieder', async () => {
      await menu('Verwaltung');
      await tab('Tresore');
      await page.locator('li, div').filter({ hasText: c.teamVault }).getByRole('button', { name: L('Mitglieder und Rechte') }).last().click();
      await shot(page, 'tresore-mitglieder', { wait: 1200 });
    });
    await step('module', async () => {
      await menu('Verwaltung');
      await tab('Module');
      await shot(page, 'module');
    });
    await step('erweiterungen', async () => {
      await menu('Einstellungen');
      await tab('Erweiterungen');
      await shot(page, 'erweiterungen');
    });
    await step('hauptschluessel', async () => {
      await menu('Verwaltung');
      await tab('Geräte');
      await page.getByRole('button', { name: L('Hauptschlüssel erneuern') }).scrollIntoViewIfNeeded();
      await shot(page, 'hauptschluessel');
    });
    await step('zustand', async () => {
      await menu('Verwaltung');
      await tab('Zustand');
      await shot(page, 'zustand', { wait: 2000 });
    });

    // ---- mail: stand-in answers of the server (no mail server is reached) ----
    const mail = c.mail;
    let pendingList = [];
    await page.route('**/v3/me/mail/**', async (route) => {
      const p = new URL(route.request().url()).pathname;
      const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (p === '/v3/me/mail/accounts') return json({ accounts: mail.accounts, limit: 10 });
      if (p === '/v3/me/mail/providers') return json({ providers: [], limit: 10 });
      if (p === '/v3/me/mail/pending') return json({ pending: pendingList });
      if (p.endsWith('/folders')) return json({ folders: mail.folders });
      if (p.endsWith('/messages')) return json({ items: mail.items, total: mail.items.length });
      if (p.endsWith('/message')) return json({ message: mail.message, html: mail.html });
      return json({ ok: true });
    });
    const openMail = async () => {
      await page.goto(BASE);
      await page.locator('.ws').waitFor();
      await sleep(800);
      await ribbon('E-Mail öffnen').click();
      await page.locator('.mail').first().waitFor();
      await sleep(800);
    };
    await step('post', async () => {
      pendingList = [];
      await openMail();
      await page.locator('.mail-item').filter({ hasText: mail.message.subject }).click();
      await page.locator('iframe.mail-frame').waitFor();
      await shot(page, 'post', { wait: 1500 });
    });
    await step('post-postfaecher', async () => {
      pendingList = [];
      await openMail();
      await page.getByRole('button', { name: L('Postfächer verwalten') }).click();
      await shot(page, 'post-postfaecher');
    });
    await step('post-von-claude', async () => {
      pendingList = mail.pending;
      await openMail();
      await page.locator('.mail-pending-btn').click();
      await shot(page, 'post-von-claude');
    });
    await page.unroute('**/v3/me/mail/**');

    // ---- the Agenten-Cockpit (terminals unisolated on this test server, as in the e2e tests) ----
    await step('cockpit', async () => {
      const manifest = JSON.parse(readFileSync('packages/extensions/src/agenten-cockpit/manifest.json', 'utf8'));
      await api('PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
      await api('PUT', '/v3/admin/extensions/settings', { unisolated: true });
      await api('PUT', `/v3/vaults/${personal}/extensions/restricted`, { on: false });
      await api('PUT', `/v3/vaults/${personal}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
      await api('PUT', `/v3/vaults/${personal}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      await put(personal, `Agenten/Briefings/${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}.md`, c.briefing);
      await page.goto(`${BASE}/?fenster=agenten-cockpit/cockpit&tresor=${personal}`);
      await page.frameLocator('iframe').first().getByRole('button', { name: '+ Terminal' }).waitFor({ timeout: 20000 });
      await shot(page, 'cockpit', { wait: 2500 });
    });

    // ---- the phone (412 x 915) ----
    await step('handy-start', async () => {
      const ctx = await newCtx({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await call(ctx, 'POST', '/v2/session', { token: ownerToken, code: ownerCodes.shift() });
      const p = await ctx.newPage();
      await p.goto(`${BASE}/open?vault=${personal}&file=Start`);
      await p.locator('.ws').waitFor();
      await shot(p, 'handy-start', { wait: 2500 });
    });
  } catch (e) {
    console.error(`[${lang}] stopped:`, e);
    failed.push('(pass stopped)');
  } finally {
    for (const x of ctxs) await x.close().catch(() => undefined);
    await browser.close();
    server.kill();
    await sleep(800);
    rmSync(data, { recursive: true, force: true });
    rmSync(backup, { recursive: true, force: true });
  }
  console.log(`[${lang}] made ${made.length}: ${made.join(', ')}`);
  if (failed.length) console.log(`[${lang}] FAILED ${failed.length}: ${failed.join(', ')}`);
  return failed;
}

let bad = 0;
for (const [i, lang] of LANGS.entries()) bad += (await pass(lang, 8501 + i)).length;
if (bad) process.exitCode = 1;
