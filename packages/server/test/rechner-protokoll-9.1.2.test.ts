import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { logToFile, watchParent } from '../src/rechner/agent.js';

/** 9.1.2: "rechner start --protokoll <file>": the Windows symbol starts the agent without cmd; the agent writes its log. */
test('the agent appends its output lines to the log file, UTF-8, one line each', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bsa-log-'));
  const keep = { log: console.log, error: console.error, warn: console.warn };
  try {
    const file = join(dir, 'backsAIde-Rechner.log');
    logToFile(file);
    console.log('10.12.26, 08:00:00 Verbunden mit https://notizen.example.de als „Arbeitsplatz“.');
    console.error('Fehler', 42);
    console.warn('Achtung');
    assert.equal(readFileSync(file, 'utf8'), '10.12.26, 08:00:00 Verbunden mit https://notizen.example.de als „Arbeitsplatz“.\r\nFehler 42\r\nAchtung\r\n');
    // A folder that cannot be written must not stop the agent.
    logToFile(join(dir, 'gibt-es-nicht', 'x.log'));
    assert.doesNotThrow(() => console.log('still running'));
  } finally {
    console.log = keep.log; console.error = keep.error; console.warn = keep.warn;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the agent notices when the Windows symbol that started it is gone', async () => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);
  await new Promise((r) => child.once('spawn', r));
  let gone = 0;
  const t = watchParent(child.pid!, () => { gone++; }, 50);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(gone, 0, 'still running');
  child.kill();
  await new Promise((r) => child.once('exit', r));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(gone, 1, 'called once after it ended');
  clearInterval(t);
});
