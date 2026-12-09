import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/** 9.1.0 text recognition from a photo in the page: switch with notice, proposal to confirm, errors in words, English. */

before(() => {
  installDom();
});

const mounted: HTMLElement[] = [];
let oldFetch: typeof fetch | undefined;
afterEach(async () => {
  const { render } = await import('preact');
  for (const r of mounted.splice(0)) render(null, r);
  if (oldFetch) globalThis.fetch = oldFetch;
  oldFetch = undefined;
});

async function mount(vnode: unknown): Promise<HTMLElement> {
  const { render } = await import('preact');
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(vnode as Parameters<typeof render>[0], root);
  mounted.push(root);
  await tick(30);
  return root;
}

interface Call {
  method: string;
  url: string;
  body: Record<string, unknown>;
}

function fakeFetch(answer: (c: Call) => [number, unknown]): Call[] {
  const calls: Call[] = [];
  oldFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const c = { method: init?.method ?? 'GET', url, body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} };
    calls.push(c);
    const [status, body] = answer(c);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return calls;
}

async function until(f: () => unknown): Promise<void> {
  for (let i = 0; i < 100 && !f(); i++) await tick(20);
}

test('the switch is off by default and goes on only with the confirmed notice', async () => {
  const { h } = await import('preact');
  const { OcrSetting } = await import('../src/app/texterkennung.js');
  const calls = fakeFetch((c) => (c.method === 'GET' ? [200, { on: false }] : [200, { on: true }]));
  const root = await mount(h(OcrSetting, { say: () => undefined }));
  await until(() => root.querySelector('[data-ocr-switch]'));
  assert.equal(root.querySelector('[data-ocr-switch="off"]')?.getAttribute('aria-pressed'), 'true');
  (root.querySelector('[data-ocr-switch="on"]') as HTMLButtonElement).click();
  await until(() => document.querySelector('[data-ocr-notice]'));
  const notice = document.querySelector('[data-ocr-notice]')?.textContent ?? '';
  for (const must of ['Anthropic', '5 Jahre', 'persönlich', 'gewöhnlichem Umfang', 'Daten anderer Menschen', 'Help improve Claude', 'bis zu 2 Jahre', 'Exif', 'kein Protokoll']) assert.ok(notice.includes(must), must);
  assert.equal(document.querySelector('[data-ocr-notice] a')?.getAttribute('href'), 'https://claude.ai/settings/data-privacy-controls');
  const on = document.querySelector('[data-ocr-on]') as HTMLButtonElement;
  assert.ok(on.disabled, 'not without the confirmation');
  const box = document.querySelector('[data-ocr-confirm]') as HTMLInputElement;
  box.checked = true;
  box.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => !on.disabled);
  on.click();
  await until(() => calls.some((c) => c.method === 'PUT'));
  assert.deepEqual(calls.find((c) => c.method === 'PUT')?.body, { on: true, confirm: true });
  await until(() => root.querySelector('[data-ocr-switch="on"]')?.getAttribute('aria-pressed') === 'true');
  assert.equal(root.querySelector('[data-ocr-switch="on"]')?.getAttribute('aria-pressed'), 'true');
});

test('the feature has no Claude or Anthropic brand in its name, only "läuft mit Claude Code"', async () => {
  const { readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const src = await readFile(join(import.meta.dirname, '..', 'src', 'app', 'texterkennung.tsx'), 'utf8');
  assert.ok(src.includes("t('Text aus Foto')"));
  assert.ok(src.includes("t('läuft mit Claude Code')"));
  assert.ok(!/logo|\.svg|claude-icon/i.test(src), 'no logo');
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'nothing in browser storage');
});

test('dialog: picking a picture sends it, shows the proposal, and only the chosen parts are saved', async () => {
  const { h } = await import('preact');
  const { OcrDialog } = await import('../src/app/texterkennung.js');
  const calls = fakeFetch((c) => {
    if (c.method === 'GET') return [200, { on: true }];
    if (c.method === 'POST' && c.url === '/v3/vaults/v1/texterkennung') return [200, { job: 'j1', machine: 'PC', text: 'Einkaufen\nMilch', tasks: [{ text: 'Arzt', date: '2026-12-10' }, { text: 'Zahnarzt', date: '2026-12-11' }] }];
    if (c.method === 'POST' && c.url === '/v3/vaults/v1/texterkennung/j1') return [201, { note: { id: 'n', path: 'Inbox/Text aus Foto 2026-12-08 1200.md', rev: 1 } }];
    return [404, {}];
  });
  const saved: string[] = [];
  const root = await mount(h(OcrDialog, { vaultId: 'v1', folder: 'Inbox', say: () => undefined, onClose: () => undefined, onSaved: (p: string) => saved.push(p) }));
  await until(() => document.querySelector('[data-ocr-file]'));
  const input = document.querySelector('[data-ocr-file]') as HTMLInputElement;
  assert.equal((document.querySelector('[data-ocr-camera]') as HTMLInputElement).getAttribute('capture'), 'environment');
  const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'a.png', { type: 'image/png' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => document.querySelector('[data-ocr-text]'));
  const sent = calls.find((c) => c.url === '/v3/vaults/v1/texterkennung');
  assert.equal(typeof sent?.body.image, 'string');
  assert.ok((sent?.body.image as string).length > 0);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1, 'nothing saved before the confirmation');
  // The second date is not wanted.
  const second = document.querySelector('[data-ocr-task="1"]') as HTMLInputElement;
  second.checked = false;
  second.dispatchEvent(new Event('change', { bubbles: true }));
  await tick(30);
  (document.querySelector('[data-ocr-save]') as HTMLButtonElement).click();
  await until(() => saved.length);
  assert.deepEqual(calls.find((c) => c.url === '/v3/vaults/v1/texterkennung/j1')?.body, { text: 'Einkaufen\nMilch', tasks: [{ text: 'Arzt', date: '2026-12-10' }], folder: 'Inbox' });
  assert.deepEqual(saved, ['Inbox/Text aus Foto 2026-12-08 1200.md']);
  assert.ok(root);
});

test('errors say what to do: no agent connected, agent too old, limit reached', async () => {
  const { ApiError } = await import('../src/api.js');
  const { ocrError } = await import('../src/app/texterkennung.js');
  assert.match(ocrError(new ApiError(409, 'rechner_offline', {})), /Rechner-Agenten/);
  assert.match(ocrError(new ApiError(409, 'rechner_offline', { claudeStarts: 'server' })), /verbinden/);
  assert.match(ocrError(new ApiError(409, 'rechner_update', {})), /9\.1\.0/);
  assert.match(ocrError(new ApiError(429, 'ocr_rate', { waitMs: 125_000 })), /20 Fotos.*3 Minuten/);
  assert.match(ocrError(new ApiError(403, 'probe_locked', {})), /eigenen backsAIde-Server/);
});

test('every text of the feature has an English translation (legal wording in EN_LEGAL)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { EN, EN_LEGAL } = await import('../src/i18n-en.js');
  const src = await readFile(join(import.meta.dirname, '..', 'src', 'app', 'texterkennung.tsx'), 'utf8');
  const of = (k: string): string[] => [...src.matchAll(new RegExp(`\\b${k}\\('((?:[^'\\\\]|\\\\.)*)'`, 'g'))].map((m) => m[1] ?? '');
  assert.deepEqual(of('t').filter((d) => !Object.hasOwn(EN, d)), []);
  assert.deepEqual(of('tl').filter((d) => !Object.hasOwn(EN_LEGAL, d)), []);
  assert.ok(Object.hasOwn(EN, 'Text aus Foto erkennen'));
});
