import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { changeBlocked, COMMAND_TOOLS, COMMANDS_MENU, commandsBlocked, loadBlocked, withCommandGroup } from '../src/rechner/agent.js';
import { parseFromAgent } from '../src/rechner/protocol.js';

/**
 * 8.6.0 (owner, 03.12.2026): one switch "Befehle" on the person's computer. Blocking only Bash left Claude Code's
 * PowerShell tool on Windows (and the Monitor tool, which runs commands in the background) outside the block.
 */

test('the command tools are one group: Bash, PowerShell, Monitor', () => {
  assert.deepEqual([...COMMAND_TOOLS], ['Bash', 'PowerShell', 'Monitor']);
  assert.deepEqual(withCommandGroup(['Bash']), ['Bash', 'PowerShell', 'Monitor']);
  assert.deepEqual(withCommandGroup(['WebFetch', 'powershell']), ['Bash', 'PowerShell', 'Monitor', 'WebFetch']);
  assert.deepEqual(withCommandGroup(['WebFetch']), ['WebFetch']);
  assert.equal(commandsBlocked(['Monitor']), true);
  assert.equal(commandsBlocked(['WebFetch']), false);
  // Allowing or blocking any one of them changes all of them; other tools stay.
  assert.deepEqual(changeBlocked(['Bash', 'WebFetch'], 'PowerShell', undefined), ['WebFetch']);
  assert.deepEqual(changeBlocked(['WebFetch'], undefined, 'monitor'), ['Bash', 'PowerShell', 'Monitor', 'WebFetch']);
  assert.deepEqual(changeBlocked(['Bash'], 'Bash', 'Edit'), ['Edit']);
});

test('a block list from before 8.6.0 with only "Bash" counts as all commands blocked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-befehle-'));
  await writeFile(join(dir, 'rechner.json'), JSON.stringify({ url: 'https://x.example', blocked: ['Bash'] }));
  assert.deepEqual(await loadBlocked(dir), ['Bash', 'PowerShell', 'Monitor']);
  await writeFile(join(dir, 'rechner.json'), JSON.stringify({ url: 'https://x.example', blocked: [] }));
  assert.deepEqual(await loadBlocked(dir), [], 'allowed stays allowed');
  await writeFile(join(dir, 'rechner.json'), JSON.stringify({ url: 'https://x.example' }));
  assert.deepEqual(await loadBlocked(dir), ['Bash', 'PowerShell', 'Monitor'], 'no list: blocked');
});

test('the agent tells the server whether commands are blocked; anything else is dropped', () => {
  const req = 'a'.repeat(16);
  assert.deepEqual(parseFromAgent(JSON.stringify({ t: 'projects', req, names: ['x'], cmds: 'blocked' })), { t: 'projects', req, names: ['x'], cmds: 'blocked' });
  assert.deepEqual(parseFromAgent(JSON.stringify({ t: 'projects', req, names: [], cmds: 'allowed' })), { t: 'projects', req, names: [], cmds: 'allowed' });
  assert.deepEqual(parseFromAgent(JSON.stringify({ t: 'projects', req, names: [], cmds: '<b>' })), { t: 'projects', req, names: [] });
});

test('the tray menu has one entry for both, with the owner\'s text, and switches the whole group', () => {
  // 9.1.2: the symbol is the C# program RechnerApp.cs (was rechner-tray.ps1).
  const tray = readFileSync(fileURLToPath(new URL('../rechner-windows/RechnerApp.cs', import.meta.url)), 'utf8');
  assert.equal(COMMANDS_MENU, 'Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)');
  assert.ok(tray.includes(`CommandsMenu = "${COMMANDS_MENU}";`));
  assert.ok(tray.includes('new ToolStripMenuItem(Program.CommandsMenu)'));
  assert.ok(!tray.includes('"Claude darf Befehle ausführen (Bash)"'), 'the old entry is gone');
  assert.match(tray, /s == "Bash" \|\| s == "PowerShell" \|\| s == "Monitor"/, 'any command tool in the list means blocked');
});

test('review 8.6.0: the cap of 40 names never cuts off a command tool; a damaged list keeps commands blocked', async () => {
  const others = Array.from({ length: 39 }, (_, i) => `Tool${i}`);
  const list = changeBlocked(others, undefined, 'Bash');
  assert.equal(list.length, 40);
  for (const c of COMMAND_TOOLS) assert.ok(list.includes(c), c);
  assert.deepEqual(withCommandGroup([...others, 'Monitor']).slice(0, 3), [...COMMAND_TOOLS]);
  // "Bash " with a space or a number in the file: not a plain name, so the list counts as damaged (fail closed)
  assert.equal(commandsBlocked(withCommandGroup(['Bash '])), true);
  const dir = await mkdtemp(join(tmpdir(), 'bsa-befehle-'));
  await writeFile(join(dir, 'rechner.json'), JSON.stringify({ blocked: ['Bash ', 7] }));
  assert.equal(commandsBlocked((await loadBlocked(dir)) ?? []), true);
  // a clean list without command tools still allows commands
  assert.equal(commandsBlocked(withCommandGroup(['Edit'])), false);
});
