import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * 7.5.1: after "Koppeln …" the tray only started the agent when none was running, so a running agent kept the old
 * pairing and stayed with the old server. Found in the installer test on a test VM. The tray script is PowerShell with a
 * Windows UI, so this checks the order of the calls in the pairing function.
 */

const tray = readFileSync(fileURLToPath(new URL('../rechner-windows/rechner-tray.ps1', import.meta.url)), 'utf8');

test('a successful pairing stops the running agent before it starts it again', () => {
  const body = /function Invoke-Pair\(\$p[^)]*\) \{([\s\S]*?)\n\}/.exec(tray)?.[1] ?? '';
  // 8.2 (D3): Bash stays blocked unless the box in the pairing window is ticked (unticked by default).
  assert.match(body, /if \(\$allowBash\) \{ \$a \+= @\('--erlauben', 'Bash,PowerShell,Monitor'\) \}/);
  assert.match(tray, /\$bash\.Checked = \$false/);
  const ok = /if \(\$r\.code -eq 0\) \{([\s\S]*?)return \$true/.exec(body)?.[1] ?? '';
  // 8.2.1: the restart sits in one helper (also used by "Neu starten"): it must stop before it starts.
  assert.match(ok, /Restart-Agent/, 'restart after pairing');
  const restart = /function Restart-Agent \{([\s\S]*?)\n\}/.exec(tray)?.[1] ?? '';
  const stop = restart.indexOf('Stop-Agent');
  const start = restart.indexOf('Start-Agent');
  assert.ok(stop >= 0, 'Stop-Agent in the restart');
  assert.ok(start > stop, 'Start-Agent after Stop-Agent');
});

test('8.2.1: the tray switches Bash with one change, unchecked unless the stored list allows it', () => {
  assert.match(tray, /'rechner', 'werkzeuge', \$\(if \(\$allow\) \{ '--erlauben' \} else \{ '--sperren' \}\), 'Bash,PowerShell,Monitor'/);
  assert.match(tray, /\$itemBash\.Checked = \$p -and -not \(Test-BashBlocked\)/);
  const t = /function Test-BashBlocked \{([\s\S]*?)\n\}/.exec(tray)?.[1] ?? '';
  assert.match(t, /return \$true\s*$/, 'unreadable or missing list counts as blocked');
});
