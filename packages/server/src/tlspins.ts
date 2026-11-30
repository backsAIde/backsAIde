import { X509Certificate } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { spkiPin } from './selftls.js';

/**
 * 8.5.0 (security review 8.5.0, finding 1): the TLS keys this server answers with, so the Server-Ausweis can be bound to
 * the connection. A server reached under a redirected name may relay the identity question to the real server; bound,
 * the real server signs only for a TLS key that is its own, and the client then talks only to that key.
 *
 * Sources: the certificate the server serves itself (BSA_TLS_CERT or its own Let's Encrypt certificate), the home
 * network certificate, and for a server behind nginx or another proxy the public certificate file(s) of that proxy in
 * BSA_TLS_CERT_PUBLIC (comma separated; the certificate is public, readable without the private key). Read again when a
 * file changes (renewal). Also the serial numbers, for the Certificate Transparency check.
 */

export interface OwnCert {
  pin: string;
  serial: string;
}

/** Where the proxy in front of the server answers, asked directly (not through the name): host, port, name (SNI). */
export interface ProxyProbe {
  host: string;
  port: number;
  servername: string;
  /** Set by the owner (BSA_TLS_PROBE), not derived. */
  explicit?: boolean;
}

const PROBE_EVERY = 10 * 60_000;

export class TlsPins {
  private files: string[] = [];
  private extra: string[] = [];
  private probe: ProxyProbe | null = null;
  private probed: { at: number; cert: OwnCert | null } | null = null;
  private cache = new Map<string, { mtime: number; cert: OwnCert | null }>();

  /**
   * The certificate files this server or its proxy serves, pins known otherwise, and the proxy to ask directly: behind
   * nginx on the same machine (127.0.0.1) or the trusted proxy of a NAS. That way leads past the name resolution, so a
   * redirected name cannot slip in another certificate.
   */
  configure(files: string[], extraPins: string[] = [], probe: ProxyProbe | null = null): void {
    this.files = [...new Set(files.filter(Boolean))];
    this.extra = [...new Set(extraPins.filter(Boolean))];
    this.probe = probe;
    this.probed = null;
  }

  /** The certificate the proxy shows (only read, nothing sent), asked at most every 10 minutes. */
  private probeProxy(): Promise<OwnCert | null> {
    const p = this.probe;
    if (!p) return Promise.resolve(null);
    if (this.probed && Date.now() - this.probed.at < PROBE_EVERY) return Promise.resolve(this.probed.cert);
    return new Promise((resolve) => {
      let settled = false;
      const done = (cert: OwnCert | null): void => {
        if (settled) return;
        settled = true;
        this.probed = { at: Date.now(), cert };
        resolve(cert);
      };
      const s = tlsConnect({ host: p.host, port: p.port, ...(isIP(p.servername) ? {} : { servername: p.servername }), rejectUnauthorized: false }, () => {
        const x = s.getPeerX509Certificate();
        s.destroy();
        done(x ? { pin: spkiPin(x), serial: x.serialNumber.toLowerCase().replace(/^0+(?=.)/, '') } : null);
      });
      s.setTimeout(10_000, () => s.destroy());
      s.on('error', () => done(null));
      s.on('close', () => done(null));
    });
  }

  private async read(file: string): Promise<OwnCert | null> {
    try {
      const m = (await stat(file)).mtimeMs;
      const have = this.cache.get(file);
      if (have && have.mtime === m) return have.cert;
      const x = new X509Certificate(await readFile(file));
      const cert = { pin: spkiPin(x), serial: x.serialNumber.toLowerCase().replace(/^0+(?=.)/, '') };
      this.cache.set(file, { mtime: m, cert });
      return cert;
    } catch {
      return null;
    }
  }

  /** The own certificates found in the files (pin and serial). */
  async certs(): Promise<OwnCert[]> {
    const out: OwnCert[] = [];
    for (const f of this.files) {
      const c = await this.read(f);
      if (c) out.push(c);
    }
    const p = await this.probeProxy();
    if (p) out.push(p);
    return out;
  }

  /**
   * Second security review 8.5.0 (finding 3): the owner named where the keys come from (own or proxy certificate file,
   * BSA_TLS_PROBE). Then finding none is an error (no identity is given), never a reason to sign unbound.
   */
  get explicit(): boolean {
    return this.files.length > 0 || this.probe?.explicit === true;
  }

  /**
   * Second security review 8.5.0 (finding 4): a client saw a key that is not among the known ones. After a renewal the
   * proxy shows the new one before the next round of the probe: ask again, at most every 30 seconds.
   */
  async refresh(): Promise<string[]> {
    if (this.probed && Date.now() - this.probed.at > 30_000) this.probed = null;
    return this.pins();
  }

  /** Every TLS key this server answers with; empty when it cannot know (behind an unconfigured proxy, plain http). */
  async pins(): Promise<string[]> {
    return [...new Set([...(await this.certs()).map((c) => c.pin), ...this.extra])];
  }
}

/** BSA_TLS_CERT_PUBLIC: certificate files of a proxy in front of the server. */
export const proxyCertFiles = (env: NodeJS.ProcessEnv): string[] => (env.BSA_TLS_CERT_PUBLIC ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/**
 * Behind a proxy (BSA_TRUST_PROXY=1, an https BSA_PUBLIC_URL): ask the proxy itself for its certificate, at
 * BSA_TLS_PROBE (host:port), else the first of BSA_TRUSTED_PROXIES, else this machine, port 443. Null otherwise.
 */
export function proxyProbe(env: NodeJS.ProcessEnv): ProxyProbe | null {
  if (env.BSA_TRUST_PROXY !== '1') return null;
  let servername: string;
  try {
    const u = new URL((env.BSA_PUBLIC_URL ?? '').trim());
    if (u.protocol !== 'https:') return null;
    servername = u.hostname;
  } catch {
    return null;
  }
  const given = (env.BSA_TLS_PROBE ?? '').trim();
  const m = /^\[?([0-9A-Za-z.:-]+?)\]?(?::(\d{1,5}))?$/.exec(given);
  if (given && m) return { host: m[1]!, port: Number(m[2] ?? 443), servername, explicit: true };
  const proxy = (env.BSA_TRUSTED_PROXIES ?? '').split(',').map((s) => s.trim().replace(/\/\d+$/, '')).find(Boolean);
  return { host: proxy ?? '127.0.0.1', port: 443, servername };
}
