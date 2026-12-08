import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/**
 * 9.0.0 part C (Verwaltung, Einstellungen) in a browser: the restart button only where the server restarts itself, with
 * a confirmation that says the server is locked afterwards; the Zustand tab with problems first and the switched-off
 * checks folded; the MAC line replaced by a hint in a container; no "Ergebnis: in Ordnung" before the first backup; the
 * raw code browser_only never shown.
 */

before(() => {
  const w = installDom();
  Object.defineProperty(globalThis, 'location', { value: w.location, configurable: true });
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
  await tick(60);
  return root;
}

type Call = { method: string; path: string; body: Record<string, unknown> | null };
function fakeFetch(answers: Record<string, { status: number; body: unknown }>): Call[] {
  const calls: Call[] = [];
  (globalThis as { fetch: unknown }).fetch = async (path: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, path, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null });
    const a = answers[`${method} ${path}`] ?? { status: 404, body: { error: 'not_found' } };
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
  };
  return calls;
}

const click = (el: Element | null | undefined): void => {
  assert.ok(el, 'element present');
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }) as unknown as Event);
};
const button = (root: ParentNode, text: string): HTMLButtonElement | undefined => [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

const REPORT = {
  overall: 'critical', at: Date.now(), history: [],
  checks: [
    { name: 'backup', state: 'green', value: 3 },
    { name: 'disk', state: 'red', value: 98 },
    { name: 'second', state: 'yellow', value: null, why: 'unreachable' },
    { name: 'tls', state: 'off', value: null },
    { name: 'pi', state: 'off', value: null },
    { name: 'wake', state: 'yellow', value: null, why: 'wol_off' },
  ],
};
const BASE = {
  'GET /v3/admin/zustand': { status: 200, body: REPORT },
  'GET /v3/admin/zustand/status-url': { status: 200, body: { enabled: false, createdAt: null } },
  'GET /v3/admin/zustand/lebenszeichen': { status: 403, body: { error: 'forbidden' } },
};

test('restart: no button when the server cannot start itself again', async () => {
  const { h } = await import('preact');
  const { RestartServer } = await import('../src/app/zustand.js');
  fakeFetch({ 'GET /v2/server/restart': { status: 200, body: { restartsItself: false, restarting: false } } });
  const root = await mount(h(RestartServer, { say: () => undefined }));
  assert.equal(root.querySelector('[data-server-restart]'), null);
});

test('restart: asks first, says the server is locked afterwards, sends confirm: true', async () => {
  const { h } = await import('preact');
  const { RestartServer } = await import('../src/app/zustand.js');
  const calls = fakeFetch({ 'GET /v2/server/restart': { status: 200, body: { restartsItself: true, restarting: false } }, 'POST /v2/server/restart': { status: 202, body: { ok: true, restarting: true } } });
  const said: string[] = [];
  const root = await mount(h(RestartServer, { say: (s: string) => said.push(s) }));
  click(root.querySelector('[data-server-restart]'));
  await tick(30);
  assert.match(document.body.textContent ?? '', /Danach ist der Server gesperrt, bis sich ein Admin anmeldet\./);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 0, 'nothing sent before the confirmation');
  click(button(document.body, 'Jetzt neu starten'));
  await tick(60);
  const post = calls.find((c) => c.method === 'POST');
  assert.deepEqual(post?.body, { confirm: true });
  assert.match(said.join(' '), /Der Server startet neu/);
  assert.equal((root.querySelector('[data-server-restart]') as HTMLButtonElement).disabled, true);
});

test('restart: the refusals 409 restarting / no_self_restart and browser_only in words', async () => {
  const { restartError } = await import('../src/app/zustand.js');
  const { ApiError } = await import('../src/api.js');
  assert.match(restartError(new ApiError(409, 'restarting', {})), /startet gerade schon neu/);
  assert.match(restartError(new ApiError(409, 'no_self_restart', {})), /kann sich nicht selbst neu starten/);
  const b = restartError(new ApiError(403, 'browser_only', {}));
  assert.match(b, /^Das geht nur am PC im Browser: Öffne dort deinen Server und dann Verwaltung › Zustand\.$/);
});

test('Zustand: problems first with a triangle and one step, fine checks, switched-off ones folded', async () => {
  const { h } = await import('preact');
  const { ZustandPanel } = await import('../src/app/zustand.js');
  fakeFetch({ ...BASE, 'GET /v2/server/restart': { status: 200, body: { restartsItself: false, restarting: false } } });
  const tabs: string[] = [];
  const root = await mount(h(ZustandPanel, { say: () => undefined, onTab: (t: string) => tabs.push(t) }));
  const problems = [...root.querySelectorAll('.z-problems li[data-check]')].map((l) => l.getAttribute('data-check'));
  assert.deepEqual(problems, ['disk', 'second', 'wake'], 'red before yellow');
  assert.match(root.querySelector('.z-problems h3')?.textContent ?? '', /3 Dinge brauchen dich/);
  assert.ok(root.querySelector('.z-problems li[data-check="disk"]  svg.warn-mark'), 'red triangle');
  // The long wake text: one sentence at once, the rest behind "Mehr erfahren".
  const wake = root.querySelector('.z-problems li[data-check="wake"]');
  assert.match(wake?.querySelector('.z-text > p')?.textContent ?? '', /^Dieser PC lässt sich nicht aufwecken: Bei keiner Netzwerkkarte ist/);
  assert.match(wake?.querySelector('details summary')?.textContent ?? '', /Mehr erfahren/);
  // One step for the backup checks: to the Sicherung tab.
  click(button(root.querySelector('li[data-check="second"]') as ParentNode, 'Sicherung öffnen'));
  assert.deepEqual(tabs, ['backup']);
  const off = root.querySelector('details.z-off') as HTMLDetailsElement;
  assert.equal(off.open, false, 'folded');
  assert.match(off.querySelector('summary')?.textContent ?? '', /2 Prüfungen ausgeschaltet/);
  assert.equal(root.querySelectorAll('.z-checks li[data-check]').length, REPORT.checks.length, 'every check once');
});

test('Aufwecken: in a container no MAC line, the hint names the computer Docker runs on', async () => {
  const { h } = await import('preact');
  const { ZustandPanel } = await import('../src/app/zustand.js');
  fakeFetch({ ...BASE, 'GET /v3/admin/wecken': { status: 200, body: { macs: [], posten: '', own: { macs: [], standby: null, container: true } } } });
  const root = await mount(h(ZustandPanel, { say: () => undefined }));
  assert.equal(root.querySelector('[data-wake-macs]'), null);
  assert.equal(root.querySelector('[data-wake-container]')?.textContent, 'backsAIde läuft in einem Container. Zum Aufwecken brauchst du die MAC-Adresse des Rechners, auf dem Docker läuft.');
  fakeFetch({ ...BASE, 'GET /v3/admin/wecken': { status: 200, body: { macs: [], posten: '', own: { macs: ['aa:bb:cc:dd:ee:ff'], standby: true, container: false } } } });
  const plain = await mount(h(ZustandPanel, { say: () => undefined }));
  // A loaded machine answers later than the first render; wait for the line instead of a fixed time.
  for (let i = 0; i < 100 && !plain.querySelector('[data-wake-macs]'); i++) await new Promise((r) => setTimeout(r, 20));
  assert.match(plain.querySelector('[data-wake-macs]')?.textContent ?? '', /aa:bb:cc:dd:ee:ff/);
  assert.equal(plain.querySelector('[data-wake-container]'), null);
});

const overview = (last: Record<string, unknown>) => ({
  primary: { path: '/mnt/sicherung', fromEnv: false, kept: 0, bytes: 0 },
  second: { path: null, fromEnv: false, kept: 0, reachable: null, last: null },
  keep: 14, last, history: [], restoreTest: null, busy: null, nextManualIn: 0,
});

test('Sicherung: before the first backup no result line, after one "Ergebnis: in Ordnung"', async () => {
  const { h } = await import('preact');
  const { SicherungPanel } = await import('../src/app/zustand.js');
  fakeFetch({ 'GET /v3/admin/sicherung': { status: 200, body: overview({ at: null, checkedAt: null, error: null, bytes: null, result: 'none' }) } });
  const none = await mount(h(SicherungPanel, { isOwner: true, say: () => undefined }));
  const text = none.querySelector('[data-backup-last]')?.textContent ?? '';
  assert.match(text, /Noch keine Sicherung geschrieben\./);
  assert.doesNotMatch(text, /Ergebnis/);
  fakeFetch({ 'GET /v3/admin/sicherung': { status: 200, body: overview({ at: '2026-12-07T03:00:00.000Z', checkedAt: null, error: null, bytes: 1024, result: 'ok' }) } });
  const ok = await mount(h(SicherungPanel, { isOwner: true, say: () => undefined }));
  assert.ok(ok.querySelector('[data-backup-result="ok"]'));
  assert.equal(ok.querySelector('[data-backup-result="ok"]')?.textContent, 'Ergebnis: in Ordnung');
});

test('Sicherung: the save button stands right next to its field, not at the far end of a row', async () => {
  const { h } = await import('preact');
  const { SicherungPanel } = await import('../src/app/zustand.js');
  fakeFetch({ 'GET /v3/admin/sicherung': { status: 200, body: overview({ at: null, checkedAt: null, error: null, bytes: null, result: 'none' }) } });
  const root = await mount(h(SicherungPanel, { isOwner: true, say: () => undefined }));
  for (const name of ['keep', 'primary', 'second']) {
    const line = root.querySelector(`input[name="${name}"]`)?.closest('label')?.parentElement;
    assert.equal(line?.className, 'field-line', name);
    assert.equal(line?.querySelector(':scope > button')?.textContent, 'Speichern');
  }
  assert.equal(root.querySelectorAll('.row').length, 0, 'no space-between rows for buttons');
});

test('browser_only never reaches the person as a code', async () => {
  const { browserOnlyText } = await import('../src/app/browser-only.js');
  assert.equal(browserOnlyText('Einstellungen › Erweiterungen'), 'Das geht nur am PC im Browser: Öffne dort deinen Server und dann Einstellungen › Erweiterungen.');
  const { readFile } = await import('node:fs/promises');
  for (const f of ['app/admin.tsx', 'app/zustand.tsx', 'app/apply.tsx', 'app/extensions.tsx', 'skills.tsx']) {
    const src = await readFile(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.ok(!src.includes("'Das geht nur im Browser.'"), `${f}: old wording`);
    assert.match(src, /browserOnlyText\(/, `${f}: uses the shared sentence`);
  }
});

test('Verwaltung: the Software block is no longer repeated under every tab (it stays under Über)', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../src/app/admin.tsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('OpenSourceInfo'));
});
