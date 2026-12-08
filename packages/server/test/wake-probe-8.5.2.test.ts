import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { WAKE_PROBE_PS, parseWakeProbe, probeWakeWindows } from '../src/wake.js';

/**
 * Field test 02.12.2026: the Windows service runs without administrator rights, Get-NetAdapterPowerManagement then
 * shows no card and the health page warned "this PC cannot be woken" although Wake-on-LAN worked. Now an empty answer
 * falls back to `powercfg /devicequery wake_armed`; anything unclear is "unknown", never "cannot wake".
 */

test('the probe answer: a count above 0 can wake, 0 cannot, anything else is unknown', () => {
  assert.equal(parseWakeProbe('pm 1\r\n'), true);
  assert.equal(parseWakeProbe('armed 2'), true);
  assert.equal(parseWakeProbe('pm 0'), false);
  assert.equal(parseWakeProbe('armed 0'), false);
  assert.equal(parseWakeProbe('unknown'), null);
  assert.equal(parseWakeProbe(''), null);
  // the old answer (a bare count) must not decide any more: a bare 0 was the wrong warning
  assert.equal(parseWakeProbe('0'), null);
  assert.equal(parseWakeProbe('Zugriff verweigert'), null);
});

test('without Windows the probe does not run', async () => {
  assert.equal(await probeWakeWindows('linux'), null);
});

test('the probe script runs in PowerShell and answers in the agreed form', { skip: process.platform !== 'win32' }, () => {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WAKE_PROBE_PS], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  assert.match(out.trim(), /^(pm \d+|armed \d+|unknown)$/);
});
