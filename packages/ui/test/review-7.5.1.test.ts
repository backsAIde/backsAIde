import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/**
 * 7.5.1 (security review and Playwright run): confirming the Claude sign-in needs a fresh authenticator code and shows a
 * strong warning and the client; the admin banner names only checks that need action (not a first backup that is only
 * due).
 */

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

function input(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

const button = (root: HTMLElement, text: string): HTMLButtonElement => [...root.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement;

test('Claude connect: strong warning, client and age shown; "Claude verbinden" needs the authenticator code, which is sent', async () => {
  const { h } = await import('preact');
  const { ClaudeConnectConfirm } = await import('../src/app/claude.js');
  const said: string[] = [];
  const calls = fakeFetch({
    'POST /v3/claude-connect/check': { status: 200, body: { browser: 'Chrome · Windows', address: '203.0.113.9', sameNetwork: false, startedAt: Date.now() - 20_000, ageSeconds: 20, client: { name: 'Claude', registeredAt: Date.now() - 60_000 } } },
    'POST /v3/claude-connect/confirm': { status: 200, body: { ok: true } },
  });
  const root = await mount(h(ClaudeConnectConfirm, { say: (m: string) => said.push(m) }));
  input(root.querySelector('input[name="claude-code"]') as HTMLInputElement, 'abcd-efgh');
  await tick(20);
  button(root, 'Prüfen').click();
  await tick(60);
  const text = root.textContent ?? '';
  assert.ok(text.includes('Niemand, auch kein Admin, fragt dich jemals nach diesem Code.'));
  assert.ok(text.includes('Anfrage von: Claude (angemeldet am'));
  assert.ok(text.includes('vor 20 Sekunden'));
  assert.ok(text.includes('Bist du nicht selbst gerade an diesem anderen Gerät: Ablehnen.'));
  assert.ok(!text.includes('Das ist normal'), 'the old soothing wording is gone');
  assert.equal(button(root, 'Claude verbinden').disabled, true, 'no code, no confirming');
  input(root.querySelector('input[name="claude-totp"]') as HTMLInputElement, '123 456');
  await tick(20);
  assert.equal(button(root, 'Claude verbinden').disabled, false);
  button(root, 'Claude verbinden').click();
  await tick(60);
  const confirm = calls.find((c) => c.path === '/v3/claude-connect/confirm');
  assert.deepEqual(confirm?.body, { code: 'abcd-efgh', allow: true, totp: '123 456' });
  assert.ok(said.some((s) => s.startsWith('Bestätigt.')));
});

test('Claude connect: a wrong authenticator code keeps the dialog and says why; refusing sends no code', async () => {
  const { h } = await import('preact');
  const { ClaudeConnectConfirm } = await import('../src/app/claude.js');
  const said: string[] = [];
  const calls = fakeFetch({
    'POST /v3/claude-connect/check': { status: 200, body: { browser: '', address: '127.0.0.1', sameNetwork: true, startedAt: Date.now(), client: null } },
    'POST /v3/claude-connect/confirm': { status: 401, body: { error: 'totp_invalid' } },
  });
  const root = await mount(h(ClaudeConnectConfirm, { say: (m: string) => said.push(m) }));
  input(root.querySelector('input[name="claude-code"]') as HTMLInputElement, 'ABCDEFGH');
  await tick(20);
  button(root, 'Prüfen').click();
  await tick(60);
  assert.ok((root.textContent ?? '').includes('Anfrage von: unbekanntes Programm'));
  input(root.querySelector('input[name="claude-totp"]') as HTMLInputElement, '000000');
  await tick(20);
  button(root, 'Claude verbinden').click();
  await tick(60);
  assert.ok(said.some((s) => s.includes('Authenticator-App stimmt nicht')), said.join(' | '));
  assert.ok(root.querySelector('[role="alertdialog"]'), 'the dialog stays');
  button(root, 'Ablehnen').click();
  await tick(60);
  assert.deepEqual(calls.filter((c) => c.path === '/v3/claude-connect/confirm').at(-1)?.body, { code: 'ABCDEFGH', allow: false });
});

test('admin banner: only red checks and yellow ones that need action; a first backup that is only due is no reason', async () => {
  const { zustandBannerChecks, zustandBannerText } = await import('../src/app/zustand.js');
  type S = 'off' | 'green' | 'yellow' | 'red';
  const r = (checks: { name: string; state: S; why?: string }[], overall: 'ok' | 'warning' | 'critical' = 'warning') => ({ overall, at: 0, history: [], checks: checks.map((c) => ({ value: null, ...c })) });
  assert.deepEqual(zustandBannerChecks(r([{ name: 'backup', state: 'yellow', why: 'pending' }, { name: 'disk', state: 'green' }])), []);
  assert.deepEqual(zustandBannerChecks(r([{ name: 'backup', state: 'yellow', why: 'no_target' }])).map((c) => c.name), ['backup']);
  assert.deepEqual(zustandBannerChecks(r([{ name: 'second', state: 'yellow', why: 'unreachable' }, { name: 'backup', state: 'yellow', why: 'pending' }])).map((c) => c.name), ['second']);
  assert.deepEqual(zustandBannerChecks(r([{ name: 'backup', state: 'red', why: 'old' }], 'critical')).map((c) => c.name), ['backup']);
  const text = zustandBannerText(r([{ name: 'second', state: 'yellow', why: 'unreachable' }, { name: 'backup', state: 'yellow', why: 'pending' }]));
  assert.ok(text.includes('Zweiter Ort') && !text.includes('Sicherung,'), text);
});
