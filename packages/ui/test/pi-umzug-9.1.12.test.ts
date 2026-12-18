import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/**
 * 9.1.12 (move back to the Pi, 17.12.2026): the page names the real reason when a pairing code is not made, warns when
 * it was opened over another address than the server's (403 cross_origin looked like a device limit), and a code that
 * does not get past the second factor asks for the authenticator code instead of reading "code not valid".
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

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 250 && !cond(); i++) await tick(20);
}

type Handler = (url: string, init?: RequestInit) => Response | undefined;
const reply = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function server(health: Record<string, unknown>, more: Handler = () => undefined): Promise<string[]> {
  (await import('../src/public-origin.js')).forgetHealth();
  const seen: string[] = [];
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    seen.push(`${init?.method ?? 'GET'} ${u.replace(/^https?:\/\/[^/]+/, '')} ${typeof init?.body === 'string' ? init.body : ''}`);
    if (u.endsWith('/v2/health')) return reply(200, { ok: true, ...health });
    return more(u, init) ?? reply(404, { error: 'not_found' });
  }) as typeof fetch;
  return seen;
}

test('9.1.12: pairing error texts name the cause (cross_origin, signed out, too many, other)', async () => {
  const { pairCodeError } = await import('../src/app/account.js');
  const { ApiError } = await import('../src/api.js');
  const { pairError, waitText, WRONG_ADDRESS, DEVICE_LIMIT } = await import('../src/app/auth.js');
  assert.equal(pairCodeError(new ApiError(403, 'cross_origin', {})), WRONG_ADDRESS);
  assert.match(pairCodeError(new ApiError(401, 'unauthorized', {})), /Anmeldung gilt nicht mehr/);
  assert.match(pairCodeError(new ApiError(429, 'too_many_open_codes', {})), /zu viele Koppelcodes/);
  assert.equal(pairCodeError(new ApiError(403, 'device_limit', { message: 'Grenze' })), 'Grenze');
  assert.match(pairCodeError(new ApiError(500, 'internal', {})), /Fehler internal/);
  assert.doesNotMatch(pairCodeError(new ApiError(500, 'internal', {})), /zu viele/);
  assert.equal(pairError(403, 'cross_origin'), WRONG_ADDRESS);
  assert.equal(pairError(403), DEVICE_LIMIT, 'the app hands on only the status');
  assert.equal(waitText(new ApiError(403, 'cross_origin', {})), WRONG_ADDRESS);
});

test('9.1.12: the sign-in page warns when opened over another address than the public one', async () => {
  const { h } = await import('preact');
  const { WrongAddress } = await import('../src/app/auth.js');
  await server({ publicUrl: 'https://notizen.example.org' });
  const other = await mount(h(WrongAddress, {}));
  await until(() => other.querySelector('[data-wrong-address]') !== null);
  assert.equal(other.querySelector('[data-wrong-address] a')?.getAttribute('href'), 'https://notizen.example.org');
  // Same name and port as this page (the scheme does not count, as on the server).
  await server({ publicUrl: `https://${location.host}` });
  const same = await mount(h(WrongAddress, {}));
  await tick(120);
  assert.equal(same.querySelector('[data-wrong-address]'), null, 'same host: no warning');
  await server({});
  const none = await mount(h(WrongAddress, {}));
  await tick(120);
  assert.equal(none.querySelector('[data-wrong-address]'), null, 'no public address: no warning');
});

test('9.1.12: emergency page: a failed pairing code shows the real cause, not "too many codes"', async () => {
  const { h } = await import('preact');
  const { ReserveMode } = await import('../src/app/account.js');
  await server({}, (u, init) => {
    if (u.endsWith('/v2/tokens')) return reply(200, { tokens: [], current: 'x' });
    if (u.endsWith('/v2/pairings') && init?.method === 'POST') return reply(401, { error: 'unauthorized' });
    return undefined;
  });
  const root = await mount(h(ReserveMode, { onLogout: () => undefined }));
  const btn = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Koppelcode erzeugen');
  assert.ok(btn);
  btn.click();
  await until(() => root.querySelector('.err') !== null);
  const text = root.querySelector('.err')?.textContent ?? '';
  assert.match(text, /Anmeldung gilt nicht mehr/);
  assert.doesNotMatch(text, /zu viele/);
});

test('9.1.12: a pairing code that does not pass the second factor asks for the authenticator code (browser)', async () => {
  const { h } = await import('preact');
  const { Login } = await import('../src/app/auth.js');
  let sessions = 0;
  const seen = await server({}, (u, init) => {
    if (u.endsWith('/v2/pair') && init?.method === 'POST') return reply(201, { token: 'aaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' });
    if (u.endsWith('/v2/session') && init?.method === 'POST') {
      sessions++;
      const b = JSON.parse(String(init.body)) as { code?: string };
      return b.code === '123456' ? reply(200, { ok: true }) : reply(401, { error: 'totp_required' });
    }
    return undefined;
  });
  let done = 0;
  const root = await mount(h(Login, { onDone: async () => { done++; } }));
  (root.querySelector('button.welcome-next') as HTMLButtonElement | null)?.click();
  await until(() => root.querySelector('button.more-ways') !== null);
  (root.querySelector('button.more-ways') as HTMLButtonElement | null)?.click();
  await until(() => document.getElementById('pcode') !== null);
  const pcode = document.getElementById('pcode') as HTMLInputElement;
  pcode.value = 'ABCD-EFGH';
  pcode.dispatchEvent(new Event('input', { bubbles: true }));
  await tick(30);
  pcode.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await until(() => document.getElementById('totp') !== null);
  assert.ok(document.getElementById('totp'), 'the code field is shown');
  assert.equal(document.querySelector('.err')?.textContent?.includes('Koppelcode nicht gültig') ?? false, false);
  assert.equal(done, 0);
  const totp = document.getElementById('totp') as HTMLInputElement;
  totp.value = '123456';
  totp.dispatchEvent(new Event('input', { bubbles: true }));
  await tick(30);
  totp.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await until(() => done > 0);
  assert.equal(done, 1, 'signed in with the new key and the code');
  assert.equal(sessions, 2);
  assert.equal(seen.filter((s) => s.startsWith('POST /v2/pair ')).length, 1, 'the spent code is not sent again');
  for (const k of ['localStorage', 'sessionStorage'] as const) {
    const s = (globalThis as unknown as Record<string, Storage | undefined>)[k];
    if (s) for (let i = 0; i < s.length; i++) assert.ok(!String(s.getItem(s.key(i) ?? '')).includes('aaaaaaaaaaaaaaaa'), `${k} holds no key`);
  }
});

test('9.1.12: the keys page points to the own key to write down', async () => {
  const { h } = await import('preact');
  const { DevicesTab } = await import('../src/app/account.js');
  await server({}, (u) => (u.endsWith('/v2/tokens') ? reply(200, { tokens: [], current: 'x' }) : undefined));
  const root = await mount(h(DevicesTab, { mfa: null, say: () => undefined }));
  assert.ok(root.querySelector('[data-own-key-hint]'));
});
