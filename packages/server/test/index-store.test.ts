import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NoteStore } from '../src/storage/notes.js';
import { CrdtSlot } from '../src/storage/crdt.js';
import { VaultIndex } from '../src/index/vault-index.js';

const all = () => true;
const fresh = async (): Promise<{ dir: string; key: Buffer; store: NoteStore }> => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-idx-'));
  const key = randomBytes(32);
  return { dir, key, store: await NoteStore.open(join(dir, 'notes'), key) };
};

test('note store: stable id across rename, tombstone on the old path, versions stay, nothing in plain text', async () => {
  const { dir, key, store } = await fresh();
  const a = await store.put('A.md', 'eins geheim', null);
  assert.ok(a.ok);
  const b = await store.put('A.md', 'zwei geheim', a.note.rev);
  assert.ok(b.ok);
  const m = await store.move('A.md', 'Ordner/B.md', b.note.rev);
  assert.ok(m.ok);
  assert.equal(m.note.id, a.note.id);
  assert.equal(store.get('A.md'), null);
  assert.equal(store.get('Ordner/B.md')?.content, 'zwei geheim');
  const feed = store.changes(b.note.rev).map((n) => [n.path, n.deleted]);
  assert.deepEqual(feed, [['Ordner/B.md', false], ['A.md', true]]);
  assert.deepEqual((await store.versions('Ordner/B.md')).map((v) => v.content), ['eins geheim']);
  // Moving onto a live note is a conflict; a stale base too.
  await store.put('C.md', 'c', null);
  assert.equal((await store.move('Ordner/B.md', 'C.md', 'any')).ok, false);
  assert.equal((await store.move('Ordner/B.md', 'D.md', 1)).ok, false);
  // The path that only holds a tombstone gets the old id back when written again (its versions come back with it).
  const back = await store.put('A.md', 'neu', null);
  assert.ok(back.ok);
  for (const f of await readdir(join(dir, 'notes'))) if (f.endsWith('.bin')) assert.ok(!(await readFile(join(dir, 'notes', f), 'latin1')).includes('geheim'));
  const again = await NoteStore.open(join(dir, 'notes'), key);
  assert.equal(again.get('Ordner/B.md')?.id, a.note.id);
  assert.equal(again.revision, store.revision);
  assert.deepEqual(again.list().map((n) => n.path), ['A.md', 'C.md', 'Ordner/B.md']);
});

test('note store: purge removes the note and all versions for good', async () => {
  const { store } = await fresh();
  const a = await store.put('X.md', 'v1', null);
  assert.ok(a.ok);
  const b = await store.put('X.md', 'v2', a.note.rev);
  assert.ok(b.ok);
  await store.delete('X.md', b.note.rev);
  assert.equal((await store.trash()).length, 1);
  assert.equal(await store.purge('X.md'), true);
  assert.deepEqual(await store.trash(), []);
  assert.deepEqual(await store.versions('X.md'), []);
  assert.equal(store.changes(0).filter((n) => n.path === 'X.md').length, 1, 'one tombstone for clients that go by path');
});

test('crdt slot: batches append as frames, a torn last frame is ignored, compaction replaces the log', async () => {
  const { dir, key } = await fresh();
  const slot = new CrdtSlot(join(dir, 'crdt'), key);
  assert.deepEqual(await slot.read('n1'), { snapshot: null, updates: [] });
  assert.equal(await slot.appendBatch('n1', Buffer.from('eins')), 1);
  assert.equal(await slot.appendBatch('n1', Buffer.from('zwei')), 2);
  const files = await readdir(join(dir, 'crdt'));
  const log = files.find((f) => f.endsWith('.log')) ?? '';
  assert.ok(!(await readFile(join(dir, 'crdt', log), 'latin1')).includes('zwei'));
  const { appendFile } = await import('node:fs/promises');
  await appendFile(join(dir, 'crdt', log), Buffer.from([0, 0, 1, 0, 9, 9]));
  assert.deepEqual((await slot.read('n1')).updates.map(String), ['eins', 'zwei']);
  await slot.compact('n1', Buffer.from('stand'));
  assert.deepEqual(await slot.read('n1').then((r) => [String(r.snapshot), r.updates.length]), ['stand', 0]);
  // Blocks are bound to their note: another note id cannot read them.
  assert.deepEqual((await slot.read('n2')).updates, []);
  await slot.remove('n1');
  assert.deepEqual(await slot.read('n1'), { snapshot: null, updates: [] });
});

test('index: backlinks, outgoing, tags, properties, tasks, a hidden target looks missing', async () => {
  const { store } = await fresh();
  await store.put('Alpha.md', '---\ntags: [projekt]\nstatus: offen\n---\n# Ziele\n- [ ] eins\n#projekt/teil', null);
  await store.put('Geheim/Plan.md', 'Siehe [[Alpha#Ziele]] und [[Alpha#Fehlt]]', null);
  await store.put('Beta.md', 'Zu [[Alpha]], [[Plan]] und [[Gibtsnicht]]. ![[Alpha]]', null);
  const idx = await VaultIndex.attach(store, null, null);
  const alpha = idx.idOf('Alpha.md') ?? '';
  const notSecret = (n: { path: string }) => !n.path.startsWith('Geheim/');
  assert.deepEqual(idx.backlinks(alpha, all).map((b) => [b.path, b.links.length]), [['Beta.md', 2], ['Geheim/Plan.md', 2]]);
  assert.deepEqual(idx.backlinks(alpha, notSecret).map((b) => b.path), ['Beta.md']);
  const out = idx.outgoing(idx.idOf('Beta.md') ?? '', notSecret);
  assert.deepEqual(out.map((o) => [o.link, o.status, o.path ?? null]), [['Alpha', 'resolved', 'Alpha.md'], ['Plan', 'unresolved', null], ['Gibtsnicht', 'unresolved', null], ['Alpha', 'resolved', 'Alpha.md']]);
  assert.deepEqual(idx.outgoing(idx.idOf('Geheim/Plan.md') ?? '', all).map((o) => o.brokenSubpath ?? false), [false, true]);
  assert.deepEqual(idx.tags(all), [{ tag: 'projekt', count: 1 }, { tag: 'projekt/teil', count: 1 }]);
  assert.deepEqual(idx.withTag('projekt', all), ['Alpha.md']);
  assert.deepEqual(idx.properties(all).map((p) => [p.name, p.type]), [['status', 'text'], ['tags', 'tags']]);
  assert.deepEqual(idx.tasks(all, 'open').map((t) => t.text), ['eins']);
  assert.deepEqual(idx.unresolved(all), [{ target: 'Gibtsnicht', from: ['Beta.md'] }]);
  // A new note with the missing name resolves the old link at once.
  await store.put('Gibtsnicht.md', 'jetzt doch', null);
  assert.equal(idx.outgoing(idx.idOf('Beta.md') ?? '', all)[2]?.status, 'resolved');
  // Renaming the heading breaks the subpath link.
  const a = store.get('Alpha.md');
  await store.put('Alpha.md', '# Anders', a?.rev ?? null);
  assert.equal(idx.outgoing(idx.idOf('Geheim/Plan.md') ?? '', all)[0]?.brokenSubpath, true);
});

test('index: the incremental state equals a full rebuild after 1000 random changes', async () => {
  const { store } = await fresh();
  const idx = await VaultIndex.attach(store, null, null);
  let seed = 42;
  const rnd = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const names = ['A', 'B', 'C', 'D', 'E', 'Ordner/A', 'Ordner/B', 'X/Y/C', 'Tief/D'];
  const body = (): string => {
    const parts: string[] = [];
    for (let i = rnd(4); i >= 0; i--) parts.push(`[[${names[rnd(names.length)]}${rnd(3) === 0 ? '#H' + rnd(3) : ''}]] #t${rnd(5)}`);
    if (rnd(2)) parts.push(`# H${rnd(3)}`);
    return parts.join('\n');
  };
  for (let i = 0; i < 1000; i++) {
    const path = `${names[rnd(names.length)]}.md`;
    const cur = store.get(path);
    const op = rnd(10);
    if (op < 6) await store.put(path, body(), cur ? cur.rev : null);
    else if (op < 8 && cur) await store.delete(path, cur.rev);
    else if (cur) {
      const to = `${names[rnd(names.length)]}.md`;
      if (!store.get(to)) await store.move(path, to, cur.rev);
    }
  }
  const rebuilt = await VaultIndex.rebuild(store);
  assert.equal(idx.fingerprint(), rebuilt.fingerprint());
  assert.ok(idx.size > 0);
});

test('index: the encrypted JSON snapshot (Node without node:sqlite) spares parsing on the next start and holds no plain text', async () => {
  const { dir, key, store } = await fresh();
  for (let i = 0; i < 20; i++) await store.put(`N${i}.md`, `geheimer Inhalt [[N${(i + 1) % 20}]]`, null);
  const first = await VaultIndex.attach(store, dir, key, () => null);
  assert.equal(first.parsed, 20);
  await first.flush();
  first.close();
  assert.ok(!(await readFile(join(dir, 'index.bin'), 'latin1')).includes('geheim'));
  const reopened = await NoteStore.open(join(dir, 'notes'), key);
  const n3 = reopened.get('N3.md');
  await reopened.put('N3.md', 'geändert', n3?.rev ?? null);
  const second = await VaultIndex.attach(reopened, dir, key, () => null);
  assert.equal(second.parsed, 1, 'only the changed note is parsed again');
  assert.equal(second.fingerprint(), (await VaultIndex.rebuild(reopened)).fingerprint());
  second.close();
});

test('index: 10 000 notes build and answer backlinks quickly (measured, roadmap targets 10 s and 50 ms on a Pi 4)', async () => {
  const { store } = await fresh();
  const notes: string[] = [];
  for (let i = 0; i < 10_000; i++) notes.push(`Ordner${i % 50}/Notiz ${i}.md`);
  // Fill the store's memory directly through put would take long on disk; the index build is what is measured here.
  const fake = {
    list: () => notes.map((p, i) => ({ id: i.toString(16).padStart(16, '0'), path: p, rev: i + 1, content: `# Notiz ${i}\nLink [[Notiz ${(i * 7) % 10_000}]] und [[Notiz ${(i + 1) % 10_000}]] #tag${i % 100}\n- [ ] Aufgabe`, deleted: false, updatedAt: '', createdAt: '' })),
    onCommit: () => () => undefined,
  } as unknown as NoteStore;
  const t0 = performance.now();
  const idx = await VaultIndex.attach(fake, null, null);
  const build = performance.now() - t0;
  const t1 = performance.now();
  for (let i = 0; i < 100; i++) idx.backlinks(i.toString(16).padStart(16, '0'), all);
  const back = (performance.now() - t1) / 100;
  console.log(`index of 10000 notes: build ${build.toFixed(0)} ms, backlinks ${back.toFixed(3)} ms per query`);
  assert.equal(idx.size, 10_000);
  assert.ok(build < 10_000, `build took ${build} ms`);
  assert.ok(back < 50, `backlinks took ${back} ms`);
  void store;
});
