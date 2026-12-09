import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACHED_PATH, findPromptBox, promptLine, type ScreenRow } from '../src/ext/touch-input.js';

// A row as the terminal shows it; `dim` marks Claude's grey placeholder, so only other text counts as typed.
const row = (text: string, dim = false): ScreenRow => ({ text, typed: (x) => !dim && (text[x] ?? ' ').trim() !== '' });
const RULE = '─'.repeat(38);

test('9.1.0: the empty input box (placeholder only) is found above the status lines', () => {
  const rows = [row('Antwort'), row(''), row(RULE), { text: '> Try "how do I log an error?"', typed: () => false }, row(RULE), row('  Opus 5.5 · Abo'), row('')];
  assert.deepEqual(findPromptBox(rows, 40), { top: 2, bottom: 4 });
  // An empty line without placeholder counts as empty too.
  assert.deepEqual(findPromptBox([row(RULE), row('>'), row(RULE)], 40), { top: 0, bottom: 2 });
});

test('9.1.0: text in the box, a menu or a box of several lines is never covered', () => {
  assert.equal(findPromptBox([row(RULE), row('> Fasse mir kurz zusammen'), row(RULE)], 40), null, 'typed text');
  assert.equal(findPromptBox([row('> 1. Default (recommended)'), row('  2. Sonnet'), row('Enter to save · Esc to cancel')], 40), null, 'a menu');
  assert.equal(findPromptBox([row(RULE), row('> erste Zeile'), row('  zweite Zeile'), row(RULE)], 40), null, 'several lines');
  assert.equal(findPromptBox([row('─'.repeat(12)), row('>'), row('─'.repeat(12))], 40), null, 'short lines are no box rules');
  assert.equal(findPromptBox([row('Do you want to proceed?'), row('❯ 1. Yes'), row('  2. No')], 40), null, 'a question');
});

test('9.1.0 (security re-check L5): only the current input line tells that an attachment arrived, not the history', () => {
  const old = '> "/home/bsu-x/arbeit/dateien/alt-20261208-1.pdf" fasse zusammen';
  const before = [row(old), row('Zusammenfassung …'), row(RULE), row('> '), row(RULE), row('  Opus 5.5')];
  assert.equal(ATTACHED_PATH.test(promptLine(before, 40) ?? ''), false, 'an earlier prompt with a path does not count');
  const now = [row(old), row(RULE), row('> "/home/bsu-x/arbeit/dateien/neu-20261208-2.pdf" '), row(RULE), row('  Opus 5.5')];
  assert.equal(ATTACHED_PATH.test(promptLine(now, 40) ?? ''), true);
  assert.equal(promptLine([row('nur Ausgabe'), row('> "/x/arbeit/bilder/a.png"')], 40), null, 'no box, no input line');
});
