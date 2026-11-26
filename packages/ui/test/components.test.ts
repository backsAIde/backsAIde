import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, tick } from './dom.js';

/** Components in a browser-like document: palette, properties, explorer, workspace state, editor with live preview. */

before(() => {
  installDom();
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

const key = (el: Element, k: string, extra: Partial<KeyboardEventInit> = {}): void => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
};

test('palette: typing filters, arrows choose, Enter takes the chosen item, Escape closes', async () => {
  const { h } = await import('preact');
  const { Palette } = await import('../src/workspace/Palette.js');
  const picked: string[] = [];
  let closed = 0;
  const items = ['Alpha', 'Beta', 'Gamma'].map((l) => ({ id: l, label: l }));
  const root = await mount(h(Palette, { label: 'Test', placeholder: '', items: (q: string) => items.filter((i) => i.label.toLowerCase().includes(q.toLowerCase())), empty: () => 'nichts', onPick: (it: { id: string }) => picked.push(it.id), onClose: () => closed++ }));
  const input = root.querySelector('input') as HTMLInputElement;
  assert.equal(root.querySelectorAll('[role=option]').length, 3);
  assert.ok(document.activeElement === input, 'the field has the focus');
  key(input, 'ArrowDown');
  await tick(5);
  assert.equal(input.getAttribute('aria-activedescendant'), 'pal-1');
  key(input, 'Enter');
  assert.deepEqual(picked, ['Beta']);
  input.value = 'gam';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await tick(5);
  assert.deepEqual([...root.querySelectorAll('[role=option]')].map((o) => o.textContent), ['Gamma']);
  key(input, 'Escape');
  assert.equal(closed, 1);
});

test('properties: a reader sees values without controls; an editor changes a value and the text follows', async () => {
  const { h } = await import('preact');
  const { Properties } = await import('../src/workspace/Properties.js');
  const text = '---\nstatus: offen\nanzahl: 2\n---\nText';
  const ro = await mount(h(Properties, { text, readOnly: true, onChange: () => assert.fail('no change for a reader') }));
  assert.equal(ro.querySelectorAll('select').length, 0);
  assert.equal(ro.querySelectorAll('button[aria-label^="Eigenschaft"]').length, 0);
  let out = '';
  const rw = await mount(h(Properties, { text, readOnly: false, onChange: (t: string) => (out = t) }));
  const field = rw.querySelector('input[aria-label="status"]') as HTMLInputElement;
  field.value = 'erledigt';
  field.dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(out, '---\nstatus: erledigt\nanzahl: 2\n---\nText');
  const none = await mount(h(Properties, { text: 'nur Text', readOnly: false, onChange: () => undefined }));
  assert.equal(none.children.length, 0, 'no empty block for a note without properties');
});

function fakeSource(write: boolean) {
  const vault = { id: '0123456789abcdef', name: 'Test', kind: 'shared' as const, role: write ? ('editor' as const) : ('reader' as const), access: write ? ('write' as const) : ('read' as const) };
  return {
    vault,
    canMove: true,
    canPurge: true,
    // happy-dom has no server to talk to: the component tests use the REST path.
    live: false,
    changes: () => Promise.resolve({ rev: 3, changes: [
      { id: 'a', path: 'A.md', content: 'a [[B]]', rev: 1, updatedAt: '', write },
      { id: 'b', path: 'Ordner/B.md', content: 'b', rev: 2, updatedAt: '', write },
      { id: 'c', path: 'Ordner/Unter/C.md', content: 'c', rev: 3, updatedAt: '', write },
    ] }),
    subscribe: () => () => undefined,
    save: () => Promise.resolve({ ok: true as const, rev: 4, merged: false }),
    remove: () => Promise.resolve(true),
    move: () => Promise.resolve('conflict' as const),
    moveFolder: () => Promise.resolve('conflict' as const),
    versions: () => Promise.resolve([]),
    version: () => Promise.resolve(null),
    restore: () => Promise.resolve(),
    trash: () => Promise.resolve([]),
    purge: () => Promise.resolve(),
    files: () => Promise.resolve([]),
    fileUrl: (h: string) => `/x/${h}`,
    upload: () => Promise.reject(new Error('no')),
    exportUrl: () => null, keepCopy: () => Promise.resolve(null), ensure: () => Promise.resolve(null),
  };
}

test('workspace state: change feed, tabs, back and forward, rename', async () => {
  const { Workspace } = await import('../src/workspace/state.js');
  const ws = new Workspace(fakeSource(true));
  await ws.refresh();
  assert.equal(ws.notes.size, 3);
  assert.equal(ws.view.backlinks('Ordner/B.md')[0]?.path, 'A.md');
  ws.open('A.md');
  ws.open('Ordner/B.md');
  assert.equal(ws.current, 'Ordner/B.md');
  assert.ok(ws.goBack());
  assert.equal(ws.current, 'A.md');
  assert.ok(ws.goForward());
  ws.open('Ordner/Unter/C.md', true);
  assert.equal(ws.tabs.length, 2);
  ws.renamed('Ordner/B.md', 'Neu.md');
  assert.deepEqual(ws.tabs.map((t) => t.path), ['Neu.md', 'Ordner/Unter/C.md']);
  ws.closeTab(1);
  assert.equal(ws.current, 'Neu.md');
});

test('file explorer: folders and notes as a tree; arrows move, a folder closes; a reader gets no create buttons', async () => {
  const { h } = await import('preact');
  const { Workspace } = await import('../src/workspace/state.js');
  const { FileExplorer } = await import('../src/workspace/FileExplorer.js');
  const ws = new Workspace(fakeSource(false));
  await ws.refresh();
  const root = await mount(h(FileExplorer, { ws, canWrite: false, onNewNote: () => undefined, onNewFolder: () => undefined, onMove: () => undefined, onRename: () => undefined }));
  const items = (): string[] => [...root.querySelectorAll('[role=treeitem]')].map((e) => e.querySelector('.nm')?.textContent ?? '');
  assert.deepEqual(items(), ['Ordner', 'Unter', 'C', 'B', 'A']);
  assert.equal(root.querySelectorAll('button[aria-label="Neue Notiz"]').length, 0);
  (root.querySelector('[data-path="Ordner/Unter"]') as HTMLElement).click();
  await tick(5);
  assert.deepEqual(items(), ['Ordner', 'Unter', 'B', 'A'], 'a closed folder hides its notes');
  const first = root.querySelector('[role=treeitem]') as HTMLElement;
  first.focus();
  first.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
  await tick(5);
  key(first, 'ArrowDown');
  await tick(5);
  assert.equal((document.activeElement as HTMLElement).dataset.path, 'Ordner/Unter');
  (root.querySelector('[data-path="A.md"]') as HTMLElement).click();
  assert.equal(ws.current, 'A.md');
});

test('editor: live preview hides marks off the cursor line, source mode shows them, completion offers notes and aliases', async () => {
  const { createEditor, linkCompletions } = await import('../src/engine/editor.js');
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const host = {
    notes: () => [{ path: 'Projekte/Plan.md', name: 'Plan', aliases: ['Vorhaben'] }],
    anchors: () => ({ headings: ['Ziele'], blocks: ['abc'] }),
    tags: () => ['idee'],
    open: () => undefined,
    openTag: () => undefined,
    changed: () => undefined,
    resolves: (t: string) => t === 'Plan',
    renderBlock: () => '<p>x</p>',
  };
  const ed = createEditor(parent, { text: '# Titel\n\n**fett** [[Plan]] [[Weg]]\n\nletzte', mode: 'live', readOnly: false, spellcheck: true, host, label: 'Test' });
  ed.view.dispatch({ selection: { anchor: ed.text().length } });
  await tick(20);
  const lines = [...parent.querySelectorAll('.cm-line')].map((l) => l.textContent);
  assert.equal(lines[0], 'Titel', 'heading mark hidden');
  assert.equal(lines[2], 'fett Plan Weg', 'emphasis and link marks hidden');
  assert.ok(parent.querySelector('.cm-lp-wiki:not(.cm-lp-unresolved)'));
  assert.ok(parent.querySelector('.cm-lp-wiki.cm-lp-unresolved'), 'a missing note looks different');
  ed.view.dispatch({ selection: { anchor: 3 } });
  await tick(20);
  assert.equal(parent.querySelector('.cm-line')?.textContent, '# Titel', 'on the cursor line the Markdown shows');
  ed.setMode('source');
  await tick(20);
  assert.equal([...parent.querySelectorAll('.cm-line')][2]?.textContent, '**fett** [[Plan]] [[Weg]]');
  ed.destroy();

  // Completion: names and aliases after [[, headings after #, tags after a hash sign.
  const { EditorState } = await import('@codemirror/state');
  const { CompletionContext } = await import('@codemirror/autocomplete');
  const ask = (doc: string, explicit = false) => linkCompletions(host)(new CompletionContext(EditorState.create({ doc }), doc.length, explicit));
  const a = ask('Siehe [[Pl');
  assert.deepEqual(a?.options.map((o) => o.label), ['Plan', 'Vorhaben']);
  assert.equal(a?.from, 8);
  assert.deepEqual(ask('[[Plan#Zi')?.options.map((o) => o.label), ['Ziele']);
  assert.deepEqual(ask('[[Plan#^')?.options.map((o) => o.label), ['^abc']);
  assert.deepEqual(ask('Text #id')?.options.map((o) => o.label), ['idee']);
  assert.equal(ask('# Kopf'), null, 'a heading is no tag');
});
