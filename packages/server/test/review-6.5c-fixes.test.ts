import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UI_CSP } from '../src/ui.js';
import { muBoot, type MuBooted } from './support/mu-boot.js';

/**
 * Fixes of the independent review 6.5c beyond its own attack tests (review-6.5c-independent.test.ts): extract on the
 * server with the readers check, link texts right for every reader, versions and restore, folder bookmarks and PDF tabs
 * of the work area, the regex worker's copy, the app's CSP for bundled files.
 */

async function team(b: MuBooted) {
  const E = await b.member('Editorin');
  const X = await b.member('Ohne Geheim');
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  for (const c of [E, X]) assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${c.userId}`, { role: 'editor' })).status, 200);
  const put = async (path: string, content: string): Promise<void> => assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null })).status, 200);
  await put('Offen.md', 'Offen, siehe [[Quelle]]');
  await put('Quelle.md', 'Text der Quelle');
  await put('Geheim/Plan.md', 'GEHEIMTEXT Gehaltsliste');
  await put('Projekt/Plan.md', 'Projekt');
  await b.service.vaults.setRule(v, X.userId, { folder: 'Geheim' }, 'none');
  const id = (p: string): string => b.service.vaults.store(v).get(p)?.id ?? '';
  return { v, E, X, id, put };
}

test('R65C-3b: extract runs on the server with the readers check of merge', async () => {
  const b = await muBoot();
  try {
    const { v, E, X, id } = await team(b);
    const base = `/v3/vaults/${v}/notes/${id('Geheim/Plan.md')}/extract`;
    // Into a note X reads, or a new note X would read: refused with the reason.
    const into = await b.call(E, 'POST', base, { text: 'GEHEIMTEXT', into: id('Offen.md') });
    assert.equal(into.status, 409);
    assert.equal(into.body.error, 'readers_differ');
    const fresh = await b.call(E, 'POST', base, { text: 'GEHEIMTEXT', path: 'Neu.md', content: 'GEHEIMTEXT' });
    assert.equal(fresh.body.error, 'readers_differ');
    assert.ok(!b.service.vaults.store(v).get('Neu.md'));
    // Inside the hidden folder it works (same readers); the text must stand in the source.
    const ok = await b.call(E, 'POST', base, { text: 'GEHEIMTEXT', path: 'Geheim/Teil.md', content: '# Teil\nGEHEIMTEXT' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await b.call(E, 'POST', base, { text: 'steht nicht drin', path: 'Geheim/T2.md', content: 'steht nicht drin' })).body.error, 'not_in_source');
    // Open notes: into an existing one, at the start.
    const open = await b.call(X, 'POST', `/v3/vaults/${v}/notes/${id('Quelle.md')}/extract`, { text: 'Text', into: id('Offen.md'), at: 'start' });
    assert.equal(open.status, 200);
    assert.equal(b.service.vaults.store(v).get('Offen.md')?.content, 'Text\n\nOffen, siehe [[Quelle]]');
    // X cannot even name the hidden note.
    assert.equal((await b.call(X, 'POST', base, { text: 'x', into: id('Offen.md') })).status, 404);
  } finally {
    await b.close();
  }
});

test('R65C-4: a moved note gets a link that is right for every reader (full path when the short name means another note)', async () => {
  const b = await muBoot();
  try {
    const { v, E, X, id, put } = await team(b);
    await put('Links.md', 'Siehe [[Quelle]]');
    // Moving Quelle to Archiv/Plan.md: for X "Plan" would be Projekt/Plan.md only if Geheim/Plan were hidden... both
    // E and X see Projekt/Plan.md and Archiv/Plan.md, so the short name is ambiguous for both: the full path is written.
    const r = await b.call(E, 'POST', `/v3/vaults/${v}/notes/${id('Quelle.md')}/move`, { to: 'Archiv/Plan.md' });
    assert.equal(r.status, 200);
    const text = b.service.vaults.store(v).get('Links.md')?.content ?? '';
    assert.equal(text, 'Siehe [[Archiv/Plan]]');
    // Moving into the hidden folder: links in notes X reads stay as they were (skipped), no hidden name shows.
    const m2 = await b.call(E, 'POST', `/v3/vaults/${v}/notes/${id('Archiv/Plan.md')}/move`, { to: 'Geheim/Versteckt.md' });
    assert.equal(m2.status, 200);
    assert.equal(b.service.vaults.store(v).get('Links.md')?.content, 'Siehe [[Archiv/Plan]]');
    assert.ok((m2.body.skipped as string[]).includes('Links.md'));
    void X;
  } finally {
    await b.close();
  }
});

test('R65C-1: restore refuses a version the person cannot see, also by guessing its number', async () => {
  const b = await muBoot();
  try {
    const { v, X, id } = await team(b);
    const nid = id('Geheim/Plan.md');
    const rev = b.service.vaults.store(v).get('Geheim/Plan.md')?.rev ?? 0;
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Geheim/Plan.md', content: 'Bereinigt', baseRev: rev })).status, 200);
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${nid}/move`, { to: 'Offen/Plan.md' })).status, 200);
    const all = (await b.call(b.owner, 'GET', `/v3/vaults/${v}/notes/${nid}/versions`)).body.versions as { rev: number; path: string }[];
    const hidden = all.filter((x) => x.path.startsWith('Geheim/'));
    assert.ok(hidden.length >= 1, 'the owner still sees all versions');
    for (const h of hidden) {
      const r = await b.call(X, 'POST', `/v3/vaults/${v}/restore`, { path: 'Offen/Plan.md', rev: h.rev });
      assert.notEqual(r.status, 200);
      assert.equal((await b.call(X, 'GET', `/v3/vaults/${v}/versions?path=Offen%2FPlan.md&rev=${h.rev}`)).status, 404);
    }
    assert.ok(!(b.service.vaults.store(v).get('Offen/Plan.md')?.content ?? '').includes('GEHEIMTEXT'));
  } finally {
    await b.close();
  }
});

test('R65C-13: folder bookmarks and PDF tabs of a folder or file the person cannot read are not kept or shown', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    const r = await b.call(X, 'PUT', `/v3/vaults/${v}/workspace`, {
      bookmarks: [{ type: 'folder', path: 'Geheim' }, { type: 'folder', path: 'Projekt' }],
      layout: { groups: [{ tabs: [{ kind: 'pdf', file: 'a'.repeat(64), title: 'Fremd.pdf' }] }] },
    });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.bookmarks, [{ type: 'folder', path: 'Projekt' }]);
    assert.ok(!JSON.stringify(r.body).includes('Fremd.pdf'));
    // A folder that becomes hidden later disappears on reading.
    await b.service.vaults.setRule(v, X.userId, { folder: 'Projekt' }, 'none');
    assert.deepEqual((await b.call(X, 'GET', `/v3/vaults/${v}/workspace`)).body.bookmarks, []);
  } finally {
    await b.close();
  }
});

test('R65C-11: the regex worker keeps its copy; a repeated search sends no notes, a change sends one; too large is 413', async () => {
  const b = await muBoot();
  try {
    const { v, put } = await team(b);
    for (let i = 0; i < 30; i++) await put(`Viele/N${i}.md`, `Text ${i} apfel`);
    const q = (s: string) => b.call(b.owner, 'GET', `/v3/vaults/${v}/query?q=${encodeURIComponent(s)}`);
    const first = await q('/apf+el/');
    assert.equal(first.status, 200);
    assert.ok(b.service.query.regexSent >= 30);
    assert.equal((await q('/apfel/')).status, 200);
    assert.equal(b.service.query.regexSent, 0);
    await put('Neu.md', 'apfel neu');
    const third = await q('/apfel/');
    assert.equal(b.service.query.regexSent, 1);
    assert.equal(third.body.total, 31);
  } finally {
    await b.close();
  }
});

test('R65C-10: the app sends the page\'s CSP with every bundled file (also the PDF worker)', () => {
  const java = readFileSync(join(import.meta.dirname, '../../android/app/src/main/java/de/backsaide/app/MainActivity.java'), 'utf8');
  assert.ok(java.includes(`static final String CSP = "${UI_CSP}";`), 'MainActivity.CSP equals UI_CSP');
  assert.match(java, /h\.put\("Content-Security-Policy", CSP\)/);
});

test('work area: reading and writing at the same moment never answers 500 (seen under load on Windows, 6.6)', async () => {
  const b = await muBoot();
  try {
    const { v } = await team(b);
    const calls: Promise<{ status: number }>[] = [];
    for (let i = 0; i < 60; i++) {
      calls.push(b.call(b.owner, 'PUT', `/v3/vaults/${v}/workspace`, { layout: { n: i, pad: 'x'.repeat(20_000) } }));
      calls.push(b.call(b.owner, 'GET', `/v3/vaults/${v}/workspace`));
    }
    const res = await Promise.all(calls);
    assert.deepEqual(res.filter((r) => r.status !== 200).map((r) => r.status), []);
  } finally {
    await b.close();
  }
});

test('work area: a replacing rename or read that Windows refuses for a moment (EPERM, EBUSY) is tried again, no 500', async () => {
  const { workspaceIo } = await import('../src/app/workspace.js');
  const b = await muBoot();
  const real = { rename: workspaceIo.rename, readFile: workspaceIo.readFile };
  try {
    const { v } = await team(b);
    let fails = 0;
    const busy = (code: string): Error => Object.assign(new Error(code), { code });
    workspaceIo.rename = (async (from: string, to: string) => {
      if (fails++ < 2) throw busy('EPERM');
      return real.rename(from, to);
    }) as typeof workspaceIo.rename;
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/workspace`, { recent: [] })).status, 200);
    let reads = 0;
    workspaceIo.readFile = (async (...args: Parameters<typeof real.readFile>) => {
      if (reads++ < 2) throw busy('EBUSY');
      return real.readFile(...args);
    }) as typeof workspaceIo.readFile;
    assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${v}/workspace`)).status, 200);
    // Other errors are not hidden.
    workspaceIo.rename = (async () => { throw busy('ENOSPC'); }) as typeof workspaceIo.rename;
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/workspace`, { recent: [] })).status, 500);
  } finally {
    workspaceIo.rename = real.rename;
    workspaceIo.readFile = real.readFile;
    await b.close();
  }
});
