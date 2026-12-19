import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { installDom, tick } from './dom.js';

installDom();

/**
 * 9.2.0 (owner): a help video place on every tab; the button only where a video exists and while the module is on;
 * the admin page lists every place with "kein Video" and the upload.
 */

const slots = [
  { id: 'notizen', title: 'Notizen', video: true, uploaded: true, still: false, builtin: false },
  { id: 'graph', title: 'Graph', video: false, uploaded: false, still: false, builtin: false },
  { id: 'erste-anmeldung', title: 'Erste Anmeldung', video: true, uploaded: false, still: true, builtin: true },
];
(globalThis as unknown as { fetch: unknown }).fetch = async () => {
  const data = { slots };
  return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => data, text: async () => JSON.stringify(data) };
};

const { VideoButton, reloadHelp } = await import('../src/app/help-videos.js');
const { AdminHilfe } = await import('../src/app/admin-extra.js');
const { setModules } = await import('../src/app/modules.js');

async function draw(node: unknown): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(node as Parameters<typeof render>[0], root);
  for (let i = 0; i < 5; i++) await tick();
  return root;
}

test('a place with a video shows the button, an empty place shows nothing', async () => {
  await reloadHelp();
  const has = await draw(h(VideoButton, { id: 'notizen' }));
  const btn = has.querySelector<HTMLButtonElement>('[data-video-button="notizen"] button');
  assert.ok(btn);
  assert.match(btn.textContent ?? '', /Video: Notizen/);
  btn.click();
  await tick();
  const v = has.querySelector('video[data-help-video="notizen"]');
  assert.equal(v?.getAttribute('src'), './hilfe/notizen.mp4');
  assert.equal(v?.getAttribute('poster'), null, 'no still uploaded: no poster');
  const empty = await draw(h(VideoButton, { id: 'graph' }));
  assert.equal(empty.innerHTML, '');
});

test('module off: no help video anywhere', async () => {
  setModules({ hilfe: false });
  const off = await draw(h(VideoButton, { id: 'notizen' }));
  assert.equal(off.innerHTML, '');
  setModules({});
});

test('the admin page lists every place with its state and an upload', async () => {
  const root = await draw(h(AdminHilfe, { say: () => undefined }));
  const rows = [...root.querySelectorAll('[data-hilfe-slot]')].map((r) => r.getAttribute('data-hilfe-slot'));
  assert.deepEqual(rows, ['notizen', 'graph', 'erste-anmeldung']);
  assert.match(root.querySelector('[data-hilfe-slot="graph"]')?.textContent ?? '', /kein Video.*Video hinzufügen/);
  assert.match(root.querySelector('[data-hilfe-slot="erste-anmeldung"]')?.textContent ?? '', /mitgeliefertes Video.*Video ersetzen/);
  assert.ok(root.querySelector('[data-hilfe-slot="notizen"] button.danger'), 'own video: delete');
  assert.equal(root.querySelector('[data-hilfe-slot="erste-anmeldung"] button.danger'), null, 'built-in only: nothing to delete');
  assert.match(root.textContent ?? '', /nicht in die Sicherung/);
});
