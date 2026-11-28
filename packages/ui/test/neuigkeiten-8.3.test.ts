import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/** 8.3.0: the "Was ist neu" dialog: both badges when a version is both, a dialog with focus, "Verstanden" tells the server. */

before(() => {
  installDom();
});

const mounted: HTMLElement[] = [];
afterEach(async () => {
  const { render } = await import('preact');
  for (const r of mounted.splice(0)) render(null, r);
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

/** Waits until `cond` holds (at most 5 s): a fixed wait was too short while many test files ran at the same time. */
async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 250 && !cond(); i++) await tick(20);
}

const ITEMS = [
  { version: '8.4.0', date: '2026-12-10', kind: ['security' as const], items: ['Lücke geschlossen'] },
  { version: '8.3.0', date: '2026-11-28', kind: ['features' as const, 'security' as const], items: ['Neu: Was ist neu', '<b>kein HTML</b>'] },
];

test('dialog shows every version with its badges, focuses "Verstanden", which marks the notes as seen', async () => {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${String(url)}`);
    return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const { h } = await import('preact');
  const { NewsDialog } = await import('../src/app/neuigkeiten.js');
  let closed = 0;
  const root = await mount(h(NewsDialog, { items: ITEMS, onClose: () => closed++ }));
  await until(() => document.activeElement?.textContent === 'Verstanden');
  const dialog = root.querySelector('[role=dialog]');
  assert.ok(dialog, 'a dialog');
  assert.equal(dialog?.getAttribute('aria-modal'), 'true');
  assert.equal(dialog?.getAttribute('aria-label'), 'Was ist neu');
  const entries = [...root.querySelectorAll('.news-entry')];
  assert.equal(entries.length, 2);
  assert.deepEqual([...(entries[0]?.querySelectorAll('.news-badge') ?? [])].map((b) => b.textContent), ['Sicherheitsupdate']);
  assert.deepEqual([...(entries[1]?.querySelectorAll('.news-badge') ?? [])].map((b) => b.textContent), ['Sicherheitsupdate', 'Neue Funktionen']);
  // Plain text only: markup in a note stays text.
  assert.equal(root.querySelector('.news-entry b'), null);
  assert.ok(root.textContent?.includes('<b>kein HTML</b>'));
  const ok = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Verstanden') as HTMLButtonElement;
  assert.equal(document.activeElement, ok, '"Verstanden" has the focus');
  ok.click();
  await until(() => calls.length > 0 && closed > 0);
  assert.deepEqual(calls, ['POST /v3/me/neuigkeiten/gesehen']);
  assert.equal(closed, 1);
});

test('loading asks for the unseen notes in the page language; errors show nothing', async () => {
  const urls: string[] = [];
  globalThis.fetch = (async (url: string | URL) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ current: '8.3.0', unseen: ITEMS }), { status: 200 });
  }) as typeof fetch;
  const { loadUnseenNews } = await import('../src/app/neuigkeiten.js');
  const { setLang } = await import('../src/i18n.js');
  setLang('en');
  try {
    assert.equal((await loadUnseenNews()).length, 2);
    assert.deepEqual(urls, ['/v3/me/neuigkeiten?lang=en']);
  } finally {
    setLang('de');
  }
  globalThis.fetch = (async () => new Response('{"error":"mcp_key"}', { status: 403 })) as typeof fetch;
  assert.deepEqual(await loadUnseenNews(), []);
});
