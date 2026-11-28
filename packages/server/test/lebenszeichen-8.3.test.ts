import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';
import { createUpdateControl } from '../src/update/control.js';
import { IntegrityError, NodeTooOldError, UpdateError } from '../src/update/update.js';
import { Zustand } from '../src/zustand/center.js';
import { ALARM_GAP, buildRequest, checkUrl, Lebenszeichen, LZ_FILE, maskUrl, type LzSend } from '../src/zustand/lebenszeichen.js';
import { muBoot } from './support/mu-boot.js';

/** 8.3.0: heartbeat and alerts to an outside monitoring service ("Lebenszeichen und Alarm"). */

const T0 = Date.parse('2026-11-28T10:00:00Z');
const HC = 'https://hc-ping.com/0b1c2d3e-aaaa-bbbb-cccc-1234567890ab';
const KUMA = 'https://kuma.example.org/api/push/AbCdEf123?status=up&msg=OK&ping=';
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

type Sent = { method: string; url: string; body: string | null; pin: string | null };
function stub(status = 200): { send: LzSend; sent: Sent[] } {
  const sent: Sent[] = [];
  return { sent, send: async (r) => { sent.push({ method: r.method, url: r.url.href, body: r.body, pin: r.pin }); return status; } };
}
const publicDns = async (): Promise<string[]> => ['93.184.216.34'];

async function bare(status = 200) {
  const data = await mkdtemp(join(tmpdir(), 'bsa-lz-'));
  const clock = { t: T0 };
  const s = stub(status);
  const kv = new Map<string, string>();
  const lz = new Lebenszeichen({ dataDir: data, now: () => clock.t, kv: () => ({ get: (k) => kv.get(k) ?? null, set: (k, v) => { if (v === null) kv.delete(k); else kv.set(k, v); } }), send: s.send, resolve: publicDns });
  return { data, clock, lz, ...s };
}

test('without consent nothing is saved and nothing is ever sent', async () => {
  const { data, lz, sent } = await bare();
  await assert.rejects(lz.configure({ kind: 'healthchecks', url: HC }), /consent_required/);
  await assert.rejects(lz.configure({ kind: 'healthchecks', url: HC, consent: 'yes' }), /consent_required/);
  await assert.rejects(stat(join(data, LZ_FILE)));
  assert.equal(await lz.heartbeat(), false);
  assert.equal(await lz.alarm('critical', 'x'), false);
  await lz.observe([{ name: 'signins', state: 'red', value: 500 }], 500);
  await assert.rejects(lz.test(), /not_set/);
  assert.equal(sent.length, 0);
  assert.equal((await lz.info()).enabled, false);
});

test('Healthchecks: heartbeat GET, alert POST /fail with a short text; the file is 0600 and the address masked', async () => {
  const { data, lz, sent } = await bare();
  await lz.configure({ kind: 'healthchecks', url: `${HC}#x`, consent: true });
  if (process.platform !== 'win32') assert.equal((await stat(join(data, LZ_FILE))).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(join(data, LZ_FILE), 'utf8')).url, HC);
  assert.equal(await lz.heartbeat(), true);
  assert.deepEqual(sent[0], { method: 'GET', url: HC, body: null, pin: null });
  assert.equal(await lz.alarm('critical', 'backsAIde: Zustand kritisch (disk)'), true);
  assert.deepEqual(sent[1], { method: 'POST', url: `${HC}/fail`, body: 'backsAIde: Zustand kritisch (disk)', pin: null });
  const info = await lz.info();
  assert.equal(info.url, 'https://hc-ping.com/…90ab');
  assert.ok(!JSON.stringify(info).includes('0b1c2d3e'));
  assert.equal(info.lastOk, T0);
  assert.equal(info.lastError, null);
});

test('Uptime Kuma push: up with msg OK, alert as status=down with the text url-encoded; errors are kept as codes', async () => {
  const { lz, sent } = await bare();
  await lz.configure({ kind: 'kuma', url: KUMA, consent: true });
  await lz.heartbeat();
  const up = new URL(sent[0]!.url);
  assert.equal(up.pathname, '/api/push/AbCdEf123');
  assert.equal(up.searchParams.get('status'), 'up');
  assert.equal(up.searchParams.get('msg'), 'OK');
  await lz.alarm('signins', 'backsAIde: 15 Fehlanmeldungen in 10 Minuten');
  assert.equal(sent[1]!.method, 'GET');
  assert.match(sent[1]!.url, /status=down&msg=backsAIde%3A\+15\+Fehlanmeldungen\+in\+10\+Minuten/);
  assert.equal(new URL(sent[1]!.url).searchParams.get('msg'), 'backsAIde: 15 Fehlanmeldungen in 10 Minuten');
  // The service answers 404: a short code, never the address.
  const bad = await bare(404);
  await bad.lz.configure({ kind: 'kuma', url: KUMA, consent: true });
  assert.equal(await bad.lz.heartbeat(), false);
  assert.equal(((await bad.lz.info()).lastError as { code: string }).code, 'http_404');
  assert.equal(buildRequest('healthchecks', new URL(`${HC}/`), 'a').url.href, `${HC}/fail`);
});

test('at most one alert per kind and hour; many failed sign-ins in 10 minutes and a critical state raise one', async () => {
  const { lz, sent, clock } = await bare();
  await lz.configure({ kind: 'healthchecks', url: HC, consent: true });
  const green = [{ name: 'signins', state: 'green', value: 0 }];
  await lz.observe(green, 2);
  clock.t += 5 * 60_000;
  await lz.observe(green, 17);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.body, 'backsAIde: 15 Fehlanmeldungen in 10 Minuten');
  // Within the hour: no second alert of that kind; another kind still goes.
  clock.t += 5 * 60_000;
  await lz.observe([...green, { name: 'disk', state: 'red', value: 99 }], 40);
  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.body, 'backsAIde: Zustand kritisch (disk)');
  clock.t += 10 * 60_000;
  await lz.observe([{ name: 'disk', state: 'red', value: 99 }], 40);
  assert.equal(sent.length, 2);
  // After an hour again.
  clock.t += ALARM_GAP;
  await lz.observe([{ name: 'disk', state: 'red', value: 99 }], 40);
  assert.equal(sent.length, 3);
  // No personal data in any alert: no IP address, nothing but the fixed wording and check names.
  for (const s of sent) assert.doesNotMatch(s.body ?? '', /\d+\.\d+\.\d+\.\d+|@/);
});

test('address check: https anywhere; plain http only to a private or own-network host; no credentials', async () => {
  assert.equal((await checkUrl('https://hc-ping.com/abc', publicDns)).pin, null);
  await assert.rejects(checkUrl('http://hc-ping.com/abc', publicDns), /http_public/);
  await assert.rejects(checkUrl('http://93.184.216.34/ping', publicDns), /http_public/);
  assert.equal((await checkUrl('http://192.168.1.20:3001/api/push/x', publicDns)).pin, '192.168.1.20');
  assert.equal((await checkUrl('http://kuma.fritz.box/api/push/x', async () => ['192.168.178.5'])).pin, '192.168.178.5');
  // A name that resolves to a private and a public address is refused (all must be private).
  await assert.rejects(checkUrl('http://mixed.example/x', async () => ['10.0.0.2', '93.184.216.34']), /http_public/);
  assert.equal((await checkUrl('http://[fd00::5]/x', publicDns)).pin, 'fd00::5');
  for (const bad of ['ftp://x.example/a', 'https://user:pw@hc-ping.com/a', 'not a url', '', 'https://hc-ping.com/a b', `https://x.example/${'a'.repeat(600)}`, 42]) {
    await assert.rejects(checkUrl(bad, publicDns), /invalid_url/, String(bad));
  }
  assert.equal(maskUrl('https://kuma.example.org/api/push/AbCdEf123?x=1'), 'https://kuma.example.org/…f123');
});

test('an unclean end is reported once at the next start; a clean stop is not', async () => {
  const data = await mkdtemp(join(tmpdir(), 'bsa-lzc-'));
  const s = stub();
  const opts = { dataDir: data, envPrimary: null, envSecond: null, pause: <T>(fn: () => Promise<T>) => fn(), masterKey: () => null, failedSignIns: () => 0, ownerRechner: () => null, now: () => T0, disk: async () => ({ free: 50e9, total: 100e9 }), memory: () => ({ free: 50, total: 100 }), probes: { domain: async () => ({ kind: 'off' }) as const, clock: async () => true, pi: async () => ({ temp: null, throttled: null }), writable: async () => true as const }, lebenszeichen: { send: s.send, resolve: publicDns } };
  const z1 = new Zustand(opts);
  await z1.start();
  await z1.lebenszeichen.configure({ kind: 'healthchecks', url: HC, consent: true });
  z1.stop();
  const z2 = new Zustand(opts);
  await z2.start();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(s.sent.length >= 1);
  assert.ok(!s.sent.some((x) => x.body?.includes('unerwartet')), 'clean stop is no alert');
  // z2 "crashes" (never stopped): the next start sends the heartbeat and then the alert.
  const z3 = new Zustand(opts);
  await z3.start();
  await new Promise((r) => setTimeout(r, 50));
  const crash = s.sent.filter((x) => x.body === 'backsAIde: Neustart nach unerwartetem Ende');
  assert.equal(crash.length, 1);
  assert.equal(crash[0]!.url, `${HC}/fail`);
  z2.stop();
  z3.stop();
});

test('a failed update (signature) is reported; a too old Node.js is not', async () => {
  const calls: boolean[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'bsa-lzu-'));
  const u = createUpdateControl({ current: '8.3.0', publicKeyPem: '', programFile: join(dir, 'p.cjs'), stateDir: dir, enabled: true, restartsItself: false, restart: () => undefined, check: async () => ({ version: '8.3.1' }) as never, apply: async () => { throw new IntegrityError('Signatur ungültig. Das Update wird nicht installiert.'); }, minNode: async () => null, onFailure: (sig) => calls.push(sig) });
  await assert.rejects(u.apply(), /Signatur/);
  assert.deepEqual(calls, [true]);
  const old = createUpdateControl({ current: '8.3.0', publicKeyPem: '', programFile: join(dir, 'p.cjs'), stateDir: dir, enabled: true, restartsItself: false, restart: () => undefined, check: async () => ({ version: '8.3.1' }) as never, apply: async () => { throw new NodeTooOldError('8.3.1', '24.0.0', '22.13.0'); }, minNode: async () => null, onFailure: (sig) => calls.push(sig) });
  await assert.rejects(old.apply());
  assert.deepEqual(calls, [true]);
});

test('the real sender: plain http to this machine, status only, no redirect followed, answer not read', async () => {
  const hits: string[] = [];
  const srv = createServer((req, res) => {
    hits.push(`${req.method} ${req.url} ${req.headers.host}`);
    if (req.url?.startsWith('/moved')) {
      res.writeHead(302, { location: 'http://example.org/' }).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(100_000));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  servers.push(srv);
  const port = (srv.address() as AddressInfo).port;
  const data = await mkdtemp(join(tmpdir(), 'bsa-lzr-'));
  const lz = new Lebenszeichen({ dataDir: data, now: () => T0, kv: () => null });
  await lz.configure({ kind: 'healthchecks', url: `http://127.0.0.1:${port}/ping/abc`, consent: true });
  assert.equal(await lz.heartbeat(), true);
  assert.equal(await lz.alarm('update', 'backsAIde: Update fehlgeschlagen'), true);
  assert.deepEqual(hits, [`GET /ping/abc 127.0.0.1:${port}`, `POST /ping/abc/fail 127.0.0.1:${port}`]);
  await lz.configure({ kind: 'healthchecks', url: `http://127.0.0.1:${port}/moved`, consent: true });
  assert.equal(await lz.heartbeat(), false);
  assert.equal(((await lz.info()).lastError as { code: string }).code, 'http_302');
  assert.equal(hits.length, 3);
});

/** A server with the owner signed in in the browser, an app key and a Claude key; the heartbeat goes to a stub. */
async function httpBoot() {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-lzh-'));
  const s = stub();
  const service = new Service({ dataDir: dir, zustand: { now: () => T0, lebenszeichen: { send: s.send, resolve: publicDns } } });
  const setup = await service.initializeForSetup();
  assert.ok(setup);
  const srv = createHttpServer(service);
  servers.push({ close: () => { srv.close(); void service.close(); } });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const r0 = await fetch(`${base}/v2/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: setup.setupCode }) });
  const { token } = (await r0.json()) as { token: string };
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  const sid = /bsa_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1];
  assert.ok(sid);
  const h = { cookie: `bsa_session=${sid}`, 'content-type': 'application/json', origin: base };
  const app = { authorization: `Bearer ${(await service.addToken('Handy')).token}`, 'content-type': 'application/json', 'x-device': 'c'.repeat(32) };
  const claude = { authorization: `Bearer ${(await service.addToken('Claude', { mcp: true })).token}`, 'content-type': 'application/json' };
  const call = async (headers: Record<string, string>, method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown>; text: string }> => {
    const res = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* not JSON */
    }
    return { status: res.status, body: parsed, text };
  };
  return { h, app, claude, call, sent: s.sent };
}

const P = '/v3/admin/zustand/lebenszeichen';

test('over HTTP: the owner in the browser sets it up (consent required), tests it, sees it masked; Claude and app keys refused', async () => {
  const s = await httpBoot();
  assert.equal((await s.call(s.h, 'GET', P)).body.enabled, false);
  const noConsent = await s.call(s.h, 'PUT', P, { kind: 'healthchecks', url: HC, consent: false });
  assert.equal(noConsent.status, 400);
  assert.equal(noConsent.body.error, 'consent_required');
  assert.equal((await s.call(s.h, 'PUT', P, { kind: 'healthchecks', url: 'http://hc-ping.com/x', consent: true })).body.error, 'http_public');
  assert.equal(s.sent.length, 0);
  const saved = await s.call(s.h, 'PUT', P, { kind: 'healthchecks', url: HC, consent: true });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.body.url, 'https://hc-ping.com/…90ab');
  assert.ok(!saved.text.includes('0b1c2d3e'));
  const got = await s.call(s.h, 'GET', P);
  assert.ok(!got.text.includes('0b1c2d3e'));
  assert.equal(got.body.enabled, true);
  const t = await s.call(s.h, 'POST', `${P}/test`);
  assert.equal(t.status, 200, t.text);
  assert.equal(t.body.ok, true);
  assert.equal(s.sent.at(-1)?.url, HC);
  assert.equal((await s.call(s.h, 'POST', `${P}/test`)).status, 429);
  for (const [who, hd] of [['claude', s.claude], ['app', s.app]] as const) {
    for (const [m, p] of [['PUT', P], ['DELETE', P], ['POST', `${P}/test`]] as const) assert.equal((await s.call(hd, m, p, { kind: 'healthchecks', url: HC, consent: true })).status, 403, `${who} ${m} ${p}`);
  }
  assert.equal((await s.call(s.claude, 'GET', P)).status, 403);
  const off = await s.call(s.h, 'DELETE', P);
  assert.equal(off.body.enabled, false);
  assert.equal(off.body.url, null);
});

test('over HTTP: an admin who is not the owner gets nothing', async () => {
  const s = await muBoot();
  const bea = await s.member('Bea');
  await s.service.users.update(bea.userId, { role: 'admin' });
  assert.equal((await s.call(bea, 'GET', P)).status, 403);
  assert.equal((await s.call(bea, 'PUT', P, { kind: 'healthchecks', url: HC, consent: true })).status, 403);
  assert.equal((await s.call(s.owner, 'GET', P)).status, 200);
  await s.service.close();
  await s.close();
});
