import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { HINT_DEFAULT_DAYS, HINT_MAX, HINT_WRITES_GAP, HINT_WRITES_MAX, HINT_WRITES_WINDOW, HintWriteLimit, hintActive, hintsText, nextHints, parseHint, prunedHints, type HintRequest } from '../src/hinweise.js';
import { claimExport } from '../src/umzug/stream.js';
import { Service } from '../src/service.js';
import type { UpdateControl } from '../src/update/control.js';
import { detectContainer, wakeInfo } from '../src/wake.js';
import { Zustand } from '../src/zustand/center.js';
import { boot } from './support/collab-boot.js';

/**
 * 9.0.0, server parts of the design audit: F1 hints the person has seen are kept on the server with a fingerprint of
 * their content; F2 an admin restarts the server without a new master key; F3 a server in a container says so and
 * names no (useless) container MAC; F6 no backup result before the first backup.
 */

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-07T10:00:00Z');
const closers: (() => Promise<void> | void)[] = [];
after(async () => {
  for (const c of closers) await c();
});

// ---- F1 ----

test('F1: hint input is checked strictly', () => {
  const ok = parseHint({ id: 'zustand', fingerprint: 'restarts:red|backup:yellow' });
  assert.deepEqual(ok, { id: 'zustand', fp: 'restarts:red|backup:yellow', days: HINT_DEFAULT_DAYS });
  assert.deepEqual(parseHint({ id: 'mfa', fingerprint: '', days: null }), { id: 'mfa', fp: '', days: null });
  assert.deepEqual(parseHint({ id: 'mfa', fingerprint: 'x', days: 365 }), { id: 'mfa', fp: 'x', days: 365 });
  const bad: [Record<string, unknown>, string][] = [
    [{ fingerprint: 'x' }, 'id'],
    [{ id: '', fingerprint: 'x' }, 'id'],
    [{ id: 'Zustand', fingerprint: 'x' }, 'id'],
    [{ id: '1abc', fingerprint: 'x' }, 'id'],
    [{ id: 'a'.repeat(33), fingerprint: 'x' }, 'id'],
    [{ id: '__proto__', fingerprint: 'x' }, 'id'],
    [{ id: 'a b', fingerprint: 'x' }, 'id'],
    [{ id: 'zustand' }, 'fingerprint'],
    [{ id: 'zustand', fingerprint: 5 }, 'fingerprint'],
    [{ id: 'zustand', fingerprint: 'a b' }, 'fingerprint'],
    [{ id: 'zustand', fingerprint: '<script>' }, 'fingerprint'],
    [{ id: 'zustand', fingerprint: 'x'.repeat(129) }, 'fingerprint'],
    [{ id: 'zustand', fingerprint: 'x', days: 0 }, 'days'],
    [{ id: 'zustand', fingerprint: 'x', days: 366 }, 'days'],
    [{ id: 'zustand', fingerprint: 'x', days: 1.5 }, 'days'],
    [{ id: 'zustand', fingerprint: 'x', days: '14' }, 'days'],
  ];
  for (const [b, field] of bad) assert.deepEqual(parseHint(b), { field }, JSON.stringify(b));
});

test('F1: a dismissed hint stays away while its content is the same, at most for its days; a new content brings it back', () => {
  const r: HintRequest = { id: 'zustand', fp: 'restarts:red', days: 14 };
  const list = nextHints(undefined, r, T0);
  assert.ok(list);
  assert.equal(list.length, 1);
  assert.equal(nextHints(list, r, T0 + DAY), null, 'the same content again: nothing to store');
  // Review 9.0.0 (I7): another expiry is no repeat; the entry is replaced (here a shorter time).
  const shorter = nextHints(list, { ...r, days: 3 }, T0 + DAY);
  assert.ok(shorter);
  assert.equal(shorter[0]?.until, new Date(T0 + 4 * DAY).toISOString());
  // Another content (e.g. a further check turned red): stored anew, replacing the old entry of that id.
  const changed = nextHints(list, { ...r, fp: 'restarts:red|disk:red' }, T0 + DAY);
  assert.ok(changed);
  assert.deepEqual(changed.map((h) => [h.id, h.fp]), [['zustand', 'restarts:red|disk:red']]);
  // After 14 days the entry is out of force and the same content may be dismissed again.
  assert.ok(nextHints(list, r, T0 + 14 * DAY));
  // Until the content changes: no time limit.
  const forever = nextHints(undefined, { ...r, days: null }, T0);
  assert.equal(nextHints(forever, { ...r, days: null }, T0 + 1000 * DAY), null);
  // Bounded per person: the oldest goes.
  let many: unknown = undefined;
  for (let i = 0; i < HINT_MAX + 5; i++) many = nextHints(many, { id: `h${i}`, fp: 'x', days: 14 }, T0 + i);
  assert.ok(Array.isArray(many));
  assert.equal(many.length, HINT_MAX);
  assert.equal((many as { id: string }[])[0]?.id, 'h5');
  // A damaged stored value never breaks anything.
  for (const broken of [null, 5, 'x', {}, [{ id: 1 }], [null]]) {
    assert.ok(nextHints(broken, r, T0));
    assert.deepEqual(hintsText(broken, T0), []);
  }
});

test('F1: over HTTP per person, for all devices of the person, in the Art. 15 information, no Claude keys', async () => {
  const b = await boot();
  closers.push(() => b.close());
  const anna = await b.member('Anna');
  assert.deepEqual((await b.call(anna, 'GET', '/v3/me/hinweise')).body, { seen: [] });
  for (const bad of [{}, { id: 'zustand' }, { id: 'ZUSTAND', fingerprint: 'x' }, { id: 'zustand', fingerprint: 'x', days: -1 }]) {
    const r = await b.call(anna, 'POST', '/v3/me/hinweise', bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal(r.body.error, 'bad_request');
  }
  assert.equal(b.service.users.user(anna.userId)?.hinweise, undefined, 'nothing kept from bad input');

  const r = await b.call(anna, 'POST', '/v3/me/hinweise', { id: 'zustand', fingerprint: 'restarts:red' });
  assert.equal(r.status, 200);
  const seen = r.body.seen as { id: string; fingerprint: string; until: string | null }[];
  assert.deepEqual(seen.map((h) => [h.id, h.fingerprint]), [['zustand', 'restarts:red']]);
  assert.match(String(seen[0]?.until), /^\d{4}-\d{2}-\d{2}T/);
  // The same content again changes nothing on the server.
  const stored = JSON.stringify(b.service.users.user(anna.userId)?.hinweise);
  assert.equal((await b.call(anna, 'POST', '/v3/me/hinweise', { id: 'zustand', fingerprint: 'restarts:red' })).status, 200);
  assert.equal(JSON.stringify(b.service.users.user(anna.userId)?.hinweise), stored);
  // Other people do not see it.
  assert.deepEqual((await b.call(b.owner, 'GET', '/v3/me/hinweise')).body, { seen: [] });
  // Another device of the same person (a new sign-in) gets the same list: the hint stays away there too.
  assert.equal((await b.call(b.owner, 'POST', '/v3/me/hinweise', { id: 'reserve', fingerprint: '', days: null })).status, 200);
  const tablet = await b.service.addToken('Tablet', { userId: b.owner.userId });
  const second = { token: tablet.token, device: 'e'.repeat(32), userId: b.owner.userId };
  const got = await b.call(second, 'GET', '/v3/me/hinweise');
  assert.deepEqual(got.body.seen, [{ id: 'reserve', fingerprint: '', until: null }], JSON.stringify(got));

  const info = (await b.service.personalData(anna.userId, false)) as { ausgeblendeteHinweise?: string[] };
  assert.equal(info.ausgeblendeteHinweise?.length, 1);
  assert.match(String(info.ausgeblendeteHinweise?.[0]), /^zustand: ausgeblendet seit/);

  const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
  const cc = { token: claude.token, device: '', userId: b.owner.userId };
  for (const m of ['GET', 'POST'] as const) {
    const x = await b.call(cc, m, '/v3/me/hinweise', m === 'POST' ? { id: 'zustand', fingerprint: 'x' } : undefined);
    assert.equal(x.status, 403, m);
    assert.equal(x.body.error, 'mcp_key');
  }
  assert.deepEqual(b.service.users.user(b.owner.userId)?.hinweise?.map((h) => h.id), ['reserve'], 'Claude set nothing');
  assert.equal((await b.call(null, 'GET', '/v3/me/hinweise')).status, 401);
});

test('Review I7: "Später" then "nicht mehr zeigen" for the same content is kept as "nicht mehr zeigen"', () => {
  const r: HintRequest = { id: 'zustand', fp: 'restarts:red', days: 14 };
  const later = nextHints(undefined, r, T0);
  assert.ok(later);
  const never = nextHints(later, { ...r, days: null }, T0 + DAY);
  assert.ok(never, 'another expiry is stored');
  assert.deepEqual(never.map((h) => [h.id, h.fp, h.until]), [['zustand', 'restarts:red', null]]);
  assert.ok(hintActive(never[0]!, T0 + 400 * DAY), 'still away after the 14 days');
  // And back: from "nicht mehr zeigen" to 14 days; the same request again stores nothing.
  const back = nextHints(never, r, T0 + 2 * DAY);
  assert.ok(back);
  assert.equal(back[0]?.until, new Date(T0 + 16 * DAY).toISOString());
  assert.equal(nextHints(back, r, T0 + 3 * DAY), null);
  assert.equal(nextHints(never, { ...r, days: null }, T0 + 3 * DAY), null);
});

test('Review L3: stored hint changes are limited per person (count per window, gap between two)', () => {
  const l = new HintWriteLimit();
  assert.equal(l.take('a', T0), true);
  assert.equal(l.take('a', T0 + HINT_WRITES_GAP - 1), false, 'too soon after the last one');
  assert.equal(l.take('b', T0 + 1), true, 'per person');
  let t = T0;
  for (let i = 1; i < HINT_WRITES_MAX; i++) assert.equal(l.take('a', (t += HINT_WRITES_GAP)), true, `write ${i}`);
  assert.equal(l.take('a', (t += HINT_WRITES_GAP)), false, 'window full');
  assert.equal(l.take('a', T0 + HINT_WRITES_WINDOW), true, 'the oldest one left the window');
});

test('Review L3: over HTTP a page changing the fingerprint each time gets 429 too_many and nothing is written', async () => {
  const b = await boot();
  closers.push(() => b.close());
  const anna = await b.member('Anna');
  const ok = await b.call(anna, 'POST', '/v3/me/hinweise', { id: 'zustand', fingerprint: 'a1' });
  assert.equal(ok.status, 200);
  const stored = JSON.stringify(b.service.users.user(anna.userId)?.hinweise);
  const r = await b.call(anna, 'POST', '/v3/me/hinweise', { id: 'zustand', fingerprint: 'a2' });
  assert.equal(r.status, 429);
  assert.equal(r.body.error, 'too_many');
  assert.equal(JSON.stringify(b.service.users.user(anna.userId)?.hinweise), stored, 'nothing written');
  // A repeat of the stored content is no write and is not refused.
  assert.equal((await b.call(anna, 'POST', '/v3/me/hinweise', { id: 'zustand', fingerprint: 'a1' })).status, 200);
  // Another person is not affected.
  assert.equal((await b.call(b.owner, 'POST', '/v3/me/hinweise', { id: 'zustand', fingerprint: 'b1' })).status, 200);
  // The service: 30 changes in 10 minutes, then refused until the window moves on.
  let t = Date.now() + 10_000;
  for (let i = 0; i < HINT_WRITES_MAX - 1; i++) assert.equal(await b.service.users.dismissHint(anna.userId, { id: 'zustand', fp: `x${i}`, days: 14 }, (t += HINT_WRITES_GAP)), 'ok', `change ${i}`);
  assert.equal(await b.service.users.dismissHint(anna.userId, { id: 'zustand', fp: 'y', days: 14 }, (t += HINT_WRITES_GAP)), 'too_many');
  assert.notEqual(b.service.users.user(anna.userId)?.hinweise?.[0]?.fp, 'y');
});

test('Legal check 9.0.0: expired hint entries are removed on reading (GET, Art. 15) and storing; no write without one', async () => {
  const fresh = nextHints(undefined, { id: 'zustand', fp: 'a', days: 14 }, T0);
  assert.ok(fresh);
  assert.equal(prunedHints(undefined, T0), null);
  assert.equal(prunedHints(fresh, T0 + DAY), null, 'nothing expired: nothing to write');
  assert.deepEqual(prunedHints(fresh, T0 + 15 * DAY), []);
  assert.deepEqual(prunedHints('damaged', T0), []);

  const b = await boot();
  closers.push(() => b.close());
  const anna = await b.member('Anna');
  const bea = await b.member('Bea');
  const carl = await b.member('Carl');
  const past = Date.now() - 20 * DAY;
  for (const p of [anna, bea, carl]) assert.equal(await b.service.users.dismissHint(p.userId, { id: 'backup', fp: 'd:2026-11-01', days: 14 }, past), 'ok');
  assert.equal(b.service.users.user(anna.userId)?.hinweise?.length, 1, 'stored; expired six days ago');

  // Reading over HTTP removes it.
  assert.deepEqual((await b.call(anna, 'GET', '/v3/me/hinweise')).body, { seen: [] });
  assert.equal(b.service.users.user(anna.userId)?.hinweise, undefined, 'removed on reading');
  // The Art. 15 information: nothing expired stays behind it.
  const info = (await b.service.personalData(bea.userId, false)) as { ausgeblendeteHinweise?: string[] };
  assert.deepEqual(info.ausgeblendeteHinweise, []);
  assert.equal(b.service.users.user(bea.userId)?.hinweise, undefined, 'removed for the information');
  // Storing: a new entry drops the expired one.
  assert.equal(await b.service.users.dismissHint(carl.userId, { id: 'reserve', fp: '', days: null }), 'ok');
  assert.deepEqual(b.service.users.user(carl.userId)?.hinweise?.map((h) => h.id), ['reserve']);
  // A repeat (nothing new to store) drops an expired entry next to it as well.
  const dora = await b.member('Dora');
  const never = { id: 'reserve', fp: '', days: null } as const;
  assert.equal(await b.service.users.dismissHint(dora.userId, { id: 'backup', fp: 'd:2026-11-01', days: 14 }, past), 'ok');
  assert.equal(await b.service.users.dismissHint(dora.userId, never, past + HINT_WRITES_GAP), 'ok');
  assert.equal(b.service.users.user(dora.userId)?.hinweise?.length, 2, 'an expired entry next to one in force');
  assert.equal(await b.service.users.dismissHint(dora.userId, never), 'ok');
  assert.deepEqual(b.service.users.user(dora.userId)?.hinweise?.map((h) => h.id), ['reserve'], 'removed by a repeat too');

  // Nothing expired: reading writes nothing (the directory file stays the same bytes).
  const dirFile = join(b.dir, 'directory.bin');
  const before = await readFile(dirFile);
  assert.equal((await b.call(carl, 'GET', '/v3/me/hinweise')).status, 200);
  await b.service.personalData(carl.userId, false);
  assert.ok(before.equals(await readFile(dirFile)), 'no write');
  // Removing is no change of the person's own (L3): the full budget is still there.
  let t = Date.now() + 10_000;
  for (let i = 0; i < HINT_WRITES_MAX; i++) assert.equal(await b.service.users.dismissHint(anna.userId, { id: 'zustand', fp: `x${i}`, days: 14 }, (t += HINT_WRITES_GAP)), 'ok', `change ${i}`);
});

// ---- F2 ----

/** A server with the owner signed in in the browser, a member admin in the browser, and a stub for the restart. */
async function restartBoot(restartsItself: boolean) {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-90r-'));
  const service = new Service({ dataDir: dir });
  const setup = await service.initializeForSetup();
  assert.ok(setup);
  let restarted = 0;
  let done: () => void = () => undefined;
  const restartedNow = new Promise<void>((r) => (done = r));
  const updater: UpdateControl = {
    status: async () => ({ enabled: false, current: '', available: null, restartsItself, pending: null }),
    apply: async () => '',
    restartsItself,
    restartNow: () => {
      restarted++;
      done();
    },
  };
  const srv = createHttpServer(service, undefined, undefined, updater);
  closers.push(() => {
    srv.close();
    return service.close().catch(() => undefined);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const r0 = await fetch(`${base}/v2/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: setup.setupCode }) });
  const { token } = (await r0.json()) as { token: string };
  const browser = async (t: string): Promise<Record<string, string>> => {
    const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t }) });
    const sid = /bsa_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1];
    assert.ok(sid, `session (${login.status})`);
    return { cookie: `bsa_session=${sid}`, 'content-type': 'application/json', origin: base };
  };
  const call = async (headers: Record<string, string>, method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const res = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    try {
      return { status: res.status, body: JSON.parse(text) as Record<string, unknown> };
    } catch {
      return { status: res.status, body: {} };
    }
  };
  return { service, base, token, browser, call, restarted: () => restarted, restartedNow };
}

test('F2: an admin restarts the server in the browser with a confirmation; logged; refused for everybody else', async () => {
  const s = await restartBoot(true);
  const owner = await s.browser(s.token);
  const P = '/v2/server/restart';
  assert.deepEqual((await s.call(owner, 'GET', P)).body, { restartsItself: true, restarting: false });

  // A member (not admin) in the browser, the owner's app key, a Claude key: refused, nothing restarts.
  const mia = await s.service.createUser('Mia', 'member');
  const miaKey = await s.service.addToken('Mia Laptop', { userId: mia.id });
  const member = await s.browser(miaKey.token);
  assert.equal((await s.call(member, 'POST', P, { confirm: true })).status, 403);
  assert.equal((await s.call(member, 'GET', P)).status, 403);
  const app = { authorization: `Bearer ${(await s.service.addToken('Handy')).token}`, 'content-type': 'application/json', 'x-device': 'c'.repeat(32) };
  const appR = await s.call(app, 'POST', P, { confirm: true });
  assert.equal(appR.status, 403);
  assert.equal(appR.body.error, 'browser_only');
  const claude = { authorization: `Bearer ${(await s.service.addToken('Claude', { mcp: true })).token}`, 'content-type': 'application/json' };
  assert.equal((await s.call(claude, 'POST', P, { confirm: true })).status, 403);
  // From a foreign page (CSRF): refused before the route.
  const foreign = await s.call({ ...owner, origin: 'https://evil.example' }, 'POST', P, { confirm: true });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.body.error, 'cross_origin');
  // Without the explicit confirmation: refused.
  for (const b of [{}, { confirm: 'true' }, { confirm: 1 }, { confirm: false }]) {
    const r = await s.call(owner, 'POST', P, b);
    assert.equal(r.status, 400, JSON.stringify(b));
    assert.equal(r.body.error, 'confirm_required');
  }
  assert.equal(s.restarted(), 0);

  const ok = await s.call(owner, 'POST', P, { confirm: true });
  assert.equal(ok.status, 202);
  assert.deepEqual(ok.body, { ok: true, restarting: true });
  // Logged in the security log before the process ends.
  const audit = await s.call(owner, 'GET', '/v3/admin/extensions/audit?kind=security');
  const entries = audit.body.entries as { what: string; user: string }[];
  assert.ok(entries.some((e) => e.what === 'server.restart' && e.user === s.service.users.owner().id), JSON.stringify(entries));
  // A second request meanwhile is refused (one restart).
  assert.equal((await s.call(owner, 'POST', P, { confirm: true })).body.error, 'restarting');
  await s.restartedNow;
  assert.equal(s.restarted(), 1);
});

test('security review 9.0.0: an export started right after the restart request is not cut off', async () => {
  const s = await restartBoot(true);
  const owner = await s.browser(s.token);
  assert.equal((await s.call(owner, 'POST', '/v2/server/restart', { confirm: true })).status, 202);
  const release = claimExport(s.service.users.owner().id);
  assert.ok(release);
  await new Promise((r) => setTimeout(r, 1800));
  assert.equal(s.restarted(), 0, 'waits while the export runs');
  release();
  await s.restartedNow;
  assert.equal(s.restarted(), 1);
});

test('Review L4: no restart while a backup, restore test, export or master key change runs', async () => {
  const s = await restartBoot(true);
  const owner = await s.browser(s.token);
  const P = '/v2/server/restart';
  const refused = async (what: string): Promise<void> => {
    const r = await s.call(owner, 'POST', P, { confirm: true });
    assert.equal(r.status, 409, what);
    assert.equal(r.body.error, 'busy', what);
    assert.equal(r.body.what, what);
  };
  // An export stream (also the Umzug packages) holds a slot.
  const release = claimExport(s.service.users.owner().id);
  assert.ok(release);
  await refused('export');
  release();
  // The backup centre runs a backup / a restore test.
  const z = s.service.zustand as unknown as { running: string | null };
  z.running = 'backup';
  await refused('backup');
  z.running = 'test';
  await refused('restore_test');
  z.running = null;
  // A new master key is being staged.
  const svc = s.service as unknown as { staging: boolean };
  svc.staging = true;
  await refused('master_key');
  svc.staging = false;
  assert.equal(s.restarted(), 0);
  // Free again: the restart goes through; the master key restart now shares the flag (no second close).
  assert.equal((await s.call(owner, 'POST', P, { confirm: true })).status, 202);
  const mk = await s.call(owner, 'POST', '/v2/master-key/restart', {});
  assert.equal(mk.status, 409);
  assert.equal(mk.body.error, 'restarting');
  await s.restartedNow;
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(s.restarted(), 1);
});

test('Review L4: after the master key restart was asked for, the server restart is refused (shared flag)', async () => {
  const s = await restartBoot(true);
  const owner = await s.browser(s.token);
  assert.equal((await s.call(owner, 'POST', '/v2/master-key/rotate', {})).status, 200);
  assert.equal((await s.call(owner, 'POST', '/v2/master-key/restart', {})).status, 200);
  const r = await s.call(owner, 'POST', '/v2/server/restart', { confirm: true });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'restarting');
  await s.restartedNow;
  await new Promise((r2) => setTimeout(r2, 700));
  assert.equal(s.restarted(), 1);
});

test('Review L5: without its security log entry the server does not restart (503 audit_unavailable)', async () => {
  const s = await restartBoot(true);
  const owner = await s.browser(s.token);
  const svc = s.service as unknown as { extStore: { audit: (e: unknown) => Promise<void> } | null };
  const store = svc.extStore;
  assert.ok(store);
  const audit = store.audit.bind(store);
  store.audit = () => Promise.reject(new Error('disk full'));
  const r = await s.call(owner, 'POST', '/v2/server/restart', { confirm: true });
  assert.equal(r.status, 503);
  assert.equal(r.body.error, 'audit_unavailable');
  svc.extStore = null;
  assert.equal((await s.call(owner, 'POST', '/v2/server/restart', { confirm: true })).body.error, 'audit_unavailable', 'no security log at all');
  await new Promise((x) => setTimeout(x, 700));
  assert.equal(s.restarted(), 0, 'nothing restarted');
  // The flag was given back: with a working log the restart goes through.
  svc.extStore = store;
  store.audit = audit;
  assert.equal((await s.call(owner, 'POST', '/v2/server/restart', { confirm: true })).status, 202);
  await s.restartedNow;
  assert.equal(s.restarted(), 1);
});

test('F2: where nobody would start the process again, the restart is refused', async () => {
  const s = await restartBoot(false);
  const owner = await s.browser(s.token);
  assert.equal((await s.call(owner, 'GET', '/v2/server/restart')).body.restartsItself, false);
  const r = await s.call(owner, 'POST', '/v2/server/restart', { confirm: true });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'no_self_restart');
  assert.equal(s.restarted(), 0);
});

// ---- F3 ----

test('F3: a container is recognised; then no MAC is named', () => {
  const none = (): boolean => false;
  const noFile = (): string => {
    throw new Error('ENOENT');
  };
  assert.equal(detectContainer((p) => p === '/.dockerenv', noFile, {}, 'linux'), true, 'Docker');
  assert.equal(detectContainer((p) => p === '/run/.containerenv', noFile, {}, 'linux'), true, 'Podman');
  assert.equal(detectContainer(none, noFile, { container: 'lxc' }, 'linux'), true, 'variable "container"');
  assert.equal(detectContainer(none, () => '12:pids:/docker/0123abcd\n', {}, 'linux'), true, 'cgroup v1');
  assert.equal(detectContainer(none, () => '0::/kubepods/besteffort/pod1\n', {}, 'linux'), true);
  assert.equal(detectContainer(none, () => '0::/init.scope\n', {}, 'linux'), false, 'a plain Linux');
  assert.equal(detectContainer(none, noFile, {}, 'linux'), false);
  assert.equal(detectContainer(() => true, noFile, { container: 'x' }, 'win32'), false, 'Windows is never a container here');

  const nets = { eth0: [{ address: '192.168.1.5', netmask: '255.255.255.0', family: 'IPv4' as const, mac: '02:42:ac:11:00:02', internal: false, cidr: '192.168.1.5/24' }] };
  assert.deepEqual(wakeInfo(nets, 'linux', false, true), { macs: [], standby: null, container: true });
  assert.deepEqual(wakeInfo(nets, 'linux', false, false), { macs: ['02:42:ac:11:00:02'], standby: null, container: false });
});

// ---- F6 ----

test('F6: before the first backup there is no result; after it "ok"; a failure "error"', async () => {
  const data = await mkdtemp(join(tmpdir(), 'bsa-90z-'));
  await writeFile(join(data, 'keys.json'), JSON.stringify({ v: 1, entries: [] }));
  await writeFile(join(data, 'settings.bin'), Buffer.alloc(64, 7));
  const bk = `${data}-bk`;
  await mkdir(bk, { recursive: true });
  const z = new Zustand({
    dataDir: data,
    envPrimary: bk,
    envSecond: null,
    pause: (fn) => fn(),
    masterKey: () => null,
    failedSignIns: () => 0,
    ownerRechner: () => null,
    now: () => T0,
    disk: async () => ({ free: 50e9, total: 100e9 }),
    memory: () => ({ free: 50, total: 100 }),
  });
  closers.push(() => z.stop());
  await z.ready();
  const before = (await z.backupOverview()).last as { at: string | null; result: string };
  assert.equal(before.at, null);
  assert.equal(before.result, 'none');
  await (await z.startBackupNow()).done;
  const made = (await z.backupOverview()).last as { at: string | null; result: string };
  assert.ok(made.at);
  assert.equal(made.result, 'ok');
  // A failed run after it: "error", and it is not "ok" although an older backup exists.
  const status = JSON.parse(await readFile(join(data, 'backup-status.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(join(data, 'backup-status.json'), JSON.stringify({ ...status, lastAutoError: 'ENOSPC' }));
  assert.equal(((await z.backupOverview()).last as { result: string }).result, 'error');
});
