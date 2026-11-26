import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createHttpServer } from '../src/http.js';
import { uiHandler } from '../src/ui.js';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';

/**
 * Independent review 6.6c (server). FINDING tests assert the secure behaviour and FAIL on bd435e1; CONTROL tests are
 * attacks that were correctly blocked and pass.
 */

async function team(b: MuBooted) {
  const X = await b.member('Editorin');
  const R = await b.member('Leserin');
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${X.userId}`, { role: 'editor' })).status, 200);
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${R.userId}`, { role: 'reader' })).status, 200);
  return { v, X, R };
}

const idOf = (b: MuBooted, v: string, path: string): string => b.service.vaults.store(v).get(path)?.id ?? '';

async function put(b: MuBooted, c: Client, v: string, path: string, content: string): Promise<void> {
  const r = await b.call(c, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null });
  assert.equal(r.status, 200, `create ${path}: ${JSON.stringify(r.body)}`);
}

async function hide(b: MuBooted, v: string, who: Client, target: { noteId: string } | { folder: string }, role: 'none' | 'reader' | 'editor' = 'none'): Promise<void> {
  const r = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: who.userId, ...target, role });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

// ---------------------------------------------------------------- R66C-1: ensure is an existence oracle

test('FINDING R66C-1: a vault reader learns that a hidden note exists through POST /notes/ensure (409 vs 403)', async () => {
  const b = await muBoot();
  try {
    const { v, R } = await team(b);
    await put(b, b.owner, v, 'Personal/Kündigung Müller.md', 'vertraulich');
    await hide(b, v, R, { noteId: idOf(b, v, 'Personal/Kündigung Müller.md') });
    // The ordinary create path answers the same for both (403: a reader may not create): no oracle there.
    const putHidden = await b.call(R, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Personal/Kündigung Müller.md', content: 'x', baseRev: null });
    const putFree = await b.call(R, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Personal/Kündigung Schmidt.md', content: 'x', baseRev: null });
    assert.equal(putHidden.status, putFree.status, 'control: PUT is no oracle');
    // ensure must not differ either.
    const hidden = await b.call(R, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Personal/Kündigung Müller.md', content: '' });
    const free = await b.call(R, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Personal/Kündigung Schmidt.md', content: '' });
    assert.equal(hidden.status, free.status, `hidden note answers ${hidden.status}, a free name ${free.status}: the name of a hidden note can be probed`);
  } finally {
    await b.close();
  }
});

test('FINDING R66C-1b: the same oracle works case-insensitively and inside a folder hidden from the reader', async () => {
  const b = await muBoot();
  try {
    const { v, R } = await team(b);
    await put(b, b.owner, v, 'Vorstand/Fusion Projekt Adler.md', 'geheim');
    await hide(b, v, R, { folder: 'Vorstand' });
    const hidden = await b.call(R, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'vorstand/fusion projekt adler.md', content: '' });
    const free = await b.call(R, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'vorstand/fusion projekt bär.md', content: '' });
    assert.equal(hidden.status, free.status, `hidden ${hidden.status} vs free ${free.status}`);
  } finally {
    await b.close();
  }
});

test('FINDING R66C-1c: an editor whose folder is read-only for them can probe hidden names there through ensure', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    await put(b, b.owner, v, 'Archiv/Abmahnung 2026.md', 'geheim');
    await hide(b, v, X, { folder: 'Archiv' }, 'reader');
    await hide(b, v, X, { noteId: idOf(b, v, 'Archiv/Abmahnung 2026.md') }, 'none');
    const hidden = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Archiv/Abmahnung 2026.md', content: '' });
    const free = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Archiv/Abmahnung 2027.md', content: '' });
    assert.equal(hidden.status, free.status, `hidden ${hidden.status} vs free ${free.status}`);
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------- controls

test('CONTROL: ensure under concurrency (8 calls, mixed case) creates exactly one daily note', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    const paths = ['Journal/2026-11-19.md', 'journal/2026-11-19.md', 'JOURNAL/2026-11-19.md', 'Journal/2026-11-19.md'];
    const rs = await Promise.all([...paths, ...paths].map((p, i) => b.call(i % 2 ? X : b.owner, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: p, content: `# ${i}\n` })));
    assert.equal(rs.filter((r) => r.status === 201).length, 1, JSON.stringify(rs.map((r) => r.status)));
    assert.ok(rs.every((r) => r.status === 201 || r.status === 200));
    const live = b.service.vaults.store(v).list().filter((n) => !n.deleted && n.path.toLowerCase() === 'journal/2026-11-19.md');
    assert.equal(live.length, 1);
  } finally {
    await b.close();
  }
});

test('CONTROL: ensure of an existing visible note returns it unchanged (own text dropped)', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    await put(b, b.owner, v, 'Daily/2026-11-19.md', 'original');
    const r = await b.call(X, 'POST', `/v3/vaults/${v}/notes/ensure`, { path: 'Daily/2026-11-19.md', content: 'overwrite attempt' });
    assert.equal(r.status, 200);
    assert.equal(b.service.vaults.store(v).get('Daily/2026-11-19.md')?.content, 'original');
  } finally {
    await b.close();
  }
});

test('CONTROL: merge into a note that a person reads who cannot read the source is refused (readers_differ), nothing moves', async () => {
  const b = await muBoot();
  try {
    const { v, R } = await team(b);
    await put(b, b.owner, v, 'Geheim/Quelle.md', 'SECRET-TEXT');
    await put(b, b.owner, v, 'Offen/Ziel.md', 'public');
    await hide(b, v, R, { noteId: idOf(b, v, 'Geheim/Quelle.md') });
    const r = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${idOf(b, v, 'Geheim/Quelle.md')}/merge`, { into: idOf(b, v, 'Offen/Ziel.md') });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'readers_differ');
    assert.equal(b.service.vaults.store(v).get('Offen/Ziel.md')?.content, 'public');
    assert.ok(b.service.vaults.store(v).get('Geheim/Quelle.md'));
  } finally {
    await b.close();
  }
});

test('CONTROL: extract into a new note in a folder others read is refused when they cannot read the source', async () => {
  const b = await muBoot();
  try {
    const { v, R } = await team(b);
    await put(b, b.owner, v, 'Geheim/Quelle.md', 'a SECRET-TEXT b');
    await hide(b, v, R, { folder: 'Geheim' });
    const r = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${idOf(b, v, 'Geheim/Quelle.md')}/extract`, { text: 'SECRET-TEXT', path: 'Offen/Neu.md', content: 'SECRET-TEXT' });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'readers_differ');
    assert.equal(b.service.vaults.store(v).get('Offen/Neu.md'), null);
    // Text that does not stand in the source is refused (no arbitrary write through extract).
    const forged = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${idOf(b, v, 'Geheim/Quelle.md')}/extract`, { text: 'NOT THERE', path: 'Geheim/Neu.md', content: 'NOT THERE' });
    assert.equal(forged.status, 400);
  } finally {
    await b.close();
  }
});

test('CONTROL: extract into a hidden note id answers like an unknown id (404)', async () => {
  const b = await muBoot();
  try {
    const { v, X } = await team(b);
    await put(b, X, v, 'Offen/Quelle.md', 'abc');
    await put(b, b.owner, v, 'Offen/Versteckt.md', 'x');
    await hide(b, v, X, { noteId: idOf(b, v, 'Offen/Versteckt.md') });
    const src = idOf(b, v, 'Offen/Quelle.md');
    const hidden = await b.call(X, 'POST', `/v3/vaults/${v}/notes/${src}/extract`, { text: 'abc', into: idOf(b, v, 'Offen/Versteckt.md') });
    const unknown = await b.call(X, 'POST', `/v3/vaults/${v}/notes/${src}/extract`, { text: 'abc', into: 'ffffffffffffffff' });
    assert.equal(hidden.status, unknown.status);
    assert.equal(b.service.vaults.store(v).get('Offen/Versteckt.md')?.content, 'x');
  } finally {
    await b.close();
  }
});

test('CONTROL: a version written under a folder hidden from the reader does not show in its history after a move', async () => {
  const b = await muBoot();
  try {
    const { v, R } = await team(b);
    await hide(b, v, R, { folder: 'Entwurf' });
    await put(b, b.owner, v, 'Entwurf/Plan.md', 'DRAFT-SECRET');
    const id = idOf(b, v, 'Entwurf/Plan.md');
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/move`, { to: 'Offen/Plan.md' })).status, 200);
    const r = await b.call(R, 'GET', `/v3/vaults/${v}/notes/${id}/versions`);
    assert.equal(r.status, 200);
    const vs = r.body.versions as { path: string; rev: number }[];
    assert.ok(vs.every((x) => !x.path.startsWith('Entwurf/')), JSON.stringify(vs));
    for (const x of vs) {
      const one = await b.call(R, 'GET', `/v3/vaults/${v}/versions?path=${encodeURIComponent('Offen/Plan.md')}&rev=${x.rev}`);
      assert.ok(!JSON.stringify(one.body).includes('DRAFT-SECRET') || x.path.startsWith('Offen/'));
    }
  } finally {
    await b.close();
  }
});

test('CONTROL: the regex worker copy filled by the owner never answers a reader with a hidden note', async () => {
  const b = await muBoot();
  try {
    const { v, R } = await team(b);
    await put(b, b.owner, v, 'Geheim/a.md', 'zebrafisch geheim');
    await put(b, b.owner, v, 'Offen/b.md', 'zebrafisch offen');
    await hide(b, v, R, { folder: 'Geheim' });
    // A cold worker can hit the 1.5 s limit on a loaded test machine (422): asked again then.
    const q = async (c: Client) => {
      const url = `/v3/vaults/${v}/query?q=${encodeURIComponent('/zebra[a-z]+/')}`;
      const first = await b.call(c, 'GET', url);
      return first.status === 422 ? b.call(c, 'GET', url) : first;
    };
    const own = await q(b.owner);
    assert.equal(own.status, 200);
    assert.equal((own.body.hits as unknown[]).length, 2);
    const r = await q(R);
    assert.equal(r.status, 200);
    assert.equal((r.body.hits as unknown[]).length, 1);
    assert.ok(!JSON.stringify(r.body).includes('Geheim'));
  } finally {
    await b.close();
  }
});

test('CONTROL: a direct link over GET (/new, /daily) writes nothing on the server; it only serves the page', async () => {
  const b = await muBoot();
  const srv = createHttpServer(b.service, uiHandler());
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const { v } = await team(b);
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const before = b.service.vaults.store(v).list().length;
    for (const u of [`/new?vault=Team&file=Pwned&content=x&overwrite=true`, '/daily?vault=Team&content=x', '/unique?content=x']) {
      const r = await fetch(base + u, { headers: { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device } });
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-type') ?? '', /text\/html/);
      assert.match(r.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
      await r.arrayBuffer();
    }
    assert.equal(b.service.vaults.store(v).list().length, before);
    const post = await fetch(`${base}/new?file=x`, { method: 'POST' });
    assert.notEqual(post.status, 200);
  } finally {
    await new Promise<void>((r) => srv.close(() => r()));
    await b.close();
  }
});
