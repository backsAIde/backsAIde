'use strict';
// Checks a release: node verify-release.cjs <manifest.json> <program.cjs> <public-key.pem> [expected-version] [minimum-version]
// The minimum (written by the installer) refuses older signed releases, so nobody can go back to a version with a known flaw.
// Exit 0 only if size, SHA-256 and the Ed25519 signature fit (same rules as the server's own update check).
const { createHash, createPublicKey, verify } = require('node:crypto');
const { readFileSync } = require('node:fs');
const [manifestFile, programFile, keyFile, expected, minimum] = process.argv.slice(2);
const parts = (v) => String(v).split('.').map(Number);
const older = (a, b) => { const x = parts(a); const y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
function fail(msg) {
  console.error('verify-release: ' + msg);
  process.exit(1);
}
let m;
try {
  m = JSON.parse(readFileSync(manifestFile, 'utf8'));
} catch {
  fail('manifest unreadable');
}
if (!m || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(m.version || '') || !/^[0-9a-f]{64}$/.test(m.sha256 || '') || !Number.isInteger(m.size) || typeof m.sig !== 'string') fail('manifest invalid');
if (expected && m.version !== expected) fail(`version ${m.version} is not the expected ${expected}`);
if (minimum && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(minimum) && older(m.version, minimum)) fail(`version ${m.version} is older than the installed ${minimum}`);
const data = readFileSync(programFile);
if (data.length !== m.size) fail('size differs');
if (createHash('sha256').update(data).digest('hex') !== m.sha256) fail('checksum differs');
let ok = false;
try {
  ok = verify(null, Buffer.from(`backsaide-release:v1\n${m.version}\n${m.sha256}\n${m.size}`), createPublicKey(readFileSync(keyFile)), Buffer.from(m.sig, 'base64'));
} catch {
  ok = false;
}
if (!ok) fail('signature invalid');
console.log(m.version);
