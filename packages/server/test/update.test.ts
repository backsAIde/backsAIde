import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyUpdate, checkForUpdate, confirmUpdate, isNewer, parseManifest, pendingUpdate, signedText, verifyRelease, type Manifest } from '../src/update/update.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const other = generateKeyPairSync('ed25519').privateKey;

function release(version: string, body: string, key = privateKey): { manifest: Manifest; program: Uint8Array } {
  const program = new TextEncoder().encode(body);
  const sha256 = createHash('sha256').update(program).digest('hex');
  const sig = sign(null, Buffer.from(signedText(version, sha256, program.length)), key).toString('base64');
  return { manifest: { version, sha256, size: program.length, sig }, program };
}

test('version order: only a higher version counts, broken versions never', () => {
  assert.equal(isNewer('2.7.0', '2.6.0'), true);
  assert.equal(isNewer('2.10.0', '2.9.9'), true);
  assert.equal(isNewer('2.6.0', '2.6.0'), false);
  assert.equal(isNewer('2.5.9', '2.6.0'), false);
  assert.equal(isNewer('2.7', '2.6.0'), false);
  assert.equal(isNewer('2.7.0-x', '2.6.0'), false);
});

test('a correctly signed newer release passes; changed program, other key, old version and wrong size are refused', () => {
  const r = release('2.7.0', 'neu');
  verifyRelease(r.manifest, r.program, pub, '2.6.0');
  assert.throws(() => verifyRelease(r.manifest, new TextEncoder().encode('neX'), pub, '2.6.0'), /Prüfsumme/);
  assert.throws(() => verifyRelease(r.manifest, new TextEncoder().encode('neu!'), pub, '2.6.0'), /Größe/);
  const forged = release('2.7.0', 'neu', other);
  assert.throws(() => verifyRelease(forged.manifest, forged.program, pub, '2.6.0'), /Signatur/);
  assert.throws(() => verifyRelease(r.manifest, r.program, pub, '2.7.0'), /nicht neuer/);
  assert.throws(() => verifyRelease({ ...r.manifest, version: '9.9.9' }, r.program, pub, '2.6.0'), /Signatur/);
});

test('manifest parsing refuses nonsense', () => {
  const r = release('2.7.0', 'x');
  assert.deepEqual(parseManifest(r.manifest), r.manifest);
  for (const bad of [null, 5, {}, { ...r.manifest, version: 'x' }, { ...r.manifest, sha256: 'zz' }, { ...r.manifest, size: -1 }, { ...r.manifest, size: 1e12 }, { ...r.manifest, sig: '' }]) assert.throws(() => parseManifest(bad), /Manifest/);
});

const fake = (routes: Record<string, unknown>) => async (url: string) => {
  const hit = routes[url];
  if (hit === undefined) return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
  const bytes = hit instanceof Uint8Array ? hit : new TextEncoder().encode(JSON.stringify(hit));
  return { ok: true, status: 200, json: async () => hit, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
};

test('check: newer release is found, same or older gives nothing, foreign download hosts are refused', async () => {
  const api = 'https://api.github.com/repos/backsAIde/backsAIde/releases/latest';
  const asset = (u: string) => [{ name: 'manifest.json', browser_download_url: `${u}/m` }, { name: 'backsaide-server.cjs', browser_download_url: `${u}/p` }];
  const good = fake({ [api]: { tag_name: 'v2.7.0', assets: asset('https://github.com/backsAIde/backsAIde/releases/download/v2.7.0') } });
  assert.equal((await checkForUpdate('2.6.0', good))?.version, '2.7.0');
  assert.equal(await checkForUpdate('2.7.0', good), null);
  const evil = fake({ [api]: { tag_name: 'v2.7.0', assets: asset('https://evil.example.com/x') } });
  await assert.rejects(() => checkForUpdate('2.6.0', evil), /erwarteten Dateien/);
  await assert.rejects(() => checkForUpdate('2.6.0', fake({})), /HTTP 404/);
});

test('apply: swaps the file, keeps the old one, sets the marker; a forged release leaves everything untouched', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-up-'));
  const programFile = join(dir, 'backsaide-server.cjs');
  await writeFile(programFile, 'alt');
  const stateDir = join(dir, 'state');
  const av = { version: '2.7.0', manifestUrl: 'https://github.com/m', programUrl: 'https://github.com/p' };
  const forged = release('2.7.0', 'boese', other);
  await assert.rejects(() => applyUpdate(av, { current: '2.6.0', publicKeyPem: pub, programFile, stateDir, fetchFn: fake({ [av.manifestUrl]: forged.manifest, [av.programUrl]: forged.program }) }), /Signatur/);
  assert.equal(await readFile(programFile, 'utf8'), 'alt');
  assert.equal(await pendingUpdate(stateDir), null);
  const r = release('2.7.0', 'neu');
  assert.equal(await applyUpdate(av, { current: '2.6.0', publicKeyPem: pub, programFile, stateDir, fetchFn: fake({ [av.manifestUrl]: r.manifest, [av.programUrl]: r.program }) }), '2.7.0');
  assert.equal(await readFile(programFile, 'utf8'), 'neu');
  assert.equal(await readFile(`${programFile}.prev`, 'utf8'), 'alt');
  // The signed manifest lies next to the new program, so the start wrapper can check it again before every start.
  assert.deepEqual(JSON.parse(await readFile(`${programFile}.manifest.json`, 'utf8')), r.manifest);
  assert.equal(await pendingUpdate(stateDir), '2.7.0');
  // A second update keeps the first manifest next to the previous program.
  const r2 = release('2.8.0', 'neuer');
  await applyUpdate({ ...av, version: '2.8.0' }, { current: '2.7.0', publicKeyPem: pub, programFile, stateDir, fetchFn: fake({ [av.manifestUrl]: r2.manifest, [av.programUrl]: r2.program }) });
  assert.deepEqual(JSON.parse(await readFile(`${programFile}.prev.manifest.json`, 'utf8')), r.manifest);
  assert.deepEqual(JSON.parse(await readFile(`${programFile}.manifest.json`, 'utf8')), r2.manifest);
  await confirmUpdate(stateDir);
  assert.equal(await pendingUpdate(stateDir), null);
  await assert.rejects(() => stat(`${programFile}.new`));
});
