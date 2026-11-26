import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MAX_MEMBERS } from '@backsaide/core';
import { CryptoError, decrypt, encrypt, newDataKey } from '../src/crypto/envelope.js';
import { DeviceRegistry, migrateLicenseState } from '../src/devices/registry.js';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { DeviceLimitError, MAX_DEVICES_PER_MEMBER, MemberLimitError } from '../src/app/users.js';
import { Service } from '../src/service.js';

/**
 * 7.0 open source: the licence system is gone. A data folder of 6.9 whose trial was over (6.9 refused every write with
 * 402) starts and works, the old licence routes answer old apps, and the member limit (default 10, set by an admin)
 * holds on every way a person is made.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/v6.9.0/', import.meta.url));
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

interface Fixture {
  publicKeyPem: string;
  serverId: string;
  ownerVault: string;
  tokens: Record<'owner' | 'phone' | 'claude' | 'member', string>;
  keyIds: Record<'owner' | 'phone' | 'claude' | 'member', string>;
  devices: Record<'owner' | 'phone' | 'claude' | 'member', string>;
}

async function start(service: Service): Promise<string> {
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}

const request = async (base: string, headers: Record<string, string>, method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  let parsed: Record<string, any> = {};
  try {
    parsed = JSON.parse(text) as Record<string, any>;
  } catch {
    /* not JSON */
  }
  return { status: res.status, body: parsed };
};

test('a 6.9 data folder with an expired licence state starts under 7.0, keeps everything and may write again', async () => {
  const fx = JSON.parse(await readFile(join(FIXTURE, 'fixture.json'), 'utf8')) as Fixture;
  const dataDir = join(await mkdtemp(join(tmpdir(), 'bsa-69-')), 'data');
  await cp(join(FIXTURE, 'data'), dataDir, { recursive: true });
  const before = await readFile(join(dataDir, 'license.bin'));
  const service = new Service({ dataDir });
  assert.equal(await service.initialize('x'), null, 'an existing server, no new setup');
  const base = await start(service);
  const owner = { authorization: `Bearer ${fx.tokens.owner}`, 'x-device': fx.devices.owner };
  // The note of 6.9 is there and the server writes again (6.9 answered 402 trial_expired here).
  assert.equal((await request(base, owner, 'GET', '/v2/notes/Willkommen.md')).body.content, '# Willkommen\n\nNotiz aus 6.9.\n');
  const put = await request(base, owner, 'PUT', `/v3/vaults/${fx.ownerVault}/notes`, { path: 'Neu in 7.0.md', content: 'geht wieder', baseRev: null });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal((await request(base, owner, 'POST', '/v2/tokens', { label: 'neues Handy' })).status, 201);
  // Same server id, same devices (the registry reads the licence file of 6.9 as it is).
  assert.equal(service.devices.serverId, fx.serverId);
  const ids = service.devices.devices().map((d) => d.id);
  for (const d of Object.values(fx.devices)) assert.ok(ids.includes(d), `device ${d} kept`);
  assert.equal(service.users.users().length, 2);
  // The phone of 6.9 and Claude work as before.
  assert.equal((await request(base, { authorization: `Bearer ${fx.tokens.phone}`, 'x-device': fx.devices.phone }, 'GET', '/v3/me')).status, 200);
  const rpc = await request(base, { authorization: `Bearer ${fx.tokens.claude}` }, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  assert.ok((rpc.body.result.tools as { name: string }[]).some((t) => t.name === 'write_note'));
  // An old app of 6.x still asks for the licence: it gets the shape it knows, with nothing locked.
  const lic = await request(base, owner, 'GET', '/v2/license');
  assert.equal(lic.status, 200);
  assert.deepEqual([lic.body.server.state, lic.body.server.ackStart, lic.body.server.ackExpiry, lic.body.server.seats, lic.body.device.state], ['licensed', true, true, null, 'licensed']);
  assert.equal(lic.body.serverId, fx.serverId);
  // The licence file is still there (rewritten with the same fields), and a restart works.
  assert.ok((await readFile(join(dataDir, 'license.bin'))).length >= before.length - 64);
  const again = new Service({ dataDir });
  await again.initialize('x');
  const base2 = await start(again);
  assert.equal((await request(base2, owner, 'GET', '/v2/notes/Neu%20in%207.0.md')).body.content, 'geht wieder');
  assert.equal(again.devices.serverId, fx.serverId);
});

test('the device registry keeps every field of an old licence state and reads it unchanged', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-reg-'));
  const path = join(dir, 'license.bin');
  const key = newDataKey();
  const AAD = Buffer.from('backsaide:license:v1');
  const old = {
    v: 1, serverId: '0123456789abcdef', devices: [{ id: 'a'.repeat(32), label: 'Handy', firstSeen: 1, owner: 'k1', kind: 'app' }], slots: 0,
    usedCodes: ['deadbeef'], clock: 5, seq: 7, startedAt: 1, licensed: false, seats: 3, ackStart: 2, ackExpiry: 3,
  };
  await writeFile(path, encrypt(key, Buffer.from(JSON.stringify(old)), AAD));
  const reg = await DeviceRegistry.open(path, key);
  assert.equal(reg.serverId, '0123-4567-89AB-CDEF');
  assert.equal(reg.deviceOf('k1'), 'a'.repeat(32));
  await reg.touch('b'.repeat(32), 'Zweites', 'k2', 'app');
  const raw = JSON.parse(decrypt(key, await readFile(path), AAD).toString('utf8')) as Record<string, unknown>;
  for (const k of ['startedAt', 'licensed', 'seats', 'ackStart', 'ackExpiry', 'usedCodes']) assert.deepEqual(raw[k], (old as Record<string, unknown>)[k], k);
  assert.equal((raw.devices as unknown[]).length, 2);
  // The copy in meta/ was written too, so a deleted main file is repaired.
  const copy = JSON.parse(decrypt(key, await readFile(join(dir, 'meta', 'license.copy')), AAD).toString('utf8')) as { seq: number };
  assert.equal(copy.seq, raw.seq);
  await assert.rejects(reg.touch('nope', 'x'), CryptoError);
  // Two damaged files stop the start instead of starting over with a new server id.
  await writeFile(path, 'kaputt');
  await writeFile(join(dir, 'meta', 'license.copy'), 'kaputt');
  await assert.rejects(DeviceRegistry.open(path, key), CryptoError);
});

test('emergency codes no longer depend on the rights holder: signed codes of 6.9 are refused, used ids are kept for good', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-reg-'));
  const key = newDataKey();
  const reg = await DeviceRegistry.open(join(dir, 'license.bin'), key);
  assert.equal(await reg.spendCode('e:1'), true);
  assert.equal(await reg.spendCode('e:1'), false, 'once');
  assert.equal((await DeviceRegistry.open(join(dir, 'license.bin'), key)).codeUsed('e:1'), true, 'kept after a restart');
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-em7-')) });
  assert.ok(await service.initialize('Laptop'));
  const base = await start(service);
  // A code in the format of 6.9 ("BSA-…", signed by the rights holder) is refused without looking at its signature.
  const old = await request(base, {}, 'POST', '/v2/emergency', { code: `BSA-${'ABCDE-'.repeat(24)}ABCDE` });
  assert.equal(old.status, 400);
  assert.equal(old.body.error, 'code_vendor');
  assert.equal(service.reserveStatus().emergencyReadyAt, null);
});

test('member limit: 10 people by default; the admin changes it in the backend; every way to make a person checks it', async () => {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-ml-')) });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const base = await start(service);
  assert.equal(DEFAULT_MAX_MEMBERS, 10);
  assert.equal(service.users.maxMembers(), 10);
  // The owner counts: 9 more people fit, made at the same moment (the check sits inside the one serialised change).
  const made = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => service.users.create(`Person ${i}`, 'member')));
  assert.equal(made.filter((r) => r.status === 'fulfilled').length, 9);
  assert.ok(made.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason instanceof MemberLimitError));
  assert.equal(service.users.users().length, 10);
  // Over HTTP (the admin page): a clear German message, nothing made (no user, no vault).
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: first.token }) });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const browser = { cookie, origin: base };
  const vaults = service.vaults.dir.vaults.length;
  const refused = await request(base, browser, 'POST', '/v3/users', { name: 'Elf' });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, 'member_limit');
  assert.equal(refused.body.limit, 10);
  assert.match(String(refused.body.message), /Höchstmaß/);
  assert.equal(service.users.users().length, 10);
  assert.equal(service.vaults.dir.vaults.length, vaults);
  assert.equal((await request(base, browser, 'GET', '/v3/users')).body.maxMembers, 10);
  // Validated in the backend.
  for (const bad of [0, 201, 1.5, '12', null]) assert.equal((await request(base, browser, 'PUT', '/v3/admin/members', { maxMembers: bad })).status, 400, String(bad));
  // Only an admin in the browser; an app key or a Claude key cannot change it.
  assert.equal((await request(base, { authorization: `Bearer ${first.token}` }, 'PUT', '/v3/admin/members', { maxMembers: 50 })).status, 403);
  const claude = await service.addToken('Claude', { mcp: true });
  assert.equal((await request(base, { authorization: `Bearer ${claude.token}` }, 'PUT', '/v3/admin/members', { maxMembers: 50 })).status, 403);
  const raised = await request(base, browser, 'PUT', '/v3/admin/members', { maxMembers: 11 });
  assert.equal(raised.status, 200);
  assert.equal(raised.body.maxMembers, 11);
  assert.equal((await request(base, browser, 'POST', '/v3/users', { name: 'Elf' })).status, 201);
  assert.equal((await request(base, browser, 'POST', '/v3/users', { name: 'Zwölf' })).status, 409);
  // Lowering it removes nobody; it only stops new people.
  assert.equal((await request(base, browser, 'PUT', '/v3/admin/members', { maxMembers: 3 })).status, 200);
  assert.equal(service.users.users().length, 11);
  await assert.rejects(service.createUser('Dreizehn', 'member'), MemberLimitError);
  // Stored server-side: a restart keeps it.
  const again = new Service({ dataDir: service.dataDir });
  await again.initialize('x');
  assert.ok(await again.authenticate(first.token, 't'));
  assert.equal(again.users.maxMembers(), 3);
  // Pairing and new keys make devices, never people: they are not limited and do not get past the limit.
  assert.equal((await request(base, { authorization: `Bearer ${first.token}` }, 'POST', '/v2/pairings', {})).status, 201);
  assert.equal(service.users.users().length, 11);
});

test('the move from 5.x writes the licence fields of 3.0 and 4.0 as 6.9 did, so going back to 6.9 keeps paid places', () => {
  const before30: Record<string, unknown> = { v: 1, serverId: '0123456789abcdef', devices: [{ id: 'a'.repeat(32), label: 'Browser' }], slots: 3, usedCodes: [], clock: 42 };
  const changes = migrateLicenseState(before30, 1000);
  assert.equal(before30.startedAt, 1000);
  assert.equal(before30.licensed, true, 'paid places before 3.0');
  assert.equal(before30.unlimited, true, 'a licence without seat number before 4.0');
  assert.equal((before30.devices as { kind: string }[])[0]?.kind, 'browser');
  assert.equal(changes.length, 3);
  const trial: Record<string, unknown> = { v: 1, serverId: '0123456789abcdef', devices: [], slots: 0, usedCodes: [], clock: 5000 };
  migrateLicenseState(trial, 1000);
  assert.deepEqual([trial.startedAt, trial.licensed, trial.unlimited], [5000, undefined, undefined]);
  // A state of 3.0 or later is left as it is.
  const later: Record<string, unknown> = { v: 1, serverId: '0123456789abcdef', devices: [], slots: 0, usedCodes: [], clock: 1, startedAt: 7, licensed: true, seats: 10 };
  assert.deepEqual(migrateLicenseState(later, 1000), []);
});

test('key limit: a member gets at most 30 keys, also with parallel requests; pairing and Claude say so; admins have no limit', async () => {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-dl-')) });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const base = await start(service);
  assert.equal(MAX_DEVICES_PER_MEMBER, 30);
  const member = await service.users.create('Erika', 'member');
  // The second factor of members has its own tests (mfa.test.ts); here only the key limit counts.
  service.mfaSetupPending = async () => false;
  // A pairing code made while there is still room (its use is refused later).
  const late = await service.pairings.create(member.id);
  // 40 keys at the same moment: exactly 30 are made, the rest is refused (the check and the new device do not interleave).
  const made = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => service.addToken(`Gerät ${i}`, { userId: member.id })));
  assert.equal(made.filter((r) => r.status === 'fulfilled').length, 30);
  assert.ok(made.filter((r) => r.status === 'rejected').every((r) => (r as PromiseRejectedResult).reason instanceof DeviceLimitError));
  assert.equal(service.users.devicesOf(member.id).length, 30);
  const own = (made.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<{ id: string; token: string }>).value;
  const app = { authorization: `Bearer ${own.token}` };
  // Over HTTP: 409 with the German text, for a new key and for a new pairing code.
  const key = await request(base, app, 'POST', '/v2/tokens', { label: 'Noch eins' });
  assert.equal(key.status, 409, JSON.stringify(key.body));
  assert.equal(key.body.error, 'device_limit');
  assert.equal(key.body.limit, 30);
  assert.match(String(key.body.message), /Sperre/);
  const code = await request(base, app, 'POST', '/v2/pairings', {});
  assert.equal(code.status, 409);
  assert.equal(code.body.error, 'device_limit');
  // Using the older code: 403 device_limit (the app hands on only the status; 409 means a server not set up).
  const paired = await request(base, {}, 'POST', '/v2/pair', { code: late.code, label: 'Handy' });
  assert.equal(paired.status, 403);
  assert.equal(paired.body.error, 'device_limit');
  // A Claude connection that replaces the older one of the same access key keeps the number: it is allowed.
  assert.throws(() => service.assertDeviceRoom(member.id), DeviceLimitError);
  assert.doesNotThrow(() => service.assertDeviceRoom(member.id, [own.id]));
  const swapped = await service.addToken('Claude neu', { mcp: true, userId: member.id, replaces: [own.id] });
  await service.revokeToken(own.id);
  assert.equal(service.users.devicesOf(member.id).length, 30);
  assert.ok(service.users.devicesOf(member.id).some((d) => d.keyId === swapped.id));
  // After blocking one device there is room again.
  await service.revokeToken(swapped.id);
  assert.ok(await service.addToken('Wieder Platz', { userId: member.id }));
  // Admins (the owner) have no limit of their own.
  for (let i = 0; i < 31; i++) await service.addToken(`Besitzer ${i}`);
  assert.ok(service.users.devicesOf(service.users.owner().id).length > 30);
});
