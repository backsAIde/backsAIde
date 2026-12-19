import type { ModuleId } from '@backsaide/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CryptoError } from '../../crypto/envelope.js';
import { WEB_USER, deviceIdFor, webUserDevice } from '../../devices/registry.js';
import { clientAddress, isSecure, publicBase } from '../../netinfo.js';
import { requestContext, setAuth, setRequestContext, type AuthContext } from '../../reqctx.js';
import type { Service, Session } from '../../service.js';
import type { Principal } from '../../app/vaults.js';
import { PROBE_LOCKED_TEXT, probeLockedRoute } from '../../app/probe.js';
import { HttpError, cookie, decodeLabel, isObj, jsonBody, readOptionalJson } from './util.js';

/**
 * Route table and middleware of the REST API (v2 and v3). Every route declares what it needs; the middleware does the
 * sign-in, builds the request context once, applies the reserve-key and Claude-key limits, the browser-only rule, the
 * server-admin rule and the device registration, in this order, before the route runs. Routes never read identity from
 * headers; they get it from the context.
 */

export type DeviceRule = 'none' | 'touch';

export interface Call {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  method: string;
  path: string;
  /** Captured groups of a RegExp path, decoded. */
  params: string[];
  service: Service;
  /** Set on routes that need sign-in. */
  session: Session;
  auth: AuthContext;
  /** The caller as the services see them. */
  principal: Principal;
  /** The JSON body (empty object when none was sent), already read by the router on routes with `freshCode`. */
  body?: unknown;
}

export interface PublicCall {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  method: string;
  path: string;
  params: string[];
  service: Service;
}

interface Common {
  method: string;
  path: string | RegExp;
  /**
   * 8.0.0: the module this route belongs to. Off for the caller (public routes: not released for the server) → 404
   * module_off. Routes that let people see or delete their data stay without a module (switching off never locks data
   * away from its owner).
   */
  module?: ModuleId;
}

export interface SignedRoute extends Common {
  public?: false;
  /** A reserve key may use this route (it may use no other). */
  reserve?: boolean;
  /** 'touch' (default) registers the calling device; 'none' leaves it out. Nothing is ever refused for licence reasons (7.0). */
  device?: DeviceRule;
  /** Claude keys are refused (403 mcp_key). */
  noClaude?: boolean;
  /** Only in the signed-in browser (403 browser_only). */
  browserOnly?: boolean;
  /** Only for server admins (403 forbidden). */
  admin?: boolean;
  /** Only for the owner of the server, the first admin (403 forbidden); a reserve key acts for the owner. */
  owner?: boolean;
  /**
   * 8.2.1 (audit A1): the step needs a fresh six-digit code of the person's authenticator app (`code` in the JSON body)
   * when the factor is on; see `freshCode`. `true`, or a predicate on the call and its body for routes where only some
   * requests need it. The router reads the body for this and hands it to the route as `c.body`.
   */
  freshCode?: true | ((c: Call, body: unknown) => boolean);
  run(c: Call): Promise<void> | void;
}

export interface PublicRoute extends Common {
  public: true;
  /**
   * 8.2.1 (audit A3, login CSRF): every public request that changes something (POST, PUT, PATCH, DELETE) must come from
   * this server's own page or a native client (no `Origin`, no `Sec-Fetch-Site`), else 403 cross_origin; a public POST
   * must also be real JSON (415 json_required), which a foreign page's form or text/plain "simple request" cannot send
   * without a CORS preflight. This flag lifts only the JSON rule, for a route whose body is not JSON (the backup
   * upload); the origin rule stays.
   */
  rawBody?: boolean;
  run(c: PublicCall): Promise<void> | void;
}

export type Route = SignedRoute | PublicRoute;

/** Requests the page makes by itself in the background; they never keep a browser session alive. */
export function backgroundRequest(method: string, path: string): boolean {
  return method === 'GET' && (path === '/v2/changes' || path === '/v2/license' || path === '/v3/license' || path === '/v2/health' || /^\/v3\/vorgaenge(\/[A-Za-z0-9-]{1,64})?$/.test(path) || /^\/v3\/vaults\/[^/]+\/(changes|events)$/.test(path));
}

export class Router {
  private readonly routes: Route[] = [];

  add(...routes: Route[]): this {
    this.routes.push(...routes);
    return this;
  }

  match(method: string, path: string): { route: Route; params: string[] } | 'method' | null {
    let pathHit = false;
    for (const r of this.routes) {
      let params: string[] | null = null;
      if (typeof r.path === 'string') params = r.path === path ? [] : null;
      else {
        const m = r.path.exec(path);
        params = m ? m.slice(1).map((x) => x ?? '') : null;
      }
      if (!params) continue;
      pathHit = true;
      if (r.method === method) return { route: r, params };
    }
    return pathHit ? 'method' : null;
  }

  /** Runs a matched route with its middleware. */
  async run(service: Service, req: IncomingMessage, res: ServerResponse, url: URL, route: Route, params: string[]): Promise<void> {
    const method = req.method ?? 'GET';
    const path = url.pathname;
    const decoded = params.map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        throw new HttpError(400, 'bad_path');
      }
    });
    if (route.public) {
      if (!ownOrigin(req, true)) throw new HttpError(403, 'cross_origin');
      if (method === 'POST' && !route.rawBody && !jsonBody(req)) throw new HttpError(415, 'json_required');
      if (route.module && serverModuleOff(service, route.module)) throw new HttpError(404, 'module_off');
      await route.run({ req, res, url, method, path, params: decoded, service });
      return;
    }
    const session = await signIn(service, req, res, path);
    if (session.reserve && !route.reserve) throw new HttpError(403, 'reserve_key');
    const auth = buildAuth(service, req, session);
    if (route.noClaude && auth.claude) throw new HttpError(403, 'mcp_key');
    // 9.1.0: on a probe server testers can look at everything but not use what reaches outside or outlives the trial;
    // every other request counts as input for the reset after idle time (background requests do not).
    if (service.probe.isTester(auth.userId)) {
      if (probeLockedRoute(method, path, route.module)) throw new HttpError(403, 'probe_locked', { message: PROBE_LOCKED_TEXT });
      // Only changes count as activity; reading and polling do not (the page reports input with /v3/probe/alive).
      if (method !== 'GET' && method !== 'HEAD') service.probe.touch(auth.userId);
    }
    // 9.1.16 (review): no real Claude on a probe server, for every account (the owner too): the Agenten-Cockpit cannot
    // start or change anything there; the page shows the simulated agent instead.
    if (service.probe.enabled && route.module === 'cockpit' && method !== 'GET' && method !== 'HEAD') throw new HttpError(403, 'probe_locked', { message: PROBE_LOCKED_TEXT });
    if (route.browserOnly && auth.kind !== 'browser') throw new HttpError(403, 'browser_only');
    if (route.admin && auth.role !== 'admin') throw new HttpError(403, 'forbidden');
    if (route.owner && service.users.user(auth.userId)?.mfaFile !== 'mfa.bin') throw new HttpError(403, 'forbidden');
    if (route.module && !service.users.moduleOn(auth.userId, route.module)) throw new HttpError(404, 'module_off');
    // 8.0.0 (security review M1): a Claude key works only while its module is on, on every route, not only on /mcp.
    if (auth.claude && !claudeKeyOn(service, session.tokenId, auth.userId)) throw new HttpError(404, 'module_off');
    // A reserve key is never registered as a device.
    if (!session.reserve && (route.device ?? 'touch') !== 'none') await deviceGate(service, req, session.tokenId, session.userId);
    const call: Call = { req, res, url, method, path, params: decoded, service, session, auth, principal: service.principal(session, auth.kind) };
    if (route.freshCode) {
      call.body = await readOptionalJson(req);
      if (route.freshCode === true || route.freshCode(call, call.body)) await freshCode(call, call.body);
    }
    await route.run(call);
  }
}

/**
 * 8.2.1 (audit A1): steps that give lasting access past the second factor (a Claude key, a pairing code that releases
 * the new device) need a fresh six-digit code of the person's authenticator app when the factor is on, so a taken-over
 * browser session or app alone cannot make them. Backup codes are not taken. 403 code_required asks for it. Routes
 * ask for it with the `freshCode` flag.
 */
export async function freshCode(c: Call, body: unknown): Promise<void> {
  const code = isObj(body) && typeof body.code === 'string' ? body.code : undefined;
  const r = await c.service.mfaFresh(c.session, code);
  if (r === 'ok') return;
  if (r === 'missing') throw new HttpError(403, 'code_required');
  const wait = c.service.mfaRetryAfter(c.session.userId);
  if (r === 'rate-limited') throw new HttpError(429, 'too_many_attempts', { retryAfter: wait });
  throw new HttpError(403, 'code_invalid', wait > 0 ? { retryAfter: wait } : {});
}

/** 8.0.0: Claude inside the cockpit needs the cockpit module, every other Claude connection the Claude module. */
export function claudeKeyOn(service: Service, tokenId: string, userId: string): boolean {
  let cockpitKey: boolean;
  try {
    cockpitKey = service.ext.agentGate.isCockpitKey(tokenId);
  } catch {
    cockpitKey = false;
  }
  return service.users.moduleOn(userId, cockpitKey ? 'cockpit' : 'claude');
}

/**
 * 8.0.0: has the admin switched this module off for the whole server? A locked server has no directory yet: then
 * "no", and the route answers for itself (503 server_locked).
 */
export function serverModuleOff(service: Service, id: ModuleId): boolean {
  try {
    return service.users.serverModules()[id] === false;
  } catch {
    return false;
  }
}

export function buildAuth(service: Service, req: IncomingMessage, session: Session): AuthContext {
  const have = requestContext(req).auth;
  if (have) return have;
  const ctx = requestContext(req);
  const user = service.users.user(session.userId);
  if (!user) throw new HttpError(401, 'unauthorized');
  const claude = ctx.kind === 'claude' || service.isMcpKey(session);
  return setAuth(req, {
    userId: user.id,
    userName: user.name,
    role: user.role,
    keyId: session.tokenId,
    kind: ctx.kind === 'browser' ? 'browser' : claude ? 'claude' : 'app',
    reserve: session.reserve === true,
    claude,
  });
}

/**
 * Sign-in middleware: the browser cookie or the bearer key, the second factor, and the request context. The kind of
 * client is decided here from the way the request came in; a header the client sent never counts as such.
 */
export async function signIn(service: Service, req: IncomingMessage, res: { setHeader(name: string, value: string): unknown }, path: string): Promise<Session> {
  const sentDevice = req.headers['x-device'];
  const sentLabel = req.headers['x-device-label'];
  const sentSecret = req.headers['x-device-secret'];
  const sentProof = req.headers['x-device-proof'];
  const ctx = setRequestContext(req, {
    kind: path === '/mcp' ? 'claude' : 'app',
    ...(typeof sentDevice === 'string' ? { device: sentDevice } : {}),
    ...(typeof sentLabel === 'string' ? { deviceLabel: sentLabel } : {}),
    ...(typeof sentSecret === 'string' ? { deviceSecret: sentSecret } : {}),
    ...(typeof sentProof === 'string' ? { deviceProof: sentProof } : {}),
  });
  const web = service.webSession(cookie(req, 'bsa_session'), !backgroundRequest(req.method ?? 'GET', path));
  // 9.1.1: the answer also drops the cookie. An idle session never comes back, and a browser that kept the cookie (page
  // closed or asleep while the server timed out) otherwise got this answer on every request, the sign-in page included.
  if (web === 'idle' && !req.headers.authorization) {
    throw new HttpError(401, 'session_idle', {}, { 'set-cookie': `bsa_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${isSecure(req) ? '; Secure' : ''}` });
  }
  if (web && web !== 'idle' && !req.headers.authorization) {
    // Browser: the device is bound to the cookie, never taken from a header the page could forge.
    if (path === '/mcp') throw new HttpError(401, 'unauthorized');
    // CSRF in depth (review 6.1, IR-5): SameSite works per site, not per port, so another web app on the same host
    // could send the cookie along. A request that changes something must come from this server's own page.
    if (!ownOrigin(req, false)) throw new HttpError(403, 'cross_origin');
    setRequestContext(req, { kind: 'browser', device: web.device, deviceLabel: 'Browser' });
    // Whoever has not set up a required second factor gets nothing but the set-up, in the browser too. 8.2.1 (audit A4):
    // the owner as well; the owner's page leads through the same set-up.
    if (await service.mfaSetupPending(web.session, path)) throw new HttpError(403, 'mfa_setup_required');
    return web.session;
  }
  const h = req.headers.authorization ?? '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : undefined;
  let r: Awaited<ReturnType<Service['authenticate']>>;
  try {
    r = await service.authenticate(token, clientAddress(req));
  } catch (e) {
    if (service.migrationBlocked) throw new HttpError(503, 'migration_blocked', { message: 'The move to 6.0 stopped. The owner must check data/v5-archiv and run "backsaide migrate --rollback".' });
    throw e;
  }
  if (r === 'rate-limited') throw blocked(service, req);
  if (r === 'busy') throw busy();
  if (r === 'admin_only') throw new HttpError(503, 'server_locked', { adminOnly: true });
  if (!r) throw denied(service, req);
  if (await service.mfaSetupPending(r, path)) throw new HttpError(403, 'mfa_setup_required');
  // Second factor: a key alone is not enough on a device that was never approved. The call that approves a device is the one exception.
  if (path !== '/v2/mfa/verify') {
    const gate = await service.mfaAllows(r, ctx.device, ctx.deviceSecret, path === '/mcp');
    if (!gate.ok) throw new HttpError(401, 'totp_required', service.users.user(r.userId) && ctx.device && (await service.users.mfaFor(r.userId)).needsUpgrade(ctx.device) ? { upgrade: true } : {});
    if (gate.issued) res.setHeader('x-device-secret', gate.issued);
  }
  return r;
}

/**
 * May this request change something, as far as the browser's own headers tell? Reading (GET, HEAD, OPTIONS) always may.
 * Otherwise an `Origin`, when sent, must be this server's own address, and a `Sec-Fetch-Site`, when sent, must say
 * same-origin. A request with neither header comes from a native client (the app, the Rechner-Agent): allowed only where
 * `native` is true (public routes), never for a cookie request, which always comes from a browser. `native` also lets
 * `Sec-Fetch-Site: none` through (a request the person started, not a page).
 */
export function ownOrigin(req: IncomingMessage, native: boolean): boolean {
  const m = req.method ?? 'GET';
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return true;
  const origin = req.headers.origin;
  if (typeof origin === 'string' && !sameHost(origin, publicBase(req))) return false;
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string') return site === 'same-origin' || (native && site === 'none');
  return native || typeof origin === 'string';
}

/**
 * Review of 8.2.0 (M3): the page's origin names this server when host and port match; the scheme is not compared. Behind
 * a proxy whose secret is configured but not sent, the server cannot tell that the visitor came over HTTPS and builds
 * http:// addresses, while the browser sends https://: a strict comparison then refused the owner's own sign-in. Another
 * scheme on the same host and port is the same server; a foreign page still differs in host or port, and the browser's
 * Sec-Fetch-Site (checked after this) still says "same-site" or "cross-site" for it.
 */
export function sameHost(origin: string, base: string | null): boolean {
  if (base === null) return false;
  if (origin === base) return true;
  try {
    const a = new URL(origin);
    const b = new URL(base);
    if ((a.protocol !== 'https:' && a.protocol !== 'http:') || a.pathname !== '/' || a.username !== '' || a.password !== '') return false;
    // URL.host: the name, and the port unless it is the scheme's default (so https://host and http://host built from
    // the same Host header without a port match).
    return a.host.toLowerCase() === b.host.toLowerCase();
  } catch {
    return false;
  }
}

/** Claude learns from this header where the sign-in is (RFC 9728), so it can start the connect flow by itself. */
export function withResourceMetadata(e: unknown, req: IncomingMessage): unknown {
  if (e instanceof HttpError && e.status === 401) {
    return new HttpError(e.status, e.code, e.extra, { 'www-authenticate': `Bearer resource_metadata="${publicBase(req)}/.well-known/oauth-protected-resource"` });
  }
  return e;
}

export function busy(): HttpError {
  return new HttpError(503, 'busy', { retryAfter: 2 }, { 'retry-after': '2' });
}

export function blocked(service: Service, req: IncomingMessage): HttpError {
  return new HttpError(429, 'too_many_attempts', { retryAfter: service.retryAfter(clientAddress(req)), serverId: service.publicServerId, contact: 'info@backsaide.de' });
}

export function denied(service: Service, req: IncomingMessage): HttpError {
  const addr = clientAddress(req);
  const left = service.attemptsLeft(addr);
  const wait = service.retryAfter(addr);
  return new HttpError(401, 'unauthorized', { ...(left !== null ? { attemptsLeft: left } : {}), ...(wait > 0 ? { retryAfter: wait, serverId: service.publicServerId, contact: 'info@backsaide.de' } : {}) });
}

/**
 * Registers the calling device (key list, last use, one key one device). Since 7.0 nothing is refused for licence
 * reasons: backsAIde is free software without trial, seats or licence codes.
 */
export async function deviceGate(service: Service, req: IncomingMessage, keyId: string, userId?: string): Promise<void> {
  const ctx = requestContext(req);
  // The browser of a further user is that user's one browser device; the owner's browsers are not listed one by one.
  const webUser = ctx.kind === 'browser' && userId !== undefined && userId !== service.users.owner().id;
  const id = webUser ? webUserDevice(userId) : (ctx.device ?? service.devices.deviceOf(keyId) ?? deviceIdFor(keyId));
  ctx.device = id;
  try {
    if (webUser) await service.devices.touch(id, `Browser von ${service.users.user(userId)?.name ?? 'Benutzer'}`.slice(0, 60), `${WEB_USER}${userId}`, 'browser');
    else await service.devices.touch(id, ctx.deviceLabel !== undefined ? decodeLabel(ctx.deviceLabel) : 'Gerät', keyId, ctx.kind, undefined, ctx.device !== undefined ? ctx.deviceProof : undefined);
  } catch (e) {
    // "unproven" (6.4b, R64B-5): the only case in which the app may take a new device id.
    if (e instanceof CryptoError) throw new HttpError(400, 'bad_device', e.message === 'device unproven' ? { reason: 'unproven' } : {});
    throw e;
  }
}
