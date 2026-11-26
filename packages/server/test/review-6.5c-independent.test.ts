import { test } from 'node:test';
import assert from 'node:assert/strict';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';

/**
 * Independent review 6.5c (attack tests). Every test asserts the SECURE behaviour; a failing test is a proven finding
 * (see REVIEW-6.5.md, ids R65C-…). Tests that pass are controls for attacks that were tried and held.
 */

async function team(b: MuBooted) {
  const E = await b.member('Editorin');
  const X = await b.member('Ohne Geheim');
  const R = await b.member('Leserin');
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  for (const [c, role] of [[E, 'editor'], [X, 'editor'], [R, 'reader']] as const) assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${c.userId}`, { role })).status, 200);
  const put = async (path: string, content: string): Promise<void> => assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null })).status, 200);
  await put('Offen.md', 'Offen, siehe [[Quelle]]');
  await put('Quelle.md', 'Text der Quelle');
  await put('Geheim/Plan.md', 'GEHEIMTEXT Gehaltsliste');
  await put('Projekt/Plan.md', 'Projekt');
  await b.service.vaults.setRule(v, X.userId, { folder: 'Geheim' }, 'none');
  return { v, E, X, R };
}

const idOf = (b: MuBooted, v: string, path: string): string => b.service.vaults.store(v).get(path)?.id ?? '';
const read = async (b: MuBooted, c: Client, v: string, path: string): Promise<string> => {
  const r = await b.call(c, 'GET', `/v3/vaults/${v}/notes/${idOf(b, v, path)}`);
  return r.status === 200 ? String((r.body.note as { content?: string } | undefined)?.content ?? r.body.content ?? '') : `HTTP ${r.status}`;
};

test('R65C-1: version history (file recovery) must not show text or path from the time the note was hidden from the reader', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    // The owner keeps a confidential draft in the hidden folder, then cleans it up and moves it into the open.
    const id = idOf(b, v, 'Geheim/Plan.md');
    const rev = b.service.vaults.store(v).get('Geheim/Plan.md')?.rev ?? 0;
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Geheim/Plan.md', content: 'Bereinigt', baseRev: rev })).status, 200);
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/move`, { to: 'Offen/Plan-oeffentlich.md' })).status, 200);
    // X may read the note now; the history must not hand out what X could never read.
    const list = await b.call(X, 'GET', `/v3/vaults/${v}/notes/${id}/versions`);
    assert.equal(list.status, 200);
    const versions = list.body.versions as { rev: number; path: string }[];
    const texts: string[] = [];
    for (const x of versions) {
      const one = await b.call(X, 'GET', `/v3/vaults/${v}/versions?path=${encodeURIComponent('Offen/Plan-oeffentlich.md')}&rev=${x.rev}`);
      texts.push(String(one.body.content ?? ''));
    }
    const problems = [
      ...versions.filter((x) => x.path.startsWith('Geheim/')).map((x) => `path ${x.path} (rev ${x.rev})`),
      ...texts.filter((t) => t.includes('GEHEIMTEXT')).map((t) => `text ${JSON.stringify(t)}`),
    ];
    assert.deepEqual(problems, [], 'X reads what was hidden from X');
  } finally {
    await b.close();
  }
});

test('R65C-2: note composer must not merge a note of a hidden folder into a note its hidden-from members can read', async () => {
  const b = await muBoot();
  try {
    const { v, E, X } = await team(b);
    const r = await b.call(E, 'POST', `/v3/vaults/${v}/notes/${idOf(b, v, 'Geheim/Plan.md')}/merge`, { into: idOf(b, v, 'Offen.md') });
    // Secure: refused like a note with rules of its own (R65-4), or at least X never gets the text.
    const leaked = (await read(b, X, v, 'Offen.md')).includes('GEHEIMTEXT');
    assert.ok(r.status === 403 || !leaked, `merge answered ${r.status} and X now reads the hidden text`);
  } finally {
    await b.close();
  }
});

test('R65C-3: note composer must not move a note with own rules into a target that has rules for other people', async () => {
  const b = await muBoot();
  try {
    const { v, X, R } = await team(b);
    // Quelle is hidden from X (note rule); Offen has a rule of its own too, but one about R: X still reads Offen.
    await b.service.vaults.setRule(v, X.userId, { noteId: idOf(b, v, 'Quelle.md') }, 'none');
    await b.service.vaults.setRule(v, R.userId, { noteId: idOf(b, v, 'Offen.md') }, 'none');
    const r = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${idOf(b, v, 'Quelle.md')}/merge`, { into: idOf(b, v, 'Offen.md') });
    const leaked = (await read(b, X, v, 'Offen.md')).includes('Text der Quelle');
    assert.ok(r.status === 403 || !leaked, `merge answered ${r.status}; X reads the text hidden from X`);
  } finally {
    await b.close();
  }
});

test('R65C-4: merging into a hidden note must not write the hidden note\'s path into notes other people read', async () => {
  const b = await muBoot();
  try {
    const { v, E, X } = await team(b);
    // Offen.md (X reads it) links [[Quelle]]. E merges Quelle into Geheim/Plan.md (hidden from X).
    const r = await b.call(E, 'POST', `/v3/vaults/${v}/notes/${idOf(b, v, 'Quelle.md')}/merge`, { into: idOf(b, v, 'Geheim/Plan.md') });
    assert.equal(r.status, 200);
    const text = await read(b, X, v, 'Offen.md');
    assert.ok(!text.includes('Geheim/'), `X now reads the hidden path in Offen.md: ${text}`);
    // The rewritten link must not silently point X at a different note either (Projekt/Plan.md is "Plan" for X).
    assert.ok(!/\[\[Plan(\||\]\])/.test(text), `link now resolves to another note for X: ${text}`);
  } finally {
    await b.close();
  }
});

test('R65C-5: a failed merge (source changed meanwhile) must not leave the target merged and every link rewritten', async () => {
  const b = await muBoot();
  try {
    const { v } = await team(b);
    const notes = b.service.notes;
    const store = b.service.vaults.store(v);
    const principal = { userId: b.owner.userId } as Parameters<typeof notes.merge>[0];
    // The source changes right after the target was written (simulated by wrapping the store's delete).
    const del = store.delete.bind(store);
    (store as { delete: typeof store.delete }).delete = async (path, base) => {
      const cur = store.get(path);
      if (cur) await store.put(path, `${cur.content} (neu)`, cur.rev);
      return del(path, base);
    };
    const r = await notes.merge(principal, v, 'Quelle.md', 'Projekt/Plan.md', 'end');
    assert.equal(r.ok, false);
    const target = store.get('Projekt/Plan.md')?.content ?? '';
    const offen = store.get('Offen.md')?.content ?? '';
    // Secure/consistent: a refused merge changes nothing (or at least keeps links pointing at the note that still exists).
    assert.ok(!target.includes('Text der Quelle') || offen.includes('[[Quelle]]'), `half-done merge: target=${JSON.stringify(target)} offen=${JSON.stringify(offen)}`);
  } finally {
    await b.close();
  }
});

test('control: work area never stores or returns hidden notes, other vaults\' ids or ids that became hidden', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    const other = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Anders' });
    const v2 = (other.body.vault as { id: string }).id;
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v2}/notes`, { path: 'Fremd.md', content: 'x', baseRev: null })).status, 200);
    const foreignId = b.service.vaults.store(v2).get('Fremd.md')?.id ?? '';
    const hiddenId = idOf(b, v, 'Geheim/Plan.md');
    const r = await b.call(X, 'PUT', `/v3/vaults/${v}/workspace`, {
      recent: [{ note: 'Geheim/Plan.md' }, { note: `id:${hiddenId}` }, { note: `id:${foreignId}` }, { note: 'Projekt/Plan.md' }],
      bookmarks: [{ type: 'file', note: 'Projekt/Plan.md', title: 'Mein Titel' }],
    });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.recent, [{ note: 'Projekt/Plan.md' }]);
    // The note becomes hidden for X afterwards: it disappears with its title.
    await b.service.vaults.setRule(v, X.userId, { folder: 'Projekt' }, 'none');
    const back = await b.call(X, 'GET', `/v3/vaults/${v}/workspace`);
    assert.deepEqual(back.body.recent, []);
    assert.deepEqual(back.body.bookmarks, []);
    assert.ok(!JSON.stringify(back.body).includes('Plan'));
    // Cross-vault: X is no member of v2.
    assert.equal((await b.call(X, 'GET', `/v3/vaults/${v2}/workspace`)).status, 404);
    // Too large is refused, not stored.
    const big = await b.call(X, 'PUT', `/v3/vaults/${v}/workspace`, { layout: { a: 'x'.repeat(69_000), b: 'x'.repeat(69_000), c: 'x'.repeat(69_000), d: 'x'.repeat(69_000) } });
    assert.ok(big.status >= 400 && big.status < 500);
  } finally {
    await b.close();
  }
});

test('control: Tag Wrangler neither counts nor touches hidden notes; conflict copy refuses hidden notes like missing ones', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    const put = async (path: string, content: string): Promise<void> => assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null })).status, 200);
    await put('Geheim/Tag.md', 'a #team b');
    await put('Tag.md', 'a #team b');
    const dry = await b.call(X, 'POST', `/v3/vaults/${v}/tags/rename`, { from: 'team', to: 'neu', dry: true });
    assert.equal(dry.body.notes, 1);
    const real = await b.call(X, 'POST', `/v3/vaults/${v}/tags/rename`, { from: 'team', to: 'neu' });
    assert.deepEqual(real.body.paths, ['Tag.md']);
    assert.equal(b.service.vaults.store(v).get('Geheim/Tag.md')?.content, 'a #team b');
    const hidden = await b.call(X, 'POST', `/v3/vaults/${v}/conflict-copy`, { path: 'Geheim/Plan.md', content: 'x' });
    const missing = await b.call(X, 'POST', `/v3/vaults/${v}/conflict-copy`, { path: 'Geheim/Nichts.md', content: 'x' });
    assert.equal(hidden.status, missing.status);
    assert.deepEqual(hidden.body, missing.body);
  } finally {
    await b.close();
  }
});
