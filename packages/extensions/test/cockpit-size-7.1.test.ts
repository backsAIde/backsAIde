import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UiEvent } from '../src/_types/frame.js';

/**
 * 7.1 (Pi test 21.11.2026): after a fresh start Claude Code stayed at 100 x 30. The terminal widget reports its real
 * size while the session is still being opened; the cockpit kept it but never passed it on. Here the cockpit's page
 * part runs against a stand-in of `bsa` whose `terminal.open` waits until the widget has reported its size.
 */

test('a fresh session gets the size the widget reported while it was starting', async () => {
  const resizes: [string, number, number][] = [];
  let emit: (e: UiEvent) => void = () => undefined;
  let finishOpen: (id: string) => void = () => undefined;
  let opened: { cols?: number; rows?: number } = {};
  const noop = (): void => undefined;
  const none = async (): Promise<unknown> => [];
  (globalThis as unknown as { bsa: unknown }).bsa = {
    ready: Promise.resolve({ role: 'view' }),
    settings: async () => ({ start: 'Claude Code' }),
    on: noop,
    ui: { render: noop, set: noop, terminal: noop, onEvent: (fn: (e: UiEvent) => void) => (emit = fn), window: none },
    terminal: {
      list: none,
      open: (o: { cols?: number; rows?: number }) => {
        opened = o;
        return new Promise((r) => (finishOpen = r));
      },
      resize: async (id: string, cols: number, rows: number) => {
        resizes.push([id, cols, rows]);
      },
      attach: none,
      write: none,
      close: none,
    },
    agent: { list: none },
    schedule: { list: none },
  };
  await import('../src/agenten-cockpit/ui.js');
  for (let i = 0; i < 20 && !opened.cols; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([opened.cols, opened.rows], [100, 30], 'opened before the widget knew its size');
  // The widget fits itself to the window while the server is still starting the session.
  emit({ kind: 'terminal.resize', action: 'terminal', id: 't1', cols: 187, rows: 38 } as UiEvent);
  assert.deepEqual(resizes, [], 'no session yet, nothing to resize');
  finishOpen('s1');
  for (let i = 0; i < 20 && resizes.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(resizes, [['s1', 187, 38]]);
});
