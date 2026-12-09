import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { uiHandler } from '../src/ui.js';

/**
 * 7.5.1: unknown addresses get a 404 instead of the app shell. Found in the nginx log of the installer test: scanners
 * asking for "/id_rsa" got 200 (the start page), which looked like a leak.
 */

async function serve(path: string, method = 'GET', headers: Record<string, string> = {}): Promise<{ handled: boolean; status: number | undefined; type: string | undefined; etag: string | undefined; csp: string | undefined }> {
  let status: number | undefined;
  let type: string | undefined;
  let etag: string | undefined;
  let csp: string | undefined;
  const res = {
    writeHead(s: number, h: Record<string, unknown>) {
      status = s;
      type = String(h['content-type'] ?? '');
      etag = h.etag === undefined ? undefined : String(h.etag);
      csp = h['content-security-policy'] === undefined ? undefined : String(h['content-security-policy']);
      return res;
    },
    end() {
      return res;
    },
  } as unknown as ServerResponse;
  const handled = await uiHandler()({ method, headers } as unknown as IncomingMessage, res, null as never, new URL(`http://x${path}`));
  return { handled, status, type, etag, csp };
}

test('the start page and the app addresses still get the app', async () => {
  for (const p of ['/', '/koppeln', '/bewerben', '/bewerben-status', '/einladung', '/open', '/new', '/daily', '/unique', '/new/']) {
    const r = await serve(p);
    assert.equal(r.handled, true, p);
    assert.equal(r.status, 200, p);
    assert.match(r.type ?? '', /text\/html/, p);
  }
});

test('unknown addresses are not answered with the app shell', async () => {
  for (const p of ['/id_rsa', '/console/', '/actuator/env', '/server-status', '/telescope/requests', '/about', '/wp-admin', '/.env', '/koppeln/x', '/newx']) {
    const r = await serve(p);
    assert.equal(r.handled, false, p);
  }
});

test('only GET and HEAD', async () => {
  assert.equal((await serve('/', 'POST')).handled, false);
  assert.equal((await serve('/', 'HEAD')).status, 200);
});

test('9.0.0: files carry an ETag; the same file asked again with it gets a 304, a different tag the file', async () => {
  const first = await serve('/');
  assert.match(first.etag ?? '', /^"[A-Za-z0-9_-]{27}"$/);
  const again = await serve('/', 'GET', { 'if-none-match': first.etag ?? '' });
  assert.equal(again.status, 304);
  assert.match(again.csp ?? '', /frame-ancestors 'none'/, 'review L1: the 304 keeps the security headers');
  const weak = await serve('/', 'GET', { 'if-none-match': `W/${first.etag ?? ''}` });
  assert.equal(weak.status, 304, 'weak form from a proxy with gzip');
  const other = await serve('/', 'GET', { 'if-none-match': '"alt"' });
  assert.equal(other.status, 200);
});
