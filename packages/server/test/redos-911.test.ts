import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanFolder } from '../src/app/vaults.js';
import { verlaufZuEintraegen } from '../src/app/vorgaenge.js';
import { runRpc } from '../src/ext/rpc-impl.js';
import { exportFolder } from '../src/umzug/stream.js';
import { muBoot } from './support/mu-boot.js';

/**
 * 9.1.1 (Sonar S8786, review bericht-redos.md): folder parameters, merge/extract, Vorgang history and the extension
 * `notes.list` call ran regular expressions that backtracked quadratically on crafted input, on the server's main
 * thread. Every case runs on a worst-case input of at least 50k characters and must stay far below the old times
 * (seconds); the expected results on normal input were recorded from the code BEFORE the fix.
 */

const LIMIT_MS = 250;
const N = 50_000;
const timed = async <T>(label: string, fn: () => T | Promise<T>): Promise<T> => {
  const t0 = performance.now();
  const r = await fn();
  const ms = performance.now() - t0;
  assert.ok(ms < LIMIT_MS, `${label}: ${ms.toFixed(1)} ms`);
  return r;
};

const FOLDERS = ['/a/b/', 'a//', '//', '', '  /x/  ', 'a/./b', 'a//b', '/a\\b/', 'Ordner/Unter'];

test('9.1.1 cleanFolder: length checked first, worst case fast, same results as before', async () => {
  assert.equal(await timed('cleanFolder', () => cleanFolder(`a${'/'.repeat(N)}b`)), null);
  assert.equal(await timed('cleanFolder trailing', () => cleanFolder(`a${'/'.repeat(N)}`)), null);
  assert.deepEqual(FOLDERS.map(cleanFolder), ['a/b', 'a', '', '', 'x', null, null, null, 'Ordner/Unter']);
  assert.equal(cleanFolder('x'.repeat(300)), 'x'.repeat(300));
  assert.equal(cleanFolder('x'.repeat(301)), null);
});

test('9.1.1 exportFolder: length checked first, worst case fast, same results as before', async () => {
  await timed('exportFolder', () => assert.throws(() => exportFolder(`a${'/'.repeat(N)}b`), /bad_folder/));
  const got = FOLDERS.map((f) => {
    try {
      return exportFolder(f);
    } catch (e) {
      return `ERR ${(e as Error).message}`;
    }
  });
  assert.deepEqual(got, ['a/b', 'a', '', '', '  /x/  ', 'ERR bad_folder', 'ERR bad_folder', 'a/b', 'Ordner/Unter']);
  assert.equal(exportFolder(null), '');
  assert.equal(exportFolder(`/${'x'.repeat(1022)}/`), 'x'.repeat(1022));
  assert.throws(() => exportFolder('x'.repeat(1025)), /bad_folder/);
});

test('9.1.1 Vorgang history: worst case fast, same entries as before', async () => {
  await timed('verlauf', () => verlaufZuEintraegen(`du:${' '.repeat(N)}a b`, 'T'));
  const md = 'Vorweg\nDu: Hallo\n**Claude:** Antwort  \n## Werkzeug: lauf\n- user:   x\nTool :y\n> assistant:**  fett\nich:\nNormal';
  assert.deepEqual(verlaufZuEintraegen(md, 'T'), [
    { zeit: 'T', wer: 'claude', text: 'Vorweg' },
    { zeit: 'T', wer: 'du', text: 'Hallo' },
    { zeit: 'T', wer: 'claude', text: 'Antwort' },
    { zeit: 'T', wer: 'werkzeug', text: 'lauf' },
    { zeit: 'T', wer: 'du', text: 'x' },
    { zeit: 'T', wer: 'werkzeug', text: 'y' },
    { zeit: 'T', wer: 'claude', text: 'fett' },
    { zeit: 'T', wer: 'du', text: 'Normal' },
  ]);
});

test('9.1.1 merge, extract, folder bookmarks and extension notes.list: worst case fast, same results as before', async () => {
  const b = await muBoot();
  try {
    const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
    const v = (made.body.vault as { id: string }).id;
    const put = async (path: string, content: string): Promise<void> => assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null })).status, 200);
    await put('Quelle.md', '---\na: 1\n---\n\nText der Quelle  \n\n');
    await put('Ziel.md', 'Ziel  \n \n');
    await put('Ziel2.md', '---\nb: 2\n---\nZiel2 \t\n');
    await put('Ex.md', 'eins zwei drei');
    await put('Dir/Sub/N.md', 'n');
    const notes = b.service.notes;
    const store = b.service.vaults.store(v);
    const p = { userId: b.owner.userId } as Parameters<typeof notes.merge>[0];

    // Normal input: results recorded from the code before the fix.
    assert.ok((await notes.merge(p, v, 'Quelle.md', 'Ziel.md', 'end')).ok);
    assert.equal(store.get('Ziel.md')?.content, 'Ziel\n\nText der Quelle  \n\n');
    await put('Quelle2.md', 'Q2 text \n\n');
    assert.ok((await notes.merge(p, v, 'Quelle2.md', 'Ziel2.md', 'start')).ok);
    assert.equal(store.get('Ziel2.md')?.content, '---\nb: 2\n---\nQ2 text\n\nZiel2 \t\n');
    await put('Into.md', 'Into  \n\n');
    assert.ok((await notes.extract(p, v, store.get('Ex.md')?.id ?? '', 'zwei', { into: store.get('Into.md')?.id ?? '' }, 'end')).ok);
    assert.equal(store.get('Into.md')?.content, 'Into\n\nzwei');
    assert.deepEqual(['/Dir/', 'Dir//', '', '//', 'Dir/Sub'].map((f) => notes.folderReadable(p, v, f)), [true, true, true, true, true]);
    const perms = { readsAny: () => true, canRead: () => true, has: () => true };
    const deps = { service: b.service } as unknown as Parameters<typeof runRpc>[0];
    const actor = { principal: p, vaultId: v, extId: 'x', manifest: {}, perms, via: 'page' } as unknown as Parameters<typeof runRpc>[1];
    const list = async (folder: unknown): Promise<string[]> => ((await runRpc(deps, actor, 'notes.list', { folder })) as { path: string }[]).map((n) => n.path).sort();
    const all = ['Dir/Sub/N.md', 'Ex.md', 'Into.md', 'Quelle.md', 'Quelle2.md', 'Ziel.md', 'Ziel2.md'].filter((x) => store.get(x) && !store.get(x)?.deleted);
    assert.deepEqual([await list('/Dir/'), await list('Dir//'), await list('//'), await list('Dir/Sub'), await list(undefined)], [['Dir/Sub/N.md'], ['Dir/Sub/N.md'], all, ['Dir/Sub/N.md'], all]);

    // Worst cases: a long blank run inside the target note (merge/extract), a long `/` run as folder.
    const blank = `a${' '.repeat(N)}b`;
    await put('Gross.md', blank);
    await put('Gross2.md', blank);
    await put('Klein.md', 'klein');
    await put('Klein2.md', 'zwei');
    const t0 = performance.now();
    assert.ok((await notes.merge(p, v, 'Klein.md', 'Gross.md', 'end')).ok);
    const tMerge = performance.now() - t0;
    assert.equal(store.get('Gross.md')?.content, `${blank}\n\nklein`);
    const t1 = performance.now();
    assert.ok((await notes.extract(p, v, store.get('Klein2.md')?.id ?? '', 'zwei', { into: store.get('Gross2.md')?.id ?? '' }, 'end')).ok);
    const tExtract = performance.now() - t1;
    assert.equal(store.get('Gross2.md')?.content, `${blank}\n\nzwei`);
    await put('Gross3.md', blank);
    await put('Klein3.md', 'drei');
    const t2 = performance.now();
    assert.ok((await notes.merge(p, v, 'Gross3.md', 'Klein3.md', 'start')).ok);
    const tStart = performance.now() - t2;
    assert.equal(store.get('Klein3.md')?.content, `${blank}\n\ndrei`);
    // Whole operations with write and re-index, so a looser limit; the old regex alone took ~3 s on this input.
    assert.ok(tMerge < 1000 && tExtract < 1000 && tStart < 1000, `merge ${tMerge.toFixed(1)} ms, extract ${tExtract.toFixed(1)} ms, start ${tStart.toFixed(1)} ms`);
    const slashes = `a${'/'.repeat(N)}b`;
    await timed('folderReadable', () => notes.folderReadable(p, v, slashes));
    assert.deepEqual(await timed('notes.list', () => list(slashes)), []);
  } finally {
    await b.close();
  }
});
