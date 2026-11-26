import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import * as Y from 'yjs';
import { Room } from '../src/collab/room.js';
import { FAST, TestPeer, boot, destroyPeers, until, type Booted, type Client } from './support/collab-boot.js';

/**
 * Independent review of 6.2 (real-time collaboration). Every test asserts the SECURE / correct behaviour: a failing
 * test means the weakness is open. See REVIEW-6.2.md at the repository root.
 */

after(() => destroyPeers());

async function sharedNote(b: Booted, text = 'Hallo') {
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  const put = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: text, baseRev: null });
  assert.equal(put.status, 200);
  const note = put.body.note as { id: string; rev: number };
  return { v, id: note.id, rev: note.rev };
}

const storeText = (b: Booted, v: string, id: string): string => b.service.vaults.store(v).getById(id)?.content ?? '';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** An authenticated upgrade request that `ws` refuses (no Sec-WebSocket-Key): resolves with the HTTP status. */
function brokenUpgrade(b: Booted, c: Client, v: string, id: string): Promise<number> {
  return new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port: b.port, path: `/v3/vaults/${v}/notes/${id}/collab`, headers: { connection: 'Upgrade', upgrade: 'websocket', ...b.headers(c) } });
    req.on('upgrade', (_res, sock) => {
      sock.destroy();
      resolve(101);
    });
    req.on('response', (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', () => resolve(-1));
    req.end();
  });
}

test('IND-1: an upgrade that ws aborts (bad handshake) does not leak connection slots; a reader cannot lock a note for everybody', async () => {
  const b = await boot({ ...FAST, maxConnsPerRoom: 3 });
  try {
    const { v, id } = await sharedNote(b);
    const R = await b.member('Leserin');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${R.userId}`, { role: 'reader' })).status, 200);
    for (let i = 0; i < 3; i++) assert.equal(await brokenUpgrade(b, R, v, id), 400, 'ws refuses the handshake');
    await sleep(300);
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101, 'the owner can still open the note (pending slots were given back)');
    A.destroy();
  } finally {
    await b.close();
  }
});

test('IND-1b: a room opened for an aborted handshake is closed again (no room stays in memory without connections)', async () => {
  const b = await boot(FAST);
  try {
    const { v, id } = await sharedNote(b);
    assert.equal(await brokenUpgrade(b, b.owner, v, id), 400);
    await sleep(600);
    assert.ok(b.service.collab.room(v, id) === null, 'no orphaned room');
  } finally {
    await b.close();
  }
});

test('IND-2: an external write larger than the room limit does not wedge the room (live edits are not silently lost)', async () => {
  const b = await boot({ ...FAST, maxChars: 100 });
  let unwedge = async (): Promise<void> => undefined;
  try {
    const { v, id, rev } = await sharedNote(b);
    // Cleanup only: a small external write lets the room take over again, else its flush timer re-arms forever and
    // keeps the test process (and a real server's room) alive after close.
    unwedge = async () => {
      const cur = b.service.vaults.store(v).getById(id);
      if (cur) await b.service.vaults.store(v).put(cur.path, 'klein', cur.rev);
      await sleep(300);
    };
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    // A REST writer (app, MCP, import) stores a note that is larger than 2 x maxChars.
    const big = 'x'.repeat(250);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: big, baseRev: rev })).status, 200);
    await b.service.collab.room(v, id)?.idle();
    A.text.insert(0, 'getippt ');
    await sleep(1500);
    const saved = storeText(b, v, id).includes('getippt');
    const told = A.closeCode !== 0;
    assert.ok(saved || told, `typed text neither saved nor the editor told (store starts "${storeText(b, v, id).slice(0, 20)}", live "${A.text.toString().slice(0, 20)}")`);
    A.destroy();
  } finally {
    await unwedge();
    await b.close();
  }
});

test('IND-3: edits already in the encrypted log survive a restart before the text was written back', async () => {
  const b = await boot({ batchMs: 20, flushMs: 10_000, flushMaxMs: 20_000, sweepMs: 50, closeGraceMs: 100, versionPauseMs: 300 });
  try {
    const { v, id } = await sharedNote(b, 'Hallo');
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    A.text.insert(5, ' getippt');
    const room = b.service.collab.room(v, id);
    await until(() => (room?.stats.frames ?? 0) >= 1, 3000, 'log frame written');
    assert.equal(storeText(b, v, id), 'Hallo', 'not yet written back (flush later)');
    // A crash now; the next process opens the room from the same files.
    const again = await Room.open(v, id, b.service.vaults.store(v), b.service.vaults.crdt(v), b.service.collab.opts, () => undefined, () => undefined);
    const text = again.text.toString();
    again.drop();
    assert.equal(text, 'Hallo getippt', 'the persisted live edit is kept, not reverted to the stored text');
    A.destroy();
  } finally {
    await b.close();
  }
});

test('IND-4: maxChars does not bound the document: tombstones of an editor grow the state without limit', async () => {
  const b = await boot({ ...FAST, maxChars: 1000, rate: { msgs: 1000, msgBurst: 1000, bytes: 1e8, byteBurst: 1e8 } });
  try {
    const { v, id } = await sharedNote(b, '');
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    for (let round = 0; round < 30; round++) {
      // 999 single characters, each inserted in front (no two can be merged), then everything deleted.
      A.doc.transact(() => {
        for (let i = 0; i < 999; i++) A.text.insert(0, 'a');
      });
      A.doc.transact(() => A.text.delete(0, A.text.length));
      await sleep(30);
      if (A.closeCode !== 0) break;
    }
    const room = b.service.collab.room(v, id);
    await room?.idle();
    const size = room ? Y.encodeStateAsUpdate(room.doc).length : 0;
    assert.equal(room?.text.length ?? 0, 0);
    // Secure: the state stays within a fixed multiple of the character limit (or the editor was stopped).
    assert.ok(A.closeCode !== 0 || size <= 64 * 1000, `state ${size} bytes for an empty note of at most 1000 characters`);
    A.destroy();
  } finally {
    await b.close();
  }
});

test('IND-5 (holds): updates for another root type, a map entry or a subdocument are refused and change nothing', async () => {
  const b = await boot(FAST);
  try {
    const { v, id } = await sharedNote(b, 'Text');
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    const room = b.service.collab.room(v, id);
    const forge = (f: (d: Y.Doc) => void): Uint8Array => {
      const d = new Y.Doc();
      d.clientID = A.doc.clientID;
      Y.applyUpdate(d, Y.encodeStateAsUpdate(A.doc));
      const sv = Y.encodeStateVector(d);
      f(d);
      return Y.encodeStateAsUpdate(d, sv);
    };
    const attacks = [
      forge((d) => d.getText('other').insert(0, 'x')),
      forge((d) => d.getMap('m').set('a', 1)),
      forge((d) => d.getText('body').insert(0, 'x', { bold: true })),
      forge((d) => d.getArray('arr').insert(0, [new Y.Doc()])),
    ];
    for (const u of attacks) {
      const P = new TestPeer(b, b.owner, v, id);
      assert.equal(await P.connect(), 101);
      const closed = P.closed();
      P.sendUpdate(u);
      assert.equal(await closed, 4400);
      P.destroy();
    }
    assert.equal(room?.doc.share.size, 1);
    assert.equal(room?.text.toString(), 'Text');
    A.destroy();
  } finally {
    await b.close();
  }
});
