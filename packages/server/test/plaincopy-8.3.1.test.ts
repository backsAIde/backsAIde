import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plainCopy } from '../src/plaincopy.js';

/**
 * 8.3.1: fs.copyFile calls fchown, which the hardened service on Pi and Linux forbids (~@privileged): the process was
 * killed and no update through the page ever got installed (proved on the Pi: old code exit 255, new code installs).
 * The server copies with plainCopy, and the service units turn a forbidden call into an error instead of a kill.
 */

const root = fileURLToPath(new URL('../../../', import.meta.url));

test('plainCopy copies the content with the given mode and replaces an old target', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-copy-'));
  await writeFile(join(dir, 'a'), 'inhalt');
  await writeFile(join(dir, 'b'), 'alt und länger');
  await plainCopy(join(dir, 'a'), join(dir, 'b'), 0o644);
  assert.equal(await readFile(join(dir, 'b'), 'utf8'), 'inhalt');
  if (process.platform !== 'win32') assert.equal((await stat(join(dir, 'b'))).mode & 0o777, 0o644);
});

test('no fs.copyFile anywhere in the server code', async () => {
  const hits: string[] = [];
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (/\.ts$/.test(e.name) && !/\.generated\.ts$/.test(e.name)) {
        const text = await readFile(p, 'utf8');
        if (/\bcopyFile(Sync)?\s*[,(}]/.test(text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''))) hits.push(p);
      }
    }
  };
  await walk(join(root, 'packages/server/src'));
  assert.deepEqual(hits, []);
});

test('the service units let a forbidden system call fail instead of killing the server', async () => {
  for (const f of ['deploy/backsaide2.service', 'installer/pi/modules/backsaide2/files/backsaide2.service']) {
    const unit = await readFile(join(root, f), 'utf8');
    assert.match(unit, /^SystemCallErrorNumber=EPERM$/m, f);
  }
});
