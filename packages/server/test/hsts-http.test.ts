import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';


const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

// Loopback is a trusted proxy once BSA_TRUST_PROXY=1, so x-forwarded-proto is believed.
before(() => {
  process.env.BSA_TRUST_PROXY = '1';
});

async function boot() {
  const dataDir = await mkdtemp(join(tmpdir(), 'bsa-hsts-'));
  const service = new Service({ dataDir });
  assert.ok(await service.initialize('Test'));
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}

test('HSTS header is set when the request arrives over HTTPS', async () => {
  const base = await boot();
  const res = await fetch(base + '/v2/health', { headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
});

test('no HSTS header over plain HTTP', async () => {
  const base = await boot();
  const res = await fetch(base + '/v2/health');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('strict-transport-security'), null);
});
