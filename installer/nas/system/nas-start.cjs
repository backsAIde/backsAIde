// Container start for NAS systems (Docker). Runs as root only long enough to hand the program and data folders
// to an unprivileged user (default 61000:61000, unlikely to belong to a real NAS account), then starts backsAIde as that user.
// The start wrapper backsaide-run.sh keeps the signed update with automatic rollback working.
// Commands of the server (pair, import-vault, ...) go through this file too, so they never run as root:
//   node /opt/backsaide/nas-start.cjs pair
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const num = (v, d) => (/^[1-9][0-9]{0,8}$/.test(v ?? '') ? Number(v) : d);
const UID = num(process.env.BSA_UID, 61000);
const GID = num(process.env.BSA_GID, 61000);
const PROGRAM = '/app/backsaide-server.cjs';
const RUN = '/opt/backsaide/backsaide-run.sh';
const MARKER = 'HIER-LIEGEN-DEINE-NOTIZEN.txt';
const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;
const drop = asRoot ? { uid: UID, gid: GID } : {};
const env = { ...process.env, HOME: '/tmp' };

function fail(msg) {
  console.error(`backsAIde: ${msg}`);
  process.exit(1);
}

function run(cmd, args) {
  const child = spawn(cmd, args, { stdio: 'inherit', env, ...drop });
  // 8.8.0: forwarding needs CAP_KILL (compose.yaml). Without it kill() fails with EPERM; that must not crash this
  // process before the server got the signal, so the error is reported and Docker's own stop takes over.
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => {
    try { child.kill(s); } catch (e) { console.error(`backsAIde: could not pass ${s} on (${e.code ?? e}); add KILL under cap_add in compose.yaml.`); }
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

// Before anything runs: the program must carry the rights holder's signature. The check and the public key lie in this
// read-only folder (system/), so neither the container nor the program can change them. After an update the previous
// signed program is kept; when the current one fails the check, that one is put back.
const { createHash, createPublicKey, verify } = require('node:crypto');
const KEY = fs.readFileSync(path.join(__dirname, 'update-public-key.pem'));
// Version of this package: older signed releases are refused, so nobody can go back to a version with a known flaw.
const FLOOR = (() => { try { return fs.readFileSync(path.join(__dirname, 'min-version'), 'utf8').trim(); } catch { return ''; } })();
const older = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
function signed(file) {
  try {
    const m = JSON.parse(fs.readFileSync(`${file}.manifest.json`, 'utf8'));
    if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(m.version || '') || !/^[0-9a-f]{64}$/.test(m.sha256 || '') || !Number.isInteger(m.size) || typeof m.sig !== 'string') return false;
    const data = fs.readFileSync(file);
    if (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(FLOOR) && older(m.version, FLOOR)) return false;
    if (data.length !== m.size || createHash('sha256').update(data).digest('hex') !== m.sha256) return false;
    return verify(null, Buffer.from(`backsaide-release:v1\n${m.version}\n${m.sha256}\n${m.size}`), createPublicKey(KEY), Buffer.from(m.sig, 'base64'));
  } catch {
    return false;
  }
}
if (!fs.existsSync(PROGRAM)) fail('program file missing. The folder "programm" next to compose.yaml must contain backsaide-server.cjs. Check the paths under "volumes".');
if (!signed(PROGRAM)) {
  if (fs.existsSync(`${PROGRAM}.prev`) && signed(`${PROGRAM}.prev`)) {
    fs.renameSync(`${PROGRAM}.prev`, PROGRAM);
    if (fs.existsSync(`${PROGRAM}.prev.manifest.json`)) fs.renameSync(`${PROGRAM}.prev.manifest.json`, `${PROGRAM}.manifest.json`);
    console.error('backsAIde: the program had no valid signature; went back to the previous signed program.');
  } else {
    fail('the program in the folder "programm" has no valid signature of the rights holder and is not started. Copy the folder "programm" from the original package again.');
  }
}

// Server commands (pair, import-vault, ...): as the backsAIde user, without touching any folder.
const sub = process.argv.slice(2);
if (sub.length > 0) {
  run(process.execPath, [PROGRAM, ...sub]);
  return;
}

// Package NAS-Direkt: the port goes straight to the internet, so never start without a certificate.
if (process.env.BSA_REQUIRE_TLS === '1' && !(process.env.BSA_ACME_DOMAIN ?? '').trim() && !process.env.BSA_TLS_CERT) {
  fail('BSA_ACME_DOMAIN is empty. Without it backsAIde would run unencrypted on the internet, so it does not start. Enter your domain in compose.yaml (guide, step 2) and start the project again.');
}

// Plausibility first: a mistyped volume path must never hand a whole NAS share to backsAIde.
fs.mkdirSync('/data', { recursive: true });
const dataEntries = fs.readdirSync('/data');
if (dataEntries.length > 0 && !dataEntries.includes(MARKER) && !dataEntries.includes('meta')) {
  fail('the folder mounted at /data is not empty and is not a backsAIde data folder. Check the paths under "volumes"; nothing was changed.');
}

// The backup folder may hold only backsAIde backups (and its note), so a wrong path never hands over a NAS share.
const BACKUP = process.env.BSA_BACKUP_DIR;
if (BACKUP) {
  fs.mkdirSync(BACKUP, { recursive: true });
  const foreign = fs.readdirSync(BACKUP).filter((n) => !/^\.?backsAIde-Sicherung-[0-9_-]+\.bsa(\.tmp)?$/.test(n) && n !== 'HIER-LIEGEN-DIE-SICHERUNGEN.txt' && !['@eaDir', '#recycle', '#snapshot', '.DS_Store', 'Thumbs.db', 'desktop.ini', '.@__thumb'].includes(n) && !n.startsWith('._'));
  if (foreign.length > 0) fail('the folder mounted at /backup holds other files than backsAIde backups. Check the paths under "volumes"; nothing was changed.');
}

function chownTree(root) {
  const dev = fs.lstatSync(root).dev;
  const walk = (p, depth) => {
    if (depth > 32) return; // backsAIde never nests this deep
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink() || st.dev !== dev) return; // never follow links or cross into other mounts
    if (st.uid !== UID || st.gid !== GID) fs.lchownSync(p, UID, GID);
    if (st.isDirectory()) for (const e of fs.readdirSync(p)) walk(path.join(p, e), depth + 1);
  };
  walk(root, 0);
}

if (asRoot) {
  for (const d of ['/app', '/data', ...(BACKUP ? [BACKUP] : [])]) {
    chownTree(d);
    // Only backsAIde may read its program and its data, and only backsAIde may replace the program.
    fs.chmodSync(d, 0o700);
  }
  fs.chmodSync(PROGRAM, 0o600);
}

run('sh', [RUN, PROGRAM, '/data']);
