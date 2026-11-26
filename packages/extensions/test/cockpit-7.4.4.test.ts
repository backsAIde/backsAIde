import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UiEvent } from '../src/_types/frame.js';

/**
 * 7.4.4 (UI review): × on a running session asks first (second click ends it), Enter and Escape answer the question row,
 * and a session changing its state does not take the focus while the question row is open.
 */

test('close asks first, Enter takes the question row, Escape leaves it, no focus theft while asking', async () => {
  let emit: (e: UiEvent) => void = () => undefined;
  const sets: [string, Record<string, unknown>][] = [];
  const focus: string[] = [];
  const closed: string[] = [];
  const renamed: string[] = [];
  const none = async (): Promise<unknown> => [];
  (globalThis as unknown as { bsa: unknown }).bsa = {
    ready: Promise.resolve({ role: 'view' }),
    settings: async () => ({ start: 'Claude Code' }),
    on: () => undefined,
    ui: {
      render: () => undefined,
      set: (id: string, p: Record<string, unknown>) => sets.push([id, p]),
      terminal: (name: string, op: string) => {
        if (op === 'focus') focus.push(name);
      },
      onEvent: (fn: (e: UiEvent) => void) => (emit = fn),
      window: none,
    },
    terminal: {
      list: none,
      open: async () => 's1',
      resize: none,
      attach: none,
      write: none,
      rename: async (_id: string, t: string) => void renamed.push(t),
      close: async (id: string) => void closed.push(id),
    },
    agent: { list: none },
    schedule: { list: none },
    notes: { append: none, read: none },
  };
  await import('../src/agenten-cockpit/ui.js');
  const click = (action: string, id = '', value?: string): void => emit({ kind: 'click', action, id, ...(value !== undefined ? { value } : {}) });
  for (let i = 0; i < 40 && !sets.some(([id, p]) => id === 'state' && String(p.text).includes('läuft')); i++) await new Promise((r) => setTimeout(r, 5));

  // First click on × only asks.
  click('close', 't1');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(closed, []);
  assert.ok(sets.some(([id, p]) => id === 'x-t1' && p.text === 'Wirklich beenden?'));
  // Security review 7.4.4: a quick double click is not the deliberate second click.
  click('close', 't1');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(closed, []);

  // Question row: Enter takes the value; a state change meanwhile does not focus the terminal.
  click('rename');
  focus.length = 0;
  click('refresh');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(focus, [], 'a redraw while the row is open leaves the focus in the field');
  click('enter', 'ask-in', 'Neu');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(renamed, ['Neu']);
  click('rename');
  focus.length = 0;
  click('escape', 'ask-in');
  assert.ok(sets.some(([id, p]) => id === 'ask' && p.hidden === true));
  assert.deepEqual(focus, ['t1'], 'focus back to the terminal after the row closes');

  // Second click within the wait (and not part of a double click) ends the session.
  await new Promise((r) => setTimeout(r, 320));
  click('close', 't1');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(closed, ['s1']);
});
