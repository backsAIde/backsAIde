import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import type { Duplex } from 'node:stream';
import type { TlsMaterial } from './tls.js';
import { deviceIdFor } from './devices/registry.js';
import type { Service, Session } from './service.js';
import { OAuthStore, claudeConnectRoutes, oauthRoute } from './oauth.js';
import { isSecure, publicBase } from './netinfo.js';
import { setRequestContext } from './reqctx.js';
import type { UpdateControl } from './update/control.js';
import { Router, deviceGate, signIn, withResourceMetadata, type SignedRoute } from './api/rest/router.js';
import { HttpError, json, sendError } from './api/rest/util.js';
import { v2Routes } from './api/rest/v2.js';
import { v3Routes } from './api/rest/v3.js';
import { applyRoutes } from './api/rest/apply.js';
import { hilfeRoutes } from './api/rest/hilfe.js';
import { inviteRoutes } from './api/rest/invites.js';
import { probeRoutes } from './api/rest/probe.js';
import { extRoutes } from './api/rest/ext.js';
import { mailRoutes } from './api/rest/mail.js';
import { languageRoutes } from './api/rest/languages.js';
import { zustandRoutes } from './api/rest/zustand.js';
import { bearerKeyId } from './ext/agentgate.js';

/**
 * HTTP entry: CORS and HSTS, the OAuth sign-in for Claude, the route table (REST v2 and v3, see api/rest/) and the
 * extra handlers (Claude over /mcp, downloads, legal pages, the web page).
 */

export { json };

/** Plain HTTP, or HTTPS only when a certificate is given (then there is no unencrypted listener at all). */
export function createHttpServer(service: Service, extraHandler?: Handler, tls?: TlsMaterial, updater?: UpdateControl, oauth: OAuthStore = new OAuthStore()): Server {
  const router = new Router().add(...v2Routes({ ...(updater ? { updater } : {}), selfTls: () => selfTls, publicOrigin: () => publicOriginNow }), ...v3Routes(), ...applyRoutes(), ...probeRoutes(), ...inviteRoutes(), ...hilfeRoutes(), ...extRoutes(), ...mailRoutes(), ...languageRoutes(), ...zustandRoutes(), ...claudeConnectRoutes(oauth));
  const listener = (req: IncomingMessage, res: ServerResponse): void => {
    // 7.1: a key of the Agenten-Cockpit works only through the loopback agent gateway, nowhere else.
    if (agentKeyOutside(service, req)) {
      res.writeHead(401, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: 'agent_key_local_only' }));
      return;
    }
    void handle(service, router, req, res, extraHandler, oauth).catch((e: unknown) => sendError(res, e));
  };
  const server = tls ? createTlsServer({ ...tls, minVersion: 'TLSv1.2' }, listener) : createServer(listener);
  server.requestTimeout = 3 * 60 * 60 * 1000;
  // Real-time collaboration (6.2): WebSocket upgrades of /v3/vaults/<v>/notes/<id>/collab; nothing else upgrades.
  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => undefined);
    // 9.1.1: the same raw path rule as for every other request (security review 8.6.0 H1), so the upgrade handlers
    // never route a path the client did not name.
    if (!rawPathOk(req.url ?? '/')) {
      socket.end('HTTP/1.1 400 Bad Request\r\nconnection: close\r\ncontent-length: 0\r\n\r\n', () => socket.destroy());
      return;
    }
    // 9.1.2: says why, as the REST answers do, so the computer agent can tell "locked" from a proxy whose backend is gone.
    if (service.isLocked) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\ncontent-type: application/json\r\ncontent-length: 26\r\n\r\n{"error":"server_locked"}\n');
      return;
    }
    try {
      if (agentKeyOutside(service, req)) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nconnection: close\r\ncontent-length: 0\r\n\r\n');
        return;
      }
      // 6.9: terminal sessions of extensions (/v3/ext/terminal).
      if (service.ext.terminal.upgrade(req, socket, head)) return;
      if (!service.collab.upgrade(req, socket, head)) socket.end('HTTP/1.1 404 Not Found\r\nconnection: close\r\ncontent-length: 0\r\n\r\n');
    } catch {
      // Nothing an upgrade request sends may bring the server down (review 6.2, F1).
      socket.destroy();
    }
  });
  return server;
}

/** 7.1: a request with a key of the Agenten-Cockpit that did not come through the loopback agent gateway. */
function agentKeyOutside(service: Service, req: IncomingMessage): boolean {
  if (service.isLocked || bearerKeyId(req) === null) return false;
  try {
    return service.ext.agentGate.refusedHere(req);
  } catch {
    // 8.2.1 (audit A2): when the gate cannot say, a key request is refused, not let through.
    return true;
  }
}

/** Home network mode: fingerprint of the server's own key and its certificate (public, both). */
let selfTls: { pin: string; certPem: string; lan?: string[] } | null = null;
export function setSelfTls(t: { pin: string; certPem: string; lan?: string[] } | null): void {
  selfTls = t;
}

/** 8.6.0: the server's public address (zustand/probes.ts `publicOrigin`), set at start and after a certificate renewal. */
let publicOriginNow: string | null = null;
export function setPublicOrigin(o: string | null): void {
  publicOriginNow = o;
}

/** Optional extra routes (e.g. the web UI or MCP) tried before the 404. Return true when handled. */
export type Handler = (req: IncomingMessage, res: ServerResponse, session: Session | null, url: URL) => Promise<boolean>;

/** Unknown routes below the API still need a valid sign-in first, so they tell strangers nothing. */
const UNKNOWN: SignedRoute = {
  method: '*',
  path: '*',
  run: ({ path }) => {
    throw new HttpError(path.startsWith('/v2/notes/') || path.startsWith('/v2/files/') ? 405 : 404, path.startsWith('/v2/notes/') || path.startsWith('/v2/files/') ? 'method_not_allowed' : 'not_found');
  },
};

/**
 * Security review 8.6.0 (H1): the raw request path (up to `?` or `#`) has no `.` or `..` segment (also percent-encoded),
 * no empty segment inside it (`//`) and no backslash, so the path the server routes is exactly the one the client sent.
 */
export function rawPathOk(raw: string): boolean {
  const end = raw.search(/[?#]/);
  const p = end < 0 ? raw : raw.slice(0, end);
  if (!p.startsWith('/') || p.includes('\\') || /%5c/i.test(p)) return false;
  const segs = p.split('/').slice(1);
  for (let i = 0; i < segs.length; i++) {
    const s = (segs[i] ?? '').replace(/%2e/gi, '.');
    if (s === '.' || s === '..') return false;
    if (s === '' && i < segs.length - 1) return false;
  }
  return true;
}

async function handle(service: Service, router: Router, req: IncomingMessage, res: ServerResponse, extra: Handler | undefined, oauth: OAuthStore): Promise<void> {
  // Security review 8.6.0 (H1): `new URL` folds `/v2/./tokens` or `/v3//me` into another path than the client named, so a
  // filter on the raw path (the Android app's Net.pathAllowed) could be passed by a path it never meant to allow.
  // Such paths are refused for every client.
  if (!rawPathOk(req.url ?? '/')) throw new HttpError(400, 'bad_path');
  const url = new URL(req.url ?? '/', 'http://local');
  const path = url.pathname;
  // The same normalised path as the routing below, so `/.well-known/../v2/notes` is not treated as public.
  cors(req, res, path);
  if (isSecure(req) && !selfTls) res.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  const method = req.method ?? 'GET';
  if (await oauthRoute(service, oauth, req, res, url, method)) return;

  if (path === '/mcp') return mcp(service, req, res, url, extra);
  const hit = router.match(method, path);
  if (hit && hit !== 'method') return router.run(service, req, res, url, hit.route, hit.params);
  if (path.startsWith('/v2/') || path.startsWith('/v3/')) {
    // A locked server and a server waiting for its setup say so, also for unknown routes.
    return router.run(service, req, res, url, UNKNOWN, []);
  }
  if (method === 'GET' && path.startsWith('/ext/') && serveExtFile(service, path, res)) return;
  if (extra && (await extra(req, res, null, url))) return;
  throw new HttpError(404, 'not_found');
}

/**
 * Page-part files of extensions from an extra directory (BSA_EXTRA_EXTENSIONS, development and tests; 6.9). Bundled
 * extensions are UI assets. Only .js and .css, never a document: frames are srcdoc, so nothing here can become a page
 * of this origin; opened directly a file still gets a sandbox CSP.
 */
function serveExtFile(service: Service, path: string, res: ServerResponse): boolean {
  const m = /^\/ext\/([a-z][a-z0-9-]{1,39})\/([a-z0-9][a-z0-9_-]{0,39}\.(js|css))$/.exec(path);
  if (!m || service.isLocked) return false;
  const entry = service.ext.catalog.get(m[1] ?? '');
  const file = m[2] ?? '';
  if (!entry || entry.bundled || !Object.hasOwn(entry.files, file)) return false;
  const body = Buffer.from(entry.files[file] ?? '', 'utf8');
  res.writeHead(200, {
    'content-type': m[3] === 'js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
  });
  res.end(body);
  return true;
}

/**
 * Claude (MCP): signed in with its key, counted as the device of that key and locked together with it; what the
 * client sent about its device does not count.
 */
async function mcp(service: Service, req: IncomingMessage, res: ServerResponse, url: URL, extra: Handler | undefined): Promise<void> {
  let session: Session;
  try {
    session = await signIn(service, req, res, '/mcp');
  } catch (e) {
    throw withResourceMetadata(e, req);
  }
  if (session.reserve) throw new HttpError(403, 'reserve_key');
  setRequestContext(req, { kind: 'claude', device: service.devices.deviceOf(session.tokenId) ?? deviceIdFor(session.tokenId), deviceLabel: 'Claude (MCP)' });
  await deviceGate(service, req, session.tokenId);
  if (extra && (await extra(req, res, session, url))) return;
  throw new HttpError(404, 'not_found');
}

/**
 * Cross-origin access. The web page, the Android app (native requests) and Claude (server to server) never need it,
 * so other sites get no CORS permission at all. The server's own address is echoed back; the public OAuth discovery
 * documents stay readable for any origin, as RFC 8414 expects. MCP programs that run in a browser (such as the MCP
 * Inspector) can be allowed on purpose: BSA_CORS_ORIGINS lists their exact origins, separated by commas (empty by
 * default). `path` is the normalised path the routing uses.
 */
function cors(req: IncomingMessage, res: ServerResponse, path: string): void {
  res.setHeader('vary', 'origin');
  const origin = req.headers.origin;
  let allow: string | null = null;
  if (path.startsWith('/.well-known/')) allow = '*';
  else if (typeof origin === 'string' && (origin === publicBase(req) || extraOrigins().includes(origin))) allow = origin;
  if (!allow) return;
  res.setHeader('access-control-allow-origin', allow);
  res.setHeader('access-control-allow-headers', 'authorization, content-type, x-device, x-device-label, x-device-secret, x-file-name, x-skill-folder, mcp-session-id, mcp-protocol-version, last-event-id');
  res.setHeader('access-control-allow-methods', 'GET, PUT, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('access-control-expose-headers', 'mcp-session-id, www-authenticate, retry-after, x-device-secret');
}

/** Extra origins from BSA_CORS_ORIGINS (exact `scheme://host[:port]`, no wildcard, `*` and `null` never count). */
function extraOrigins(): string[] {
  return (process.env.BSA_CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => /^https?:\/\/[^/\s*]+$/i.test(s));
}
