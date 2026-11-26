import { X509Certificate, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { hostname, networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { der, oid, seq, set } from './acme.js';

/**
 * Home network without a domain: the server makes its own certificate (EC P-256, own code, no openssl, no internet).
 * The key is made once and kept; only the certificate is made again (same key) when it runs out or the addresses change.
 * Apps and the Claude bridge therefore trust the server by the fingerprint of its public key ("pin"), which never changes.
 * Browsers show a warning once, because no public authority vouches for the certificate.
 */

/** Apple accepts at most 825 days for a TLS certificate a user trusts by hand. */
const VALID_DAYS = 825;
/** Make a new certificate when fewer days are left. */
const RENEW_DAYS = 60;

export interface SelfTls {
  cert: string;
  key: string;
  /** base64url of SHA-256 over the public key (SPKI, DER). */
  pin: string;
  certPem: string;
}

/** Fingerprint of the public key of a certificate or key (base64url SHA-256 over SPKI). */
export function spkiPin(source: KeyObject | X509Certificate): string {
  const pub = source instanceof X509Certificate ? source.publicKey : createPublicKey(source);
  return createHash('sha256').update(pub.export({ type: 'spki', format: 'der' })).digest('base64url');
}

/** The own network addresses; empty when the service may not ask (systemd RestrictAddressFamilies without AF_NETLINK). */
function interfaces(): ReturnType<typeof networkInterfaces> {
  try {
    return networkInterfaces();
  } catch {
    return {};
  }
}

/** Names and addresses for the certificate: this computer, its .local name, every own IP and the extra names (BSA_SELF_TLS_NAMES). */
export function localNames(extra = ''): { dns: string[]; ips: string[] } {
  const dns = new Set<string>(['localhost']);
  const ips = new Set<string>(['127.0.0.1', '::1']);
  const h = hostname().toLowerCase();
  if (/^[a-z0-9-]{1,63}$/.test(h)) {
    dns.add(h);
    dns.add(`${h}.local`);
  }
  // Link-local IPv6 (fe80::) is left out: Docker makes new ones with every container, which would renew the certificate needlessly.
  for (const list of Object.values(interfaces())) for (const a of list ?? []) if (!a.internal && !/^fe[89ab]/i.test(a.address)) ips.add(a.address.split('%')[0]!);
  for (const raw of extra.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (isIP(raw)) ips.add(raw);
    else if (/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(raw)) dns.add(raw);
  }
  return { dns: [...dns].sort(), ips: [...ips].sort() };
}

/**
 * Home network IPv4 addresses of this computer, best first, for the QR code (phones often cannot resolve ".local" names).
 * IPv4 addresses the owner named (BSA_SELF_TLS_NAMES, e.g. the NAS IP: a container does not know it) come first.
 * Then 192.168.x and 10.x before 172.16-31.x, which is mostly Docker's own network.
 */
export function lanAddresses(extra = ''): string[] {
  const named = extra.split(',').map((s) => s.trim()).filter((s) => isIP(s) === 4);
  const all: string[] = [];
  for (const list of Object.values(interfaces())) for (const a of list ?? []) if (!a.internal && isIP(a.address) === 4) all.push(a.address);
  const rank = (ip: string): number => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 9);
  const own = all.filter((ip) => rank(ip) < 9).sort((x, y) => rank(x) - rank(y));
  return [...new Set([...named, ...own])];
}

function ipBytes(ip: string): Buffer {
  if (isIP(ip) === 4) return Buffer.from(ip.split('.').map(Number));
  // IPv6: expand "::" and write 8 groups of 16 bits.
  const [head, tail] = ip.includes('::') ? ip.split('::') : [ip, undefined];
  const h = head ? head.split(':') : [];
  const t = tail !== undefined && tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  const out = Buffer.alloc(16);
  groups.forEach((g, i) => out.writeUInt16BE(parseInt(g || '0', 16), i * 2));
  return out;
}

const utc = (d: Date): Buffer => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));

/** A self-signed X.509 v3 server certificate for the given names, signed with `key` (ECDSA SHA-256). */
export function makeSelfCert(key: KeyObject, names: { dns: string[]; ips: string[] }, now = new Date()): string {
  const spki = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x40; // positive and without a leading zero byte (DER would reject it)
  const alg = seq(oid('1.2.840.10045.4.3.2'));
  const name = seq(set(seq(oid('2.5.4.3'), der(0x0c, Buffer.from('backsAIde im Heimnetz')))));
  const from = new Date(now.getTime() - 86_400_000);
  const to = new Date(now.getTime() + VALID_DAYS * 86_400_000);
  const critical = der(0x01, Buffer.from([0xff]));
  const san = seq(...names.dns.map((d) => der(0x82, Buffer.from(d))), ...names.ips.map((i) => der(0x87, ipBytes(i))));
  const exts = seq(
    seq(oid('2.5.29.19'), critical, der(0x04, seq())), // basic constraints: no authority
    seq(oid('2.5.29.15'), critical, der(0x04, der(0x03, Buffer.from([0x07, 0x80])))), // key usage: digital signature
    seq(oid('2.5.29.37'), der(0x04, seq(oid('1.3.6.1.5.5.7.3.1')))), // extended key usage: server
    seq(oid('2.5.29.17'), der(0x04, san)),
  );
  const tbs = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), alg, name, seq(utc(from), utc(to)), name, spki, der(0xa3, exts));
  const cert = seq(tbs, alg, der(0x03, Buffer.concat([Buffer.from([0]), sign('sha256', tbs, key)])));
  return `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').replace(/.{64}/g, '$&\n').replace(/\n$/, '')}\n-----END CERTIFICATE-----\n`;
}

async function writeSafe(path: string, data: string): Promise<void> {
  // A leftover temp file would keep its old permissions: remove it, create anew (600), then rename.
  await rm(`${path}.tmp`, { force: true });
  await writeFile(`${path}.tmp`, data, { mode: 0o600, flag: 'wx' });
  await chmod(`${path}.tmp`, 0o600).catch(() => undefined);
  await rename(`${path}.tmp`, path);
}

/** The certificate still fits: same key, all names inside, not close to its end. */
function stillGood(pem: string, key: KeyObject, names: { dns: string[]; ips: string[] }, now: Date): boolean {
  try {
    const x = new X509Certificate(pem);
    if (spkiPin(x) !== spkiPin(key)) return false;
    if (new Date(x.validTo).getTime() - now.getTime() < RENEW_DAYS * 86_400_000) return false;
    return names.dns.every((d) => x.checkHost(d, { wildcards: false }) === d) && names.ips.every((i) => x.checkIP(i) !== undefined);
  } catch {
    return false;
  }
}

/**
 * Makes the key once and the certificate when needed, in `<dataDir>/tls-self` (mode 600).
 * Safe to call again (on start and once a day): it only writes when something changed.
 */
export async function ensureSelfTls(dataDir: string, extraNames = '', now = new Date()): Promise<SelfTls> {
  const dir = join(dataDir, 'tls-self');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const keyFile = join(dir, 'key.pem');
  const certFile = join(dir, 'cert.pem');
  let key: KeyObject;
  try {
    key = createPrivateKey(await readFile(keyFile));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    await writeSafe(keyFile, key.export({ type: 'pkcs8', format: 'pem' }).toString());
  }
  const names = localNames(extraNames);
  let certPem = '';
  try {
    certPem = await readFile(certFile, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  if (!stillGood(certPem, key, names, now)) {
    certPem = makeSelfCert(key, names, now);
    await writeSafe(certFile, certPem);
  }
  return { cert: certFile, key: keyFile, pin: spkiPin(key), certPem };
}

/** "AbCd…" as groups of four for reading aloud or comparing on screen. */
export function pinForPeople(pin: string): string {
  return pin.slice(0, 16).replace(/(.{4})(?=.)/g, '$1 ');
}
