import { test } from 'node:test';
import assert from 'node:assert/strict';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';

/**
 * Independent review of package 6.5 (server side). The findings (todo when found) are fixed; the controls hold.
 */

async function team(b: MuBooted) {
  const E = await b.member('Editorin');
  const X = await b.member('Ohne Geheim');
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  for (const c of [E, X]) assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${c.userId}`, { role: 'editor' })).status, 200);
  const put = async (path: string, content: string): Promise<void> => assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null })).status, 200);
  await put('Projekt/Geheim.md', 'Gehalt 5000 #lohn');
  await put('Projekt/Plan.md', 'Plan #lohn, siehe [[Geheim]]');
  await put('Offen.md', 'Offen');
  const secret = b.service.vaults.store(v).get('Projekt/Geheim.md')?.id ?? '';
  // Geheim has a rule of its own: hidden from X.
  await b.service.vaults.setRule(v, X.userId, { noteId: secret }, 'none');
  return { v, E, X, secret };
}

const idOf = (b: MuBooted, v: string, path: string): string => b.service.vaults.store(v).get(path)?.id ?? '';

// ---------------------------------------------------------------------------------------------------------------
// R65-1: the "no X (Konflikt …).md next to a rule-protected X" guard (review 6.4c F1) only sits in NoteService.write.
// append() and move() create notes too and skip it.

test('R65-1a: appending may not create "X (Konflikt …).md" next to a rule-protected note', async () => {
  const b = await muBoot();
  try {
    const { v, E } = await team(b);
    const name = 'Projekt/Geheim (Konflikt 2026-11-19 10-00).md';
    // Control: the same name through PUT is refused (the 6.4c fix).
    assert.equal((await b.call(E, 'PUT', `/v3/vaults/${v}/notes`, { path: name, content: 'Gehalt 9000', baseRev: null })).status, 403);
    const r = await b.call(E, 'POST', `/v3/vaults/${v}/append`, { path: name, text: 'Gehalt 9000' });
    assert.notEqual(r.status, 200, 'append must be refused like PUT');
    assert.equal(b.service.vaults.store(v).get(name), null, 'no conflict-named note next to the protected one');
  } finally {
    await b.close();
  }
});

test('R65-1b: moving a note may not create "X (Konflikt …).md" next to a rule-protected note', async () => {
  const b = await muBoot();
  try {
    const { v, E } = await team(b);
    assert.equal((await b.call(E, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Projekt/Entwurf.md', content: 'Gehalt 9000', baseRev: null })).status, 200);
    const name = 'Projekt/Geheim (Konflikt 2026-11-19 10-00).md';
    const r = await b.call(E, 'POST', `/v3/vaults/${v}/notes/${idOf(b, v, 'Projekt/Entwurf.md')}/move`, { to: name });
    assert.notEqual(r.status, 200, 'move must be refused like PUT');
    assert.equal(b.service.vaults.store(v).get(name), null);
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// R65-2: WorkspaceStore.put is load-modify-write without a lock, all writers share one `<file>.tmp`.

test('R65-2: concurrent PUTs of different parts of the work area all succeed and none is lost', async () => {
  const b = await muBoot();
  try {
    const { v, E } = await team(b);
    const parts: Record<string, unknown>[] = [
      { layout: { v: 1, groups: [{ tabs: [{ kind: 'note', note: 'Offen.md' }] }] } },
      { bookmarks: [{ type: 'file', note: 'Offen.md' }] },
      { workspaces: [{ name: 'W', layout: { v: 1, groups: [] } }] },
      { homepage: { kind: 'note', note: 'Offen.md', keep: 'replace' } },
      { recent: [{ note: 'Offen.md' }] },
      { snippets: [{ name: 'S', css: 'a{color:red}', on: true }] },
    ];
    const replies = await Promise.all(parts.map((p) => b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, p)));
    assert.deepEqual(replies.map((r) => r.status), parts.map(() => 200), 'every save is accepted');
    const back = await b.call(E, 'GET', `/v3/vaults/${v}/workspace`);
    assert.equal(back.status, 200);
    for (const k of ['layout', 'bookmarks', 'workspaces', 'homepage', 'recent', 'snippets']) assert.ok(back.body[k] !== undefined && back.body[k] !== null, `part ${k} kept`);
  } finally {
    await b.close();
  }
});

test('R65-2b: after a burst of concurrent saves the work area still loads and saves (not bricked)', async () => {
  const b = await muBoot();
  try {
    const { v, E } = await team(b);
    for (let round = 0; round < 5; round++) {
      await Promise.all(Array.from({ length: 8 }, (_, i) => b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, { recent: [{ note: 'Offen.md' }], layout: { v: 1, pad: 'x'.repeat(2000 * (i + 1)) } })));
    }
    // A quiet moment later, one plain read and one plain save must work.
    assert.equal((await b.call(E, 'GET', `/v3/vaults/${v}/workspace`)).status, 200, 'GET works after the burst');
    assert.equal((await b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, { recent: [] })).status, 200, 'PUT works after the burst');
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// R65-3: note composer merge deletes the source at its CURRENT revision, not at the one it merged.

test('R65-3: merge does not throw away edits of the source made while the merge runs', async () => {
  const b = await muBoot();
  try {
    const { v, E } = await team(b);
    const notes = b.service.notes;
    const original = notes.write.bind(notes);
    let once = true;
    // Somebody types into Offen.md right after the merge wrote the target.
    notes.write = (async (...args: Parameters<typeof notes.write>) => {
      const r = await original(...args);
      if (once) {
        once = false;
        const src = b.service.vaults.store(v).get('Offen.md');
        if (src) await b.service.vaults.store(v).put('Offen.md', 'Offen und ein später Satz', src.rev);
      }
      return r;
    }) as typeof notes.write;
    const m = await b.call(E, 'POST', `/v3/vaults/${v}/notes/${idOf(b, v, 'Offen.md')}/merge`, { into: idOf(b, v, 'Projekt/Plan.md') });
    const target = b.service.vaults.store(v).get('Projekt/Plan.md')?.content ?? '';
    const source = b.service.vaults.store(v).get('Offen.md');
    // Secure: either the late sentence reached the target, or the source was kept (merge reported a conflict).
    assert.ok(target.includes('später Satz') || (source !== null && m.status === 409), 'the late edit is not silently trashed');
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// R65-4: merging a rule-protected note into a plain one widens its readers (the reason conflict copies are refused).

test('R65-4: merging a note with rules of its own into a note with other readers is refused', async () => {
  const b = await muBoot();
  try {
    const { v, E, X } = await team(b);
    const r = await b.call(E, 'POST', `/v3/vaults/${v}/notes/${idOf(b, v, 'Projekt/Geheim.md')}/merge`, { into: idOf(b, v, 'Offen.md') });
    assert.notEqual(r.status, 200);
    const seen = await b.call(X, 'GET', `/v3/vaults/${v}/notes/${idOf(b, v, 'Offen.md')}`);
    assert.ok(!JSON.stringify(seen.body).includes('Gehalt 5000'), 'X never reads the hidden text');
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Controls (pass today).

test('control: the work area drops a hidden note also when it is sent by id, and keeps no trace of it', async () => {
  const b = await muBoot();
  try {
    const { v, X, secret } = await team(b);
    const r = await b.call(X, 'PUT', `/v3/vaults/${v}/workspace`, { bookmarks: [{ type: 'file', note: `id:${secret}` }, { type: 'file', note: 'Projekt/Geheim.md' }, { type: 'file', note: 'Offen.md' }], recent: [{ note: `id:${secret}` }] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.bookmarks, [{ type: 'file', note: 'Offen.md' }]);
    assert.deepEqual(r.body.recent, []);
    // When X later gets the note opened, nothing comes back that was dropped before.
    await b.service.vaults.setRule(v, X.userId, { noteId: secret }, 'editor');
    assert.deepEqual((await b.call(X, 'GET', `/v3/vaults/${v}/workspace`)).body.bookmarks, [{ type: 'file', note: 'Offen.md' }]);
  } finally {
    await b.close();
  }
});

test('control: a note hidden after it was bookmarked disappears from the answer (not even its name)', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Später geheim.md', content: 'x', baseRev: null })).status, 200);
    assert.equal((await b.call(X, 'PUT', `/v3/vaults/${v}/workspace`, { homepage: { kind: 'note', note: 'Später geheim.md', keep: 'replace' }, layout: { groups: [{ tabs: [{ kind: 'note', note: 'Später geheim.md' }] }] } })).status, 200);
    await b.service.vaults.setRule(v, X.userId, { noteId: idOf(b, v, 'Später geheim.md') }, 'none');
    const back = await b.call(X, 'GET', `/v3/vaults/${v}/workspace`);
    assert.ok(!JSON.stringify(back.body).includes('Später'), 'no name of the now hidden note');
  } finally {
    await b.close();
  }
});

test('control: Tag Wrangler neither counts nor touches a note hidden from the caller', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    const dry = await b.call(X, 'POST', `/v3/vaults/${v}/tags/rename`, { from: 'lohn', to: 'geld', dry: true });
    assert.equal(dry.status, 200);
    assert.deepEqual([dry.body.notes, dry.body.updated, dry.body.skipped], [1, 1, 0]);
    const done = await b.call(X, 'POST', `/v3/vaults/${v}/tags/rename`, { from: 'lohn', to: 'geld' });
    assert.deepEqual(done.body.paths, ['Projekt/Plan.md']);
    assert.equal(b.service.vaults.store(v).get('Projekt/Geheim.md')?.content, 'Gehalt 5000 #lohn');
  } finally {
    await b.close();
  }
});

test('control: a person outside the vault has no work area there', async () => {
  const b = await muBoot();
  try {
    const { v } = await team(b);
    const N: Client = await b.member('Fremd');
    assert.ok([403, 404].includes((await b.call(N, 'GET', `/v3/vaults/${v}/workspace`)).status));
    assert.ok([403, 404].includes((await b.call(N, 'PUT', `/v3/vaults/${v}/workspace`, { recent: [] })).status));
  } finally {
    await b.close();
  }
});

test('control: a catastrophic regex times out in the worker while the main thread keeps answering', async () => {
  const b = await muBoot();
  try {
    const { v, E } = await team(b);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Böse.md', content: `${'a'.repeat(40)}!`, baseRev: null })).status, 200);
    let ticks = 0;
    const iv = setInterval(() => ticks++, 50);
    const t0 = Date.now();
    const r = await b.call(E, 'GET', `/v3/vaults/${v}/query?q=${encodeURIComponent('/(a+)+$/')}`);
    clearInterval(iv);
    assert.equal(r.status, 422);
    assert.equal(r.body.error, 'query_timeout');
    // The event loop ran during the search (main thread not blocked).
    assert.ok(ticks >= Math.floor((Date.now() - t0) / 50) / 2, `event loop ran (${ticks} ticks)`);
  } finally {
    await b.close();
  }
});
