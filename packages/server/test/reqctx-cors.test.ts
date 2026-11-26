import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingHttpHeaders } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { requestContext, type RequestContext } from '../src/reqctx.js';
import { Service } from '../src/service.js';

const D1 = 'a'.repeat(32);
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

/** A server whose /mcp handler only records what it was handed. */
async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-rc-')) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const seen: { headers: IncomingHttpHeaders; ctx: RequestContext }[] = [];
  const srv = createHttpServer(service, async (req, res, session, url) => {
    if (url.pathname !== '/mcp' || !session) return false;
    seen.push({ headers: { ...req.headers }, ctx: { ...requestContext(req) } });
    res.writeHead(204).end();
    return true;
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { service, token: first.token, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, seen };
}

test('internal request state lives beside the request, never in its headers', async () => {
  const { service, token, base, seen } = await boot();
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'x-device': D1, 'x-device-label': 'Gefälscht', 'x-bsa-kind': 'browser', 'x-bsa-locked': '0' },
    body: '{}',
  });
  assert.equal(res.status, 204);
  const got = seen[0];
  assert.ok(got);
  // The server's own decision: Claude, as the device of its key.
  const first = service.tokens()[0];
  assert.ok(first);
  assert.equal(got.ctx.kind, 'claude');
  assert.equal(got.ctx.device, service.devices.deviceOf(first.id));
  assert.notEqual(got.ctx.device, D1, 'the device the client named does not count for Claude');
  assert.equal(got.ctx.deviceLabel, 'Claude (MCP)');
  // The headers are exactly what the client sent: the server wrote nothing into them.
  assert.equal(got.headers['x-bsa-kind'], 'browser');
  assert.equal(got.headers['x-bsa-locked'], '0');
  assert.equal(got.headers['x-device'], D1);
  assert.equal(got.headers['x-device-label'], 'Gefälscht');
});

test('an app with a forged kind header still counts as an app', async () => {
  const { service, token, base } = await boot();
  const res = await fetch(`${base}/v2/notes`, { headers: { authorization: `Bearer ${token}`, 'x-device': D1, 'x-device-label': 'Handy', 'x-bsa-kind': 'browser' } });
  assert.equal(res.status, 200);
  const dev = service.devices.devices().find((d) => d.id === D1);
  assert.equal(dev?.kind, 'app');
  assert.equal(dev?.label, 'Handy');
});

test('CORS allows only the server itself; the OAuth discovery stays public', async () => {
  const { token, base } = await boot();
  const h = { authorization: `Bearer ${token}`, 'x-device': D1 };
  const evil = await fetch(`${base}/v2/notes`, { headers: { ...h, origin: 'https://evil.example' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null, 'a foreign site gets no permission');
  const pre = await fetch(`${base}/v2/notes`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
  assert.equal(pre.headers.get('access-control-allow-headers'), null);
  const own = await fetch(`${base}/v2/notes`, { headers: { ...h, origin: base } });
  assert.equal(own.status, 200);
  assert.equal(own.headers.get('access-control-allow-origin'), base);
  assert.match(own.headers.get('vary') ?? '', /origin/i);
  const meta = await fetch(`${base}/.well-known/oauth-authorization-server`, { headers: { origin: 'https://claude.ai' } });
  assert.equal(meta.headers.get('access-control-allow-origin'), '*');
  // Without any Origin (the app, Claude's servers, curl) nothing changes.
  assert.equal((await fetch(`${base}/v2/notes`, { headers: h })).status, 200);
});
