// Chooses how the Android app is signed (used by build-apk.mjs, tested in packages/server/test/apk-signing.test.ts).
// The secret release key lives OUTSIDE the repository: the file named in BSA_SIGNING (default ~/.backsaide/signing.json).
// Without it the build stops. Only with BSA_ALLOW_DEV_SIGNING=1 is the public development key from the repository used, for a
// local test build: such an APK gets "-dev" in its name, is never copied (BSA_APK_COPY) and cannot be embedded in a release.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_SIGNING_FILE = join(homedir(), '.backsaide', 'signing.json');

export const MISSING_KEY_MESSAGE = [
  'ABBRUCH: Der echte Signierschlüssel für die Android-App wurde nicht gefunden.',
  'Erwartet: die Datei in BSA_SIGNING (sonst ~/.backsaide/signing.json).',
  'Ohne ihn wird keine App gebaut, denn eine mit dem öffentlichen Entwicklerschlüssel signierte App darf nie verteilt werden.',
  'Nur für einen lokalen Testbau: BSA_ALLOW_DEV_SIGNING=1 setzen. Diese App wird dann nie weitergegeben oder kopiert.',
].join('\n');

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} version
 * @param {(path: string) => boolean} [exists]
 * @returns {{ ok: true, dev: boolean, out: string, copyTo: string | null, args: string[], password?: string } | { ok: false, message: string }}
 */
export function signingPlan(env, version, exists = existsSync) {
  // An explicit dev opt-in always wins: the release key file is then never looked at, even when it exists.
  if (env.BSA_ALLOW_DEV_SIGNING === '1') return devPlan(version);
  const file = env.BSA_SIGNING ?? DEFAULT_SIGNING_FILE;
  if (exists(file)) {
    const k = JSON.parse(readFileSync(file, 'utf8'));
    return {
      ok: true,
      dev: false,
      out: `dist/backsAIde-${version}.apk`,
      // Optional: a folder the release APK is copied to as well (BSA_APK_COPY).
      copyTo: env.BSA_APK_COPY ? `${env.BSA_APK_COPY.replace(/[\\/]+$/, '')}/backsAIde-${version}.apk` : null,
      // The password is handed over by environment, so it never shows up in a process list.
      args: ['--ks', k.keystore, '--ks-pass', 'env:BSA_KS_PASS', '--ks-key-alias', k.alias, '--key-pass', 'env:BSA_KS_PASS'],
      password: k.password,
    };
  }
  return { ok: false, message: MISSING_KEY_MESSAGE };
}

/**
 * @param {string} version
 * @returns {{ ok: true, dev: true, out: string, copyTo: null, args: string[] }}
 */
function devPlan(version) {
  return {
    ok: true,
    dev: true,
    out: `dist/backsAIde-${version}-dev.apk`,
    copyTo: null,
    args: ['--ks', 'packages/android/backsaide-public.keystore', '--ks-pass', 'pass:android', '--ks-key-alias', 'notara', '--key-pass', 'pass:android'],
  };
}

// Certificates the Android app is signed with (SHA-256 of the DER certificate, as `apksigner verify --print-certs` shows it).
// The release certificate is public (it is in every APK handed out since 4.0.0); the development one belongs to the public key above.
export const RELEASE_CERT_SHA256 = '536488c4a5aae32817c8ae1b8ce15129dfae4e5c3da3ecf395e0bf30929565f4';
export const DEV_CERT_SHA256 = 'e929b8324b9806827f226f373a4d3e5850d6690ab791a9cf9c4ae99f4ab63d82';

const SIGNATURE_SCHEMES = new Set([0x7109871a, 0xf05368c0, 0x1b93ad61]); // v2, v3, v3.1

/**
 * Reads the signer certificates from the APK Signing Block (schemes v2 and v3) without checking the signature itself:
 * that is apksigner's job. Used when apksigner is not installed, so a wrongly signed APK is still recognised.
 * @param {Buffer} apk
 * @returns {string[]} SHA-256 (hex) of every signer certificate, empty when there is no v2/v3 signature
 */
export function apkCertDigests(apk) {
  let eocd = -1;
  for (let i = apk.length - 22; i >= Math.max(0, apk.length - 22 - 65535); i--) {
    if (apk.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const cd = apk.readUInt32LE(eocd + 16);
  if (cd < 32 || apk.toString('latin1', cd - 16, cd) !== 'APK Sig Block 42') return [];
  const size = Number(apk.readBigUInt64LE(cd - 24));
  const start = cd - size - 8;
  if (start < 0 || Number(apk.readBigUInt64LE(start)) !== size) return [];
  const digests = new Set();
  /** Length-prefixed (u32) items inside [from, to), at most `max` (v3 signed data goes on with plain numbers). */
  const items = (from, to, max = Infinity) => {
    const out = [];
    for (let at = from; at + 4 <= to && out.length < max; ) {
      const len = apk.readUInt32LE(at);
      if (at + 4 + len > to) throw new Error('damaged signing block');
      out.push([at + 4, at + 4 + len]);
      at += 4 + len;
    }
    return out;
  };
  for (let at = start + 8; at + 12 <= cd - 24; ) {
    const len = Number(apk.readBigUInt64LE(at));
    const id = apk.readUInt32LE(at + 8);
    const valueStart = at + 12;
    const valueEnd = at + 8 + len;
    if (len < 4 || valueEnd > cd - 24) return [];
    if (SIGNATURE_SCHEMES.has(id)) {
      const [signersFrom, signersTo] = items(valueStart, valueEnd, 1)[0] ?? [0, 0];
      for (const [sFrom, sTo] of items(signersFrom, signersTo)) {
        const [signedFrom, signedTo] = items(sFrom, sTo, 1)[0] ?? [0, 0];
        const [, certs] = items(signedFrom, signedTo, 2); // digests, certificates, then more
        if (!certs) continue;
        for (const [cFrom, cTo] of items(certs[0], certs[1])) digests.add(createHash('sha256').update(apk.subarray(cFrom, cTo)).digest('hex'));
      }
    }
    at = valueEnd;
  }
  return [...digests];
}

/**
 * Whether the signer certificates are exactly the release certificate. A development-signed or unsigned APK never passes.
 * @param {string[]} digests
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
export function checkReleaseCerts(digests) {
  if (digests.length === 0) return { ok: false, message: 'ABBRUCH: Die APK hat keine lesbare Signatur (v2/v3). Sie wird nicht eingebettet.' };
  if (digests.includes(DEV_CERT_SHA256)) return { ok: false, message: 'ABBRUCH: Die APK ist mit dem öffentlichen Entwicklerschlüssel signiert. Sie darf nie verteilt werden und wird nicht eingebettet.' };
  if (digests.some((d) => d !== RELEASE_CERT_SHA256)) return { ok: false, message: `ABBRUCH: Die APK ist nicht mit dem echten Release-Zertifikat signiert (gefunden: ${digests.join(', ')}). Sie wird nicht eingebettet.` };
  return { ok: true };
}
