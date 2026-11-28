import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { Service } from '../src/service.js';

/**
 * 8.3.0: the owner opens the home network for one person's cockpit sessions (PUT /v3/admin/users/<id>/heimnetz). Only
 * the owner, only in the browser, never a Claude key; off by default; when the root helper refuses, the wish is not
 * kept. The helper and the port filter themselves are tested on Linux (deploy/linux, real Pi).
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

type Res = { status: number; body: Record<string, unknown> };
type Call = (method: string, path: string, body?: unknown) => Promise<Res>;

async function boot() {
  const clock = { t: 1_800_000_000_000 };
  const dir = await mkdtemp(join(tmpdir(), 'bsa-lan-'));
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const secrets = new Map<string, string>();
  const bearer = (token: string, device: string): Call => async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-device': device, 'content-type': 'application/json', ...(secrets.has(device) ? { 'x-device-secret': secrets.get(device) as string } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const issued = res.headers.get('x-device-secret');
    if (issued) secrets.set(device, issued);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  };
  // A person with a second factor and a browser session (only the browser may switch).
  const browserFor = async (token: string, device: string): Promise<Call> => {
    const app = bearer(token, device);
    // Admins must set up the second factor before anything else (mfa_setup_required).
    const secret = (await app('POST', '/v2/mfa/begin')).body.secret as string;
    const code = (): string => hotp(unbase32(secret), Math.floor(clock.t / 30000));
    assert.equal((await app('POST', '/v2/mfa/activate', { code: code() })).status, 200);
    clock.t += 30_000;
    const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, code: code() }) });
    assert.equal(login.status, 200, `browser sign-in (${login.status})`);
    clock.t += 30_000;
    const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    return async (method, path, body) => {
      const res = await fetch(base + path, { method, headers: { cookie, origin: base, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    };
  };
  const pair = async (name: string, role: 'admin' | 'member'): Promise<{ id: string; token: string }> => {
    const made = await service.createUser(name, role);
    const r = await fetch(`${base}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: made.pairing.code, label: `Gerät ${name}` }) });
    return { id: made.id, token: ((await r.json()) as { token: string }).token };
  };
  const owner = await browserFor(first.token, 'a'.repeat(32));
  const ownerApp = bearer(first.token, 'a'.repeat(32));
  return { service, owner, ownerApp, bearer, browserFor, pair };
}

const row = async (b: Call, id: string): Promise<{ heimnetz?: boolean } | undefined> => ((await b('GET', '/v3/users')).body.users as { id: string; heimnetz?: boolean }[]).find((u) => u.id === id);

test('off by default; only the owner in the browser switches; another admin, the app and wrong input are refused', async () => {
  const s = await boot();
  const bea = await s.pair('Bea', 'member');
  assert.equal((await row(s.owner, bea.id))?.heimnetz, false, 'closed by default');

  assert.notEqual((await s.ownerApp('PUT', `/v3/admin/users/${bea.id}/heimnetz`, { an: true })).status, 200, 'the app key may not');
  const ada = await s.pair('Ada', 'admin');
  const adaBrowser = await s.browserFor(ada.token, 'c'.repeat(32));
  assert.equal((await adaBrowser('PUT', `/v3/admin/users/${bea.id}/heimnetz`, { an: true })).status, 403, 'an admin who is not the owner may not');
  assert.notEqual((await s.bearer(bea.token, 'b'.repeat(32))('PUT', `/v3/admin/users/${bea.id}/heimnetz`, { an: true })).status, 200, 'the person may not');
  assert.equal(s.service.users.heimnetz(bea.id), false);

  assert.equal((await s.owner('PUT', `/v3/admin/users/${bea.id}/heimnetz`, { an: 'ja' })).status, 400);
  assert.equal((await s.owner('PUT', `/v3/admin/users/${'0'.repeat(16)}/heimnetz`, { an: true })).status, 404);

  // No Linux helper here: the wish is kept, nothing is isolated (offen null).
  const on = await s.owner('PUT', `/v3/admin/users/${bea.id}/heimnetz`, { an: true });
  assert.equal(on.status, 200);
  assert.deepEqual(on.body, { heimnetz: true, offen: null });
  assert.equal((await row(s.owner, bea.id))?.heimnetz, true);
  assert.equal((await s.service.personalData(bea.id)).heimnetz, true, 'part of the GDPR information');
  const off = await s.owner('PUT', `/v3/admin/users/${bea.id}/heimnetz`, { an: false });
  assert.deepEqual(off.body, { heimnetz: false, offen: null });
});

test('when the helper refuses to open, the wish is not kept; closing never fails', async () => {
  const s = await boot();
  const bea = await s.pair('Bea', 'member');
  const calls: [string, boolean][] = [];
  s.service.ext.terminal.syncHeimnetz = async (id, on) => {
    calls.push([id, on]);
    throw new Error('helper too old');
  };
  const r = await s.owner('PUT', `/v3/admin/users/${bea.id}/heimnetz`, { an: true });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'heimnetz_unavailable');
  assert.equal(s.service.users.heimnetz(bea.id), false);
  const off = await s.owner('PUT', `/v3/admin/users/${bea.id}/heimnetz`, { an: false });
  assert.equal(off.status, 200);
  assert.deepEqual(calls, [[bea.id, true], [bea.id, false]]);
});
