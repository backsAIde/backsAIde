import { randomBytes, X509Certificate } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { join } from 'node:path';

/**
 * 7.6.0 (owner, 24.11.2026): more checks for the self-monitoring. Each probe answers plain data and never throws;
 * the checks themselves (center.ts) turn them into green, yellow or red. Everything can be replaced in tests.
 */

/**
 * The domain check fetches the server's own domain and asks whether it is this very process that answers: another
 * backsAIde there means the router or DNS points elsewhere (on 24.11.2026 the Pi's domain led to a test VM).
 */
/**
 * Security review 7.6.0 (N3): no public mark of the process (it would tell when the server restarted). Each probe makes
 * a fresh random token; /v2/health answers `selbsttest: true` only for a token this very process is waiting for.
 */
const pending = new Set<string>();
export function isOwnProbe(token: string | null): boolean {
  return token !== null && /^[0-9a-f]{32}$/.test(token) && pending.has(token);
}

/** What answers under the server's own domain. */
export type DomainProbe = { kind: 'off' } | { kind: 'self' } | { kind: 'other' } | { kind: 'none'; why: string };

/**
 * The server's own domain: BSA_PUBLIC_URL, else the first DNS name of a certificate it did not make itself; null for
 * home-network servers (security review 7.6.0, N2: their own certificate names localhost or the computer).
 */
export async function ownDomain(env: NodeJS.ProcessEnv, certFile: string | null): Promise<string | null> {
  const pub = (env.BSA_PUBLIC_URL ?? '').trim();
  if (pub) {
    try {
      const u = new URL(pub);
      return u.protocol === 'https:' ? real(u.host) : null;
    } catch {
      return null;
    }
  }
  const first = (await dnsNames(certFile))[0];
  return first ? real(first) : null;
}

/** The host when it is a real DNS name (has a dot, no home-network name such as localhost or fritz.box), else null. */
const real = (h: string): string | null => (/\./.test(h) && !/(^|\.)(localhost|local|lan|home|fritz\.box)$/i.test(h.replace(/:\d+$/, '')) ? h : null);

/** The DNS names (no wildcards) of a certificate this server did not make itself, in certificate order. */
async function dnsNames(certFile: string | null): Promise<string[]> {
  if (!certFile) return [];
  try {
    const c = new X509Certificate(await readFile(certFile));
    if (c.issuer === c.subject) return [];
    return (c.subjectAltName ?? '').split(',').map((s) => s.trim()).filter((s) => s.startsWith('DNS:') && !s.includes('*')).map((s) => s.slice(4));
  } catch {
    return [];
  }
}

/**
 * 8.6.0: the address phones, the Rechner-Agent and Claude should use to reach this server from outside, as an origin
 * ("https://notes.example.org"), or null for a home-network server. BSA_PUBLIC_URL as the operator wrote it; else a DNS
 * name of a non-self-signed certificate, but only one the domain self-test (`probeDomain`) confirmed leads to this very
 * process (security review 8.6.0, LOW 3: a proxy certificate may name other hosts too, and the first one need not be
 * this server). A certificate this process serves itself (`tlsPort`) on a port other than 443 keeps that port. Never
 * derived from a request.
 */
export async function publicOrigin(env: NodeJS.ProcessEnv, certFile: string | null, tlsPort: number | null = null, probe: (domain: string) => Promise<DomainProbe> = probeDomain): Promise<string | null> {
  if ((env.BSA_PUBLIC_URL ?? '').trim()) {
    const d = await ownDomain(env, null);
    return d ? `https://${d}` : null;
  }
  const port = tlsPort !== null && tlsPort !== 443 ? `:${tlsPort}` : '';
  // Probed side by side; the first name in certificate order that reached this process wins.
  const names = (await dnsNames(certFile)).filter((h) => /^[A-Za-z0-9.-]+$/.test(h) && real(h) !== null).slice(0, 5);
  const kinds = await Promise.all(names.map((name) => probe(`${name}${port}`).then((r) => r.kind, () => null)));
  const i = kinds.indexOf('self');
  return i >= 0 ? `https://${names[i]}${port}` : null;
}

/**
 * Fetches https://<domain>/v2/health?selbsttest=<token> (valid certificate required) and checks that this very process
 * answered. Security review 7.6.0 (M1): a hard limit of `limitMs` for the whole exchange, whatever the other side does
 * (cut off after the headers, trickling bytes); at most 4 KiB are read; never throws.
 */
export function probeDomain(domain: string | null, limitMs = 10_000): Promise<DomainProbe> {
  if (!domain) return Promise.resolve({ kind: 'off' });
  const token = randomBytes(16).toString('hex');
  pending.add(token);
  return new Promise<DomainProbe>((resolve) => {
    let done = false;
    const finish = (r: DomainProbe): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pending.delete(token);
      req.destroy();
      resolve(r);
    };
    const req = request({ host: domain.replace(/:\d+$/, ''), port: Number(/:(\d+)$/.exec(domain)?.[1] ?? 443), path: `/v2/health?selbsttest=${token}`, method: 'GET', timeout: limitMs, headers: { 'user-agent': 'backsAIde-selfcheck' } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => {
        body += d;
        if (body.length > 4096) finish({ kind: 'none', why: 'not_backsaide' });
      });
      res.on('error', () => finish({ kind: 'none', why: 'unreachable' }));
      res.on('aborted', () => finish({ kind: 'none', why: 'unreachable' }));
      res.on('end', () => {
        try {
          const h = JSON.parse(body) as { ok?: unknown; selbsttest?: unknown };
          if (h.ok !== true) return finish({ kind: 'none', why: 'not_backsaide' });
          finish(h.selbsttest === true ? { kind: 'self' } : { kind: 'other' });
        } catch {
          finish({ kind: 'none', why: res.statusCode && res.statusCode >= 400 ? `http_${res.statusCode}` : 'not_backsaide' });
        }
      });
    });
    const timer = setTimeout(() => finish({ kind: 'none', why: 'timeout' }), limitMs);
    timer.unref?.();
    req.on('timeout', () => finish({ kind: 'none', why: 'timeout' }));
    req.on('error', (e: NodeJS.ErrnoException) => finish({ kind: 'none', why: /cert|CERT|self.signed|altname/i.test(`${e.code ?? ''} ${e.message}`) ? 'certificate' : 'unreachable' }));
    req.end();
  });
}

/** Is the system clock kept right by a time server? Linux (systemd) only; null elsewhere or when unknown. */
export function probeClock(platform: NodeJS.Platform = process.platform): Promise<boolean | null> {
  if (platform !== 'linux') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('timedatectl', ['show', '-p', 'NTPSynchronized', '--value'], { timeout: 5000 }, (err, out) => {
      if (err) return resolve(null);
      const v = String(out).trim();
      resolve(v === 'yes' ? true : v === 'no' ? false : null);
    });
  });
}

export interface PiProbe {
  /** CPU temperature in °C, null when there is no sensor. */
  temp: number | null;
  /** Raspberry Pi firmware flags (get_throttled), null when not a Pi. */
  throttled: number | null;
}

/** Temperature and the Pi's power flags from /sys (readable by any user); both null on other machines. */
export async function probePi(): Promise<PiProbe> {
  const read = (p: string): Promise<string | null> => readFile(p, 'utf8').then((t) => t.trim(), () => null);
  const t = await read('/sys/class/thermal/thermal_zone0/temp');
  const th = await read('/sys/devices/platform/soc/soc:firmware/get_throttled');
  const temp = t !== null && /^-?\d+$/.test(t) ? Math.round(Number(t) / 100) / 10 : null;
  const throttled = th !== null && /^(0x)?[0-9a-f]+$/i.test(th) ? Number.parseInt(th, 16) : null;
  return { temp, throttled };
}

/** Can the data folder still be written? (A failing SD card turns the file system read-only.) */
export async function probeWritable(dataDir: string): Promise<boolean | 'unknown'> {
  const f = join(dataDir, 'meta', `.schreibtest-${process.pid}`);
  try {
    await mkdir(join(dataDir, 'meta'), { recursive: true });
    await writeFile(f, 'x');
    await rm(f, { force: true });
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'EROFS' || code === 'EIO' ? false : 'unknown';
  }
}

/** Under-voltage or throttling right now (bits 0-3) or since the start (bits 16-19) in the Pi's get_throttled flags. */
export function piPower(flags: number | null): 'ok' | 'now' | 'past' | null {
  if (flags === null) return null;
  if (flags & 0x1 || flags & 0x4) return 'now';
  if (flags & 0x10000 || flags & 0x40000) return 'past';
  return 'ok';
}
