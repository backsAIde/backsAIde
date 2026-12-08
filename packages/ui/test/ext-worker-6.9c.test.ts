import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { build } from 'esbuild';
import { chromium, type Browser, type Frame, type Page } from 'playwright';
import { installDom } from './dom.js';

/**
 * Review 6.9c (R69C-4), the worker model in real Chromium behind the page's real CSP: the extension's code runs in a
 * Worker (no document, no WebRTC, no network, no script URLs), the frame document has only our runtime, the runtime draws
 * cleaned HTML (frames, srcdoc, scripts, handlers gone, also deep inside), reports clicks and inputs back, and shadow
 * roots cannot be made in the frame. Test data only, everything on 127.0.0.1.
 */

installDom();
const { sanitizeExtHtml } = await import('../src/ext/sanitize.js');

const ROOT = resolve(import.meta.dirname, '../../..');
const UI_CSP = /export const UI_CSP = "([^"]+)"/.exec(readFileSync(resolve(ROOT, 'packages/server/src/ui.ts'), 'utf8'))?.[1] ?? '';

async function bundle(contents: string): Promise<string> {
  const r = await build({ stdin: { contents, resolveDir: resolve(ROOT, 'packages/ui/src/ext'), loader: 'ts' }, bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022', minify: true });
  return r.outputFiles[0]?.text ?? '';
}

let browser: Browser | null = null;
let base = '';
let extJs = '';
let werkbankJs = '';
let stop: () => Promise<void> = async () => undefined;

before(async () => {
  const runtime = await bundle(`import './frame-runtime.ts';`);
  const t = await build({ entryPoints: [resolve(ROOT, 'packages/ui/src/ext/frame-terminal.ts')], bundle: true, write: false, outdir: 'out', format: 'iife', platform: 'browser', target: 'es2022', minify: true, loader: { '.css': 'css' } });
  const term = { js: t.outputFiles.find((f) => f.path.endsWith('.js'))?.text ?? '', css: t.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? '' };
  werkbankJs = await bundle(`import '../../../extensions/src/agenten-cockpit/ui.ts';`);
  const page = await bundle(`import { ExtFrame } from './frame.ts';
    const w = window as unknown as Record<string, unknown>;
    w.__calls = [];
    const f = new ExtFrame({ extId: 'probe', script: 'ui.js', title: 't', hidden: false, onMessage: (m) => {
      if (m.type === 'ready') f.send({ type: 'init', ext: { id: 'probe', name: 'P', version: '1.0.0' }, perms: [], role: 'view', view: 'v', settings: {}, theme: 'light' });
      if (m.type === 'rpc') {
        (w.__calls as unknown[]).push(m);
        if (m.method === 'storage.set') w.__report = (m.args as { value: unknown }).value;
        const answers: Record<string, unknown> = { 'terminal.open': 'T1', 'terminal.list': [], 'agent.list': ['skill-a'], 'schedule.list': [], settings: { schrift: 15, farben: 'Nacht', start: 'Claude Code' } };
        f.send({ type: 'reply', id: m.id, ok: true, value: m.method in answers ? answers[m.method] : true });
        if (m.method === 'terminal.open') f.send({ type: 'event', name: 'terminal.data', payload: { id: 'T1', data: 'HALLO-TERMINAL' } });
      }
    } }, 'light');
    document.body.appendChild(f.el);`);
  const http = createServer((req, res) => {
    const send = (type: string, body: string): void => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'content-security-policy': `${UI_CSP}; frame-ancestors 'none'` });
      res.end(body);
    };
    if (req.url === '/') return send('text/html; charset=utf-8', '<!doctype html><html><head><meta charset="utf-8"></head><body><script src="/page.js"></script></body></html>');
    if (req.url === '/page.js') return send('text/javascript', page);
    if (req.url === '/ext/_runtime/frame.js') return send('text/javascript', runtime);
    if (req.url === '/ext/probe/ui.js') return send('text/javascript', extJs);
    if (req.url === '/ext/_runtime/terminal.js') return send('text/javascript', term.js);
    if (req.url === '/ext/_runtime/terminal.css') return send('text/css', term.css);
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

async function open(js: string): Promise<{ page: Page; frame: Frame; report: () => Promise<Record<string, unknown>> }> {
  extJs = js;
  const page = await browser!.newPage();
  await page.goto(`${base}/`);
  await page.waitForFunction(() => document.querySelector('iframe') !== null);
  const frame = page.frames().find((f) => f !== page.mainFrame());
  assert.ok(frame, 'the frame is there');
  const report = async (): Promise<Record<string, unknown>> => {
    await page.waitForFunction(() => (window as unknown as { __report?: unknown }).__report !== undefined, undefined, { timeout: 20_000 });
    return (await page.evaluate(() => (window as unknown as { __report: unknown }).__report)) as Record<string, unknown>;
  };
  return { page, frame, report };
}

test('the extension runs in a Worker: no document, no WebRTC, no network, no script URLs, no eval', async () => {
  const { page, report } = await open(String.raw`(async () => {
    await bsa.ready;
    const r = {};
    const t = async (k, fn) => { try { r[k] = 'ok:' + String(await fn()); } catch (e) { r[k] = 'blocked'; } };
    r.scope = typeof document === 'undefined' && typeof WorkerGlobalScope !== 'undefined' ? 'worker' : 'document';
    await t('rtc', () => new RTCPeerConnection());
    await t('fetch', () => fetch('${'$'}{location.origin}/').then((x) => x.status));
    await t('fetchAbs', () => fetch('BASE/ext/probe/ui.js').then((x) => x.status));
    await t('importScripts', () => { importScripts('BASE/ext/probe/ui.js'); return 'loaded'; });
    await t('eval', () => eval('1 + 1'));
    await t('websocket', () => new Promise((res, rej) => { const w = new WebSocket('ws://127.0.0.1:1/'); w.onopen = res; w.onerror = () => rej(new Error('no')); }));
    await t('nestedWorker', () => new Promise((res, rej) => { const w = new Worker(URL.createObjectURL(new Blob(['postMessage(typeof fetch)']))); w.onmessage = (e) => res(e.data); w.onerror = () => rej(new Error('no')); setTimeout(() => rej(new Error('t')), 2000); }));
    await bsa.storage.set('report', r);
  })();`.replace(/BASE/g, base));
  const r = await report();
  assert.equal(r.scope, 'worker');
  for (const k of ['rtc', 'fetch', 'fetchAbs', 'importScripts', 'eval', 'websocket']) assert.equal(r[k], 'blocked', `${k}: ${String(r[k])}`);
  // A nested worker (if the browser allows it) has the same CSP and no more than its parent.
  assert.ok(r.nestedWorker === 'blocked' || r.nestedWorker === 'ok:function', String(r.nestedWorker));
  await page.close();
});

test('the runtime draws cleaned HTML, keeps frames and handlers out (also deep inside) and reports clicks and inputs', async () => {
  const { page, frame, report } = await open(String.raw`(async () => {
    await bsa.ready;
    const seen = [];
    bsa.ui.onEvent((e) => {
      seen.push(e.kind + ':' + e.action + ':' + e.id + ':' + (e.value ?? '') + ':' + (e.checked ?? ''));
      if (e.kind === 'click' && e.action === 'fertig') bsa.storage.set('report', { seen });
      if (e.kind === 'click' && e.action === 'zaehlen') bsa.ui.set('zahl', { text: 'eins' });
    });
    bsa.ui.render('<main><h3>Probe</h3><p id="zahl">null</p>' +
      '<button data-action="zaehlen" onclick="alert(1)">+</button>' +
      '<input id="name" data-action="name" type="text" value="a">' +
      '<div><span><iframe srcdoc="&lt;script&gt;parent.x=1&lt;/script&gt;"></iframe></span></div>' +
      '<object data="x"></object><embed src="x"><portal src="x"></portal><frameset></frameset>' +
      '<template shadowrootmode="open"><b>shadow</b></template>' +
      '<a href="https://example.org/" style="color:red">Link</a><img src="x" onerror="x()">' +
      '<svg><script>1</script></svg><button data-action="fertig" data-id="f">fertig</button></main>');
  })();`);
  await frame.waitForSelector('#zahl');
  const dom = await frame.evaluate(() => ({
    frames: document.querySelectorAll('iframe, frame, object, embed, portal, frameset, template, img, svg, a').length,
    handlers: document.querySelectorAll('[onclick], [onerror], [style], [srcdoc], [href]').length,
    scripts: document.querySelectorAll('script').length,
    shadow: (() => {
      try {
        document.body.attachShadow({ mode: 'open' });
        return 'made';
      } catch {
        return 'blocked';
      }
    })(),
  }));
  assert.deepEqual(dom, { frames: 0, handlers: 0, scripts: 1, shadow: 'blocked' }, 'only the runtime script, nothing dangerous drawn');
  await frame.click('button[data-action="zaehlen"]');
  await frame.waitForFunction(() => document.getElementById('zahl')?.textContent === 'eins');
  await frame.fill('#name', 'Bea');
  await frame.click('button[data-action="fertig"]');
  const r = await report();
  const seen = r.seen as string[];
  assert.ok(seen.includes('click:zaehlen:::'), seen.join(' | '));
  assert.ok(seen.some((s) => s.startsWith('input:name:name:Bea')), seen.join(' | '));
  assert.ok(seen.includes('click:fertig:f::'), seen.join(' | '));
  await page.close();
});

test('the Agenten-Cockpit in the worker model: starts Claude in a tab, the terminal widget with the nonce, quick start, keys and output', async () => {
  const { page, frame } = await open(werkbankJs);
  await frame.waitForSelector('button[data-action="new-claude"]');
  // No running session: the setting "start" opens Claude Code in a first tab; the output the page carried in is drawn
  // even though it came before the widget was mounted (7.1: the runtime keeps it).
  // xterm draws only while it is in view; since 7.6 the overview stands above the terminal (small test window).
  await frame.locator('[data-terminal="t1"]').scrollIntoViewIfNeeded();
  await frame.waitForFunction(() => (document.querySelector('[data-terminal="t1"]')?.textContent ?? '').includes('HALLO-TERMINAL'), undefined, { timeout: 15_000 });
  assert.match(await frame.locator('#state').innerText(), /Claude 1: läuft/);
  const opened = await page.evaluate(() => ((window as unknown as { __calls: { method: string; args: { program?: string; title?: string } }[] }).__calls).find((c) => c.method === 'terminal.open')?.args);
  assert.equal(opened?.program, 'claude');
  assert.equal(opened?.title, 'Claude 1');
  // 9.0.0 (design audit P1.4): the skills are chips in the Skills box of the Kommandozentrale (the quick start is gone).
  await frame.waitForSelector('#z-skills .chip', { state: 'attached' });
  assert.match((await frame.locator('#z-skills').textContent()) ?? '', /skill-a/);
  // 9.0.0 (design audit P2.1): with a running session the steering keys are enabled.
  assert.equal(await frame.locator('button[data-id="kUp"]').isDisabled(), false);
  // A quick key writes its command into the active session.
  await frame.click('button[data-id="kModel"]');
  await page.waitForFunction(() => ((window as unknown as { __calls: { method: string; args: { data?: string } }[] }).__calls).some((c) => c.method === 'terminal.write' && c.args.data === '/model' + String.fromCharCode(13)));
  await frame.locator('[data-terminal="t1"]').click();
  await page.keyboard.type('ls');
  await page.waitForFunction(() => ((window as unknown as { __calls: { method: string; args: { data?: string } }[] }).__calls).some((c) => c.method === 'terminal.write' && (c.args.data ?? '').includes('s')));
  assert.equal(await frame.evaluate(() => document.querySelectorAll('script').length), 2, 'the runtime and its terminal widget, nothing of the extension');
  await page.close();
});

test('frame mode of the cleaner: inputs and ids for the interface, never frames, srcdoc, URLs or handlers', () => {
  const out = sanitizeExtHtml('<div><p><iframe srcdoc="x"></iframe></p><portal></portal><input type="text" value="v" id="a1" data-action="x" onfocus="y()"><textarea rows="3" id="t">z</textarea><button class="ok" data-id="b">b</button><a href="javascript:x">l</a></div>', document, 'frame');
  assert.doesNotMatch(out, /iframe|srcdoc|portal|onfocus|href|javascript/);
  assert.match(out, /<input type="text" value="v" id="a1" data-action="x">|<input value="v" id="a1" data-action="x" type="text">/);
  assert.match(out, /<textarea rows="3" id="t">z<\/textarea>/);
  // The page mode stays as strict as before (no text inputs, no ids).
  assert.doesNotMatch(sanitizeExtHtml('<input type="text" id="a" data-action="x">'), /id=|data-action|type="text"/);
});

test('7.4.4 frame mode keeps accessibility and input hints, but only their fixed values', () => {
  const out = sanitizeExtHtml('<p id="s" role="status" aria-live="polite">x</p><button aria-current="true" aria-pressed="false">t</button><input type="text" id="i" autocomplete="off" spellcheck="false"><span aria-hidden="true">*</span>', document, 'frame');
  for (const a of ['role="status"', 'aria-live="polite"', 'aria-current="true"', 'aria-pressed="false"', 'autocomplete="off"', 'spellcheck="false"', 'aria-hidden="true"']) assert.ok(out.includes(a), a);
  const bad = sanitizeExtHtml('<p role="link" aria-live="assertive">x</p><input autocomplete="cc-number" spellcheck="javascript:x"><b aria-hidden="1">y</b>', document, 'frame');
  assert.doesNotMatch(bad, /role=|aria-live|autocomplete|spellcheck|aria-hidden/);
});

test('8.4.0: a text area with data-submit="enter" sends on Enter, Shift+Enter is a new line; the cleaner keeps only that value', async () => {
  const kept = sanitizeExtHtml('<textarea id="m" data-action="m" data-submit="enter"></textarea><textarea id="n" data-submit="tab"></textarea><input id="o" data-submit="enter"><div data-filedrop="ab-c"></div><div data-filedrop="1bad"></div>', document, 'frame');
  assert.match(kept, /<textarea id="m" data-action="m" data-submit="enter"><\/textarea>/);
  assert.doesNotMatch(kept, /data-submit="tab"|<input[^>]*data-submit/);
  assert.match(kept, /<div data-filedrop="ab-c"><\/div>/);
  assert.doesNotMatch(kept, /1bad/);
  const { page, frame, report } = await open(String.raw`(async () => {
    await bsa.ready;
    const seen = [];
    bsa.ui.onEvent((e) => {
      if (e.kind === 'click') seen.push(e.action + ':' + e.id + ':' + JSON.stringify(e.value ?? ''));
      if (e.kind === 'click' && e.action === 'fertig') bsa.storage.set('report', { seen });
    });
    bsa.ui.render('<textarea id="msg" data-action="msg" data-submit="enter"></textarea><textarea id="plain" data-action="plain"></textarea><button data-action="fertig">f</button>');
  })();`);
  await frame.waitForSelector('#msg');
  await frame.click('#msg');
  await page.keyboard.type('Zeile 1');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('Zeile 2');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await frame.click('#plain');
  await page.keyboard.type('a');
  await page.keyboard.press('Enter');
  assert.equal(await frame.locator('#msg').inputValue(), 'Zeile 1\nZeile 2', 'Shift+Enter made a new line, Enter did not');
  assert.equal(await frame.locator('#plain').inputValue(), 'a\n', 'a text area without the mark keeps Enter as a new line');
  await frame.click('button[data-action="fertig"]');
  const seen = (await report()).seen as string[];
  const v = JSON.stringify('Zeile 1\nZeile 2');
  assert.deepEqual(seen.filter((s) => /^(enter|escape):/.test(s)), [`enter:msg:${v}`, `escape:msg:${v}`], seen.join(' | '));
  await page.close();
});

test('8.8.0: the page tells the frame its visible height (--bsa-vh) and again when it changes; the worker never sees it', async () => {
  const { page, frame, report } = await open(String.raw`(async () => {
    await bsa.ready;
    await bsa.storage.set('report', { ok: true });
  })();`);
  await report();
  const vh = (): Promise<string> => frame.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bsa-vh').trim());
  const h = await page.evaluate(() => Math.round(window.visualViewport?.height ?? window.innerHeight));
  assert.equal(await vh(), `${h}px`);
  await page.setViewportSize({ width: 800, height: 500 });
  await frame.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--bsa-vh').trim() === '500px', undefined, { timeout: 5000 });
  assert.equal(await vh(), '500px');
  // Nothing about it reached the extension: no rpc mentions it.
  const calls = await page.evaluate(() => JSON.stringify((window as unknown as { __calls: unknown[] }).__calls));
  assert.ok(!calls.includes('viewport'), calls);
  await page.close();
});
