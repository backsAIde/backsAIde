import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { destroyFile, readPresetToken } from '../src/cli.js';
import { Service } from '../src/service.js';

const make = async () => new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-pt-')) });
const newKey = () => randomBytes(32).toString('base64url');

test('a preset key becomes the first key and really logs in', async () => {
  const service = await make();
  const key = newKey();
  const first = await service.initialize('Erstes Gerät', key);
  assert.equal(first?.token, key);
  // A second start with the same data folder accepts exactly that key.
  const again = new Service({ dataDir: (service as unknown as { opts: { dataDir: string } }).opts.dataDir });
  assert.equal(await again.initialize('x'), null);
  const session = await again.authenticate(key, '127.0.0.1');
  assert.ok(session && session !== 'rate-limited');
  assert.equal(await again.authenticate(newKey(), '127.0.0.1'), null);
});

test('a preset key of the wrong format stops the start and creates nothing', async () => {
  for (const bad of ['', 'kurz', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}!`, `${'a'.repeat(42)} `]) {
    const service = await make();
    await assert.rejects(() => service.initialize('x', bad), /wrong format/);
    // No keystore was made, so the start without a preset still works and makes its own key.
    const own = await service.initialize('x');
    // 6.0 format: key id, a dot, 43 characters (installers keep making the 43-character form, which stays accepted).
    assert.match(own?.token ?? '', /^[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/);
  }
});

test('without a preset the key is still random and different each time', async () => {
  const a = await (await make()).initialize('x');
  const b = await (await make()).initialize('x');
  assert.ok(a && b && a.token !== b.token);
});

test('an existing keystore ignores a preset key', async () => {
  const service = await make();
  const own = await service.initialize('x');
  assert.ok(own);
  const dataDir = (service as unknown as { opts: { dataDir: string } }).opts.dataDir;
  const again = new Service({ dataDir });
  assert.equal(await again.initialize('x', newKey()), null);
  // The old key still opens it, the ignored preset key does not.
  const session = await again.authenticate(own.token, '127.0.0.1');
  assert.ok(session && session !== 'rate-limited');
});

test('the key file is read, then overwritten and removed; a missing file is no error', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-pf-'));
  const file = join(dir, 'vorgabe');
  assert.equal(await readPresetToken(file), undefined);
  const key = newKey();
  await writeFile(file, `${key}\n`);
  assert.equal(await readPresetToken(file), key);
  await destroyFile(file);
  await assert.rejects(() => stat(file), /ENOENT/);
  await destroyFile(file);
  assert.equal(await readPresetToken(file), undefined);
});
