// Builds the customer installer from the template: node installer/build-installer.mjs <version> <release-tag> <kg-src.sha256-file> <out-dir>
// Embeds the Pi first-start script (base64) and pins the hash of the base archive. Output has CRLF line endings (.cmd).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [version, tag, shaFile, outDir] = process.argv.slice(2);
if (!version || !tag || !shaFile || !outDir) {
  console.error('Usage: node installer/build-installer.mjs <version> <release-tag> <kg-src.sha256-file> <out-dir>');
  process.exit(2);
}
const sha = readFileSync(shaFile, 'utf8').trim();
if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error('bad sha256 file');
const firstboot = readFileSync(join(here, 'pi', 'backsaide-firstboot.sh'), 'utf8').replace(/\r\n/g, '\n');
let t = readFileSync(join(here, 'windows', 'BacksAIde-Installer.template.cmd'), 'utf8').replace(/\r\n/g, '\n');
t = t.split('@@VERSION@@').join(version).split('@@TAG@@').join(tag).split('@@KG_SHA256@@').join(sha).split('@@FIRSTBOOT_B64@@').join(Buffer.from(firstboot, 'utf8').toString('base64'));
if (/@@[A-Z0-9_]+@@/.test(t)) throw new Error('placeholder left');
mkdirSync(outDir, { recursive: true });
const out = join(outDir, 'BacksAIde-Installer.cmd');
// UTF-8 without BOM (a BOM would break the first batch line); the installer reads itself as UTF-8.
writeFileSync(out, Buffer.from(t.replace(/\n/g, '\r\n'), 'utf8'));
console.log(`written ${out}`);
