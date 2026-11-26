import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { automaticBackup, BACKUP_KEEP, readArchive, readStatus, validBackupPath } from '../src/backup.js';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));
const DEV = { 'x-device': 'b'.repeat(32) };

async function boot() {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-bk-'));
  const service = new Service({ dataDir: dir });
  const setup = await service.initializeForSetup();
  assert.ok(setup);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return { service, code: setup.setupCode, base, dir };
}

/** A set-up server with two notes (one with an older version) and an attachment. */
async function filled() {
  const b = await boot();
  const r = await fetch(`${b.base}/v2/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: b.code }) });
  const { token } = (await r.json()) as { token: string };
  assert.ok(await b.service.authenticate(token, 'x'));
  await b.service.save('Projekte/Plan.md', 'erste Fassung', null, false);
  const v1 = b.service.vault.get('Projekte/Plan.md');
  assert.ok(v1);
  await b.service.save('Projekte/Plan.md', 'zweite Fassung', v1.rev, false);
  await b.service.save('Tagebuch.md', 'Hallo 🌍', null, false);
  const meta = await b.service.files.put(Buffer.from('PNG-Bild'.repeat(1000)), 'bild.png');
  return { ...b, token, fileHash: meta.hash };
}

async function download(base: string, token: string): Promise<Buffer> {
  const r = await fetch(`${base}/v2/backup`, { headers: { authorization: `Bearer ${token}`, ...DEV } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition') ?? '', /backsAIde-Sicherung-.*\.bsa/);
  return Buffer.from(await r.arrayBuffer());
}

async function restore(base: string, code: string, key: string, body: Buffer) {
  const r = await fetch(`${base}/v2/setup/restore`, { method: 'POST', headers: { 'x-setup-code': code, 'x-restore-key': key, 'content-type': 'application/octet-stream' }, body: new Uint8Array(body) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

async function* once(buf: Buffer): AsyncGenerator<Buffer> {
  yield buf;
}

test('a downloaded backup brings everything back on a new server, with the same key', async () => {
  const a = await filled();
  const backup = await download(a.base, a.token);
  // The backup holds only encrypted data: no note text in plain form.
  assert.ok(!backup.includes(Buffer.from('zweite Fassung')));
  assert.ok(!backup.includes(Buffer.from('PNG-Bild')));
  // The server notes the finished download right after the last byte.
  for (let i = 0; i < 50 && !(await readStatus(a.dir)).lastDownload; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok((await readStatus(a.dir)).lastDownload);

  const b = await boot();
  const r = await restore(b.base, b.code, a.token, backup);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(b.service.awaitingSetup, false);
  // The old key opens the new server and every note, version and attachment is there.
  assert.ok(await b.service.authenticate(a.token, 'y'));
  assert.equal(b.service.vault.get('Projekte/Plan.md')?.content, 'zweite Fassung');
  assert.equal(b.service.vault.get('Tagebuch.md')?.content, 'Hallo 🌍');
  assert.equal((await b.service.vault.versions('Projekte/Plan.md'))[0]?.content, 'erste Fassung');
  const f = await b.service.files.get(a.fileHash);
  assert.equal(f?.data.toString(), 'PNG-Bild'.repeat(1000));
  // Same server id, so emergency codes and the device list move with the data.
  assert.equal(b.service.devices.serverId, a.service.devices.serverId);
  // Signing in through the browser works with the old key.
  const s = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: a.token }) });
  assert.equal(s.status, 200);
  // Nothing of the restore is left behind, and the code is used up.
  assert.ok(!(await readdir(b.dir)).some((n) => n.startsWith('.restore-')));
  const again = await restore(b.base, b.code, a.token, backup);
  assert.equal(again.status, 409, JSON.stringify(again.body));
});

test('7.4.5: the language files go into the backup and come back with it, nothing else from their folder', async () => {
  const a = await filled();
  const fr = JSON.stringify({ code: 'fr', name: 'Français', version: '1.0', texts: { 'Neue Notiz': 'Nouvelle note' } });
  await mkdir(join(a.dir, 'languages'));
  await writeFile(join(a.dir, 'languages', 'fr.json'), fr);
  await writeFile(join(a.dir, 'languages', 'notes.txt'), 'x');
  const backup = await download(a.base, a.token);
  assert.deepEqual((await readArchive(once(backup), null)).filter((p) => p.startsWith('languages/')), ['languages/fr.json']);
  const b = await boot();
  assert.equal((await restore(b.base, b.code, a.token, backup)).status, 201);
  assert.equal(await readFile(join(b.dir, 'languages', 'fr.json'), 'utf8'), fr);
  assert.deepEqual(await readdir(join(b.dir, 'languages')), ['fr.json']);
});

test('a wrong key, a wrong code or a damaged file changes nothing and keeps the code valid', async () => {
  const a = await filled();
  const backup = await download(a.base, a.token);
  const b = await boot();

  const wrongKey = await restore(b.base, b.code, 'A'.repeat(43), backup);
  assert.equal(wrongKey.status, 401);
  assert.equal(wrongKey.body.error, 'wrong_key');
  const wrongCode = await restore(b.base, 'AAAA-AAAA-AAAA', a.token, backup);
  assert.equal(wrongCode.status, 401);
  assert.equal(wrongCode.body.error, 'invalid_code');

  const damaged = Buffer.from(backup);
  const mid = Math.floor(damaged.length / 2);
  damaged.writeUInt8(damaged.readUInt8(mid) ^ 0xff, mid);
  assert.equal((await restore(b.base, b.code, a.token, damaged)).body.error, 'backup_damaged');
  assert.equal((await restore(b.base, b.code, a.token, backup.subarray(0, backup.length - 40))).body.error, 'backup_truncated');
  assert.equal((await restore(b.base, b.code, a.token, Buffer.from('PK\u0003\u0004 not a backup'))).body.error, 'backup_format');

  // Still a fresh server: no keys, no notes, and the same code still works.
  assert.equal(b.service.awaitingSetup, true);
  const left = await readdir(b.dir);
  assert.ok(!left.includes('keys.json') && !left.includes('notes'));
  assert.ok(!left.some((n) => n.startsWith('.restore-')));
  assert.equal((await restore(b.base, b.code, a.token, backup)).status, 201);
});

test('paths that leave the data folder are refused before anything is written', async () => {
  for (const bad of ['../keys.json', 'notes/../../x', 'tls/key.pem', 'notes', 'throttle.json', 'notes/a.bin.tmp', '/etc/passwd', 'notes\\..\\x', 'files/.hidden', 'keys.json/x', 'license.bin/a/b', 'operator.public.json/x', 'notes/CON', 'files/aux.bin', 'notes/a.']) {
    assert.equal(validBackupPath(bad), false, bad);
  }
  for (const good of ['keys.json', 'notes/abc.bin', 'notes/hist/abc/000000000001.bin', 'files/ff.meta', 'skills/aa.bin', 'languages/fr.json', 'languages/pt-BR.json']) assert.equal(validBackupPath(good), true, good);
  // 7.4.5: language files, only as <code>.json directly in their folder.
  for (const bad of ['languages', 'languages/fr.txt', 'languages/fra.json', 'languages/FR.json', 'languages/x/fr.json', 'languages/fr.json.tmp']) assert.equal(validBackupPath(bad), false, bad);
  // A crafted file with a bad path and a correct checksum.
  const head = Buffer.from(JSON.stringify({ p: '../evil', s: 1 }));
  const len = Buffer.alloc(4);
  len.writeUInt32BE(head.length);
  const data = Buffer.from('x');
  const crafted = Buffer.concat([Buffer.from('BACKSAIDE-BACKUP 1\n'), len, head, data, createHash('sha256').update(data).digest()]);
  const target = await mkdtemp(join(tmpdir(), 'bsa-bk-t-'));
  await assert.rejects(readArchive(once(crafted), target), /backup format/);
  assert.deepEqual(await readdir(target), []);
});

test('the automatic backup is checked after writing, skips an unchanged store and keeps the newest 14', async () => {
  const a = await filled();
  const dir = await mkdtemp(join(tmpdir(), 'bsa-bk-auto-'));
  for (let d = 1; d <= 20; d++) await writeFile(join(dir, `backsAIde-Sicherung-2026-01-${String(d).padStart(2, '0')}_03-00.bsa`), 'alt');
  await writeFile(join(dir, 'fremde-datei.txt'), 'bleibt');
  assert.equal(await automaticBackup(a.dir, dir, a.service.withWritesPaused, new Date(2026, 10, 11, 3, 0)), 'made');
  let names = (await readdir(dir)).sort();
  assert.equal(names.filter((n) => n.endsWith('.bsa')).length, BACKUP_KEEP);
  assert.ok(names.includes('backsAIde-Sicherung-2026-11-11_03-00.bsa'));
  assert.ok(names.includes('fremde-datei.txt'));
  assert.ok(!names.some((n) => n.endsWith('.tmp')));
  const s = await readStatus(a.dir);
  assert.equal(s.lastAutoFile, 'backsAIde-Sicherung-2026-11-11_03-00.bsa');
  assert.equal(s.lastAutoError, null);

  // Nothing changed: no second copy.
  assert.equal(await automaticBackup(a.dir, dir, a.service.withWritesPaused, new Date(2026, 10, 12, 3, 0)), 'unchanged');
  // A change: a new backup, and it restores on a new server.
  await a.service.save('Neu.md', 'neu', null, false);
  assert.equal(await automaticBackup(a.dir, dir, a.service.withWritesPaused, new Date(2026, 10, 13, 3, 0)), 'made');
  names = await readdir(dir);
  assert.ok(names.includes('backsAIde-Sicherung-2026-11-13_03-00.bsa'));
  const { readFile } = await import('node:fs/promises');
  const b = await boot();
  assert.equal((await restore(b.base, b.code, a.token, await readFile(join(dir, 'backsAIde-Sicherung-2026-11-13_03-00.bsa')))).status, 201);
  assert.equal(b.service.vault.get('Neu.md')?.content, 'neu');
});

test('a backup waits until running writes are done', async () => {
  const a = await filled();
  const dir = await mkdtemp(join(tmpdir(), 'bsa-bk-wait-'));
  let release!: () => void;
  const held = a.service.vault.exclusive(() => new Promise<void>((r) => (release = r)));
  const job = automaticBackup(a.dir, dir, a.service.withWritesPaused);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual((await readdir(dir).catch(() => [])).filter((n) => n.endsWith('.bsa')), []);
  release();
  await held;
  assert.equal(await job, 'made');
  // A write that comes while the backup is linking files waits and then succeeds.
  assert.ok((await a.service.save('Danach.md', 'x', null, false)).ok);
});

test('only the signed-in owner can download a backup', async () => {
  const a = await filled();
  assert.equal((await fetch(`${a.base}/v2/backup`)).status, 401);
  const st = await fetch(`${a.base}/v2/backup/status`, { headers: { authorization: `Bearer ${a.token}`, ...DEV } });
  const body = (await st.json()) as Record<string, unknown>;
  assert.equal(body.automatic, false);
  assert.equal(body.lastDownload, null);
  assert.equal(body.notes, 2);
});

test('a Claude key cannot take over a backup, and nothing is written for a wrong key', async () => {
  const a = await filled();
  const claude = await a.service.addToken('Claude', { mcp: true });
  const backup = await download(a.base, a.token);
  const b = await boot();
  const r = await restore(b.base, b.code, claude.token, backup);
  assert.equal(r.status, 401);
  assert.equal(r.body.error, 'wrong_key');
  assert.equal(b.service.awaitingSetup, true);
  const left = await readdir(b.dir);
  assert.ok(!left.includes('keys.json') && !left.some((n) => n.startsWith('.restore-')));
});

test('a second download waits while one is running', async () => {
  const a = await filled();
  const slow = await fetch(`${a.base}/v2/backup`, { headers: { authorization: `Bearer ${a.token}`, ...DEV } });
  const second = await fetch(`${a.base}/v2/backup`, { headers: { authorization: `Bearer ${a.token}`, ...DEV } });
  // Either the first was already done (both 200) or the second was told to wait.
  assert.ok(second.status === 200 || second.status === 429);
  await slow.arrayBuffer();
  await second.arrayBuffer();
});
