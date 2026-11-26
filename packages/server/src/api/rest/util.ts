import type { IncomingMessage, ServerResponse } from 'node:http';
import { VaultError } from '../../vault/vault.js';
import { VaultError6 } from '../../app/vaults.js';
import { DeviceLimitError, deviceLimitText } from '../../app/users.js';
import { requestContext } from '../../reqctx.js';

/** Small helpers of the REST layer: errors, bodies, cookies. */

export const MAX_BODY = 6 * 1024 * 1024;

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
    readonly headers: Record<string, string> = {},
  ) {
    super(code);
  }
}

export function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

export function sendError(res: ServerResponse, e: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (e instanceof HttpError) {
    for (const [k, v] of Object.entries(e.headers)) res.setHeader(k, v);
    if (typeof e.extra.retryAfter === 'number' && e.extra.retryAfter > 0) res.setHeader('retry-after', String(e.extra.retryAfter));
    return json(res, e.status, { error: e.code, ...e.extra });
  }
  if (e instanceof VaultError6) {
    const status = { not_found: 404, forbidden: 403, exists: 409, invalid: 400, last_owner: 409 }[e.code];
    return json(res, status, { error: e.code });
  }
  if (e instanceof VaultError) return json(res, 400, { error: 'invalid', message: e.message });
  if (e instanceof DeviceLimitError) return json(res, 409, { error: 'device_limit', limit: e.limit, message: deviceLimitText(e.limit) });
  console.error('internal error', e instanceof Error ? e.message : 'unknown');
  json(res, 500, { error: 'internal' });
}

export function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

export function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return undefined;
}

export function decodeLabel(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function decodePart(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, 'bad_path');
  }
}

export function readBytes(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new HttpError(413, 'too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    // Review 7.2 (H2): a connection cut before the end (or destroyed without an error) settles the promise too, so the
    // caller's `finally` always runs.
    req.on('close', () => {
      if (!req.complete) reject(new HttpError(400, 'aborted'));
    });
  });
}

/** The request says it carries JSON (`Content-Type: application/json`, parameters ignored). */
export function jsonBody(req: IncomingMessage): boolean {
  return String(req.headers['content-type'] ?? '').toLowerCase().split(';')[0]?.trim() === 'application/json';
}

export function readJson(req: IncomingMessage): Promise<unknown> {
  // From the browser only real JSON requests (review 6.1, IR-5): a form or a text/plain "simple request" of another
  // page cannot carry a JSON body here, whatever the cookie.
  if (requestContext(req).kind === 'browser' && !jsonBody(req)) return Promise.reject(new HttpError(415, 'json_required'));
  // Small bodies: whoever stops sending for 30 seconds is cut off (the long request limit is for backups only).
  req.setTimeout(30_000, () => req.destroy());
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'too_large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      req.setTimeout(0);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'bad_json'));
      }
    });
    req.on('error', reject);
  });
}

/** An optional JSON body (older pages and apps send none): the parsed body, or an empty object. */
export function readOptionalJson(req: IncomingMessage): Promise<unknown> {
  const len = req.headers['content-length'];
  if (len === '0' || (len === undefined && req.headers['transfer-encoding'] === undefined)) return Promise.resolve({});
  return readJson(req);
}

/** A JSON object body (400 otherwise). */
export async function readObject(req: IncomingMessage): Promise<Record<string, unknown>> {
  const b = await readJson(req);
  if (!isObj(b)) throw new HttpError(400, 'bad_request');
  return b;
}

export function str(b: Record<string, unknown>, key: string, max = 300): string {
  const v = b[key];
  if (typeof v !== 'string' || v === '' || v.length > max) throw new HttpError(400, 'bad_request', { field: key });
  return v;
}

/** `baseRev` as clients send it: a whole number, or null for "the note must not exist yet". */
export function baseRev(v: unknown): number | null {
  if (v === null) return null;
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return v;
  throw new HttpError(400, 'bad_base_rev');
}
