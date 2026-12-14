import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Edition } from '../src/edition.js';
import { createUpdateControl } from '../src/update/control.js';
import { applyUpdate, checkForUpdate, EditionError, parseManifest, releaseAssets, signedText, signedTextV3, updateEdition, verifyRelease, type Manifest } from '../src/update/update.js';

// 8.4.0: two editions with the same version. The updater stays in its edition: it asks only for its own release files,
// installs only a manifest signed as its edition, and changes the edition only when the admin says so.

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const other = generateKeyPairSync('ed25519').privateKey;

function release(version: string, body: string, edition?: Edition, key = privateKey, edKey = key): { manifest: Manifest; program: Uint8Array } {
  const program = new TextEncoder().encode(body);
  const sha256 = createHash('sha256').update(program).digest('hex');
  const sig = sign(null, Buffer.from(signedText(version, sha256, program.length)), key).toString('base64');
  const manifest: Manifest = { version, sha256, size: program.length, sig };
  if (edition) Object.assign(manifest, { edition, sig3: sign(null, Buffer.from(signedTextV3(version, sha256, program.length, edition)), edKey).toString('base64') });
  return { manifest, program };
}

const API = 'https://api.github.com/repos/backsAIde/backsAIde/releases/latest';
const DL = 'https://github.com/backsAIde/backsAIde/releases/download/v8.4.0';
const both = [
  { name: 'manifest.json', browser_download_url: `${DL}/manifest.json` },
  { name: 'backsaide-server.cjs', browser_download_url: `${DL}/backsaide-server.cjs` },
  { name: 'manifest-JA.json', browser_download_url: `${DL}/manifest-JA.json` },
  { name: 'backsaide-server-JA.cjs', browser_download_url: `${DL}/backsaide-server-JA.cjs` },
];

const fake = (routes: Record<string, unknown>) => async (url: string) => {
  const hit = routes[url];
  if (hit === undefined) return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
  const bytes = hit instanceof Uint8Array ? hit : new TextEncoder().encode(JSON.stringify(hit));
  return { ok: true, status: 200, json: async () => hit, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
};

test('release files: the standard edition keeps the names older updaters ask for, J/A has its own', () => {
  // 8.3.x servers look for exactly these two names (update.ts of 8.3.1), so they always get the standard edition.
  assert.deepEqual(releaseAssets('standard'), { manifest: 'manifest.json', program: 'backsaide-server.cjs' });
  assert.deepEqual(releaseAssets('ja'), { manifest: 'manifest-JA.json', program: 'backsaide-server-JA.cjs' });
});

test('the updater picks the files of its own edition from a release that has both', async () => {
  const f = fake({ [API]: { tag_name: 'v8.4.0', assets: both } });
  const std = await checkForUpdate('8.3.1', f, undefined, { installed: 'standard' });
  assert.equal(std?.manifestUrl, `${DL}/manifest.json`);
  assert.equal(std?.programUrl, `${DL}/backsaide-server.cjs`);
  assert.equal(std?.edition, 'standard');
  // Without the new options (as 8.3.x calls it) it is the standard edition too.
  assert.equal((await checkForUpdate('8.3.1', f))?.programUrl, `${DL}/backsaide-server.cjs`);
  const ja = await checkForUpdate('8.3.1', f, undefined, { installed: 'ja' });
  assert.equal(ja?.manifestUrl, `${DL}/manifest-JA.json`);
  assert.equal(ja?.programUrl, `${DL}/backsaide-server-JA.cjs`);
  assert.equal(ja?.edition, 'ja');
  assert.equal(ja?.sameVersion, undefined);
});

test('a J/A updater never falls back to the standard files silently', async () => {
  const onlyStd = fake({ [API]: { tag_name: 'v8.4.1', assets: both.slice(0, 2) } });
  await assert.rejects(() => checkForUpdate('8.4.0', onlyStd, undefined, { installed: 'ja' }), /Fassung J\/A.*BSA_UPDATE_EDITION=standard/);
  // The admin's switch to standard takes it.
  assert.equal((await checkForUpdate('8.4.0', onlyStd, undefined, { installed: 'ja', target: 'standard' }))?.programUrl, `${DL}/backsaide-server.cjs`);
});

test('same version: nothing for the own edition, the deliberate switch to the other edition is offered', async () => {
  const f = fake({ [API]: { tag_name: 'v8.4.0', assets: both } });
  assert.equal(await checkForUpdate('8.4.0', f, undefined, { installed: 'standard' }), null);
  assert.equal(await checkForUpdate('8.4.0', f, undefined, { installed: 'ja' }), null);
  const sw = await checkForUpdate('8.4.0', f, undefined, { installed: 'standard', target: 'ja' });
  assert.equal(sw?.edition, 'ja');
  assert.equal(sw?.sameVersion, true);
  // Older stays older, also with the switch.
  assert.equal(await checkForUpdate('8.4.1', f, undefined, { installed: 'standard', target: 'ja' }), null);
});

test('BSA_UPDATE_EDITION: only standard or ja, anything else keeps the installed edition', () => {
  assert.equal(updateEdition({}, 'ja'), 'ja');
  assert.equal(updateEdition({ BSA_UPDATE_EDITION: 'standard' }, 'ja'), 'standard');
  assert.equal(updateEdition({ BSA_UPDATE_EDITION: ' JA ' }, 'standard'), 'ja');
  assert.equal(updateEdition({ BSA_UPDATE_EDITION: 'pro' }, 'standard'), 'standard');
});

test('verify: a release of the other edition is refused even under the right file names, a forged edition too', () => {
  const ja = release('8.4.0', 'ja', 'ja');
  verifyRelease(ja.manifest, ja.program, pub, '8.3.1', undefined, { edition: 'ja' });
  assert.throws(() => verifyRelease(ja.manifest, ja.program, pub, '8.3.1', undefined, { edition: 'standard' }), EditionError);
  // A manifest without the field is the standard edition (all releases before 8.4.0) ...
  const old = release('8.3.2', 'std');
  verifyRelease(old.manifest, old.program, pub, '8.3.1');
  assert.throws(() => verifyRelease(old.manifest, old.program, pub, '8.3.1', undefined, { edition: 'ja' }), EditionError);
  // ... but from 8.4.0 on it must name its edition (G3): a J/A program stripped of edition and sig3 is refused.
  const stripped = { ...ja.manifest };
  delete stripped.edition;
  delete stripped.sig3;
  assert.throws(() => verifyRelease(stripped, ja.program, pub, '8.3.1'), /nennt seine Fassung nicht/);
  const plain = release('8.4.0', 'std');
  assert.throws(() => verifyRelease(plain.manifest, plain.program, pub, '8.3.1'), /nennt seine Fassung nicht/);
  // The edition is signed: changing it or signing it with another key fails.
  assert.throws(() => verifyRelease({ ...ja.manifest, edition: 'standard' }, ja.program, pub, '8.3.1', undefined, { edition: 'standard' }), /Signatur/);
  const forged = release('8.4.0', 'ja', 'ja', privateKey, other);
  assert.throws(() => verifyRelease(forged.manifest, forged.program, pub, '8.3.1', undefined, { edition: 'ja' }), /Signatur/);
  // The same version only with the switch.
  assert.throws(() => verifyRelease(ja.manifest, ja.program, pub, '8.4.0', undefined, { edition: 'ja' }), /nicht neuer/);
  verifyRelease(ja.manifest, ja.program, pub, '8.4.0', undefined, { edition: 'ja', sameVersion: true });
  assert.throws(() => verifyRelease(ja.manifest, ja.program, pub, '8.4.1', undefined, { edition: 'ja', sameVersion: true }), /nicht neuer/);
});

test('manifest: edition and sig3 come together, only known editions', () => {
  const ja = release('8.4.0', 'x', 'ja');
  assert.deepEqual(parseManifest(ja.manifest), ja.manifest);
  for (const bad of [{ ...ja.manifest, edition: 'pro' }, { ...ja.manifest, sig3: undefined }, { ...release('8.4.0', 'x').manifest, sig3: ja.manifest.sig3 }]) assert.throws(() => parseManifest(bad), /Manifest/);
});

test('apply in the J/A edition installs the J/A program and refuses a standard one placed under the J/A names', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ed-'));
  const programFile = join(dir, 'backsaide-server.cjs');
  const stateDir = join(dir, 'state');
  await writeFile(programFile, 'alt');
  const av = { version: '8.4.1', manifestUrl: `${DL}/manifest-JA.json`, programUrl: `${DL}/backsaide-server-JA.cjs`, edition: 'ja' as const };
  const swapped = release('8.4.1', 'std', 'standard');
  await assert.rejects(() => applyUpdate(av, { current: '8.4.0', publicKeyPem: pub, programFile, stateDir, fetchFn: fake({ [av.manifestUrl]: swapped.manifest, [av.programUrl]: swapped.program }) }), EditionError);
  assert.equal(await readFile(programFile, 'utf8'), 'alt');
  const ja = release('8.4.1', 'ja-neu', 'ja');
  assert.equal(await applyUpdate(av, { current: '8.4.0', publicKeyPem: pub, programFile, stateDir, fetchFn: fake({ [av.manifestUrl]: ja.manifest, [av.programUrl]: ja.program }) }), '8.4.1');
  assert.equal(await readFile(programFile, 'utf8'), 'ja-neu');
  // The edition stays in the manifest next to the program.
  assert.equal(JSON.parse(await readFile(`${programFile}.manifest.json`, 'utf8')).edition, 'ja');
});

test('update control: asks for its edition, reports installed, target and available edition', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-edc-'));
  const asked: unknown[] = [];
  const control = createUpdateControl({
    current: '8.4.0',
    publicKeyPem: pub,
    programFile: join(dir, 'p.cjs'),
    stateDir: dir,
    enabled: true,
    restartsItself: false,
    restart: () => undefined,
    edition: 'standard',
    updateEdition: 'ja',
    check: async (current, ...rest) => {
      asked.push({ current, ...rest[2] });
      return { version: '8.4.0', manifestUrl: 'https://github.com/m', programUrl: 'https://github.com/p', edition: 'ja', sameVersion: true };
    },
  });
  const st = await control.status();
  assert.deepEqual(asked, [{ current: '8.4.0', installed: 'standard', target: 'ja' }]);
  assert.equal(st.edition, 'standard');
  assert.equal(st.updateEdition, 'ja');
  assert.equal(st.available, '8.4.0');
  assert.equal(st.availableEdition, 'ja');
});

test('9.1.7: the server labels an internal build "x.y.z I"; tests and releases are not internal', async () => {
  const { versionLabel } = await import('../src/edition.js');
  const { INTERN } = await import('../src/version.generated.js');
  assert.equal(versionLabel('9.1.7', 'ja', true), '9.1.7 I J/A');
  assert.equal(versionLabel('9.1.7', 'standard'), '9.1.7');
  assert.equal(INTERN, false);
});
