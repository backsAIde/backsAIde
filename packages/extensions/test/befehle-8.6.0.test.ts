import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMMANDS_BLOCKED, commandsNote } from '../src/agenten-cockpit/zentrale.js';

/** 8.6.0 (owner, 03.12.2026): the cockpit says visibly when commands are blocked on the PC and where to change it. */

test('the note names the block and the tray menu entry of the Rechner-Agent', () => {
  assert.match(COMMANDS_BLOCKED, /^Befehle gesperrt/);
  assert.ok(COMMANDS_BLOCKED.includes('„Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)“'));
  assert.match(COMMANDS_BLOCKED, /Rechner-Agent/);
  assert.equal(commandsNote({ place: 'pc', commands: 'blocked' }), COMMANDS_BLOCKED);
  for (const r of [{ place: 'pc', commands: 'allowed' }, { place: 'pc' }, { place: 'server', commands: 'blocked' }, null, 'x']) assert.equal(commandsNote(r), '', JSON.stringify(r));
});

test('8.7.0: the note only speaks for the computer the session runs on (security review 8.7.0, I1)', () => {
  const r = { place: 'pc', commands: 'blocked', machine: 'Surface' };
  assert.equal(commandsNote(r, 'Surface'), COMMANDS_BLOCKED);
  assert.equal(commandsNote(r, 'Werkstatt-PC'), '', 'the session went to another computer than the one asked');
  assert.equal(commandsNote({ place: 'pc', commands: 'blocked' }, 'Surface'), COMMANDS_BLOCKED, 'an older server names no computer');
});
