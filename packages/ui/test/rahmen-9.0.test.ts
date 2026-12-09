import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/** 9.0.0 part B: app frame (hints, tabs, keyboard, missing note, theme bridge). */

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

/** Counts every write to browser storage while `fn` runs. */
async function noStorage(fn: () => Promise<void>): Promise<void> {
  const writes: string[] = [];
  const spy = (name: string) => ({ setItem: (k: string) => writes.push(`${name}:${k}`), getItem: () => null, removeItem: () => undefined, clear: () => undefined, key: () => null, length: 0 });
  const g = globalThis as unknown as Record<string, unknown>;
  const old = { l: g.localStorage, s: g.sessionStorage };
  Object.defineProperty(globalThis, 'localStorage', { value: spy('local'), configurable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: spy('session'), configurable: true });
  const cookie = document.cookie;
  try {
    await fn();
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { value: old.l, configurable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { value: old.s, configurable: true });
  }
  assert.deepEqual(writes, [], 'nothing written to browser storage');
  assert.equal(document.cookie, cookie, 'no cookie set');
}

test('hints: order warning > security > tip, stable inside a kind', async () => {
  const { orderBanners } = await import('../src/app/hinweise.js');
  const list = [{ k: 'a', kind: 'tip' as const }, { k: 'b', kind: 'security' as const }, { k: 'c', kind: 'warn' as const }, { k: 'd', kind: 'security' as const }];
  assert.deepEqual(orderBanners(list).map((x) => x.k), ['c', 'b', 'd', 'a']);
});

test('security review 9.0.0: warnings are never folded away, other banners wait behind the link', async () => {
  const { orderBanners, visibleBanners } = await import('../src/app/hinweise.js');
  const list = orderBanners([{ k: 'tip', kind: 'tip' as const }, { k: 'reserve-used', kind: 'warn' as const }, { k: 'mfa', kind: 'security' as const }, { k: 'emergency', kind: 'warn' as const }]);
  const v = visibleBanners(list, false);
  assert.deepEqual(v.shown.map((x) => x.k), ['reserve-used', 'emergency']);
  assert.equal(v.more, 2);
  assert.equal(visibleBanners(list, true).shown.length, 4);
  const calm = visibleBanners(orderBanners([{ k: 'tip', kind: 'tip' as const }, { k: 'mfa', kind: 'security' as const }]), false);
  assert.deepEqual([calm.shown.map((x) => x.k), calm.more], [['mfa'], 1]);
  assert.deepEqual(visibleBanners([], false), { shown: [], more: 0 });
});

test('hints: fingerprints use only the characters the server takes and stay within 128', async () => {
  const { fingerprint } = await import('../src/app/hinweise.js');
  const ok = /^[A-Za-z0-9_.:,|=+-]{0,128}$/;
  assert.equal(fingerprint(['warning', 'backup=red', null]), 'warning|backup=red|-');
  assert.match(fingerprint(['Rechner „Büro“', 'v 1']), ok);
  const long = fingerprint(['x'.repeat(300)]);
  assert.match(long, ok);
  assert.ok(long.startsWith('h:'));
  assert.equal(fingerprint(['x'.repeat(300)]), long, 'stable');
  assert.notEqual(fingerprint(['x'.repeat(300)]), fingerprint(['x'.repeat(299) + 'y']));
});

test('hints: "Später" goes to the server (GET/POST /v3/me/hinweise), never into browser storage', async () => {
  const { dismissHint, loadSeenHints, seenHint } = await import('../src/app/hinweise.js');
  const calls: { url: string; method: string; body: unknown }[] = [];
  const kept: { id: string; fingerprint: string; until: string | null }[] = [];
  const old = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) as { id: string; fingerprint: string } : undefined;
    calls.push({ url, method: init?.method ?? 'GET', body });
    if (body) kept.push({ id: body.id, fingerprint: body.fingerprint, until: '2026-12-21T00:00:00Z' });
    return new Response(JSON.stringify({ seen: kept }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    await noStorage(async () => {
      assert.deepEqual(await loadSeenHints(), []);
      const after = await dismissHint('backup', 'none');
      assert.ok(after && seenHint(after, 'backup', 'none'));
      assert.equal(seenHint(after ?? [], 'backup', '2026-12-01'), false, 'new content: shown again');
    });
  } finally {
    globalThis.fetch = old;
  }
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), ['GET /v3/me/hinweise', 'POST /v3/me/hinweise']);
  // 9.1.0: kept until the content changes (seen or "Später" alike).
  assert.deepEqual(calls[1]?.body, { id: 'backup', fingerprint: 'none', days: null });
});

test('hints: an older server without the endpoint shows every banner', async () => {
  const { loadSeenHints, dismissHint } = await import('../src/app/hinweise.js');
  const old = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":"not_found"}', { status: 404 })) as typeof fetch;
  try {
    assert.deepEqual(await loadSeenHints(), []);
    assert.equal(await dismissHint('mfa', 'off'), null);
  } finally {
    globalThis.fetch = old;
  }
});

test('tabs: a choice list with the same values and the same onChange next to the tab row', async () => {
  const { h } = await import('preact');
  const { Tabs } = await import('../src/common.js');
  const got: string[] = [];
  const root = await mount(h(Tabs, { tabs: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }], value: 'a', onChange: (id: string) => got.push(id), label: 'Bereiche' }));
  const sel = root.querySelector('select.tabs-select') as HTMLSelectElement;
  assert.ok(sel, 'select is there');
  assert.equal(sel.getAttribute('aria-label'), 'Bereiche');
  assert.deepEqual([...sel.options].map((o) => o.value), ['a', 'b']);
  assert.equal(root.querySelectorAll('.tabs [role=tab]').length, 2, 'tab row unchanged');
  sel.value = 'b';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  (root.querySelector('[data-tab=b]') as HTMLButtonElement).click();
  assert.deepEqual(got, ['b', 'b']);
});

test('tabs: below 480 px the CSS shows the choice list and hides the tab row', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const block = /@media \(max-width: 480px\) \{\s*\.tabs\.tabs-c \{ display: none; \}\s*\.tabs-select \{ display: block; \}/;
  assert.match(css, block);
  assert.match(css, /\.tabs-select \{ display: none; width: 100%; \}/);
});

test('keyboard: open only with a focused editor and less than 70 % of the height', async () => {
  const { keyboardOpen } = await import('../src/app/keyboard.js');
  assert.equal(keyboardOpen(800, 500, true), true);
  assert.equal(keyboardOpen(800, 500, false), false, 'no editor focused');
  assert.equal(keyboardOpen(800, 700, true), false, 'only a small change');
  assert.equal(keyboardOpen(0, 0, true), false);
});

test('keyboard: `kb-open` on <html> follows the visible height and the editor focus', async () => {
  const { watchKeyboard } = await import('../src/app/keyboard.js');
  const listeners: Record<string, () => void> = {};
  let height = 800;
  const vv = { get height() { return height; }, addEventListener: (n: string, f: () => void) => { listeners[n] = f; }, removeEventListener: () => undefined };
  Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
  const ed = document.createElement('div');
  ed.className = 'cm-content';
  ed.tabIndex = 0;
  document.body.appendChild(ed);
  const stop = watchKeyboard(window);
  try {
    ed.focus();
    height = 400;
    listeners.resize?.();
    assert.ok(document.documentElement.classList.contains('kb-open'));
    height = 800;
    listeners.resize?.();
    assert.equal(document.documentElement.classList.contains('kb-open'), false);
    height = 400;
    ed.blur();
    listeners.resize?.();
    assert.equal(document.documentElement.classList.contains('kb-open'), false, 'no focus in the editor');
  } finally {
    stop();
    ed.remove();
  }
  assert.equal(document.documentElement.classList.contains('kb-open'), false);
});

test('missing note: names it and offers a new note with this name', async () => {
  const { h } = await import('preact');
  const { NoteView } = await import('../src/workspace/NoteView.js');
  const { Workspace } = await import('../src/workspace/state.js');
  const vault = { id: '0123456789abcdef', name: 'Test', kind: 'shared' as const, role: 'editor' as const, access: 'write' as const };
  const source = {
    vault, canMove: true, canPurge: true, live: false,
    changes: () => Promise.resolve({ rev: 1, changes: [] }),
    subscribe: () => () => undefined,
    save: () => Promise.resolve({ ok: true as const, rev: 2, merged: false }),
    remove: () => Promise.resolve(true), move: () => Promise.resolve('conflict' as const), moveFolder: () => Promise.resolve('conflict' as const),
    versions: () => Promise.resolve([]), version: () => Promise.resolve(null), restore: () => Promise.resolve(), trash: () => Promise.resolve([]), purge: () => Promise.resolve(),
    files: () => Promise.resolve([]), fileUrl: (h: string) => `/x/${h}`, upload: () => Promise.reject(new Error('no')),
    exportUrl: () => null, keepCopy: () => Promise.resolve(null), ensure: () => Promise.resolve(null),
  };
  const ws = new Workspace(source);
  const made: string[] = [];
  const actions = { openLink: () => undefined, openTag: () => undefined, rename: () => undefined, say: () => undefined, createNote: (p: string) => made.push(p) };
  const prefs = (await import('../src/settings-model.js')).DEFAULT_VAULT_PREFS;
  const root = await mount(h(NoteView, { ws, path: 'Ordner/Weg.md', prefs, readOnly: false, files: [], actions, mode: 'source', onMode: () => undefined }));
  assert.match(root.textContent ?? '', /Die Notiz „Weg“ gibt es nicht \(mehr\)\./);
  const btn = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Neue Notiz mit diesem Namen');
  assert.ok(btn);
  btn.click();
  assert.deepEqual(made, ['Ordner/Weg.md']);
});

test('theme bridge: the phone decides "Automatisch", the page reports the theme it shows', async () => {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    onmessage: null as ((e: { data: string }) => void) | null,
    postMessage(m: string) {
      const msg = JSON.parse(m) as Record<string, unknown>;
      sent.push(msg);
      const reply = msg.op === 'status' ? { id: msg.id, value: JSON.stringify({ configured: true, night: true }) } : { id: msg.id };
      setTimeout(() => this.onmessage?.({ data: JSON.stringify(reply) }), 0);
    },
  };
  (window as unknown as { bsaBridge?: unknown }).bsaBridge = bridge;
  try {
    const theme = await import('../src/theme.js');
    assert.equal(typeof window.__bsaTheme, 'function', 'defined when the module loads');
    const root = document.documentElement;
    theme.applyAppearance({ ...theme.DEFAULT_APPEARANCE, mode: 'auto' }, root);
    theme.watchPhoneTheme();
    await tick(20);
    assert.equal(root.dataset.theme, 'dark', 'night from the status op');
    assert.deepEqual(sent.filter((m) => m.op === 'theme').map((m) => m.mode).at(-1), 'dark');
    window.__bsaTheme?.('light');
    await tick(5);
    assert.equal(root.dataset.theme, 'light');
    assert.equal(sent.filter((m) => m.op === 'theme').at(-1)?.mode, 'light', 'the page answers with the theme it shows');
    theme.applyAppearance({ ...theme.DEFAULT_APPEARANCE, mode: 'dark' }, root);
    await tick(5);
    assert.equal(root.dataset.theme, 'dark', 'a fixed choice wins');
    assert.equal(sent.filter((m) => m.op === 'theme').at(-1)?.mode, 'dark', 'every change is reported');
  } finally {
    delete (window as unknown as { bsaBridge?: unknown }).bsaBridge;
  }
});

test('movable: a kept place is dropped only when the window got smaller and the box no longer fits', async () => {
  const { placementFits } = await import('../src/movable.js');
  const p = { x: 900, y: 100, w: 460, h: 300, vw: 1440, vh: 900 };
  assert.equal(placementFits(p, 1440, 900), true);
  assert.equal(placementFits(p, 1600, 1000), true, 'larger window');
  assert.equal(placementFits(p, 1000, 900), false, 'smaller window, box beyond the edge');
  assert.equal(placementFits({ ...p, x: 100 }, 1000, 900), true, 'smaller window, box still inside');
  assert.equal(placementFits({ ...p, x: -200 }, 1440, 900), true, 'a place the person chose stays');
});
