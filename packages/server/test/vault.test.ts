import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault, VaultError, normalizePath } from '../src/vault/vault.js';
import { CryptoError, newDataKey } from '../src/crypto/envelope.js';

async function open(key = newDataKey()) {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-v-'));
  return { dir, key, vault: await Vault.open(dir, key) };
}

test('write, read, list', async () => {
  const { vault } = await open();
  const r = await vault.put('Ideen/Kalender.md', 'Grüße', null);
  assert.ok(r.ok && r.note.rev === 1);
  assert.equal(vault.get('Ideen/Kalender.md')?.content, 'Grüße');
  assert.deepEqual(vault.list().map((n) => n.path), ['Ideen/Kalender.md']);
});

test('file on disk contains no plaintext and no path', async () => {
  const { vault, dir } = await open();
  await vault.put('Geheim/Plan.md', 'Streng vertraulich', null);
  const f = (await readdir(dir))[0] ?? '';
  const raw = (await readFile(join(dir, f))).toString('latin1');
  assert.ok(!raw.includes('vertraulich') && !f.includes('Plan'));
});

test('update needs the current rev, stale rev conflicts', async () => {
  const { vault } = await open();
  const a = await vault.put('a.md', 'eins', null);
  assert.ok(a.ok);
  const b = await vault.put('a.md', 'zwei', a.note.rev);
  assert.ok(b.ok && b.note.rev === 2);
  const stale = await vault.put('a.md', 'drei', a.note.rev);
  assert.ok(!stale.ok && stale.current?.content === 'zwei');
  assert.equal(vault.get('a.md')?.content, 'zwei');
});

test('creating over an existing note conflicts', async () => {
  const { vault } = await open();
  await vault.put('a.md', 'eins', null);
  const r = await vault.put('a.md', 'neu', null);
  assert.ok(!r.ok);
});

test('delete leaves a tombstone that changes() reports', async () => {
  const { vault } = await open();
  const a = await vault.put('a.md', 'eins', null);
  assert.ok(a.ok);
  const d = await vault.delete('a.md', a.note.rev);
  assert.ok(d.ok && d.note.deleted);
  assert.equal(vault.get('a.md'), null);
  assert.deepEqual(vault.list(), []);
  const ch = vault.changes(1);
  assert.equal(ch.length, 1);
  assert.ok(ch[0]?.deleted);
});

test('delete with a stale rev conflicts and keeps the note', async () => {
  const { vault } = await open();
  const a = await vault.put('a.md', 'eins', null);
  assert.ok(a.ok);
  await vault.put('a.md', 'zwei', a.note.rev);
  const d = await vault.delete('a.md', a.note.rev);
  assert.ok(!d.ok);
  assert.equal(vault.get('a.md')?.content, 'zwei');
});

test('a deleted note can be created again', async () => {
  const { vault } = await open();
  const a = await vault.put('a.md', 'eins', null);
  assert.ok(a.ok);
  await vault.delete('a.md', a.note.rev);
  const r = await vault.put('a.md', 'wieder', null);
  assert.ok(r.ok && r.note.rev === 3);
});

test('changes(since) returns only newer changes in order', async () => {
  const { vault } = await open();
  await vault.put('a.md', '1', null);
  await vault.put('b.md', '2', null);
  await vault.put('c.md', '3', null);
  assert.deepEqual(vault.changes(1).map((n) => n.path), ['b.md', 'c.md']);
  assert.deepEqual(vault.changes(3), []);
});

test('revisions stay unique under parallel writes', async () => {
  const { vault } = await open();
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => vault.put(`n${i}.md`, 'x', null)));
  const revs = rs.map((r) => (r.ok ? r.note.rev : -1)).sort((a, b) => a - b);
  assert.deepEqual(revs, Array.from({ length: 20 }, (_, i) => i + 1));
});

test('state survives reopen, including the counter', async () => {
  const { vault, dir, key } = await open();
  await vault.put('a.md', 'eins', null);
  const b = await vault.put('b.md', 'zwei', null);
  assert.ok(b.ok);
  await vault.delete('b.md', b.note.rev);
  const again = await Vault.open(dir, key);
  assert.equal(again.revision, 3);
  assert.equal(again.get('a.md')?.content, 'eins');
  assert.equal(again.get('b.md'), null);
  const c = await again.put('c.md', 'x', null);
  assert.ok(c.ok && c.note.rev === 4);
});

test('wrong key cannot open the vault', async () => {
  const { vault, dir } = await open();
  await vault.put('a.md', 'eins', null);
  await assert.rejects(Vault.open(dir, newDataKey()), CryptoError);
});

test('swapped files are detected', async () => {
  const { vault, dir, key } = await open();
  await vault.put('a.md', 'eins', null);
  await vault.put('b.md', 'zwei', null);
  const [f1, f2] = (await readdir(dir)).sort();
  assert.ok(f1 && f2);
  const b1 = await readFile(join(dir, f1));
  await writeFile(join(dir, f1), await readFile(join(dir, f2)));
  await writeFile(join(dir, f2), b1);
  await assert.rejects(Vault.open(dir, key), CryptoError);
});

test('unsafe paths are rejected', () => {
  const bad = ['', '../x.md', 'a/../b.md', '/abs.md', 'C:/x.md', 'a\\b.md', 'a//b.md', './a.md', 'a\u0000b.md'];
  for (const p of bad) assert.throws(() => normalizePath(p), VaultError, p);
  assert.equal(normalizePath('Ordner/Übung.md'), 'Ordner/Übung.md');
});

test('overwritten and deleted notes keep versions, restore works', async () => {
  const { vault } = await open();
  const a = await vault.put('a.md', 'eins', null);
  assert.ok(a.ok);
  const b = await vault.put('a.md', 'zwei', a.note.rev);
  assert.ok(b.ok);
  const d = await vault.delete('a.md', b.note.rev);
  assert.ok(d.ok);
  const v = await vault.versions('a.md');
  assert.deepEqual(v.map((x) => x.content), ['zwei', 'eins']);
  const t = await vault.trash();
  assert.equal(t.length, 1);
  assert.equal(t[0]?.path, 'a.md');
  const r = await vault.restore('a.md', a.note.rev);
  assert.ok(r.ok);
  assert.equal(vault.get('a.md')?.content, 'eins');
  assert.deepEqual(await vault.trash(), []);
});

test('version history is encrypted and limited to 50', async () => {
  const { vault, dir } = await open();
  let rev: number | null = null;
  for (let i = 0; i < 55; i++) {
    const r = await vault.put('h.md', `Geheimtext ${i}`, rev);
    assert.ok(r.ok);
    rev = r.note.rev;
  }
  assert.equal((await vault.versions('h.md')).length, 50);
  const sub = (await readdir(join(dir, 'hist')))[0] ?? '';
  const f = (await readdir(join(dir, 'hist', sub)))[0] ?? '';
  assert.ok(!(await readFile(join(dir, 'hist', sub, f))).toString('latin1').includes('Geheimtext'));
});
