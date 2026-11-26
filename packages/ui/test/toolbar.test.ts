import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom.js';

installDom();

/** The mobile toolbar (6.3): every button changes the text as Obsidian's mobile toolbar does. */

const host = {
  notes: () => [],
  anchors: () => ({ headings: [], blocks: [] }),
  tags: () => [],
  resolves: () => true,
  renderBlock: () => '',
  open: () => undefined,
  openTag: () => undefined,
  changed: () => undefined,
};

async function editor(text: string, at: number, to = at) {
  const { createEditor } = await import('../src/engine/editor.js');
  const parent = document.createElement('div');
  document.body.append(parent);
  const ed = createEditor(parent as unknown as HTMLElement, { text, mode: 'source', readOnly: false, spellcheck: false, host, label: 'Test' });
  ed.view.dispatch({ selection: { anchor: at, head: to } });
  return ed;
}

test('toolbar: link, bold, italic and tag wrap the selection or put the cursor inside', async () => {
  const ed = await editor('Plan', 0, 4);
  ed.command('link');
  assert.equal(ed.text(), '[[Plan]]');
  const b = await editor('ab', 1);
  b.command('bold');
  assert.equal(b.text(), 'a****b');
  assert.equal(b.view.state.selection.main.head, 3);
  b.command('italic');
  assert.equal(b.text(), 'a******b');
  const t = await editor('x ', 2);
  t.command('tag');
  assert.equal(t.text(), 'x #');
  for (const e of [ed, b, t]) e.destroy();
});

test('toolbar: heading steps through the levels, list and task toggle, undo and redo work', async () => {
  const ed = await editor('Titel', 2);
  ed.command('heading');
  assert.equal(ed.text(), '# Titel');
  ed.command('heading');
  assert.equal(ed.text(), '## Titel');
  for (let i = 0; i < 4; i++) ed.command('heading');
  assert.equal(ed.text(), '###### Titel');
  ed.command('heading');
  assert.equal(ed.text(), 'Titel');
  ed.command('list');
  assert.equal(ed.text(), '- Titel');
  ed.command('task');
  assert.equal(ed.text(), '- [ ] Titel');
  ed.command('task');
  assert.equal(ed.text(), 'Titel');
  ed.destroy();
  const u = await editor('Titel', 0);
  u.command('list');
  u.command('undo');
  assert.equal(u.text(), 'Titel');
  u.command('redo');
  assert.equal(u.text(), '- Titel');
  u.destroy();
});
