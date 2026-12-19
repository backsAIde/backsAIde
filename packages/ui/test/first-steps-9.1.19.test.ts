import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { installDom, tick } from './dom.js';

installDom();

/** 9.1.19 (owner): the "Erste Schritte" help until the first three steps are done, with a video per step. */

let keys: unknown[] = [];
(globalThis as unknown as { fetch: unknown }).fetch = async () => {
  const data = { tokens: keys, current: 'x' };
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => data, text: async () => JSON.stringify(data) };
};

const { FirstSteps, firstStepsDone } = await import('../src/app/first-steps.js');

test('done steps come from the own keys only (an admin sees other people\'s keys too)', () => {
  const k = [{ kind: 'app', user: 'other' }, { kind: 'browser', user: 'me' }] as const;
  assert.deepEqual(firstStepsDone([...k], 'me', false), { mfa: false, app: false, pc: true });
  assert.deepEqual(firstStepsDone([...k, { kind: 'app', user: 'me' }], 'me', true), { mfa: true, app: true, pc: true });
});

async function draw(mfaOn: boolean, agentOn = true, sim = true): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(FirstSteps, { userId: 'me', mfaOn, native: false, agentOn, sim, onGo: () => undefined }), root);
  for (let i = 0; i < 20 && !root.firstChild; i++) await new Promise((r) => setTimeout(r, 10));
  await tick();
  return root;
}

test('the button shows the open steps; the panel lists them with a video each', async () => {
  keys = [{ kind: 'browser', user: 'me' }];
  const root = await draw(false);
  const btn = root.querySelector<HTMLButtonElement>('[data-first-steps-btn]');
  assert.ok(btn);
  assert.match(btn.getAttribute('aria-label') ?? '', /2 Schritte offen/);
  btn.click();
  await tick();
  const steps = [...root.querySelectorAll('[data-step]')].map((li) => `${li.getAttribute('data-step')}:${li.getAttribute('data-done')}`);
  assert.deepEqual(steps, ['mfa:nein', 'app:nein', 'pc:ja', 'agent:nein'], 'probe server: the simulated agent, no cockpit briefing');
  const play = root.querySelector<HTMLButtonElement>('[data-step="agent"] .actions button');
  play?.click();
  await tick();
  const v = root.querySelector('video[data-help-video]');
  // Relative like every file of the page: the Android app serves the UI from its own package under /assets/web/.
  assert.equal(v?.getAttribute('src'), './hilfe/agent-einschalten.mp4');
  assert.equal(v?.getAttribute('preload'), 'none', 'loads only on play');
});

test('all three done: no button at all', async () => {
  keys = [{ kind: 'browser', user: 'me' }, { kind: 'app', user: 'me' }];
  const root = await draw(true);
  assert.equal(root.querySelector('[data-first-steps-btn]'), null);
});

test('a real cockpit offers the morning briefing instead of the simulated agent', async () => {
  keys = [];
  const root = await draw(false, true, false);
  root.querySelector<HTMLButtonElement>('[data-first-steps-btn]')?.click();
  await tick();
  const steps = [...root.querySelectorAll('[data-step]')].map((li) => li.getAttribute('data-step'));
  assert.deepEqual(steps, ['mfa', 'app', 'pc', 'briefing']);
});
