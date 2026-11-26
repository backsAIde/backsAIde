import { sameHost, serverModuleOff } from './api/rest/router.js';
import { createHash, randomBytes } from 'node:crypto';
import { safeEqual } from './crypto/envelope.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Service } from './service.js';
import { deviceIdFor } from './devices/registry.js';
import { DeviceLimitError, deviceLimitText } from './app/users.js';
import { clientAddress, isSecure, publicBase } from './netinfo.js';
import type { Call, SignedRoute } from './api/rest/router.js';
import { HttpError, json, readObject } from './api/rest/util.js';

/**
 * Sign-in for Claude's custom connector (OAuth 2.1 authorization code flow with PKCE), written from the public
 * standards (RFC 6749, 7636, 7591, 8414, 9728 and the MCP authorization text), not from any other product's code.
 *
 * The owner signs in on a page of this server (key + authenticator code, like the normal login; or, since 7.5, by
 * confirming a short code on a device that is already signed in) and allows Claude.
 * The result is a new Claude key in the key list: the owner can delete it there and Claude is out at once.
 * Everything secret stays in the backend; the pages are rendered here and nothing is kept in the browser except
 * a short HttpOnly cookie that can only approve this flow.
 */

/** Claude (web, desktop, phone) always comes back to one of these. Nothing else is ever accepted as a redirect target. */
const DEFAULT_REDIRECTS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];
const CODE_MS = 2 * 60_000;
const PENDING_MS = 10 * 60_000;
const USED_CODE_MS = 10 * 60_000;
const FLOW_MS = 10 * 60_000;
const MAX_ENTRIES = 300;
/** Rate limit buckets (kind + sender) kept at most. */
export const MAX_BUCKETS = 2000;
const COOKIE = 'bsa_oauth';
/** 7.5: sign-in by confirming on a device that is already signed in (see `addLink`). */
const LINK_MS = 5 * 60_000;
const LINK_COOKIE = 'bsa_oauth_dev';
/** 32 letters and digits without 0/O, 1/I: easy to read aloud and type; 8 of them are 40 bits. */
const LINK_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface Pending {
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string | undefined;
  expires: number;
}

interface CodeRecord {
  clientId: string;
  redirectUri: string;
  challenge: string;
  expires: number;
  /** The access key the owner signed in with to allow Claude: one Claude connection per such key (4.0). */
  approver: string;
  /** Set when the code was exchanged: the key made for it. A second use of the code removes that key again. */
  usedKeyId?: string;
  usedUntil?: number;
}

/**
 * 7.5: an OAuth request waiting for a signed-in device. The page shows `code`; the person types it on a device where they
 * are signed in and confirms there (number matching: the code is only on the screen of the page that started it). Only
 * the browser holding `secretHash`'s cookie can then go on, and only with the request `reqId` it was made for.
 */
interface DeviceLink {
  reqId: string;
  /** Kept to show the waiting page again (memory only, gone after 5 minutes or its use). */
  code: string;
  secretHash: string;
  expires: number;
  startedAt: number;
  /** Where the sign-in page was opened, shown on the confirming device. */
  address: string;
  agent: string;
  state: 'waiting' | 'allowed' | 'denied';
  /** The access key of the device that confirmed it. */
  approver?: string;
}

const sha256 = (s: string): string => createHash('sha256').update(s).digest('base64url');

/** A typed code in the form the server keeps it: upper case, without spaces or dashes. */
export function normalizeLinkCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]+/g, '').slice(0, 20);
}

function newLinkCode(): string {
  return [...randomBytes(8)].map((b) => LINK_ALPHABET[b & 31]).join('');
}

/** A short name of the browser for the confirming device (never shown as HTML). */
export function browserName(ua: string): string {
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return [b, os].filter(Boolean).join(' · ');
}

export class OAuthStore {
  readonly redirects: string[];
  private readonly pending = new Map<string, Pending>();
  private readonly codes = new Map<string, CodeRecord>();
  private readonly buckets = new Map<string, number[]>();
  private readonly flows = new Map<string, { reqId: string; tokenId: string; expires: number }>();
  /** Keyed by the hash of the code. */
  private readonly links = new Map<string, DeviceLink>();
  /** Clients registered here (RFC 7591), memory only: their name and time, shown on the confirming device. */
  private readonly clients = new Map<string, { name: string; registeredAt: number }>();

  constructor(opts: { extraRedirects?: string[]; env?: NodeJS.ProcessEnv } = {}) {
    const env = opts.env ?? process.env;
    const fromEnv = (env.BSA_OAUTH_REDIRECTS ?? '').split(',').map((s) => s.trim()).filter((s) => /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?\/[\x21-\x7e]*$/.test(s));
    this.redirects = [...DEFAULT_REDIRECTS, ...fromEnv, ...(opts.extraRedirects ?? [])];
  }

  /** A new client id with the name it registered (shown on the confirming device). */
  addClient(name: string): string {
    this.cap(this.clients);
    const id = `bsa-${randomBytes(12).toString('base64url')}`;
    this.clients.set(id, { name, registeredAt: Date.now() });
    return id;
  }

  /** The registration of a client id, or null (registered before a restart, or never here). */
  client(id: string): { name: string; registeredAt: number } | null {
    return this.clients.get(id) ?? null;
  }

  allowed(uri: string): boolean {
    return this.redirects.includes(uri);
  }

  /** Origins a browser may be sent to after the form (needed by the form-action rule of the page policy). */
  origins(): string[] {
    return [...new Set(this.redirects.map((r) => new URL(r).origin))];
  }

  addPending(p: Omit<Pending, 'expires'>): string {
    this.cap(this.pending);
    const id = randomBytes(32).toString('base64url');
    this.pending.set(id, { ...p, expires: Date.now() + PENDING_MS });
    return id;
  }

  getPending(id: string): Pending | null {
    const p = this.pending.get(id);
    if (!p) return null;
    if (p.expires < Date.now()) {
      this.pending.delete(id);
      return null;
    }
    return p;
  }

  dropPending(id: string): void {
    this.pending.delete(id);
  }

  addCode(rec: Omit<CodeRecord, 'expires'>): string {
    this.cap(this.codes);
    const code = randomBytes(32).toString('base64url');
    this.codes.set(sha256(code), { ...rec, expires: Date.now() + CODE_MS });
    return code;
  }

  /** The record of a code that is still good, or of a used one (so a second use can be noticed). */
  codeRecord(code: string): CodeRecord | null {
    const key = sha256(code);
    const c = this.codes.get(key);
    if (!c) return null;
    const dead = c.usedUntil !== undefined ? c.usedUntil < Date.now() : c.expires < Date.now();
    if (dead) {
      this.codes.delete(key);
      return null;
    }
    return c;
  }

  /** At most `max` calls per minute for one bucket (kind + sender address), so one sender cannot use up what another needs. */
  allow(bucket: string, max: number): boolean {
    const now = Date.now();
    let list = this.buckets.get(bucket);
    if (!list) {
      // Full: expired buckets go; a bucket still counting is never dropped (that would reset its limit), so while all
      // of them are active a new sender waits (memory stays bounded).
      if (this.buckets.size >= MAX_BUCKETS) this.sweepBuckets(now);
      if (this.buckets.size >= MAX_BUCKETS) return false;
      list = [];
      this.buckets.set(bucket, list);
    }
    while (list.length > 0 && now - list[0]! > 60_000) list.shift();
    if (list.length >= max) return false;
    list.push(now);
    return true;
  }

  /** The sign-in of exactly one request: only the consent of that request accepts it, and only for a few minutes. */
  addFlow(reqId: string, tokenId: string): string {
    this.cap(this.flows);
    const sid = randomBytes(32).toString('base64url');
    this.flows.set(sha256(sid), { reqId, tokenId, expires: Date.now() + FLOW_MS });
    return sid;
  }

  flowOf(sid: string | undefined): { reqId: string; tokenId: string } | null {
    if (!sid) return null;
    const f = this.flows.get(sha256(sid));
    if (!f || f.expires < Date.now()) return null;
    return f;
  }

  /** A new confirmation code for a request; an older one of the same request ends. Returns the code and the browser's secret. */
  addLink(reqId: string, address: string, agent: string): { code: string; secret: string } {
    for (const [k, v] of this.links) if (v.reqId === reqId) this.links.delete(k);
    this.cap(this.links);
    let code = newLinkCode();
    while (this.links.has(sha256(code))) code = newLinkCode();
    const secret = randomBytes(32).toString('base64url');
    const now = Date.now();
    this.links.set(sha256(code), { reqId, code, secretHash: sha256(secret), expires: now + LINK_MS, startedAt: now, address: address.slice(0, 64), agent: browserName(agent.slice(0, 400)), state: 'waiting' });
    return { code, secret };
  }

  /** A typed code that still waits for its decision (a decided, expired or unknown one gives null). */
  waitingLink(code: string): DeviceLink | null {
    const n = normalizeLinkCode(code);
    if (n.length !== 8) return null;
    const l = this.links.get(sha256(n));
    if (!l || l.expires < Date.now() || l.state !== 'waiting') return null;
    return l;
  }

  /** The link of a request as the browser that started it sees it (its cookie), or null. */
  linkOf(reqId: string, secret: string | undefined): { key: string; link: DeviceLink } | null {
    if (!secret) return null;
    const h = sha256(secret);
    for (const [key, link] of this.links) {
      if (link.reqId !== reqId || !safeEqual(link.secretHash, h)) continue;
      if (link.expires < Date.now()) {
        this.links.delete(key);
        return null;
      }
      return { key, link };
    }
    return null;
  }

  dropLink(key: string): void {
    this.links.delete(key);
  }

  private sweepBuckets(now: number): void {
    for (const [k, v] of this.buckets) if (v.length === 0 || now - v[v.length - 1]! > 60_000) this.buckets.delete(k);
  }

  sweep(): void {
    const now = Date.now();
    this.sweepBuckets(now);
    for (const [k, v] of this.links) if (v.expires < now) this.links.delete(k);
    for (const [k, v] of this.pending) if (v.expires < now) this.pending.delete(k);
    for (const [k, v] of this.codes) if ((v.usedUntil ?? v.expires) < now) this.codes.delete(k);
    for (const [k, v] of this.flows) if (v.expires < now) this.flows.delete(k);
  }

  private cap<T>(m: Map<string, T>): void {
    while (m.size >= MAX_ENTRIES) {
      const first = m.keys().next();
      if (first.done) return;
      m.delete(first.value);
    }
  }
}

// ---------- small helpers ----------

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', pragma: 'no-cache', 'content-length': Buffer.byteLength(text), ...extra });
  res.end(text);
}

function oerr(res: ServerResponse, status: number, error: string, description: string): void {
  send(res, status, { error, error_description: description });
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

function cookieOf(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

function readBody(req: IncomingMessage, max = 16 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Form (`application/x-www-form-urlencoded`) or JSON body. `obj` is the parsed JSON (for arrays like redirect_uris), else null. */
async function readParams(req: IncomingMessage): Promise<{ p: URLSearchParams; obj: Record<string, unknown> | null } | null> {
  let text: string;
  try {
    text = await readBody(req);
  } catch {
    return null;
  }
  if ((req.headers['content-type'] ?? '').includes('application/json')) {
    try {
      const o = JSON.parse(text) as unknown;
      if (typeof o !== 'object' || o === null || Array.isArray(o)) return null;
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(o)) if (typeof v === 'string') p.set(k, v);
      return { p, obj: o as Record<string, unknown> };
    } catch {
      return null;
    }
  }
  return { p: new URLSearchParams(text), obj: null };
}

// ---------- pages (rendered here, in German; no scripts at all) ----------

function page(res: ServerResponse, store: OAuthStore, status: number, title: string, body: string, extra: Record<string, string | string[]> = {}, head = ''): void {
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${head}<title>${esc(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f4f4f6;color:#1b1b1f}main{max-width:26rem;margin:8vh auto;padding:1.5rem;background:#fff;border-radius:12px;box-shadow:0 2px 12px #0002}
h1{font-size:1.25rem;margin:0 0 1rem}input{width:100%;box-sizing:border-box;padding:.7rem;margin:.25rem 0 1rem;font-size:1rem;border:1px solid #9a9aa5;border-radius:8px}
button{font-size:1rem;padding:.7rem 1.2rem;border-radius:8px;border:1px solid #6b6b75;background:#fff;cursor:pointer;margin-right:.5rem}button.p{background:#6d28d9;color:#fff;border-color:#6d28d9}
.e{color:#b00020}.s{color:#555;font-size:.9rem}h2{font-size:1.05rem;margin:1.5rem 0 .5rem}.code{font:700 2rem/1.2 ui-monospace,monospace;letter-spacing:.15em;text-align:center;padding:.75rem;border:2px dashed #6d28d9;border-radius:10px;margin:1rem 0}</style></head><body><main>${body}</main></body></html>`;
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${store.origins().join(' ')}; frame-ancestors 'none'; base-uri 'none'`,
    ...extra,
  });
  res.end(html);
}

function errorPage(res: ServerResponse, store: OAuthStore, status: number, message: string): void {
  page(res, store, status, 'backsAIde', `<h1>backsAIde</h1><p class="e">${esc(message)}</p><p class="s">Du kannst dieses Fenster schließen und die Verbindung in Claude noch einmal starten.</p>`);
}

function loginPage(res: ServerResponse, store: OAuthStore, reqId: string, status = 200, message?: string, extra: Record<string, string | string[]> = {}): void {
  page(
    res,
    store,
    status,
    'backsAIde anmelden',
    `<h1>Mit Claude verbinden</h1><p>Melde dich an, um Claude den Zugriff auf deine Notizen zu erlauben.</p>${message ? `<p class="e">${esc(message)}</p>` : ''}
<h2>Mit einem angemeldeten Gerät bestätigen</h2><p class="s">Am einfachsten: Du bekommst hier einen kurzen Code und bestätigst ihn in backsAIde auf einem Gerät, auf dem du schon angemeldet bist (Handy-App oder Browser). Kein Schlüssel nötig.</p>
<form method="post" action="/oauth/device"><input type="hidden" name="req" value="${esc(reqId)}"><button class="p" type="submit">Code anzeigen</button></form>
<h2>Mit Schlüssel anmelden</h2><p class="s">Nimm deinen <b>normalen Zugangsschlüssel</b> und, falls eingerichtet, den Zwei-Faktor-Code. Der „Für Claude“-Schlüssel ist nur für die lokale Brücke und funktioniert hier nicht.</p>
<form method="post" action="/oauth/login"><input type="hidden" name="req" value="${esc(reqId)}">
<label>Zugangsschlüssel<input type="password" name="key" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
<label>Zwei-Faktor-Code (falls eingerichtet)<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="40"></label>
<button type="submit">Mit Schlüssel anmelden</button></form>`,
    extra,
  );
}

/** 7.5: the code to confirm on a signed-in device; the page asks again every few seconds (no script: a meta refresh). */
function waitPage(res: ServerResponse, store: OAuthStore, reqId: string, code: string, extra: Record<string, string | string[]> = {}): void {
  const next = `/oauth/device?req=${encodeURIComponent(reqId)}`;
  page(
    res,
    store,
    200,
    'Auf dem Gerät bestätigen',
    `<h1>Auf deinem Gerät bestätigen</h1><p>Öffne backsAIde auf einem Gerät, auf dem du angemeldet bist (Handy-App oder Browser): <b>Menü, Schlüssel, Reiter „Claude“, „Anmeldung bestätigen“</b>. Gib dort diesen Code ein:</p>
<p class="code" aria-label="Code">${esc(code.slice(0, 4))}-${esc(code.slice(4))}</p>
<p class="s">Der Code gilt 5 Minuten und nur einmal. Gib ihn nie an andere weiter. Diese Seite geht von selbst weiter, sobald du bestätigt hast.</p>
<form method="get" action="/oauth/device"><input type="hidden" name="req" value="${esc(reqId)}"><button class="p" type="submit">Weiter</button></form>
<form method="post" action="/oauth/device"><input type="hidden" name="req" value="${esc(reqId)}"><input type="hidden" name="mode" value="key"><button type="submit">Doch mit Schlüssel anmelden</button></form>`,
    extra,
    `<meta http-equiv="refresh" content="3;url=${esc(next)}">`,
  );
}

function consentPage(res: ServerResponse, store: OAuthStore, reqId: string, extra: Record<string, string | string[]> = {}): void {
  page(
    res,
    store,
    200,
    'Claude erlauben',
    `<h1>Claude erlauben?</h1><p><b>Claude</b> (claude.ai, Claude-App) möchte deine Notizen <b>lesen, suchen und schreiben</b>.</p>
<p><b>Erlaube nur, wenn du gerade selbst in Claude „Verbinden“ gedrückt hast.</b> Hat dir jemand diesen Link geschickt: auf „Ablehnen“ tippen.</p>
<p class="s">Es entsteht ein eigener Claude-Schlüssel. Du siehst ihn im Menü unter „Schlüssel“ und kannst ihn dort jederzeit löschen, dann ist Claude sofort ausgesperrt. Was Claude liest, geht an Anthropic.</p>
<form method="post" action="/oauth/consent"><input type="hidden" name="req" value="${esc(reqId)}">
<button class="p" type="submit" name="action" value="allow">Erlauben</button><button type="submit" name="action" value="deny">Ablehnen</button></form>`,
    extra,
  );
}

function redirect(res: ServerResponse, target: URL): void {
  res.writeHead(302, { location: target.toString(), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  res.end();
}

function back(redirectUri: string, params: Record<string, string | undefined>): URL {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u;
}

// ---------- the routes ----------

const CLIENT_ID = /^[A-Za-z0-9._~:/-]{1,200}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

/** Returns true when the request was one of the sign-in routes (and has been answered). */
export async function oauthRoute(service: Service, store: OAuthStore, req: IncomingMessage, res: ServerResponse, url: URL, method: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const p = url.pathname;
  if (!p.startsWith('/.well-known/oauth-') && !p.startsWith('/oauth/')) return false;
  // 8.0.0 (security review M1): without the Claude module no new Claude connection can be made.
  if (serverModuleOff(service, 'claude')) {
    send(res, 404, { error: 'module_off' });
    return true;
  }
  store.sweep();
  const base = publicBase(req, env);
  if (!base) {
    send(res, 500, { error: 'public_url_unknown' });
    return true;
  }

  // Discovery (RFC 9728 and RFC 8414). The path variants are tried by different clients.
  if (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    send(res, 200, { resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ['header'], scopes_supported: ['notes'] });
    return true;
  }
  if (p === '/.well-known/oauth-authorization-server' || p === '/.well-known/oauth-authorization-server/mcp') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    send(res, 200, {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['notes'],
    });
    return true;
  }

  if (p === '/oauth/register') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return register(store, req, res, env);
  }
  if (p === '/oauth/authorize') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    return authorize(store, req, res, url, base, env);
  }
  if (p === '/oauth/login') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return login(service, store, req, res, base, env);
  }
  if (p === '/oauth/device') {
    if (method === 'POST') return deviceStart(store, req, res, base, env);
    if (method === 'GET') return devicePoll(service, store, req, res, url, base, env);
    return methodNotAllowed(res, 'GET, POST');
  }
  if (p === '/oauth/consent') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return consent(service, store, req, res, base);
  }
  if (p === '/oauth/token') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    return token(service, store, req, res, env);
  }
  send(res, 404, { error: 'not_found' });
  return true;
}

function methodNotAllowed(res: ServerResponse, allow: string): boolean {
  res.writeHead(405, { allow }).end();
  return true;
}

/**
 * Dynamic client registration (RFC 7591). Claude registers itself; the answer is the same for everybody. Only the name
 * and time of the registration are kept in memory (shown on the device that confirms a short code); what protects the
 * flow is the fixed list of redirect targets and the PKCE proof, not the client id.
 */
async function register(store: OAuthStore, req: IncomingMessage, res: ServerResponse, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (!store.allow(`reg:${clientAddress(req, env)}`, 20)) {
    oerr(res, 429, 'temporarily_unavailable', 'Too many requests');
    return true;
  }
  const body = await readParams(req);
  const uris = body?.obj?.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10 || !uris.every((u) => typeof u === 'string' && store.allowed(u))) {
    oerr(res, 400, 'invalid_redirect_uri', 'Only the redirect addresses of Claude are accepted.');
    return true;
  }
  const name = (typeof body?.obj?.client_name === 'string' ? body.obj.client_name.replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 60) : 'Claude') || 'Claude';
  send(res, 201, {
    client_id: store.addClient(name),
    client_name: name,
    redirect_uris: uris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code'],
    response_types: ['code'],
  });
  return true;
}

/** The owner's sign-in made for this very request (never the normal browser session, which a link from outside could ride on). */
function flowOwner(service: Service, store: OAuthStore, req: IncomingMessage, reqId: string): boolean {
  const f = store.flowOf(cookieOf(req, COOKIE));
  return !!f && f.reqId === reqId && service.tokens().some((t) => t.id === f.tokenId);
}

/** The browser arrives here from Claude. Wrong redirect target: show an error and never redirect. Other mistakes go back to Claude as an OAuth error. */
function authorize(store: OAuthStore, req: IncomingMessage, res: ServerResponse, url: URL, base: string, env: NodeJS.ProcessEnv): boolean {
  if (!store.allow(`auth:${clientAddress(req, env)}`, 20)) {
    errorPage(res, store, 429, 'Zu viele Anfragen. Bitte in einer Minute noch einmal probieren.');
    return true;
  }
  const q = url.searchParams;
  const redirectUri = q.get('redirect_uri') ?? '';
  const clientId = q.get('client_id') ?? '';
  if (!store.allowed(redirectUri) || !CLIENT_ID.test(clientId)) {
    errorPage(res, store, 400, 'Diese Anfrage ist ungültig (Weiterleitungsadresse oder Client).');
    return true;
  }
  const state = (q.get('state') ?? '').slice(0, 500) || undefined;
  const fail = (error: string): boolean => {
    redirect(res, back(redirectUri, { error, state, iss: base }));
    return true;
  };
  if (q.get('response_type') !== 'code') return fail('unsupported_response_type');
  const challenge = q.get('code_challenge') ?? '';
  if (q.get('code_challenge_method') !== 'S256' || !CHALLENGE.test(challenge)) return fail('invalid_request');
  const resource = q.get('resource');
  if (resource) {
    try {
      if (new URL(resource).origin !== new URL(base).origin) return fail('invalid_target');
    } catch {
      return fail('invalid_target');
    }
  }
  const id = store.addPending({ clientId, redirectUri, challenge, state });
  // Always a fresh sign-in: a link sent by somebody else must not lead straight to the consent of an already signed-in owner.
  loginPage(res, store, id);
  return true;
}

/** Same checks as the normal login (rate limit per sender address, authenticator code), then the consent page. */
async function login(service: Service, store: OAuthStore, req: IncomingMessage, res: ServerResponse, base: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (!sameOrigin(req, base)) {
    errorPage(res, store, 403, 'Anfrage von einer anderen Seite abgelehnt.');
    return true;
  }
  const body = await readParams(req);
  const id = body?.p.get('req') ?? '';
  if (!body || !store.getPending(id)) {
    errorPage(res, store, 400, 'Die Anfrage ist abgelaufen.');
    return true;
  }
  const key = (body.p.get('key') ?? '').trim();
  const code = (body.p.get('code') ?? '').replace(/\s+/g, '');
  const addr = clientAddress(req, env);
  const r = await service.authenticate(key || undefined, addr);
  if (r === 'rate-limited') {
    loginPage(res, store, id, 429, 'Zu viele Versuche. Bitte später noch einmal probieren.');
    return true;
  }
  if (r === 'busy') {
    loginPage(res, store, id, 503, 'Der Server ist gerade ausgelastet. Bitte in ein paar Sekunden noch einmal probieren.');
    return true;
  }
  if (r === 'admin_only') {
    loginPage(res, store, id, 503, 'Der Server wurde neu gestartet und ist noch gesperrt. Ein Gerät eines Admins muss ihn zuerst öffnen.');
    return true;
  }
  if (!r) {
    loginPage(res, store, id, 401, 'Der Schlüssel stimmt nicht.');
    return true;
  }
  const kind = service.keyKind(r);
  if (kind === 'reserve' || kind === 'mcp') {
    loginPage(res, store, id, 403, 'Das ist ein „Für Claude“-Schlüssel (der ohne Code gilt). Für die Anmeldung hier brauchst du deinen normalen Zugangsschlüssel und, falls eingerichtet, den Zwei-Faktor-Code.');
    return true;
  }
  // 8.2.1 (audit A2): the device key of a Rechner-Agent or the Agenten-Cockpit's key cannot connect Claude either.
  if (kind === 'agent') {
    loginPage(res, store, id, 403, 'Das ist der Schlüssel eines Rechner-Agenten oder des Agenten-Cockpits. Für die Anmeldung hier brauchst du deinen normalen Zugangsschlüssel und, falls eingerichtet, den Zwei-Faktor-Code.');
    return true;
  }
  // A user who has not set up the mandatory second factor cannot connect Claude either.
  if (await service.mfaSetupPending(r, '/oauth/login')) {
    loginPage(res, store, id, 403, 'Richte zuerst die Zwei-Faktor-Anmeldung ein (in der App oder im Browser), dann kannst du Claude verbinden.');
    return true;
  }
  const gate = await service.mfaWebLogin(r, code || undefined, addr);
  if (gate !== 'ok') {
    const text = { need_code: 'Bitte den Code aus der Authenticator-App eingeben.', bad_code: 'Der Code stimmt nicht.', 'rate-limited': 'Zu viele Versuche. Bitte später noch einmal probieren.' }[gate];
    loginPage(res, store, id, gate === 'rate-limited' ? 429 : 401, text);
    return true;
  }
  const sid = store.addFlow(id, r.tokenId);
  consentPage(res, store, id, { 'set-cookie': flowCookie(req, env, sid) });
  return true;
}

/** The flow cookie of a signed-in request: only that request's consent accepts it; Path and HttpOnly keep it to this flow. */
function flowCookie(req: IncomingMessage, env: NodeJS.ProcessEnv, sid: string): string {
  return `${COOKIE}=${sid}; HttpOnly; SameSite=Strict; Path=/oauth; Max-Age=${FLOW_MS / 1000}${isSecure(req, env) ? '; Secure' : ''}`;
}

/**
 * 7.5: "confirm on a signed-in device" instead of typing the long access key. The page gets a short code and a cookie that
 * only this browser holds; the person types the code on a device where they are signed in (REST, `claudeConnectRoutes`).
 */
async function deviceStart(store: OAuthStore, req: IncomingMessage, res: ServerResponse, base: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (!sameOrigin(req, base)) {
    errorPage(res, store, 403, 'Anfrage von einer anderen Seite abgelehnt.');
    return true;
  }
  const body = await readParams(req);
  const id = body?.p.get('req') ?? '';
  if (!body || !store.getPending(id)) {
    errorPage(res, store, 400, 'Die Anfrage ist abgelaufen.');
    return true;
  }
  const gone = `${LINK_COOKIE}=; HttpOnly; SameSite=Strict; Path=/oauth; Max-Age=0`;
  if (body.p.get('mode') === 'key') {
    const old = store.linkOf(id, cookieOf(req, LINK_COOKIE));
    if (old) store.dropLink(old.key);
    loginPage(res, store, id, 200, undefined, { 'set-cookie': gone });
    return true;
  }
  const addr = clientAddress(req, env);
  if (!store.allow(`dev:${addr}`, 10)) {
    loginPage(res, store, id, 429, 'Zu viele Versuche. Bitte in einer Minute noch einmal probieren.');
    return true;
  }
  const ua = req.headers['user-agent'];
  const { code, secret } = store.addLink(id, addr, typeof ua === 'string' ? ua : '');
  const cookie = `${LINK_COOKIE}=${secret}; HttpOnly; SameSite=Strict; Path=/oauth; Max-Age=${LINK_MS / 1000}${isSecure(req, env) ? '; Secure' : ''}`;
  waitPage(res, store, id, code, { 'set-cookie': cookie });
  return true;
}

/** The waiting page asks here: still waiting (same page), refused (back to Claude), or confirmed (the consent page). */
async function devicePoll(service: Service, store: OAuthStore, req: IncomingMessage, res: ServerResponse, url: URL, base: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (!store.allow(`devpoll:${clientAddress(req, env)}`, 60)) {
    errorPage(res, store, 429, 'Zu viele Anfragen. Bitte in einer Minute noch einmal probieren.');
    return true;
  }
  const id = (url.searchParams.get('req') ?? '').slice(0, 100);
  const pend = store.getPending(id);
  if (!pend) {
    errorPage(res, store, 400, 'Die Anfrage ist abgelaufen.');
    return true;
  }
  const gone = `${LINK_COOKIE}=; HttpOnly; SameSite=Strict; Path=/oauth; Max-Age=0`;
  const hit = store.linkOf(id, cookieOf(req, LINK_COOKIE));
  if (!hit) {
    loginPage(res, store, id, 401, 'Der Code ist abgelaufen oder gilt nicht für dieses Fenster. Lass dir einen neuen anzeigen.', { 'set-cookie': gone });
    return true;
  }
  const { key, link } = hit;
  if (link.state === 'waiting') {
    waitPage(res, store, id, link.code);
    return true;
  }
  store.dropLink(key);
  if (link.state === 'denied') {
    store.dropPending(id);
    redirect(res, back(pend.redirectUri, { error: 'access_denied', state: pend.state, iss: base }));
    return true;
  }
  // Confirmed: the confirming device's key must still be there (it may have been revoked meanwhile). It was checked to be
  // neither a reserve nor a Claude key when it confirmed, and a key never becomes one of those later.
  const approver = link.approver;
  if (approver === undefined || !service.tokens().some((t) => t.id === approver && !t.reserve)) {
    loginPage(res, store, id, 401, 'Das bestätigende Gerät ist nicht mehr angemeldet. Bitte noch einmal.', { 'set-cookie': gone });
    return true;
  }
  const sid = store.addFlow(id, approver);
  consentPage(res, store, id, { 'set-cookie': [flowCookie(req, env, sid), gone] });
  return true;
}

/** A page of this server posted the form (the browser says so); a form on another site is refused. */
function sameOrigin(req: IncomingMessage, base: string): boolean {
  // Sec-Fetch-Site cannot be set by page script, so a modern browser's word is trusted on its own: some browsers
  // and privacy extensions send a literal "null" Origin on an honest same-origin post, which must not be rejected.
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string') return site === 'same-origin' || site === 'none';
  // Older browser without Fetch Metadata: fall back to Origin, compared by host and port like every other route
  // (review of 8.2.0, M3: behind a proxy without its secret the server builds http:// while the browser says https://).
  const origin = req.headers.origin;
  return typeof origin !== 'string' || sameHost(origin, base);
}

async function consent(service: Service, store: OAuthStore, req: IncomingMessage, res: ServerResponse, base: string): Promise<boolean> {
  if (!sameOrigin(req, base)) {
    errorPage(res, store, 403, 'Anfrage von einer anderen Seite abgelehnt.');
    return true;
  }
  const body = await readParams(req);
  const id = body?.p.get('req') ?? '';
  const pend = body ? store.getPending(id) : null;
  if (!body || !pend) {
    errorPage(res, store, 400, 'Die Anfrage ist abgelaufen.');
    return true;
  }
  if (!flowOwner(service, store, req, id)) {
    loginPage(res, store, id, 401, 'Bitte melde dich neu an.');
    return true;
  }
  store.dropPending(id);
  if (body.p.get('action') !== 'allow') {
    redirect(res, back(pend.redirectUri, { error: 'access_denied', state: pend.state, iss: base }));
    return true;
  }
  const f = store.flowOf(cookieOf(req, COOKIE));
  if (!f) {
    loginPage(res, store, id, 401, 'Bitte melde dich neu an.');
    return true;
  }
  // A member at the key limit hears it here, in German, instead of a failed exchange later (7.0). The older Claude
  // connection of the same access key is replaced, so it does not count.
  const approverUser = service.users.device(f.tokenId)?.userId;
  if (approverUser) {
    try {
      service.assertDeviceRoom(approverUser, service.devices.claudeVia(f.tokenId));
    } catch (e) {
      if (!(e instanceof DeviceLimitError)) throw e;
      errorPage(res, store, 409, deviceLimitText(e.limit));
      return true;
    }
  }
  const code = store.addCode({ clientId: pend.clientId, redirectUri: pend.redirectUri, challenge: pend.challenge, approver: f.tokenId });
  redirect(res, back(pend.redirectUri, { code, state: pend.state, iss: base }));
  return true;
}

/** Code + PKCE proof against a new Claude key. No expiry on the key: the owner deletes it in the key list. */
async function token(service: Service, store: OAuthStore, req: IncomingMessage, res: ServerResponse, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (!store.allow(`tok:${clientAddress(req, env)}`, 30)) {
    oerr(res, 429, 'temporarily_unavailable', 'Too many requests');
    return true;
  }
  const body = await readParams(req);
  if (!body) {
    oerr(res, 400, 'invalid_request', 'Body not readable');
    return true;
  }
  const g = (k: string): string => body.p.get(k) ?? '';
  if (g('grant_type') !== 'authorization_code') {
    oerr(res, 400, 'unsupported_grant_type', 'Only authorization_code is supported');
    return true;
  }
  const verifier = g('code_verifier');
  const rec = g('code').length <= 200 ? store.codeRecord(g('code')) : null;
  if (!rec || !VERIFIER.test(verifier)) {
    oerr(res, 400, 'invalid_grant', 'Code or verifier invalid');
    return true;
  }
  const matches = rec.redirectUri === g('redirect_uri') && rec.clientId === g('client_id') && safeEqual(sha256(verifier), rec.challenge);
  if (!matches) {
    oerr(res, 400, 'invalid_grant', 'Code does not match');
    return true;
  }
  if (rec.usedKeyId !== undefined) {
    // The same code with the right proof a second time: take back the key it made.
    try {
      await service.revokeToken(rec.usedKeyId);
    } catch {
      /* already gone, or the last key: nothing to do */
    }
    oerr(res, 400, 'invalid_grant', 'Code already used');
    return true;
  }
  // Used up before the key is made, so two parallel calls cannot both get one.
  rec.usedUntil = Date.now() + USED_CODE_MS;
  rec.usedKeyId = '';
  // One exchange at a time: replacing the older connection and making the key must not interleave with another exchange.
  const run = exchangeQueue.then(() => makeClaudeKey(service, rec.approver, store.client(rec.clientId)?.name));
  exchangeQueue = run.catch(() => undefined);
  const made = await run.catch((e: unknown) => (e instanceof DeviceLimitError ? 'limit' as const : null));
  if (made === 'limit') {
    oerr(res, 400, 'invalid_grant', 'Key limit of this member reached');
    return true;
  }
  if (!made) {
    oerr(res, 500, 'server_error', 'Could not make the key');
    return true;
  }
  rec.usedKeyId = made.id;
  send(res, 200, { access_token: made.token, token_type: 'Bearer', scope: 'notes' });
  return true;
}

let exchangeQueue: Promise<unknown> = Promise.resolve();

/**
 * 7.5.1: the name of a new Claude connection says which client asked (its registered name, e.g. "Claude" or "Claude
 * Code"), through which of the person's devices it was allowed, and when (server time, minutes). Before, every
 * connection was "Claude <UTC time>" and several of them could not be told apart. At most 60 characters.
 */
export function claudeKeyName(clientName: string | undefined, approverName: string | undefined, at: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  const when = `${p(at.getDate())}.${p(at.getMonth() + 1)}.${at.getFullYear()} ${p(at.getHours())}:${p(at.getMinutes())}`;
  const client = (clientName ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 24) || 'Claude';
  const via = (approverName ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 16);
  return `${client} · ${when}${via ? ` · über ${via}` : ''}`.slice(0, 60);
}

/**
 * The Claude key of an allowed connection, registered as a Claude device at once. A connection allowed again with the
 * same access key replaces the older one, so reconnecting does not pile up keys; that also means several Claude
 * accounts cannot share one access key.
 */
async function makeClaudeKey(service: Service, approver: string, clientName?: string): Promise<{ id: string; token: string }> {
  // The key that allowed it may have been revoked between the consent and this step.
  if (!service.tokens().some((t) => t.id === approver && !t.reserve)) throw new Error('approver revoked');
  const old = service.devices.claudeVia(approver);
  // The Claude connection belongs to the user whose key allowed it, with that user's rights (cut down by its own rules).
  const userId = service.users.device(approver)?.userId;
  if (!userId) throw new Error('approver has no user');
  const made = await service.addToken(claudeKeyName(clientName, service.users.device(approver)?.name, new Date()), { mcp: true, userId, replaces: old });
  try {
    await service.devices.touch(deviceIdFor(made.id), 'Claude (MCP)', made.id, 'claude', approver);
    await service.vaults.inheritClaudeRules(old, made.id);
  } catch (e) {
    await service.replaceServerKey(made.id).catch(() => undefined);
    throw e;
  }
  // The server replaces its own Claude key: no new user key for that (review of 8.2.0, L4).
  for (const id of old) await service.replaceServerKey(id).catch(() => undefined);
  return made;
}

/**
 * 7.5: the confirming side of "confirm on a signed-in device". A signed-in device of the person (browser or app) types the
 * code shown on the sign-in page, first sees where that page was opened and which client asked, then allows or refuses.
 * Reserve and Claude keys never may (router rules), and a person who still has to set up the second factor is stopped by
 * the router. Allowing needs a fresh code of the person's authenticator app (7.5.1, security review): a stolen browser
 * session or an unlocked phone alone must not mint a permanent Claude key, and the extra step makes a person who was
 * talked into typing somebody else's code stop and think. A person without the second factor cannot allow at all (they
 * still sign in with key and, where set up, code). Refusing needs no code.
 */
export function claudeConnectRoutes(store: OAuthStore): SignedRoute[] {
  const find = async (c: Call): Promise<{ link: DeviceLink; body: Record<string, unknown> }> => {
    // Per person and per address, so guessing codes is slow and one sender cannot use up another's tries.
    if (!store.allow(`cc:u:${c.auth.userId}`, 10) || !store.allow(`cc:a:${clientAddress(c.req)}`, 30)) throw new HttpError(429, 'too_many_attempts', { retryAfter: 60 });
    const body = await readObject(c.req);
    const code = typeof body.code === 'string' ? body.code : '';
    const link = store.waitingLink(code);
    if (!link) throw new HttpError(404, 'unknown_code');
    return { link, body };
  };
  return [
    {
      method: 'POST',
      path: '/v3/claude-connect/check',
      module: 'claude',
      noClaude: true,
      run: async (c) => {
        const { link } = await find(c);
        const client = store.client(store.getPending(link.reqId)?.clientId ?? '');
        json(c.res, 200, {
          browser: link.agent,
          address: link.address,
          sameNetwork: link.address === clientAddress(c.req),
          startedAt: link.startedAt,
          ageSeconds: Math.max(0, Math.round((Date.now() - link.startedAt) / 1000)),
          expiresAt: link.expires,
          // Name and time of the client's registration here; null when it registered before a restart of the server.
          client: client ? { name: client.name, registeredAt: client.registeredAt } : null,
          totpRequired: true,
        });
      },
    },
    {
      method: 'POST',
      path: '/v3/claude-connect/confirm',
      module: 'claude',
      noClaude: true,
      run: async (c) => {
        const { link, body } = await find(c);
        if (body.allow === true) {
          if (!(await c.service.mfaStatus(c.session)).enabled) throw new HttpError(403, 'mfa_required');
          // Only a time based code of the app: a backup code is for a lost phone, not for connecting Claude.
          const code = typeof body.totp === 'string' ? body.totp.replace(/\s+/g, '') : '';
          if (!/^\d{6}$/.test(code)) throw new HttpError(400, 'totp_required');
          const r = await c.service.mfaCheck(code, c.session.userId);
          if (r === 'rate-limited') throw new HttpError(429, 'too_many_attempts', { retryAfter: c.service.mfaRetryAfter(c.session.userId) });
          // A wrong code, or one already used (each time step counts once): the code keeps waiting.
          if (r !== 'ok') throw new HttpError(401, 'totp_invalid');
          // Decided by another device while the code was checked: nothing changes.
          if (link.state !== 'waiting') throw new HttpError(404, 'unknown_code');
          link.state = 'allowed';
          link.approver = c.session.tokenId;
        } else link.state = 'denied';
        json(c.res, 200, { ok: true });
      },
    },
  ];
}
