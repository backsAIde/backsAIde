// Signs the server program for a release: node scripts/sign-release.mjs <program.cjs> <version> <private-key.pem> [out-dir] [--min-node x.y.z]
// Writes manifest.json next to the program (or into out-dir). The private key never belongs into the repository.
// 7.5.0: the manifest also names the lowest Node.js the program runs on (`minNode`, from --min-node or else from
// "engines.node" of package.json), signed on its own as `sig2`; `sig` stays exactly as before, so older servers and the
// start wrappers keep accepting the manifest.
// 8.4.0: --edition standard|ja (else BACKSAIDE_EDITION when set) names the edition of the program (`edition`, signed on
// its own as `sig3`); the updater of 8.4.0 and later installs only a release of the edition it asks for. Without both the
// manifest names no edition (counts as standard).
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';

const args = process.argv.slice(2);
const flag = args.indexOf('--min-node');
const minArg = flag >= 0 ? args[flag + 1] : undefined;
if (flag >= 0) args.splice(flag, 2);
const edFlag = args.indexOf('--edition');
const edition = edFlag >= 0 ? args[edFlag + 1] : process.env.BACKSAIDE_EDITION?.trim().toLowerCase() || undefined;
if (edFlag >= 0) args.splice(edFlag, 2);
if (edition !== undefined && edition !== 'standard' && edition !== 'ja') {
  console.error('--edition must be standard or ja');
  process.exit(2);
}
const [program, version, keyFile, outDir] = args;
if (!program || !version || !keyFile || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) {
  console.error('Usage: node scripts/sign-release.mjs <program.cjs> <version x.y.z> <private-key.pem> [out-dir] [--min-node x.y.z]');
  process.exit(2);
}

/** ">=22.13" or ">=22.13.0" as "22.13.0"; anything else gives no minimum. */
function fromEngines() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const m = /^>=\s*(\d{1,3})(?:\.(\d{1,3}))?(?:\.(\d{1,3}))?$/.exec(String(pkg.engines?.node ?? '').trim());
    return m ? `${m[1]}.${m[2] ?? 0}.${m[3] ?? 0}` : undefined;
  } catch {
    return undefined;
  }
}
const minNode = minArg ?? fromEngines();
if (minNode !== undefined && !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(minNode)) {
  console.error('--min-node must be x.y.z');
  process.exit(2);
}

const data = readFileSync(program);
const sha256 = createHash('sha256').update(data).digest('hex');
const key = createPrivateKey(readFileSync(keyFile));
const text = `backsaide-release:v1\n${version}\n${sha256}\n${data.length}`;
const sig = sign(null, Buffer.from(text), key).toString('base64');
const manifest = { version, sha256, size: data.length, sig };
if (minNode) {
  const text2 = `backsaide-release:v2\n${version}\n${sha256}\n${data.length}\nnode>=${minNode}`;
  Object.assign(manifest, { minNode, sig2: sign(null, Buffer.from(text2), key).toString('base64') });
}
if (edition) {
  const text3 = `backsaide-release:v3\n${version}\n${sha256}\n${data.length}\nedition=${edition}`;
  Object.assign(manifest, { edition, sig3: sign(null, Buffer.from(text3), key).toString('base64') });
}
const out = join(outDir ?? dirname(program), 'manifest.json');
writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`manifest written: ${out}\nversion ${version}\nsha256 ${sha256}${minNode ? `\nNode.js >= ${minNode}` : ''}${edition ? `\nedition ${edition}` : ''}`);
