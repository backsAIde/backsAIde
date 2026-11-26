import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';

const D1 = 'a'.repeat(32);
const D2 = 'b'.repeat(32);

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot() {
  const dataDir = await mkdtemp(join(tmpdir(), 'bsa-h-'));
  const make = (): Service => new Service({ dataDir });
  let service = make();
  const first = await service.initialize('Test');
  assert.ok(first);
  const start = async (s: Service): Promise<string> => {
    const srv = createHttpServer(s, mcpHandler(s));
    servers.push(srv);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  };
  const base = await start(service);
  const call = async (token: string, device: string, method: string, path: string, body?: unknown, b = base) => {
    const res = await fetch(b + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'x-device': device, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  const restart = async () => {
    service = make();
    await service.initialize('Test');
    return start(service);
  };
  /** The caller's personal vault (6.4: notes are written over REST v3; v2 only reads for old apps). */
  const pv = async (token: string, device: string, b = base): Promise<string> =>
    ((await call(token, device, 'GET', '/v3/vaults', undefined, b)).body.vaults as { id: string; kind: string }[]).find((v) => v.kind === 'personal')!.id;
  /** Writes a note over v3 into the caller's personal vault. */
  const put = async (token: string, device: string, path: string, content: string, baseRev: number | null, extra: Record<string, unknown> = {}, b = base) =>
    call(token, device, 'PUT', `/v3/vaults/${await pv(token, device, b)}/notes`, { path, content, baseRev, ...extra }, b);
  return { token: first.token, base, call, put, pv, restart, getService: () => service };
}

test('health is public, data needs a token', async () => {
  const { base } = await boot();
  assert.equal((await fetch(`${base}/v2/health`)).status, 200);
  assert.equal((await fetch(`${base}/v2/notes`)).status, 401);
  const r = await fetch(`${base}/v2/notes`, { headers: { authorization: 'Bearer falsch', 'x-device': D1 } });
  assert.equal(r.status, 401);
});

test('write, read, change feed and delete with tombstone', async () => {
  const { token, call, put, pv } = await boot();
  // 6.4: writing and deleting go over v3; reading, the change feed and the tombstone are still checked over v2 (old apps).
  const v = await pv(token, D1);
  const w = await put(token, D1, 'Ideen/Schön.md', 'Grüße', null);
  assert.equal(w.status, 200);
  const rev = w.body.note.rev as number;
  const g = await call(token, D1, 'GET', '/v2/notes/Ideen/Sch%C3%B6n.md');
  assert.equal(g.body.content, 'Grüße');
  const ch = await call(token, D1, 'GET', '/v2/changes?since=0');
  assert.equal(ch.body.changes.length, 1);
  const d = await call(token, D1, 'DELETE', `/v3/vaults/${v}/notes/${w.body.note.id}?baseRev=${rev}`);
  assert.equal(d.status, 200);
  const ch2 = await call(token, D1, 'GET', `/v2/changes?since=${rev}`);
  assert.equal(ch2.body.changes[0].deleted, true);
  assert.equal((await call(token, D1, 'GET', '/v2/notes/Ideen/Sch%C3%B6n.md')).status, 404);
});

test('a stale write conflicts and the current note comes back; the old app can no longer write', async () => {
  // 6.4: v2 wrote with `onConflict: 'copy'` (a conflict copy next to the note). That write path is gone (410); v3
  // merges or answers 409 with the current note, so no copy appears.
  const { token, call, put } = await boot();
  const a = await put(token, D1, 'a.md', 'eins', null);
  assert.equal((await put(token, D1, 'a.md', 'zwei', a.body.note.rev)).status, 200);
  const t2 = (await call(token, D1, 'POST', '/v2/tokens', { label: 'zweites Gerät' })).body.token as string;
  const c = await put(t2, D2, 'a.md', 'meine Version', a.body.note.rev, { merge: false });
  assert.equal(c.status, 409);
  assert.equal(c.body.error, 'conflict');
  assert.equal(c.body.current.content, 'zwei');
  // Merging does not help either: both sides changed the same line.
  const m = await put(t2, D2, 'a.md', 'meine Version', a.body.note.rev);
  assert.equal(m.status, 409);
  assert.equal(m.body.current.content, 'zwei');
  const old = await call(t2, D2, 'PUT', '/v2/notes/a.md', { content: 'meine Version', baseRev: a.body.note.rev, onConflict: 'copy' });
  assert.equal(old.status, 410);
  assert.equal(old.body.error, 'app_update_required');
  const list = await call(token, D1, 'GET', '/v2/notes');
  assert.equal(list.body.notes.length, 1);
  assert.equal((await call(token, D1, 'GET', '/v2/notes/a.md')).body.content, 'zwei');
});

test('path traversal is refused', async () => {
  const { token, call, put } = await boot();
  // 6.4: written over v3, where the path travels in the body.
  for (const p of ['../x.md', 'a\\b.md', '/abs.md']) {
    const r = await put(token, D1, p, 'x', null);
    assert.equal(r.status, 400, p);
  }
  assert.equal((await call(token, D1, 'GET', '/v2/notes')).body.notes.length, 0);
});

test('7.0: nothing is locked for licence reasons: any number of devices write, make keys and pairing codes; Claude gets every tool', async () => {
  const { token, call, put, pv, getService, base } = await boot();
  const service = getService();
  const keys = [];
  for (let i = 0; i < 8; i++) keys.push(await service.addToken(`Handy ${i}`));
  for (const [i, k] of keys.entries()) assert.equal((await put(k.token, String(i).repeat(32), `n${i}.md`, 'x', null)).status, 200);
  const v = await pv(token, D1);
  const a = await put(token, D1, 'a.md', 'eins', null);
  assert.equal((await call(token, D1, 'DELETE', `/v3/vaults/${v}/notes/${a.body.note.id}?baseRev=${a.body.note.rev}`)).status, 200);
  assert.equal((await call(token, D1, 'POST', '/v2/tokens', { label: 'noch eins' })).status, 201);
  assert.equal((await call(token, D1, 'POST', '/v2/pairings', {})).status, 201);
  assert.equal((await call(token, D1, 'POST', '/v2/tokens', { label: 'Claude', mcp: true })).status, 201);
  // The former licence routes answer for old apps and pages without blocking anything.
  const lic = await call(token, D1, 'GET', '/v2/license');
  assert.equal(lic.status, 200);
  assert.equal(lic.body.server.state, 'licensed');
  assert.equal(lic.body.server.seats, null);
  assert.equal(lic.body.server.ackStart, true);
  assert.equal(lic.body.server.ackExpiry, true);
  assert.equal(lic.body.server.license, 'AGPL-3.0-or-later');
  assert.equal(lic.body.device.state, 'licensed');
  assert.ok(lic.body.devices.length > 0);
  assert.ok(lic.body.devices.every((d: { status: { state: string } }) => d.status.state === 'licensed'));
  assert.equal(lic.body.serverId, service.devices.serverId);
  assert.equal((await call(token, D1, 'GET', '/v3/license')).body.server.state, 'licensed');
  const redeem = await call(token, D1, 'POST', '/v2/license/redeem', { code: 'BSA-quatsch' });
  assert.equal(redeem.status, 410);
  assert.equal(redeem.body.error, 'open_source');
  assert.match(String(redeem.body.message), /AGPL-3.0/);
  const ack = await call(token, D1, 'POST', '/v2/license/ack', { kind: 'expiry' });
  assert.equal(ack.status, 200);
  assert.equal(ack.body.server.state, 'licensed');
  // Claude sees all tools at once; the old "license_status" says what the licence is now, "unlock" is gone.
  const claude = await service.addToken('Claude', { mcp: true });
  const rpc = async (id: number, method: string, params: unknown) =>
    (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${claude.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) })).json()) as Record<string, any>;
  const names = (await rpc(1, 'tools/list', {})).result.tools.map((t: { name: string }) => t.name) as string[];
  assert.ok(names.includes('write_note') && names.includes('license_status') && !names.includes('unlock'));
  const st = await rpc(2, 'tools/call', { name: 'license_status', arguments: {} });
  assert.match(st.result.content[0].text, /AGPL-3.0/);
  assert.ok(st.result.content[0].text.includes(service.devices.serverId));
  const w = await rpc(3, 'tools/call', { name: 'write_note', arguments: { path: 'claude.md', content: 'hallo' } });
  assert.equal(w.result.isError, undefined, JSON.stringify(w.result));
});
test('one key is one device: a second device id on the same key is refused', async () => {
  const { token, call } = await boot();
  assert.equal((await call(token, D1, 'GET', '/v2/notes')).status, 200);
  assert.equal((await call(token, D2, 'GET', '/v2/notes')).status, 400);
});

test('without a device header the key id stands in', async () => {
  const { base, token } = await boot();
  const r = await fetch(`${base}/v2/notes`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(r.status, 200);
});

test('extra token works, revoked token stops working, last cannot go', async () => {
  const { token, call } = await boot();
  const t = await call(token, D1, 'POST', '/v2/tokens', { label: 'Pi' });
  assert.equal(t.status, 201);
  const second = t.body.token as string;
  assert.equal((await call(second, D2, 'GET', '/v2/notes')).status, 200);
  assert.equal((await call(token, D1, 'DELETE', `/v2/tokens/${t.body.id}`)).status, 200);
  assert.equal((await call(second, D2, 'GET', '/v2/notes')).status, 401);
  const me = await call(token, D1, 'GET', '/v2/tokens');
  assert.equal((await call(token, D1, 'DELETE', `/v2/tokens/${me.body.current}`)).status, 400);
});

test('after a restart the server is locked until a valid token arrives', async () => {
  const { token, call, put, restart } = await boot();
  assert.equal((await put(token, D1, 'a.md', 'bleibt', null)).status, 200); // 6.4: written over v3
  const base2 = await restart();
  const h = (await (await fetch(`${base2}/v2/health`)).json()) as { locked: boolean };
  assert.equal(h.locked, true);
  assert.equal((await call('falsch', D1, 'GET', '/v2/notes', undefined, base2)).status, 401);
  const ok = await call(token, D1, 'GET', '/v2/notes/a.md', undefined, base2);
  assert.equal(ok.body.content, 'bleibt');
});

test('repeated wrong tokens are rate limited', async () => {
  const { base } = await boot();
  let last = 0;
  for (let i = 0; i < 12; i++) {
    last = (await fetch(`${base}/v2/notes`, { headers: { authorization: `Bearer x${i}`, 'x-device': D1 } })).status;
  }
  assert.equal(last, 429);
});

test('settings roundtrip, versions and restore', async () => {
  const { token, call, put, pv } = await boot();
  assert.equal((await call(token, D1, 'PUT', '/v2/settings', { accent: '#C47A3D', theme: 'auto' })).status, 200);
  assert.equal((await call(token, D1, 'GET', '/v2/settings')).body.accent, '#C47A3D');
  // 6.4: writing, versions and restore moved to v3 (the v2 routes are gone).
  const vault = await pv(token, D1);
  const a = await put(token, D1, 'v.md', 'alt', null);
  assert.equal((await put(token, D1, 'v.md', 'neu', a.body.note.rev)).status, 200);
  const v = await call(token, D1, 'GET', `/v3/vaults/${vault}/versions?path=v.md`);
  assert.equal(v.body.versions.length, 1);
  assert.equal((await call(token, D1, 'GET', `/v3/vaults/${vault}/versions?path=v.md&rev=${v.body.versions[0].rev}`)).body.content, 'alt');
  const r = await call(token, D1, 'POST', `/v3/vaults/${vault}/restore`, { path: 'v.md', rev: v.body.versions[0].rev });
  assert.equal(r.status, 200);
  assert.equal((await call(token, D1, 'GET', '/v2/notes/v.md')).body.content, 'alt');
});

test('live events announce changes', async () => {
  const { base, token, call, put, pv } = await boot();
  // 6.4: the event stream is the one of v3 (the v2 stream is gone).
  assert.notEqual((await call(token, D1, 'GET', '/v2/events')).status, 200);
  const res = await fetch(`${base}/v3/vaults/${await pv(token, D1)}/events`, { headers: { authorization: `Bearer ${token}`, 'x-device': D1 } });
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  const read = async (): Promise<string> => dec.decode((await reader.read()).value);
  assert.match(await read(), /"rev":0/);
  await put(token, D1, 'e.md', 'x', null);
  assert.match(await read(), /"rev":1/);
  await reader.cancel();
});

test('a key bound to its own device id still works in the browser', async () => {
  const { base, token, call } = await boot();
  assert.equal((await call(token, D1, 'GET', '/v2/notes')).status, 200);
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const r = await fetch(`${base}/v2/notes`, { headers: { cookie } });
  assert.equal(r.status, 200);
});

test('any number of devices work, and revoking a key removes its device', async () => {
  const { token, call, getService } = await boot();
  const ids = ['4'.repeat(32), '5'.repeat(32), '6'.repeat(32), '7'.repeat(32)];
  for (const d of ids) {
    const t = (await call(token, D1, 'POST', '/v2/tokens', { label: d.slice(0, 1) })).body.token as string;
    assert.equal((await call(t, d, 'GET', '/v2/notes')).status, 200);
  }
  const before = getService().devices.devices().length;
  const first = (await call(token, D1, 'GET', '/v2/tokens')).body.tokens.find((t: { label: string }) => t.label === '4').id as string;
  await getService().revokeToken(first);
  assert.equal(getService().devices.devices().length, before - 1);
});

test('the former licence view answers a key without a device header too (7.0 stub)', async () => {
  const { base, token } = await boot();
  const r = await fetch(`${base}/v2/license`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(r.status, 200);
  const body = (await r.json()) as { device: { state: string } | null; server: { state: string; daysLeft?: number; ackStart: boolean } };
  assert.equal(body.device?.state, 'licensed');
  assert.equal(body.server.state, 'licensed');
  assert.equal(body.server.daysLeft, undefined);
  assert.equal(body.server.ackStart, true);
});

test('two requests right after a restart both succeed', async () => {
  const { token, call, restart } = await boot();
  const base2 = await restart();
  const rs = await Promise.all([1, 2, 3].map(() => call(token, D1, 'GET', '/v2/notes', undefined, base2)));
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200]);
});

test('one browser sign-in does not fix the kind of a key: used as app it becomes an app; a Claude key opens no browser session', async () => {
  const { token, base, getService } = await boot();
  const service = getService();
  const k = await service.addToken('Zweitgerät');
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: k.token }) });
  assert.equal(login.status, 200);
  const sid = /bsa_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')![1];
  assert.equal((await fetch(`${base}/v2/notes`, { headers: { cookie: `bsa_session=${sid}` } })).status, 200);
  const mine = () => service.devices.devices().find((d) => d.owner === k.id)!;
  assert.equal(mine().kind, 'browser');
  // The same key as an app without an own device id (falls back to the key's device): now it is an app.
  assert.equal((await fetch(`${base}/v2/notes`, { headers: { authorization: `Bearer ${k.token}` } })).status, 200);
  assert.equal(mine().kind, 'app');
  const c = await service.addToken('Claude', { mcp: true });
  const r = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: c.token }) });
  assert.equal(r.status, 403);
  void token;
});
