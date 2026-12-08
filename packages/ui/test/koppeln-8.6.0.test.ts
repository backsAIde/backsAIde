import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/**
 * 8.6.0 (owner, 02.12.2026): pairing always uses the server's public address when it has one, however the PC's browser
 * reached the server (here: http://localhost/, like a LAN address). Home-network servers (own certificate, pin) keep the
 * address as before.
 */

before(() => {
  const w = installDom();
  // The page reads location (the browser's address); happy-dom has it on its window only.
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

const PIN = 'P'.repeat(43);

async function server(health: Record<string, unknown>): Promise<void> {
  // The page asks /v2/health once per page load; each case here stands for a new page.
  (await import('../src/public-origin.js')).forgetHealth();
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/v2/health')) return new Response(JSON.stringify({ ok: true, ...health }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.endsWith('/v2/pairings') && init?.method === 'POST') return new Response(JSON.stringify({ code: 'ABCD-EFGH', expiresAt: Date.now() + 600_000 }), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
}

async function pair(kind: string): Promise<HTMLElement> {
  const { h } = await import('preact');
  const { PairTab } = await import('../src/app/account.js');
  const root = await mount(h(PairTab, { say: () => undefined }));
  await tick(60);
  const btn = [...root.querySelectorAll('button')].find((b) => b.textContent === kind);
  assert.ok(btn, kind);
  btn.click();
  await until(() => root.querySelector('.card') !== null);
  return root;
}

test('8.6.0: public server: the pairing link and the Rechner-Agent text carry the public address, not the browser\'s', async () => {
  await server({ publicUrl: 'https://notizen.example.org' });
  const other = await pair('Anderes Gerät (Code)');
  assert.ok(other.textContent?.includes('https://notizen.example.org/koppeln#ABCD-EFGH'), other.textContent ?? '');
  assert.ok(!other.textContent?.includes('localhost/koppeln'));
  const rechner = await pair('Rechner für den Agenten');
  assert.equal(rechner.querySelector('.card ol strong')?.textContent, 'notizen.example.org');
});

test('8.6.0: home-network server (pin): the address stays as before, even if a public one were named', async () => {
  await server({ pin: PIN, lan: ['192.168.1.20'], publicUrl: 'https://notizen.example.org' });
  const other = await pair('Anderes Gerät (Code)');
  assert.ok(other.textContent?.includes('192.168.1.20/koppeln#ABCD-EFGH'), other.textContent ?? '');
  assert.ok(!other.textContent?.includes('notizen.example.org'));
});

test('8.6.0: without a public address (or an odd value) the browser\'s address stays', async () => {
  await server({ publicUrl: 'javascript:alert(1)' });
  const other = await pair('Anderes Gerät (Code)');
  assert.ok(other.textContent?.includes('http://localhost/koppeln#ABCD-EFGH'), other.textContent ?? '');
  const { publicUrlOf, shareOrigin } = await import('../src/public-origin.js');
  assert.equal(publicUrlOf({ publicUrl: 'https://a.example.org:8443' }), 'https://a.example.org:8443');
  for (const bad of ['http://a.example.org', 'https://a.example.org/x', 'https://user@a.example.org', null, 3]) assert.equal(publicUrlOf({ publicUrl: bad }), null, String(bad));
  assert.equal(shareOrigin('https://a.example.org', false, 'http://192.168.1.5:8484'), 'https://a.example.org');
  assert.equal(shareOrigin('https://a.example.org', true, 'https://192.168.1.5'), 'https://192.168.1.5');
  assert.equal(shareOrigin(null, false, 'http://192.168.1.5:8484'), 'http://192.168.1.5:8484');
});

test('8.6.0: the Claude connector address is the public one', async () => {
  await server({ publicUrl: 'https://notizen.example.org' });
  const { h } = await import('preact');
  const { KeysView } = await import('../src/app/account.js');
  const root = await mount(h(KeysView, { tab: 'claude', onTab: () => undefined, mfa: null, onMfa: () => undefined, onReserve: () => undefined, say: () => undefined }));
  await until(() => root.textContent?.includes('notizen.example.org') === true);
  assert.ok(root.textContent?.includes('https://notizen.example.org/mcp'), root.textContent ?? '');
});

test('8.6.0 (review LOW 3): the admin status page shows which address pairing uses', async () => {
  const { h } = await import('preact');
  const { PairingAddress } = await import('../src/app/zustand.js');
  const shown = async (): Promise<string> => {
    const root = await mount(h(PairingAddress, {}));
    await until(() => root.querySelector('[data-pairing-address]') !== null);
    return root.querySelector('[data-pairing-address]')?.textContent ?? '';
  };
  await server({ publicUrl: 'https://notizen.example.org' });
  assert.match(await shown(), /https:\/\/notizen\.example\.org/);
  await server({ publicUrl: null });
  assert.match(await shown(), /Keine bestätigte öffentliche Adresse/);
  await server({ publicUrl: 'https://notizen.example.org', pin: PIN, lan: [] });
  assert.match(await shown(), /Heimnetz-Server/);
});
