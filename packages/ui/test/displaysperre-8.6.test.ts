import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/**
 * 8.6.0 (security review, M2): the browser's device list (Schlüssel › Geräte) shows which own device confirms PC starts
 * with its screen lock, since when, and lets the person remove it there.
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

const calls: string[] = [];
let finger: number | undefined = Date.UTC(2026, 11, 2, 12);

function server(): void {
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const m = init?.method ?? 'GET';
    calls.push(`${m} ${u.replace(/^https?:\/\/[^/]+/, '')}`);
    const ok = (b: unknown): Response => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.endsWith('/v2/tokens') && m === 'GET') {
      return ok({ current: '1111111111111111', tokens: [
        { id: '1111111111111111', label: 'Laptop', kind: 'browser', lastUsed: null },
        { id: '2222222222222222', label: 'Handy', kind: 'app', lastUsed: null, ...(finger !== undefined ? { finger } : {}) },
      ] });
    }
    if (u.endsWith('/v3/devices/2222222222222222/finger') && m === 'DELETE') {
      finger = undefined;
      return ok({ removed: true });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
}

test('the device with a screen-lock key shows it and can lose it after a confirmation', async () => {
  server();
  const { h, render } = await import('preact');
  const { DevicesTab } = await import('../src/app/account.js');
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(DevicesTab, { mfa: null, say: () => undefined }), root);
  mounted.push(root);
  for (let i = 0; i < 100 && !root.textContent?.includes('Handy'); i++) await tick(10);
  const rows = [...root.querySelectorAll('.row')];
  const phone = rows.find((r) => r.textContent?.includes('Handy'));
  const laptop = rows.find((r) => r.textContent?.includes('Laptop'));
  assert.ok(phone && laptop);
  assert.match(phone.textContent ?? '', /Displaysperre eingerichtet seit 02\.12\.2026/);
  assert.doesNotMatch(laptop.textContent ?? '', /Displaysperre/);
  const remove = [...phone.querySelectorAll('button')].find((b) => b.textContent === 'Displaysperre entfernen');
  assert.ok(remove);
  remove.click();
  let okBtn: HTMLButtonElement | undefined;
  for (let i = 0; i < 100 && !okBtn; i++) {
    await tick(10);
    okBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Entfernen');
  }
  assert.ok(okBtn, 'asks first');
  assert.ok(!calls.some((c) => c.startsWith('DELETE')), 'nothing removed before the confirmation');
  okBtn.click();
  for (let i = 0; i < 100 && root.textContent?.includes('Displaysperre eingerichtet'); i++) await tick(10);
  assert.ok(calls.includes('DELETE /v3/devices/2222222222222222/finger'));
  assert.doesNotMatch(root.textContent ?? '', /Displaysperre eingerichtet/);
});
