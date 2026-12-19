import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODULE_IDS } from '@backsaide/core';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';

/**
 * 9.1.19 (owner, 19.12.2026): no "what is the server for" question after a fresh setup; every module is on at once so
 * the server shows what it can. An existing choice is never overwritten.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-mod-')) });
  const setup = await service.initializeForSetup();
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const r = await fetch(`${base}/v2/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: setup?.setupCode }) });
  assert.equal(r.status, 201);
  return service;
}

test('a fresh setup turns every module on and asks nothing', async () => {
  const service = await boot();
  assert.equal(service.users.modulesPending(), false);
  const on = service.users.modulesFor(service.users.owner().id);
  assert.deepEqual(MODULE_IDS.filter((id) => !on[id]), []);
});

test('an existing choice stays as it is', async () => {
  const service = await boot();
  await service.users.setServerModules({ chat: false }, { chosen: true });
  await service.users.enableAllModules();
  assert.equal(service.users.serverModules().chat, false);
});
