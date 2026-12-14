// 7.3: the package of the Rechner-Agent for Windows (x64): the server bundle (it holds the "rechner" command), node-pty
// for a real terminal (MIT, Microsoft; installed from npm without running its install scripts, only the prebuilt
// Windows x64 parts are kept) and a short guide. 9.1.2: with Node.js and the symbol (C#), packed by Inno Setup into
// backsAIde-Rechner-<version>-Setup.exe. Builds on Windows only. Needs dist/backsaide-server.cjs (npm run build:server).
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { editionLabel, editionOf, editionSuffix, internOf } from './edition.mjs';
import { legalFileFor } from './public-edition.mjs';

if (process.platform !== 'win32') throw new Error('Der Rechner-Agent für Windows wird unter Windows gebaut (C#-Compiler von Windows).');
const NODE_PTY = '1.1.0';
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
if (!existsSync('dist/backsaide-server.cjs')) throw new Error('dist/backsaide-server.cjs fehlt: erst npm run build:server');
const stage = join('dist', 'rechner-stage');
// 8.4.0: the edition of the program in it (BACKSAIDE_EDITION; must be the one dist/backsaide-server.cjs was built as).
const edition = editionOf();
const built = JSON.parse(readFileSync('dist/build-info.json', 'utf8'));
if ((built.edition ?? 'standard') !== edition) throw new Error(`dist/backsaide-server.cjs is edition ${built.edition ?? 'standard'}, not ${edition}`);
const name = `backsAIde-Rechner-${version}${editionSuffix(edition)}-windows`;
const out = join(stage, name);
rmSync(stage, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// node-pty from npm, scripts off (no compiler, nothing runs at install time).
const npmDir = join(stage, 'npm');
mkdirSync(npmDir, { recursive: true });
writeFileSync(join(npmDir, 'package.json'), '{"name":"stage","version":"0.0.0","private":true}');
const npmArgs = ['install', `node-pty@${NODE_PTY}`, '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev'];
execFileSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', 'npm', ...npmArgs], { cwd: npmDir, stdio: 'inherit' });
const src = join(npmDir, 'node_modules', 'node-pty');
const dst = join(out, 'node_modules', 'node-pty');
for (const part of ['package.json', 'LICENSE', 'lib', join('deps', 'winpty', 'LICENSE')]) cpSync(join(src, part), join(dst, part), { recursive: true });
if (!existsSync(join(src, 'prebuilds', 'win32-x64', 'conpty.node'))) throw new Error('node-pty hat keine fertigen Windows-Teile (prebuilds/win32-x64)');
// Debug symbols (.pdb) are not needed to run.
cpSync(join(src, 'prebuilds', 'win32-x64'), join(dst, 'prebuilds', 'win32-x64'), { recursive: true, filter: (f) => !f.endsWith('.pdb') });
// Tests and maps are not needed.
execFileSync(process.execPath, ['-e', `const fs=require('fs'),p=require('path');(function w(d){for(const f of fs.readdirSync(d,{withFileTypes:true})){const x=p.join(d,f.name);if(f.isDirectory())w(x);else if(/\\.test\\.js$|\\.map$/.test(f.name))fs.rmSync(x)}})(${JSON.stringify(join(dst, 'lib'))})`]);

cpSync('dist/backsaide-server.cjs', join(out, 'backsaide-server.cjs'));
for (const f of ['LICENSE.txt', 'NOTICE', 'LIZENZEN.md', 'DATENSCHUTZ.md']) writeFileSync(join(out, f), legalFileFor(f, edition));

const crlf = (s) => s.replace(/\r?\n/g, '\r\n');

// 7.4: Node.js comes with the package (official Windows x64 build, checked against its published SHA-256), so the one
// click install needs nothing beforehand. The download is cached in dist/cache.
const NODE = 'v24.20.0';
// Review 7.4 (finding 7): the expected hash is pinned here, not only taken from the same server as the file.
const NODE_SHA256 = '6cac9ffbca8f6a47091e4b5c772e0606049c3871cb67d900c0cedde630e545ba';
const cache = join('dist', 'cache');
mkdirSync(cache, { recursive: true });
const nodeZipName = `node-${NODE}-win-x64.zip`;
const nodeZip = join(cache, nodeZipName);
const fetchTo = async (url, file) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
};
const sums = join(cache, `node-${NODE}-SHASUMS256.txt`);
if (!existsSync(sums)) await fetchTo(`https://nodejs.org/dist/${NODE}/SHASUMS256.txt`, sums);
if (!existsSync(nodeZip)) await fetchTo(`https://nodejs.org/dist/${NODE}/${nodeZipName}`, nodeZip);
const want = readFileSync(sums, 'utf8').split('\n').find((l) => l.trim().endsWith(`  ${nodeZipName}`))?.split(/\s+/)[0];
const { createHash } = await import('node:crypto');
const have = createHash('sha256').update(readFileSync(nodeZip)).digest('hex');
if (!want || want !== have || have !== NODE_SHA256) {
  rmSync(nodeZip, { force: true });
  throw new Error(`Node.js ${NODE}: Prüfsumme passt nicht (erwartet ${want}, ist ${have})`);
}
const nodeStage = join(stage, 'node-unzip');
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -Path '${nodeZip}' -DestinationPath '${nodeStage}' -Force`], { stdio: 'inherit' });
const nodeRoot = join(nodeStage, `node-${NODE}-win-x64`);
mkdirSync(join(out, 'node'), { recursive: true });
for (const f of ['node.exe', 'LICENSE']) cpSync(join(nodeRoot, f), join(out, 'node', f));
rmSync(nodeStage, { recursive: true, force: true });

// 9.1.2: the symbol in the notification area is one plain Windows program, built with the C# compiler of the .NET
// Framework that ships with every Windows 10/11, and installing is done by an Inno Setup installer. The VBS/PowerShell
// chain of 7.4 to 9.1.1, and a first program that installed itself, were blocked by security suites as malware.
const win = join('packages', 'server', 'rechner-windows');
const csc = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
if (!existsSync(csc)) throw new Error(`C#-Compiler fehlt: ${csc}`);
const numeric = `${version.split(/[^0-9.]/)[0].split('.').concat(['0', '0', '0']).slice(0, 3).join('.')}.0`;
const csSource = join(stage, 'RechnerApp.cs');
writeFileSync(csSource, readFileSync(join(win, 'RechnerApp.cs'), 'utf8').replace('AssemblyVersion("0.0.0.0")', `AssemblyVersion("${numeric}")`));
execFileSync(csc, ['/nologo', '/target:winexe', '/optimize+', '/codepage:65001', `/out:${join(out, 'backsAIde Rechner.exe')}`,
  '/r:System.Web.Extensions.dll', '/r:System.Core.dll',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', csSource], { stdio: 'inherit' });
writeFileSync(join(out, 'LIESMICH.txt'), '﻿' + crlf(`backsAIde Rechner-Agent ${editionLabel(version, edition, internOf())} (Windows)
=========================================

Damit laufen die Claude-Sitzungen aus dem Agenten-Cockpit auf DIESEM Rechner statt auf dem
backsAIde-Server. Der Server reicht nur noch die Ein- und Ausgabe weiter.

Voraussetzung
- Claude Code auf diesem Rechner, mit deinem eigenen Claude-Konto angemeldet.
  (Node.js ist im Paket enthalten, im Ordner "node".)

Einrichten (einmal, ohne Konsole)
1. "backsAIde-Rechner-${version}${editionSuffix(edition)}-Setup.exe" ausführen und den Schritten folgen. Der Agent
   wird nur für deinen Benutzer installiert (ohne Administratorrechte), startet mit Windows
   (Häkchen im Installer) und zeigt sich als
   Symbol unten rechts im Infobereich (lila = verbunden, grau = aus). Er läuft mit deinen
   normalen Rechten.
2. In backsAIde: Menü > Schlüssel > Gerät verbinden > "Rechner für den Agenten" und
   "Koppel-Text kopieren".
3. Rechtsklick auf das Symbol > "Koppeln ...". Der Text ist eingefügt, das Fenster zeigt den
   Server-Namen groß an. Stimmt er, auf "Verbinden" klicken. Fertig.

Benutzen
- Nichts weiter tun. Rechtsklick auf das Symbol zeigt den Status und bietet: Protokoll,
  Neu starten, Anhalten, "Mit Windows starten" an/aus, Entkoppeln, Beenden.
- Arbeitsordner: %USERPROFILE%\backsAIde-Arbeit (Bilder aus dem Cockpit in "bilder").
- Protokoll: %LOCALAPPDATA%\backsAIde-Rechner.log

Sicherheit, bitte lesen
- WICHTIG: Wer deine Cockpit-Sitzung bedient, bedient Claude Code auf DIESEM Rechner. Claude
  kann hier Befehle ausführen. Die Rückfragen von Claude ("Darf ich …?") beantwortet, wer im
  Cockpit sitzt, also auch jemand mit Zugriff auf dein backsAIde-Konto oder auf den Server.
  Koppel deshalb nur mit einem Server, dem du vertraust, und schütze dein Konto.
- Nur verbinden, wenn der angezeigte Server-Name genau deiner ist. Der Koppel-Text gilt
  10 Minuten und nur einmal.
- Der Agent startet nur Claude Code, in seinem Arbeitsordner, und nur für das eingebaute
  Agenten-Cockpit. Nur deine eigenen Sitzungen landen hier, nie die anderer Personen.
- Der Schlüssel dieses Rechners taugt nur für den Rechner-Kanal (nicht für deine Notizen oder
  dein Konto) und liegt mit Windows geschützt in %APPDATA%\backsAIde-Rechner.

Entfernen
- Windows-Einstellungen > Apps > "backsAIde Rechner" > Deinstallieren. Kopplung und
  Arbeitsordner bleiben. Die Schlüssel dieses Rechners widerrufst du vorher im Symbol mit
  "Entkoppeln ..." oder in backsAIde unter Menü > Schlüssel > Geräte.
`));

// The installer (Inno Setup 7, free: https://jrsoftware.org). BSA_ISCC names ISCC.exe when it is not in a usual place.
const isccCandidates = [process.env.BSA_ISCC, join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Inno Setup 7', 'ISCC.exe'),
  join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Inno Setup 7', 'ISCC.exe'), join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Inno Setup 7', 'ISCC.exe')];
const iscc = isccCandidates.find((f) => f && existsSync(f));
if (!iscc) throw new Error('Inno Setup 7 (ISCC.exe) fehlt: installieren von https://jrsoftware.org/isdl.php oder BSA_ISCC setzen');
const setup = join('dist', `backsAIde-Rechner-${version}${editionSuffix(edition)}-Setup.exe`);
rmSync(setup, { force: true });
rmSync(join('dist', `${name}.zip`), { force: true });
execFileSync(iscc, ['/Q', `/DAppVer=${version}`, `/DNumVer=${numeric}`, `/DSuffix=${editionSuffix(edition)}`, `/DSrc=${resolve(out)}`, `/O${resolve('dist')}`,
  resolve(join(win, 'rechner-setup.iss'))], { stdio: 'inherit' });
if (!existsSync(setup)) throw new Error(`${setup} wurde nicht gebaut`);
console.log(`Rechner-Agent: ${setup}`);
