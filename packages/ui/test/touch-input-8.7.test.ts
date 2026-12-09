import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright';
import { installDom } from './dom.js';

/**
 * 8.7.0: the input line of the terminal widget on touch devices (Android keyboards type twice into xterm.js, issues
 * #3600 and #4173). The module on its own in happy-dom, then the real widget (xterm.js) in Chromium, once as a phone
 * (coarse pointer) and once as a desktop (fine pointer). Test data only, everything on 127.0.0.1.
 */

installDom();
const { ENTER_DELAY_MS, PAGE_DOWN, PAGE_UP, createTouchInput, isTouchDevice, pageKeys, setTouchBusy, touchAttached, ATTACHED_PATH } = await import('../src/ext/touch-input.js');

const media = (coarse: boolean) => ({ matchMedia: (q: string) => ({ matches: coarse && q === '(pointer: coarse)' }) });

test('detection: a coarse pointer is a touch device, a fine one (or no matchMedia) is not', () => {
  assert.equal(isTouchDevice(media(true)), true);
  assert.equal(isTouchDevice(media(false)), false);
  assert.equal(isTouchDevice({}), false);
  assert.equal(isTouchDevice({ matchMedia: () => { throw new Error('x'); } }), false);
});

test('the line goes to the session once, its Enter a moment later as a keystroke of its own; an empty line sends Enter alone', async () => {
  const sent: string[] = [];
  const bar = createTouchInput(document, (d) => sent.push(d));
  document.body.append(bar);
  const field = bar.querySelector<HTMLInputElement>('.bsa-touch-field')!;
  const go = bar.querySelector<HTMLButtonElement>('.bsa-touch-send')!;
  const later = () => new Promise((r) => setTimeout(r, ENTER_DELAY_MS + 40));
  assert.equal(go.getAttribute('aria-label'), 'Senden');
  field.value = 'ls -la';
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  // Apart: one chunk "text\r" could count as a paste for Claude Code and the Enter become a line break.
  assert.deepEqual(sent, ['ls -la']);
  await later();
  assert.deepEqual(sent, ['ls -la', '\r']);
  assert.equal(field.value, '', 'the field is emptied, nothing is kept');
  field.value = 'Hallo Claude, schön';
  go.click();
  await later();
  assert.deepEqual(sent, ['ls -la', '\r', 'Hallo Claude, schön', '\r']);
  go.click();
  assert.deepEqual(sent, ['ls -la', '\r', 'Hallo Claude, schön', '\r', '\r']);
  // Enter while the keyboard is still composing a word does not send.
  field.value = 'hal';
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
  await later();
  assert.equal(sent.length, 5);
  bar.remove();
});

test('9.1.0: like the input of Claude itself: "+" picks a picture, the round button stops Claude while it works and the line is empty', () => {
  const sent: string[] = [];
  const picked: FileList[] = [];
  const bar = createTouchInput(document, (d) => sent.push(d), () => true, (f) => picked.push(f));
  const field = bar.querySelector<HTMLInputElement>('.bsa-touch-field')!;
  const go = bar.querySelector<HTMLButtonElement>('.bsa-touch-send')!;
  const pick = bar.querySelector<HTMLInputElement>('input[type=file]')!;
  assert.equal(bar.querySelector('.bsa-touch-add')?.getAttribute('aria-label'), 'Datei anhängen');
  assert.match(pick.accept, /^image\/png,image\/jpeg,image\/gif,image\/webp,\.pdf,.*\.md,\.csv,\.json$/);
  setTouchBusy(bar, true);
  assert.equal(go.getAttribute('aria-label'), 'Stopp');
  go.click();
  assert.deepEqual(sent, ['\x1b'], 'Esc stops Claude Code');
  go.click();
  assert.deepEqual(sent, ['\x1b'], 'a second tap right after stop sends nothing (Esc Esc would open the rewind menu)');
  field.value = 'noch was';
  field.dispatchEvent(new Event('input'));
  assert.equal(go.getAttribute('aria-label'), 'Senden', 'with text it sends, as in Claude');
  go.click();
  assert.deepEqual(sent.slice(1), ['\x1b[200~noch was\x1b[201~\r']);
  setTouchBusy(bar, false);
  assert.equal(go.getAttribute('aria-label'), 'Senden');
  go.click();
  assert.deepEqual(sent.slice(2), [], 'an empty tap within the pause after a stop sends no Enter either');
  assert.equal(createTouchInput(document, () => undefined).querySelector('.bsa-touch-add'), null, 'no plus without a way to hand pictures over');
  assert.equal(picked.length, 0);
});

test('9.1.0: a picked file shows as a card; the screen confirms it, the cross takes the path out with Ctrl+U', () => {
  const sent: string[] = [];
  let handed = 0;
  const bar = createTouchInput(document, (d) => sent.push(d), () => true, () => handed++);
  const pick = bar.querySelector<HTMLInputElement>('input[type=file]')!;
  const files = bar.querySelector<HTMLElement>('.bsa-touch-files')!;
  assert.equal(files.hidden, true);
  // happy-dom has no DataTransfer; the field's file list is set as the browser would.
  const one = { 0: new File(['%PDF-1.7'], 'Rechnung.pdf', { type: 'application/pdf' }), length: 1 } as unknown as FileList;
  const choose = (): void => {
    Object.defineProperty(pick, 'files', { value: one, configurable: true });
    pick.dispatchEvent(new Event('change'));
  };
  choose();
  assert.equal(handed, 1);
  assert.equal(files.hidden, false);
  const chip = bar.querySelector<HTMLElement>('.bsa-touch-chip')!;
  assert.equal(chip.textContent, 'Rechnung.pdf');
  assert.equal(chip.dataset.state, 'wait');
  assert.ok(ATTACHED_PATH.test('> "/home/bsu-x/arbeit/dateien/Rechnung-20261208-1.pdf"'));
  assert.ok(ATTACHED_PATH.test('> "D:\\Daten\\arbeit\\bilder\\a.png"'));
  assert.ok(!ATTACHED_PATH.test('> /home/x/arbeitbilder/a.png'));
  touchAttached(bar);
  assert.equal(chip.dataset.state, 'ok');
  bar.querySelector<HTMLButtonElement>('.bsa-touch-unattach')!.click();
  assert.deepEqual(sent, ['\x15'], 'Ctrl+U clears the path from Claude Code\'s input');
  assert.equal(files.hidden, true);
  // A card that never arrived goes without a key; sending also clears the cards.
  choose();
  bar.querySelector<HTMLButtonElement>('.bsa-touch-unattach')!.click();
  assert.deepEqual(sent, ['\x15']);
  choose();
  touchAttached(bar);
  bar.querySelector<HTMLInputElement>('.bsa-touch-field')!.value = 'Bitte zusammenfassen';
  bar.querySelector<HTMLButtonElement>('.bsa-touch-send')!.click();
  assert.equal(files.hidden, true);
  assert.deepEqual(sent.slice(1), ['\x1b[200~Bitte zusammenfassen\x1b[201~\r'], 'file and words go as one message');
});

test('when the program asked for bracketed paste, the line goes as a marked paste with its Enter in one write', () => {
  const sent: string[] = [];
  const bar = createTouchInput(document, (d) => sent.push(d), () => true);
  const field = bar.querySelector<HTMLInputElement>('.bsa-touch-field')!;
  field.value = 'zwei\x1b[201~ Teile';
  bar.querySelector<HTMLButtonElement>('.bsa-touch-send')!.click();
  // The program tells text and Enter apart by the marks, whatever the timing on the way; no ESC from the field.
  assert.deepEqual(sent, ['\x1b[200~zwei[201~ Teile\x1b[201~\r']);
  bar.querySelector<HTMLButtonElement>('.bsa-touch-send')!.click();
  assert.deepEqual(sent.slice(1), ['\r']);
  assert.equal(bar.querySelectorAll('.bsa-touch-key').length, 0, 'the keys are in the cockpit\'s own row');
  // Security review 8.7.0, I4: no C0/C1 controls inside the marked paste; L2: no spell check, no learning keyboard.
  field.value = 'a\u009b2Jb\u0007c';
  bar.querySelector<HTMLButtonElement>('.bsa-touch-send')!.click();
  assert.equal(sent[2], '\x1b[200~a2Jbc\x1b[201~\r');
  assert.equal(field.spellcheck, false);
  assert.equal(field.getAttribute('autocorrect'), 'off');
});

// ---- the real widget in Chromium ----

const ROOT = resolve(import.meta.dirname, '../../..');
let browser: Browser | null = null;
let base = '';
let stop: () => Promise<void> = async () => undefined;

before(async () => {
  const t = await build({ entryPoints: [resolve(ROOT, 'packages/ui/src/ext/frame-terminal.ts')], bundle: true, write: false, outdir: 'out', format: 'iife', platform: 'browser', target: 'es2022', minify: true, loader: { '.css': 'css' } });
  const js = t.outputFiles.find((f) => f.path.endsWith('.js'))?.text ?? '';
  const css = t.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? '';
  // The test page opens the widget like the frame runtime does; no inline styles or scripts (as in the frame).
  const probe = `window.__got = []; const el = document.getElementById('t');
    window.__t = window.__bsaTerminal.open(el, (d) => window.__got.push(d), () => {}, () => {});
    window.__t.write('HALLO-TERMINAL\\r\\n');`;
  const http = createServer((req, res) => {
    const send = (type: string, body: string): void => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'" });
      res.end(body);
    };
    if (req.url === '/') return send('text/html; charset=utf-8', '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/t.css"></head><body><div id="t" class="term"></div><script src="/t.js"></script><script src="/probe.js"></script></body></html>');
    // 9.0.0: a tall terminal below other content, in a pane of 700 px (like the cockpit on a phone).
    if (req.url === '/hoch') return send('text/html; charset=utf-8', '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/t.css"><style>:root{--bsa-vh:700px} #t{height:2000px !important} .top{height:300px} body{margin:0}</style></head><body><div class="top"></div><div id="t" class="term"></div><script src="/t.js"></script><script src="/probe.js"></script></body></html>');
    if (req.url === '/t.js') return send('text/javascript', js);
    if (req.url === '/t.css') return send('text/css', `${css}\n.term { height: 400px; width: 360px; }`);
    if (req.url === '/probe.js') return send('text/javascript', probe);
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  browser = await chromium.launch({ headless: true });
  stop = async () => {
    await browser?.close();
    await new Promise<void>((r) => http.close(() => r()));
  };
});

after(async () => {
  await stop();
});

async function open(options: BrowserContextOptions, path = '/'): Promise<Page> {
  const ctx = await browser!.newContext(options);
  const page = await ctx.newPage();
  await page.goto(`${base}${path}`);
  await page.waitForFunction(() => (window as unknown as { __t?: unknown }).__t !== undefined);
  await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent?.includes('HALLO-TERMINAL') === true);
  return page;
}
const got = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { __got: string[] }).__got);

test('phone (coarse pointer): input line under the terminal, xterm takes no keys and no focus, sending writes once', async () => {
  const page = await open({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 800 } });
  assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true, 'the emulation reports a coarse pointer');
  assert.equal(await page.locator('.bsa-touch-bar').count(), 1);
  assert.equal(await page.locator('#t.bsa-touch > .bsa-term-screen .xterm').count(), 1, 'xterm sits in its own box above the line');
  const area = await page.evaluate(() => {
    const a = document.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea')!;
    return { readOnly: a.readOnly, inputMode: a.getAttribute('inputmode'), tabIndex: a.tabIndex };
  });
  assert.deepEqual(area, { readOnly: true, inputMode: 'none', tabIndex: -1 });
  // A tap on the screen does not leave the focus (and so the keyboard) in xterm's text area.
  await page.locator('.xterm-screen').tap();
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea') === true), false);
  // Keys that still reach xterm's text area send nothing.
  await page.evaluate(() => document.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea')!.focus());
  await page.keyboard.type('xy');
  assert.deepEqual(await got(page), []);
  // The cockpit's focus request does not raise the keyboard either.
  await page.evaluate(() => (window as unknown as { __t: { focus(): void } }).__t.focus());
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('xterm-helper-textarea') === true), false);
  await page.locator('.bsa-touch-field').tap();
  await page.keyboard.type('echo hallo');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(ENTER_DELAY_MS + 60);
  assert.deepEqual(await got(page), ['echo hallo', '\r']);
  await page.locator('.bsa-touch-send').tap();
  assert.deepEqual(await got(page), ['echo hallo', '\r', '\r']);
  // A program that asks for bracketed paste (Claude Code does) gets the line as a marked paste plus Enter.
  await page.evaluate(() => (window as unknown as { __t: { write(d: string): void } }).__t.write('\x1b[?2004h'));
  await page.waitForTimeout(50);
  await page.locator('.bsa-touch-field').tap();
  await page.keyboard.type('weiter');
  await page.keyboard.press('Enter');
  assert.deepEqual((await got(page)).slice(3), ['\x1b[200~weiter\x1b[201~\r']);
  assert.equal(await page.locator('.bsa-touch-field').inputValue(), '');
  await page.context().close();
});

test('desktop (fine pointer): no input line, typing goes straight into the terminal as before', async () => {
  const page = await open({ viewport: { width: 1200, height: 800 } });
  assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), false);
  assert.equal(await page.locator('.bsa-touch-bar').count(), 0);
  assert.equal(await page.locator('#t > .xterm').count(), 1, 'xterm sits directly in the widget as before');
  await page.evaluate(() => (window as unknown as { __t: { focus(): void } }).__t.focus());
  await page.keyboard.type('ab');
  await page.keyboard.press('Enter');
  assert.equal((await got(page)).join(''), 'ab\r');
  await page.context().close();
});

test('phone: a finger drag scrolls the history (xterm.js 6.0.0 lost touch scrolling, #5489)', async () => {
  const page = await open({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 800 } });
  await page.evaluate(() => {
    const t = (window as unknown as { __t: { write(d: string): void } }).__t;
    for (let i = 0; i < 200; i++) t.write(`Zeile ${i}\r\n`);
  });
  await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent?.includes('Zeile 199') === true);
  const top = (): Promise<string> => page.evaluate(() => document.querySelector('.xterm-rows')?.firstElementChild?.textContent?.trim() ?? '');
  const before = await top();
  const box = (await page.locator('.bsa-term-screen').boundingBox())!;
  const x = box.x + box.width / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  // Finger moves down: the view goes back in the history.
  await touch('touchStart', box.y + 40);
  for (let y = box.y + 40; y <= box.y + 300; y += 20) await touch('touchMove', y);
  await touch('touchEnd', 0);
  await page.waitForFunction((b) => document.querySelector('.xterm-rows')?.firstElementChild?.textContent?.trim() !== b, before);
  const after = await top();
  assert.match(after, /^Zeile \d+$/);
  assert.ok(Number(after.split(' ')[1]) < Number(before.split(' ')[1]), `${after} is earlier than ${before}`);
  assert.deepEqual(await got(page), [], 'scrolling sends nothing to the session');
  await page.context().close();
});

// ---- 8.8.0 (phone test 06.12.2026): Claude Code's full-screen view keeps no history in the terminal ----

test('8.8.0: a drag on the alternate screen becomes Page Up / Page Down, one per half screen, the rest carried over', () => {
  const s = { rest: 0 };
  assert.equal(pageKeys(s, -3, 20), '', 'less than half a screen: nothing yet');
  assert.equal(pageKeys(s, -7, 20), PAGE_UP, 'together ten lines up: one Page Up');
  assert.equal(s.rest, 0);
  assert.equal(pageKeys(s, -25, 20), PAGE_UP + PAGE_UP);
  assert.equal(s.rest, -5);
  assert.equal(pageKeys(s, 15, 20), PAGE_DOWN);
  assert.equal(pageKeys({ rest: 0 }, -2, 3), PAGE_UP, 'at least two lines per key on a tiny screen');
  assert.equal(PAGE_UP, '\x1b[5~');
  assert.equal(PAGE_DOWN, '\x1b[6~');
});

test('8.8.0 phone: on the alternate screen a finger drag sends Page Up to the program instead of scrolling', async () => {
  const page = await open({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 800 } });
  await page.evaluate(() => (window as unknown as { __t: { write(d: string): void } }).__t.write('\x1b[?1049hVOLLBILD'));
  await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent?.includes('VOLLBILD') === true);
  const box = (await page.locator('.bsa-term-screen').boundingBox())!;
  const x = box.x + box.width / 2;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', box.y + 20);
  for (let y = box.y + 20; y <= box.y + 360; y += 20) await touch('touchMove', y);
  await touch('touchEnd', 0);
  const keys = await got(page);
  assert.ok(keys.length >= 1, 'at least one key for a long drag');
  assert.ok(keys.every((k) => k === PAGE_UP), `only Page Up for a drag down: ${JSON.stringify(keys)}`);
  // Back on the normal screen the drag scrolls the history again and sends nothing.
  await page.evaluate(() => (window as unknown as { __t: { write(d: string): void } }).__t.write('\x1b[?1049l'));
  await page.waitForTimeout(50);
  const n = keys.length;
  await touch('touchStart', box.y + 20);
  for (let y = box.y + 20; y <= box.y + 360; y += 20) await touch('touchMove', y);
  await touch('touchEnd', 0);
  assert.equal((await got(page)).length, n);
  await page.context().close();
});

test('phone 9.0.0: the terminal fits the pane below its top, and a tap on the screen brings up the input line', async () => {
  const page = await open({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 800 } }, '/hoch');
  // The extension asks for 2000 px; the widget keeps it to the pane (700) minus its top (300) minus the key row (72).
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--bsa-term-top').trim() === '300px');
  const box = await page.locator('#t').boundingBox();
  assert.ok(box, 'the terminal is drawn');
  assert.ok(Math.abs(box.height - 328) <= 1, `height follows the pane: ${box.height}`);
  const field = await page.locator('.bsa-touch-field').boundingBox();
  assert.ok(field && field.y + field.height <= 700, 'the input line is inside the pane');
  await page.locator('.bsa-term-screen').tap();
  assert.equal(await page.evaluate(() => document.activeElement?.className), 'bsa-touch-field', 'a tap focuses the input line');
  await page.context().close();
});

test('phone 9.1.0: the input line covers Claude Code\'s empty input box and uncovers it for text', async () => {
  const page = await open({ hasTouch: true, isMobile: true, viewport: { width: 412, height: 800 } });
  // Claude Code draws its box at the bottom of the screen, below the output.
  const rule = '─'.repeat(30);
  const draw = (line: string): Promise<void> => page.evaluate(([r, l]) => (window as unknown as { __t: { write(d: string): void } }).__t.write(`\x1b[2J\x1b[H${'\r\n'.repeat(60)}${r}\r\n${l}\r\n${r}\r\n  Opus 5.5`), [rule, line]);
  await draw('> \x1b[2mTry "fix typecheck errors"\x1b[22m');
  await page.waitForFunction(() => document.getElementById('t')?.classList.contains('bsa-cover') === true);
  await draw('> Fasse mir zusammen');
  await page.waitForFunction(() => document.getElementById('t')?.classList.contains('bsa-cover') === false);
  await page.context().close();
});
