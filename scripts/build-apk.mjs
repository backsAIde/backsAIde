// Builds and signs the Android app without Gradle (aapt2 + javac + d8 + apksigner).
// Used where Gradle cannot run; the Gradle project in packages/android builds the same app for CI.
// Usage: node scripts/build-apk.mjs   (needs ANDROID_HOME = Android SDK and JAVA_HOME = JDK 21; GRADLE_USER_HOME optional)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { checkReleaseCerts, signingPlan } from './apk-signing.mjs';
import { editionOf } from './edition.mjs';
import { legalFileFor } from './public-edition.mjs';

// The signing key is checked first, so a build without the real key stops before anything is built.
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const plan = signingPlan(process.env, version);
if (!plan.ok) {
  console.error(plan.message);
  process.exit(1);
}
if (plan.dev) console.warn('WARNUNG: Testbau mit dem öffentlichen Entwicklerschlüssel. Diese App darf nie verteilt werden.');
// 8.6.0: BSA_APK_TEST_APP=1 makes a second app next to the real one (de.backsaide.app.test, "backsAIde Test") for trying
// out a build on a phone without touching the installed app and its data. Only with the public development key. Such a
// build is never embedded.
const testApp = process.env.BSA_APK_TEST_APP === '1';
if (testApp && !plan.dev) {
  console.error('BSA_APK_TEST_APP=1 only for a test build with the development key (BSA_ALLOW_DEV_SIGNING=1).');
  process.exit(1);
}
const APP_ID = testApp ? 'de.backsaide.app.test' : 'de.backsaide.app';
const out = testApp ? plan.out.replace(/\.apk$/, '-testapp.apk') : plan.out;
// Each build first removes only its own earlier output, so no stale file is left when it fails. A development build
// therefore never deletes the release-signed APK of its version (security review 8.6.0); a stale file under the release
// name is never embedded either, because embed-apk.mjs accepts only the release certificate (checkReleaseCerts).
rmSync(out, { force: true });

// No machine-specific defaults: both tools must be named, a missing one stops with a clear message.
// ("Fehlt", not "ABBRUCH": the tests tell a missing tool apart from a refused signing key.)
const requireDir = (name, what) => {
  const dir = process.env[name]?.trim();
  if (!dir || !existsSync(dir)) {
    console.error(`Fehlt: ${name} ${dir ? `zeigt auf keinen vorhandenen Ordner (${dir})` : 'ist nicht gesetzt'}. Erwartet: ${what}.`);
    process.exit(1);
  }
  return dir;
};
const SDK = requireDir('ANDROID_HOME', 'Ordner des Android SDK');
const JDK = requireDir('JAVA_HOME', 'Ordner eines JDK 21');
const platform = readdirSync(join(SDK, 'platforms')).filter((d) => /^android-\d+$/.test(d)).sort().pop();
const bt = join(SDK, 'build-tools', readdirSync(join(SDK, 'build-tools')).sort().pop());
const androidJar = join(SDK, 'platforms', platform, 'android.jar');
const [a, b, c] = version.split('.').map(Number);
const versionCode = a * 10000 + b * 100 + c;

const src = 'packages/android/app/src/main';
const work = 'packages/android/build-manual';

// 6.3: the one library of the app, androidx.webkit (Apache-2.0, message channel addWebMessageListener), pinned by
// version and SHA-256. Taken from the Gradle cache or downloaded once from Google's Maven repository.
const WEBKIT = { version: '1.12.1', sha256: '18a0a51ad129e0c8563f031d46c8a7e61169f56ae84e562a0d75686941262111' };
async function webkitAar() {
  const name = `webkit-${WEBKIT.version}.aar`;
  const ok = (p) => existsSync(p) && createHash('sha256').update(readFileSync(p)).digest('hex') === WEBKIT.sha256;
  const home = process.env.GRADLE_USER_HOME?.trim();
  const cache = home ? join(home, 'caches/modules-2/files-2.1/androidx.webkit/webkit', WEBKIT.version) : '';
  if (cache && existsSync(cache)) for (const d of readdirSync(cache)) if (ok(join(cache, d, name))) return join(cache, d, name);
  const local = join('packages/android/build-manual-libs', name);
  if (ok(local)) return local;
  mkdirSync('packages/android/build-manual-libs', { recursive: true });
  const res = await fetch(`https://dl.google.com/dl/android/maven2/androidx/webkit/webkit/${WEBKIT.version}/${name}`);
  if (!res.ok) throw new Error(`androidx.webkit could not be downloaded (HTTP ${res.status})`);
  writeFileSync(local, Buffer.from(await res.arrayBuffer()));
  if (!ok(local)) throw new Error('androidx.webkit: checksum does not match, file refused');
  return local;
}
const exe = (dir, name) => join(dir, process.platform === 'win32' ? `${name}.exe` : name);
const run = (file, args, opts = {}) => execFileSync(file, args, { stdio: ['ignore', 'inherit', 'inherit'], shell: file.endsWith('.bat'), ...opts });

if (!existsSync('packages/ui/dist-web/app.js')) throw new Error('Run "npm run build:ui" first.');
rmSync(work, { recursive: true, force: true });
for (const d of ['gen', 'classes', 'out', 'assets/web']) mkdirSync(join(work, d), { recursive: true });
cpSync('packages/ui/dist-web', join(work, 'assets/web'), { recursive: true });
for (const f of ['LICENSE.txt', 'NOTICE', 'LIZENZEN.md', 'DATENSCHUTZ.md', 'IMPRESSUM.md']) writeFileSync(join(work, 'assets', f), legalFileFor(f, editionOf()));

// The Gradle namespace replaces the package attribute; aapt2 still needs it.
// 9.1.0: ${applicationId} (the provider of the camera photo) is filled in like Gradle does.
let manifest = readFileSync(join(src, 'AndroidManifest.xml'), 'utf8').replace('<manifest ', '<manifest package="de.backsaide.app" ').replaceAll('${applicationId}', APP_ID);
if (testApp) manifest = manifest.replace('android:label="backsAIde"', 'android:label="backsAIde Test"');
writeFileSync(join(work, 'AndroidManifest.xml'), manifest);
let resDir = join(src, 'res');
if (testApp) {
  // The launcher shortcut names its target app; it must be the test app itself.
  resDir = join(work, 'res');
  cpSync(join(src, 'res'), resDir, { recursive: true });
  const sc = join(resDir, 'xml', 'shortcuts.xml');
  writeFileSync(sc, readFileSync(sc, 'utf8').replace('android:targetPackage="de.backsaide.app"', `android:targetPackage="${APP_ID}"`));
}

run(exe(bt, 'aapt2'), ['compile', '--dir', resDir, '-o', join(work, 'res.zip')]);
run(exe(bt, 'aapt2'), [
  'link', '-o', join(work, 'base.apk'), '-I', androidJar, '--manifest', join(work, 'AndroidManifest.xml'),
  '--java', join(work, 'gen'), '--min-sdk-version', '26', '--target-sdk-version', '34',
  '--version-code', String(versionCode), '--version-name', version, join(work, 'res.zip'),
  // 7.1: only a test build with the public development key can be debuggable (web view inspection in the emulator).
  ...(plan.dev && process.env.BSA_APK_DEBUGGABLE === '1' ? ['--debug-mode'] : []),
  // The code keeps its package (R stays de.backsaide.app); only the installed app id changes.
  ...(testApp ? ['--rename-manifest-package', APP_ID, '--custom-package', 'de.backsaide.app'] : []),
]);

const javaFiles = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.java')) javaFiles.push(p); } };
walk(join(src, 'java'));
walk(join(work, 'gen'));
mkdirSync(join(work, 'webkit'), { recursive: true });
run(exe(join(JDK, 'bin'), 'jar'), ['xf', resolvePath(await webkitAar()), 'classes.jar'], { cwd: join(work, 'webkit') });
const webkitJar = join(work, 'webkit', 'classes.jar');
run(exe(join(JDK, 'bin'), 'javac'), ['-encoding', 'UTF-8', '--release', '17', '-Xlint:-options', '-d', join(work, 'classes'), '-cp', [androidJar, webkitJar].join(process.platform === 'win32' ? ';' : ':'), ...javaFiles]);

const classFiles = [];
const walkC = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walkC(p); else if (p.endsWith('.class')) classFiles.push(p); } };
walkC(join(work, 'classes'));
run(join(bt, 'd8.bat'), ['--release', '--min-api', '26', '--lib', androidJar, '--output', join(work, 'out'), ...classFiles, webkitJar]);

run(exe(join(JDK, 'bin'), 'jar'), ['uf', join(work, 'base.apk'), '-C', join(work, 'out'), 'classes.dex']);
// Assets are added with the JDK jar tool: aapt2 on Windows wrote backslashes into entry names (assets/web\index.html), which Android cannot find.
run(exe(join(JDK, 'bin'), 'jar'), ['uf', join(work, 'base.apk'), '-C', work, 'assets']);
run(exe(bt, 'zipalign'), ['-p', '-f', '4', join(work, 'base.apk'), join(work, 'aligned.apk')]);

mkdirSync('dist', { recursive: true });
if (plan.password !== undefined) process.env.BSA_KS_PASS = plan.password; // handed over by environment, so it never shows up in a process list
run(join(bt, 'apksigner.bat'), ['sign', ...plan.args, '--out', out, join(work, 'aligned.apk')]);
const verified = String(run(join(bt, 'apksigner.bat'), ['verify', '--print-certs', out], { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' }));
process.stdout.write(verified);
if (!plan.dev) {
  // 9.1.1 (code review): only an APK signed with the real release certificate is copied (BSA_APK_COPY), not
  // first copied and then refused by embed-apk.mjs. A wrongly signed one does not stay under the release name either.
  const check = checkReleaseCerts([...verified.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/g)].map((m) => m[1]));
  if (!check.ok) {
    rmSync(out, { force: true });
    console.error(check.message);
    process.exit(1);
  }
  if (plan.copyTo) copyFileSync(out, plan.copyTo);
  console.log(`APK ready: ${out}${plan.copyTo ? ` (copy: ${plan.copyTo})` : ''}`);
} else {
  console.log(`Test APK ready: ${out} (development key, not copied, never hand it out)`);
}
