import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openVaultKey } from '../src/app/keyrings.js';
import { decrypt } from '../src/crypto/envelope.js';
import { Service } from '../src/service.js';
import { ATTACHMENT_INFO_FILE } from '../src/storage/attachment-info.js';
import { type VaultRec } from '../src/users/directory.js';

/**
 * 8.2.2: the name and time of an attachment's upload into a vault live in the vault's own record (encrypted with the
 * vault key), no longer in the directory. Records of 8.2.1 move there at the first start, once and crash-safe.
 */

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true }).catch(() => undefined);
});

async function boot(): Promise<{ dir: string; service: Service; token: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ai-'));
  dirs.push(dir);
  const service = new Service({ dataDir: dir });
  const first = await service.initialize('Laptop');
  if (!first) throw new Error('no key');
  return { dir, service, token: first.token };
}

async function restart(dir: string, token: string): Promise<Service> {
  const s = new Service({ dataDir: dir });
  assert.equal(await s.initialize('x'), null);
  const r = await s.authenticate(token, `c-${randomBytes(4).toString('hex')}`);
  assert.ok(r && typeof r === 'object', 'the key opens the server');
  return s;
}

const infoPath = (s: Service, vaultId: string): string => join(s.dataDir, 'vaults', vaultId, ATTACHMENT_INFO_FILE);

/** The vault's record as stored on disk, opened with the vault's current data key. */
async function record(s: Service, vaultId: string): Promise<Record<string, { name: string; at: string }>> {
  const key = openVaultKey(s.keys.masterKey as Buffer, s.vaults.vault(vaultId) as VaultRec);
  const blob = await readFile(infoPath(s, vaultId));
  return JSON.parse(decrypt(key, blob, Buffer.from(`backsaide:attachments:v1:${vaultId}`)).toString('utf8')) as Record<string, { name: string; at: string }>;
}

const directoryText = (s: Service): string => JSON.stringify(s.vaults.dir);

test('each vault keeps its own names in its own record, also after a restart; the directory holds none', async () => {
  const { dir, service, token } = await boot();
  const mia = await service.createUser('Mia', 'member');
  const miaVault = service.vaults.personalOf(mia.id)?.id as string;
  const bytes = Buffer.from(`shared ${randomBytes(4).toString('hex')}`);
  const a = await service.files.put(bytes, 'owner-secret-plan.pdf');
  await service.vaults.assignFile(a.hash, service.ownerVault, '', { name: a.name, at: a.createdAt });
  await new Promise((r) => setTimeout(r, 15));
  const b = await service.files.put(bytes, 'mia.pdf');
  await service.vaults.assignFile(b.hash, miaVault, '', { name: b.name, at: b.createdAt });
  assert.ok(!directoryText(service).includes('owner-secret-plan'), 'no upload names in the directory');
  assert.equal(service.vaults.dir.fileInfo, undefined);
  assert.deepEqual(Object.keys(await record(service, miaVault)), [a.hash]);
  await service.close();

  const s2 = await restart(dir, token);
  assert.equal(s2.vaults.filesOf(miaVault)[0]?.name, 'mia.pdf');
  assert.equal(s2.vaults.filesOf(miaVault)[0]?.createdAt, b.createdAt);
  assert.equal(s2.vaults.filesOf(s2.ownerVault)[0]?.name, 'owner-secret-plan.pdf');
  assert.equal(s2.vaults.fileNameFor({ userId: mia.id, keyId: '', claude: false }, a), 'mia.pdf');
  await s2.close();
});

test('the record is not written on changes of the directory, only when an attachment comes or goes', async () => {
  const { service } = await boot();
  const v = service.ownerVault;
  const f = await service.files.put(Buffer.from('one'), 'one.txt');
  await service.vaults.assignFile(f.hash, v, '', { name: f.name, at: f.createdAt });
  const before = await stat(infoPath(service, v));
  const bytes = await readFile(infoPath(service, v));
  await new Promise((r) => setTimeout(r, 30));
  await service.vaults.rename(v, 'Anders');
  await service.createUser('Ben', 'member');
  assert.deepEqual(await readFile(infoPath(service, v)), bytes);
  assert.equal((await stat(infoPath(service, v))).mtimeMs, before.mtimeMs);
  await service.close();
});

test('taking an attachment out of a vault drops its record there; a later assignment without a name shows a neutral one', async () => {
  const { service } = await boot();
  const mia = await service.createUser('Mia', 'member');
  const miaVault = service.vaults.personalOf(mia.id)?.id as string;
  const bytes = Buffer.from('dup bytes');
  const a = await service.files.put(bytes, 'geheim.pdf');
  await service.vaults.assignFile(a.hash, service.ownerVault, '', { name: a.name, at: a.createdAt });
  const b = await service.files.put(bytes, 'mia.pdf');
  await service.vaults.assignFile(b.hash, miaVault, '', { name: b.name, at: b.createdAt });
  assert.ok(await service.vaults.unassignFile(a.hash, miaVault));
  assert.deepEqual(await record(service, miaVault), {});
  // Assigned again without a name of its own (as before 8.2.1): never the other vault's uploader's name or time.
  await service.vaults.assignFile(a.hash, miaVault);
  const neutral = service.vaults.filesOf(miaVault)[0];
  assert.match(neutral?.name ?? '', /^Anhang-[0-9a-f]{8}\.pdf$/);
  assert.notEqual(neutral?.createdAt, a.createdAt);
  assert.equal(service.vaults.filesOf(service.ownerVault)[0]?.name, 'geheim.pdf');
  await service.close();
});

test('deleting a vault removes its record with it', async () => {
  const { service } = await boot();
  const owner = service.users.owner().id;
  const shared = await service.vaults.create('Team', 'shared', owner);
  const f = await service.files.put(Buffer.from('team file'), 'team.txt');
  await service.vaults.assignFile(f.hash, shared.id, '', { name: f.name, at: f.createdAt });
  await stat(infoPath(service, shared.id));
  await service.vaults.remove(shared.id);
  await assert.rejects(stat(infoPath(service, shared.id)), { code: 'ENOENT' });
  await service.close();
});

test('a change of the vault key writes the record with the new key; it stays readable after a restart', async () => {
  const { dir, service, token } = await boot();
  const owner = service.users.owner().id;
  const team = await service.vaults.create('Team', 'shared', owner);
  const ben = await service.createUser('Ben', 'member');
  await service.vaults.setMember(team.id, ben.id, 'editor');
  const f = await service.files.put(Buffer.from('rotated'), 'rot.txt');
  await service.vaults.assignFile(f.hash, team.id, '', { name: f.name, at: f.createdAt });
  const oldKey = openVaultKey(service.keys.masterKey as Buffer, service.vaults.vault(team.id) as VaultRec);
  await service.vaults.setMember(team.id, ben.id, null);
  const newKey = openVaultKey(service.keys.masterKey as Buffer, service.vaults.vault(team.id) as VaultRec);
  assert.ok(!newKey.equals(oldKey), 'the vault got a new key');
  assert.equal((await record(service, team.id))[f.hash]?.name, 'rot.txt');
  await service.close();
  const s2 = await restart(dir, token);
  assert.equal(s2.vaults.filesOf(team.id)[0]?.name, 'rot.txt');
  await s2.close();
});

test('migration: records of 8.2.1 in the directory move into the vaults at the first start, once; stale ones go', async () => {
  const { dir, service, token } = await boot();
  const v = service.ownerVault;
  const mia = await service.createUser('Mia', 'member');
  const miaVault = service.vaults.personalOf(mia.id)?.id as string;
  const old = await service.files.put(Buffer.from('from 8.2.1'), 'alt.pdf');
  const both = await service.files.put(Buffer.from('in both'), 'beide.pdf');
  // Assigned as 8.2.1 did it: without a record of the vault, the name kept in the directory instead.
  await service.vaults.assignFile(old.hash, v);
  await service.vaults.assignFile(both.hash, v, '', { name: 'schon-da.pdf', at: both.createdAt });
  await service.vaults.assignFile(both.hash, miaVault);
  await service.vaults.directory.update((s) => {
    s.fileInfo = {
      [`${v}:${old.hash}`]: { name: 'Plan 2027.pdf', at: '2026-01-02T03:04:05.000Z' },
      // A crash after the vault's record was written: the vault's own entry wins.
      [`${v}:${both.hash}`]: { name: 'veraltet.pdf', at: both.createdAt },
      [`${miaVault}:${both.hash}`]: { name: 'mia-beide.pdf', at: '2026-02-03T04:05:06.000Z' },
      // Not (or no longer) assigned, and a vault that is gone: dropped.
      [`${v}:${'f'.repeat(64)}`]: { name: 'weg.pdf', at: both.createdAt },
      [`${'0'.repeat(16)}:${old.hash}`]: { name: 'fremd.pdf', at: both.createdAt },
    };
  });
  await service.close();

  const s2 = await restart(dir, token);
  assert.equal(s2.vaults.dir.fileInfo, undefined, 'the directory no longer holds them');
  const byHash = (vaultId: string): Map<string, string> => new Map(s2.vaults.filesOf(vaultId).map((f) => [f.hash, f.name]));
  assert.equal(byHash(v).get(old.hash), 'Plan 2027.pdf');
  assert.equal(byHash(v).get(both.hash), 'schon-da.pdf');
  assert.equal(byHash(miaVault).get(both.hash), 'mia-beide.pdf');
  assert.equal(s2.vaults.filesOf(v).find((f) => f.hash === old.hash)?.createdAt, '2026-01-02T03:04:05.000Z');
  assert.deepEqual(Object.keys(await record(s2, v)).sort(), [old.hash, both.hash].sort());
  assert.deepEqual(Object.keys(await record(s2, miaVault)), [both.hash]);
  await s2.close();

  // A second start changes nothing.
  const s3 = await restart(dir, token);
  assert.equal(new Map(s3.vaults.filesOf(v).map((f) => [f.hash, f.name])).get(old.hash), 'Plan 2027.pdf');
  assert.equal(s3.vaults.dir.fileInfo, undefined);
  await s3.close();
});

test('a record that opens with no key is set aside; the vault opens and shows neutral names for shared files', async () => {
  const { dir, service, token } = await boot();
  const mia = await service.createUser('Mia', 'member');
  const miaVault = service.vaults.personalOf(mia.id)?.id as string;
  const bytes = Buffer.from('shared again');
  const a = await service.files.put(bytes, 'a.pdf');
  await service.vaults.assignFile(a.hash, service.ownerVault, '', { name: a.name, at: a.createdAt });
  await service.vaults.assignFile(a.hash, miaVault, '', { name: 'm.pdf', at: a.createdAt });
  const path = infoPath(service, miaVault);
  await service.close();
  const { writeFile, readdir } = await import('node:fs/promises');
  await writeFile(path, randomBytes(80));
  const s2 = await restart(dir, token);
  assert.match(s2.vaults.filesOf(miaVault)[0]?.name ?? '', /^Anhang-/);
  assert.ok((await readdir(join(dir, 'vaults', miaVault))).some((f) => f.startsWith(`${ATTACHMENT_INFO_FILE}.unreadable-`)));
  await s2.close();
});
