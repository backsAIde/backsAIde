import { X509Certificate } from 'node:crypto';
import { request } from 'node:https';
import { connect, rootCertificates, type DetailedPeerCertificate } from 'node:tls';
import { spkiPin } from './selftls.js';

/**
 * HTTPS to a home network server that trusts it only by the fingerprint of its key (no public certificate needed).
 * Step 1: a handshake without sending anything fetches the certificate; its key must match the pin, otherwise nothing is sent.
 * Step 2: the real request trusts that certificate (OpenSSL checks it in the handshake), the name is not checked
 * because the pin already ties the connection to this one key. A renewed certificate (same key) is fetched again.
 *
 * 8.4.1 (Linux test server, 29.11.2026: "unable to get local issuer certificate"): a server with a certificate from a public CA
 * (Let's Encrypt) is reached by its address with the pin too. Its leaf is no trust anchor of its own (OpenSSL takes only
 * self-signed anchors), so the trust list also holds the chain the server sent and the public roots. That widens
 * nothing: the pin check on the very connection still accepts exactly one key.
 */

let known: { pin: string; pem: string[] } | null = null;

/** The certificates the server sent, leaf first (each once). */
function chainOf(leaf: DetailedPeerCertificate): X509Certificate[] {
  const out: X509Certificate[] = [];
  // 8.5.1: an entry without raw bytes (an empty object) ends the chain instead of throwing in X509Certificate.
  for (let c: DetailedPeerCertificate | undefined = leaf; c?.raw && out.length < 10; c = c.issuerCertificate) {
    const x = new X509Certificate(c.raw);
    if (out.some((o) => o.fingerprint256 === x.fingerprint256)) break;
    out.push(x);
  }
  return out;
}

/**
 * 7.3 also used by the Rechner-Agent: the trust list for the server whose key matches the pin (nothing sent): its
 * certificate and chain; 8.4.1: the public roots too, but only when the chain does not end in a self-signed
 * certificate (backsAIde's own certificate needs no roots, and parsing ~140 of them on every request costs time).
 */
export function fetchCert(host: string, port: number, pin: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const s = connect({ host, port, servername: /^[\d.:]+$/.test(host) ? undefined : host, rejectUnauthorized: false }, () => {
      // 8.5.1 (Rechner-Agent crash on the Surface, 30.11.2026): Node 24.20 hands back an empty chain object when
      // getPeerX509Certificate() was called first, so the chain is read before the leaf.
      const detailed = s.getPeerCertificate(true);
      const x = s.getPeerX509Certificate();
      const chain = x ? chainOf(detailed) : [];
      s.destroy();
      if (!x) return reject(new Error('no certificate'));
      if (spkiPin(x) !== pin) return reject(new Error('fingerprint does not match: this is not your backsAIde server'));
      const top = chain.at(-1);
      const selfSigned = top !== undefined && top.subject === top.issuer && top.verify(top.publicKey);
      resolve([...chain.map((c) => c.toString()), ...(selfSigned ? [] : rootCertificates)]);
    });
    s.setTimeout(15_000, () => s.destroy(new Error('timeout')));
    s.on('error', reject);
  });
}

/** The check that ties a TLS connection to the pinned key (also for the Rechner-Agent's WebSocket). */
export const pinCheck =
  (pin: string) =>
  (_host: string, cert: { raw: Buffer }): Error | undefined =>
    spkiPin(new X509Certificate(cert.raw)) === pin ? undefined : new Error('fingerprint does not match: this is not your backsAIde server');

function send(url: URL, pem: string[], pin: string, method: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    // The pin is checked again on the very connection that carries the key (no gap between check and use).
    const checkServerIdentity = pinCheck(pin);
    const req = request(url, { method, headers, ca: pem, checkServerIdentity, agent: false, timeout: 120_000 }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

export async function pinnedRequest(urlText: string, pin: string, method: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string }> {
  const url = new URL(urlText);
  if (url.protocol !== 'https:') throw new Error('only https');
  const port = Number(url.port || 443);
  if (!known || known.pin !== pin) known = { pin, pem: await fetchCert(url.hostname.replace(/^\[|\]$/g, ''), port, pin) };
  try {
    return await send(url, known.pem, pin, method, headers, body);
  } catch (e) {
    // The certificate was made again (same key): fetch it once more and retry.
    if (!/certificate|self.signed|unable to verify/i.test(e instanceof Error ? e.message : '')) throw e;
    known = { pin, pem: await fetchCert(url.hostname.replace(/^\[|\]$/g, ''), port, pin) };
    return send(url, known.pem, pin, method, headers, body);
  }
}

/** True when the text is a pin as the server shows it (base64url of 32 bytes). */
export const isPin = (s: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(s);
