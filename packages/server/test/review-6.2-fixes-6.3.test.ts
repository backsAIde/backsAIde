import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import { FAST, TestPeer, boot, destroyPeers, msg, until, type Booted } from './support/collab-boot.js';

/**
 * Fixes for the independent review of 6.2 (`.planning/neuansatz/10-gegenkontrolle-6.2.md`) made in 6.3, for the
 * findings the reviewer's own tests (review-6.2-independent.test.ts) do not cover. Each test fails on 6.2.0 (checked on
 * a worktree of 8e8eda1), except the first, a guard for the IND-6 change: it already passes there.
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

test('a reader can open a note that had deletions (the delete set of its sync answer is no change)', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Hallo Welt');
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    A.text.delete(5, 6);
    await until(() => storeText(b, v, id) === 'Hallo', 3000, 'deletion stored');
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'reader' })).status, 200);
    const R = new TestPeer(b, ben, v, id);
    assert.equal(await R.connect(), 101);
    await sleep(300);
    assert.equal(R.closeCode, 0, 'the reader stays connected');
    assert.equal(R.text.toString(), 'Hallo');
    A.destroy();
    R.destroy();
  } finally {
    await b.close();
  }
});

test('IND-6: relaying changes the room already has (another person\'s, after a reconnect) is no change and closes nobody', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'editor' })).status, 200);
    const A = new TestPeer(b, b.owner, v, id);
    const B = new TestPeer(b, ben, v, id);
    assert.equal(await A.connect(), 101);
    assert.equal(await B.connect(), 101);
    A.text.insert(5, ' von Anna');
    await until(() => B.text.toString() === 'Hallo von Anna', 3000, 'B has the change');
    // Ben sends Anna's change again (as a client does in its sync answer after a reconnect).
    B.sendUpdate(Y.encodeStateAsUpdate(B.doc));
    await sleep(300);
    assert.equal(B.closeCode, 0, 'the relaying person stays');
    A.text.insert(0, '> ');
    await until(() => B.text.toString() === '> Hallo von Anna', 3000, 'Anna can still write');
    assert.equal(A.closeCode, 0, 'the original author stays');
    A.destroy();
    B.destroy();
  } finally {
    await b.close();
  }
});

test('IND-7: a write that lands while the room is opening reaches the joined editors at once', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'alt');
    const store = b.service.vaults.store(v);
    const slot = b.service.vaults.crdt(v);
    const read = slot.read.bind(slot);
    // The write comes in while the room reads its saved state.
    slot.read = async (noteId: string) => {
      const r = await read(noteId);
      const cur = store.getById(id);
      if (cur) await store.put(cur.path, 'neu von REST', cur.rev);
      return r;
    };
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    slot.read = read;
    await until(() => A.text.toString() === 'neu von REST', 1000, 'the write in the editor');
    A.destroy();
  } finally {
    await b.close();
  }
});

test('IND-9: moving a note into a folder a person may not read ends their connection at once, not at the next sweep', async () => {
  const b = await boot({ ...FAST, sweepMs: 60_000 });
  try {
    const { v, id, rev } = await sharedNote(b);
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'editor' })).status, 200);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: ben.userId, folder: 'Geheim', role: 'none' })).status, 200);
    const B = new TestPeer(b, ben, v, id);
    assert.equal(await B.connect(), 101);
    const closed = B.closed();
    const moved = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/move`, { to: 'Geheim/Plan.md', baseRev: rev });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    const t0 = Date.now();
    assert.equal(await Promise.race([closed, sleep(2000).then(() => -1)]), 4403);
    assert.ok(Date.now() - t0 < 1000);
    B.destroy();
  } finally {
    await b.close();
  }
});

test('IND-1: a client that goes away while the room opens gives its slot back', async () => {
  const b = await boot({ ...FAST, maxConnsPerRoom: 2 });
  try {
    const { v, id } = await sharedNote(b);
    for (let i = 0; i < 3; i++) {
      // A valid handshake, then the client is gone before the server answers.
      await new Promise<void>((resolve) => {
        const s = connect(b.port, '127.0.0.1', () => {
          const h = { ...b.headers(b.owner), connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-version': '13', host: '127.0.0.1' };
          s.write(`GET /v3/vaults/${v}/notes/${id}/collab HTTP/1.1\r\n${Object.entries(h).map(([k, x]) => `${k}: ${x}`).join('\r\n')}\r\n\r\n`);
          s.destroy();
          resolve();
        });
        s.on('error', () => resolve());
      });
    }
    await sleep(300);
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    A.destroy();
  } finally {
    await b.close();
  }
});

test('IND-4: a document rebuilt from its text gets a new epoch; honest editors reconnect and see the text', async () => {
  const b = await boot({ ...FAST, maxChars: 500, rate: { msgs: 1000, msgBurst: 1000, bytes: 1e8, byteBurst: 1e8 } });
  try {
    const { v, id } = await sharedNote(b, 'Text');
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'editor' })).status, 200);
    const honest = new TestPeer(b, b.owner, v, id);
    assert.equal(await honest.connect(), 101);
    const epoch = honest.hello?.epoch;
    const evil = new TestPeer(b, ben, v, id);
    assert.equal(await evil.connect(), 101);
    for (let round = 0; round < 20 && evil.closeCode === 0; round++) {
      evil.doc.transact(() => {
        for (let i = 0; i < 400; i++) evil.text.insert(0, 'a');
      });
      evil.doc.transact(() => evil.text.delete(0, evil.text.length - 4));
      await sleep(30);
    }
    await until(() => evil.closeCode !== 0, 3000, 'the attacker is stopped');
    assert.equal(evil.closeCode, 4413);
    await until(() => honest.closeCode === 4409, 3000, 'the honest editor is asked to reconnect');
    const again = new TestPeer(b, b.owner, v, id);
    assert.equal(await again.connect(), 101);
    assert.notEqual(again.hello?.epoch, epoch, 'a new document');
    assert.equal(again.text.toString(), storeText(b, v, id));
    assert.ok(Y.encodeStateAsUpdate(again.doc).length < 2000, 'the tombstones are gone');
    again.destroy();
    honest.destroy();
    evil.destroy();
  } finally {
    await b.close();
  }
});

test('IND-2: a note above the live limit cannot be opened live (413), REST keeps working', async () => {
  const b = await boot({ ...FAST, maxChars: 100 });
  try {
    const { v, id, rev } = await sharedNote(b);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: 'y'.repeat(150), baseRev: rev })).status, 200);
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 413);
    const r = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { m: [Buffer.from(msg(0, (e) => syncProtocol.writeSyncStep1(e, new Y.Doc()))).toString('base64')] });
    assert.equal(r.status, 413);
    A.destroy();
  } finally {
    await b.close();
  }
});

test('IND-8: an imported attachment gets the folder of the notes that use it as its home', async () => {
  const { homeFolder } = await import('../src/importvault.js');
  assert.equal(homeFolder([]), '');
  assert.equal(homeFolder(['Reise/Hallo.md']), 'Reise');
  assert.equal(homeFolder(['A/B/x.md', 'A/B/C/y.md']), 'A/B');
  assert.equal(homeFolder(['A/x.md', 'B/y.md']), '');
  const b = await boot();
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const md5 = (await import('node:crypto')).createHash('md5').update(png).digest('hex');
    const enex = `<?xml version="1.0"?><en-export><note><title>Hallo</title><content><![CDATA[<en-note><div>Text <en-media hash="${md5}" type="image/png"/></div></en-note>]]></content><resource><data encoding="base64">${png.toString('base64')}</data><mime>image/png</mime><resource-attributes><file-name>b.png</file-name></resource-attributes></resource></note></en-export>`;
    const r = await fetch(`${b.base}/v2/import?name=Reise.enex`, { method: 'POST', headers: b.headers(b.owner), body: enex });
    assert.equal(r.status, 200);
    const hash = b.service.vaults.filesOf(own).map((f) => f.hash)[0] ?? '';
    assert.ok(hash);
    assert.equal(b.service.vaults.fileHome(own, hash), 'Reise');
  } finally {
    await b.close();
  }
});
