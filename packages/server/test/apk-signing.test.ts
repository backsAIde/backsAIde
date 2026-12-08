import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));

/** Runs the APK build script with a signing file that does not exist and an SDK folder that does not exist either. */
function build(extraEnv: Record<string, string>): { status: number | null; out: string } {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.BSA_ALLOW_DEV_SIGNING;
  Object.assign(env, { BSA_SIGNING: 'kein/solcher/schluessel.json', ANDROID_HOME: 'kein/solches/sdk' }, extraEnv);
  const r = spawnSync(process.execPath, ['scripts/build-apk.mjs'], { cwd: root, env, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** The signing decision itself, as build-apk.mjs makes it. */
function plan(env: Record<string, string>): Record<string, unknown> {
  const code = `import('./scripts/apk-signing.mjs').then((m) => process.stdout.write(JSON.stringify(m.signingPlan(${JSON.stringify(env)}, '9.9.9'))))`;
  const r = spawnSync(process.execPath, ['-e', code], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as Record<string, unknown>;
}

test('without the real signing key the APK build stops at once with a German message', () => {
  const r = build({});
  assert.equal(r.status, 1);
  assert.match(r.out, /ABBRUCH: Der echte Signierschlüssel/);
  assert.doesNotMatch(r.out, /ENOENT/, 'it stops before it looks for the SDK, so nothing is built');
});

test('the public development key is only used on explicit request, and that APK is never copied for handing out', () => {
  const p = plan({ BSA_SIGNING: 'kein/solcher/schluessel.json', BSA_ALLOW_DEV_SIGNING: '1' });
  assert.equal(p.ok, true);
  assert.equal(p.dev, true);
  assert.equal(p.copyTo, null);
  assert.equal(p.out, 'dist/backsAIde-9.9.9-dev.apk', 'a different name, so embed-apk cannot pick it up for a release');
  assert.equal(plan({ BSA_SIGNING: 'kein/solcher/schluessel.json', BSA_ALLOW_DEV_SIGNING: 'yes' }).ok, false, 'only the exact opt-in counts');
  // With the opt-in the script gets past the key check (and here stops only because there is no SDK).
  assert.doesNotMatch(build({ BSA_ALLOW_DEV_SIGNING: '1' }).out, /ABBRUCH/);
});

test('the dev opt-in never uses the release key, even when the release key file exists', () => {
  // package.json stands in for an existing release key file: with the opt-in it must not even be read.
  const p = plan({ BSA_SIGNING: 'package.json', BSA_ALLOW_DEV_SIGNING: '1' });
  assert.equal(p.ok, true);
  assert.equal(p.dev, true);
  assert.equal(p.copyTo, null);
  assert.equal(p.out, 'dist/backsAIde-9.9.9-dev.apk');
});

const fixture = (name: string): Buffer => readFileSync(join(root, 'packages/server/test/fixtures', name));

/** A minimal APK: no entries, only an APK Signing Block (scheme v2) with the given signer certificate, as apksigner writes it. */
function fakeApk(cert: Buffer | null): Buffer {
  const u32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u64 = (n: number): Buffer => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const lp = (...parts: Buffer[]): Buffer => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length), body]); };
  let block = Buffer.alloc(0);
  if (cert) {
    const signedData = lp(lp(), lp(lp(cert)), lp());
    const signer = lp(signedData, lp(), lp());
    const value = lp(signer);
    const pair = Buffer.concat([u64(4 + value.length), u32(0x7109871a), value]);
    const size = pair.length + 8 + 16;
    block = Buffer.concat([u64(size), pair, u64(size), Buffer.from('APK Sig Block 42', 'latin1')]);
  }
  const eocd = Buffer.concat([u32(0x06054b50), Buffer.alloc(4), Buffer.alloc(4), u32(0), u32(block.length), Buffer.alloc(2)]);
  return Buffer.concat([block, eocd]);
}

/** Runs embed-apk.mjs in an own folder (version 9.9.9) with the given APK; apksigner is left out on purpose. */
async function embed(apk: Buffer | null): Promise<{ status: number | null; out: string; written: boolean }> {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-embed-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ version: '9.9.9' }));
  await mkdir(join(dir, 'dist'));
  if (apk) await writeFile(join(dir, 'dist/backsAIde-9.9.9.apk'), apk);
  const r = spawnSync(process.execPath, [join(root, 'scripts/embed-apk.mjs')], { cwd: dir, env: { ...process.env, BSA_APKSIGNER: 'none' }, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, written: existsSync(join(dir, 'packages/server/src/apk.generated.ts')) };
}

test('embed-apk only takes an APK signed with the release certificate', async () => {
  const dev = await embed(fakeApk(fixture('dev-cert.der')));
  assert.equal(dev.status, 1);
  assert.match(dev.out, /öffentlichen Entwicklerschlüssel/);
  assert.equal(dev.written, false, 'a development-signed APK is never embedded');
  const other = await embed(fakeApk(Buffer.from('irgendein anderes Zertifikat')));
  assert.equal(other.status, 1);
  assert.match(other.out, /nicht mit dem echten Release-Zertifikat/);
  const unsigned = await embed(fakeApk(null));
  assert.equal(unsigned.status, 1);
  assert.match(unsigned.out, /keine lesbare Signatur/);
  const missing = await embed(null);
  assert.equal(missing.status, 1);
  assert.match(missing.out, /fehlt/);
  const release = await embed(fakeApk(fixture('release-cert.der')));
  assert.equal(release.status, 0, release.out);
  assert.equal(release.written, true);
});

test('the certificate reader finds the same fingerprints as apksigner', async () => {
  const { apkCertDigests, RELEASE_CERT_SHA256, DEV_CERT_SHA256 } = (await import(pathToFileURL(join(root, 'scripts/apk-signing.mjs')).href)) as { apkCertDigests: (b: Buffer) => string[]; RELEASE_CERT_SHA256: string; DEV_CERT_SHA256: string };
  assert.equal(createHash('sha256').update(fixture('release-cert.der')).digest('hex'), RELEASE_CERT_SHA256);
  assert.equal(createHash('sha256').update(fixture('dev-cert.der')).digest('hex'), DEV_CERT_SHA256);
  assert.deepEqual(apkCertDigests(fakeApk(fixture('release-cert.der'))), [RELEASE_CERT_SHA256]);
  assert.deepEqual(apkCertDigests(Buffer.from('kein apk')), []);
});

test('build-apk removes its own old APK of its version before it builds anything', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-build-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ version: '9.9.9' }));
  await mkdir(join(dir, 'dist'));
  await writeFile(join(dir, 'dist/backsAIde-9.9.9.apk'), 'alte Datei');
  await writeFile(join(dir, 'dist/backsAIde-9.9.8.apk'), 'andere Version');
  const signing = join(dir, 'signing.json');
  await writeFile(signing, JSON.stringify({ keystore: 'k.jks', alias: 'a', password: 'p' }));
  const env: NodeJS.ProcessEnv = { ...process.env, BSA_SIGNING: signing, ANDROID_HOME: 'kein/solches/sdk' };
  delete env.BSA_APK_TEST_APP;
  delete env.BSA_ALLOW_DEV_SIGNING;
  spawnSync(process.execPath, [join(root, 'scripts/build-apk.mjs')], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(existsSync(join(dir, 'dist/backsAIde-9.9.9.apk')), false, 'a stale APK under the release name is gone, even though this build stops early');
  assert.equal(existsSync(join(dir, 'dist/backsAIde-9.9.8.apk')), true, 'other versions stay');
});

test('8.6.0 (review): a development build never deletes the release-signed APK of its version, only its -dev file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-build-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ version: '9.9.9' }));
  await mkdir(join(dir, 'dist'));
  const signed = fakeApk(fixture('release-cert.der'));
  await writeFile(join(dir, 'dist/backsAIde-9.9.9.apk'), signed);
  await writeFile(join(dir, 'dist/backsAIde-9.9.9-dev.apk'), fakeApk(fixture('dev-cert.der')));
  const env: NodeJS.ProcessEnv = { ...process.env, BSA_SIGNING: 'kein/solcher/schluessel.json', ANDROID_HOME: 'kein/solches/sdk', BSA_ALLOW_DEV_SIGNING: '1' };
  delete env.BSA_APK_TEST_APP;
  spawnSync(process.execPath, [join(root, 'scripts/build-apk.mjs')], { cwd: dir, env, encoding: 'utf8' });
  assert.deepEqual(readFileSync(join(dir, 'dist/backsAIde-9.9.9.apk')), signed, 'the release-signed APK stays untouched');
  assert.equal(existsSync(join(dir, 'dist/backsAIde-9.9.9-dev.apk')), false, 'the old -dev file goes');
  // Not release-signed (an old test build under the release name): it stays too; embed-apk.mjs refuses to embed it.
  await writeFile(join(dir, 'dist/backsAIde-9.9.9.apk'), fakeApk(fixture('dev-cert.der')));
  spawnSync(process.execPath, [join(root, 'scripts/build-apk.mjs')], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(existsSync(join(dir, 'dist/backsAIde-9.9.9.apk')), true, 'a development build touches only its own -dev file');
});

test('the release key file comes from BSA_SIGNING; the release APK is copied only when BSA_APK_COPY names a folder', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-sign-'));
  const file = join(dir, 'signing.json');
  await writeFile(file, JSON.stringify({ keystore: 'k.jks', alias: 'a', password: 'p' }));
  const plain = plan({ BSA_SIGNING: file });
  assert.equal(plain.ok, true);
  assert.equal(plain.dev, false);
  assert.equal(plain.out, 'dist/backsAIde-9.9.9.apk');
  assert.equal(plain.copyTo, null, 'no copy folder named, no copy');
  assert.equal(plan({ BSA_SIGNING: file, BSA_APK_COPY: 'X:/Ablage/' }).copyTo, 'X:/Ablage/backsAIde-9.9.9.apk');
});

test('8.6.0: a test-app build (BSA_APK_TEST_APP=1) needs the development key and leaves the APKs of its version alone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-testapp-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify({ version: '9.9.9' }));
  await mkdir(join(dir, 'dist'));
  await writeFile(join(dir, 'dist/backsAIde-9.9.9.apk'), 'signierte Fassung');
  await writeFile(join(dir, 'dist/backsAIde-9.9.9-dev-testapp.apk'), 'alter Testbau');
  const base: NodeJS.ProcessEnv = { ...process.env, BSA_SIGNING: 'kein/solcher/schluessel.json', ANDROID_HOME: 'kein/solches/sdk', BSA_APK_TEST_APP: '1' };
  delete base.BSA_ALLOW_DEV_SIGNING;
  const refused = spawnSync(process.execPath, [join(root, 'scripts/build-apk.mjs')], { cwd: dir, env: base, encoding: 'utf8' });
  assert.notEqual(refused.status, 0);
  spawnSync(process.execPath, [join(root, 'scripts/build-apk.mjs')], { cwd: dir, env: { ...base, BSA_ALLOW_DEV_SIGNING: '1' }, encoding: 'utf8' });
  assert.equal(readFileSync(join(dir, 'dist/backsAIde-9.9.9.apk'), 'utf8'), 'signierte Fassung', 'the release APK of this version stays');
  assert.equal(existsSync(join(dir, 'dist/backsAIde-9.9.9-dev-testapp.apk')), false, 'only its own earlier file goes');
});
