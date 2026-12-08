import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { rawPathOk } from '../src/http.js';
import { extBoot, type ExtBooted } from './support/ext-boot.js';

/**
 * Security review 8.6.0 (H1): `new URL` folds `.` segments and `//`, so `/v2/./tokens` reached `/v2/tokens` although a
 * filter on the raw path (the Android app's page filter) never allowed it. Every such path is refused, for all clients.
 */

describe('raw request paths', () => {
  test('dot, encoded dot, empty and backslash segments are refused; ordinary paths pass', () => {
    for (const bad of ['/v2/./tokens', '/v2/../v2/tokens', '/v3//me/finger', '/v2/%2e/health', '/v2/%2E%2e/x', '/v2/.', '//v2/health', '/v2\\tokens', '/v2/%5ctokens', 'v2/health', '*', 'http://x/v2/health']) {
      assert.equal(rawPathOk(bad), false, bad);
    }
    for (const good of ['/', '/v2/health', '/v3/me/', '/v2/notes/a.md', '/v2/notes/.obsidian%2Fx', '/v3/vaults/0123456789abcdef/notes?path=a/./b', '/assets/app.js', '/.well-known/oauth-authorization-server', '/v2/notes/x..y']) {
      assert.equal(rawPathOk(good), true, good);
    }
  });
});

describe('the server refuses them before routing', () => {
  let b: ExtBooted;
  before(async () => {
    b = await extBoot([]);
  });
  after(async () => {
    await b.close();
  });

  /** A request with the path exactly as written (fetch would normalise it first). */
  const raw = (method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<{ status: number; text: string }> =>
    new Promise((resolve, reject) => {
      const u = new URL(b.base);
      const r = request({ host: u.hostname, port: u.port, method, path, headers: { 'content-type': 'application/json', ...headers } }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (d: string) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }));
      });
      r.on('error', reject);
      r.end(body);
    });

  test('/v2/./health, /v3//me/finger, /v2/%2e/health: 400; /v2/health still answers', async () => {
    assert.equal((await raw('GET', '/v2/health')).status, 200);
    for (const p of ['/v2/./health', '/v3//me/finger', '/v2/%2e/health', '/v3/./me']) {
      const r = await raw('GET', p, { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device });
      assert.equal(r.status, 400, p);
      assert.match(r.text, /bad_path/);
    }
  });

  test('POST /v2/./tokens mints no key', async () => {
    const before = b.service.keys.keystore?.list().length;
    const r = await raw('POST', '/v2/./tokens', { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device }, JSON.stringify({ label: 'x' }));
    assert.equal(r.status, 400);
    assert.equal(b.service.keys.keystore?.list().length, before);
  });
});
