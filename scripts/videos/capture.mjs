// 9.1.19 (owner): screenshots for the help videos, from two fresh local test servers (a normal one and a probe server),
// with made-up data only (the person "Mia Beispiel", example notes, the address notizen.meine-firma.de).
//   node scripts/videos/capture.mjs <out-dir>
// Needs dist/backsaide-server.cjs (npm run build:ui && npm run build:server) and Playwright's Chromium.
// Writes <out-dir>/<shot>.png (1280 x 720 at scale 2) and <out-dir>/shots.json: for each shot the boxes (CSS pixels in
// 1280 x 720) of the elements the video points at.
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const OUT = process.argv[2];
if (!OUT) throw new Error('usage: node scripts/videos/capture.mjs <out-dir>');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 1280;
const H = 720;
const shots = {};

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
const used = new Map();
async function freshCode(secret) {
  for (;;) {
    const step = Math.floor(Date.now() / 30000);
    if ((used.get(secret) ?? -1) < step && Date.now() % 30000 < 27000) {
      used.set(secret, step);
      return totpAt(secret, step);
    }
    await sleep(1000);
  }
}

const today = (() => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();
const BRIEFING = `# Morgen-Briefing

## Termine
- 09:30 Abstimmung Vereinsfest mit Jonas
- 14:00 Zahnarzt

## Heute wichtig
- [ ] Angebot für die Gartenhütte vergleichen
- [ ] Einkaufsliste für Samstag fertig machen
- [x] Rechnung Stadtwerke bezahlt

## Fokus
Das Angebot für die Gartenhütte zuerst: Die Frist endet morgen.
`;
const NOTES = {
  'Start.md': '# Willkommen\n\nDas ist dein persönlicher Tresor mit Beispielnotizen.\n\n- [[Projekte/Vereinsfest]]\n- [[Einkauf]]\n',
  'Projekte/Vereinsfest.md': '# Vereinsfest\n\n- [ ] Helferliste\n- [ ] Getränke bestellen\n',
  'Einkauf.md': '# Einkauf\n\n- [ ] Milch\n- [ ] Brot\n',
};

async function startServer(port, probe) {
  const data = mkdtempSync(join(tmpdir(), 'bsa-vid-'));
  const server = spawn(process.execPath, ['dist/backsaide-server.cjs', 'serve'], {
    env: { ...process.env, BSA_DATA: data, BSA_PORT: String(port), BSA_HOST: '127.0.0.1', BSA_UPDATE_CHECK: 'off', BSA_SETUP_CODE_FILE: join(data, 'code.txt'), ...(probe ? { BSA_PROBE: '1' } : {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${base}/v2/health`)).ok) break;
    } catch {
      /* starting */
    }
    if (i > 200) throw new Error(`server did not start:\n${log}`);
    await sleep(100);
  }
  await sleep(300);
  const code = readFileSync(join(data, 'code.txt'), 'utf8').trim();
  const setup = await (await fetch(`${base}/v2/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })).json();
  return { base, token: setup.token, stop: () => { server.kill(); setTimeout(() => rmSync(data, { recursive: true, force: true }), 800); }, log: () => log };
}

const browser = await chromium.launch({ args: ['--lang=de-DE'] });
const ctxOf = (opts = {}) => browser.newContext({ locale: 'de-DE', viewport: { width: W, height: H }, deviceScaleFactor: 2, ...opts });

async function call(ctx, base, method, path, body) {
  const r = await ctx.request.fetch(base + path, { method, headers: { origin: base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { data: JSON.stringify(body) }) });
  const text = await r.text();
  if (r.status() >= 300) throw new Error(`${method} ${path}: ${r.status()} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

/** The owner: session, operator, second factor. Returns the browser context and its secret. */
async function owner(srv) {
  const ctx = await ctxOf();
  await call(ctx, srv.base, 'POST', '/v2/session', { token: srv.token });
  await call(ctx, srv.base, 'POST', '/v2/operator', { kind: 'person', name: 'Mia Beispiel', street: 'Musterweg 1', zip: '12345', city: 'Beispielstadt', country: 'Deutschland', email: 'mia@meine-firma.de', accepted: true, publish: false }).catch((e) => console.log('operator:', e.message));
  const begin = await call(ctx, srv.base, 'POST', '/v2/mfa/begin');
  await call(ctx, srv.base, 'POST', '/v2/mfa/activate', { code: await freshCode(begin.secret) });
  return { ctx, secret: begin.secret };
}

const boxOf = async (loc) => {
  const b = await loc.first().boundingBox();
  if (!b) throw new Error('no box');
  return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
};
async function shot(page, name, targets = {}) {
  await laterBanners(page);
  const first = Object.values(targets)[0];
  if (first) await first.first().scrollIntoViewIfNeeded().catch(() => undefined);
  await sleep(900);
  await page.evaluate(() => {
    const re = /https?:\/\/(127\.0\.0\.1|localhost):\d+/g;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const v = n.nodeValue.replace(re, 'https://notizen.meine-firma.de').replace(/127\.0\.0\.1:\d+/g, 'notizen.meine-firma.de');
      if (v !== n.nodeValue) n.nodeValue = v;
    }
  }).catch(() => undefined);
  const boxes = {};
  for (const [k, loc] of Object.entries(targets)) boxes[k] = await boxOf(loc).catch(() => null);
  await page.screenshot({ path: join(OUT, `${name}.png`) });
  shots[name] = boxes;
  console.log(`shot ${name} ${JSON.stringify(boxes)}`);
}
async function laterBanners(page) {
  for (const b of await page.locator('.banner').getByRole('button', { name: 'Später', exact: true }).all()) await b.click().catch(() => undefined);
}
const step = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    console.error(`FAILED ${name}: ${e instanceof Error ? e.message.split('\n').slice(0, 4).join(' | ') : e}`);
  }
};


// ---------------- the normal server: connect a device, morning briefing ----------------
const A = await startServer(8611, false);
try {
  const { ctx: O, secret: ownerSecret } = await owner(A);
  const me = await call(O, A.base, 'GET', '/v3/me');
  const personal = me.vaults.find((v) => v.kind === 'personal').id;
  for (const [p, content] of Object.entries(NOTES)) await call(O, A.base, 'PUT', `/v3/vaults/${personal}/notes`, { path: p, content, baseRev: null });
  await call(O, A.base, 'PUT', `/v3/vaults/${personal}/notes`, { path: `Agenten/Briefings/${today}.md`, content: BRIEFING, baseRev: null });
  const page = await O.newPage();
  await page.goto(`${A.base}/open?vault=${personal}&file=Start`);
  await page.locator('.ws').waitFor({ timeout: 20000 });
  await laterBanners(page);

  await step('geraet', async () => {
    const help = page.locator('[data-first-steps-btn]');
    await help.waitFor({ timeout: 10000 });
    await shot(page, 'g1-start', { help });
    await help.click();
    await page.locator('[data-first-steps]').waitFor();
    await shot(page, 'g2-schritte', { app: page.locator('[data-step="app"] button.primary'), panel: page.locator('[data-first-steps]') });
    await page.locator('[data-step="app"] button.primary').click();
    const other = page.getByRole('button', { name: 'Anderes Gerät (Code)' });
    await other.waitFor();
    await shot(page, 'g3-verbinden', { other });
    await other.click();
    const code = page.locator('.card code.secret').first();
    // With the second factor on, a fresh code from the authenticator app comes first.
    const ask = page.locator('dialog input, [role="dialog"] input').first();
    await Promise.race([code.waitFor({ timeout: 15000 }), ask.waitFor({ timeout: 15000 })]);
    if (await ask.isVisible().catch(() => false)) {
      await ask.fill(await freshCode(ownerSecret));
      await ask.press('Enter');
    }
    await code.waitFor();
    const pairCode = (await code.textContent()).trim();
    await shot(page, 'g4-code', { code, link: page.locator('.card code.secret').nth(1) });
    // The new device: the sign-in page with the code from the link.
    const N = await ctxOf();
    const np = await N.newPage();
    await np.goto(`${A.base}/koppeln#${pairCode}`);
    await sleep(1500);
    const go = np.getByRole("button", { name: /anmelden|weiter|verbinden/i }).first();
    await shot(np, 'g5-neues-geraet', { go });
    await N.close();
  });

  await step('briefing', async () => {
    const manifest = JSON.parse(readFileSync('packages/extensions/src/agenten-cockpit/manifest.json', 'utf8'));
    await call(O, A.base, 'PUT', '/v3/admin/extensions/agenten-cockpit/approval', { users: [me.user.id] });
    await call(O, A.base, 'PUT', '/v3/admin/extensions/settings', { unisolated: true });
    await call(O, A.base, 'PUT', `/v3/vaults/${personal}/extensions/restricted`, { on: false });
    await call(O, A.base, 'PUT', `/v3/vaults/${personal}/extensions/agenten-cockpit`, { enabled: true, permissions: manifest.permissions });
    await call(O, A.base, 'PUT', `/v3/vaults/${personal}/ext/agenten-cockpit/settings`, { values: { start: 'Nichts' } });
    await page.goto(`${A.base}/?fenster=agenten-cockpit/cockpit&tresor=${personal}`);
    const frame = page.frameLocator('iframe').first();
    await frame.getByRole('button', { name: '+ Terminal' }).waitFor({ timeout: 20000 });
    await sleep(2000);
    const make = frame.getByRole('button', { name: /Briefing erstellen/ });
    const brief = frame.getByText(/Briefing heute/).first();
    await shot(page, 'b1-cockpit', { make, brief });
    await page.goto(`${A.base}/open?vault=${personal}&file=${encodeURIComponent(`Agenten/Briefings/${today}`)}`);
    await page.locator('.ws').waitFor({ timeout: 20000 });
    await sleep(1500);
    await shot(page, 'b2-briefing', { focus: page.getByText('Fokus', { exact: true }).first(), todo: page.getByText('Heute wichtig', { exact: true }).first() });
  });
} finally {
  A.stop();
}

// ---------------- the probe server: invitation, first sign-in, the agent ----------------
const B = await startServer(8612, true);
try {
  const { ctx: O } = await owner(B);
  await call(O, B.base, 'PUT', '/v3/admin/applications/settings', { enabled: true });
  const T = await ctxOf();
  const tp = await T.newPage();
  let statusLink = '';
  await step('anfrage', async () => {
    await tp.goto(`${B.base}/bewerben`);
    await tp.locator('#ap-name').waitFor({ timeout: 15000 });
    await tp.fill('#ap-name', 'Mia Beispiel');
    await tp.fill('#ap-msg', 'Ich möchte backsAIde für unseren Verein ausprobieren.');
    for (const c of await tp.locator('.apply-consent input[type="checkbox"]').all()) await c.check();
    const send = tp.locator('button[type="submit"]');
    await shot(tp, 'e1-anfrage', { send, name: tp.locator('#ap-name') });
    await send.click();
    await tp.locator('[data-status-link]').waitFor();
    statusLink = (await tp.locator('[data-status-link]').textContent()).trim().replace('https://notizen.meine-firma.de', B.base);
  });
  await step('annehmen', async () => {
    const list = await call(O, B.base, 'GET', '/v3/admin/applications');
    const a = list.open[0];
    await call(O, B.base, 'POST', `/v3/admin/applications/${a.id}/accept`, {}).catch(async () => {
      const begin = null;
      void begin;
      throw new Error('accept refused');
    });
  });
  await step('einladung', async () => {
    await tp.goto(statusLink);
    const pick = tp.locator('[data-pickup-invite]');
    await pick.waitFor({ timeout: 15000 });
    await shot(tp, 'e2-angenommen', { pick });
    await pick.click();
    await tp.locator('#inv-name').waitFor({ timeout: 15000 });
    await tp.fill('#inv-name', 'Mia');
    for (const c of await tp.locator('.apply-consent input[type="checkbox"]').all()) await c.check();
    const make = tp.locator('button[type="submit"]');
    await shot(tp, 'e3-zugang', { make });
    await make.click();
    await tp.locator('[data-open-app]').waitFor({ timeout: 20000 });
    await shot(tp, 'e4-willkommen', { open: tp.locator('[data-open-app]'), load: tp.locator('[data-load-app]'), qr: tp.locator('[data-probe-app] .qr') });
    await tp.locator('[data-probe-app]').scrollIntoViewIfNeeded();
    const signin = tp.getByRole('link', { name: 'Jetzt im Browser anmelden' });
    await signin.scrollIntoViewIfNeeded();
    await shot(tp, 'e5-browser', { signin });
    await signin.click();
    await sleep(3000);
    const more = tp.getByRole("button", { name: /anmelden|weiter|verbinden/i }).first();
    if (await more.isVisible().catch(() => false)) await more.click();
    await sleep(3000);
    await shot(tp, 'e6-angemeldet', { help: tp.locator('[data-first-steps-btn]') });
  });
  await step('agent', async () => {
    // The tester's second factor (the probe server asks for it), then the workspace.
    const begin = await call(T, B.base, 'POST', '/v2/mfa/begin');
    await call(T, B.base, 'POST', '/v2/mfa/activate', { code: await freshCode(begin.secret) });
    await tp.evaluate(() => localStorage.setItem('bsa-agent-look', 'cockpit'));
    await tp.reload();
    await tp.locator('.ws').waitFor({ timeout: 20000 });
    await laterBanners(tp);
    const btn = tp.locator('.agent-btn');
    await btn.waitFor({ timeout: 10000 });
    await shot(tp, 'a1-start', { btn });
    await btn.click();
    const look = tp.locator('[data-probe-agent] select');
    await look.waitFor();
    await shot(tp, 'a2-cockpit', { look });
    await look.selectOption('agentic');
    await sleep(800);
    const input = tp.locator('[data-probe-agent] textarea, [data-probe-agent] input[type="text"]').first();
    await shot(tp, 'a3-rot', { look, input });
    await input.fill('merke Einkauf Milch und Brot');
    const send = tp.locator('[data-probe-agent]').getByRole('button', { name: 'Senden' });
    await shot(tp, 'a4-frage', { input, send });
    await send.click();
    await sleep(3500);
    await shot(tp, 'a5-antwort', { answer: tp.locator('[data-probe-agent] .pa-msg').last() });
  });
} finally {
  B.stop();
}

writeFileSync(join(OUT, 'shots.json'), JSON.stringify({ width: W, height: H, shots }, null, 2));
await browser.close();
console.log(`done: ${Object.keys(shots).length} shots`);
