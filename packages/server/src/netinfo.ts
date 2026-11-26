import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { safeEqualHidden } from './crypto/envelope.js';

/**
 * Where a request really came from and under which address the owner reaches the server.
 * Behind a reverse proxy (typical on a cloud server that also hosts a website) the socket only shows the proxy.
 * Forwarded headers are believed only when BSA_TRUST_PROXY=1 and the connection comes from a trusted proxy address,
 * so nobody who reaches the port directly can fake an address.
 *
 * 8.2 (security review 8.2, D5): this machine itself (loopback) was always trusted, so any local program could fake
 * X-Forwarded-For. With a shared secret (BSA_PROXY_SECRET_FILE, made by the installer, readable by root and the service
 * only; the web server sends it as X-Backsaide-Proxy) the forwarded headers count only when the proxy sent the secret.
 * Without a secret everything stays as before, with a warning at the start (proxyTrustWarning).
 */

const LOOPBACK = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];

function peer(req: IncomingMessage): string {
  return req.socket.remoteAddress ?? 'unknown';
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function ipv4(s: string): number | null {
  const m = IPV4.exec(s);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n > 255)) return null;
  return parts.reduce((a, n) => a * 256 + n, 0);
}

/**
 * One entry of BSA_TRUSTED_PROXIES: an exact address, or an IPv4 network like 172.29.85.0/24 (for a proxy container whose
 * address changes on every restart; that network should hold nothing but the proxy and backsAIde). Networks wider than /16 are ignored.
 */
function matches(entry: string, addr: string): boolean {
  if (entry === addr) return true;
  const m = /^([0-9.]+)\/(\d{1,2})$/.exec(entry);
  if (!m) return false;
  const bits = Number(m[2]);
  const net = ipv4(m[1] as string);
  const ip = ipv4(addr);
  if (net === null || ip === null || bits < 16 || bits > 32) return false;
  const size = 2 ** (32 - bits);
  return Math.floor(ip / size) === Math.floor(net / size);
}

export const PROXY_SECRET_HEADER = 'x-backsaide-proxy';
const MIN_SECRET = 32;
let secretCache: { file: string; secret: string } | null = null;

/**
 * 8.2: the proxy secret. null: none configured (old behaviour). '': configured but unusable (missing file, too short),
 * then no proxy is trusted at all (fail closed). BSA_PROXY_SECRET (Docker) or BSA_PROXY_SECRET_FILE (installers; read once).
 */
export function proxySecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const direct = env.BSA_PROXY_SECRET;
  if (direct !== undefined && direct !== '') return direct.trim().length >= MIN_SECRET ? direct.trim() : '';
  const file = env.BSA_PROXY_SECRET_FILE;
  if (file === undefined || file === '') return null;
  if (secretCache?.file === file) return secretCache.secret;
  let secret = '';
  try {
    secret = readFileSync(file, 'utf8').trim();
  } catch {
    secret = '';
  }
  if (secret.length < MIN_SECRET || secret.length > 512) secret = '';
  // Only a usable secret is kept: a file the installer writes a moment later is read again at the next request.
  if (secret) secretCache = { file, secret };
  return secret;
}

/** The connection comes from a proxy the owner declared (default: this machine) and, with a secret, carries it. */
export function fromTrustedProxy(req: IncomingMessage, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.BSA_TRUST_PROXY !== '1') return false;
  const extra = (env.BSA_TRUSTED_PROXIES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const p = peer(req);
  const plain = p.replace(/^::ffff:/, '');
  if (!LOOPBACK.includes(p) && !extra.some((e) => matches(e, p) || matches(e, plain))) return false;
  const secret = proxySecret(env);
  if (secret === null) return true;
  const given = req.headers[PROXY_SECRET_HEADER];
  const ok = secret !== '' && typeof given === 'string' && safeEqualHidden(given, secret);
  // Review of 8.2.0 (M3): a request that came through a web server (it forwards addresses) but without the right secret
  // means the web server is not set up to send it. The server keeps working (the visitor's address and HTTPS are just
  // not believed), so the log says what to fix, at most every ten minutes.
  if (!ok && (typeof given === 'string' || req.headers['x-forwarded-for'] !== undefined || req.headers['x-forwarded-proto'] !== undefined)) {
    warnProxySecret(typeof given === 'string' ? 'falsch' : 'fehlt');
  }
  return ok;
}

export const PROXY_WARN_EVERY_MS = 10 * 60 * 1000;
let proxyWarnedAt = -Infinity;

/** The throttled warning about a web server that does not send the right secret; `now` for tests. */
export function warnProxySecret(why: 'fehlt' | 'falsch', now = Date.now(), log: (msg: string) => void = (m) => console.warn(m)): boolean {
  if (now - proxyWarnedAt < PROXY_WARN_EVERY_MS) return false;
  proxyWarnedAt = now;
  log(`Warnung: Eine Anfrage kam über den Webserver, aber das Proxy-Geheimnis (Kopfzeile X-Backsaide-Proxy) ${why === 'fehlt' ? 'fehlt' : 'ist falsch'}. Absenderadressen und HTTPS des Webservers werden deshalb nicht geglaubt (die Anmeldung geht trotzdem). Prüfe die Webserver-Einstellung (proxy_set_header X-Backsaide-Proxy, Anleitung, Abschnitt Webserver) oder führe den Installer erneut aus. Diese Warnung kommt höchstens alle 10 Minuten.`);
  return true;
}

/** Tests: the next warning is written at once. */
export function resetProxyWarning(): void {
  proxyWarnedAt = -Infinity;
}

/** 8.2: a line for the server's log at the start when the proxy trust is weaker than it should be, else null. */
export function proxyTrustWarning(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.BSA_TRUST_PROXY !== '1') return null;
  const secret = proxySecret(env);
  if (secret === null) return 'Warnung: BSA_TRUST_PROXY=1 ohne BSA_PROXY_SECRET_FILE. Jedes Programm auf diesem Rechner kann Absenderadressen vortäuschen. Installer erneut ausführen oder Anleitung, Abschnitt Webserver.';
  if (secret === '') return 'Warnung: BSA_PROXY_SECRET_FILE ist nicht lesbar oder zu kurz (mindestens 32 Zeichen). Weitergeleitete Adressen werden ignoriert.';
  return null;
}

/** Address used for counting wrong tries. Behind a trusted proxy: the last hop the proxy itself wrote into X-Forwarded-For. */
export function clientAddress(req: IncomingMessage, env: NodeJS.ProcessEnv = process.env): string {
  if (fromTrustedProxy(req, env)) {
    const xff = req.headers['x-forwarded-for'];
    const last = (Array.isArray(xff) ? xff.join(',') : xff ?? '').split(',').map((s) => s.trim()).filter(Boolean).pop();
    if (last && last.length <= 64 && /^[0-9a-fA-F:.]+$/.test(last)) return last;
  }
  return peer(req);
}

/** The connection reached the owner over HTTPS (own certificate, or a trusted proxy says so). */
export function isSecure(req: IncomingMessage, env: NodeJS.ProcessEnv = process.env): boolean {
  if ((req.socket as { encrypted?: boolean }).encrypted === true) return true;
  return fromTrustedProxy(req, env) && req.headers['x-forwarded-proto'] === 'https';
}

const PUBLIC_URL = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?$/;
const HOST = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/;

/**
 * The address the outside world uses, without any path, e.g. https://backsaide.example.net (no port on 443).
 * BSA_PUBLIC_URL wins. Otherwise it is built from the Host header. X-Forwarded-Host is not used at all: a proxy has to pass
 * the real name in Host (proxy_set_header Host $host), otherwise a client could choose the address shown in the answers.
 */
export function publicBase(req: IncomingMessage, env: NodeJS.ProcessEnv = process.env): string | null {
  const fixed = (env.BSA_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  if (fixed) return PUBLIC_URL.test(fixed) ? fixed : null;
  const host = req.headers.host;
  if (typeof host !== 'string' || !HOST.test(host)) return null;
  const m = /:(\d{1,5})$/.exec(host);
  if (m && (Number(m[1]) < 1 || Number(m[1]) > 65535)) return null;
  return `${isSecure(req, env) ? 'https' : 'http'}://${host}`;
}
