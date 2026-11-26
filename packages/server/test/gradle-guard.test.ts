import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const guard = join(root, 'packages/android/app/signing-guard.gradle');
const publicKs = join(root, 'packages/android/backsaide-public.keystore');
const slash = (p: string): string => p.replace(/\\/g, '/');

/** Gradle (GRADLE_BIN, on Linux also /usr/bin/gradle) and a JDK (JAVA_HOME) on this machine, or null (the test is then skipped). */
function tools(): { gradle: string; java: string } | null {
  const gradle = process.env.GRADLE_BIN ?? (process.platform === 'win32' ? '' : '/usr/bin/gradle');
  const java = process.env.JAVA_HOME ?? '';
  return gradle && java && existsSync(gradle) && existsSync(java) ? { gradle, java } : null;
}

test('build.gradle takes its release decision from the tested signing guard', () => {
  const build = readFileSync(join(root, 'packages/android/app/build.gradle'), 'utf8');
  assert.match(build, /apply from: 'signing-guard\.gradle'/);
  assert.match(build, /def signingProblem = bsaSigningProblem\(System\.getenv\(\), file\('\.\.\/backsaide-public\.keystore'\)\)/);
  assert.match(build, /if \(signingProblem && t\.name ==~/);
  assert.doesNotMatch(build, /getenv\('BACKSAIDE_KEYSTORE'\) != null/, 'the old check that took an empty value for a real key is gone');
});

test('the Gradle signing guard refuses an empty, missing or public keystore and allows a real one', { skip: tools() === null ? 'Gradle or JDK not installed' : false, timeout: 240_000 }, async () => {
  const t = tools();
  assert.ok(t);
  const dir = await mkdtemp(join(tmpdir(), 'bsa-gradle-'));
  const real = join(dir, 'real.keystore');
  await writeFile(real, 'not the public key');
  const copy = join(dir, 'copy-of-public.keystore');
  await copyFile(publicKs, copy);
  const cases: Record<string, string>[] = [
    {},
    { BACKSAIDE_KEYSTORE: '' },
    { BACKSAIDE_KEYSTORE: '   ' },
    { BACKSAIDE_KEYSTORE: slash(join(dir, 'gibt-es-nicht.keystore')) },
    { BACKSAIDE_KEYSTORE: slash(copy) },
    { BACKSAIDE_KEYSTORE: slash(real) },
    { BACKSAIDE_KEYSTORE: '', BSA_ALLOW_DEV_SIGNING: '1' },
    { BACKSAIDE_KEYSTORE: '', BSA_ALLOW_DEV_SIGNING: 'yes' },
  ];
  const groovyMap = (m: Record<string, string>): string => (Object.keys(m).length === 0 ? '[:]' : `[${Object.entries(m).map(([k, v]) => `'${k}': '${v}'`).join(', ')}]`);
  await writeFile(join(dir, 'settings.gradle'), "rootProject.name = 'guard'\n");
  await writeFile(join(dir, 'build.gradle'), [
    `apply from: '${slash(guard)}'`,
    `def pub = file('${slash(publicKs)}')`,
    ...cases.map((c, i) => `println "CASE ${i}: " + (bsaSigningProblem(${groovyMap(c)}, pub) ?: 'ok')`),
    '',
  ].join('\n'));
  // One command line (a .bat needs the shell); an existing Gradle home (GRADLE_USER_HOME) is reused, which is much faster.
  const home = process.env.GRADLE_USER_HOME ?? join(dir, 'gradle-home');
  const r = spawnSync(`"${t.gradle}" -q --offline --no-daemon -p "${dir}" help`, {
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, JAVA_HOME: t.java, GRADLE_USER_HOME: home },
    timeout: 230_000,
  });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const result = (i: number): string => new RegExp(`CASE ${i}: (.*)`).exec(r.stdout)?.[1]?.trim() ?? 'missing';
  assert.match(result(0), /nicht gesetzt oder leer/);
  assert.match(result(1), /nicht gesetzt oder leer/, 'an empty value (missing CI secret) is no real key');
  assert.match(result(2), /nicht gesetzt oder leer/);
  assert.match(result(3), /keine vorhandene Datei/);
  assert.match(result(4), /öffentliche Entwicklerschlüssel/, 'a copy of the public key under another name is refused');
  assert.equal(result(5), 'ok');
  assert.equal(result(6), 'ok', 'only the explicit opt-in allows a test build');
  assert.match(result(7), /nicht gesetzt oder leer/);
});
