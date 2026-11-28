import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { systemteileCheck } from '../src/zustand/center.js';

/**
 * 8.3.0: the server never installs the cockpit's root parts itself; the check tells the admin when
 * `sudo backsaide-systemteile` is due (or the installer, where the command is missing).
 */

test('off without a cockpit; yellow while the parts are older or unknown; green when they are current', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-parts-'));
  const paths = { helper: join(dir, 'backsaide-term'), version: join(dir, 'cockpit-version'), command: join(dir, 'backsaide-systemteile') };
  assert.deepEqual(await systemteileCheck('8.3.0', paths), { name: 'systemteile', state: 'off', value: null });
  await writeFile(paths.helper, '');
  assert.deepEqual(await systemteileCheck('8.3.0', paths), { name: 'systemteile', state: 'yellow', value: null, why: 'installer' }, 'no stamp, no command: the installer');
  await writeFile(paths.command, '');
  assert.equal((await systemteileCheck('8.3.0', paths)).why, 'update', 'no stamp: the command');
  await writeFile(paths.version, '8.2.5\n');
  assert.equal((await systemteileCheck('8.3.0', paths)).why, 'update');
  await writeFile(paths.version, 'kaputt\n');
  assert.equal((await systemteileCheck('8.3.0', paths)).state, 'yellow');
  await writeFile(paths.version, '8.3.0\n');
  assert.equal((await systemteileCheck('8.3.0', paths)).state, 'green');
  await writeFile(paths.version, '8.10.0\n');
  assert.equal((await systemteileCheck('8.3.0', paths)).state, 'green', 'numeric comparison');
});
