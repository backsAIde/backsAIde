import { test } from 'node:test';
import assert from 'node:assert/strict';
import { muBoot } from './support/mu-boot.js';

/** 6.5: fixes of review 6.4c over HTTP (F1 conflict copy placed by the server, I2 create at a hidden path). */

test('6.4c F1: POST conflict-copy places the copy next to a plain note, refuses (409) for rule-protected or hidden notes', async () => {
  const b = await muBoot();
  try {
    const A = await b.member('Alice');
    const B = await b.member('Bea');
    const v = ((await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault as { id: string }).id;
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${A.userId}`, { role: 'editor' });
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role: 'editor' });
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Projekt/Plan.md', content: 'Plan', baseRev: null });
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Projekt/Geheim.md', content: 'Gehalt 5000', baseRev: null });
    const secret = b.service.vaults.store(v).get('Projekt/Geheim.md')?.id ?? '';
    await b.service.vaults.setRule(v, B.userId, { noteId: secret }, 'none');
    const copy = (who: typeof A, path: string) => b.call(who, 'POST', `/v3/vaults/${v}/conflict-copy`, { path, content: 'offline geschrieben' });
    const ok = await copy(A, 'Projekt/Plan.md');
    assert.equal(ok.status, 201);
    assert.match((ok.body.note as { path: string }).path, /^Projekt\/Plan \(Konflikt .+\)\.md$/);
    assert.equal((await copy(A, 'Projekt/Geheim.md')).status, 409, 'rule of its own: no copy next to it');
    assert.equal((await copy(B, 'Projekt/Geheim.md')).status, 409, 'hidden: answers like a missing note');
    assert.equal((await copy(B, 'Projekt/Gibtsnicht.md')).status, 409, 'missing: the same answer');
    // The page can no longer name such a copy itself.
    const named = await b.call(A, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Projekt/Geheim (Konflikt 18.11.2026, 14-03-12).md', content: 'Gehalt 5000', baseRev: null, merge: 'copy' });
    assert.equal(named.status, 403);
    // I2: creating at the path of a note hidden from the caller answers like a taken name, without anything about it.
    const taken = await b.call(B, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Projekt/Geheim.md', content: 'x', baseRev: null, merge: 'copy' });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.current, null);
    assert.equal(taken.body.copy, null);
    assert.equal(b.service.vaults.store(v).get('Projekt/Geheim.md')?.content, 'Gehalt 5000');
  } finally {
    await b.close();
  }
});
