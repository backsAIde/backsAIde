import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Keystore, lookupId } from '../src/crypto/keystore.js';
import { CryptoError, kdfStats, openDataKey, type SealedKey } from '../src/crypto/envelope.js';
import { Service } from '../src/service.js';

const token = (): string => randomBytes(32).toString('base64url');

async function tmpFile(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'bsa-ksl-')), 'keys.json');
}

/** Scrypt runs that `fn` starts. */
async function runs(fn: () => Promise<unknown>): Promise<number> {
  const before = kdfStats.runs;
  await fn();
  return kdfStats.runs - before;
}

interface FileEntry { id: string; lookup?: string; sealed: SealedKey }

test('a wrong key costs no scrypt run per entry, a right key exactly one', async () => {
  const p = await tmpFile();
  const tokens = [token(), token(), token(), token(), token()];
  const { store, dataKey } = await Keystore.create(p, tokens[0] as string, 'eins');
  for (const t of tokens.slice(1)) await store.addEntry(dataKey, t, 'weiterer');
  const loaded = await Keystore.load(p);
  assert.ok((await runs(() => loaded.unlock(token()))) <= 1, 'an unknown key must not try every entry');
  assert.equal(await loaded.unlock(token()), null);
  const opened: { key: Buffer | undefined } = { key: undefined };
  assert.equal(await runs(async () => (opened.key = (await loaded.unlock(tokens[3] as string))?.dataKey)), 1);
  assert.deepEqual(opened.key, dataKey);
});

test('keystores from before 5.6.2 keep working and learn the lookup id on the next use', async () => {
  const p = await tmpFile();
  const [a, b, c] = [token(), token(), token()];
  const { store, dataKey } = await Keystore.create(p, a, 'eins');
  await store.addEntry(dataKey, b, 'zwei');
  await store.addEntry(dataKey, c, 'drei');
  // Strip the lookup ids, as in a file written by 5.6.1.
  const file = JSON.parse(await readFile(p, 'utf8')) as { entries: FileEntry[] };
  for (const e of file.entries) delete e.lookup;
  await writeFile(p, JSON.stringify(file));

  const old = await Keystore.load(p);
  assert.deepEqual((await old.unlock(b))?.dataKey, dataKey, 'an old key opens without any change by the user');
  const after = JSON.parse(await readFile(p, 'utf8')) as { entries: FileEntry[] };
  assert.equal(after.entries[1]?.lookup, lookupId(b), 'the entry learned its lookup id');
  assert.equal(after.entries[0]?.lookup, undefined, 'the others wait for their own next use');

  // Once learned, that key needs one scrypt run; an unknown key only tries the entries that still have no lookup id.
  const reloaded = await Keystore.load(p);
  assert.equal(await runs(() => reloaded.unlock(b)), 1);
  assert.equal(await runs(() => reloaded.unlock(token())), 2);
  await reloaded.unlock(a);
  await reloaded.unlock(c);
  assert.equal(await runs(() => reloaded.unlock(token())), 0, 'all entries migrated: a wrong key costs nothing');
});

test('the lookup id cannot open the data key, and weak secrets get none', async () => {
  const p = await tmpFile();
  const t = token();
  const { store, dataKey } = await Keystore.create(p, t, 'eins');
  await store.addEntry(dataKey, 'kurzes-passwort', 'schwach');
  const file = JSON.parse(await readFile(p, 'utf8')) as { entries: FileEntry[] };
  const [strong, weak] = file.entries;
  assert.ok(strong?.lookup);
  assert.notEqual(strong.lookup, createHash('sha256').update(t).digest('base64url'), 'domain-separated, not the plain hash');
  await assert.rejects(openDataKey(strong.sealed, strong.lookup), CryptoError);
  assert.equal(weak?.lookup, undefined, 'a secret that is not 256 random bits is never put next to a fast hash');
  assert.deepEqual((await (await Keystore.load(p)).unlock('kurzes-passwort'))?.dataKey, dataKey);
});

test('a waiting emergency key is found by its lookup id but refused until its time, measured by the given clock', async () => {
  let now = 1_000_000;
  const p = await tmpFile();
  const { store, dataKey } = await Keystore.create(p, token(), 'eins', () => now);
  const t = token();
  await store.addEntry(dataKey, t, 'Notfall', true, now + 5000);
  assert.equal(await runs(async () => assert.equal(await store.unlock(t), null)), 0);
  now += 5000;
  assert.equal((await store.unlock(t))?.reserve, true);
});

test('the whole server runs only a limited number of key checks at once and turns the rest away without counting them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ksl-'));
  const first = await new Service({ dataDir: dir }).initialize('Test');
  assert.ok(first);
  // A restarted server: nothing is cached, every check below needs a scrypt run.
  const s = new Service({ dataDir: dir, keyChecks: { active: 1, queued: 1 } });
  assert.equal(await s.initialize('Test'), null);
  const r = await Promise.all(['10.0.0.1', '10.0.0.2', '10.0.0.3'].map((addr) => s.authenticate(first.token, addr)));
  assert.equal(typeof r[0], 'object');
  assert.equal(typeof r[1], 'object', 'the second one waited for its turn');
  assert.equal(r[2], 'busy');
  assert.equal(typeof (await s.authenticate(first.token, '10.0.0.3')), 'object');
});

test('a token typed with NFKC-equivalent characters still opens its entry, as before', async () => {
  const p = await tmpFile();
  const t = token().replace(/^./, 'A');
  const { dataKey } = await Keystore.create(p, t, 'eins');
  const fullWidthA = 'Ａ' + t.slice(1);
  assert.deepEqual((await (await Keystore.load(p)).unlock(fullWidthA))?.dataKey, dataKey);
});

test('a key revoked while its check is running does not get in', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ksl-'));
  const s1 = new Service({ dataDir: dir });
  const first = await s1.initialize('Test');
  assert.ok(first);
  const k2 = await s1.addToken('Handy 2');
  const s = new Service({ dataDir: dir });
  await s.initialize('Test');
  assert.equal(typeof (await s.authenticate(first.token, '10.0.0.1')), 'object');
  const checking = s.authenticate(k2.token, '10.0.0.2');
  await new Promise((r) => setTimeout(r, 15)); // the scrypt run of the check is under way
  await s.revokeToken(k2.id);
  assert.equal(await checking, null);
  assert.equal(await s.authenticate(k2.token, '10.0.0.2'), null);
});
