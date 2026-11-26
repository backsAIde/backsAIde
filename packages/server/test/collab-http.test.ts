import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { TestPeer, boot, destroyPeers, msg, until, type Booted, type Client } from './support/collab-boot.js';

const httpPeers = new Set<HttpPeer>();
after(() => {
  destroyPeers();
  for (const p of httpPeers) p.destroy();
});

/**
 * 6.3: the live document over plain HTTP (`POST /v3/vaults/<v>/notes/<id>/sync`), the way the Android app syncs (its
 * native side only passes these bytes on), and the presence switch per person.
 */

const b64 = (u: Uint8Array): string => Buffer.from(u).toString('base64');

/** A Yjs client that syncs in HTTP rounds, like the app: its own updates wait in an outbox until a round succeeds. */
class HttpPeer {
  doc = new Y.Doc();
  text = this.doc.getText('body');
  awareness = new awarenessProtocol.Awareness(this.doc);
  outbox: Uint8Array[] = [];
  /** Answers the server asked for in the last round (step 2 for its step 1), sent with the next round. */
  private replies: Uint8Array[] = [];
  hello: Record<string, unknown> | null = null;

  constructor(
    private readonly b: Booted,
    private readonly c: Client,
    private readonly v: string,
    private readonly id: string,
  ) {
    httpPeers.add(this);
    this.bind();
  }

  private bind(): void {
    this.doc.on('update', (u: Uint8Array, origin: unknown) => {
      if (origin !== this) this.outbox.push(msg(0, (e) => syncProtocol.writeUpdate(e, u)));
    });
  }

  /** An app restart: the document is built again from its saved state under the same client id (the app keeps both). */
  restart(): void {
    const state = Y.encodeStateAsUpdate(this.doc);
    const cid = this.doc.clientID;
    this.awareness.destroy();
    this.doc.destroy();
    this.doc = new Y.Doc();
    // The id after the history (Yjs gives a document a new id when changes of its own id arrive from outside).
    Y.applyUpdate(this.doc, state, this);
    this.doc.clientID = cid;
    this.text = this.doc.getText('body');
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.bind();
  }

  frames(): Uint8Array[] {
    return [msg(0, (e) => syncProtocol.writeSyncStep1(e, this.doc)), ...this.replies, ...this.outbox];
  }

  /** One round; returns the HTTP status (the outbox is emptied only on success). */
  async round(extra: Uint8Array[] = []): Promise<{ status: number; body: Record<string, unknown> }> {
    const sent = this.outbox.length;
    const r = await this.b.call(this.c, 'POST', `/v3/vaults/${this.v}/notes/${this.id}/sync`, { ...(typeof this.hello?.epoch === 'string' ? { epoch: this.hello.epoch } : {}), m: [...this.frames(), ...extra].map(b64) });
    if (r.status !== 200) return r;
    this.outbox.splice(0, sent);
    this.replies = [];
    for (const f of r.body.m as string[]) {
      const dec = decoding.createDecoder(new Uint8Array(Buffer.from(f, 'base64')));
      const type = decoding.readVarUint(dec);
      if (type === 100) this.hello = JSON.parse(decoding.readVarString(dec)) as Record<string, unknown>;
      else if (type === 1) awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(dec), this);
      else if (type === 0) {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, 0);
        syncProtocol.readSyncMessage(dec, enc, this.doc, this);
        if (encoding.length(enc) > 1) this.replies.push(encoding.toUint8Array(enc));
      }
    }
    return r;
  }

  destroy(): void {
    this.awareness.destroy();
    this.doc.destroy();
  }
}

async function sharedNote(b: Booted, text = 'Hallo') {
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  const put = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: text, baseRev: null });
  assert.equal(put.status, 200);
  return { v, id: (put.body.note as { id: string }).id };
}

const storeText = (b: Booted, v: string, id: string): string => b.service.vaults.store(v).getById(id)?.content ?? '';

test('the app over HTTP and a browser over the WebSocket write at once and converge; the text reaches the store', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const app = new HttpPeer(b, b.owner, v, id);
    assert.equal((await app.round()).status, 200);
    assert.equal(app.text.toString(), 'Hallo');
    assert.equal(app.hello?.role, 'editor');
    assert.equal(typeof app.hello?.epoch, 'string');
    const web = new TestPeer(b, b.owner, v, id);
    assert.equal(await web.connect(), 101);
    app.text.insert(5, ' vom Handy');
    web.text.insert(0, '> ');
    await app.round();
    await app.round();
    await until(() => web.text.toString() === app.text.toString(), 3000, 'converge');
    assert.equal(app.text.toString(), '> Hallo vom Handy');
    await until(() => storeText(b, v, id) === '> Hallo vom Handy', 3000, 'store');
    web.destroy();
    app.destroy();
  } finally {
    await b.close();
  }
});

test('offline edits across app restarts merge later; many rounds under the same client id are not limited', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Eins\n');
    const app = new HttpPeer(b, b.owner, v, id);
    await app.round();
    // Offline: two sessions of the app, each with edits, nothing reaches the server.
    app.text.insert(app.text.length, 'offline A\n');
    app.restart();
    app.text.insert(app.text.length, 'offline B\n');
    // Meanwhile somebody changes the note on the server.
    const cur = b.service.vaults.store(v).getById(id);
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: `Null\n${cur?.content ?? ''}`, baseRev: cur?.rev })).status, 200);
    // Back online: the outbox goes in one round, the next round brings the server's change.
    assert.equal((await app.round()).status, 200);
    assert.equal((await app.round()).status, 200);
    assert.equal(app.text.toString(), 'Null\nEins\noffline A\noffline B\n');
    await b.service.collab.room(v, id)?.flushNow();
    assert.equal(storeText(b, v, id), 'Null\nEins\noffline A\noffline B\n');
    // Polling: many short rounds with typing under the same id (the WebSocket rule "20 new ids in 10 minutes" must
    // not count an id the person already used).
    for (let i = 0; i < 30; i++) {
      app.text.insert(app.text.length, String(i % 10));
      const r = await app.round();
      assert.equal(r.status, 200, `round ${i}: ${JSON.stringify(r.body)}`);
    }
    app.destroy();
  } finally {
    await b.close();
  }
});

test('a reader may sync but every change is refused (403, close 4403); hidden notes, Claude and bad input are refused', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'reader' })).status, 200);
    const reader = new HttpPeer(b, ben, v, id);
    assert.equal((await reader.round()).status, 200);
    assert.equal(reader.hello?.role, 'reader');
    assert.equal(reader.text.toString(), 'Hallo');
    reader.text.insert(0, 'gefälscht ');
    const r = await reader.round();
    assert.equal(r.status, 403);
    assert.equal(r.body.close, 4403);
    assert.equal(storeText(b, v, id), 'Hallo');
    // Someone outside the vault does not even learn that the note exists.
    const eve = await b.member('Eve');
    assert.equal((await new HttpPeer(b, eve, v, id).round()).status, 404);
    // Claude writes over MCP only.
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    assert.equal((await b.call({ token: claude.token, device: '', userId: b.owner.userId }, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { m: [] })).status, 403);
    // Input checks: not base64, too many messages, a message the protocol does not know.
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { m: ['%%%'] })).status, 400);
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { m: new Array(65).fill('AA==') })).status, 400);
    const junk = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { m: [b64(new Uint8Array([7, 1, 2]))] });
    assert.equal(junk.status, 400);
    assert.equal(junk.body.close, 4400);
    // A forged update under the server's own client id or a foreign root is refused like over the WebSocket.
    const evil = new Y.Doc();
    evil.getMap('other').set('x', 1);
    const noEpoch = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { m: [b64(msg(0, (e) => syncProtocol.writeUpdate(e, Y.encodeStateAsUpdate(evil))))] });
    assert.equal(noEpoch.status, 409, 'changes without their epoch are refused before they are read');
    const bad = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { epoch: b.service.collab.room(v, id)?.epoch, m: [b64(msg(0, (e) => syncProtocol.writeUpdate(e, Y.encodeStateAsUpdate(evil))))] });
    assert.equal(bad.status, 400);
    assert.equal(storeText(b, v, id), 'Hallo');
  } finally {
    await b.close();
  }
});

test('changes for an older document (other epoch) are not merged: only the hello comes back (409)', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const app = new HttpPeer(b, b.owner, v, id);
    await app.round();
    const epoch = String(app.hello?.epoch);
    app.text.insert(0, 'X');
    const wrong = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { epoch: '0'.repeat(32), m: app.frames().map(b64) });
    assert.equal(wrong.status, 409);
    assert.equal(wrong.body.error, 'epoch');
    assert.equal((wrong.body.m as string[]).length, 1);
    await b.service.collab.room(v, id)?.flushNow();
    assert.equal(storeText(b, v, id), 'Hallo', 'nothing was merged');
    const right = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { epoch, m: app.frames().map(b64) });
    assert.equal(right.status, 200);
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${id}/sync`, { epoch: 'nope', m: [] })).status, 400);
    app.destroy();
  } finally {
    await b.close();
  }
});

test('presence can be switched off per person: the others lose name and cursor at once, nothing new reaches them', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b);
    const ben = await b.member('Ben');
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${ben.userId}`, { role: 'editor' })).status, 200);
    const owner = new TestPeer(b, b.owner, v, id);
    const benPeer = new TestPeer(b, ben, v, id);
    assert.equal(await owner.connect(), 101);
    assert.equal(await benPeer.connect(), 101);
    const names = (p: TestPeer): string[] => [...p.awareness.getStates().entries()].filter(([cid]) => cid !== p.doc.clientID).map(([, s]) => String((s as { user?: { name?: string } }).user?.name));
    owner.awareness.setLocalState({ cursor: null });
    await until(() => names(benPeer).length === 1, 3000, 'Ben sees the owner');
    // The app (HTTP) sees the others too.
    const app = new HttpPeer(b, ben, v, id);
    await app.round();
    assert.equal([...app.awareness.getStates().keys()].filter((k) => k !== app.doc.clientID).length, 1);
    assert.equal((await b.call(b.owner, 'GET', '/v3/me')).body.presence, true);
    const off = await b.call(b.owner, 'PUT', '/v3/me/presence', { on: false });
    assert.equal(off.status, 200);
    assert.equal((await b.call(b.owner, 'GET', '/v3/me')).body.presence, false);
    const t0 = Date.now();
    await until(() => names(benPeer).length === 0, 1000, 'presence removed');
    assert.ok(Date.now() - t0 < 1000);
    // New presence messages of the owner are taken but not passed on.
    owner.awareness.setLocalState({ cursor: null, n: 2 });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(names(benPeer).length, 0);
    const app2 = new HttpPeer(b, ben, v, id);
    await app2.round();
    assert.equal([...app2.awareness.getStates().keys()].filter((k) => k !== app2.doc.clientID).length, 0, 'a new round shows no presence of the owner');
    // Writing still works with presence off.
    owner.text.insert(0, 'still ');
    await until(() => benPeer.text.toString() === 'still Hallo', 3000, 'edit arrives');
    // On again: the next presence message shows the owner again.
    assert.equal((await b.call(b.owner, 'PUT', '/v3/me/presence', { on: true })).status, 200);
    owner.awareness.setLocalState({ cursor: null, n: 3 });
    await until(() => names(benPeer).length === 1, 3000, 'presence back');
    assert.equal((await b.call(b.owner, 'PUT', '/v3/me/presence', { on: 'nein' })).status, 400);
    owner.destroy();
    benPeer.destroy();
    app.destroy();
    app2.destroy();
  } finally {
    await b.close();
  }
});

test('one round may bring offline changes of several app sessions (a new client id per start)', async () => {
  const b = await boot();
  try {
    const { v, id } = await sharedNote(b, 'Basis\n');
    const app = new HttpPeer(b, b.owner, v, id);
    await app.round();
    for (let s = 0; s < 6; s++) {
      // A start of the app: same document, a fresh client id, a change made offline.
      const state = Y.encodeStateAsUpdate(app.doc);
      app.doc.destroy();
      app.doc = new Y.Doc();
      Y.applyUpdate(app.doc, state, app);
      app.text = app.doc.getText('body');
      app.doc.on('update', (u: Uint8Array, origin: unknown) => {
        if (origin !== app) app.outbox.push(msg(0, (e) => syncProtocol.writeUpdate(e, u)));
      });
      app.text.insert(app.text.length, `Start ${s}\n`);
    }
    const r = await app.round();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await b.service.collab.room(v, id)?.flushNow();
    assert.equal(storeText(b, v, id), 'Basis\nStart 0\nStart 1\nStart 2\nStart 3\nStart 4\nStart 5\n');
    app.destroy();
  } finally {
    await b.close();
  }
});
