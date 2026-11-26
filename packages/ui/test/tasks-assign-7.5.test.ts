import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, render } from 'preact';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import { installDom } from './dom.js';

installDom();
const { mentionCompletions } = await import('../src/engine/editor.js');
const { AssignedList, PeopleList } = await import('../src/bases/BaseView.js');

/** 7.5 "Aufgaben zuweisen" in the page: `@` completion in task lines, "Meine Aufgaben" and the list per person. */

type Apply = (v: unknown, c: unknown, f: number, t: number) => void;

function run(doc: string, pick = 0, after = ''): string {
  const host = { people: () => ['Paula Muster', 'Timo'] };
  const full = doc + after;
  const res = mentionCompletions(host as never)(new CompletionContext(EditorState.create({ doc: full }), doc.length, false));
  assert.ok(res, `completion for ${JSON.stringify(doc)}`);
  const opt = res.options[pick];
  let state = EditorState.create({ doc: full });
  const view = { dispatch: (tr: { changes: { from: number; to: number; insert: string } }) => { state = state.update({ changes: tr.changes }).state; } };
  (opt?.apply as Apply)(view, opt, res.from, doc.length);
  return state.doc.toString();
}

test('7.5 editor: "@" in a task line suggests members; names with spaces go in as @[Name]', () => {
  assert.equal(run('- [ ] Kapitel prüfen @Ti', 1), '- [ ] Kapitel prüfen @Timo ');
  assert.equal(run('- [ ] Kapitel prüfen @Pa', 0), '- [ ] Kapitel prüfen @[Paula Muster] ');
  assert.equal(run('- [ ] Review @[Pa', 0), '- [ ] Review @[Paula Muster] ');
  // closeBrackets typed "]" already: it is not doubled.
  assert.equal(run('- [ ] Review @[Pa', 0, ']'), '- [ ] Review @[Paula Muster] ');
  assert.equal(run('* [x] @', 1), '* [x] @Timo ');
});

test('7.5 editor: no suggestions outside task lines, in e-mail addresses or without members', () => {
  const at = (doc: string, host: object = { people: () => ['Timo'] }) => mentionCompletions(host as never)(new CompletionContext(EditorState.create({ doc }), doc.length, false));
  assert.equal(at('Normaler Text @Ti'), null);
  assert.equal(at('- Liste ohne Kästchen @Ti'), null);
  assert.equal(at('- [ ] Mail an timo@ex'), null);
  assert.equal(at('- [ ] @Ti', {}), null);
  assert.equal(at('- [ ] @Ti')?.options.length, 1);
});

function fakeWs(opened: string[]) {
  return {
    source: { vault: { id: 'v1' } },
    notes: new Map([['Plan.md', { id: 'n1', path: 'Plan.md', write: true }]]),
    open: (p: string) => opened.push(p),
  };
}

const task = (over: Record<string, unknown>) => ({ vaultId: 'v1', vaultName: 'Team', path: 'Plan.md', line: 1, status: ' ', done: false, text: '@Timo x', description: '@Timo x', due: null, assignees: ['Timo'], ...over });

test('7.5 Meine Aufgaben: tasks of the open vault are checkable links, others name their vault and stay read-only', () => {
  const opened: string[] = [];
  const toggled: string[] = [];
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(AssignedList, {
    ws: fakeWs(opened) as never,
    tasks: [task({ due: '2000-01-01' }), task({ vaultId: 'v2', vaultName: 'Verein', path: 'Ordner/Fest.md', description: 'Fest planen' })] as never,
    onToggle: (t: { path: string }, done: boolean) => toggled.push(`${t.path}:${done}`),
  }), root);
  const items = [...root.querySelectorAll('li')];
  assert.equal(items.length, 2);
  const [local, remote] = items;
  assert.equal(local?.querySelector('input')?.disabled, false);
  assert.ok(local?.querySelector('.overdue'), 'an old due date is marked overdue');
  local?.querySelector('a')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(opened, ['Plan.md']);
  assert.equal(remote?.querySelector('input')?.disabled, true);
  assert.equal(remote?.querySelector('a'), null);
  assert.match(remote?.textContent ?? '', /Fest im Tresor Verein/);
  render(null, root);
  root.remove();
});

test('7.5 Aufgaben pro Person: counts per person, unknown names marked, empty people collapsed', () => {
  const root = document.createElement('div');
  document.body.appendChild(root);
  render(h(PeopleList, {
    ws: fakeWs([]) as never,
    people: [
      { userId: 'u1', name: 'Timo', open: 1, done: 2, tasks: [task({})] },
      { userId: 'u2', name: 'Anna', open: 0, done: 0, tasks: [] },
      { userId: null, name: 'Niemand', open: 1, done: 0, tasks: [task({ description: 'unbekannt' })] },
    ] as never,
    onToggle: () => undefined,
  }), root);
  const rows = [...root.querySelectorAll<HTMLDetailsElement>('details')];
  assert.deepEqual(rows.map((r) => r.dataset.person), ['Timo', 'Anna', 'Niemand']);
  assert.match(rows[0]?.querySelector('summary')?.textContent ?? '', /1 offen, 2 erledigt/);
  assert.equal(rows[0]?.open, true);
  assert.equal(rows[1]?.open, false);
  assert.match(rows[2]?.textContent ?? '', /kein Mitglied/);
  render(null, root);
  root.remove();
});
