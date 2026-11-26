import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keystore } from '../src/crypto/keystore.js';
import { archiveContents, detectLayout, planMigration, rollbackMigration } from '../src/app/migrate.js';
import { migrateCommand } from '../src/cli.js';
import { Service } from '../src/service.js';
import { Vault } from '../src/vault/vault.js';

/**
 * The move from 5.x to 6.0 on a real 5.6.2 data folder (test/fixtures/v5.6.2, made by scripts/make-v5-fixture.mts with
 * the 5.6.2 code paths): dry run changes nothing, the migration keeps notes, versions, trash, attachments, devices,
 * licence and server id, the 5.x files are archived byte for byte, and the rollback gives 5.x its folder back.
 */

const FIXTURE = fileURLToPath(new URL('./fixtures/v5.6.2/', import.meta.url));

interface Fixture {
  publicKeyPem: string;
  privateKeyPem: string;
  serverId: string;
  tokens: { owner: string; phone: string; claude: string; reserve: string };
  keyIds: { owner: string; phone: string; claude: string; reserve: string };
  devices: { owner: string; phone: string; claude: string };
  licenseCode: string;
  attachments: { picture: string; pdf: string };
  liveNotes: string[];
  trash: string[];
  revision: number;
}

async function copyFixture(): Promise<{ dir: string; fx: Fixture }> {
  const dir = join(await mkdtemp(join(tmpdir(), 'bsa-mig-')), 'data');
  await cp(join(FIXTURE, 'data'), dir, { recursive: true });
  const fx = JSON.parse(await readFile(join(FIXTURE, 'fixture.json'), 'utf8')) as Fixture;
  return { dir, fx };
}

async function tree(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    const full = join(e.parentPath, e.name);
    out.set(relative(dir, full).replace(/\\/g, '/'), createHash('sha256').update(await readFile(full)).digest('hex'));
  }
  return out;
}

const quiet = (): void => undefined;

test('migration dry run reads the 5.6.2 folder and changes nothing', async () => {
  const { dir, fx } = await copyFixture();
  const before = await tree(dir);
  assert.equal(await detectLayout(dir), 'v5');
  const ks = await Keystore.load(join(dir, 'keys.json'));
  const opened = await ks.unlock(fx.tokens.owner, false);
  assert.ok(opened);
  const plan = await planMigration(dir, opened.dataKey, ks);
  assert.equal(plan.notes, fx.liveNotes.length);
  assert.equal(plan.tombstones, 1);
  assert.equal(plan.trash, 1);
  assert.equal(plan.versions, 3);
  assert.equal(plan.attachments, 2);
  assert.equal(plan.revision, fx.revision);
  assert.deepEqual(plan.devices.map((d) => d.kind).sort(), ['app', 'app', 'claude', 'reserve']);
  assert.equal(plan.license.serverId, fx.serverId.replace(/-/g, '').toLowerCase());
  assert.deepEqual(plan.problems, []);
  // The command line dry run too.
  const keyFile = join(dir, '..', 'key.txt');
  await writeFile(keyFile, fx.tokens.owner);
  const log = console.log;
  console.log = quiet;
  try {
    assert.equal(await migrateCommand(['--check'], { BSA_DATA: dir, BSA_MIGRATE_KEY_FILE: keyFile }), 0);
  } finally {
    console.log = log;
  }
  assert.deepEqual(await tree(dir), before, 'not a single byte changed');
});

test('the first unlock migrates: notes, versions, trash, attachments, devices, licence and server id stay; rollback restores 5.x', async () => {
  const { dir, fx } = await copyFixture();
  const original = await tree(dir);
  const service = new Service({ dataDir: dir, log: quiet });
  assert.equal(await service.initialize('x'), null, 'an existing server is not set up again');
  const owner = await service.authenticate(fx.tokens.owner, '127.0.0.1');
  assert.ok(owner && typeof owner === 'object');
  assert.equal(await detectLayout(dir), 'v6');

  // Notes, revisions and contents as they were.
  // Since 6.1 the owner's key seals the owner's user key (key separation); the master key is behind the admin copy.
  const ks6 = await Keystore.load(join(dir, 'keys.json'));
  const u6 = (await ks6.unlock(fx.tokens.owner, false))!;
  assert.equal(u6.user, true, 'the used 5.x key was converted to the 6.1 form');
  const master = ks6.masterFor(u6.dataKey);
  assert.ok(master, 'the owner is an admin and reaches the master key');
  const old = await Vault.open(join(dir, 'v5-archiv', 'notes'), master);
  assert.deepEqual(service.vault.list().map((n) => n.path), fx.liveNotes);
  for (const n of old.list()) {
    const now = service.vault.get(n.path);
    assert.equal(now?.content, n.content);
    assert.equal(now?.rev, n.rev);
    assert.match(now?.id ?? '', /^[0-9a-f]{16}$/);
  }
  assert.equal(service.vault.revision, fx.revision);
  assert.deepEqual((await service.vault.versions('Ideen.md')).map((v) => v.content), (await old.versions('Ideen.md')).map((v) => v.content));
  assert.deepEqual((await service.vault.trash()).map((t) => t.path), fx.trash);
  const t = (await service.vault.trash())[0];
  assert.ok(t);
  assert.equal((await service.restore(t.path, t.lastRev)).ok, true, 'the trash still restores');

  // Attachments: readable and assigned to the owner's vault.
  const pic = await service.files.get(fx.attachments.picture);
  assert.equal(pic?.meta.name, 'Skizze.png');
  assert.deepEqual(service.vaults.filesOf(service.ownerVault).map((f) => f.hash).sort(), [fx.attachments.picture, fx.attachments.pdf].sort());

  // The owner is the first admin, every key one of the owner's devices.
  const users = service.users.users();
  assert.equal(users.length, 1);
  assert.equal(users[0]?.role, 'admin');
  assert.deepEqual(service.users.devicesOf(owner.userId).map((d) => [d.keyId, d.kind]).sort(), [[fx.keyIds.owner, 'app'], [fx.keyIds.phone, 'app'], [fx.keyIds.claude, 'claude'], [fx.keyIds.reserve, 'reserve']].sort());
  for (const k of ['phone', 'claude', 'reserve'] as const) assert.ok(typeof (await service.authenticate(fx.tokens[k], '127.0.0.1')) === 'object', `${k} key still works`);

  // Same server id and devices (7.0: the former licence fields stay in the file, nothing reads them any more).
  assert.equal(service.devices.serverId, fx.serverId);
  assert.equal(service.devices.devices().length, 3);
  // The licence code of 5.x (signed by the rights holder) can never make a key: such codes are refused since 7.0.
  assert.deepEqual(await service.redeemEmergency(fx.licenseCode, '127.0.0.1'), { ok: false, reason: 'vendor' });

  // Second factor and settings came along; the phone (approved in 5.x by its id only) needs one code for its secret.
  assert.equal(service.mfa.enabled, true);
  assert.equal(service.mfa.needsUpgrade(fx.devices.phone), true);
  assert.deepEqual(await service.getSettings(), { theme: 'dark', editor: { fontSize: 15 } });

  // The index knows the links of the old notes.
  const alpha = service.vault.get('Projekte/Alpha.md');
  assert.ok(alpha);
  assert.deepEqual(service.vaults.index(service.ownerVault).backlinks(alpha.id, () => true).map((b) => b.path), ['Willkommen.md']);

  // Archive: every 5.x file 6.0 uses or changes, byte for byte, plus the checked backup.
  const archived = await archiveContents(dir);
  for (const f of ['keys.json', 'license.bin', 'meta/license.copy', 'mfa.bin', 'settings.bin', 'operator.bin', 'operator.public.json', 'server-id.txt', 'sicherung-vor-6.0.bsa']) assert.ok(archived.includes(f), `${f} archived`);
  const arch = await tree(join(dir, 'v5-archiv'));
  for (const [p, h] of original) if (!p.startsWith('files/')) assert.equal(arch.get(p), h, `${p} archived unchanged`);

  // A second start does not migrate again.
  await service.close();
  const again = new Service({ dataDir: dir, log: quiet });
  await again.initialize('x');
  assert.ok(typeof (await again.authenticate(fx.tokens.owner, '127.0.0.1')) === 'object');
  assert.deepEqual(again.vault.list().map((n) => n.path).sort(), [...fx.liveNotes, ...fx.trash].sort());
  await again.close();

  // Rollback: every original 5.x file is back as it was.
  await rollbackMigration(dir);
  assert.equal(await detectLayout(dir), 'v5');
  const back = await tree(dir);
  for (const [p, h] of original) assert.equal(back.get(p), h, `${p} restored`);
  const extra = [...back.keys()].filter((p) => !original.has(p));
  assert.ok(extra.every((p) => p.startsWith('v6-zurueckgestellt-') || p.startsWith('sicherung-vor-6.0.bsa.') || p === 'throttle.json'), `only parked 6.0 files and the backup remain: ${extra.filter((p) => !p.startsWith('v6-')).join(', ')}`);
});

test('a migration that fails half way leaves the 5.x folder as it was', async () => {
  const { dir, fx } = await copyFixture();
  // A file where the vaults folder must go makes the migration fail after the backup and the archive copies.
  await writeFile(join(dir, 'vaults'), 'im Weg');
  const before = await tree(dir);
  const service = new Service({ dataDir: dir, log: quiet });
  await service.initialize('x');
  await assert.rejects(service.authenticate(fx.tokens.owner, '127.0.0.1'));
  const after = await tree(dir);
  before.delete('vaults');
  for (const [p, h] of before) assert.equal(after.get(p), h, `${p} untouched`);
  assert.equal(await detectLayout(dir), 'v5');
  assert.deepEqual(await archiveContents(dir), [], 'no half archive is left');
});

test('a leftover archive of an unfinished migration keeps the server locked and says why', async () => {
  const { dir, fx } = await copyFixture();
  const { mkdir } = await import('node:fs/promises');
  await mkdir(join(dir, 'v5-archiv'));
  const service = new Service({ dataDir: dir, log: quiet });
  await service.initialize('x');
  const err = console.error;
  console.error = quiet;
  try {
    await assert.rejects(service.authenticate(fx.tokens.owner, '127.0.0.1'), /migrate --rollback/);
  } finally {
    console.error = err;
  }
  assert.match(service.migrationBlocked ?? '', /v5-archiv/);
  assert.equal(service.isLocked, true);
  assert.equal(await detectLayout(dir), 'v5', 'nothing was changed');
});

test('the 5.x archive is due for deletion after 30 days and can be deleted for good (review 6.0, finding 10)', async () => {
  const { archiveInfo, purgeArchive, ARCHIVE_KEEP_DAYS } = await import('../src/app/migrate.js');
  const { dir, fx } = await copyFixture();
  await assert.rejects(purgeArchive(dir), /not finished/, 'before the move the archive cannot be deleted');
  const service = new Service({ dataDir: dir, log: quiet });
  await service.initialize('x');
  assert.ok(typeof (await service.authenticate(fx.tokens.owner, '127.0.0.1')) === 'object');
  await service.close();
  const now = await archiveInfo(dir);
  assert.equal(now.exists, true);
  assert.equal(now.due, false);
  assert.ok(now.bytes > 0);
  const later = await archiveInfo(dir, Date.now() + (ARCHIVE_KEEP_DAYS + 1) * 86_400_000);
  assert.equal(later.due, true);
  const log: string[] = [];
  const quietLog = console.log;
  console.log = (m: string) => void log.push(m);
  try {
    assert.equal(await migrateCommand(['--purge-archive'], { BSA_DATA: dir }), 0);
    assert.equal((await archiveInfo(dir)).exists, true, 'without --yes nothing is deleted');
    assert.equal(await migrateCommand(['--purge-archive', '--yes'], { BSA_DATA: dir }), 0);
  } finally {
    console.log = quietLog;
  }
  assert.equal((await archiveInfo(dir)).exists, false);
  await assert.rejects(rollbackMigration(dir), /nothing to roll back/);
});
