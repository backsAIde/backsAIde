import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openKeyring, openVaultKey } from '../src/app/keyrings.js';
import { decrypt, encrypt } from '../src/crypto/envelope.js';
import { Keystore, newKeyToken, tokenKeyId } from '../src/crypto/keystore.js';
import { rekeyDataDir } from '../src/crypto/rotate-master.js';
import { createHttpServer } from '../src/http.js';
import { MAX_PREV_KEYS, Service } from '../src/service.js';
import { Directory, type VaultRec } from '../src/users/directory.js';
import type { CommunityStore } from '../src/storage/community.js';
import { FileStore } from '../src/vault/files.js';

/**
 * 8.2.1, findings B1 to B6 of the security review 8.2: durable keys.json, admin copies of the master key after delete
 * and demotion, rotation of the user key on a revoke (with the sealing again at the next use), rotation of the master
 * key (staged, finished at the next start, resumable after a crash), attachments written durably and opened leniently,
 * no data of the first uploader on a deduplicated attachment, strict types in keys.json.
 */

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true }).catch(() => undefined);
});

async function tempDir(prefix: string): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

async function boot(): Promise<{ dir: string; service: Service; token: string }> {
  const dir = await tempDir('bsa-rot-');
  const service = new Service({ dataDir: dir });
  const first = await service.initialize('Laptop');
  if (!first) throw new Error('no key');
  return { dir, service, token: first.token };
}

async function restart(dir: string): Promise<Service> {
  const s = new Service({ dataDir: dir });
  assert.equal(await s.initialize('x'), null);
  assert.ok(s.isLocked);
  return s;
}

async function unlock(s: Service, token: string): Promise<void> {
  const r = await s.authenticate(token, `c-${randomBytes(4).toString('hex')}`);
  assert.ok(r && typeof r === 'object', `the key opens the server (${String(r)})`);
  assert.equal(s.isLocked, false);
}

const keysFile = async (dir: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(join(dir, 'keys.json'), 'utf8')) as Record<string, unknown>;

async function walk(dir: string, base = ''): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(join(dir, e.name), rel)));
    else out.push(rel);
  }
  return out;
}

// ---- B1 ----

test('B1: keys.json is written through a temp file with a random part that never stays behind', async () => {
  const dir = await tempDir('bsa-ks-');
  const { token } = newKeyToken();
  const { store } = await Keystore.create(join(dir, 'keys.json'), token, 'A');
  const id = tokenKeyId(token) as string;
  await Promise.all(Array.from({ length: 20 }, (_, i) => store.setFlag(id, 'mcp', i % 2 === 0)));
  assert.deepEqual((await readdir(dir)).sort(), ['keys.json']);
  assert.ok(await Keystore.load(join(dir, 'keys.json')));
});

// ---- B6 ----

test('B6: keys.json with a flag of the wrong type counts as damaged (notBefore as text, mcp as text, admins with a number)', async () => {
  const dir = await tempDir('bsa-ks6-');
  const path = join(dir, 'keys.json');
  const { token } = newKeyToken();
  await Keystore.create(path, token, 'A');
  const good = JSON.parse(await readFile(path, 'utf8')) as { entries: Record<string, unknown>[] } & Record<string, unknown>;
  const bad = (change: (f: typeof good) => void): string => {
    const f = structuredClone(good);
    change(f);
    return JSON.stringify(f);
  };
  for (const text of [
    bad((f) => { (f.entries[0] as Record<string, unknown>).notBefore = '0'; }),
    bad((f) => { (f.entries[0] as Record<string, unknown>).notBefore = Number.NaN; }),
    bad((f) => { (f.entries[0] as Record<string, unknown>).mcp = 'yes'; }),
    bad((f) => { (f.entries[0] as Record<string, unknown>).preapproved = 1; }),
    bad((f) => { (f.entries[0] as Record<string, unknown>).reserve = 'true'; }),
    bad((f) => { f.emergencyOff = 'no'; }),
    bad((f) => { f.admins = [1]; }),
    bad((f) => { f.rekeyUsers = 'u'; }),
  ]) {
    await writeFile(path, text);
    await assert.rejects(Keystore.load(path), /damaged/);
  }
  // Every value the server writes itself still loads.
  await writeFile(path, bad((f) => {
    Object.assign(f.entries[0] as Record<string, unknown>, { notBefore: 5, mcp: true, preapproved: true, reserve: true, confirmed: false, rewrap: true, staleSince: 3 });
    Object.assign(f, { emergencyOff: true, reserveUsedAt: new Date().toISOString(), admins: ['x'], nextAdmins: ['y'], rekeyUsers: ['u'], masterRotatedAt: 'now' });
  }));
  assert.ok(await Keystore.load(path));
});

// ---- B4 / B5 ----

test('B4: a damaged attachment record is skipped with a log line instead of stopping the server', async () => {
  const dir = await tempDir('bsa-files-');
  const key = randomBytes(32);
  const s = await FileStore.open(dir, key);
  const meta = await s.put(Buffer.from('hello world'), 'a.txt');
  await writeFile(join(dir, `${'ab'.repeat(32)}.meta`), randomBytes(40));
  await writeFile(join(dir, `${'cd'.repeat(32)}.meta`), Buffer.alloc(0));
  const lines: string[] = [];
  const again = await FileStore.open(dir, key, {}, (m) => lines.push(m));
  assert.equal(lines.length, 2);
  assert.deepEqual(again.list().map((f) => f.hash), [meta.hash]);
  assert.equal((await again.get(meta.hash))?.data.toString(), 'hello world');
  assert.ok(!(await readdir(dir)).some((f) => f.endsWith('.tmp')));
});

test('B5: uploading bytes that are stored already gives the caller its own name and time, not the first upload\'s', async () => {
  const dir = await tempDir('bsa-files5-');
  const s = await FileStore.open(dir, randomBytes(32));
  const first = await s.put(Buffer.from('same bytes'), 'secret-plan.pdf');
  await new Promise((r) => setTimeout(r, 15));
  const second = await s.put(Buffer.from('same bytes'), 'mine.pdf');
  assert.equal(second.hash, first.hash);
  assert.equal(second.name, 'mine.pdf');
  assert.equal(second.size, 10);
  assert.ok(second.createdAt > first.createdAt, 'the time of this upload, not of the first one');
  assert.equal(s.meta(first.hash)?.name, 'secret-plan.pdf', 'the stored record is unchanged');
});

// ---- B2 ----

test('B2: demoting an admin and deleting an admin remove their copies of the master key', async () => {
  const { service } = await boot();
  const ks = service.keys.keystore as Keystore;
  const master = service.keys.masterKey as Buffer;
  const ann = await service.createUser('Ann', 'admin');
  const annKey = await service.keyrings.userKey(ann.id);
  assert.ok(ks.masterFor(annKey)?.equals(master), 'a new admin gets a copy at once');
  await service.updateUser(ann.id, { role: 'member' });
  assert.equal(ks.masterFor(annKey), null, 'demoted: the copy is gone');

  const bob = await service.createUser('Bob', 'admin');
  await service.addToken('Bob 1', { userId: bob.id });
  const b2 = await service.addToken('Bob 2', { userId: bob.id });
  const bobOld = await service.keyrings.userKey(bob.id);
  await service.revokeToken(b2.id);
  const bobNew = await service.keyrings.userKey(bob.id);
  assert.ok(ks.masterFor(bobOld) && ks.masterFor(bobNew), 'old and new user key reach the master key while Bob 1 waits');
  const before = ((await keysFile(service.dataDir)).admins as string[]).length;
  await service.deleteUser(bob.id);
  assert.equal(ks.masterFor(bobOld), null);
  assert.equal(ks.masterFor(bobNew), null);
  assert.equal(((await keysFile(service.dataDir)).admins as string[]).length, before - 2);
  assert.ok(ks.masterFor(await service.keyrings.userKey(service.users.owner().id)), 'the owner keeps theirs');
  await service.close();
});

test('B2: demoting an admin whose earlier user key still waits removes that copy too', async () => {
  const { service } = await boot();
  const ks = service.keys.keystore as Keystore;
  const ann = await service.createUser('Ann', 'admin');
  await service.addToken('A1', { userId: ann.id });
  const a2 = await service.addToken('A2', { userId: ann.id });
  const old = await service.keyrings.userKey(ann.id);
  await service.revokeToken(a2.id);
  assert.ok(ks.masterFor(old));
  await service.updateUser(ann.id, { role: 'member' });
  assert.equal(ks.masterFor(old), null);
  assert.equal(ks.masterFor(await service.keyrings.userKey(ann.id)), null);
  await service.close();
});

// ---- B3a: user key rotation ----

test('B3a: revoking a device gives the admin a new user key; the old key no longer opens the keyring, and the other device is sealed again at its next use', async () => {
  const { dir, service, token } = await boot();
  const owner = service.users.owner().id;
  const firstId = tokenKeyId(token) as string;
  const phone = await service.addToken('Phone', { userId: owner });
  await service.save('a.md', 'hello', null, false);
  const oldKey = await service.keyrings.userKey(owner);
  const ks = service.keys.keystore as Keystore;
  await service.revokeToken(phone.id);

  const newKey = await service.keyrings.userKey(owner);
  assert.ok(!newKey.equals(oldKey), 'the user key changed');
  await assert.rejects(openKeyring(dir, owner, oldKey), 'a thief with the revoked key cannot open the new keyring');
  assert.ok((await openKeyring(dir, owner, newKey)).size >= 1);
  assert.ok(ks.anyRewrap([firstId]), 'the laptop still seals the old key and is marked');
  assert.ok(ks.masterFor(oldKey), 'until then the old key keeps its admin copy (else the laptop could not open the server after a restart)');
  assert.deepEqual(ks.pendingRekeys(), []);
  await service.close();

  // After a restart the laptop still opens the locked server, and is sealed again with the new key on the way.
  const s2 = await restart(dir);
  await unlock(s2, token);
  assert.equal(s2.vault.get('a.md')?.content, 'hello');
  const ks2 = s2.keys.keystore as Keystore;
  assert.equal(ks2.anyRewrap([firstId]), false);
  assert.equal(ks2.masterFor(oldKey), null, 'the old user key lost its copy of the master key');
  assert.deepEqual(s2.keyrings.prevKeys(owner), []);
  assert.equal(s2.users.user(owner)?.prevKeys, undefined);
  assert.equal(await s2.authenticate(phone.token, 'c-phone'), null, 'the revoked key stays out');
  await s2.close();

  // And again after that: the laptop now seals the new key itself.
  const s3 = await restart(dir);
  await unlock(s3, token);
  await s3.close();
});

test('B3a: the reserve key on paper (never used) still opens the locked server after a revoke', async () => {
  const { dir, service, token } = await boot();
  const owner = service.users.owner().id;
  const reserve = await service.createReserve();
  assert.ok(await service.confirmReserve(reserve.id));
  const phone = await service.addToken('Phone', { userId: owner });
  const old = await service.keyrings.userKey(owner);
  await service.revokeToken(phone.id);
  // A second revoke: two older user keys must both still work for waiting keys.
  const tablet = await service.addToken('Tablet', { userId: owner });
  await service.revokeToken(tablet.id);
  assert.equal(service.keyrings.prevKeys(owner).length, 2);
  assert.ok((service.keys.keystore as Keystore).masterFor(old));
  await service.close();
  const s2 = await restart(dir);
  const r = await s2.authenticate(reserve.token, 'c-reserve');
  assert.ok(r && typeof r === 'object' && r.reserve === true, 'the reserve key opens the server');
  assert.equal(s2.isLocked, false);
  // The laptop is still waiting: the earlier keys stay until it was used too.
  assert.ok(s2.keyrings.prevKeys(owner).length >= 1);
  await unlock(s2, token);
  assert.deepEqual(s2.keyrings.prevKeys(owner), [], 'all keys sealed again: earlier user keys gone');
  await s2.close();
});

test('B3a: a member\'s revoke changes their user key; their other device keeps working and is sealed again', async () => {
  const { dir, service } = await boot();
  const m = await service.createUser('Mia', 'member');
  const d1 = await service.addToken('Mia 1', { userId: m.id });
  const d2 = await service.addToken('Mia 2', { userId: m.id });
  const old = await service.keyrings.userKey(m.id);
  await service.revokeToken(d2.id);
  const now = await service.keyrings.userKey(m.id);
  assert.ok(!now.equals(old));
  await assert.rejects(openKeyring(dir, m.id, old));
  const ks = service.keys.keystore as Keystore;
  assert.ok(ks.anyRewrap([d1.id]));
  assert.equal(ks.masterFor(old), null, 'a member never reaches the master key');
  const session = await service.authenticate(d1.token, 'c-mia');
  assert.ok(session && typeof session === 'object' && session.userId === m.id);
  assert.equal(ks.anyRewrap([d1.id]), false);
  assert.deepEqual(service.keyrings.prevKeys(m.id), []);
  assert.equal(await service.authenticate(d2.token, 'c-mia2'), null);
  await service.close();
});

test('B3a: a stop between the revoke and the change of the user key is finished at the next start', async () => {
  const { dir, service, token } = await boot();
  const owner = service.users.owner().id;
  const phone = await service.addToken('Phone', { userId: owner });
  const old = await service.keyrings.userKey(owner);
  // What a crash right after the durable removal leaves: the entry gone, the user listed as due, nothing else changed.
  await (service.keys.keystore as Keystore).removeEntry(phone.id, owner);
  await service.close();
  const s2 = await restart(dir);
  await unlock(s2, token);
  assert.ok(!(await s2.keyrings.userKey(owner)).equals(old), 'the user key changed at the start');
  assert.deepEqual((s2.keys.keystore as Keystore).pendingRekeys(), []);
  await assert.rejects(openKeyring(dir, owner, old));
  assert.equal(await s2.authenticate(phone.token, 'c-phone'), null);
  await s2.close();
});

// ---- B3b: master key rotation ----

async function populate(service: Service): Promise<{ hash: string; memberId: string }> {
  const owner = service.users.owner().id;
  const vault = service.ownerVault;
  const p = { userId: owner, keyId: '', claude: false };
  await service.save('note.md', 'note body', null, false);
  const bytes = Buffer.from(`attachment ${randomBytes(8).toString('hex')}`);
  const meta = await service.files.put(bytes, 'a.bin');
  await service.vaults.assignFile(meta.hash, vault, '');
  const other = await service.files.put(Buffer.from('second attachment'), 'b.bin');
  await service.vaults.assignFile(other.hash, vault, '');
  await service.skills.put({ name: 'demo-skill', description: 'Demo', license: 'MIT', source: 'test', files: [{ path: 'SKILL.md', data: Buffer.from('---\nname: demo-skill\ndescription: Demo\n---\n\nBody\n') }] });
  await service.users.setSettings(owner, { theme: 'dark' });
  await service.vorgaenge.report(owner, { quelle: 'pc', titel: 'Ein Vorgang' });
  await service.workspace.put(p, service.notes, vault, { layout: { left: 'tree' } });
  await service.ext.store.setSecret(owner, 'API_KEY', 's3cret');
  await service.ext.store.audit({ user: owner, ext: 'x', vault, what: 'enabled', detail: 'test' });
  service.applications.setSettings({ enabled: true, intro: 'Willkommen' });
  const member = await service.createUser('Mia', 'member');
  await (await service.users.mfaFor(member.id)).begin('Mia');
  await (await service.users.mfaFor(owner)).begin('Owner');
  await service.users.setSettings(member.id, { theme: 'light' });
  // Review of 8.2.0 (L5): data of an extension in a vault, an outcome of an application, a further person's settings.
  await service.ext.store.changeData(vault, 'demo-ext', (d) => {
    d.data.count = 7;
  });
  (service.applications as unknown as { store: CommunityStore }).store.change({ outcomes: [{ id: 'a5a5a5a5a5a5a5a5', day: new Date().toISOString().slice(0, 10), textVersion: '1', outcome: 'zurueckgezogen' }] });
  const udo = await service.createUser('Udo', 'member');
  await service.users.setSettings(udo.id, { theme: 'contrast' });
  // Let the appended security line reach the disk.
  await new Promise((r) => setTimeout(r, 200));
  return { hash: meta.hash, memberId: member.id };
}

async function checkAll(s: Service, hash: string, memberId: string, oldMaster: Buffer): Promise<void> {
  const owner = s.users.owner().id;
  const vault = s.ownerVault;
  assert.equal(s.vault.get('note.md')?.content, 'note body');
  assert.equal(s.files.list().length, 2);
  assert.ok((await s.files.get(hash))?.data.toString().startsWith('attachment '));
  assert.ok((await s.skills.files('demo-skill')).get('SKILL.md')?.toString().includes('Body'));
  assert.deepEqual(await s.users.getSettings(owner), { theme: 'dark' });
  assert.deepEqual(await s.users.getSettings(memberId), { theme: 'light' });
  assert.equal((await s.vorgaenge.list(owner))[0]?.titel, 'Ein Vorgang');
  assert.deepEqual((await s.workspace.get({ userId: owner, keyId: '', claude: false }, s.notes, vault)).layout, { left: 'tree' });
  assert.equal(await s.ext.store.secretValue(owner, 'API_KEY'), 's3cret');
  assert.ok(s.ext.store.auditLog('security').some((e) => e.what === 'enabled'));
  assert.equal(s.applications.settings.intro, 'Willkommen');
  assert.equal((await s.ext.store.data(vault, 'demo-ext')).data.count, 7);
  assert.equal(s.applications.list().outcomes.zurueckgezogen, 1);
  const udo = s.users.users().find((u) => u.name === 'Udo')?.id as string;
  assert.deepEqual(await s.users.getSettings(udo), { theme: 'contrast' });
  // Nothing was put aside as unreadable, and the old master key opens nothing any more.
  const files = await walk(s.dataDir);
  assert.deepEqual(files.filter((f) => /\.broken-|\.bad|\.rekey\.tmp$/.test(f)), []);
  assert.equal(await Directory.open(s.dataDir, oldMaster).catch(() => 'refused'), 'refused');
  const master = s.keys.masterKey as Buffer;
  for (const [f, aad] of [['operator.bin', 'backsaide:operator:v1'], ['license.bin', 'backsaide:license:v1'], ['mfa.bin', 'backsaide:mfa:v1'], [`mfa/${memberId}.bin`, `backsaide:mfa:v1:mfa/${memberId}.bin`], ['settings.bin', 'backsaide:settings:v1'], [`settings/${memberId}.bin`, `backsaide:settings:v1:${memberId}`], [`settings/${udo}.bin`, `backsaide:settings:v1:${udo}`], [`ext/data/${vault}/demo-ext.bin`, `backsaide:ext:v1:data:${vault}:demo-ext`]] as const) {
    const blob = await readFile(join(s.dataDir, f)).catch(() => null);
    if (!blob) {
      // The files of 8.2.0 review L5 must exist (the check would pass silently otherwise).
      assert.ok(!f.startsWith('settings/') && !f.startsWith('ext/'), `${f} missing`);
      continue;
    }
    assert.ok(decrypt(master, blob, Buffer.from(aad)), f);
    assert.throws(() => decrypt(oldMaster, blob, Buffer.from(aad)), f);
  }
}

test('B3b: master key rotation: staged by an admin, done at the next start, everything readable, the old key opens nothing', async () => {
  const { dir, service, token } = await boot();
  const { hash, memberId } = await populate(service);
  const oldMaster = service.keys.masterKey as Buffer;
  const owner = service.users.owner().id;
  const oldOwnerKey = await service.keyrings.userKey(owner);
  const oldMemberKey = await service.keyrings.userKey(memberId);
  const oldVaultKey = openVaultKey(oldMaster, service.vaults.vault(service.ownerVault) as VaultRec);
  assert.deepEqual(service.masterKeyStatus(), { pending: false, rotatedAt: null, legacyKeys: 0, waitingKeys: 0, waitingReserve: 0 });
  assert.equal(await service.stageMasterRotation(), 'staged');
  assert.equal(await service.stageMasterRotation(), 'pending');
  assert.ok(service.masterKeyStatus().pending);
  // Staged only: the running server keeps the old key and works on.
  await service.save('later.md', 'written while staged', null, false);
  const admin2 = await service.createUser('Zoe', 'admin');
  const zoeToken = (await service.addToken('Zoe', { userId: admin2.id })).token;
  await service.close();

  const s2 = await restart(dir);
  await unlock(s2, token);
  assert.ok(!(s2.keys.masterKey as Buffer).equals(oldMaster), 'a new master key is in use');
  await checkAll(s2, hash, memberId, oldMaster);
  assert.equal(s2.vault.get('later.md')?.content, 'written while staged');
  const kf = await keysFile(dir);
  assert.equal(kf.nextAdmins, undefined);
  assert.equal(typeof kf.masterRotatedAt, 'string');
  assert.equal(s2.masterKeyStatus().pending, false);
  // Whoever held the old master key knew every user key and vault key of that time: they all changed too.
  const newMaster = s2.keys.masterKey as Buffer;
  assert.ok(!(await s2.keyrings.userKey(owner)).equals(oldOwnerKey));
  assert.ok(!(await s2.keyrings.userKey(memberId)).equals(oldMemberKey));
  const vaultRec = s2.vaults.vault(s2.ownerVault) as VaultRec;
  assert.ok(!openVaultKey(newMaster, vaultRec).equals(oldVaultKey), 'the vault has a new data key');
  assert.equal(vaultRec.rotatePending, undefined);
  assert.equal((s2.keys.keystore as Keystore).masterFor(oldMemberKey), null);
  assert.deepEqual((s2.keys.keystore as Keystore).pendingRekeys(), []);
  // The owner's laptop that unlocked is sealed again already; Zoe's key still waits (and keeps working).
  assert.equal(s2.masterKeyStatus().waitingKeys, 1);
  await s2.close();

  // A second start: nothing to do, still readable; an admin made while it was staged opens the server too, and with
  // that every admin key seals the current user key: the earlier ones lose their copies of the master key.
  const s3 = await restart(dir);
  await unlock(s3, zoeToken);
  await checkAll(s3, hash, memberId, oldMaster);
  assert.equal(s3.masterKeyStatus().waitingKeys, 0);
  assert.equal((s3.keys.keystore as Keystore).masterFor(oldOwnerKey), null);
  await s3.close();
});

test('B3b: a crash in the middle of the re-encryption is finished at the next start', async () => {
  const { dir, service, token } = await boot();
  const { hash, memberId } = await populate(service);
  const oldMaster = service.keys.masterKey as Buffer;
  assert.equal(await service.stageMasterRotation(), 'staged');
  const next = service.keys.nextMaster as Buffer;
  await service.close();
  const before = await tempDir('bsa-rot-old-');
  await cp(dir, before, { recursive: true });
  await rekeyDataDir(dir, oldMaster, next);
  // Put back what a crash half way could leave: one directory copy, one settings file and one attachment (old name, old
  // key, next to its moved new copy) still as before.
  for (const f of ['meta/directory.copy', 'settings.bin']) await cp(join(before, f), join(dir, f));
  const oldFiles = (await readdir(join(before, 'files'))).filter((f) => f.endsWith('.meta')).slice(0, 1);
  for (const f of oldFiles) {
    await cp(join(before, 'files', f), join(dir, 'files', f));
    await cp(join(before, 'files', `${f.slice(0, -5)}.bin`), join(dir, 'files', `${f.slice(0, -5)}.bin`));
  }
  assert.ok((await keysFile(dir)).nextAdmins, 'keys.json still says: staged');

  const s2 = await restart(dir);
  await unlock(s2, token);
  assert.ok((s2.keys.masterKey as Buffer).equals(next));
  await checkAll(s2, hash, memberId, oldMaster);
  assert.equal((await readdir(join(dir, 'files'))).filter((f) => f.endsWith('.meta')).length, 2, 'the old copy of the moved attachment is gone');
  await s2.close();
});

test('B3b: a crash before anything was re-encrypted is finished at the next start', async () => {
  const { dir, service, token } = await boot();
  const { hash, memberId } = await populate(service);
  const oldMaster = service.keys.masterKey as Buffer;
  await service.stageMasterRotation();
  await service.close();
  // Nothing done yet: the unlocking key brings the new master key.
  const s2 = await restart(dir);
  await unlock(s2, token);
  await checkAll(s2, hash, memberId, oldMaster);
  await s2.close();
});

test('B3b: refused while keys of 6.0 or older exist (they seal the master key itself)', async () => {
  const { service } = await boot();
  const ks = service.keys.keystore as Keystore;
  await ks.addEntry(service.keys.masterKey as Buffer, newKeyToken().token, 'old', false, undefined, false);
  assert.equal(await service.stageMasterRotation(), 'legacy_keys');
  assert.equal(service.masterKeyStatus().legacyKeys, 1);
  assert.equal((await keysFile(service.dataDir)).nextAdmins, undefined);
  await service.close();
});

test('B3b: the browser route is for admins only and only in the browser', async () => {
  const { service, token } = await boot();
  const srv = createHttpServer(service);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const h = (t: string, d: string) => ({ authorization: `Bearer ${t}`, 'x-device': d, 'content-type': 'application/json' });
    const st = await fetch(`${base}/v2/master-key`, { headers: h(token, 'a'.repeat(32)) });
    assert.equal(st.status, 200);
    assert.equal(((await st.json()) as { pending: boolean }).pending, false);
    const app = await fetch(`${base}/v2/master-key/rotate`, { method: 'POST', headers: h(token, 'a'.repeat(32)) });
    assert.equal(app.status, 403);
    assert.equal(((await app.json()) as { error: string }).error, 'browser_only');
    const m = await service.createUser('Mia', 'member');
    const mt = await service.addToken('Mia', { userId: m.id });
    const mem = await fetch(`${base}/v2/master-key`, { headers: h(mt.token, 'b'.repeat(32)) });
    assert.ok(mem.status === 403 || mem.status === 401, `member refused (${mem.status})`);
    assert.equal(service.masterKeyStatus().pending, false);
  } finally {
    srv.close();
    await service.close();
  }
});

test('B3b: the rekey leaves a file that opens with neither key exactly as it was', async () => {
  const dir = await tempDir('bsa-rk-');
  const junk = randomBytes(64);
  await writeFile(join(dir, 'operator.bin'), junk);
  const r = await rekeyDataDir(dir, randomBytes(32), randomBytes(32));
  assert.deepEqual(r.unreadable, ['operator.bin']);
  assert.equal(createHash('sha256').update(await readFile(join(dir, 'operator.bin'))).digest('hex'), createHash('sha256').update(junk).digest('hex'));
});

test('B3b: a second rekey of a finished data folder rewrites nothing (every row and file opens with the new key)', async () => {
  const { dir, service } = await boot();
  await populate(service);
  service.applications.setSettings({ enabled: true, intro: 'Zweimal' });
  const oldMaster = service.keys.masterKey as Buffer;
  await service.close();
  const next = randomBytes(32);
  const first = await rekeyDataDir(dir, oldMaster, next);
  assert.ok(first.rekeyed > 0);
  assert.deepEqual(first.unreadable, []);
  const again = await rekeyDataDir(dir, oldMaster, next);
  assert.deepEqual(again, { rekeyed: 0, unreadable: [] });
});

test('B3b: a folder where community.sqlite would be is left alone', async () => {
  const dir = await tempDir('bsa-rk-c-');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(join(dir, 'community.sqlite'));
  assert.deepEqual(await rekeyDataDir(dir, randomBytes(32), randomBytes(32)), { rekeyed: 0, unreadable: [] });
});

// ---- follow-ups: trial entry, older backups, restart, attachment listings ----

test('B3b: the old trial entry is sealed again, and backups from before the rotation are checked with their own key', async () => {
  const { dir, service, token } = await boot();
  await populate(service);
  const oldMaster = service.keys.masterKey as Buffer;
  // The trial start of 6.9 and before, as that version sealed it.
  const kf = await keysFile(dir);
  kf.trial = encrypt(oldMaster, Buffer.from('1700000000000'), Buffer.from('backsaide:trial:v1')).toString('base64');
  await writeFile(join(dir, 'keys.json'), JSON.stringify(kf));
  await service.close();
  const s1 = await restart(dir);
  await unlock(s1, token);
  const bk = await tempDir('bsa-rot-bk-');
  await s1.zustand.setTargets({ primary: bk });
  await (await s1.zustand.startBackupNow()).done;
  assert.equal(await s1.stageMasterRotation(), 'staged');
  await s1.close();

  const s2 = await restart(dir);
  await unlock(s2, token);
  const master = s2.keys.masterKey as Buffer;
  const after = await keysFile(dir);
  assert.equal(decrypt(master, Buffer.from(after.trial as string, 'base64'), Buffer.from('backsaide:trial:v1')).toString(), '1700000000000');
  assert.ok((s2.keys.keystore as Keystore).retiredMasters(master)[0]?.equals(oldMaster));
  const rt = await (await s2.zustand.startRestoreTest()).done;
  assert.equal(rt.result, 'ok', JSON.stringify(rt));
  assert.equal(rt.directory, 'old-key');
  await s2.close();

  // Without the earlier key (not kept): reported as made before the renewal, not as a failure.
  const k2 = await keysFile(dir);
  delete k2.retired;
  await writeFile(join(dir, 'keys.json'), JSON.stringify(k2));
  const s3 = await restart(dir);
  await unlock(s3, token);
  const rt3 = await (await s3.zustand.startRestoreTest()).done;
  assert.equal(rt3.result, 'ok', JSON.stringify(rt3));
  assert.equal(rt3.directory, 'other-key');
  await s3.close();
});

test('B3b: "restart now" only while a rotation waits and only where a service manager starts the server again', async () => {
  const { service } = await boot();
  const { v2Routes } = await import('../src/api/rest/v2.js');
  let restarted = 0;
  const route = (restartsItself: boolean) => v2Routes({ selfTls: () => null, updater: { status: async () => ({ enabled: false, current: '', available: null, restartsItself, pending: null }), apply: async () => '', restartsItself, restartNow: () => { restarted++; } } }).find((r) => r.path === '/v2/master-key/restart');
  const call = async (restartsItself: boolean): Promise<number> => {
    let status = 0;
    const res = { writeHead: (s: number) => { status = s; return res; }, setHeader: () => undefined, end: () => undefined, getHeader: () => undefined };
    try {
      await (route(restartsItself) as unknown as { run(c: unknown): Promise<void> | void }).run({ res, service });
    } catch (e) {
      return (e as { status: number }).status;
    }
    return status;
  };
  assert.equal(await call(true), 409, 'nothing staged');
  await service.stageMasterRotation();
  assert.equal(await call(false), 409, 'no service manager restarts it');
  assert.equal(await call(true), 200);
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(restarted, 1, 'stores closed, then the process ends for the service manager');
});

test('B5: attachment listings show each vault its own name and time, never another vault\'s uploader\'s', async () => {
  const { service } = await boot();
  const owner = service.users.owner().id;
  const mia = await service.createUser('Mia', 'member');
  const miaVault = service.vaults.personalOf(mia.id)?.id as string;
  const bytes = Buffer.from('shared bytes');
  const a = await service.files.put(bytes, 'owner-secret-plan.pdf');
  await service.vaults.assignFile(a.hash, service.ownerVault, '', { name: a.name, at: a.createdAt });
  await new Promise((r) => setTimeout(r, 15));
  const b = await service.files.put(bytes, 'mia.pdf');
  await service.vaults.assignFile(b.hash, miaVault, '', { name: b.name, at: b.createdAt });
  const mine = service.vaults.filesOf(miaVault);
  assert.equal(mine[0]?.name, 'mia.pdf');
  assert.equal(mine[0]?.createdAt, b.createdAt);
  assert.equal(service.vaults.filesOf(service.ownerVault)[0]?.name, 'owner-secret-plan.pdf');
  assert.equal(service.vaults.fileNameFor({ userId: mia.id, keyId: '', claude: false }, a), 'mia.pdf');
  // An assignment from before 8.2.1 (no record per vault) of a shared file: neutral name, never the other uploader's.
  await service.vaults.unassignFile(b.hash, miaVault);
  await service.vaults.assignFile(b.hash, miaVault);
  const neutral = service.vaults.filesOf(miaVault)[0];
  assert.match(neutral?.name ?? '', /^Anhang-[0-9a-f]{8}\.pdf$/);
  assert.notEqual(neutral?.createdAt, a.createdAt);
  void owner;
  await service.close();
});

test('8.2.0 review L4: a key the server replaces itself (Claude reconnect, agent and Rechner notes keys) does not change the user key', async () => {
  const { service } = await boot();
  const owner = service.users.owner().id;
  const before = await service.keyrings.userKey(owner);
  const claude = await service.addToken('Claude', { mcp: true, userId: owner });
  await service.replaceServerKey(claude.id);
  assert.ok((await service.keyrings.userKey(owner)).equals(before));
  assert.deepEqual((service.keys.keystore as Keystore).pendingRekeys(), []);
  assert.deepEqual(service.keyrings.prevKeys(owner), []);
  // The places where the server renews its own keys say so; a person's revoke (default) still changes the key.
  const oauth = await readFile('packages/server/src/oauth.ts', 'utf8');
  assert.match(oauth, /for \(const id of old\) await service\.replaceServerKey\(id\)/);
  assert.match(oauth, /await service\.revokeToken\(rec\.usedKeyId\);/, 'a stolen code redeemed twice still rotates');
  const gate = await readFile('packages/server/src/ext/agentgate.ts', 'utf8');
  assert.match(gate, /if \(rec && valid\) await this\.service\.replaceServerKey\(rec\.keyId\)/);
  assert.match(gate, /await this\.service\.replaceServerKey\(rec\.mcpKeyId\)/);
  assert.match(gate, /if \(revokeDevice\) await this\.service\.revokeToken\(keyId\)/);
  const phone = await service.addToken('Phone', { userId: owner });
  await service.revokeToken(phone.id);
  assert.ok(!(await service.keyrings.userKey(owner)).equals(before));
  await service.close();
});

test('8.2.0 review L4: with a reserve key that is never used, earlier user keys and admin copies stay bounded; the reserve key still opens', async () => {
  const { dir, service, token } = await boot();
  const owner = service.users.owner().id;
  const reserve = await service.createReserve();
  assert.ok(await service.confirmReserve(reserve.id));
  for (let i = 0; i < 12; i++) {
    const phone = await service.addToken(`Phone ${i}`, { userId: owner });
    await service.revokeToken(phone.id);
    // The laptop is used after every revoke, so only the reserve key keeps waiting.
    const r = await service.authenticate(token, `c-l4-${i}`);
    assert.ok(r && typeof r === 'object');
    assert.ok(service.keyrings.prevKeys(owner).length <= MAX_PREV_KEYS, `round ${i}: ${service.keyrings.prevKeys(owner).length} earlier keys`);
    assert.ok(((await keysFile(dir)).admins as string[]).length <= MAX_PREV_KEYS + 1, `round ${i}: admin copies`);
  }
  assert.equal(service.masterKeyStatus().waitingReserve, 1, 'the admin page names the waiting reserve key');
  await service.close();
  const s2 = await restart(dir);
  const r = await s2.authenticate(reserve.token, 'c-reserve');
  assert.ok(r && typeof r === 'object' && r.reserve === true, 'the reserve key still opens the server');
  assert.equal(s2.masterKeyStatus().waitingReserve, 0);
  await unlock(s2, token);
  assert.deepEqual(s2.keyrings.prevKeys(owner), [], 'everything sealed again: earlier user keys gone');
  assert.equal(((await keysFile(dir)).admins as string[]).length, 1);
  await s2.close();
});
