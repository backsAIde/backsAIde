import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './dom.js';

installDom();

/**
 * 9.1.0: a new note made in the browser without a connection (BrowserSource). It waits in the page's memory only, the
 * page warns before closing, and it goes to the server with the next round; a name taken meanwhile gives a conflict
 * copy, never an overwrite. Fake server in memory behind a stubbed fetch (offline: fetch rejects with a TypeError).
 */

const V = '0123456789abcdef';
interface Rec { id: string; path: string; content: string; rev: number }
const server = { online: true, rev: 10, notes: new Map<string, Rec>(), puts: [] as { path: string; content: string; baseRev: unknown; merge?: unknown }[] };
let ids = 0;
const nextId = (): string => (++ids).toString(16).padStart(16, '0');
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const v3 = (n: Rec): Record<string, unknown> => ({ ...n, updatedAt: new Date().toISOString(), write: true });

globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  if (!server.online) throw new TypeError('Failed to fetch');
  const u = new URL(String(url), 'http://localhost');
  const method = init?.method ?? 'GET';
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  if (method === 'GET' && u.pathname === `/v3/vaults/${V}/changes`) {
    const since = Number(u.searchParams.get('since'));
    return json(200, { rev: server.rev, changes: [...server.notes.values()].filter((n) => n.rev > since).map(v3) });
  }
  if (method === 'PUT' && u.pathname === `/v3/vaults/${V}/notes`) {
    const path = String(body.path);
    const content = String(body.content);
    server.puts.push({ path, content, baseRev: body.baseRev, merge: body.merge });
    const had = server.notes.get(path);
    if (had && body.baseRev === null) {
      if (body.merge !== 'copy') return json(409, { error: 'conflict', current: v3(had) });
      const copyPath = path.replace(/\.md$/, ' (Konflikt).md');
      const copy = { id: nextId(), path: copyPath, content, rev: ++server.rev };
      server.notes.set(copyPath, copy);
      return json(409, { error: 'conflict', copy: { path: copyPath } });
    }
    if (had && body.baseRev !== had.rev) return json(409, { error: 'conflict', current: v3(had) });
    const n = { id: had?.id ?? nextId(), path, content, rev: ++server.rev };
    server.notes.set(path, n);
    return json(200, { note: v3(n), merged: false });
  }
  return json(404, { error: 'not_found' });
}) as typeof fetch;

const vault = { id: V, name: 'Privat', kind: 'personal' as const, role: 'owner' as const, access: 'admin' as const };

function unloadBlocked(): boolean {
  const e = new window.Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

test('offline: a new note waits in memory, warns before unload and goes to the server with the next round', async () => {
  const { BrowserSource, unsentCount } = await import('../src/workspace/source.js');
  const s = new BrowserSource(vault);
  server.online = false;
  const r = await s.save('Neu.md', 'Hallo', null);
  assert.deepEqual(r, { ok: true, rev: 0, merged: false, queued: true });
  assert.equal(unsentCount(), 1);
  assert.equal(unloadBlocked(), true, 'the page asks before closing');
  // Typed on while offline: the waiting text follows.
  await s.save('Neu.md', 'Hallo Welt', 0);
  // Still offline: the feed answers without throwing (the note is shown already).
  assert.deepEqual(await s.changes(10), { rev: 10, changes: [] });
  // Nothing of it in browser storage (backend duty).
  for (const st of [window.localStorage, window.sessionStorage]) for (let i = 0; i < st.length; i++) assert.ok(!String(st.getItem(st.key(i) ?? '')).includes('Hallo'));
  assert.equal(document.cookie.includes('Hallo'), false);
  server.online = true;
  const c = await s.changes(10);
  assert.equal(server.notes.get('Neu.md')?.content, 'Hallo Welt');
  assert.equal(server.puts.at(-1)?.merge, 'copy');
  assert.ok(c.changes.some((x) => x.path === 'Neu.md' && !('deleted' in x) && x.id !== null));
  assert.equal(unsentCount(), 0);
  assert.equal(unloadBlocked(), false, 'no warning once everything is on the server');
  // A save right after, still on the queued base (0), builds on the revision the server gave it.
  const after = await s.save('Neu.md', 'Hallo Welt!', 0);
  assert.equal(after.ok, true);
  assert.equal(server.notes.get('Neu.md')?.content, 'Hallo Welt!');
});

test('a name taken meanwhile is never overwritten: the offline text becomes a conflict copy', async () => {
  const { BrowserSource, unsentCount } = await import('../src/workspace/source.js');
  const s = new BrowserSource(vault);
  const notices: string[] = [];
  s.onNotice((x) => notices.push(x));
  server.online = false;
  await s.save('Plan.md', 'offline Text', null);
  // Another device made the note meanwhile.
  server.notes.set('Plan.md', { id: nextId(), path: 'Plan.md', content: 'vom anderen Gerät', rev: ++server.rev });
  server.online = true;
  const c = await s.changes(server.rev - 1);
  assert.equal(server.notes.get('Plan.md')?.content, 'vom anderen Gerät');
  assert.equal(server.notes.get('Plan (Konflikt).md')?.content, 'offline Text');
  assert.equal(unsentCount(), 0);
  assert.match(notices.join('\n'), /Plan.*gab es auf dem Server schon.*Plan \(Konflikt\)/);
  // The note shown for the queued text gives way to the one on the server.
  assert.ok(c.changes.some((x) => x.path === 'Plan.md' && 'deleted' in x));
  assert.ok(c.changes.some((x) => x.path === 'Plan.md' && !('deleted' in x) && x.content === 'vom anderen Gerät'));
});

test('a waiting note can be removed or renamed before it is sent; a new source of the same vault keeps the queue', async () => {
  const { BrowserSource, unsentCount } = await import('../src/workspace/source.js');
  const s = new BrowserSource(vault);
  server.online = false;
  await s.save('Weg.md', 'x', null);
  await s.save('Alt.md', 'y', null);
  assert.equal(await s.remove({ id: null, path: 'Weg.md', content: 'x', rev: 0, updatedAt: '', write: true }), true);
  const m = await s.move({ id: null, path: 'Alt.md', content: 'y', rev: 0, updatedAt: '', write: true }, 'Neu benannt.md');
  assert.notEqual(m, 'conflict');
  assert.equal(unsentCount(), 1);
  const again = new BrowserSource(vault);
  assert.equal(again.pending(), 1);
  server.online = true;
  await again.changes(server.rev);
  assert.equal(server.notes.get('Neu benannt.md')?.content, 'y');
  assert.equal(server.notes.has('Weg.md'), false);
  assert.equal(server.notes.has('Alt.md'), false);
  assert.equal(unsentCount(), 0);
});

test('online, and for existing notes, nothing is queued: errors go to the caller as before', async () => {
  const { BrowserSource, unsentCount } = await import('../src/workspace/source.js');
  const s = new BrowserSource(vault);
  server.online = false;
  await assert.rejects(s.save('Neu.md', 'z', 3), TypeError);
  await assert.rejects(s.changes(0), TypeError);
  assert.equal(unsentCount(), 0);
  server.online = true;
  const taken = await s.save('Neu.md', 'z', null);
  assert.equal(taken.ok, false, 'an existing name online is a conflict, not an overwrite');
});
