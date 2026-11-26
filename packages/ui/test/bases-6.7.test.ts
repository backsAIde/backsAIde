import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { installDom, tick } from './dom.js';

installDom();
const { renderMarkdown } = await import('../src/engine/render.js');
const { parseEdit } = await import('../src/bases/BaseView.js');
const { BoardView } = await import('../src/bases/Board.js');
const { mountBases, setBaseMounter } = await import('../src/bases/mount.js');

/** 6.7 in the page: placeholders of bases, Dataview and Tasks blocks, editing values, Kanban boards, mounting. */

const ctx = { resolve: (t: string) => (t === 'Alle.base' ? 'Ansichten/Alle.base' : null), fileUrl: () => '', fileByName: () => null, noteText: () => null, bases: true, self: 'Plan.md' };

test('render: base, dataview and tasks blocks and ![[x.base]] become escaped placeholders at the top level only', () => {
  const html = renderMarkdown('```base\nfilters: \'x == "<b>"\'\n```\n\n```dataview\nLIST\n```\n\n```tasks\nnot done\n```\n\n![[Alle.base#Ansicht "1"]]\n\n![[Fehlt.base]]\n', ctx);
  const box = document.createElement('div');
  box.innerHTML = html;
  const els = [...box.querySelectorAll<HTMLElement>('.base-embed')];
  assert.deepEqual(els.map((e) => e.dataset.kind), ['base', 'dataview', 'tasks', 'base']);
  assert.equal(els[0]?.dataset.src, 'filters: \'x == "<b>"\'');
  assert.equal(els[0]?.dataset.self, 'Plan.md');
  assert.equal(els[3]?.dataset.path, 'Ansichten/Alle.base');
  assert.equal(els[3]?.dataset.view, 'Ansicht "1"');
  assert.ok(!box.querySelector('b'), 'no markup from the block');
  assert.ok(box.querySelector('a.unresolved'), 'a missing base is an open link');
  // Without the work area (print, previews) or inside an embed: the code stays code, the embed a link.
  assert.ok(!renderMarkdown('```base\nviews: []\n```\n', { ...ctx, bases: false }).includes('base-embed'));
  assert.ok(!renderMarkdown('![[Alle.base]]\n', ctx, 1).includes('base-embed'));
});

test('parseEdit keeps the type of the property', () => {
  assert.equal(parseEdit(3, '4,5'), 4.5);
  assert.deepEqual(parseEdit(['a'], 'x, y ,'), ['x', 'y']);
  assert.equal(parseEdit(true, 'false'), false);
  assert.equal(parseEdit('a', ''), null);
  assert.equal(parseEdit(undefined, 'Text'), 'Text');
});

test('mount: placeholders are mounted once and unmounted after they left the page', async () => {
  const seen: string[] = [];
  setBaseMounter({ mount: (el) => seen.push(`+${el.dataset.kind ?? ''}`), unmount: (el) => seen.push(`-${el.dataset.kind ?? ''}`) });
  const root = document.createElement('div');
  document.body.appendChild(root);
  root.innerHTML = '<div class="base-embed" data-kind="base"></div><div class="base-embed" data-kind="tasks"></div>';
  mountBases(root);
  mountBases(root);
  assert.deepEqual(seen, ['+base', '+tasks']);
  setBaseMounter(null);
  assert.deepEqual(seen, ['+base', '+tasks', '-base', '-tasks']);
  root.remove();
});

test('Kanban board: lanes and cards; moving a card with its menu changes only its lines', async () => {
  const text = '---\nkanban-plugin: board\n---\n\n## Todo\n\n- [ ] A\n- [ ] B\n\n## Done\n\n- [x] C\n';
  let out = '';
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(BoardView, { text, canWrite: true, onChange: (n: string) => (out = n) }), root);
  await tick();
  assert.deepEqual([...root.querySelectorAll('section h4')].map((x) => x.textContent?.replace(/\s*\d+$/, '')), ['Todo', 'Done']);
  const sel = root.querySelector<HTMLSelectElement>('[data-card="A"] select');
  assert.ok(sel);
  sel.value = '1';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(out, '---\nkanban-plugin: board\n---\n\n## Todo\n\n- [ ] B\n\n## Done\n\n- [x] C\n- [ ] A\n');
  render(null, root);
  root.remove();
});
