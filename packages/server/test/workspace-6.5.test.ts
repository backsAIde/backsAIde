import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';

/**
 * 6.5: the work area per person and vault on the server (layout, bookmarks, workspaces, homepage, recent notes, CSS
 * snippets), Tag Wrangler and the note composer, each with the rights rules: what a person cannot read is never
 * stored for them, never shown back, never counted, never touched.
 */

async function team(b: MuBooted) {
  const E = await b.member('Editorin');
  const R = await b.member('Leserin');
  const X = await b.member('Ohne Geheim');
  const N = await b.member('Fremd');
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  for (const [c, role] of [[E, 'editor'], [R, 'reader'], [X, 'editor']] as const) assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${c.userId}`, { role })).status, 200);
  const put = async (path: string, content: string): Promise<void> => assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null })).status, 200);
  await put('Offen.md', 'Offen #team, siehe [[Quelle]]');
  await put('Geheim/Plan.md', 'Streng vertraulich #team #intern');
  await put('Projekt/Plan.md', '---\ntags: [team/alt]\n---\nProjekt');
  await put('Quelle.md', '---\ntitle: q\n---\nText der Quelle');
  await put('Ziel.md', '# Ziel\nAnfang');
  await b.service.vaults.setRule(v, X.userId, { folder: 'Geheim' }, 'none');
  return { v, E, R, X, N };
}

const ws = (b: MuBooted, c: Client, v: string) => b.call(c, 'GET', `/v3/vaults/${v}/workspace`);

test('6.5: the layout is stored per person on the server (encrypted), follows renames and comes back', async () => {
  const b = await muBoot();
  try {
    const { v, E } = await team(b);
    const layout = { v: 1, groups: [{ tabs: [{ kind: 'note', note: 'Offen.md', mode: 'read' }, { kind: 'graph' }], active: 1 }], split: 'row', left: { open: true, width: 280 } };
    const r = await b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, { layout, recent: [{ note: 'Offen.md' }, { note: 'Ziel.md' }], homepage: { kind: 'note', note: 'Ziel.md' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.layout, layout);
    // On disk: one encrypted file for this person and vault, without the note names in clear text.
    const file = join(b.dir, 'workspace', E.userId, `${v}.bin`);
    const bytes = await readFile(file);
    assert.ok(!bytes.toString('latin1').includes('Offen'), 'no clear text on disk');
    assert.ok(!bytes.toString('latin1').includes('graph'), 'no clear text on disk');
    // Another person has their own (empty) area.
    assert.deepEqual((await ws(b, b.owner, v)).body, {});
    // A rename moves the tab, the recent entry and the homepage along.
    const id = b.service.vaults.store(v).get('Offen.md')?.id ?? '';
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/move`, { to: 'Archiv/Offen.md' })).status, 200);
    const back = (await ws(b, E, v)).body;
    assert.equal(((back.layout as { groups: { tabs: { note?: string }[] }[] }).groups[0]?.tabs[0]?.note), 'Archiv/Offen.md');
    assert.deepEqual(back.recent, [{ note: 'Archiv/Offen.md' }, { note: 'Ziel.md' }]);
    // A deleted note drops out of everything.
    const zid = b.service.vaults.store(v).get('Ziel.md')?.id ?? '';
    const zrev = b.service.vaults.store(v).get('Ziel.md')?.rev ?? 0;
    assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/notes/${zid}?baseRev=${zrev}`)).status, 200);
    const after = (await ws(b, E, v)).body;
    assert.deepEqual(after.recent, [{ note: 'Archiv/Offen.md' }]);
    assert.equal(after.homepage, null);
    // Parts not sent stay as they are.
    assert.equal((await b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, { bookmarks: [{ type: 'search', query: 'tag:#team', title: 'Team' }] })).status, 200);
    assert.ok((await ws(b, E, v)).body.layout, 'layout kept');
    // Deleting the user removes their areas (the browser-only vault delete route calls dropVault the same way).
    await b.service.deleteUser(E.userId);
    await assert.rejects(stat(file));
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/workspace`, { recent: [] });
    await b.service.workspace.dropVault(v);
    await assert.rejects(stat(join(b.dir, 'workspace', b.owner.userId, `${v}.bin`)));
  } finally {
    await b.close();
  }
});

test('6.5: hidden notes never get into or out of the work area (layout, bookmarks, recent, homepage)', async () => {
  const b = await muBoot();
  try {
    const { v, E, X, N } = await team(b);
    const all = { layout: { groups: [{ tabs: [{ kind: 'note', note: 'Geheim/Plan.md' }, { kind: 'note', note: 'Offen.md' }] }] }, bookmarks: [{ type: 'file', note: 'Geheim/Plan.md' }, { type: 'group', title: 'G', items: [{ type: 'heading', note: 'Geheim/Plan.md', sub: '#x' }, { type: 'file', note: 'Offen.md' }] }], recent: [{ note: 'Geheim/Plan.md' }], homepage: { kind: 'note', note: 'Geheim/Plan.md' } };
    // X cannot read Geheim: nothing of it is stored (also not by id), the rest is.
    const x = await b.call(X, 'PUT', `/v3/vaults/${v}/workspace`, all);
    assert.equal(x.status, 200);
    assert.ok(!JSON.stringify(x.body).includes('Geheim'), JSON.stringify(x.body));
    assert.deepEqual(x.body.bookmarks, [{ type: 'group', title: 'G', items: [{ type: 'file', note: 'Offen.md' }] }]);
    const secretId = b.service.vaults.store(v).get('Geheim/Plan.md')?.id ?? '';
    const byId = await b.call(X, 'PUT', `/v3/vaults/${v}/workspace`, { recent: [{ note: `id:${secretId}` }] });
    assert.deepEqual(byId.body.recent, [], 'a guessed id is not taken either');
    // E can: stored. Then E loses the folder: it disappears from what E gets back.
    assert.ok(JSON.stringify((await b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, all)).body).includes('Geheim/Plan.md'));
    await b.service.vaults.setRule(v, E.userId, { folder: 'Geheim' }, 'none');
    const hidden = (await ws(b, E, v)).body;
    assert.ok(!JSON.stringify(hidden).includes('Geheim'), JSON.stringify(hidden));
    assert.equal(hidden.homepage, null);
    // A stranger does not even see the vault; Claude is not let in (noClaude), checked by the router.
    assert.equal((await ws(b, N, v)).status, 404);
    assert.equal((await b.call(N, 'PUT', `/v3/vaults/${v}/workspace`, all)).status, 404);
  } finally {
    await b.close();
  }
});

test('6.5: CSS snippets are sanitised on the server too; oversize and odd input is refused or cut', async () => {
  const b = await muBoot();
  try {
    const { v, E } = await team(b);
    const r = await b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, { snippets: [{ name: 'Rot <b>', css: '.a{color:red}\n@import url(https://evil.example/x.css);\n.b{background:url(https://evil.example/p.png)}', on: true }, { name: '', css: 'x' }, 'kaputt'] });
    assert.equal(r.status, 200);
    const s = r.body.snippets as { name: string; css: string; on: boolean }[];
    assert.equal(s.length, 1);
    assert.equal(s[0]?.name, 'Rot b');
    assert.match(s[0]?.css ?? '', /color:red/);
    assert.doesNotMatch(s[0]?.css ?? '', /evil|@import/);
    assert.equal((await b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, { layout: { big: 'x'.repeat(60_000), more: ['y'.repeat(60_000), 'z'.repeat(60_000), 'w'.repeat(60_000), 'q'.repeat(60_000)] } })).status, 400);
    let deep: unknown = 1;
    for (let i = 0; i < 40; i++) deep = { d: deep };
    assert.equal((await b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, { layout: deep })).status, 400);
    assert.equal((await b.call(E, 'PUT', `/v3/vaults/${v}/workspace`, { layout: { ['__proto__']: { polluted: true } } })).status, 200);
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
  } finally {
    await b.close();
  }
});

test('6.5 Tag Wrangler: rename and merge only in notes the person may write; hidden notes untouched and uncounted', async () => {
  const b = await muBoot();
  try {
    const { v, R, X, N } = await team(b);
    const text = (p: string): string => b.service.vaults.store(v).get(p)?.content ?? '';
    const rename = (c: Client, from: string, to: string, dry = false) => b.call(c, 'POST', `/v3/vaults/${v}/tags/rename`, { from, to, dry });
    // A reader may rename nothing: every note is reported as skipped, nothing changes.
    const r = await rename(R, 'team', 'gruppe');
    assert.deepEqual([r.status, r.body.updated, r.body.skipped], [200, 0, 3]);
    assert.match(text('Offen.md'), /#team/);
    // X (editor, without the folder Geheim): the dry run counts only what X sees, and "intern" (only in a hidden note)
    // is no merge for X (no oracle).
    const dry = await rename(X, 'team', 'intern', true);
    assert.deepEqual([dry.body.notes, dry.body.updated, dry.body.skipped, dry.body.merge], [2, 2, 0, false]);
    assert.match(text('Offen.md'), /#team/, 'a dry run changes nothing');
    const done = await rename(X, 'team', 'gruppe');
    assert.deepEqual([done.body.updated, done.body.skipped], [2, 0]);
    assert.equal(text('Offen.md'), 'Offen #gruppe, siehe [[Quelle]]');
    assert.equal(text('Projekt/Plan.md'), '---\ntags: [gruppe/alt]\n---\nProjekt');
    assert.equal(text('Geheim/Plan.md'), 'Streng vertraulich #team #intern', 'the hidden note is untouched');
    // The owner sees everything: a merge onto an existing tag is announced.
    assert.equal((await rename(b.owner, 'gruppe', 'intern', true)).body.merge, true);
    // Strangers, bad names, renaming into an own child.
    assert.equal((await rename(N, 'team', 'x')).status, 404);
    for (const [f, t] of [['team', 'a b'], ['team', '123'], ['', 'x'], ['team', 'team/kind']]) assert.equal((await rename(b.owner, f as string, t as string)).status, 400, `${f} -> ${t}`);
  } finally {
    await b.close();
  }
});

test('6.5 note composer: merge appends the text, links follow, the source goes to the trash; rights apply', async () => {
  const b = await muBoot();
  try {
    const { v, E, R, X } = await team(b);
    const st = b.service.vaults.store(v);
    const id = (p: string): string => st.get(p)?.id ?? '';
    // A reader may not merge.
    assert.equal((await b.call(R, 'POST', `/v3/vaults/${v}/notes/${id('Quelle.md')}/merge`, { into: id('Ziel.md') })).status, 403);
    // X cannot merge into or out of a hidden note (it is not there for X).
    assert.equal((await b.call(X, 'POST', `/v3/vaults/${v}/notes/${id('Quelle.md')}/merge`, { into: id('Geheim/Plan.md') })).status, 404);
    const m = await b.call(E, 'POST', `/v3/vaults/${v}/notes/${id('Quelle.md')}/merge`, { into: id('Ziel.md') });
    assert.equal(m.status, 200, JSON.stringify(m.body));
    assert.equal(st.get('Ziel.md')?.content, '# Ziel\nAnfang\n\nText der Quelle');
    assert.ok(!st.get('Quelle.md'));
    assert.equal(st.get('Offen.md')?.content, 'Offen #team, siehe [[Ziel]]');
    assert.deepEqual(m.body.updated, ['Offen.md']);
    const trash = await b.call(E, 'GET', `/v3/vaults/${v}/trash`);
    assert.ok((trash.body.trash as { path: string }[]).some((t) => t.path === 'Quelle.md'));
    // At the start: after the target's front matter.
    await b.call(E, 'PUT', `/v3/vaults/${v}/notes`, { path: 'A.md', content: 'Teil A', baseRev: null });
    await b.call(E, 'PUT', `/v3/vaults/${v}/notes`, { path: 'B.md', content: '---\nx: 1\n---\nTeil B', baseRev: null });
    assert.equal((await b.call(E, 'POST', `/v3/vaults/${v}/notes/${id('A.md')}/merge`, { into: id('B.md'), at: 'start' })).status, 200);
    assert.equal(st.get('B.md')?.content, '---\nx: 1\n---\nTeil A\n\nTeil B');
    // Into itself: refused.
    assert.equal((await b.call(E, 'POST', `/v3/vaults/${v}/notes/${id('B.md')}/merge`, { into: id('B.md') })).status, 400);
    assert.ok((await readdir(b.dir)).length > 0);
  } finally {
    await b.close();
  }
});

test('6.5: a PDF attachment is served as application/pdf, still as a download in a sandbox (the app passes only pictures and PDF)', async () => {
  const b = await muBoot();
  try {
    const v = b.service.ownerVault;
    const bytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< >>\nendobj\ntrailer\n<< >>\n%%EOF\n', 'latin1');
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256').update(bytes).digest('hex');
    const up = await fetch(`${b.base}/v3/vaults/${v}/files/${hash}`, { method: 'PUT', headers: { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device, 'x-file-name': 'Plan.pdf' }, body: bytes });
    assert.ok(up.status < 300, String(up.status));
    const r = await fetch(`${b.base}/v3/vaults/${v}/files/${hash}`, { headers: { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    assert.match(r.headers.get('content-disposition') ?? '', /^attachment;/);
    assert.equal(r.headers.get('content-security-policy'), "default-src 'none'; sandbox");
    // Something else with an unknown type stays a plain download.
    const other = Buffer.from('nur Text');
    const h2 = createHash('sha256').update(other).digest('hex');
    await fetch(`${b.base}/v3/vaults/${v}/files/${h2}`, { method: 'PUT', headers: { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device, 'x-file-name': 'falsch.pdf' }, body: other });
    const r2 = await fetch(`${b.base}/v3/vaults/${v}/files/${h2}`, { headers: { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device } });
    assert.equal(r2.headers.get('content-type'), 'application/octet-stream');
  } finally {
    await b.close();
  }
});
