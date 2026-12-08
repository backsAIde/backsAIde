import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

installDom();

/**
 * 9.0.0 part C in the Android app (app audit P1.4): the server refuses the switches of Einstellungen › Erweiterungen and
 * the restart from the app (browser_only). The page shows them locked with the way to the PC instead of a switch that
 * jumps back with "Abgelehnt (browser_only)". A fake native side answers the requests.
 */

const answers: Record<string, { status: number; body: unknown }> = {};
const sent: string[] = [];
const bridge = {
  onmessage: null as ((ev: { data: unknown }) => void) | null,
  postMessage(text: string): void {
    const m = JSON.parse(text) as { id: number; op: string; method?: string; path?: string };
    const key = `${m.method ?? ''} ${m.path ?? ''}`;
    if (m.op === 'request') sent.push(key);
    const a = m.op === 'request' ? (answers[key] ?? { status: 404, body: { error: 'not_found' } }) : { status: 200, body: {} };
    setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id: m.id, status: a.status, body: JSON.stringify(a.body) }) }), 0);
  },
};
(globalThis as unknown as { window: { bsaBridge?: unknown } }).window.bsaBridge = bridge;

async function mount(vnode: unknown): Promise<HTMLElement> {
  const { render } = await import('preact');
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(vnode as Parameters<typeof render>[0], root);
  for (let i = 0; i < 40; i++) await tick(10);
  return root;
}

const MANIFEST = { id: 'agenten-cockpit', name: 'Agenten-Cockpit', version: '2.0.0', author: 'backsAIde', description: 'Claude Code in backsAIde.', permissions: ['process:terminal'], contributes: { settings: [] } };

test('extensions in the app: switches locked, the way to the PC in words, no raw code', async () => {
  answers['GET /v3/vaults/v1/extensions'] = { status: 200, body: { restricted: false, owner: true, terminal: { available: true }, extensions: [{ manifest: MANIFEST, bundled: true, highPrivilege: ['process:terminal'], approvedForMe: true, enabled: false, current: false, claudeSecrets: false }] } };
  answers['GET /v3/me/secrets'] = { status: 200, body: { names: [] } };
  const { h } = await import('preact');
  const { ExtensionsSettings } = await import('../src/app/extensions.js');
  const root = await mount(h(ExtensionsSettings, { vault: { id: 'v1', name: 'Privat', kind: 'personal', role: 'owner', access: 'admin' }, say: () => undefined, admin: false }));
  assert.equal(root.querySelector('[data-ext-browser-only]')?.textContent, 'Das geht nur am PC im Browser: Öffne dort deinen Server und dann Einstellungen › Erweiterungen.');
  const on = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Einschalten …') as HTMLButtonElement;
  assert.equal(on.disabled, true, 'Einschalten locked');
  assert.equal((root.querySelector('.field input[type="checkbox"]') as HTMLInputElement).disabled, true, 'restricted mode locked');
  assert.doesNotMatch(root.textContent ?? '', /browser_only/);
  // The author shows the brand with the coloured "AI" (audit P3.2).
  assert.ok(root.querySelector('.ext-head .brand-name .ai'));
});

test('restart in the app: no button that fails, the way to the PC instead', async () => {
  answers['GET /v2/server/restart'] = { status: 200, body: { restartsItself: true, restarting: false } };
  const { h } = await import('preact');
  const { RestartServer } = await import('../src/app/zustand.js');
  const root = await mount(h(RestartServer, { say: () => undefined }));
  assert.equal(root.querySelector('[data-server-restart]'), null);
  assert.match(root.querySelector('[data-restart-app]')?.textContent ?? '', /^Das geht nur am PC im Browser/);
  assert.ok(!sent.includes('POST /v2/server/restart'));
});

test('reserve key in the app: said to be made in the browser, no create button', async () => {
  const { h } = await import('preact');
  const { KeysView } = await import('../src/app/account.js');
  const root = await mount(h(KeysView, { tab: 'reserve', onTab: () => undefined, mfa: null, onMfa: () => undefined, onReserve: () => undefined, say: () => undefined }));
  assert.match(root.querySelector('[data-reserve-browser-only]')?.textContent ?? '', /^Das geht nur am PC im Browser: Öffne dort deinen Server und dann Menü › Schlüssel › Reserveschlüssel\.$/);
  assert.ok(![...root.querySelectorAll('button')].some((b) => b.textContent === 'Neuen Reserveschlüssel erzeugen'));
});
