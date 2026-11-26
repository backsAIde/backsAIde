import { test } from 'node:test';
import assert from 'node:assert/strict';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';

/** Fixes of review 6.6c (server side), beyond the reviewer's own tests in review-6.6c-independent.test.ts. */

async function team(b: MuBooted) {
  const X = await b.member('Editorin');
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${X.userId}`, { role: 'editor' })).status, 200);
  return { v, X };
}

const idOf = (b: MuBooted, v: string, path: string): string => b.service.vaults.store(v).get(path)?.id ?? '';

async function put(b: MuBooted, c: Client, v: string, path: string, content: string): Promise<void> {
  const r = await b.call(c, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null });
  assert.equal(r.status, 200, `create ${path}: ${JSON.stringify(r.body)}`);
}

async function claudeKey(b: MuBooted, v: string, access: 'read' | 'append'): Promise<Client> {
  const made = await b.call(b.owner, 'POST', '/v2/tokens', { label: 'Mein Claude', mcp: true });
  assert.equal(made.status, 201);
  await b.service.vaults.setClaudeRule(made.body.id as string, v, '', access);
  return { token: made.body.token as string, device: 'c'.repeat(32), userId: b.owner.userId };
}

test('R66C-1: a read-only Claude key gets the same answer from ensure as from PUT /notes, for hidden and free names', async () => {
  const b = await muBoot();
  try {
    const { v } = await team(b);
    await put(b, b.owner, v, 'Personal/Geheim.md', 'vertraulich');
    // The Claude key below can only read: it may not create anywhere, so taken and free names answer alike.
    const C = await claudeKey(b, v, 'read');
    const putFree = await b.call(C, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Personal/Frei.md', content: 'x', baseRev: null });
    const ensFree = await b.call(C, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Personal/Frei.md', content: 'x' });
    const ensTaken = await b.call(C, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'personal/geheim.md', content: 'x' });
    assert.equal(putFree.status, 403);
    assert.equal(ensFree.status, 403);
    assert.equal(ensTaken.status, 403);
    assert.equal(b.service.vaults.store(v).get('Personal/Frei.md'), null);
  } finally {
    await b.close();
  }
});

test('R66C-1: a Claude key that may append creates through ensure, as through PUT /notes', async () => {
  const b = await muBoot();
  try {
    const { v } = await team(b);
    const C = await claudeKey(b, v, 'append');
    const r = await b.call(C, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Journal/2026-11-19.md', content: '# heute\n' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  } finally {
    await b.close();
  }
});

test('R66C-1: an editor never gets a case twin of a hidden note; the answer is the 403 of a forbidden path', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    await put(b, b.owner, v, 'Team/Plan.md', 'geheim');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: X.userId, noteId: idOf(b, v, 'Team/Plan.md'), role: 'none' });
    const twin = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'team/plan.md', content: 'mine' });
    assert.equal(twin.status, 403);
    assert.equal(twin.body.error, 'forbidden');
    assert.ok(!JSON.stringify(twin.body).includes('geheim'));
    assert.equal(b.service.vaults.store(v).list().filter((n) => !n.deleted && n.path.toLowerCase() === 'team/plan.md').length, 1);
    // A visible case twin is still the same note (200, unchanged).
    await put(b, b.owner, v, 'Team/Offen.md', 'offen');
    const vis = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'team/offen.md', content: 'mine' });
    assert.equal(vis.status, 200);
    assert.equal((vis.body.note as { path: string }).path, 'Team/Offen.md');
  } finally {
    await b.close();
  }
});

test('O-1 (review 6.6c): linkTextFor builds each reader view once per operation, and again after paths change', async () => {
  const { randomBytes } = await import('node:crypto');
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { NoteStore } = await import('../src/storage/notes.js');
  const { VaultIndex } = await import('../src/index/vault-index.js');
  const dir = await mkdtemp(join(tmpdir(), 'bsa-o1-'));
  const store = await NoteStore.open(join(dir, 'notes'), randomBytes(32));
  for (let k = 0; k < 200; k++) await store.put(`Ordner${k % 10}/N${k}.md`, `[[Ziel]] ${k}`, null);
  await store.put('A/Ziel.md', 'ziel', null);
  const idx = await VaultIndex.attach(store, null, null);
  let calls = 0;
  const hideB = (n: { id: string; path: string }): boolean => (calls++, !n.path.startsWith('B/'));
  const everyone = (): boolean => (calls++, true);
  for (let k = 0; k < 200; k++) assert.equal(idx.linkTextFor('A/Ziel.md', `Ordner${k % 10}/N${k}.md`, [hideB, everyone]), 'Ziel');
  assert.ok(calls <= 2 * 202, `reader functions called ${calls} times`);
  // A namesake the first reader can see: the view is built again and the short name is no longer unique.
  await store.put('C/Ziel.md', 'zwei', null);
  assert.equal(idx.linkTextFor('A/Ziel.md', 'Ordner0/N0.md', [hideB, everyone]), 'A/Ziel');
});
