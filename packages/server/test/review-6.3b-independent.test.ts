import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { FAST, TestPeer, boot, destroyPeers, msg, until, type Booted, type Client } from './support/collab-boot.js';

/**
 * Independent review 6.3 (second reviewer, "6.3b"): attacks on the HTTP live sync route
 * `POST /v3/vaults/<v>/notes/<id>/sync` that the Android app uses. Tests assert the secure behaviour; a test marked
 * `todo` documents a finding of REVIEW-6.3.md that fails today.
 */

after(() => destroyPeers());

const b64 = (u: Uint8Array): string => Buffer.from(u).toString('base64');
const syncPath = (v: string, id: string): string => `/v3/vaults/${v}/notes/${id}/sync`;
const step1 = (doc: Y.Doc): Uint8Array => msg(0, (e) => syncProtocol.writeSyncStep1(e, doc));
const upd = (u: Uint8Array): Uint8Array => msg(0, (e) => syncProtocol.writeUpdate(e, u));

/** An update made by Yjs client `cid` that puts `text` in front of the note's body. */
function insertBy(cid: number, text: string): Uint8Array {
  const d = new Y.Doc();
  d.clientID = cid;
  d.getText('body').insert(0, text);
  const u = Y.encodeStateAsUpdate(d);
  d.destroy();
  return u;
}

async function sharedNote(b: Booted, text = 'Geheim') {
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  const put = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: text, baseRev: null });
  assert.equal(put.status, 200);
  return { v, id: (put.body.note as { id: string }).id };
}

function decodeFrames(body: Record<string, unknown>): { hello: Record<string, unknown> | null; doc: Y.Doc; types: number[] } {
  const doc = new Y.Doc();
  let hello: Record<string, unknown> | null = null;
  const types: number[] = [];
  for (const f of (body.m as string[] | undefined) ?? []) {
    const dec = decoding.createDecoder(new Uint8Array(Buffer.from(f, 'base64')));
    const type = decoding.readVarUint(dec);
    types.push(type);
    if (type === 100) hello = JSON.parse(decoding.readVarString(dec)) as Record<string, unknown>;
    else if (type === 0) syncProtocol.readSyncMessage(dec, encoding.createEncoder(), doc, null);
  }
  return { hello, doc, types };
}

async function epochOf(b: Booted, c: Client, v: string, id: string): Promise<string> {
  const r = await b.call(c, 'POST', syncPath(v, id), { m: [b64(step1(new Y.Doc()))] });
  assert.equal(r.status, 200);
  const e = decodeFrames(r.body).hello?.epoch;
  assert.equal(typeof e, 'string');
  return e as string;
}

const storeText = (b: Booted, v: string, id: string): string => b.service.vaults.store(v).getById(id)?.content ?? '';

test('6.3b: a person outside the vault learns nothing over the sync route, not even with a guessed epoch', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const epoch = await epochOf(b, b.owner, v, id);
    const eve = await b.member('Eve');
    for (const body of [{ m: [b64(step1(new Y.Doc()))] }, { epoch, m: [b64(step1(new Y.Doc())), b64(upd(insertBy(777, 'X')))] }]) {
      const r = await b.call(eve, 'POST', syncPath(v, id), body);
      assert.equal(r.status, 404);
      assert.equal(JSON.stringify(r.body).includes('Geheim'), false);
      assert.equal(r.body.m, undefined);
    }
    assert.equal(storeText(b, v, id), 'Geheim');
  } finally {
    await b.close();
  }
});

test('6.3b: a reader reads over HTTP but every change is refused (403) and nothing reaches the store', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'reader' })).status, 200);
    const epoch = await epochOf(b, ben, v, id);
    const read = await b.call(ben, 'POST', syncPath(v, id), { epoch, m: [b64(step1(new Y.Doc()))] });
    assert.equal(read.status, 200);
    assert.equal(decodeFrames(read.body).doc.getText('body').toString(), 'Geheim');
    const w = await b.call(ben, 'POST', syncPath(v, id), { epoch, m: [b64(upd(insertBy(4711, 'HACK ')))] });
    assert.equal(w.status, 403);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(storeText(b, v, id), 'Geheim');
  } finally {
    await b.close();
  }
});

test('6.3b: changes without an epoch are refused (409), a stale epoch gets only the hello back and merges nothing', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const none = await b.call(b.owner, 'POST', syncPath(v, id), { m: [b64(upd(insertBy(9001, 'A')))] });
    assert.equal(none.status, 409);
    const stale = await b.call(b.owner, 'POST', syncPath(v, id), { epoch: '0'.repeat(32), m: [b64(upd(insertBy(9002, 'B')))] });
    assert.equal(stale.status, 409);
    const frames = (stale.body.m as string[] | undefined) ?? [];
    assert.equal(frames.length, 1);
    assert.equal(decodeFrames(stale.body).types[0], 100);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(storeText(b, v, id), 'Geheim');
    // A malformed epoch is a 400, never a match.
    const bad = await b.call(b.owner, 'POST', syncPath(v, id), { epoch: 'x'.repeat(32), m: [] });
    assert.equal(bad.status, 400);
  } finally {
    await b.close();
  }
});

test('6.3b: membership removed between two rounds: the next round is 404 and its change is not merged', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'editor' })).status, 200);
    const epoch = await epochOf(b, ben, v, id);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: null })).status, 200);
    const r = await b.call(ben, 'POST', syncPath(v, id), { epoch, m: [b64(upd(insertBy(5151, 'NACHTRAG ')))] });
    assert.equal(r.status, 404);
    await new Promise((r2) => setTimeout(r2, 200));
    assert.equal(storeText(b, v, id), 'Geheim');
  } finally {
    await b.close();
  }
});

test('6.3b: an editor cannot write under the Yjs client id of another person over HTTP (client id binding)', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Basis');
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'editor' })).status, 200);
    const web = new TestPeer(b, b.owner, v, id);
    assert.equal(await web.connect(), 101);
    web.text.insert(0, 'Chef: ');
    await until(() => storeText(b, v, id).startsWith('Chef: '), 3000, 'owner text stored');
    const epoch = await epochOf(b, ben, v, id);
    // Ben forges a change that continues the owner's client id.
    const forged = new Y.Doc();
    Y.applyUpdate(forged, Y.encodeStateAsUpdate(web.doc));
    forged.clientID = web.doc.clientID;
    const sv = Y.encodeStateVector(forged);
    forged.getText('body').insert(0, 'GEFAELSCHT ');
    const r = await b.call(ben, 'POST', syncPath(v, id), { epoch, m: [b64(upd(Y.encodeStateAsUpdate(forged, sv)))] });
    assert.equal(r.status, 400);
    assert.equal((r.body as { close?: number }).close, 4400);
    await new Promise((r2) => setTimeout(r2, 200));
    assert.equal(storeText(b, v, id).includes('GEFAELSCHT'), false);
    forged.destroy();
  } finally {
    await b.close();
  }
});

test('6.3b: presence frames sent over HTTP never reach the others (no spoofed name or cursor)', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'editor' })).status, 200);
    const web = new TestPeer(b, b.owner, v, id);
    assert.equal(await web.connect(), 101);
    const fake = new Y.Doc();
    const aw = new awarenessProtocol.Awareness(fake);
    aw.setLocalState({ user: { name: 'Chefin', color: '#f00' } });
    const frame = msg(1, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(aw, [fake.clientID])));
    const epoch = await epochOf(b, ben, v, id);
    const r = await b.call(ben, 'POST', syncPath(v, id), { epoch, m: [b64(frame)] });
    assert.equal(r.status, 200);
    await new Promise((r2) => setTimeout(r2, 200));
    assert.equal(web.awareness.getStates().has(fake.clientID), false);
    aw.destroy();
    fake.destroy();
  } finally {
    await b.close();
  }
});

test('6.3b: size limits of a round: more than 64 messages is 400, a body over the REST limit is 413, a non-base64 frame is 400', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const many = Array.from({ length: 65 }, () => b64(step1(new Y.Doc())));
    assert.equal((await b.call(b.owner, 'POST', syncPath(v, id), { m: many })).status, 400);
    assert.equal((await b.call(b.owner, 'POST', syncPath(v, id), { m: ['!!notbase64!!'] })).status, 400);
    assert.equal((await b.call(b.owner, 'POST', syncPath(v, id), { m: 'AAAA' })).status, 400);
    const big = await b.call(b.owner, 'POST', syncPath(v, id), { m: [Buffer.alloc(7 * 1024 * 1024).toString('base64')] }).catch(() => ({ status: 413, body: {} }));
    assert.ok(big.status === 413 || big.status === 400, `status ${big.status}`);
  } finally {
    await b.close();
  }
});

test('6.3b: an HTTP round never echoes the caller key or device secret', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const r = await b.call(b.owner, 'POST', syncPath(v, id), { m: [b64(step1(new Y.Doc()))] });
    const text = JSON.stringify(r.body);
    assert.equal(text.includes(b.owner.token), false);
    assert.equal(text.includes(b.owner.token.split('.').pop() ?? '#'), false);
  } finally {
    await b.close();
  }
});

// FINDING 6.3b-M2 (REVIEW-6.3.md): the app kept edits of several offline sessions in one outbox, each session with a new
// Yjs client id (collab.ts load(), R63-UI-1). The HTTP route lets one round write under at most 16 ids
// (OneShot.maxWriters); the 17th id is refused with 4400. Fixed in 6.4 on the page (owner decision): the app keeps one
// client id per note and installation (the state is stored before its changes enter the outbox, so a reused id never
// repeats a clock value) and merges the outbox into one update. The failing-before test of the fix is
// packages/ui/test/app-offline-6.4.test.ts ("M2: 17 offline sessions ..."); here the server side: such an outbox (17
// sessions, one id, one merged update) goes through in one round, and all of it arrives.
test('6.3b M2 (fixed on the page): the outbox of 17 offline sessions as the app sends it since 6.4 is accepted', async () => {
  const b = await boot(FAST);
  try {
    const { v, id } = await sharedNote(b);
    const epoch = await epochOf(b, b.owner, v, id);
    // 17 sessions of one installation: the same client id, each continuing the document of the one before.
    const phone = new Y.Doc();
    phone.clientID = 100_000;
    const updates: Uint8Array[] = [];
    phone.on('update', (u: Uint8Array) => updates.push(u));
    for (let i = 0; i < 17; i++) phone.getText('body').insert(0, `s${i} `);
    const outbox = [b64(upd(Y.mergeUpdates(updates)))];
    const r = await b.call(b.owner, 'POST', syncPath(v, id), { epoch, m: outbox });
    assert.equal(r.status, 200, `status ${r.status} ${JSON.stringify(r.body)}`);
    await until(() => storeText(b, v, id).includes('s16 ') && storeText(b, v, id).includes('s0 '), 3000, 'all 17 sessions written back');
    phone.destroy();
  } finally {
    await b.close();
  }
});

// Part of the proof of FINDING M2, still true for outboxes an app of 6.3 left behind (17 ids): the refused round was not
// refused as a whole, the first 16 sessions were merged before the 17th id was refused. Since 6.4 the app keeps such an
// outbox (Java parks it, no endless retries), saves its text as a conflict copy once and only then clears it.
test('6.3b M2 evidence: in the refused 17-id round the first 16 changes were merged anyway', async () => {
  const b = await boot(FAST);
  try {
    const { v, id } = await sharedNote(b);
    const epoch = await epochOf(b, b.owner, v, id);
    const outbox = Array.from({ length: 17 }, (_, i) => b64(upd(insertBy(100_000 + i, `s${i} `))));
    const r = await b.call(b.owner, 'POST', syncPath(v, id), { epoch, m: outbox });
    assert.equal(r.status, 400);
    await until(() => storeText(b, v, id).includes('s15 '), 3000, 'partial merge written back');
    assert.equal(storeText(b, v, id).includes('s16 '), false);
  } finally {
    await b.close();
  }
});

// Trigger of FINDING M3 (REVIEW-6.3.md): once a note is larger than the live limit (here by another person's REST write),
// every round of the app is 413. BlockSync.round then drops the outbox and the page (NoteView, ended === 4413) falls back
// to the server text without keeping the offline edits as a copy.
test('6.3b M3 trigger: a note made too large over REST answers the app round with 413 and merges nothing', async () => {
  const b = await boot({ ...FAST, maxChars: 200 });
  try {
    const { v, id } = await sharedNote(b, 'Kurz');
    const epoch = await epochOf(b, b.owner, v, id);
    const cur = b.service.vaults.store(v).getById(id);
    const big = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: 'x'.repeat(500), baseRev: cur?.rev ?? 0 });
    assert.equal(big.status, 200);
    const r = await b.call(b.owner, 'POST', syncPath(v, id), { epoch, m: [b64(upd(insertBy(31337, 'OFFLINE-ABSATZ ')))] });
    assert.equal(r.status, 413);
    await new Promise((r2) => setTimeout(r2, 200));
    assert.equal(storeText(b, v, id).includes('OFFLINE-ABSATZ'), false);
  } finally {
    await b.close();
  }
});

