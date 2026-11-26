// Makes a LOCAL TEST copy of a built Pi installer: it takes kg-src.tgz, manifest.json and backsaide-server.cjs from a folder
// on this PC instead of the GitHub release, so a version can be tried before it is published. Hash of the base system and
// size/hash of the server are still checked by the installer, the signature by the Pi. Never hand this copy to customers.
//   node installer/build-local-test-installer.mjs <BacksAIde-Installer.cmd> <folder with the release files> <out-dir>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [src, folder, outDir] = process.argv.slice(2);
if (!src || !folder || !outDir) {
  console.error('Usage: node installer/build-local-test-installer.mjs <BacksAIde-Installer.cmd> <release folder> <out-dir>');
  process.exit(2);
}
const dir = resolve(folder);
for (const f of ['kg-src.tgz', 'manifest.json', 'backsaide-server.cjs']) if (!existsSync(join(dir, f))) throw new Error(`${f} missing in ${dir}`);
const url = `file:///${dir.replace(/\\/g, '/')}`;
if (/['\s]/.test(url)) throw new Error('folder path must not contain quotes or spaces');
let t = readFileSync(src, 'utf8');
const line = "    $base = if ($auto -and $env:BSA_RELEASE_BASE) { $env:BSA_RELEASE_BASE.TrimEnd('/') } else { $ReleaseBase }";
if (!t.includes(line)) throw new Error('installer changed: source line not found');
t = t.replace(line, `    $base = '${url}'  # LOCAL TEST COPY: files from this PC, not from GitHub`);
// Visible in the window, so this copy is never mistaken for the real one.
const marker = "$ErrorActionPreference = 'Stop'";
if (!t.includes(marker)) throw new Error('installer changed: marker not found');
t = t.replace(marker, `${marker}\r\nWrite-Host 'TESTFASSUNG: nimmt die Programmdateien aus ${dir.replace(/'/g, '')} statt von GitHub. Nicht weitergeben.' -ForegroundColor Yellow`);
mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'BacksAIde-Installer-TEST-lokal.cmd');
writeFileSync(out, t, 'utf8');
console.log(`written ${out} (source: ${url})`);
