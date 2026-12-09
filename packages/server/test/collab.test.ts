import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import { checkUpdate } from '../src/collab/updates.js';
import { cleanAwareness } from '../src/collab/presence.js';
import { applyTextDiff } from '../src/collab/textdiff.js';
import { VaultService } from '../src/app/vaults.js';
import { TestPeer, boot, destroyPeers, msg, until, type Booted, type Client } from './support/collab-boot.js';

after(() => destroyPeers());

/**
 * Real-time collaboration (6.2): sync between peers, writers without an editor, rights per change, disconnect on
 * revocation, presence, limits, persistence with compaction and versions at rest.
 */

async function sharedNote(b: Booted, text = 'Hallo') {
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  const put = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: text, baseRev: null });
  assert.equal(put.status, 200);
  const id = (put.body.note as { id: string }).id;
  return { v, id };
}

const storeText = (b: Booted, v: string, id: string): string => b.service.vaults.store(v).getById(id)?.content ?? '';

test('unit: update check refuses other root types, maps, nested types and formats; counts inserted characters', () => {
  const ok = new Y.Doc();
  let u: Uint8Array = new Uint8Array();
  ok.on('update', (x: Uint8Array) => (u = x));
  ok.getText('body').insert(0, 'abc');
  assert.deepEqual(checkUpdate(u), { ok: true, content: true, inserted: 3, structs: 1, clients: [ok.clientID] });
  const empty = Y.encodeStateAsUpdate(new Y.Doc());
  assert.deepEqual(checkUpdate(empty), { ok: true, content: false, inserted: 0, structs: 0, clients: [] });
  const bad = (f: (d: Y.Doc) => void): boolean => {
    const d = new Y.Doc();
    f(d);
    return checkUpdate(Y.encodeStateAsUpdate(d)).ok;
  };
  assert.equal(bad((d) => d.getText('other').insert(0, 'x')), false, 'other root');
  assert.equal(bad((d) => d.getMap('body').set('a', 1)), false, 'map');
  assert.equal(bad((d) => d.getText('body').insert(0, 'x', { bold: true })), false, 'format');
  assert.equal(bad((d) => d.getText('body').insertEmbed(0, { a: 1 })), false, 'embed');
  assert.equal(checkUpdate(new Uint8Array([1, 2, 3, 250])).ok, false, 'garbage');
});

test('unit: text diff keeps surrogate pairs and makes one change', () => {
  const d = new Y.Doc();
  const t = d.getText('body');
  t.insert(0, 'a😀b');
  applyTextDiff(t, 'a😁b');
  assert.equal(t.toString(), 'a😁b');
  applyTextDiff(t, 'x a😁b y');
  assert.equal(t.toString(), 'x a😁b y');
});

test('unit: presence identity comes from the server, ids of others and too many ids are refused', () => {
  const enc = (entries: [number, number, unknown][]): Uint8Array => {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, entries.length);
    for (const [id, clock, state] of entries) {
      encoding.writeVarUint(e, id);
      encoding.writeVarUint(e, clock);
      encoding.writeVarString(e, JSON.stringify(state));
    }
    return encoding.toUint8Array(e);
  };
  const owner = { ids: new Set<number>() };
  const r = cleanAwareness(enc([[7, 1, { user: { name: 'Chefin', color: 'red;background:url(x)' }, cursor: { anchor: { type: null, tname: 'body', item: null, assoc: 0 }, head: { evil: 1 } } }]]), owner, () => false, { userId: 'u1', name: 'Ben' });
  assert.notEqual(r, 'refuse');
  if (r === 'refuse') return;
  const aw = JSON.stringify([...r.update]);
  assert.ok(aw.length > 0);
  const text = Buffer.from(r.update).toString('utf8');
  assert.ok(text.includes('"name":"Ben"') && !text.includes('Chefin') && !text.includes('url('), 'name and colour from the server');
  assert.ok(text.includes('"cursor":null'), 'a malformed cursor is dropped');
  assert.equal(cleanAwareness(enc([[9, 1, {}]]), owner, (id) => id === 9, { userId: 'u1', name: 'Ben' }), 'refuse', 'id of another connection');
  assert.equal(cleanAwareness(enc([[1, 1, {}], [2, 1, {}], [3, 1, {}], [4, 1, {}], [5, 1, {}]]), owner, () => false, { userId: 'u1', name: 'Ben' }), 'refuse', 'too many ids');
});

test('two peers write at once and converge; the text reaches the store; hello carries epoch, role and change number', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const A = new TestPeer(b, b.owner, v, id);
    const B = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    assert.equal(await B.connect(), 101);
    assert.equal(A.text.toString(), 'Hallo');
    assert.equal(A.hello?.role, 'editor');
    assert.equal(typeof A.hello?.epoch, 'string');
    assert.ok(Number(A.hello?.rev) >= 1);
    A.text.insert(5, ' Welt');
    B.text.insert(0, '> ');
    await until(() => A.text.toString() === B.text.toString() && A.text.toString().length === 12, 3000, 'converge');
    await until(() => storeText(b, v, id) === A.text.toString(), 3000, 'store');
    assert.equal(storeText(b, v, id), '> Hallo Welt');
    A.destroy();
    B.destroy();
  } finally {
    await b.close();
  }
});

test('Claude writes over MCP into an open note: the peer sees it without reloading, text typed meanwhile stays', async () => {
  const b = await boot({ batchMs: 20, flushMs: 2000, flushMaxMs: 4000, sweepMs: 50, closeGraceMs: 100 });
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    const put = await b.call(b.owner, 'PUT', `/v3/vaults/${own}/notes`, { path: 'Log.md', content: 'Zeile eins\n', baseRev: null });
    const id = (put.body.note as { id: string; rev: number }).id;
    const rev = (put.body.note as { rev: number }).rev;
    const A = new TestPeer(b, b.owner, own, id);
    assert.equal(await A.connect(), 101);
    // Typed, but not yet written back (flush in 2 s): the store still holds the old text.
    A.text.insert(A.text.length, 'getippt');
    await b.service.collab.room(own, id)?.idle();
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    await b.service.vaults.setClaudeRule(claude.id, own, '', 'write');
    const r = await b.call({ token: claude.token, device: '', userId: b.owner.userId }, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'write_note', arguments: { path: 'Log.md', content: '# Von Claude\nZeile eins\n', overwrite: true, baseRev: rev } } });
    assert.notEqual((r.body.result as { isError?: boolean } | undefined)?.isError, true, JSON.stringify(r.body));
    await until(() => A.text.toString().startsWith('# Von Claude'), 3000, 'MCP text in the editor');
    assert.equal(A.text.toString(), '# Von Claude\nZeile eins\ngetippt', 'nothing typed is lost');
    await b.service.collab.room(own, id)?.flushNow();
    assert.equal(storeText(b, own, id), '# Von Claude\nZeile eins\ngetippt');
    // A whole-text write over REST reaches the editor too. 6.4: this was the old app's v2 write; it is v3 now, and the
    // v2 write answers 410 without touching the note.
    const cur = b.service.vaults.store(own).getById(id);
    const old = await b.call(b.owner, 'PUT', '/v2/notes/Log.md', { content: `${cur?.content ?? ''}\nalte App`, baseRev: cur?.rev });
    assert.equal(old.status, 410);
    assert.equal(old.body.error, 'app_update_required');
    const w2 = await b.call(b.owner, 'PUT', `/v3/vaults/${own}/notes`, { path: 'Log.md', content: `${cur?.content ?? ''}\nvon der App`, baseRev: cur?.rev ?? null });
    assert.equal(w2.status, 200);
    await until(() => A.text.toString().endsWith('von der App'), 3000, 'REST write in the editor');
    assert.ok(!A.text.toString().includes('alte App'));
    A.destroy();
  } finally {
    await b.close();
  }
});

test('a reader gets live text; a forged update is refused, the text stays, the connection is closed (4403)', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Geheimplan');
    const R = await b.member('Leserin');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${R.userId}`, { role: 'reader' })).status, 200);
    const A = new TestPeer(b, b.owner, v, id);
    const P = new TestPeer(b, R, v, id);
    assert.equal(await A.connect(), 101);
    assert.equal(await P.connect(), 101);
    assert.equal(P.hello?.role, 'reader');
    A.text.insert(0, 'Neu: ');
    await until(() => P.text.toString() === 'Neu: Geheimplan', 3000, 'reader sees live text');
    // The reader forges a change with a doc of its own.
    const fake = new Y.Doc();
    Y.applyUpdate(fake, Y.encodeStateAsUpdate(P.doc));
    let forged: Uint8Array = new Uint8Array();
    fake.on('update', (u: Uint8Array) => (forged = u));
    fake.getText('body').delete(0, 5);
    const closed = P.closed();
    P.sendUpdate(forged);
    assert.equal(await closed, 4403);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(A.text.toString(), 'Neu: Geheimplan');
    assert.equal(b.service.collab.room(v, id)?.stats.rejected, 1);
    A.destroy();
    P.destroy();
  } finally {
    await b.close();
  }
});

test('joining: hidden notes 404, strangers 404, foreign Origin 403, Claude keys 403, no key 401', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const put = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Geheim/X.md', content: 'x', baseRev: null });
    const hidden = (put.body.note as { id: string }).id;
    const E = await b.member('Edith');
    const S = await b.member('Fremd');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${E.userId}`, { role: 'editor' });
    await b.service.vaults.setRule(v, E.userId, { folder: 'Geheim' }, 'none');
    assert.equal(await new TestPeer(b, E, v, hidden).connect(), 404, 'hidden note');
    assert.equal(await new TestPeer(b, E, v, id).connect(), 101);
    assert.equal(await new TestPeer(b, S, v, id).connect(), 404, 'stranger');
    assert.equal(await new TestPeer(b, b.owner, v, id).connect({ origin: 'https://evil.example.org' }), 403, 'foreign origin');
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    assert.equal(await new TestPeer(b, { token: claude.token, device: '', userId: b.owner.userId }, v, id).connect(), 403, 'Claude key');
    assert.equal(await new TestPeer(b, { token: 'x', device: 'b'.repeat(32), userId: '' }, v, id).connect(), 401, 'bad key');
    // A cookie without the own Origin is refused (cross-site WebSocket hijacking).
    assert.equal(await new TestPeer(b, { token: '', device: '', userId: '' }, v, id).connect({ cookie: 'bsa_session=abc', authorization: '' }), 403);
  } finally {
    b.service.collab.sweep();
    await b.close();
  }
});

test('revocation closes within a second: membership removed, exception added, key revoked, role lowered (4409)', async (t) => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const cases: { name: string; act: (c: Client) => Promise<void>; code: number }[] = [
      { name: 'removed', act: async (c) => void (await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${c.userId}`, { role: null })), code: 4403 },
      { name: 'exception', act: (c) => b.service.vaults.setRule(v, c.userId, { noteId: id }, 'none'), code: 4403 },
      { name: 'key', act: (c) => b.service.revokeToken(b.service.users.devicesOf(c.userId)[0]?.keyId ?? ''), code: 4401 },
      { name: 'lowered', act: async (c) => void (await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${c.userId}`, { role: 'reader' })), code: 4409 },
    ];
    for (const k of cases) {
      const M = await b.member(`M ${k.name}`);
      await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${M.userId}`, { role: 'editor' });
      const P = new TestPeer(b, M, v, id);
      assert.equal(await P.connect(), 101, k.name);
      // Measured from the moment the right is gone on the server (the change of the directory, or the revocation call);
      // the HTTP request of the owner before it (sign-in with scrypt) is not part of the revocation.
      let gone = 0;
      const off = b.service.vaults.directory.onChange(() => (gone ||= Date.now()));
      const closed = P.closed().then((c) => ({ c, at: Date.now() }));
      const t0 = Date.now();
      await k.act(M);
      const { c: code, at } = await closed;
      off();
      const took = at - (k.name === 'key' ? t0 : gone || t0);
      assert.equal(code, k.code, `${k.name}: close code`);
      assert.ok(took < 1000, `${k.name}: closed after ${took} ms`);
      t.diagnostic(`${k.name}: closed after ${took} ms`);
      P.destroy();
    }
  } finally {
    await b.close();
  }
});

test('limits: other root types close (4400), oversize notes close (4413), too many messages close (4429), presence names forced', async () => {
  const b = await boot({ batchMs: 20, flushMs: 40, flushMaxMs: 200, sweepMs: 50, closeGraceMs: 100, maxChars: 1000, rate: { msgs: 5, msgBurst: 20, bytes: 1e6, byteBurst: 4e6 } });
  try {
    const { v, id } = await sharedNote(b);
    const A = new TestPeer(b, b.owner, v, id);
    await A.connect();
    const evil = new Y.Doc();
    evil.getMap('meta').set('x', 1);
    let closed = A.closed();
    A.sendUpdate(Y.encodeStateAsUpdate(evil));
    assert.equal(await closed, 4400);
    await A.connect();
    closed = A.closed();
    A.text.insert(0, 'x'.repeat(2000));
    assert.equal(await closed, 4413);
    assert.equal(storeText(b, v, id), 'Hallo');
    const B = new TestPeer(b, b.owner, v, id);
    await B.connect();
    closed = B.closed();
    for (let i = 0; i < 40; i++) B.sendRaw(msg(0, (e) => {
      encoding.writeVarUint(e, 0);
      encoding.writeVarUint8Array(e, Y.encodeStateVector(B.doc));
    }));
    assert.equal(await closed, 4429);
    // Presence: the name the other side sees is the signed-in person's, whatever the client claims.
    const E = await b.member('Echte Ella');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${E.userId}`, { role: 'editor' });
    const C = new TestPeer(b, b.owner, v, id);
    await C.connect();
    const D = new TestPeer(b, E, v, id);
    D.awareness.setLocalState({ user: { name: 'Die Chefin', color: 'red' }, cursor: null });
    await D.connect();
    await until(() => [...C.awareness.getStates().values()].some((s) => (s.user as { name?: string } | undefined)?.name === 'Echte Ella'), 3000, 'presence');
    assert.ok(![...C.awareness.getStates().values()].some((s) => (s.user as { name?: string } | undefined)?.name === 'Die Chefin'));
    D.destroy();
    await until(() => ![...C.awareness.getStates().keys()].some((k) => k !== C.doc.clientID), 3000, 'presence gone after leaving');
    A.destroy();
    B.destroy();
    C.destroy();
  } finally {
    await b.close();
  }
});

test('storage: 10,000 changes are compacted, the files stay small, the state reloads; no presence on disk', async () => {
  // Typed by a script, far faster than a person: the rate limit is raised for this test.
  const b = await boot({ batchMs: 5, flushMs: 50, flushMaxMs: 200, sweepMs: 50, closeGraceMs: 50, compactAfter: 4, rate: { msgs: 1e6, msgBurst: 1e6, bytes: 1e9, byteBurst: 1e9 } });
  try {
    const { v, id } = await sharedNote(b, '');
    const A = new TestPeer(b, b.owner, v, id);
    A.awareness.setLocalState({ user: { name: 'Presenzname' }, cursor: null });
    await A.connect();
    const room = b.service.collab.room(v, id);
    let maxLog = 0;
    const dir = join(VaultService.vaultDir(b.dir, v), 'crdt');
    const size = async (): Promise<{ log: number; snap: number }> => {
      let log = 0;
      let snap = 0;
      for (const f of await readdir(dir).catch(() => [] as string[])) {
        const s = (await stat(join(dir, f)).catch(() => ({ size: 0 }))).size;
        if (f.endsWith('.log')) log += s;
        if (f.endsWith('.snap')) snap += s;
      }
      return { log, snap };
    };
    for (let i = 0; i < 10_000; i++) {
      const t = A.text;
      if (i % 7 === 6 && t.length > 0) t.delete(Math.floor(Math.random() * t.length), 1);
      else t.insert(Math.floor(Math.random() * (t.length + 1)), String.fromCharCode(97 + (i % 26)));
      if (i % 250 === 0) {
        await new Promise((r) => setTimeout(r, 15));
        maxLog = Math.max(maxLog, (await size()).log);
      }
    }
    await until(() => room?.stats.compactions !== undefined && room.stats.compactions >= 2, 20_000, 'compactions');
    await room?.flushNow();
    await room?.compact();
    const final = await size();
    const text = A.text.toString();
    assert.equal(storeText(b, v, id), text);
    assert.equal(final.log, 0, 'log replaced by the snapshot');
    assert.ok(final.snap < 40 * text.length + 4096, `snapshot ${final.snap} bytes for ${text.length} characters`);
    assert.ok(maxLog < 400_000, `log grew to ${maxLog} bytes at most`);
    A.destroy();
    await until(() => b.service.collab.room(v, id) === null, 3000, 'room closed');
    // Reopened from disk: same text, same epoch.
    const epoch = room?.epoch;
    const B = new TestPeer(b, b.owner, v, id);
    await B.connect();
    assert.equal(B.text.toString(), text);
    assert.equal(B.hello?.epoch, epoch);
    // Presence is never written: the decrypted state holds no trace of who was there (the server's name is the owner's).
    const saved = await b.service.vaults.crdt(v).read(id);
    const all = Buffer.concat([saved.snapshot ?? Buffer.alloc(0), ...saved.updates]).toString('latin1');
    assert.ok(!all.includes('Presenzname') && !all.includes('Laptop') && !all.includes(b.owner.userId), 'no presence data in the stored state');
    B.destroy();
  } finally {
    await b.close();
  }
});

test('versions at rest: one version per editing burst after a pause, not one per keystroke; restore reaches the open editor', async () => {
  const b = await boot({ batchMs: 10, flushMs: 30, flushMaxMs: 100, sweepMs: 50, closeGraceMs: 100, versionPauseMs: 400 });
  try {
    const { v, id } = await sharedNote(b, 'Start');
    const A = new TestPeer(b, b.owner, v, id);
    await A.connect();
    for (let i = 0; i < 20; i++) {
      A.text.insert(A.text.length, '.');
      await new Promise((r) => setTimeout(r, 20));
    }
    await until(() => storeText(b, v, id) === `Start${'.'.repeat(20)}`, 3000, 'first burst written');
    const after1 = (await b.call(b.owner, 'GET', `/v3/vaults/${v}/notes/${id}/versions`)).body.versions as { rev: number }[];
    assert.equal(after1.length, 1, 'the text before the burst is one version');
    await new Promise((r) => setTimeout(r, 500));
    A.text.insert(0, '!');
    await until(() => storeText(b, v, id).startsWith('!'), 3000, 'second burst');
    const after2 = (await b.call(b.owner, 'GET', `/v3/vaults/${v}/notes/${id}/versions`)).body.versions as { rev: number; updatedAt: string }[];
    assert.equal(after2.length, 2);
    const oldest = after2[after2.length - 1];
    const r = await b.call(b.owner, 'POST', `/v3/vaults/${v}/restore`, { path: 'Plan.md', rev: oldest?.rev });
    assert.equal(r.status, 200);
    await until(() => A.text.toString() === 'Start', 3000, 'restore in the editor');
    A.destroy();
  } finally {
    await b.close();
  }
});

test('fuzz: random typing by three peers with network drops ends in the same text everywhere and in the store', async () => {
  const b = await boot({ batchMs: 10, flushMs: 30, flushMaxMs: 100, sweepMs: 50, closeGraceMs: 2000 });
  try {
    const { v, id } = await sharedNote(b, 'Basis');
    const peers = [new TestPeer(b, b.owner, v, id), new TestPeer(b, b.owner, v, id), new TestPeer(b, b.owner, v, id)];
    for (const p of peers) await p.connect();
    let seed = 42;
    const rnd = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const words = ['ä', 'ß', '😀', '[[Link]]', ' ', 'Wort', '\n'];
    for (let round = 0; round < 12; round++) {
      const offline = peers.filter(() => rnd(10) < 4);
      for (const p of offline) p.disconnect();
      for (let k = 0; k < 15; k++) {
        const p = peers[rnd(peers.length)];
        if (!p) continue;
        const t = p.text;
        if (rnd(4) === 0 && t.length > 2) {
          const at = rnd(t.length - 1);
          const s = t.toString();
          const len = Math.min(2, t.length - at);
          // Do not cut an emoji in half (as an editor would not).
          if (/[\ud800-\udfff]/.test(s.slice(at, at + len + 1)) || (at > 0 && /[\ud800-\udbff]/.test(s[at - 1] ?? ''))) continue;
          t.delete(at, len);
        } else {
          const s = t.toString();
          let at = rnd(t.length + 1);
          if (at > 0 && /[\ud800-\udbff]/.test(s[at - 1] ?? '')) at++;
          t.insert(Math.min(at, t.length), words[rnd(words.length)] ?? 'x');
        }
      }
      for (const p of offline) await p.connect();
      await new Promise((r) => setTimeout(r, 20));
    }
    await until(() => peers.every((p) => p.text.toString() === peers[0]?.text.toString()), 5000, 'same text');
    await b.service.collab.room(v, id)?.flushNow();
    assert.equal(storeText(b, v, id), peers[0]?.text.toString());
    for (const p of peers) p.destroy();
  } finally {
    await b.close();
  }
});

test('change of the vault key (member left) keeps open rooms and their epoch; the state stays encrypted with the new key', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Text');
    const M = await b.member('Geht');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${M.userId}`, { role: 'editor' });
    const A = new TestPeer(b, b.owner, v, id);
    await A.connect();
    const epoch = A.hello?.epoch;
    A.text.insert(4, ' mehr');
    await until(() => storeText(b, v, id) === 'Text mehr', 3000, 'written');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${M.userId}`, { role: null });
    A.text.insert(0, 'Neu ');
    await until(() => storeText(b, v, id) === 'Neu Text mehr', 3000, 'after rotation');
    A.destroy();
    await until(() => b.service.collab.room(v, id) === null, 3000, 'closed');
    const B = new TestPeer(b, b.owner, v, id);
    await B.connect();
    assert.equal(B.hello?.epoch, epoch, 'state survived the change of key');
    assert.equal(B.text.toString(), 'Neu Text mehr');
    B.destroy();
  } finally {
    await b.close();
  }
});

test('deleting the open note closes the room (4404) and writes nothing after a purge', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Weg');
    const A = new TestPeer(b, b.owner, v, id);
    await A.connect();
    const closed = A.closed();
    const cur = b.service.vaults.store(v).getById(id);
    assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/notes/${id}?baseRev=${cur?.rev}`)).status, 200);
    assert.equal(await closed, 4404);
    assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/trash?path=Plan.md`)).status, 200);
    await new Promise((r) => setTimeout(r, 300));
    const files = await readdir(join(VaultService.vaultDir(b.dir, v), 'crdt')).catch(() => [] as string[]);
    assert.deepEqual(files, [], 'no state left after the purge');
    A.destroy();
  } finally {
    await b.close();
  }
});

test('review 6.2 F7: a state erased for good is not written again by a write still in the queue', async () => {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { CrdtSlot } = await import('../src/storage/crdt.js');
  const dir = await mkdtemp(join(tmpdir(), 'bsa-crdt-'));
  const slot = new CrdtSlot(dir, Buffer.alloc(32, 7));
  await slot.compact('a'.repeat(16), new Uint8Array([1, 2, 3]));
  const late = slot.appendBatch('a'.repeat(16), new Uint8Array([4]));
  await slot.remove('a'.repeat(16));
  await late;
  await slot.compact('a'.repeat(16), new Uint8Array([5]));
  assert.deepEqual(await readdir(dir), [], 'nothing comes back after the purge');
  slot.close();
  await slot.compact('b'.repeat(16), new Uint8Array([6]));
  assert.deepEqual(await readdir(dir), [], 'nothing is written into a vault that is being deleted');
});

test('9.1.1: a failed write-back (disk error) is logged without note content and tried again without a new edit', async () => {
  const b = await boot({ batchMs: 20, flushMs: 50, flushMaxMs: 200, sweepMs: 50, closeGraceMs: 100 });
  const logged: string[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => {
    logged.push(a.map(String).join(' '));
  };
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    const put = await b.call(b.owner, 'PUT', `/v3/vaults/${own}/notes`, { path: 'Platte.md', content: 'Anfang\n', baseRev: null });
    const id = (put.body.note as { id: string }).id;
    const A = new TestPeer(b, b.owner, own, id);
    assert.equal(await A.connect(), 101);
    // The next two store writes fail like a full disk.
    const store = b.service.vaults.store(own) as unknown as { put: (...a: unknown[]) => Promise<unknown> };
    const origPut = store.put.bind(store);
    let failures = 2;
    store.put = (...a: unknown[]) => (failures-- > 0 ? Promise.reject(Object.assign(new Error('no space left'), { code: 'ENOSPC' })) : origPut(...a));
    A.text.insert(A.text.length, 'geheimer Inhalt');
    // No further edit: the room tries again by itself until the text is in the store.
    await until(() => storeText(b, own, id) === 'Anfang\ngeheimer Inhalt', 5000, 'written after the disk error');
    assert.ok(failures < 0, 'the failing writes were tried');
    const lines = logged.filter((l) => l.includes('collab room'));
    assert.ok(lines.some((l) => l.includes('saving failed (ENOSPC)')), lines.join('\n'));
    assert.ok(!lines.some((l) => l.includes('geheimer') || l.includes('Platte')), 'no note content or path in the log');
    A.destroy();
  } finally {
    console.error = origError;
    await b.close();
  }
});
