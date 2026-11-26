import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
const D1 = 'a'.repeat(32);
const D2 = 'b'.repeat(32);

async function boot(dataDir?: string) {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), 'bsa-r-')));
  const service = new Service({ dataDir: dir });
  const first = await service.initialize('Test');
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (token: string, method: string, path: string, body?: unknown, device = D1) => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-device': device, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { dir, base, call, first, service };
}

test('a normal key can create and confirm a reserve key; the status follows', async () => {
  const { call, first } = await boot();
  const t = first!.token;
  assert.deepEqual((await call(t, 'GET', '/v2/reserve')).body, { confirmed: false, pending: false, renew: false, usedAt: null, emergencyReadyAt: null, emergencyEnabled: true });
  const made = await call(t, 'POST', '/v2/reserve');
  assert.equal(made.status, 201);
  assert.ok(String(made.body.token).length >= 40);
  assert.deepEqual((await call(t, 'GET', '/v2/reserve')).body, { confirmed: false, pending: true, renew: false, usedAt: null, emergencyReadyAt: null, emergencyEnabled: true });
  assert.equal((await call(t, 'POST', '/v2/reserve/confirm', { id: made.body.id })).status, 200);
  assert.deepEqual((await call(t, 'GET', '/v2/reserve')).body, { confirmed: true, pending: false, renew: false, usedAt: null, emergencyReadyAt: null, emergencyEnabled: true });
  assert.equal((await call(t, 'POST', '/v2/reserve/confirm', { id: 'gibtsnicht' })).status, 400);
});

test('a reserve key reaches neither notes, settings, licence, events nor Claude', async () => {
  const { call, first, base } = await boot();
  const r = (await call(first!.token, 'POST', '/v2/reserve')).body.token as string;
  // 6.4: writing, events, trash and restore of notes live on v3; the v2 paths stay in the list (refused before routing).
  const own = ((await call(first!.token, 'GET', '/v3/vaults')).body.vaults as { id: string; kind: string }[]).find((v) => v.kind === 'personal')!.id;
  const v3 = `/v3/vaults/${own}`;
  for (const [m, p] of [['GET', '/v2/notes'], ['GET', '/v2/changes?since=0'], ['PUT', '/v2/notes/a.md'], ['GET', '/v2/settings'], ['PUT', '/v2/settings'], ['GET', '/v2/license'], ['POST', '/v2/license/redeem'], ['GET', '/v2/events'], ['GET', '/v2/trash'], ['POST', '/v2/tokens'], ['POST', '/v2/restore'],
    ['GET', '/v3/vaults'], ['GET', `${v3}/notes`], ['PUT', `${v3}/notes`], ['GET', `${v3}/events`], ['GET', `${v3}/trash`], ['POST', `${v3}/restore`]] as const) {
    const x = await call(r, m, p, m === 'GET' ? undefined : {}, D2);
    assert.equal(x.status, 403, `${m} ${p}`);
    assert.equal(x.body.error, 'reserve_key');
  }
  const mcp = await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${r}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(mcp.status, 403);
  assert.equal((await call(r, 'POST', '/v2/operator', { accepted: true }, D2)).status, 403);
});

test('a reserve key is never registered as a device', async () => {
  const { call, first, service } = await boot();
  await call(first!.token, 'GET', '/v2/notes'); // device D1 is registered
  const r = (await call(first!.token, 'POST', '/v2/reserve')).body.token as string;
  const before = service.devices.devices().length;
  assert.equal((await call(r, 'GET', '/v2/tokens', undefined, D2)).status, 200);
  assert.equal((await call(r, 'POST', '/v2/pairings', {}, D2)).status, 201);
  assert.equal(service.devices.devices().length, before);
  assert.ok(!service.devices.devices().some((d) => d.id === D2));
});

test('a reserve key can list and block normal keys, but not reserve keys, and never the last normal key', async () => {
  const { call, first } = await boot();
  const t = first!.token;
  const second = (await call(t, 'POST', '/v2/tokens', { label: 'Handy' })).body;
  const res = await call(t, 'POST', '/v2/reserve');
  const r = res.body.token as string;
  const list = (await call(r, 'GET', '/v2/tokens')).body.tokens as { id: string; label: string }[];
  assert.ok(list.some((k) => k.label === 'Handy'));
  assert.ok(!list.some((k) => k.label === 'Reserveschlüssel'), 'reserve keys stay out of the key list');
  assert.equal((await call(r, 'DELETE', `/v2/tokens/${res.body.id}`)).body.error, 'cannot_revoke_current');
  const other = (await call(t, 'POST', '/v2/reserve')).body; // replaces the unconfirmed one
  assert.equal((await call(t, 'DELETE', `/v2/tokens/${other.id}`)).body.error, 'reserve_key');
  assert.equal((await call(other.token, 'DELETE', `/v2/tokens/${second.id}`)).status, 200);
  const firstId = list.find((k) => k.label !== 'Handy')!.id;
  const last = await call(other.token, 'DELETE', `/v2/tokens/${firstId}`);
  assert.equal(last.status, 400);
  assert.equal(last.body.error, 'cannot_revoke_last');
  assert.equal((await call(t, 'GET', '/v2/notes')).status, 200, 'the last normal key still works');
});

test('creating a reserve key is not a use of it', async () => {
  const { call, first } = await boot();
  const t = first!.token;
  await call(t, 'POST', '/v2/reserve');
  assert.equal((await call(t, 'GET', '/v2/reserve')).body.usedAt, null);
});

test('the first use of a fresh reserve key on the running server is recorded too', async () => {
  const a = await boot();
  const t = a.first!.token;
  const r = (await a.call(t, 'POST', '/v2/reserve')).body;
  await a.call(t, 'POST', '/v2/reserve/confirm', { id: r.id });
  assert.equal((await a.call(r.token, 'GET', '/v2/tokens')).status, 200);
  assert.ok((await a.call(t, 'GET', '/v2/reserve')).body.usedAt, 'no restart in between');
});

test('a used reserve key shows a notice; renewing and confirming replaces the old one', async () => {
  const a = await boot();
  const t = a.first!.token;
  const first = (await a.call(t, 'POST', '/v2/reserve')).body;
  await a.call(t, 'POST', '/v2/reserve/confirm', { id: first.id });
  const b = await boot(a.dir); // restart: the reserve key must be checked against the key file
  const used = await b.call(first.token, 'GET', '/v2/tokens');
  assert.equal(used.status, 200, 'the reserve key opens the restarted server');
  const notice = (await b.call(t, 'GET', '/v2/reserve')).body;
  assert.ok(notice.usedAt, 'the owner sees that it was used');
  const fresh = (await b.call(first.token, 'POST', '/v2/reserve')).body;
  assert.notEqual(fresh.token, first.token);
  assert.deepEqual((await b.call(t, 'GET', '/v2/reserve')).body.pending, true);
  assert.equal((await b.call(first.token, 'POST', '/v2/reserve/confirm', { id: fresh.id })).status, 200);
  assert.equal((await b.call(first.token, 'GET', '/v2/tokens')).status, 401, 'the used reserve key is gone after the new one was confirmed');
  const after = (await b.call(t, 'GET', '/v2/reserve')).body;
  assert.ok(after.usedAt, 'a reserve key confirming the new key does not clear the notice');
  assert.equal(after.confirmed, true);
  assert.equal((await b.call(fresh.token, 'GET', '/v2/tokens')).status, 200);
  assert.ok((await b.call(t, 'GET', '/v2/reserve')).body.usedAt, 'using the new key is a use again');
});

test('the owner can acknowledge the notice without renewing', async () => {
  const a = await boot();
  const t = a.first!.token;
  const r = (await a.call(t, 'POST', '/v2/reserve')).body;
  await a.call(t, 'POST', '/v2/reserve/confirm', { id: r.id });
  const b = await boot(a.dir);
  await b.call(r.token, 'GET', '/v2/tokens');
  assert.ok((await b.call(t, 'GET', '/v2/reserve')).body.usedAt);
  assert.equal((await b.call(r.token, 'POST', '/v2/reserve/dismiss')).status, 403, 'a reserve key cannot clear its own trace');
  assert.equal((await b.call(t, 'POST', '/v2/reserve/dismiss')).status, 200);
  assert.equal((await b.call(t, 'GET', '/v2/reserve')).body.usedAt, null);
});

test('with a reserve key a new device can be paired and then reads the notes', async () => {
  const a = await boot();
  const t = a.first!.token;
  // 6.4: written over v3; the new device below still reads over v2 like an old app.
  const own = ((await a.call(t, 'GET', '/v3/vaults')).body.vaults as { id: string; kind: string }[]).find((v) => v.kind === 'personal')!.id;
  assert.equal((await a.call(t, 'PUT', `/v3/vaults/${own}/notes`, { path: 'x.md', content: 'geheim', baseRev: null })).status, 200);
  const r = (await a.call(t, 'POST', '/v2/reserve')).body.token as string;
  const code = (await a.call(r, 'POST', '/v2/pairings', {})).body.code as string;
  const paired = await fetch(`${a.base}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, label: 'Neu' }) });
  assert.equal(paired.status, 201);
  const fresh = ((await paired.json()) as { token: string }).token;
  // The lost key is blocked with the reserve key, which frees the one free licence place for the new device.
  const lost = ((await a.call(r, 'GET', '/v2/tokens')).body.tokens as { id: string; label: string }[]).find((k) => k.label === 'Test')!;
  assert.equal((await a.call(r, 'DELETE', `/v2/tokens/${lost.id}`)).status, 200);
  assert.equal((await a.call(fresh, 'GET', '/v2/notes/x.md', undefined, D2)).body.content, 'geheim');
});

test('a reserve key replaced before confirmation leaves only one waiting key', async () => {
  const { call, first, service } = await boot();
  await call(first!.token, 'POST', '/v2/reserve');
  await call(first!.token, 'POST', '/v2/reserve');
  await call(first!.token, 'POST', '/v2/reserve');
  assert.equal(service.tokens().filter((k) => k.reserve).length, 1);
});

test('a reserve key cannot wipe the notice that it was used', async () => {
  const a = await boot();
  const t = a.first!.token;
  const r = (await a.call(t, 'POST', '/v2/reserve')).body;
  await a.call(t, 'POST', '/v2/reserve/confirm', { id: r.id });
  await a.call(r.token, 'GET', '/v2/tokens');
  const fresh = (await a.call(r.token, 'POST', '/v2/reserve')).body;
  await a.call(r.token, 'POST', '/v2/reserve/confirm', { id: fresh.id });
  assert.ok((await a.call(t, 'GET', '/v2/reserve')).body.usedAt, 'only a normal key may clear it');
  assert.equal((await a.call(t, 'POST', '/v2/reserve/dismiss')).status, 200);
});
