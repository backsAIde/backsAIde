import { test } from 'node:test';
import assert from 'node:assert/strict';
import { muBoot } from './support/mu-boot.js';

/**
 * 6.6: creating a note only once (daily notes, `/daily` links). Two devices of two people open today's daily note at the
 * same moment: one note, one creator, the same id and text for everybody; rights as for any write.
 */

test('ensure: many concurrent creations of one path make exactly one note', async () => {
  const b = await muBoot();
  try {
    const E = await b.member('Editorin');
    const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
    const v = (made.body.vault as { id: string }).id;
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${E.userId}`, { role: 'editor' })).status, 200);
    const path = 'Journal/2026/2026-11-19.md';
    const calls = Array.from({ length: 24 }, (_, i) => b.call(i % 2 ? E : b.owner, 'POST', `/v3/vaults/${v}/notes/ensure`, { path, content: `# Tag ${i}\n` }));
    const res = await Promise.all(calls);
    assert.equal(res.filter((r) => r.status === 201).length, 1);
    assert.equal(res.filter((r) => r.status === 200).length, 23);
    const ids = new Set(res.map((r) => (r.body.note as { id: string }).id));
    assert.equal(ids.size, 1);
    const winner = res.find((r) => r.status === 201)?.body.note as { content: string };
    for (const r of res) assert.equal((r.body.note as { content: string }).content, winner.content);
    const notes = b.service.vaults.store(v).list().filter((n) => !n.deleted && n.path.toLowerCase() === path.toLowerCase());
    assert.equal(notes.length, 1);
    // Another case of the same name finds the note too (no second daily note on a phone with another setting).
    const upper = await b.call(E, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'journal/2026/2026-11-19.md', content: 'x' });
    assert.equal(upper.status, 200);
    assert.equal((upper.body.note as { id: string }).id, [...ids][0]);
  } finally {
    await b.close();
  }
});

test('ensure: rights apply; a hidden note answers like a taken name, a reader cannot create', async () => {
  const b = await muBoot();
  try {
    const X = await b.member('Ohne Geheim');
    const R = await b.member('Leserin');
    const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
    const v = (made.body.vault as { id: string }).id;
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${X.userId}`, { role: 'editor' })).status, 200);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${R.userId}`, { role: 'reader' })).status, 200);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Geheim/2026-11-19.md', content: 'GEHEIM', baseRev: null })).status, 200);
    await b.service.vaults.setRule(v, X.userId, { folder: 'Geheim' }, 'none');
    const hidden = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Geheim/2026-11-19.md', content: 'x' });
    // A hidden folder: X may not create there at all (403), and nothing of the note shows.
    assert.ok(hidden.status === 403 || hidden.status === 409, String(hidden.status));
    assert.ok(!JSON.stringify(hidden.body).includes('GEHEIM'));
    assert.equal((await b.call(R, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Neu.md', content: 'x' })).status, 403);
    // Review 6.6c (R66C-1): the right to create is checked first, so a reader gets 403 also for an existing note (the
    // page opens a note it already lists without asking the server; a reader never calls ensure).
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Da.md', content: 'da', baseRev: null })).status, 200);
    const there = await b.call(R, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Da.md', content: 'x' });
    assert.equal(there.status, 403);
    // Review 6.6, O-4: no second note that differs from a hidden one only in case (it would collide in an export).
    const caseHidden = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'geheim/2026-11-19.md', content: 'x' });
    assert.equal(caseHidden.status, 403);
    assert.equal(b.service.vaults.store(v).list().filter((n) => n.path.toLowerCase() === 'geheim/2026-11-19.md').length, 1);
    // Not signed in: nothing.
    assert.equal((await b.call(null, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'A.md', content: 'x' })).status, 401);
  } finally {
    await b.close();
  }
});
