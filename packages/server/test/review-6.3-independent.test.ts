import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import { Room } from '../src/collab/room.js';
import { Api, writeToServer } from '../src/importvault.js';
import { FAST, TestPeer, boot, destroyPeers, msg, until, type Booted } from './support/collab-boot.js';

/**
 * (Taken over unchanged from the reviewer, except: the two forged HTTP rounds in the first "(holds)" test now carry the
 * room's epoch, because since the fix of A-4 changes without an epoch are refused (409) before they are read.)
 *
 * Independent review of release candidate 6.3 (8e8eda1..e9b42b8). Every test asserts the SECURE / correct behaviour:
 * a failing test means the weakness is open. Tests marked "(holds)" check things that were found sound.
 * Run alone: node --import ./scripts/test-register.mjs --test packages/server/test/review-6.3-independent.test.ts
 */

after(() => destroyPeers());

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const b64 = (u: Uint8Array): string => Buffer.from(u).toString('base64');

async function sharedNote(b: Booted, text = 'Hallo', path = 'Plan.md') {
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  const put = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path, content: text, baseRev: null });
  assert.equal(put.status, 200);
  const note = put.body.note as { id: string; rev: number };
  return { v, id: note.id, rev: note.rev };
}

const storeNote = (b: Booted, v: string, id: string) => b.service.vaults.store(v).getById(id);

/** An awareness message for the given client ids (cursor null), as a client would send it. */
function presence(ids: number[]): Uint8Array {
  const inner = encoding.createEncoder();
  encoding.writeVarUint(inner, ids.length);
  for (const id of ids) {
    encoding.writeVarUint(inner, id);
    encoding.writeVarUint(inner, 1);
    encoding.writeVarString(inner, JSON.stringify({ cursor: null }));
  }
  return msg(1, (e) => encoding.writeVarUint8Array(e, encoding.toUint8Array(inner)));
}

/** A one-character insert made under Yjs client `cid` on top of `state`. */
function insertAs(state: Uint8Array, cid: number, ch = 'x'): Uint8Array {
  const d = new Y.Doc();
  Y.applyUpdate(d, state);
  d.clientID = cid;
  const sv = Y.encodeStateVector(d);
  d.getText('body').insert(0, ch);
  const u = Y.encodeStateAsUpdate(d, sv);
  d.destroy();
  return u;
}

// ---------------------------------------------------------------------------------------------------------------
// R63-1: IND-3 is fixed only for the case "no external write since the last write-back".
// ---------------------------------------------------------------------------------------------------------------
test('R63-1: edits logged after an external write (REST/MCP) survive a crash before the next write-back', async () => {
  const b = await boot({ batchMs: 20, flushMs: 10_000, flushMaxMs: 20_000, sweepMs: 50, closeGraceMs: 100, versionPauseMs: 300 });
  try {
    const { v, id, rev } = await sharedNote(b, 'Hallo');
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    const room = b.service.collab.room(v, id);
    assert.ok(room);
    // Somebody writes the note without an editor (REST v3; MCP, import and restore write the same way).
    const ext = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: 'Hallo Welt', baseRev: rev });
    assert.equal(ext.status, 200);
    await until(() => A.text.toString() === 'Hallo Welt', 3000, 'external write taken over');
    await room.idle();
    await sleep(100);
    const before = room.stats.frames;
    // The editor types; the change is logged (batchMs) but not yet written back (flushMs 10 s).
    A.text.insert(A.text.length, ' getippt');
    await until(() => room.stats.frames > before, 3000, 'typed change logged');
    assert.equal(storeNote(b, v, id)?.content, 'Hallo Welt', 'not yet written back');
    // Crash now: the next process opens the room from the same files.
    const again = await Room.open(v, id, b.service.vaults.store(v), b.service.vaults.crdt(v), b.service.collab.opts, () => undefined, () => undefined);
    const text = again.text.toString();
    again.drop();
    assert.equal(text, 'Hallo Welt getippt', 'the persisted live edit must be kept, not reverted to the stored text');
    A.destroy();
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// R63-2: the per-person limit of new Yjs client ids (review 6.2 F2) is bypassed with presence ids.
// ---------------------------------------------------------------------------------------------------------------
test('R63-2: an editor cannot bring more than 20 new Yjs client ids per 10 minutes into a room (no bypass through presence ids)', async () => {
  const b = await boot({ ...FAST, closeGraceMs: 5000, rate: { msgs: 1000, msgBurst: 1000, bytes: 1e8, byteBurst: 1e8 } });
  try {
    const { v, id } = await sharedNote(b, 'Hallo');
    let next = 500_000;
    let limited = false;
    for (let round = 0; round < 8 && !limited; round++) {
      const A = new TestPeer(b, b.owner, v, id);
      A.awareness.setLocalState(null);
      assert.equal(await A.connect(), 101);
      const ids = [next++, next++, next++, next++];
      // Step 1: the ids become "this person's" as presence ids (not counted as new).
      A.sendRaw(presence(ids));
      await sleep(30);
      // Step 2: write under each of them; claim() sees the person as owner and does not count them.
      for (const cid of ids) {
        const room = b.service.collab.room(v, id);
        assert.ok(room);
        A.sendUpdate(insertAs(Y.encodeStateAsUpdate(room.doc), cid));
        await sleep(20);
        if (A.closeCode !== 0) break;
      }
      await sleep(50);
      if (A.closeCode === 4429) limited = true;
      A.destroy();
    }
    const room = b.service.collab.room(v, id);
    const clients = room ? room.doc.store.clients.size : 0;
    // Secure: at most 20 new ids per person and window (plus the server's own id); the editor is refused with 4429.
    assert.ok(limited || clients <= 21, `${clients} Yjs client ids in the room, never refused (limit 20 per 10 min)`);
  } finally {
    await b.close();
  }
});

test('R63-2 control (holds): without the presence step the same writes are refused with 4429 after 20 new ids', async () => {
  const b = await boot({ ...FAST, closeGraceMs: 5000, rate: { msgs: 1000, msgBurst: 1000, bytes: 1e8, byteBurst: 1e8 } });
  try {
    const { v, id } = await sharedNote(b, 'Hallo');
    let next = 600_000;
    let limited = false;
    for (let round = 0; round < 8 && !limited; round++) {
      const A = new TestPeer(b, b.owner, v, id);
      A.awareness.setLocalState(null);
      assert.equal(await A.connect(), 101);
      for (let k = 0; k < 4; k++) {
        const room = b.service.collab.room(v, id);
        assert.ok(room);
        A.sendUpdate(insertAs(Y.encodeStateAsUpdate(room.doc), next++));
        await sleep(20);
        if (A.closeCode !== 0) break;
      }
      await sleep(50);
      if (A.closeCode === 4429) limited = true;
      A.destroy();
    }
    assert.ok(limited, 'the new-id limit applies when ids are not registered as presence first');
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// R63-3: IND-8 fixed for the web import only; the command-line import (HTTP sink) still drops the home folder.
// ---------------------------------------------------------------------------------------------------------------
test('R63-3: the command-line import gives an attachment the folder of the notes that use it as its home', async () => {
  const b = await boot();
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    // Make sure the device secret is known to the helper headers (first call issues it).
    await b.call(b.owner, 'GET', '/v3/me');
    const data = new Uint8Array(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]));
    const hash = createHash('sha256').update(data).digest('hex');
    const result = {
      format: 'markdown',
      notes: [{ path: 'Geheim/Plan.md', content: `Bild ![](bsa:${hash})` }],
      attachments: [{ hash, data, name: 'b.png' }],
      report: [],
      warnings: [],
    } as unknown as Parameters<typeof writeToServer>[0];
    await writeToServer(result, new Api(b.base, b.headers(b.owner)));
    assert.ok(b.service.vaults.filesOf(own).some((f) => f.hash === hash), 'attachment uploaded');
    assert.equal(b.service.vaults.fileHome(own, hash), 'Geheim', 'home folder of the attachment');
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// R63-4: HTTP rounds open rooms outside every connection limit.
// ---------------------------------------------------------------------------------------------------------------
test('R63-4: HTTP sync rounds of one person cannot keep more rooms open than the connection limits allow', async () => {
  const b = await boot({ ...FAST, closeGraceMs: 10_000, maxConns: 3, maxConnsPerUser: 2 });
  try {
    const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Viele' });
    const v = (made.body.vault as { id: string }).id;
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) {
      const put = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: `n${i}.md`, content: `Text ${i}`, baseRev: null });
      ids.push((put.body.note as { id: string }).id);
    }
    const step1 = b64(msg(0, (e) => syncProtocol.writeSyncStep1(e, new Y.Doc())));
    const statuses: number[] = [];
    for (const id of ids) statuses.push((await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { m: [step1] })).status);
    const open = ids.filter((id) => b.service.collab.room(v, id) !== null).length;
    // Secure: no more rooms held for one person than maxConnsPerUser (or the rounds above it are refused with 429/503).
    assert.ok(open <= 2, `${open} rooms open at once for one person (maxConns 3, maxConnsPerUser 2); answers ${statuses.join(',')}`);
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Holds: checks of the HTTP route that were found sound.
// ---------------------------------------------------------------------------------------------------------------
test('(holds) HTTP sync: writing under another person\'s Yjs client id is refused; a removed member loses access at the next round', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Hallo');
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'editor' })).status, 200);
    // The owner writes under id 777 over the WebSocket.
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    const room = b.service.collab.room(v, id);
    assert.ok(room);
    A.sendUpdate(insertAs(Y.encodeStateAsUpdate(room.doc), 777, 'o'));
    await until(() => room.text.toString().startsWith('o'), 3000, 'owner write');
    // Ben forges a change under 777 over HTTP.
    const forged = msg(0, (e) => syncProtocol.writeUpdate(e, insertAs(Y.encodeStateAsUpdate(room.doc), 777, 'B')));
    const r = await b.call(ben, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { epoch: room.epoch, m: [b64(forged)] });
    assert.equal(r.status, 400);
    assert.ok(!room.text.toString().includes('B'));
    // Removed: the next round is refused and changes nothing.
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: null })).status, 200);
    const late = msg(0, (e) => syncProtocol.writeUpdate(e, insertAs(Y.encodeStateAsUpdate(room.doc), 888, 'Z')));
    const r2 = await b.call(ben, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { epoch: room.epoch, m: [b64(late)] });
    assert.ok(r2.status === 404 || r2.status === 403, `status ${r2.status}`);
    assert.ok(!room.text.toString().includes('Z'));
    A.destroy();
  } finally {
    await b.close();
  }
});

test('(holds) HTTP sync: frame count, frame encoding and epoch format are validated before anything is opened', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Hallo');
    const p = `/v3/vaults/${v}/notes/${id}/sync`;
    assert.equal((await b.call(b.owner, 'POST', p, { m: Array.from({ length: 65 }, () => '') })).status, 400);
    assert.equal((await b.call(b.owner, 'POST', p, { m: ['@@@'] })).status, 400);
    assert.equal((await b.call(b.owner, 'POST', p, { m: [], epoch: '../x' })).status, 400);
    assert.equal((await b.call(b.owner, 'POST', p, { m: 'x' })).status, 400);
    assert.equal(b.service.collab.room(v, id), null);
  } finally {
    await b.close();
  }
});
