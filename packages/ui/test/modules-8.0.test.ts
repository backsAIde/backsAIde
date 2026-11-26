import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { installDom, tick } from './dom.js';

installDom();

/**
 * 8.0.0: the start suggestion after a fresh setup and the person's own module switches, drawn without a browser. The
 * server is a stand-in fetch; a change reloads the page (stubbed here).
 */

const calls: { method: string; url: string; body: unknown }[] = [];
let answer: (url: string) => unknown = () => ({});
(globalThis as unknown as { fetch: unknown }).fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
  calls.push({ method: init.method ?? 'GET', url: String(url), body: init.body ? JSON.parse(init.body) : undefined });
  const data = answer(String(url));
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => data, text: async () => JSON.stringify(data) };
};
let reloads = 0;
Object.defineProperty(window, 'location', { value: { ...window.location, reload: () => { reloads++; } }, configurable: true });
(globalThis as unknown as { location: unknown }).location = window.location;

const { ModulesSetup, PersonalModules } = await import('../src/app/modules-panel.js');
const { setModules } = await import('../src/app/modules.js');

test('the start suggestion: four choices; one click sends the suggestion and reloads', async () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(ModulesSetup, { say: () => undefined }), root);
  const buttons = [...root.querySelectorAll('button.preset')].map((b) => b.querySelector('b')?.textContent);
  assert.deepEqual(buttons, ['Nur Notizen', 'Mit KI-Agent', 'Team', 'Selbst zusammenstellen']);
  calls.length = 0;
  (root.querySelectorAll('button.preset')[1] as HTMLButtonElement).click();
  await tick();
  await tick();
  const put = calls.find((c) => c.method === 'PUT');
  assert.ok(put && put.url.endsWith('/v3/admin/modules'));
  assert.deepEqual(put.body, { preset: 'agent' });
  assert.equal(reloads, 1);
  render(null, root);
});

test('"Selbst zusammenstellen": all fifteen modules, preselected like "Nur Notizen"', async () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(ModulesSetup, { say: () => undefined }), root);
  (root.querySelectorAll('button.preset')[3] as HTMLButtonElement).click();
  await tick();
  const rows = [...root.querySelectorAll('.module-row')];
  assert.equal(rows.length, 15);
  const on = (name: string): boolean => (rows.find((r) => r.querySelector('b')?.textContent === name)?.querySelector('input') as HTMLInputElement).checked;
  assert.equal(on('Graph'), true);
  assert.equal(on('Agenten-Cockpit'), false);
  assert.equal(on('Claude-Zugang'), false);
  render(null, root);
});

test('the person\'s switches: a module the admin did not release cannot be switched on; server-only ones are fixed', async () => {
  // 8.0.0 (simplify): the switches come from the state the app loaded at start, not from a second request.
  setModules({ graph: false, pdf: true }, { graph: false });
  answer = (url) => (url.endsWith('/v3/me/mcp-servers') ? { servers: [], allowed: true } : {});
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(PersonalModules, { say: () => undefined }), root);
  await tick();
  await tick();
  const rows = [...root.querySelectorAll('.module-row')];
  assert.equal(rows.length, 15);
  const row = (name: string): Element => rows.find((r) => r.querySelector('b')?.textContent === name) as Element;
  assert.ok((row('Graph').querySelector('input') as HTMLInputElement).disabled);
  assert.match(row('Graph').textContent ?? '', /vom Admin nicht freigegeben/);
  assert.ok((row('Claude-Zugang').querySelector('input') as HTMLInputElement).disabled);
  assert.equal((row('PDF-Betrachter').querySelector('input') as HTMLInputElement).disabled, false);
  render(null, root);
});
