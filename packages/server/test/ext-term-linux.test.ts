import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { launchMode, osUserFor, terminalCommand } from '../src/ext/term/launch.js';
import { emptyState } from '../src/ext/store.js';

/**
 * Per-person isolation of terminal sessions (6.9) on Linux (the Pi). Three levels:
 *  1. everywhere: the server builds only the helper call, never a shell of its own (`linux` mode; 8.2: through the root
 *     launcher, see term-launcher-8.2.test.ts; sudo only for a cockpit set up before 8.2);
 *  2. on Linux: the helper refuses bad arguments before doing anything (no root needed);
 *  3. on Linux as root with systemd and BSA_TEST_ISOLATION=1: two real bsu users, and a session of one cannot read
 *     the other's home, the server's data folder or the server process. This changes the system (users, files under
 *     /etc/backsaide), so it only runs on a throw-away test machine, never by default.
 * On Windows levels 2 and 3 are skipped with a message: there is no per-person isolation there (the admin setting
 * "without isolation" is the only way, see ext-terminal.test.ts).
 */

const HELPER = resolve('deploy/linux/backsaide-term');
const onLinux = process.platform === 'linux';
const isRoot = onLinux && typeof process.getuid === 'function' && process.getuid() === 0;
const full = isRoot && process.env.BSA_TEST_ISOLATION === '1' && existsSync('/run/systemd/system');

test('linux mode without the 8.2 launcher: the server only ever calls the helper through sudo, with the bsu user of the person', async () => {
  const mode = launchMode(emptyState().admin, { dataDir: '/tmp/x', platform: 'linux', helper: process.execPath });
  assert.equal(mode.kind, 'linux');
  const forced = { kind: 'linux' as const, helper: '/usr/local/libexec/backsaide-term', socket: null };
  const id = '0123456789abcdef';
  const term = await terminalCommand(forced, emptyState().admin, id, null, { dataDir: '/tmp/x', platform: 'linux' });
  assert.deepEqual([term.cmd, ...term.args], ['sudo', '-n', forced.helper, 'term', 'bsu-0123456789ab']);
  assert.deepEqual(Object.keys(term.env).sort(), ['LANG', 'PATH']);
  const prog = await terminalCommand(forced, emptyState().admin, id, 'claude', { dataDir: '/tmp/x', platform: 'linux' });
  assert.deepEqual(prog.args, ['-n', forced.helper, 'run-pty', 'bsu-0123456789ab', 'claude']);
  assert.throws(() => osUserFor('../../root'));
  // Windows without the admin setting: off.
  assert.deepEqual(launchMode(emptyState().admin, { dataDir: 'C:\\x', platform: 'win32' }), { kind: 'off', reason: 'no_isolation' });
});

test('the helper refuses bad users, modes, programs and names before it does anything', { skip: onLinux ? false : 'Linux only: the helper is a POSIX shell script for the Pi (not testable on Windows)' }, () => {
  const run = (...args: string[]) => spawnSync('/bin/sh', [HELPER, ...args], { encoding: 'utf8', env: {} });
  for (const user of ['root', 'bsu-../x', 'bsu-A', 'bsu-a b', 'bsu-' + 'a'.repeat(40), 'backsaide']) {
    const r = run('check', user);
    assert.notEqual(r.status, 0, user);
  }
  assert.notEqual(run('term').status, 0);
  // A user that does not exist ends with 77 before systemd-run.
  assert.equal(run('check', 'bsu-doesnotexist00').status, 77);
});

test('two persons are separated: no other home, no server data, no server process', { skip: full ? false : 'needs Linux as root with systemd and BSA_TEST_ISOLATION=1 (changes the system: test machine only)' }, () => {
  const a = execFileSync('/bin/sh', [resolve('deploy/linux/bsu-add.sh'), 'aaaaaaaaaaaa0001'], { encoding: 'utf8' }).trim();
  const bUser = execFileSync('/bin/sh', [resolve('deploy/linux/bsu-add.sh'), 'bbbbbbbbbbbb0002'], { encoding: 'utf8' }).trim();
  writeFileSync(`/home/${bUser}/geheim.txt`, 'B-GEHEIM', { mode: 0o600 });
  execFileSync('chown', [`${bUser}:${bUser}`, `/home/${bUser}/geheim.txt`]);
  mkdirSync('/var/lib/backsaide', { recursive: true, mode: 0o700 });
  writeFileSync(join('/var/lib/backsaide', 'probe.txt'), 'SERVER-DATEN');
  mkdirSync('/etc/backsaide', { recursive: true });
  writeFileSync('/etc/backsaide/allowed-programs', 'cat=/usr/bin/cat\nls=/usr/bin/ls\n', { mode: 0o644 });
  const helper = '/usr/local/libexec/backsaide-term';
  execFileSync('install', ['-m', '0755', '-o', 'root', '-g', 'root', HELPER, helper]);
  const run = (...args: string[]) => spawnSync(helper, args, { encoding: 'utf8', env: {} });
  assert.equal(run('check', a).status, 0);
  assert.doesNotMatch(run('run', a, 'cat', `/home/${bUser}/geheim.txt`).stdout, /B-GEHEIM/);
  assert.doesNotMatch(run('run', a, 'cat', '/var/lib/backsaide/probe.txt').stdout, /SERVER-DATEN/);
  assert.doesNotMatch(run('run', a, 'cat', `/proc/${process.pid}/environ`).stdout, /PATH=/);
  assert.notEqual(run('run', a, 'sh', '-c', 'id').status, 0, 'a program outside the allow-list');
  assert.equal(run('run', bUser, 'cat', `/home/${bUser}/geheim.txt`).stdout.trim(), 'B-GEHEIM', 'the owner of the home reads it');
});
