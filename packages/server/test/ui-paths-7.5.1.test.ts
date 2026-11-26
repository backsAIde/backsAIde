import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { uiHandler } from '../src/ui.js';

/**
 * 7.5.1: unknown addresses get a 404 instead of the app shell. Found in the nginx log of the installer test: scanners
 * asking for "/id_rsa" got 200 (the start page), which looked like a leak.
 */

async function serve(path: string, method = 'GET'): Promise<{ handled: boolean; status: number | undefined; type: string | undefined }> {
  let status: number | undefined;
  let type: string | undefined;
  const res = {
    writeHead(s: number, h: Record<string, unknown>) {
      status = s;
      type = String(h['content-type'] ?? '');
      return res;
    },
    end() {
      return res;
    },
  } as unknown as ServerResponse;
  const handled = await uiHandler()({ method } as IncomingMessage, res, null as never, new URL(`http://x${path}`));
  return { handled, status, type };
}

test('the start page and the app addresses still get the app', async () => {
  for (const p of ['/', '/koppeln', '/bewerben', '/bewerben-status', '/open', '/new', '/daily', '/unique', '/new/']) {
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
