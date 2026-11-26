import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { answerOffer, automaticBackup, backupFileName, backupOffer, readConfig, writeConfig } from '../src/backup.js';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';

const DAY = 86_400_000;
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
const DEV = { 'x-device': 'c'.repeat(32) };
const noPause = <T>(fn: () => Promise<T>): Promise<T> => fn();

/** A data folder and a backup folder with one fake backup per given age in days. */
async function folders(ages: number[], now = Date.now()) {
  const data = await mkdtemp(join(tmpdir(), 'bsa-bc-'));
  const bk = join(data, '..', `${data.split(/[\\/]/).pop()}-bk`);
  await mkdir(bk, { recursive: true });
  for (const a of ages) await writeFile(join(bk, backupFileName(new Date(now - a * DAY))), Buffer.alloc(1000));
  return { data, bk };
}
const list = async (bk: string): Promise<string[]> => (await readdir(bk)).filter((n) => n.endsWith('.bsa')).sort();

test('backup settings: defaults 14 and 7 days, out-of-range values are refused, not bent', async () => {
  const { data } = await folders([]);
  assert.deepEqual(await readConfig(data), { keep: 14, offerDays: 7 });
  assert.deepEqual(await writeConfig(data, { keep: 3 }), { keep: 3, offerDays: 7 });
  assert.deepEqual(await writeConfig(data, { offerDays: 0 }), { keep: 3, offerDays: 0 });
  for (const bad of [{ keep: 0 }, { keep: 61 }, { keep: 2.5 }, { keep: '5' }, { offerDays: -1 }, { offerDays: 366 }]) {
    await assert.rejects(writeConfig(data, bad));
  }
  assert.deepEqual(await readConfig(data), { keep: 3, offerDays: 0 });
  // A damaged file falls back to the defaults instead of stopping the backups.
  await writeFile(join(data, 'backup-config.json'), '{kaputt');
  assert.deepEqual(await readConfig(data), { keep: 14, offerDays: 7 });
});

test('old backups are only offered, deleted on yes, never the newest, and the next offer waits', async () => {
  const now = Date.now();
  const { data, bk } = await folders([12, 10, 8, 3, 1], now);
  const o = await backupOffer(data, bk, now);
  assert.deepEqual(o, { count: 3, bytes: 3000, days: 7 });
  // Nothing is deleted by asking.
  assert.equal((await list(bk)).length, 5);
  // "Later": no offer until the chosen days have passed, then again.
  assert.equal(await answerOffer(data, bk, 'later', undefined, now), 0);
  assert.equal(await backupOffer(data, bk, now + DAY), null);
  assert.equal((await backupOffer(data, bk, now + 8 * DAY))?.count, 5 - 1);
  // Deleting needs the offer that was shown: without it, with other days or fewer shown than would go, nothing happens.
  await assert.rejects(answerOffer(data, bk, 'delete', undefined, now), /changed/);
  await assert.rejects(answerOffer(data, bk, 'delete', { count: 3, days: 3 }, now), /changed/);
  await assert.rejects(answerOffer(data, bk, 'delete', { count: 2, days: 7 }, now), /changed/);
  assert.equal((await list(bk)).length, 5);
  // While the automatic backup fails, the old ones may be the only good ones: nothing is deleted.
  await writeFile(join(data, 'backup-status.json'), JSON.stringify({ lastAutoError: 'ENOSPC' }));
  await assert.rejects(answerOffer(data, bk, 'delete', { count: 3, days: 7 }, now), /failing/);
  await writeFile(join(data, 'backup-status.json'), '{}');
  // "Delete": only the old ones go.
  assert.equal(await answerOffer(data, bk, 'delete', { count: 3, days: 7 }, now), 3);
  assert.equal((await list(bk)).length, 2);
  // The newest stays even when it is old itself.
  const only = await folders([30, 20], now);
  assert.equal(await answerOffer(only.data, only.bk, 'delete', { count: 1, days: 7 }, now), 1);
  assert.equal((await list(only.bk)).length, 1);
  // 0 days: never asked.
  await writeConfig(only.data, { offerDays: 0 });
  await writeFile(join(only.bk, backupFileName(new Date(now - 40 * DAY))), 'x');
  assert.equal(await backupOffer(only.data, only.bk, now + 100 * DAY), null);
  // No backup folder: nothing to offer.
  assert.equal(await backupOffer(only.data, null, now), null);
});

test('a smaller number of backups takes effect at the next run, also when nothing changed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-bc-run-'));
  const service = new Service({ dataDir: dir });
  assert.ok(await service.initializeForSetup());
  const bk = join(dir, 'sicherung');
  const t0 = Date.parse('2026-03-01T10:00:00Z');
  for (let i = 0; i < 5; i++) {
    await writeFile(join(dir, 'settings.bin'), `stand ${i}`);
    assert.equal(await automaticBackup(dir, bk, noPause, new Date(t0 + i * DAY)), 'made');
  }
  assert.equal((await list(bk)).length, 5);
  await writeConfig(dir, { keep: 2 });
  assert.equal(await automaticBackup(dir, bk, noPause, new Date(t0 + 6 * DAY)), 'unchanged');
  const left = await list(bk);
  assert.equal(left.length, 2);
  // The newest two are the ones that stay.
  assert.deepEqual(left, [backupFileName(new Date(t0 + 3 * DAY)), backupFileName(new Date(t0 + 4 * DAY))]);
});

test('over HTTP: the owner sees the offer and the settings, a Claude key can change nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-bc-http-'));
  const bk = join(dir, 'sicherung');
  await mkdir(bk);
  const now = Date.now();
  for (const a of [9, 8, 1]) await writeFile(join(bk, backupFileName(new Date(now - a * DAY))), Buffer.alloc(500));
  const service = new Service({ dataDir: dir, backupDir: bk });
  const setup = await service.initializeForSetup();
  assert.ok(setup);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const r0 = await fetch(`${base}/v2/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: setup.setupCode }) });
  const { token } = (await r0.json()) as { token: string };
  // 7.5.1: only backups the server recorded count; a file planted in the folder is never offered or deleted.
  const ledger = await service.zustand.primaryLedger();
  for (const a of [9, 8, 1]) ledger.record({ name: backupFileName(new Date(now - a * DAY)), sha256: '0'.repeat(64), size: 500 });
  await writeFile(join(bk, backupFileName(new Date(now - 10 * DAY))), Buffer.alloc(500));
  // The app (a bearer key) and the browser (a session cookie) of the same owner.
  const appKey = await service.addToken('Handy');
  const app = { authorization: `Bearer ${appKey.token}`, 'content-type': 'application/json', ...DEV };
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  assert.equal(login.status, 200);
  const sid = /bsa_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1];
  assert.ok(sid);
  const h = { cookie: `bsa_session=${sid}`, 'content-type': 'application/json', origin: base };

  const st = (await (await fetch(`${base}/v2/backup/status`, { headers: h })).json()) as Record<string, unknown>;
  assert.equal(st.keep, 14);
  assert.equal(st.offerDays, 7);
  assert.deepEqual(st.offer, { count: 2, bytes: 1000, days: 7 });

  // A stolen app key must not shrink the safety net or delete: browser only (with its two-factor sign-in).
  const appCfg = await fetch(`${base}/v2/backup/config`, { method: 'POST', headers: app, body: JSON.stringify({ keep: 1 }) });
  assert.equal(appCfg.status, 403, await appCfg.text());
  assert.equal((await fetch(`${base}/v2/backup/old`, { method: 'POST', headers: app, body: JSON.stringify({ action: 'delete', count: 2, days: 7 }) })).status, 403);
  const appStatus = (await (await fetch(`${base}/v2/backup/status`, { headers: app })).json()) as Record<string, unknown>;
  assert.equal(appStatus.offer, null);

  const bad = await fetch(`${base}/v2/backup/config`, { method: 'POST', headers: h, body: JSON.stringify({ keep: 500 }) });
  assert.equal(bad.status, 400);
  const ok = await fetch(`${base}/v2/backup/config`, { method: 'POST', headers: h, body: JSON.stringify({ keep: 5, offerDays: 3 }) });
  assert.equal(ok.status, 200);
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'backup-config.json'), 'utf8')), { keep: 5, offerDays: 3 });
  assert.equal((await fetch(`${base}/v2/backup/old`, { method: 'POST', headers: h, body: JSON.stringify({ action: 'alles' }) })).status, 400);

  // A Claude key: neither settings nor deleting.
  const created = await service.addToken('Claude', { mcp: true });
  const mh = { authorization: `Bearer ${created.token}`, 'content-type': 'application/json' };
  assert.equal((await fetch(`${base}/v2/backup/old`, { method: 'POST', headers: mh, body: JSON.stringify({ action: 'delete' }) })).status, 403);
  assert.equal((await fetch(`${base}/v2/backup/config`, { method: 'POST', headers: mh, body: JSON.stringify({ keep: 1 }) })).status, 403);
  assert.equal((await list(bk)).length, 4);

  // The offer shown was for 7 days; the days are 3 now: nothing is deleted until the new offer is seen.
  const stale = await fetch(`${base}/v2/backup/old`, { method: 'POST', headers: h, body: JSON.stringify({ action: 'delete', count: 2, days: 7 }) });
  assert.equal(stale.status, 409);
  assert.equal(((await stale.json()) as { error: string }).error, 'offer_changed');
  assert.equal((await list(bk)).length, 4);
  const del = (await (await fetch(`${base}/v2/backup/old`, { method: 'POST', headers: h, body: JSON.stringify({ action: 'delete', count: 2, days: 3 }) })).json()) as { deleted: number };
  assert.equal(del.deleted, 2);
  // The newest recorded one and the planted file (unknown, never deleted) are left.
  assert.deepEqual(await list(bk), [backupFileName(new Date(now - 10 * DAY)), backupFileName(new Date(now - DAY))].sort());
});
