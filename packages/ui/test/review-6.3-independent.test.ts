import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { installDom, tick } from './dom.js';

installDom();

/**
 * Independent review 6.3 (page side). A fake native bridge (window.bsaBridge) with an in-memory store stands in for the
 * Android side, so native-link.ts (appDocStore) and collab.ts (CollabSession.load) run unchanged.
 *
 * R63-UI-1: the app reuses the stored Yjs client id after a restart, but the stored state (`y:`, saved 800 ms after an
 * edit) can be older than what the server already took from the outbox (`out:`, sent ~300 ms after the edit and then
 * dropped). After a kill in that window the next session continues the client's clock at a number the server already
 * holds with other content: the new edit is silently ignored by the server and the two documents diverge for good.
 */

type Lists = Map<string, string[]>;
type Entries = Map<string, string>;
const mem: { e: Entries; l: Lists } = { e: new Map(), l: new Map() };

const bridge = {
  onmessage: null as ((ev: { data: unknown }) => void) | null,
  postMessage(text: string): void {
    const m = JSON.parse(text) as Record<string, unknown> & { id: number; op: string };
    const r: Record<string, unknown> = { id: m.id };
    const k = String(m.key ?? '');
    const l = String(m.list ?? '');
    switch (m.op) {
      case 'get': r.value = mem.e.get(k) ?? null; break;
      case 'put': mem.e.set(k, String(m.value)); break;
      case 'del': mem.e.delete(k); break;
      case 'append': mem.l.set(l, [...(mem.l.get(l) ?? []), String(m.value)]); break;
      case 'list': r.items = [...(mem.l.get(l) ?? [])]; break;
      case 'clear': mem.l.delete(l); break;
      case 'sync': r.status = 599; r.body = '{"error":"offline"}'; break; // the phone is offline
      default: r.status = 400;
    }
    setTimeout(() => this.onmessage?.({ data: JSON.stringify(r) }), 0);
  },
};
(globalThis as unknown as { window: { bsaBridge?: unknown } }).window.bsaBridge = bridge;

const V = '0123456789abcdef';
const N = 'fedcba9876543210';
const OUT = `out:${V}:${N}`;
const hooks = { changed: () => undefined, catchUp: () => undefined, replaced: () => undefined };
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** What the native round does with a 200: the server applies the outbox, then the outbox is dropped. */
function deliverOutbox(server: Y.Doc): void {
  for (const f of mem.l.get(OUT) ?? []) {
    const dec = decoding.createDecoder(unb64(f));
    assert.equal(decoding.readVarUint(dec), 0);
    syncProtocol.readSyncMessage(dec, encoding.createEncoder(), server, 'client');
  }
  mem.l.delete(OUT);
}

test('R63-UI-1: an edit after a restart is never lost because of a reused Yjs client id', async () => {
  const { liveSession } = await import('../src/engine/native-link.js');
  const server = new Y.Doc();

  const s1 = liveSession(V, N, hooks);
  await s1.ready;
  s1.text.insert(0, 'X');
  await tick(1000); // the 800 ms save ran: y: holds "X"
  deliverOutbox(server);
  const cid = s1.doc.clientID;

  s1.text.insert(1, 'A');
  // 6.4 (review 6.3b M2): a change enters the outbox only together with a stored state that holds it (state first),
  // so the client id can be used again after a restart. Wait for that save.
  await tick(400); // queued to out:
  deliverOutbox(server); // ~300 ms later the round took it, the outbox is dropped
  // The app is killed now, before the next save (800 ms) ran.
  const snapshot = { e: new Map(mem.e), l: new Map([...mem.l].map(([k, v]) => [k, [...v]])) };
  s1.destroy();
  await tick(20);
  mem.e = snapshot.e;
  mem.l = snapshot.l;
  assert.equal(server.getText('body').toString(), 'XA');

  // Next start, still offline: the stored document, the same client id.
  const s2 = liveSession(V, N, hooks);
  await s2.ready;
  // In 6.3 the stored state could be older than what the server had ("X"); since 6.4 it never is.
  assert.equal(s2.text.toString(), 'XA', 'the stored state holds everything the server took from the outbox');
  const reused = s2.doc.clientID === cid;
  assert.equal(reused, true, 'the same client id since 6.4 (review 6.3b M2)');
  s2.text.insert(1, 'B');
  await tick(400); // stored, then queued (6.4)
  deliverOutbox(server); // back online: the outbox goes to the server
  Y.applyUpdate(s2.doc, Y.encodeStateAsUpdate(server), 'server'); // and the server's state comes back
  const onServer = server.getText('body').toString();
  const onPhone = s2.text.toString();
  s2.destroy();
  assert.ok(onServer.includes('B'), `the edit made after the restart reached the server (server: "${onServer}", phone: "${onPhone}", client id reused: ${reused})`);
  assert.equal(onPhone, onServer, 'phone and server hold the same text');
});
