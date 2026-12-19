import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/**
 * 9.1.14 (probe server, 18.12.2026): in the app a pairing went through on the server, but the app showed "too many
 * devices" and then "code not valid" (the code was spent). Now a refusal after pairing has its own text, and a pairing
 * that needs a code of the authenticator app asks for it while the new key waits in the app.
 */

before(() => {
  const w = installDom();
  Object.defineProperty(globalThis, 'location', { value: w.location, configurable: true });
});

const mounted: HTMLElement[] = [];
afterEach(async () => {
  const { render } = await import('preact');
  for (const r of mounted.splice(0)) render(null, r);
  delete (window as { bsaBridge?: unknown }).bsaBridge;
});

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 250 && !cond(); i++) await tick(20);
}

/** A fake native side: answers each op with the next status of its list (the last one repeats). */
function fakeApp(answers: Record<string, number[]>, values: Record<string, string> = {}): string[] {
  const calls: string[] = [];
  const b = {
    onmessage: null as ((e: { data: string }) => void) | null,
    postMessage(raw: string) {
      const m = JSON.parse(raw) as { id: number; op: string; code?: string };
      calls.push(`${m.op}${m.code !== undefined ? `:${m.code}` : ''}`);
      const list = answers[m.op];
      const status = list ? (list.length > 1 ? list.shift() : list[0]) : 200;
      setTimeout(() => b.onmessage?.({ data: JSON.stringify({ id: m.id, status, value: values[m.op] ?? '' }) }), 0);
    },
  };
  (window as unknown as { bsaBridge: unknown }).bsaBridge = b;
  return calls;
}

async function type(el: HTMLInputElement, v: string): Promise<void> {
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  await tick(30);
}

test('9.1.14: a refusal after pairing is not "too many devices"', async () => {
  const { pairError, DEVICE_LIMIT, REFUSED_AFTER_PAIR } = await import('../src/app/auth.js');
  assert.equal(pairError(463), REFUSED_AFTER_PAIR);
  assert.notEqual(pairError(463), DEVICE_LIMIT);
  assert.equal(pairError(403), DEVICE_LIMIT, 'POST /v2/pair answers 403 only for device_limit');
  const { EN } = await import('../src/i18n-en.js');
  assert.ok(EN[REFUSED_AFTER_PAIR], 'English text for the new refusal');
});

test('9.1.14: a pairing that needs the authenticator code asks for it, and the code finishes it', async () => {
  const calls = fakeApp({ pair: [460], pairCode: [461, 200] });
  const { render, h } = await import('preact');
  const { Login } = await import('../src/app/auth.js');
  let done = 0;
  const root = document.createElement('div');
  document.body.appendChild(root);
  mounted.push(root);
  render(h(Login, { onDone: async () => { done++; } }), root);
  await tick(60);
  await type(root.querySelector('#srv') as HTMLInputElement, 'https://probe.example.org');
  await type(root.querySelector('#pcode-main') as HTMLInputElement, 'ABCD-EFGH');
  (root.querySelector('form.login-pair') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
  await until(() => root.querySelector('[data-pair-wait]') !== null);
  const wait = root.querySelector('[data-pair-wait]');
  assert.ok(wait, 'the code field for the authenticator app is shown');
  assert.match(wait?.textContent ?? '', /Gekoppelt/);
  assert.doesNotMatch(root.textContent ?? '', /Geräte und Claude-Anbindungen|nicht gültig oder abgelaufen/);

  await type(root.querySelector('#pair-totp') as HTMLInputElement, '111111');
  (root.querySelector('[data-pair-wait]') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
  await until(() => /stimmt nicht/.test(root.textContent ?? ''));
  assert.ok(root.querySelector('[data-pair-wait]'), 'a wrong code keeps the waiting pairing');

  await type(root.querySelector('#pair-totp') as HTMLInputElement, '222222');
  (root.querySelector('[data-pair-wait]') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
  await until(() => done > 0);
  assert.equal(done, 1, 'signed in');
  assert.deepEqual(calls.filter((c) => c.startsWith('pair')), ['pair:ABCD-EFGH', 'pairCode:111111', 'pairCode:222222'], 'the pairing code is sent once, then only the authenticator code');
});

test('9.1.14: a waiting pairing that is gone asks for a new pairing code', async () => {
  fakeApp({ pair: [460], pairCode: [401] });
  const { render, h } = await import('preact');
  const { Login, PAIR_WAIT_GONE } = await import('../src/app/auth.js');
  const root = document.createElement('div');
  document.body.appendChild(root);
  mounted.push(root);
  render(h(Login, { onDone: async () => undefined }), root);
  await tick(60);
  await type(root.querySelector('#srv') as HTMLInputElement, 'https://probe.example.org');
  await type(root.querySelector('#pcode-main') as HTMLInputElement, 'ABCD-EFGH');
  (root.querySelector('form.login-pair') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
  await until(() => root.querySelector('[data-pair-wait]') !== null);
  await type(root.querySelector('#pair-totp') as HTMLInputElement, '111111');
  (root.querySelector('[data-pair-wait]') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
  await until(() => (root.textContent ?? '').includes(PAIR_WAIT_GONE));
  assert.ok((root.textContent ?? '').includes(PAIR_WAIT_GONE));
  assert.equal(root.querySelector('[data-pair-wait]'), null, 'back to the pairing form');
});

test('9.1.15: the app fills in the address of the server it was downloaded from, with a note to confirm it', async () => {
  fakeApp({}, { apkServer: 'https://probe.example.org' });
  const { render, h } = await import('preact');
  const { Login, APK_SERVER_NOTE } = await import('../src/app/auth.js');
  const { t } = await import('../src/i18n.js');
  const root = document.createElement('div');
  document.body.appendChild(root);
  mounted.push(root);
  render(h(Login, { onDone: async () => undefined }), root);
  await until(() => (root.querySelector('#srv') as HTMLInputElement | null)?.value === 'https://probe.example.org');
  assert.equal((root.querySelector('#srv') as HTMLInputElement).value, 'https://probe.example.org');
  assert.ok((root.querySelector('[data-apk-server]')?.textContent ?? '').includes(t(APK_SERVER_NOTE)));
  // 9.1.16: with an address in the field the app offers to ask that server for an invitation (its page, in the browser).
  const ask = root.querySelector('[data-app-apply] a') as HTMLAnchorElement;
  assert.equal(ask.getAttribute('href'), 'https://probe.example.org/bewerben');
  assert.equal(ask.getAttribute('target'), '_blank');
  // No https address, no button.
  const srv = root.querySelector('#srv') as HTMLInputElement;
  srv.value = 'irgendwas';
  srv.dispatchEvent(new Event('input', { bubbles: true }));
  await until(() => root.querySelector('[data-app-apply]') === null);
  assert.equal(root.querySelector('[data-app-apply]'), null);
});
