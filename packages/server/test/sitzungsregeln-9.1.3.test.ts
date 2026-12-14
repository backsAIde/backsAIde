import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionRules } from '../src/rechner/protocol.js';

// Security review 14.12.2026: a session rule must never start a shell or an interpreter, however it is written (path,
// quotes, file ending, a wrapper such as nohup or timeout, a Windows script host).
const add = (ruleContent: string, toolName = 'Bash'): unknown[] => [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName, ruleContent }] }];
const SHELL_STARTS = [
  'bash.exe:*', 'python.exe:*', 'node.exe -e x', 'py.exe:*', 'pythonw.exe x', 'python3.12 -c x', 'cmd/c dir', '"powershell" -c x',
  'C:\\Windows\\System32\\cmd.exe /c dir', 'C:\\Windows\\System32\\cmd.exe:*', '/bin/sh -c x', '"C:\\Program Files\\nodejs\\node.exe" x',
  'cscript x.vbs', 'wscript x', 'mshta x', 'rundll32 x', 'regsvr32 x', 'xargs rm', 'eval x', 'exec x', 'source x',
  'nohup x', 'timeout 5 bash', 'nice bash', 'A=1 python x', '* x', 'py* x', '& x', 'CMD.EXE /c x', 'PowerShell.ps1',
  'git' + String.fromCharCode(0x2028) + 'status',
];
const ALLOWED = ['git status:*', 'npm test', 'npm run build:*', 'ls -la', 'docker ps', './scripts/build.sh'];

test('9.1.3: no session rule starts a shell or interpreter, however it is written', () => {
  for (const s of SHELL_STARTS) for (const tool of ['Bash', 'PowerShell', 'monitor']) assert.deepEqual(sessionRules(add(s, tool), true), [], `${tool}(${s})`);
  for (const s of ALLOWED) assert.equal(sessionRules(add(s), true).length, 1, s);
});
