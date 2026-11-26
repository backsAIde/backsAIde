import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import WebSocket from 'ws';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';
import { FAST, TestPeer, boot, destroyPeers, msg, until, type Booted } from './support/collab-boot.js';

/**
 * Independent review of 6.2 (attack tests). Every test asserts the SECURE behaviour: a failing test is a finding.
 */

after(() => destroyPeers());

async function sharedNote(b: Booted, text = 'Hallo') {
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  const put = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: text, baseRev: null });
  assert.equal(put.status, 200);
  return { v, id: (put.body.note as { id: string }).id };
}

const storeNote = (b: Booted, v: string, id: string) => b.service.vaults.store(v).getById(id);

/** A raw Yjs v1 update holding one GC struct for `client` from `clock` on, `len` clocks long (no delete set). */
function gcSquat(client: number, clock: number, len: number): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, 1); // one client
  encoding.writeVarUint(e, 1); // one struct
  encoding.writeVarUint(e, client);
  encoding.writeVarUint(e, clock);
  encoding.writeUint8(e, 0); // GC
  encoding.writeVarUint(e, len);
  encoding.writeVarUint(e, 0); // empty delete set
  return encoding.toUint8Array(e);
}

test('R6.2-1: an editor cannot reserve the server\'s Yjs client id and so silently revert later REST/MCP writes', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Hallo');
    const E = await b.member('Mallory');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${E.userId}`, { role: 'editor' })).status, 200);
    const P = new TestPeer(b, E, v, id);
    assert.equal(await P.connect(), 101);
    // The server built the fresh state from the text with its own client id: visible in the state vector.
    const sv = Y.decodeStateVector(Y.encodeStateVector(P.doc));
    const server = [...sv.keys()].find((k) => k !== P.doc.clientID);
    assert.ok(server !== undefined, 'server client id visible');
    P.sendUpdate(gcSquat(server, sv.get(server) ?? 0, 1_000_000));
    await b.service.collab.room(v, id)?.idle();
    // The owner now writes over REST (as the Android app, Claude over MCP, an import or a restore would).
    const cur = storeNote(b, v, id);
    const w = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: 'Hallo von der Chefin', baseRev: cur?.rev });
    assert.equal(w.status, 200);
    await new Promise((r) => setTimeout(r, 600));
    await b.service.collab.room(v, id)?.flushNow();
    assert.equal(storeNote(b, v, id)?.content, 'Hallo von der Chefin', 'the REST write must not be reverted by the room');
    P.destroy();
  } finally {
    await b.close();
  }
});

test('R6.2-2: an editor cannot reserve another person\'s Yjs client id and so drop their typing on the server', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Hallo');
    const E = await b.member('Mallory');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${E.userId}`, { role: 'editor' });
    const A = new TestPeer(b, b.owner, v, id);
    const P = new TestPeer(b, E, v, id);
    assert.equal(await A.connect(), 101);
    assert.equal(await P.connect(), 101);
    // The victim's client id is public (presence ids are the document client ids; also in the state vector).
    const victim = A.doc.clientID;
    P.sendUpdate(gcSquat(victim, Y.getState(A.doc.store, victim), 1_000_000));
    await b.service.collab.room(v, id)?.idle();
    // Typed right after the squat, before the broadcast reached the victim (network latency in real life): Yjs on the
    // victim only changes its client id once it receives the squat, so these keystrokes are dropped by the server.
    A.text.insert(5, ' Welt');
    await new Promise((r) => setTimeout(r, 600));
    await b.service.collab.room(v, id)?.flushNow();
    assert.equal(storeNote(b, v, id)?.content, 'Hallo Welt', 'the victim\'s typing must reach the store');
    A.destroy();
    P.destroy();
  } finally {
    await b.close();
  }
});

test('R6.2-3: the size of the live document is bounded, not only the visible text (tombstones of many client ids)', async () => {
  const maxChars = 1000;
  const b = await boot({ ...FAST, maxChars });
  try {
    const { v, id } = await sharedNote(b, '');
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    let slowest = 0;
    for (let round = 0; round < 20; round++) {
      const parts: Uint8Array[] = [];
      for (let i = 0; i < 900; i++) {
        // A fresh client id per character: deleted items of different clients never merge.
        const d = new Y.Doc();
        const t = d.getText('body');
        t.insert(0, 'x');
        t.delete(0, 1);
        parts.push(Y.encodeStateAsUpdate(d));
        d.destroy();
      }
      const t0 = Date.now();
      A.sendUpdate(Y.mergeUpdates(parts));
      // Server and test share one event loop: a 30 ms timer that fires late measures how long the server was blocked.
      await new Promise((r) => setTimeout(r, 30));
      slowest = Math.max(slowest, Date.now() - t0 - 30);
      if (A.closeCode !== 0) break;
    }
    await b.service.collab.room(v, id)?.idle();
    const room = b.service.collab.room(v, id);
    const size = room ? Y.encodeStateAsUpdate(room.doc).length : 0;
    // Visible text: 0 characters. The secure server refuses to grow the state far past its character limit, and no
    // single ~20 kB update may block the event loop (all users, all rooms) for long.
    assert.ok(A.closeCode !== 0 || (size <= 50 * maxChars && slowest < 250), `state grew to ${size} bytes for ${room?.text.length ?? -1} visible characters, one ~20 kB update blocked the server for ${slowest} ms, connection still open`);
    A.destroy();
  } finally {
    await b.close();
  }
});

test('R6.2-4: the per-person connection limit holds against concurrent upgrades', async () => {
  const b = await boot({ ...FAST, maxConnsPerUser: 2 });
  try {
    const { v, id } = await sharedNote(b, 'x');
    const peers = Array.from({ length: 10 }, () => new TestPeer(b, b.owner, v, id));
    const codes = await Promise.all(peers.map((p) => p.connect()));
    const open = codes.filter((c) => c === 101).length;
    assert.ok(open <= 2, `${open} connections open with a limit of 2 per person`);
    for (const p of peers) p.destroy();
  } finally {
    await b.close();
  }
});

test('R6.2-5: repeated sync requests of a reader cannot make the server send many times the document (amplification)', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'y'.repeat(200_000));
    const R = await b.member('Leser');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${R.userId}`, { role: 'reader' });
    const P = new TestPeer(b, R, v, id);
    assert.equal(await P.connect(), 101);
    let received = 0;
    P.ws?.on('message', (d: Buffer) => (received += d.length));
    const step1 = msg(0, (e) => {
      encoding.writeVarUint(e, 0);
      encoding.writeVarUint8Array(e, new Uint8Array([0]));
    });
    let sent = 0;
    for (let i = 0; i < 250; i++) {
      P.sendRaw(step1);
      sent += step1.length;
    }
    await new Promise((r) => setTimeout(r, 1500));
    assert.ok(received < 20 * 200_000, `${sent} bytes sent made the server answer with ${received} bytes`);
    P.destroy();
  } finally {
    await b.close();
  }
});

test('R6.2-6 (slow, ~30 s): an open note does not keep an idle browser session alive by the automatic presence renewal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r62-'));
  const service = new Service({ dataDir: dir, webIdleMs: 12_000, collab: FAST });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const srv = createHttpServer(service);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const own = service.vaults.personalOf(service.users.owner().id)?.id ?? '';
    const put = await fetch(`${base}/v3/vaults/${own}/notes`, { method: 'PUT', headers: { authorization: `Bearer ${first.token}`, 'x-device': 'a'.repeat(32), 'content-type': 'application/json' }, body: JSON.stringify({ path: 'A.md', content: 'a', baseRev: null }) });
    assert.equal(put.status, 200);
    const id = ((await put.json()) as { note: { id: string } }).note.id;
    const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: first.token }) });
    assert.equal(login.status, 200);
    const sid = /bsa_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1] ?? '';
    assert.ok(sid);
    const ws = new WebSocket(`ws://127.0.0.1:${port}/v3/vaults/${own}/notes/${id}/collab`, { headers: { cookie: `bsa_session=${sid}`, origin: base } });
    let code = 0;
    ws.on('close', (c) => (code = c));
    ws.on('error', () => undefined);
    await new Promise<void>((r, j) => {
      ws.on('open', () => r());
      ws.on('unexpected-response', (_q, res) => j(new Error(`upgrade refused ${res.statusCode}`)));
    });
    // The page renews its presence on its own (y-protocols: every 15 s against a 5 min idle limit); here every 2 s
    // against 12 s (the server throttles touches to one per 10 s, so the idle limit must be above that). Nobody types or moves the cursor.
    const doc = new Y.Doc();
    const aw = new awarenessProtocol.Awareness(doc);
    aw.setLocalState({ cursor: null });
    const renew = setInterval(() => {
      aw.setLocalState(aw.getLocalState());
      if (ws.readyState === WebSocket.OPEN) ws.send(msg(1, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(aw, [doc.clientID]))));
    }, 2000);
    await until(() => code !== 0, 30_000, 'idle session closes the socket').catch(() => undefined);
    clearInterval(renew);
    aw.destroy();
    doc.destroy();
    const state = service.webSession(sid, false);
    ws.terminate();
    assert.equal(code, 4401, 'the idle session must end the live connection');
    assert.equal(state, 'idle', 'presence renewal is no user activity');
  } finally {
    await service.close();
    await new Promise<void>((r) => srv.close(() => r()));
  }
});
