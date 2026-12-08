import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/**
 * 7.5 "Bewerbung mit Freigabe" in the page: the form explains every field, the consent box is not ticked and the button
 * waits for it, the consent text comes from the server and its hash is sent; the status link is shown once (and never
 * written to browser storage); a locked server says "zurzeit nicht möglich"; the status page offers the pairing code.
 */

before(() => {
  const w = installDom();
  // The pages build links from the address of the page.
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

const CONSENT = { version: '2026-11-24-entwurf', de: { text: 'Ich mache diese Angaben freiwillig und willige ein, dass der Betreiber sie zur Prüfung meiner Bewerbung speichert.', sha256: 'a'.repeat(64) }, en: { text: 'I give this information voluntarily.', sha256: 'b'.repeat(64) } };

test('apply page: consent box unticked, button waits for it, consent hash sent, link shown once and not stored', async () => {
  const { h } = await import('preact');
  const { ApplyPage } = await import('../src/app/apply.js');
  const calls = fakeFetch({
    'GET /v3/apply': { status: 200, body: { available: true, intro: 'Hallo Runde', consent: CONSENT, max: { name: 80, message: 1000, contact: 200 } } },
    'POST /v3/apply': { status: 201, body: { token: 'T'.repeat(43) } },
  });
  const root = await mount(h(ApplyPage, {}));
  // 9.0.0: wait for the loaded page instead of a fixed 60 ms (failed once under the load of the full test run)
  for (let i = 0; i < 40 && !root.textContent?.includes('Hallo Runde'); i++) await tick(50);
  assert.ok(root.textContent?.includes('Hallo Runde'));
  assert.ok(root.textContent?.includes(CONSENT.de.text));
  assert.ok(root.textContent?.includes('Wirst du angenommen, ist das dein Anzeigename'));
  const [box, age] = [...root.querySelectorAll('input[type=checkbox]')] as HTMLInputElement[];
  if (!box || !age) throw new Error('two boxes expected');
  assert.equal(box.checked, false);
  assert.equal(age.checked, false);
  assert.ok(root.textContent?.includes('Ich bin mindestens 16 Jahre alt.'));
  const send = root.querySelector('button[type=submit]') as HTMLButtonElement;
  assert.equal(send.disabled, true);
  assert.ok(root.querySelector('a[href="/legal/datenschutz"]'));
  const name = root.querySelector('#ap-name') as HTMLInputElement;
  name.value = 'Anna';
  name.dispatchEvent(new Event('input', { bubbles: true }));
  box.checked = true;
  box.dispatchEvent(new Event('change', { bubbles: true }));
  await tick(20);
  // 7.5.0: the button still waits for the second box (at least 16 years old).
  assert.equal(send.disabled, true);
  age.checked = true;
  age.dispatchEvent(new Event('change', { bubbles: true }));
  await tick(20);
  assert.equal(send.disabled, false);
  (root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick(60);
  const post = calls.find((c) => c.method === 'POST');
  assert.deepEqual(post?.body, { name: 'Anna', message: '', contact: '', website: '', consent: true, age16: true, consentHash: CONSENT.de.sha256 });
  const link = root.querySelector('[data-status-link]')?.textContent ?? '';
  assert.match(link, /\/bewerben-status#T{43}$/);
  assert.ok(root.textContent?.includes('nur dieses eine Mal'));
  assert.equal(window.localStorage.length, 0);
  assert.equal(window.sessionStorage.length, 0);
});

test('apply page: a locked server says the application is not possible right now', async () => {
  const { h } = await import('preact');
  const { ApplyPage } = await import('../src/app/apply.js');
  fakeFetch({ 'GET /v3/apply': { status: 200, body: { available: false, reason: 'locked' } } });
  const root = await mount(h(ApplyPage, {}));
  assert.ok(root.textContent?.includes('zurzeit nicht möglich'));
  assert.equal(root.querySelector('form'), null);
});

test('status page: accepted, the code is picked up and shown with the way to sign in', async () => {
  const { h } = await import('preact');
  const { ApplyStatusPage } = await import('../src/app/apply.js');
  window.location.hash = `#${'S'.repeat(43)}`;
  const calls = fakeFetch({
    'POST /v3/apply/status': { status: 200, body: { status: 'angenommen', eingegangen: '2026-11-24', entschieden: '2026-11-24', abholbar: true, abgeholt: false, zurueckziehbar: true } },
    'POST /v3/apply/pickup': { status: 201, body: { code: 'ABCD-EFGH', expiresAt: Date.now() + 600_000 } },
  });
  const root = await mount(h(ApplyStatusPage, {}));
  assert.deepEqual(calls[0]?.body, { token: 'S'.repeat(43) });
  const pick = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Koppelcode abholen') as HTMLButtonElement;
  assert.ok(pick);
  // 7.5.1: whoever has the link can pick up the code: said before it is picked up.
  assert.ok(root.textContent?.includes('Wer diesen Link hat, kann den Koppelcode abholen'));
  pick.click();
  await tick(60);
  assert.equal(root.querySelector('[data-pairing-code]')?.textContent, 'ABCD-EFGH');
  assert.equal(root.querySelector('a[href="/koppeln#ABCD-EFGH"]')?.textContent, 'Jetzt anmelden');
});
