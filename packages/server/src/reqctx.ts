import type { IncomingMessage } from 'node:http';
import type { DeviceKind } from './devices/registry.js';
import type { ServerRole } from './users/directory.js';

/**
 * What the server itself decided about a request. It lives beside the request, never in its headers, so nothing a
 * client sends can be mistaken for it. The device headers a client sends are read once into it (see the auth step in
 * api/rest/router.ts) and only where they are allowed to count.
 *
 * Two parts: the device part (kind, device, label), filled in step by step while the device is registered, and
 * from 6.0 the `auth` part: who is calling (user, key, kind of client), built once by the sign-in middleware and frozen.
 * Every rights check reads `auth`; nothing changes it afterwards.
 */
export interface AuthContext {
  readonly userId: string;
  readonly userName: string;
  readonly role: ServerRole;
  /** Id of the access key (the device in the directory). */
  readonly keyId: string;
  readonly kind: 'browser' | 'app' | 'claude';
  /** A reserve key: may only open the server and manage keys. */
  readonly reserve: boolean;
  /** A Claude (MCP) key: its own rules cut down the user's rights everywhere. */
  readonly claude: boolean;
}

export interface RequestContext {
  /** The kind of client: decided from the way the request came in (cookie, bearer key, /mcp). */
  kind: DeviceKind;
  /** Device id: from the cookie (browser), the key (Claude) or the client's X-Device header (apps). */
  device?: string;
  /** Raw device label as sent by an app, or the fixed label of the browser and Claude. */
  deviceLabel?: string;
  /** The device secret an app sent (X-Device-Secret), proof of its second-factor approval. */
  deviceSecret?: string;
  /** Installation proof of an app (X-Device-Proof, 6.4): lets a device move to another key. */
  deviceProof?: string;
  /** Set once by the sign-in middleware (frozen). */
  readonly auth?: AuthContext;
}

const contexts = new WeakMap<IncomingMessage, RequestContext>();

export function setRequestContext(req: IncomingMessage, ctx: RequestContext): RequestContext {
  const before = contexts.get(req)?.auth;
  const { auth: _ignored, ...rest } = ctx;
  void _ignored;
  const next: RequestContext = rest;
  // The caller's identity, once set, survives every later step of the same request and cannot be replaced.
  if (before) fix(next, before);
  contexts.set(req, next);
  return next;
}

/** The context of a request; a request that never went through the auth step counts as a plain app without device. */
export function requestContext(req: IncomingMessage): RequestContext {
  return contexts.get(req) ?? setRequestContext(req, { kind: 'app' });
}

/** Sets who is calling; only once per request, the object is frozen. */
export function setAuth(req: IncomingMessage, auth: AuthContext): AuthContext {
  const ctx = requestContext(req);
  if (ctx.auth) throw new Error('auth context is already set');
  const frozen = Object.freeze({ ...auth });
  fix(ctx, frozen);
  return frozen;
}

function fix(ctx: RequestContext, auth: AuthContext): void {
  Object.defineProperty(ctx, 'auth', { value: auth, writable: false, enumerable: true, configurable: false });
}

export function authOf(req: IncomingMessage): AuthContext | null {
  return contexts.get(req)?.auth ?? null;
}
