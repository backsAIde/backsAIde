import { X509Certificate } from 'node:crypto';
import { request } from 'node:https';
import { connect } from 'node:tls';
import { spkiPin } from './selftls.js';

/**
 * HTTPS to a home network server that trusts it only by the fingerprint of its key (no public certificate).
 * Step 1: a handshake without sending anything fetches the certificate; its key must match the pin, otherwise nothing is sent.
 * Step 2: the real request trusts exactly that certificate (OpenSSL checks it in the handshake), the name is not checked
 * because the pin already ties the connection to this one key. A renewed certificate (same key) is fetched again.
 */

let known: { pin: string; pem: string } | null = null;

/** 7.3 also used by the Rechner-Agent: the certificate of the server whose key matches the pin (nothing sent). */
export function fetchCert(host: string, port: number, pin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = connect({ host, port, servername: /^[\d.:]+$/.test(host) ? undefined : host, rejectUnauthorized: false }, () => {
      const x = s.getPeerX509Certificate();
      s.destroy();
      if (!x) return reject(new Error('no certificate'));
      if (spkiPin(x) !== pin) return reject(new Error('fingerprint does not match: this is not your backsAIde server'));
      resolve(x.toString());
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

function send(url: URL, pem: string, pin: string, method: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string }> {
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
