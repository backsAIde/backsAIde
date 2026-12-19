import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { installDom, tick } from './dom.js';

installDom();

/**
 * 9.1.20 (owner): Menü, E-Mail while the module is off. The browser switches it on with one button (the admin's
 * release first, then the person's own switch); the app only explains the way on the PC and changes nothing.
 */

const calls: string[] = [];
let meMail = false;
(globalThis as unknown as { fetch: unknown }).fetch = async (url: string, init?: { method?: string; body?: string }) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, '');
  calls.push(`${init?.method ?? 'GET'} ${path}${init?.body ? ` ${init.body}` : ''}`);
  const data = path === '/v2/health' ? { publicUrl: 'https://probe.example.org' } : path === '/v3/me' ? { modules: { mail: meMail } } : { ok: true };
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => data, text: async () => JSON.stringify(data) };
};

const { MailSetup } = await import('../src/app/modules-panel.js');
const { setModules } = await import('../src/app/modules.js');

async function draw(admin: boolean, inApp: boolean): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(MailSetup, { admin, inApp, say: () => undefined }), root);
  for (let i = 0; i < 20 && !root.firstChild; i++) await new Promise((r) => setTimeout(r, 10));
  await tick();
  await tick();
  return root;
}

test('app: only the way on the PC, with the server address; nothing is switched', async () => {
  setModules({ mail: false }, { mail: false });
  calls.length = 0;
  const root = await draw(true, true);
  assert.equal(root.querySelector('[data-mail-on]'), null, 'no switch in the app');
  for (let i = 0; i < 50 && !/probe\.example/.test(root.textContent ?? ''); i++) await new Promise((r) => setTimeout(r, 10));
  const guide = root.querySelector('[data-mail-guide]')?.textContent ?? '';
  assert.match(guide, /einmal am PC ein/);
  assert.match(guide, /https:\/\/probe\.example\.org/);
  assert.match(guide, /E-Mail einschalten/);
  assert.deepEqual(calls.filter((c) => c.startsWith('PUT')), []);
});

test('browser, admin, not released: one button releases for the server and switches on for the person, in that order', async () => {
  setModules({ mail: false }, { mail: false });
  calls.length = 0;
  const root = await draw(true, false);
  assert.equal(root.querySelector('[data-mail-guide]'), null);
  root.querySelector<HTMLButtonElement>('[data-mail-on]')?.click();
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(calls.filter((c) => c.startsWith('PUT')), [
    'PUT /v3/admin/modules {"modules":{"mail":true}}',
    'PUT /v3/me/modules {"modules":{"mail":true}}',
  ]);
});

test('browser, released but off for the person: only the own switch', async () => {
  setModules({ mail: false }, { mail: true });
  calls.length = 0;
  const root = await draw(false, false);
  root.querySelector<HTMLButtonElement>('[data-mail-on]')?.click();
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(calls.filter((c) => c.startsWith('PUT')), ['PUT /v3/me/modules {"modules":{"mail":true}}']);
});

test('not released and no admin: a plain note, no button', async () => {
  setModules({ mail: false }, { mail: false });
  for (const inApp of [false, true]) {
    const root = await draw(false, inApp);
    assert.ok(root.querySelector('[data-mail-blocked]'));
    assert.equal(root.querySelector('[data-mail-on]'), null);
  }
});
