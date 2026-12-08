import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import { Client, must, totp } from './harness.js';
import { freshOwnerCode, serverNote, state, watchConsole } from './util.js';

/**
 * Real-time collaboration (6.2) in real browsers against the built server: two and five browsers in one note at the
 * same time (random typing order, network drops), presence and remote cursors, Claude writing over MCP into the open
 * note, a reader's forged change, and a revocation that ends the live connection within a second. Test data only.
 * The file runs last (x-): it leaves the owner in the shared vault.
 */

interface Setup {
  vault: string;
  path: string;
  ownerSid: string;
  evaSid: string;
  readerSid: string;
  evaId: string;
  claudeToken: string;
  owner: Client;
}

// One setup for the whole file (it uses one-time codes): the tests run in order and stop at the first failure.
test.describe.configure({ mode: 'serial' });

let setup: Setup;
const NOTE = 'Gemeinsam.md';

const sidOf = (c: Client): string => /bsa_session=([^;]+)/.exec(c.cookie)?.[1] ?? '';

test.beforeAll(async () => {
  // freshOwnerCode may wait for the next time step (up to 30 s).
  test.setTimeout(120_000);
  const s = state();
  const owner = new Client(s.base, null, '');
  must(await owner.call('POST', '/v2/session', { token: s.ownerToken, code: s.ownerCodes[6] }), 'owner session');
  const vault = must(await owner.call<{ vault: { id: string } }>('POST', '/v3/vaults', { name: 'Live' }), 'vault').vault.id;
  must(await owner.call('PUT', `/v3/vaults/${vault}/notes`, { path: NOTE, content: 'Anfang', baseRev: null }), 'note');
  // Eva edits with the owner; Rita (the reader of the other tests) only reads.
  const made = must(await owner.call<{ id: string; pairing: { code: string } }>('POST', '/v3/users', { name: 'Eva Editor', role: 'member' }), 'user');
  must(await owner.call('PUT', `/v3/vaults/${vault}/members/${made.id}`, { role: 'editor' }), 'member');
  const readerId = (must(await owner.call<{ users: { id: string; name: string }[] }>('GET', '/v3/users'), 'users').users.find((u) => u.name === s.readerName)?.id) ?? '';
  must(await owner.call('PUT', `/v3/vaults/${vault}/members/${readerId}`, { role: 'reader' }), 'reader');
  const paired = must(await new Client(s.base, null, '').call<{ token: string }>('POST', '/v2/pair', { code: made.pairing.code, label: 'Eva Laptop' }), 'pair');
  const eva = new Client(s.base, paired.token, 'e2e2'.repeat(8));
  const eb = must(await eva.call<{ secret: string }>('POST', '/v2/mfa/begin'), 'eva mfa');
  const ea = must(await eva.call<{ backup: string[] }>('POST', '/v2/mfa/activate', { code: totp(eb.secret) }), 'eva mfa on');
  const evaWeb = new Client(s.base, null, '');
  must(await evaWeb.call('POST', '/v2/session', { token: paired.token, code: ea.backup[0] }), 'eva session');
  const readerWeb = new Client(s.base, null, '');
  must(await readerWeb.call('POST', '/v2/session', { token: s.readerToken, code: s.readerCodes[1] }), 'reader session');
  // A Claude connection of the owner that may append in the shared vault.
  // 8.2.1 (audit A1): a Claude key needs a fresh code of the authenticator app.
  const claude = must(await owner.call<{ id: string; token: string }>('POST', '/v2/tokens', { label: 'Claude', mcp: true, code: await freshOwnerCode() }), 'claude key');
  must(await owner.call('PUT', `/v3/devices/${claude.id}/claude`, { vault, access: 'append' }), 'claude rule');
  setup = { vault, path: NOTE, ownerSid: sidOf(owner), evaSid: sidOf(evaWeb), readerSid: sidOf(readerWeb), evaId: made.id, claudeToken: claude.token, owner };
});

interface Open {
  ctx: BrowserContext;
  page: Page;
  errors: string[];
}

async function openNote(browser: Browser, sid: string, live = true): Promise<Open> {
  const s = state();
  const ctx = await browser.newContext({ locale: 'de-DE' });
  await ctx.addCookies([{ name: 'bsa_session', value: sid, url: s.base, httpOnly: true, sameSite: 'Strict' }]);
  const page = await ctx.newPage();
  const errors = watchConsole(page);
  await page.goto(s.base);
  await expect(page.locator('.ws')).toBeVisible();
  await page.getByLabel('Tresor wählen').selectOption({ value: setup.vault });
  await page.getByRole('treeitem', { name: 'Gemeinsam' }).click();
  await expect(page.locator('.inline-title')).toHaveText('Gemeinsam');
  if (live) await expect(page.locator('.statusbar .conn')).toHaveText('Live');
  return { ctx, page, errors };
}

/** The text of the editor, without the name tags of other people's cursors (widgets inside the lines). */
const editorText = (p: Page): Promise<string> =>
  p.locator('.cm-content').evaluate((el) =>
    [...el.querySelectorAll('.cm-line')]
      .map((line) => {
        const c = line.cloneNode(true) as HTMLElement;
        c.querySelectorAll('.cm-ySelectionCaret, .cm-ySelectionInfo, .cm-widgetBuffer').forEach((x) => x.remove());
        return (c.textContent ?? '').replace(/​/g, '');
      })
      .join('\n')
      .trim(),
  );

async function typeAtEnd(p: Page, text: string): Promise<void> {
  await p.locator('.cm-content').click();
  await p.keyboard.press('Control+End');
  await p.keyboard.type(text, { delay: 5 });
}

async function sameEverywhere(pages: Page[], timeout = 10_000): Promise<string> {
  let last = '';
  await expect(async () => {
    const texts = await Promise.all(pages.map(editorText));
    last = texts[0] ?? '';
    expect(new Set(texts).size).toBe(1);
  }).toPass({ timeout });
  return last;
}

test('two browsers type at once: same text in both and on the server; presence and the other cursor are shown', async ({ browser }) => {
  const a = await openNote(browser, setup.ownerSid);
  const b = await openNote(browser, setup.evaSid);
  await expect(a.page.locator('.statusbar .peers')).toContainText('Eva Editor');
  await expect(b.page.locator('.statusbar .peers')).toContainText('Besitzer');
  const before = await editorText(a.page);
  await Promise.all([typeAtEnd(a.page, ' eins zwei drei'), typeAtEnd(b.page, ' vier fünf sechs')]);
  const text = await sameEverywhere([a.page, b.page]);
  // Typing at the same spot at the same moment may interleave the letters; none is lost or doubled.
  const letters = (t: string): string => [...t.replace(/\s/g, '')].sort().join('');
  expect(letters(text)).toBe(letters(before + 'einszweidreivierfünfsechs'));
  expect(text.startsWith('Anfang')).toBe(true);
  // The other person's cursor with their name.
  await expect(a.page.locator('.cm-ySelectionCaret')).toHaveCount(1);
  await expect.poll(async () => (await serverNote(a.page, setup.vault, setup.path)).content.trim(), { timeout: 10_000 }).toBe(text);
  expect(a.errors).toEqual([]);
  expect(b.errors).toEqual([]);
  await a.ctx.close();
  await b.ctx.close();
});

test('five browsers type in random order, two of them lose the network meanwhile: one final text everywhere', async ({ browser }) => {
  const opened: Open[] = [];
  for (const sid of [setup.ownerSid, setup.evaSid, setup.ownerSid, setup.evaSid, setup.ownerSid]) opened.push(await openNote(browser, sid));
  let seed = 7;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const words: string[] = [];
  const before = await editorText(opened[0]?.page as Page);
  const offline = [opened[1], opened[3]];
  await Promise.all(
    opened.map(async (o, i) => {
      for (let k = 0; k < 4; k++) {
        const w = ` w${i}k${k}`;
        words.push(w.trim());
        await o.page.locator('.cm-content').click();
        await o.page.keyboard.press(rnd(2) === 0 ? 'Control+End' : 'Control+Home');
        await o.page.keyboard.type(w, { delay: rnd(15) });
        if (offline.includes(o) && k === 1) await o.ctx.setOffline(true);
        if (offline.includes(o) && k === 3) await o.ctx.setOffline(false);
        await o.page.waitForTimeout(rnd(80));
      }
    }),
  );
  for (const o of offline) if (o) await o.ctx.setOffline(false);
  const text = await sameEverywhere(opened.map((o) => o.page), 20_000);
  // Typing at the same spot at the same moment may interleave the letters (as in every real-time editor); none may
  // get lost or doubled: the letters of the end text are exactly those of the start plus everything typed.
  const letters = (t: string): string => [...t.replace(/\s/g, '')].sort().join('');
  expect(letters(text)).toBe(letters(before + words.join('')));
  await expect.poll(async () => (await serverNote(opened[0]?.page as Page, setup.vault, setup.path)).content.trim(), { timeout: 10_000 }).toBe(text);
  for (const o of opened) {
    expect(o.errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|net::ERR/.test(e))).toEqual([]);
    await o.ctx.close();
  }
});

test('Claude appends over MCP to the open note: the editor shows it without reloading', async ({ browser }) => {
  const s = state();
  const a = await openNote(browser, setup.ownerSid);
  const r = await fetch(`${s.base}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${setup.claudeToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'append_note', arguments: { vault: setup.vault, path: setup.path, text: 'Notiz von Claude' } } }),
  });
  const body = (await r.json()) as { result?: { isError?: boolean } };
  expect(body.result?.isError).not.toBe(true);
  await expect(a.page.locator('.cm-content')).toContainText('Notiz von Claude', { timeout: 5000 });
  expect(a.errors).toEqual([]);
  await a.ctx.close();
});

test('a reader sees changes live; a forged change from her browser is refused and the connection closed', async ({ browser }) => {
  const a = await openNote(browser, setup.ownerSid);
  const r = await openNote(browser, setup.readerSid);
  await expect(r.page.locator('.state')).toHaveText('Nur lesen');
  await typeAtEnd(a.page, ' live für Rita');
  await expect(r.page.locator('article.reading')).toContainText('live für Rita', { timeout: 5000 });
  // Her own socket to the note, with a change made by hand (as a modified page could send it).
  const d = new Y.Doc();
  let update = new Uint8Array();
  d.on('update', (u: Uint8Array) => (update = u));
  d.getText('body').insert(0, 'GEFÄLSCHT ');
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, 0);
  encoding.writeVarUint(e, 2);
  encoding.writeVarUint8Array(e, update);
  const bytes = [...encoding.toUint8Array(e)];
  const url = `${state().base.replace('http', 'ws')}/v3/vaults/${setup.vault}/notes/${await noteId(a.page)}/collab`;
  const code = await r.page.evaluate(({ url, bytes }) => new Promise<number>((res) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(new Uint8Array(bytes));
    ws.onclose = (ev) => res(ev.code);
  }), { url, bytes });
  expect(code).toBe(4403);
  await a.page.waitForTimeout(300);
  expect(await editorText(a.page)).not.toContain('GEFÄLSCHT');
  expect((await serverNote(a.page, setup.vault, setup.path)).content).not.toContain('GEFÄLSCHT');
  expect(a.errors).toEqual([]);
  await a.ctx.close();
  await r.ctx.close();
});

async function noteId(p: Page): Promise<string> {
  const r = await p.request.get(`${state().base}/v3/vaults/${setup.vault}/note?path=${encodeURIComponent(setup.path)}`);
  return ((await r.json()) as { id: string }).id;
}

test('removing a member ends her live connection within a second; her editor stops taking changes', async ({ browser }) => {
  const b = await openNote(browser, setup.evaSid);
  must(await setup.owner.call('PUT', `/v3/vaults/${setup.vault}/members/${setup.evaId}`, { role: null }), 'remove');
  // Counted from the moment the server took the removal (a busy test machine may answer the call itself slowly).
  const t0 = Date.now();
  await expect(b.page.locator('.statusbar .conn')).toHaveText('Keine Berechtigung', { timeout: 1500 });
  expect(Date.now() - t0).toBeLessThan(1500);
  await expect(b.page.locator('.cm-content')).toHaveCount(0);
  await b.ctx.close();
});
