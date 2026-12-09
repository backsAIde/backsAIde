// Packs the server installers of one version (the program comes signed from the release, or lies signed in the package):
//   dist/backsAIde-<version>-Lx.tar.gz   Linux server (Debian, Ubuntu): install.sh, acme.sh, systemd unit
//   dist/backsAIde-<version>-Mac.tar.gz  Mac server (macOS 12+): install.sh, launchd, own Let's Encrypt client in the server
//   dist/backsAIde-<version>-MS.zip      Windows server (2016+, also Windows 10/11): PowerShell installer, scheduled task
// The Raspberry Pi package (-PI) is the Windows installer for the Pi, made by installer/build-installer.mjs.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { zipSync } from 'fflate';
import { editionOf, editionSuffix } from './edition.mjs';
import { legalFileFor } from './public-edition.mjs';

const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
// 8.4.0: the edition (BACKSAIDE_EDITION); it must be the one the program was built as. J/A packages are named
// backsAIde-<version>-JA-..., sign the edition into the manifest and download the "-JA" release files.
const edition = editionOf();
const sfx = editionSuffix(edition);
const pi = 'installer/pi/modules/backsaide2/files';
const legal = ['LICENSE.txt', 'NOTICE', 'LIZENZEN.md', 'DATENSCHUTZ.md'];
// 7.1 (review): files in the tarballs belong to root, not to the build machine's user (root unpacks and runs them).
const tarVersion = execFileSync('tar', ['--version'], { encoding: 'utf8' });
const ROOT_OWNED = tarVersion.includes('GNU tar') ? ['--owner=0', '--group=0', '--numeric-owner'] : ['--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root'];
const unixScripts = (work, list) => {
  for (const f of list) {
    chmodSync(join(work, f), 0o755);
    // Unix line endings matter for bash; the sources are kept with LF, check it here.
    if (readFileSync(join(work, f), 'utf8').includes('\r')) throw new Error(`${f} has Windows line endings`);
  }
};
// Pin the download address to this release: "latest" would point to an older release while this one is a pre-release.
const LATEST = 'https://github.com/backsAIde/backsAIde/releases/latest/download';
const pinned = `https://github.com/backsAIde/backsAIde/releases/download/v${version}`;
const pin = (file) => {
  let t = readFileSync(file, 'utf8');
  if (!t.includes(LATEST)) throw new Error(`${file}: download address not found`);
  t = t.split(LATEST).join(pinned);
  // 8.4.0: the release files of this edition.
  if (sfx) {
    const from = file.endsWith('.ps1') ? "$AssetSuffix = ''" : 'ASSET_SUFFIX=""';
    if (!t.includes(from)) throw new Error(`${file}: edition suffix not found`);
    t = t.replace(from, file.endsWith('.ps1') ? `$AssetSuffix = '${sfx}'` : `ASSET_SUFFIX="${sfx}"`);
  }
  writeFileSync(file, t);
};
// 9.1.1 (code review): when a server has no Node.js 22.13+, install.sh loads Node from nodejs.org. The version and
// its SHA-256 per architecture are pinned here (taken from the GPG-signed SHASUMS256.txt of that release), not only taken
// from the same server as the file. Node 22 (not 24 as in the Rechner package): the Mac installer supports macOS 12.
const NODE = 'v22.24.0';
const NODE_SHA256 = {
  LINUX_X64: 'd97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2',
  LINUX_ARM64: '2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152',
  DARWIN_X64: 'c31d8e8e0312aa534472f9bbc08745cc00df11ec32038a29a52c34a486478741',
  DARWIN_ARM64: '3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b',
};
const pinNode = (file, os) => {
  let t = readFileSync(file, 'utf8');
  const set = (name, value) => {
    const from = `\n${name}=""\n`;
    if (!t.includes(from)) throw new Error(`${file}: ${name} not found`);
    t = t.replace(from, `\n${name}="${value}"\n`);
  };
  set('NODE_VERSION', NODE);
  for (const arch of ['X64', 'ARM64']) set(`NODE_SHA256_${os}_${arch}`, NODE_SHA256[`${os}_${arch}`]);
  writeFileSync(file, t);
};
// Offline program: before a release exists its download address is empty, so the packages carry the signed program when
// it can be had: dist/manifest.json already signs dist/backsaide-server.cjs for this version, or BSA_RELEASE_KEY names the
// private release key (never in the repository) and it is signed here. Without both (open-source builds) the packages are
// built as before and load the program from the release. The installers check it with the public key either way.
const program = 'dist/backsaide-server.cjs';
const manifest = 'dist/manifest.json';
const signedOk = () => {
  try {
    execFileSync(process.execPath, [join(pi, 'verify-release.cjs'), manifest, program, join(pi, 'update-public-key.pem'), version], { stdio: 'pipe' });
    // 8.4.0: and signed as this edition (the server checks sig3 itself; here only that the field names it).
    return JSON.parse(readFileSync(manifest, 'utf8')).edition === edition;
  } catch {
    return false;
  }
};
// The version (8.4.0: and edition) the bundle was built as (dist/build-info.json, written by build-server.mjs), when the
// bundle is still that build.
const builtVersion = () => {
  try {
    const info = JSON.parse(readFileSync('dist/build-info.json', 'utf8'));
    return info.sha256 === createHash('sha256').update(readFileSync(program)).digest('hex') && (info.edition ?? 'standard') === edition ? info.version : null;
  } catch {
    return null;
  }
};
let bundled = false;
{
  const key = process.env.BSA_RELEASE_KEY;
  const fail = (msg) => {
    if (key) throw new Error(msg);
    console.log(`Note: ${msg}; the packages load the program from the release.`);
  };
  if (!existsSync(program)) fail(`${program} is missing (npm run build:server)`);
  // Signing an older build under this version would be a wrong release (security review 7.4.5: the exact version the
  // bundle was built as, and the bundle unchanged since, not just the version string somewhere in it).
  else if (builtVersion() !== version) fail(`${program} is not a build of version ${version}, edition ${edition} (BACKSAIDE_EDITION=${edition} npm run build:ui and npm run build:server)`);
  else if (existsSync(manifest) && signedOk()) bundled = true;
  else if (!key) fail(`no signed ${manifest} for ${version} (${edition}) and no BSA_RELEASE_KEY`);
  else {
    execFileSync(process.execPath, ['scripts/sign-release.mjs', program, version, key, 'dist', '--edition', edition], { stdio: 'inherit' });
    if (!signedOk()) throw new Error(`${manifest} does not verify with update-public-key.pem: wrong key?`);
    bundled = true;
  }
}
const bundle = (work) => {
  if (!bundled) return;
  cpSync(program, join(work, 'files/backsaide-server.cjs'));
  cpSync(manifest, join(work, 'files/manifest.json'));
};
// 8.2.3: the skill that guides a customer's Claude through install, update and uninstall, in every package.
const INSTALL_SKILL = 'docs/skills/backsaide-installieren';
const installSkill = (work, dest) => {
  cpSync(INSTALL_SKILL, join(work, dest), { recursive: true });
  const check = (dir) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) check(p);
      else if (readFileSync(p, 'utf8').includes('\r')) throw new Error(`${p} has Windows line endings`);
    }
  };
  check(join(work, dest));
};
const fresh = (name) => {
  const work = join('dist', name);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(join(work, 'files'), { recursive: true });
  for (const f of legal) writeFileSync(join(work, f), legalFileFor(f, edition));
  return work;
};

// --- Linux ---
{
  const name = `backsAIde-${version}${sfx}-Lx`;
  const work = fresh(name);
  cpSync('installer/linux/install.sh', join(work, 'install.sh'));
  pin(join(work, 'install.sh'));
  pinNode(join(work, 'install.sh'), 'LINUX');
  // 7.5.1: the way back (keeps the notes unless asked).
  cpSync('installer/linux/uninstall.sh', join(work, 'uninstall.sh'));
  cpSync('installer/linux/files/backsaide2-cert-http.sh', join(work, 'files/backsaide2-cert-http.sh'));
  cpSync('installer/shared/proxy-guide.sh', join(work, 'files/proxy-guide.sh'));
  for (const f of ['backsaide2.service', 'backsaide-run.sh', 'backsaide-systemteile.sh', 'verify-release.cjs', 'update-public-key.pem', 'acme.sh-3.1.6.tar.gz']) cpSync(join(pi, f), join(work, 'files', f));
  bundle(work);
  unixScripts(work, ['install.sh', 'uninstall.sh', 'files/backsaide2-cert-http.sh', 'files/backsaide-run.sh', 'files/backsaide-systemteile.sh', 'files/proxy-guide.sh']);
  if (readFileSync(join(work, 'files/backsaide2.service'), 'utf8').includes('\r')) throw new Error('backsaide2.service has Windows line endings');
  // 7.1: the Agenten-Cockpit setup (run later by the admin as root, see COCKPIT-EINRICHTEN.md) and its guide.
  mkdirSync(join(work, 'agenten-cockpit'));
  for (const f of readdirSync('deploy/linux')) cpSync(join('deploy/linux', f), join(work, 'agenten-cockpit', f));
  // 8.3.0: the version of these parts; install-agenten-cockpit.sh notes it for the server's check "systemteile".
  writeFileSync(join(work, 'agenten-cockpit', 'VERSION'), `${version}\n`);
  cpSync('docs/COCKPIT-EINRICHTEN.md', join(work, 'agenten-cockpit/COCKPIT-EINRICHTEN.md'));
  cpSync('docs/skills/cockpit-einrichten', join(work, 'agenten-cockpit/skills/cockpit-einrichten'), { recursive: true });
  installSkill(work, 'agenten-cockpit/skills/backsaide-installieren');
  unixScripts(work, ['agenten-cockpit/install-agenten-cockpit.sh', 'agenten-cockpit/backsaide-term', 'agenten-cockpit/bsu-add.sh', 'agenten-cockpit/backsaide-agents-addr']);
  for (const f of ['agents.nft', 'backsaide-term-launcher.cjs', 'backsaide-term-launcher.socket', 'backsaide-term-launcher.service', 'backsaide-agents-net.service', 'backsaide-agents-addr.service']) if (readFileSync(join(work, 'agenten-cockpit', f), 'utf8').includes('\r')) throw new Error(`${f} has Windows line endings`);
  execFileSync('tar', [...ROOT_OWNED, '-czf', `${name}.tar.gz`, name], { cwd: 'dist', stdio: 'inherit' });
  rmSync(work, { recursive: true, force: true });
  console.log(`Linux:   dist/${name}.tar.gz`);
}

// --- Mac ---
{
  const name = `backsAIde-${version}${sfx}-Mac`;
  const work = fresh(name);
  cpSync('installer/mac/install.sh', join(work, 'install.sh'));
  pin(join(work, 'install.sh'));
  pinNode(join(work, 'install.sh'), 'DARWIN');
  // 8.2.2: the way back on a Mac too.
  cpSync('installer/mac/uninstall.sh', join(work, 'uninstall.sh'));
  cpSync('installer/shared/proxy-guide.sh', join(work, 'files/proxy-guide.sh'));
  for (const f of ['backsaide-run.sh', 'verify-release.cjs', 'update-public-key.pem']) cpSync(join(pi, f), join(work, 'files', f));
  installSkill(work, 'skills/backsaide-installieren');
  bundle(work);
  unixScripts(work, ['install.sh', 'uninstall.sh', 'files/backsaide-run.sh', 'files/proxy-guide.sh']);
  execFileSync('tar', [...ROOT_OWNED, '-czf', `${name}.tar.gz`, name], { cwd: 'dist', stdio: 'inherit' });
  rmSync(work, { recursive: true, force: true });
  console.log(`Mac:     dist/${name}.tar.gz`);
}

// --- Windows server ---
{
  const name = `backsAIde-${version}${sfx}-MS`;
  const work = fresh(name);
  cpSync('installer/windows-server/install.ps1', join(work, 'install.ps1'));
  pin(join(work, 'install.ps1'));
  cpSync('installer/windows-server/BacksAIde-Server-Installer.cmd', join(work, 'BacksAIde-Server-Installer.cmd'));
  cpSync('installer/windows-server/uninstall.ps1', join(work, 'uninstall.ps1'));
  cpSync('installer/windows-server/BacksAIde-Server-Deinstallieren.cmd', join(work, 'BacksAIde-Server-Deinstallieren.cmd'));
  cpSync('installer/windows-server/files/backsaide-service.cs', join(work, 'files/backsaide-service.cs'));
  for (const f of ['verify-release.cjs', 'update-public-key.pem']) cpSync(join(pi, f), join(work, 'files', f));
  installSkill(work, 'skills/backsaide-installieren');
  bundle(work);
  // Windows PowerShell 5.1 reads scripts without BOM in the ANSI code page: umlauts would break.
  for (const f of ['install.ps1', 'uninstall.ps1']) {
    const b = readFileSync(join(work, f));
    if (!(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf)) throw new Error(`${f} needs a UTF-8 BOM`);
  }
  const entries = {};
  const walk = (dir) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else entries[`${name}/${relative(work, p).split('\\').join('/')}`] = readFileSync(p);
    }
  };
  walk(work);
  writeFileSync(join('dist', `${name}.zip`), zipSync(entries, { level: 9 }));
  rmSync(work, { recursive: true, force: true });
  console.log(`Windows: dist/${name}.zip`);
}
console.log(bundled ? `Program ${version} (signed) is in all three packages.` : 'Packages without the program (download from the release).');
