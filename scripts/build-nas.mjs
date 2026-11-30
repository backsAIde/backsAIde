// Packs the two NAS packages (Docker) of one version:
//   dist/backsAIde-<version>-NAS-Proxy-Synology-QNAP-UGREEN-Asustor-TerraMaster.zip   Synology, QNAP, UGREEN, Asustor, TerraMaster (behind the NAS reverse proxy)
//   dist/backsAIde-<version>-NAS-Direkt-Unraid-TrueNAS-OpenMediaVault.zip  Unraid, TrueNAS SCALE, OpenMediaVault (own Let's Encrypt certificate)
// No own container image: the NAS loads the official Node.js image, the package brings the signed program file,
// the start files, one compose file and the guide for its systems. The program file must be the signed release build.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { zipSync } from 'fflate';
import { editionOf, editionSuffix } from './edition.mjs';
import { legalFileFor } from './public-edition.mjs';

const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const program = readFileSync('dist/backsaide-server.cjs');
const sha = createHash('sha256').update(program).digest('hex');

// Only ship the program that was signed for the release (consistency check against the release manifest).
const manifestFile = process.argv[2];
if (!manifestFile || !existsSync(manifestFile)) throw new Error('usage: node scripts/build-nas.mjs <manifest.json of the release>');
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
if (manifest.version !== version || manifest.sha256 !== sha) throw new Error(`dist/backsaide-server.cjs is not the release build ${version} (sha ${sha})`);
// 8.4.0: the edition (BACKSAIDE_EDITION) names the packages ("-JA") and must be the one the manifest signs.
const edition = editionOf();
const sfx = editionSuffix(edition);
if ((manifest.edition ?? 'standard') !== edition) throw new Error(`the manifest is of edition ${manifest.edition ?? 'standard'}, not ${edition}`);

const lf = (file) => {
  const b = readFileSync(file);
  if (b.includes(13)) throw new Error(`${file} has Windows line endings`);
  return b;
};
const text = (s) => new TextEncoder().encode(s);

// The guides hold both variants; <!-- PROXY --> and <!-- DIREKT --> blocks are kept or dropped per package.
const guide = (file, keep) => {
  const drop = keep === 'PROXY' ? 'DIREKT' : 'PROXY';
  let t = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  t = t.replace(new RegExp(`<!-- ${drop} -->[\\s\\S]*?<!-- /${drop} -->\\n?`, 'g'), '');
  t = t.replace(new RegExp(`<!-- /?${keep} -->\\n?`, 'g'), '');
  if (/<!-- \/?(PROXY|DIREKT) -->/.test(t)) throw new Error(`${file}: unbalanced variant markers`);
  return text(t.replace(/\n{3,}/g, '\n\n'));
};

const variants = [
  {
    key: 'PROXY',
    name: `backsAIde-${version}${sfx}-NAS-Proxy-Synology-QNAP-UGREEN-Asustor-TerraMaster`,
    compose: 'installer/nas/compose.yaml',
    systems: 'Paket NAS-Proxy / package NAS-Proxy\nSynology (Container Manager), QNAP (Container Station), UGREEN (Docker), Asustor (Portainer), TerraMaster (Docker Manager)\n\nUnraid, TrueNAS, OpenMediaVault: Paket/package NAS-Direkt.\n',
  },
  {
    key: 'DIREKT',
    name: `backsAIde-${version}${sfx}-NAS-Direkt-Unraid-TrueNAS-OpenMediaVault`,
    compose: 'installer/nas/compose-eigenes-zertifikat.yaml',
    systems: 'Paket NAS-Direkt / package NAS-Direkt\nUnraid (Compose Manager), TrueNAS SCALE 24.10+ (Apps, Install via YAML), OpenMediaVault (openmediavault-compose)\n\nSynology, QNAP, UGREEN, Asustor, TerraMaster: Paket/package NAS-Proxy.\n',
  },
];

for (const v of variants) {
  const n = v.name;
  const entries = {
    [`${n}/compose.yaml`]: lf(v.compose),
    [`${n}/compose-mit-proxy-container.yaml`]: lf('installer/nas/compose-mit-proxy-container.yaml'),
    // Home network only (own certificate, no domain, no port forwarding): the same on every NAS with Docker.
    [`${n}/compose-heimnetz.yaml`]: lf('installer/nas/compose-heimnetz.yaml'),
    [`${n}/SYSTEME.txt`]: text(v.systems),
    [`${n}/ANLEITUNG-NAS.md`]: guide('installer/nas/ANLEITUNG-NAS.md', v.key),
    [`${n}/NAS-GUIDE-EN.md`]: guide('installer/nas/NAS-GUIDE-EN.md', v.key),
    [`${n}/system/nas-start.cjs`]: lf('installer/nas/system/nas-start.cjs'),
    [`${n}/system/backsaide-run.sh`]: lf('installer/pi/modules/backsaide2/files/backsaide-run.sh'),
    [`${n}/system/verify-release.cjs`]: lf('installer/pi/modules/backsaide2/files/verify-release.cjs'),
    [`${n}/system/update-public-key.pem`]: lf('installer/pi/modules/backsaide2/files/update-public-key.pem'),
    [`${n}/system/min-version`]: text(`${version}\n`),
    [`${n}/programm/backsaide-server.cjs.manifest.json`]: readFileSync(manifestFile),
    [`${n}/programm/backsaide-server.cjs`]: program,
    [`${n}/programm/SHA256.txt`]: text(`${sha}  backsaide-server.cjs\n`),
    [`${n}/sicherung/HIER-LIEGEN-DIE-SICHERUNGEN.txt`]: text('Hier legt backsAIde jeden Tag eine geprüfte Sicherung ab (ab Werk bleiben die neuesten 14, einstellbar im Browser unter Über backsAIde und Export). Nimm diesen Ordner in die Sicherung deines NAS auf und kopiere ab und zu eine Datei auf einen anderen Datenträger.\nbacksAIde puts a checked backup here every day (by default the newest 14 stay, set in the browser under About backsAIde and export). Include this folder in the backup of your NAS and now and then copy a file to another drive.\n'),
    [`${n}/daten/HIER-LIEGEN-DEINE-NOTIZEN.txt`]: text('In diesem Ordner speichert backsAIde deine verschlüsselten Notizen, Schlüssel und Einstellungen. Bitte regelmäßig sichern.\nThis folder holds your encrypted notes, keys and settings. Please back it up regularly.\n'),
  };
  for (const f of ['LICENSE.txt', 'NOTICE', 'LIZENZEN.md', 'DATENSCHUTZ.md', 'IMPRESSUM.md']) entries[`${n}/${f}`] = legalFileFor(f, edition);
  // 8.2.3: the skill that guides a customer's Claude through install, update and uninstall.
  for (const f of ['SKILL.md', 'references/webserver.md', 'references/plattformen.md']) entries[`${n}/skills/backsaide-installieren/${f}`] = lf(`docs/skills/backsaide-installieren/${f}`);
  writeFileSync(`dist/${n}.zip`, zipSync(entries, { level: 9 }));
  console.log(`NAS:     dist/${n}.zip`);
}
console.log(`         program sha256 ${sha}`);
