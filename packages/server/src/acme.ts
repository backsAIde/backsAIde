import { X509Certificate, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';

/**
 * Own ACME client (RFC 8555, HTTP-01) for servers without acme.sh (Windows, Mac): gets and renews the certificate of
 * one domain from Let's Encrypt. Own code, no library. The account key and the certificate key are EC P-256 and stay
 * in the data folder (mode 600). The challenge answers come from a small HTTP server on port 80, which sends every
 * other request to HTTPS.
 */

export const LETS_ENCRYPT = 'https://acme-v02.api.letsencrypt.org/directory';
/** Renew when fewer than this many days are left (Let's Encrypt certificates last 90 days). */
const RENEW_DAYS = 30;
const POLL_MS = 2000;
const POLL_TRIES = 60;

export interface AcmeOptions {
  domain: string;
  /** Folder for account key, certificate and key. */
  dir: string;
  directoryUrl?: string;
  email?: string;
  /** Answers the challenge: the caller serves `/.well-known/acme-challenge/<token>` with `keyAuth`. */
  publish(token: string, keyAuth: string): void;
  unpublish(token: string): void;
  log?(message: string): void;
  /** Wait between polls (tests make it short). */
  pollMs?: number;
}

export interface AcmeFiles {
  cert: string;
  key: string;
}

const b64u = (b: Buffer | string): string => Buffer.from(b).toString('base64url');

export function acmeFiles(dir: string): AcmeFiles {
  return { cert: join(dir, 'cert.pem'), key: join(dir, 'key.pem') };
}

/** Days until the certificate in `file` ends, or null when there is none (or it does not fit the domain). */
export async function daysLeft(file: string, domain: string, now = Date.now()): Promise<number | null> {
  try {
    const x = new X509Certificate(await readFile(file));
    if (!x.checkHost(domain)) return null;
    return (new Date(x.validTo).getTime() - now) / 86_400_000;
  } catch {
    return null;
  }
}

export const needsRenewal = (days: number | null): boolean => days === null || days < RENEW_DAYS;

/** Writes through a temporary file, so a reader never sees half a certificate. */
async function writeSafe(path: string, data: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, data, { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

async function loadOrMakeKey(path: string): Promise<KeyObject> {
  try {
    return createPrivateKey(await readFile(path));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    await writeSafe(path, privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
    return privateKey;
  }
}

function jwkOf(key: KeyObject): { crv: string; kty: string; x: string; y: string } {
  const j = key.export({ format: 'jwk' }) as Record<string, string>;
  // Members in the order RFC 7638 needs for the thumbprint.
  return { crv: j.crv!, kty: j.kty!, x: j.x!, y: j.y! };
}

export function thumbprint(key: KeyObject): string {
  return b64u(createHash('sha256').update(JSON.stringify(jwkOf(key))).digest());
}

// ---- DER, just what a certificate request needs ----

export function derLen(n: number): Buffer {
  if (n < 128) return Buffer.from([n]);
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 255);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
export const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
};
export const seq = (...p: Buffer[]): Buffer => der(0x30, ...p);
export const set = (...p: Buffer[]): Buffer => der(0x31, ...p);
export function oid(dotted: string): Buffer {
  const n = dotted.split('.').map(Number);
  const out = [40 * n[0]! + n[1]!];
  for (const v of n.slice(2)) {
    const b = [v & 127];
    for (let x = v >> 7; x > 0; x >>= 7) b.unshift((x & 127) | 128);
    out.push(...b);
  }
  return der(0x06, Buffer.from(out));
}

/** PKCS#10 request for one DNS name, signed with the certificate key (ECDSA SHA-256). */
export function makeCsr(domain: string, key: KeyObject): Buffer {
  const spki = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const subject = seq(set(seq(oid('2.5.4.3'), der(0x0c, Buffer.from(domain)))));
  const san = seq(oid('2.5.29.17'), der(0x04, seq(der(0x82, Buffer.from(domain)))));
  const extReq = seq(oid('1.2.840.113549.1.9.14'), set(seq(san)));
  const info = seq(der(0x02, Buffer.from([0])), subject, spki, der(0xa0, extReq));
  const sig = sign('sha256', info, key);
  return seq(info, seq(oid('1.2.840.10045.4.3.2')), der(0x03, Buffer.concat([Buffer.from([0]), sig])));
}

// ---- protocol ----

interface Directory {
  newNonce: string;
  newAccount: string;
  newOrder: string;
}

class Client {
  private nonce: string | null = null;
  private kid: string | null = null;
  constructor(
    private readonly dir: Directory,
    private readonly key: KeyObject,
  ) {}

  private async freshNonce(): Promise<string> {
    if (this.nonce) {
      const n = this.nonce;
      this.nonce = null;
      return n;
    }
    const r = await fetch(this.dir.newNonce, { method: 'HEAD' });
    const n = r.headers.get('replay-nonce');
    if (!n) throw new Error('ACME: no nonce');
    return n;
  }

  /** Signed POST (payload null = POST-as-GET). Retries once on a bad nonce, as RFC 8555 asks. */
  async post(url: string, payload: unknown, retry = true): Promise<{ status: number; headers: Headers; body: unknown; text: string }> {
    const prot: Record<string, unknown> = { alg: 'ES256', nonce: await this.freshNonce(), url };
    if (this.kid) prot.kid = this.kid;
    else prot.jwk = jwkOf(this.key);
    const p64 = b64u(JSON.stringify(prot));
    const b64 = payload === null ? '' : b64u(JSON.stringify(payload));
    const signature = b64u(sign('sha256', Buffer.from(`${p64}.${b64}`), { key: this.key, dsaEncoding: 'ieee-p1363' }));
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/jose+json' }, body: JSON.stringify({ protected: p64, payload: b64, signature }) });
    const n = r.headers.get('replay-nonce');
    if (n) this.nonce = n;
    const text = await r.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* certificate (PEM) or empty */
    }
    if (r.status === 400 && retry && (body as { type?: string } | null)?.type === 'urn:ietf:params:acme:error:badNonce') return this.post(url, payload, false);
    if (r.status >= 400) throw new Error(`ACME ${url}: ${r.status} ${(body as { detail?: string } | null)?.detail ?? text.slice(0, 200)}`);
    return { status: r.status, headers: r.headers, body, text };
  }

  async account(email?: string): Promise<void> {
    const r = await this.post(this.dir.newAccount, { termsOfServiceAgreed: true, ...(email ? { contact: [`mailto:${email}`] } : {}) });
    const loc = r.headers.get('location');
    if (!loc) throw new Error('ACME: no account location');
    this.kid = loc;
  }
}

async function poll(c: Client, url: string, done: (b: Record<string, unknown>) => boolean, waitMs: number): Promise<Record<string, unknown>> {
  for (let i = 0; i < POLL_TRIES; i++) {
    const b = (await c.post(url, null)).body as Record<string, unknown>;
    if (b.status === 'invalid') throw new Error(`ACME: ${url} invalid: ${JSON.stringify(b.error ?? (b.challenges as unknown[] | undefined)?.map((x) => (x as Record<string, unknown>).error) ?? '')}`);
    if (done(b)) return b;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  throw new Error(`ACME: ${url} took too long`);
}

/** Gets a new certificate for the domain and stores it (cert.pem with chain, key.pem). */
export async function obtain(o: AcmeOptions): Promise<AcmeFiles> {
  const log = o.log ?? (() => undefined);
  const waitMs = o.pollMs ?? POLL_MS;
  const dir = (await (await fetch(o.directoryUrl ?? LETS_ENCRYPT)).json()) as Directory;
  const accountKey = await loadOrMakeKey(join(o.dir, 'acme-account.pem'));
  const c = new Client(dir, accountKey);
  await c.account(o.email);
  const order = await c.post(dir.newOrder, { identifiers: [{ type: 'dns', value: o.domain }] });
  const orderUrl = order.headers.get('location');
  const ob = order.body as { authorizations: string[]; finalize: string };
  if (!orderUrl) throw new Error('ACME: no order location');
  const thumb = thumbprint(accountKey);
  for (const authUrl of ob.authorizations) {
    const a = (await c.post(authUrl, null)).body as { status: string; challenges: { type: string; url: string; token: string }[] };
    if (a.status === 'valid') continue;
    const ch = a.challenges.find((x) => x.type === 'http-01');
    if (!ch) throw new Error('ACME: no http-01 challenge');
    o.publish(ch.token, `${ch.token}.${thumb}`);
    try {
      await c.post(ch.url, {});
      await poll(c, authUrl, (b) => b.status === 'valid', waitMs);
    } finally {
      o.unpublish(ch.token);
    }
  }
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  await c.post(ob.finalize, { csr: b64u(makeCsr(o.domain, privateKey)) });
  const done = await poll(c, orderUrl, (b) => b.status === 'valid' && typeof b.certificate === 'string', waitMs);
  const pem = (await c.post(String(done.certificate), null)).text;
  if (!pem.includes('BEGIN CERTIFICATE')) throw new Error('ACME: no certificate in the answer');
  const files = acmeFiles(o.dir);
  // Key first: the certificate watcher reloads when the certificate changes and then finds the matching key.
  await writeSafe(files.key, privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  await writeSafe(files.cert, pem);
  log(`certificate for ${o.domain} stored`);
  return files;
}

/** Answers the challenges on port 80 and sends everything else to HTTPS. */
export function challengeServer(domain: string, httpsPort: number): { server: Server; publish(token: string, keyAuth: string): void; unpublish(token: string): void } {
  const answers = new Map<string, string>();
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    const m = /^\/\.well-known\/acme-challenge\/([A-Za-z0-9_-]{1,200})$/.exec(path);
    if (m) {
      const a = answers.get(m[1]!);
      res.writeHead(a ? 200 : 404, { 'content-type': 'text/plain' });
      res.end(a ?? '');
      return;
    }
    // Only a normal path is kept; an absolute-form target ("GET http://x/") goes to the start page.
    res.writeHead(301, { location: `https://${domain}${httpsPort === 443 ? '' : `:${httpsPort}`}${path.startsWith('/') ? path : '/'}` });
    res.end();
  });
  return { server, publish: (t, k) => answers.set(t, k), unpublish: (t) => answers.delete(t) };
}

/**
 * Keeps the certificate fresh: gets one now when missing or close to its end, then checks twice a day.
 * Errors are logged and tried again at the next check; the old certificate stays in use meanwhile.
 */
export function keepFresh(o: AcmeOptions, everyMs = 12 * 3600 * 1000): { first: Promise<void>; stop(): void } {
  const files = acmeFiles(o.dir);
  const check = async (): Promise<void> => {
    if (!needsRenewal(await daysLeft(files.cert, o.domain))) return;
    await obtain(o);
  };
  const timer = setInterval(() => void check().catch((e: unknown) => o.log?.(`certificate renewal failed: ${e instanceof Error ? e.message : String(e)}`)), everyMs);
  timer.unref();
  return { first: check(), stop: () => clearInterval(timer) };
}
