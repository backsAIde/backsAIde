import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';
import { createUpdateControl } from '../src/update/control.js';

const pub = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot(enabled: boolean, calls: { check: number; apply: number; restart: number }) {
  const dataDir = await mkdtemp(join(tmpdir(), 'bsa-uh-'));
  const service = new Service({ dataDir });
  const first = await service.initialize('Test');
  assert.ok(first);
  const updater = createUpdateControl({
    current: '2.6.0',
    publicKeyPem: pub,
    programFile: join(dataDir, 'p.cjs'),
    stateDir: join(dataDir, 'meta'),
    enabled,
    restartsItself: true,
    restart: () => void calls.restart++,
    check: async () => {
      calls.check++;
      return { version: '2.7.0', manifestUrl: 'https://github.com/m', programUrl: 'https://github.com/p' };
    },
    apply: async () => {
      calls.apply++;
      return '2.7.0';
    },
  });
  const srv = createHttpServer(service, undefined, undefined, updater);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const headers = { authorization: `Bearer ${first.token}`, 'x-device': 'a'.repeat(32), 'x-device-label': 'Test' };
  return { base, headers };
}

test('status asks only once a day, apply needs a key, and an update can be turned off', async () => {
  const calls = { check: 0, apply: 0, restart: 0 };
  const { base, headers } = await boot(true, calls);
  assert.equal((await fetch(`${base}/v2/update`)).status, 401);
  assert.equal((await fetch(`${base}/v2/update/apply`, { method: 'POST' })).status, 401);
  const s1 = (await (await fetch(`${base}/v2/update`, { headers })).json()) as { available: string; enabled: boolean };
  await fetch(`${base}/v2/update`, { headers });
  assert.equal(s1.available, '2.7.0');
  assert.equal(calls.check, 1);
  const r = await fetch(`${base}/v2/update/apply`, { method: 'POST', headers });
  assert.equal(r.status, 200);
  assert.equal(((await r.json()) as { version: string }).version, '2.7.0');
  assert.equal(calls.apply, 1);

  const off = { check: 0, apply: 0, restart: 0 };
  const b = await boot(false, off);
  const st = (await (await fetch(`${b.base}/v2/update`, { headers: b.headers })).json()) as { enabled: boolean; available: unknown };
  assert.equal(st.enabled, false);
  assert.equal(st.available, null);
  assert.equal(off.check, 0);
  assert.equal((await fetch(`${b.base}/v2/update/apply`, { method: 'POST', headers: b.headers })).status, 400);
  assert.equal(off.apply, 0);
});
