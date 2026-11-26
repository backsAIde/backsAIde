// Small Chrome DevTools Protocol helper (own code, no library): start a headless Chrome, drive one page,
// take screenshots and print PDFs. Used for the handbook images and the handbook PDFs.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];

export async function launch(port = 9333) {
  const profile = mkdtempSync(join(tmpdir(), 'bsa-cdp-'));
  const { existsSync } = await import('node:fs');
  const exe = CHROME.find((p) => existsSync(p));
  if (!exe) throw new Error('Chrome or Edge not found');
  const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--lang=de-DE', 'about:blank'], { stdio: 'ignore' });
  let list;
  for (let i = 0; i < 50; i++) {
    try {
      list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (list.some((t) => t.type === 'page')) break;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  const target = list.find((t) => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  let id = 0;
  const waiting = new Map();
  const listeners = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(String(m.data));
    if (msg.id && waiting.has(msg.id)) {
      const { res, rej } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) rej(new Error(`${msg.error.message}`));
      else res(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const f of listeners.get(msg.method)) f(msg.params);
    }
  };
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const n = ++id;
      waiting.set(n, { res, rej });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const once = (method) =>
    new Promise((r) => {
      const arr = listeners.get(method) ?? [];
      const f = (p) => {
        listeners.set(method, (listeners.get(method) ?? []).filter((x) => x !== f));
        r(p);
      };
      arr.push(f);
      listeners.set(method, arr);
    });
  await send('Page.enable');
  await send('Runtime.enable');
  const page = {
    send,
    async viewport(width, height, mobile = false, scale = 1.5) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
    },
    async goto(url, wait = 1200) {
      const loaded = once('Page.loadEventFired');
      await send('Page.navigate', { url });
      await Promise.race([loaded, sleep(10000)]);
      await sleep(wait);
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    },
    async shot(file) {
      const { writeFileSync } = await import('node:fs');
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async pdf(file, opts) {
      const { writeFileSync } = await import('node:fs');
      const r = await send('Page.printToPDF', opts);
      writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async initScript(source) {
      return send('Page.addScriptToEvaluateOnNewDocument', { source });
    },
    async close() {
      try {
        await send('Browser.close');
      } catch {
        /* gone */
      }
      proc.kill();
      await sleep(500);
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {
        /* chrome may still hold files */
      }
    },
  };
  return page;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
