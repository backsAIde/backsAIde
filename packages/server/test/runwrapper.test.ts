import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve('deploy/backsaide-run.sh');
const hasSh = spawnSync('sh', ['-c', 'true']).status === 0;
const toSh = (p: string): string => p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_m, d: string) => (process.platform === 'win32' ? `/${d.toLowerCase()}` : `${d}:`));

test('start wrapper: counts starts after an update and goes back to the old program on the fourth', { skip: !hasSh }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-rw-'));
  const prog = join(dir, 'p.cjs');
  await writeFile(prog, 'neu');
  await writeFile(`${prog}.prev`, 'alt');
  await mkdir(join(dir, 'meta'));
  const marker = join(dir, 'meta', 'update-pending');
  await writeFile(marker, '2.7.0\n0\n');
  const run = (): number | null => spawnSync('sh', [toSh(script), toSh(prog), toSh(dir)], { env: { ...process.env, BSA_NODE: 'true' } }).status;
  for (const n of [1, 2, 3]) {
    assert.equal(run(), 0);
    assert.equal(await readFile(prog, 'utf8'), 'neu');
    assert.equal((await readFile(marker, 'utf8')).split('\n')[1], String(n));
  }
  assert.equal(run(), 0);
  assert.equal(await readFile(prog, 'utf8'), 'alt');
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(`${prog}.prev`), false);
  // Without a marker nothing is touched.
  await writeFile(`${prog}.prev`, 'x');
  assert.equal(run(), 0);
  assert.equal(await readFile(prog, 'utf8'), 'alt');
});

/** A wrapper folder like /usr/local/lib/backsaide2, with a test key instead of the rights holder's. */
async function signedSetup() {
  const lib = await mkdtemp(join(tmpdir(), 'bsa-rwlib-'));
  await copyFile(script, join(lib, 'backsaide-run'));
  await copyFile(resolve('installer/pi/modules/backsaide2/files/verify-release.cjs'), join(lib, 'verify-release.cjs'));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  await writeFile(join(lib, 'update-public-key.pem'), publicKey.export({ type: 'spki', format: 'pem' }).toString());
  const dir = await mkdtemp(join(tmpdir(), 'bsa-rwprog-'));
  await mkdir(join(dir, 'meta'));
  const prog = join(dir, 'p.cjs');
  const put = async (file: string, body: string, version: string): Promise<void> => {
    await writeFile(file, body);
    const sha256 = createHash('sha256').update(body).digest('hex');
    const size = Buffer.byteLength(body);
    const sig = sign(null, Buffer.from(`backsaide-release:v1\n${version}\n${sha256}\n${size}`), privateKey).toString('base64');
    await writeFile(`${file}.manifest.json`, JSON.stringify({ version, sha256, size, sig }));
  };
  // The program "runs" as `true`; the signature check runs with the real node.
  const run = () => spawnSync('sh', [toSh(join(lib, 'backsaide-run')), toSh(prog), toSh(dir)], { env: { ...process.env, BSA_NODE: 'true', BSA_VERIFY_NODE: process.execPath }, encoding: 'utf8' });
  return { prog, dir, lib, put, run };
}

test('start wrapper: a signed program starts, a changed one never', { skip: !hasSh }, async () => {
  const { prog, put, run } = await signedSetup();
  await put(prog, 'echt', '5.0.0');
  assert.equal(run().status, 0);
  await writeFile(prog, 'manipuliert');
  const r = run();
  // 78: systemd does not restart it (RestartPreventExitStatus); the reason of the check is in the log.
  assert.equal(r.status, 78);
  assert.match(r.stderr, /no valid signature/);
  assert.match(r.stderr, /verify-release: (size|checksum) differs/);
  // Without any manifest it does not start either.
  await put(prog, 'echt', '5.0.0');
  await writeFile(`${prog}.manifest.json`, '{}');
  assert.equal(run().status, 78);
});

test('start wrapper: a changed program is replaced by the previous signed one', { skip: !hasSh }, async () => {
  const { prog, put, run } = await signedSetup();
  await put(`${prog}.prev`, 'alt', '4.9.0');
  await put(prog, 'neu', '5.0.0');
  await writeFile(prog, 'manipuliert');
  const r = run();
  assert.equal(r.status, 0);
  assert.match(r.stderr, /previous signed program/);
  assert.equal(await readFile(prog, 'utf8'), 'alt');
  assert.match(await readFile(`${prog}.manifest.json`, 'utf8'), /4\.9\.0/);
  assert.equal(existsSync(`${prog}.prev`), false);
});

test('start wrapper: an older signed release than the installed one is refused (no going back to a known flaw)', { skip: !hasSh }, async () => {
  const { prog, lib, put, run } = await signedSetup();
  await writeFile(join(lib, 'min-version'), '5.0.0\n');
  await put(prog, 'alt-aber-signiert', '4.9.0');
  const r = run();
  assert.equal(r.status, 78);
  assert.match(r.stderr, /older than the installed 5\.0\.0/);
  await put(prog, 'neu', '5.0.0');
  assert.equal(run().status, 0);
  await put(prog, 'neuer', '5.1.0');
  assert.equal(run().status, 0);
});
