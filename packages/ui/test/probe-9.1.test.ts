import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/** 9.1.0 probe server in the page: invitation page, locked-feature notice, idle texts, English texts. */

before(() => {
  const w = installDom();
  Object.defineProperty(globalThis, 'location', { value: w.location, configurable: true });
  Object.defineProperty(globalThis, 'history', { value: w.history, configurable: true });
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

test('invitation page: check, rules and 18+, redeem shows the app pairing code once and the token leaves the address', async () => {
  const { h } = await import('preact');
  const { InvitePage } = await import('../src/app/probe.js');
  window.location.hash = '#abcDEF_123-x';
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const old = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: { body?: string }) => {
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ url, body });
    // 9.2.0: the page asks the ordinary invitation first; a probe server answers invites_off.
    if (url === '/v3/invite/check') return new Response(JSON.stringify({ error: 'invites_off' }), { status: 404 });
    if (url === '/v3/probe/invite/check') return new Response(JSON.stringify({ accessDays: 14, linkUntil: new Date(Date.now() + 3600_000).toISOString() }), { status: 200 });
    if (url === '/v3/probe/invite/redeem') return new Response(JSON.stringify({ pairing: { code: 'BROWSER-CODE', expiresAt: Date.now() + 600_000 }, app: { code: 'APP-CODE-123', expiresAt: Date.now() + 600_000 }, until: new Date(Date.now() + 14 * 86400_000).toISOString() }), { status: 200 });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  try {
    const root = await mount(h(InvitePage, {}));
    for (let i = 0; i < 100 && !root.querySelector('form'); i++) await tick(20);
    assert.equal(calls.find((c) => c.url === '/v3/probe/invite/check')?.body.token, 'abcDEF_123-x');
    const submit = root.querySelector('button[type=submit]') as HTMLButtonElement;
    assert.ok(submit.disabled, 'no redeem without name, rules and age');
    const name = root.querySelector('#inv-name') as HTMLInputElement;
    name.value = 'Eva';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    for (const c of root.querySelectorAll<HTMLInputElement>('input[type=checkbox]')) {
      c.checked = true;
      c.dispatchEvent(new Event('change', { bubbles: true }));
    }
    for (let i = 0; i < 50 && submit.disabled; i++) await tick(20);
    assert.ok(!submit.disabled);
    (root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 100 && !root.querySelector('[data-pairing-code]'); i++) await tick(20);
    const redeem = calls.find((c) => c.url === '/v3/probe/invite/redeem');
    assert.deepEqual(redeem?.body, { token: 'abcDEF_123-x', name: 'Eva', adult: true, rules: true });
    assert.equal(root.querySelector('[data-pairing-code]')?.textContent, 'APP-CODE-123');
    assert.ok(root.querySelector('[data-probe-app] .qr svg'), 'QR code for the app');
    assert.ok(root.querySelector('a.btn.primary[href="/koppeln#BROWSER-CODE"]'), 'sign in in this browser');
    // 9.1.16: on the phone one tap hands address and code to the app (only fills them in there).
    const openApp = (root.querySelector('[data-open-app]') as HTMLAnchorElement).getAttribute('href') ?? '';
    assert.match(openApp, /^backsaide:\/\/pair\?server=[^&]+&code=APPCODE123$/);
    // 9.1.15: the browser code is shown too, for a PC when the link was redeemed on a phone.
    assert.equal(root.querySelector('[data-browser-code]')?.textContent, 'BROWSER-CODE');
    assert.ok((root.querySelector('[data-probe-browser]')?.textContent ?? '').includes('Weitere Möglichkeiten'));
    assert.equal(location.hash, '', 'the used token leaves the address bar');
  } finally {
    globalThis.fetch = old;
  }
});

test('invitation page: a used link says so and shows no form', async () => {
  const { h } = await import('preact');
  const { InvitePage } = await import('../src/app/probe.js');
  window.location.hash = '#used';
  const old = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":"invite_used"}', { status: 410 })) as typeof fetch;
  try {
    const root = await mount(h(InvitePage, {}));
    assert.match(root.textContent ?? '', /schon benutzt/);
    assert.equal(root.querySelector('form'), null);
  } finally {
    globalThis.fetch = old;
  }
});

test('403 probe_locked raises the page notice; the notice links to the guide', async () => {
  const { api, PROBE_LOCKED_EVENT } = await import('../src/api.js');
  const { h } = await import('preact');
  const { ProbeLockedDialog, INSTALL_URL } = await import('../src/app/probe.js');
  let seen = 0;
  const on = (): void => void seen++;
  window.addEventListener(PROBE_LOCKED_EVENT, on);
  const old = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"error":"probe_locked","message":"x"}', { status: 403 })) as typeof fetch;
  try {
    await assert.rejects(api('POST', '/v3/mail/accounts', {}));
    assert.equal(seen, 1);
  } finally {
    globalThis.fetch = old;
    window.removeEventListener(PROBE_LOCKED_EVENT, on);
  }
  const root = await mount(h(ProbeLockedDialog, { onClose: () => undefined }));
  assert.match(root.ownerDocument.body.textContent ?? '', /nur auf deinem eigenen backsAIde-Server/);
  assert.ok([...root.ownerDocument.querySelectorAll('a')].some((a) => a.getAttribute('href') === INSTALL_URL));
});

test('idle texts for testers and every new text has an English version', async () => {
  const { idleNotice } = await import('../src/app/idle.js');
  assert.match(idleNotice({ minutes: 12, terminals: false, probe: true }), /Probe-Server werden auf das Beispiel zurückgesetzt/);
  const { EN, EN_SECURITY } = await import('../src/i18n-en.js');
  const { PROBE_RULES } = await import('../src/app/probe.js');
  for (const r of PROBE_RULES) assert.ok(EN[r], r);
  for (const k of ['Ich bin noch da', 'Einladungen', 'Nur auf deinem eigenen Server', 'Zurücksetzen wegen Untätigkeit']) assert.ok(EN[k], k);
  assert.ok(EN_SECURITY['Gültig bis {time} Uhr, einmalig. Gib ihn niemandem weiter.']);
});

test('9.2.0 invitation page of an ordinary server: name only, no probe rules, the ordinary redeem', async () => {
  const { h } = await import('preact');
  const { InvitePage } = await import('../src/app/probe.js');
  window.location.hash = '#normalTOKEN_1';
  const calls: string[] = [];
  const old = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    calls.push(url);
    if (url === '/v3/invite/check') return new Response(JSON.stringify({ linkUntil: new Date(Date.now() + 3600_000).toISOString() }), { status: 200 });
    if (url === '/v3/invite/redeem') return new Response(JSON.stringify({ pairing: { code: 'BROWSER-CODE', expiresAt: Date.now() + 600_000 }, app: { code: 'APP-CODE-9', expiresAt: Date.now() + 600_000 } }), { status: 201 });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  try {
    const root = await mount(h(InvitePage, {}));
    for (let i = 0; i < 100 && !root.querySelector('form'); i++) await tick(20);
    assert.match(root.textContent ?? '', /Einladung zu backsAIde/);
    assert.equal(root.querySelector('.probe-rules'), null);
    assert.equal(root.querySelectorAll('input[type=checkbox]').length, 0);
    const name = root.querySelector('#inv-name') as HTMLInputElement;
    name.value = 'Nora';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    const submit = root.querySelector('button[type=submit]') as HTMLButtonElement;
    for (let i = 0; i < 50 && submit.disabled; i++) await tick(20);
    submit.click();
    for (let i = 0; i < 100 && !root.querySelector('[data-invite-ready]'); i++) await tick(20);
    assert.ok(root.querySelector('[data-invite-ready]'));
    assert.ok(calls.includes('/v3/invite/redeem'));
    assert.ok(!calls.some((c) => c.startsWith('/v3/probe/')));
  } finally {
    globalThis.fetch = old;
  }
});
