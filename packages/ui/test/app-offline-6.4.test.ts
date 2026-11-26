import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import * as decoding from 'lib0/decoding';
import { installDom, tick } from './dom.js';

installDom();

/**
 * 6.4 (Android app, page side) with a fake native bridge in memory, so native-link.ts (appDocStore) and collab.ts
 * (CollabSession) run unchanged:
 * - M2 (review 6.3b): an outbox from many offline sessions used one Yjs client id per session; more than 16 were
 *   refused by the server. Now one id per note and installation, and the outbox is merged into one message.
 * - M3/M4: a refusal never clears the store by itself. A licence refusal (4402) keeps everything; a lost right (4403)
 *   or a too large note (4413) clears only after the text was saved as a copy.
 */

type Lists = Map<string, string[]>;
const mem: { e: Map<string, string>; l: Lists; sync: { status: number; body: string } } = { e: new Map(), l: new Map(), sync: { status: 599, body: '{"error":"offline"}' } };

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
      case 'sync': r.status = mem.sync.status; r.body = mem.sync.body; break;
      default: r.status = 400;
    }
    setTimeout(() => this.onmessage?.({ data: JSON.stringify(r) }), 0);
  },
};
(globalThis as unknown as { window: { bsaBridge?: unknown } }).window.bsaBridge = bridge;

const V = '0123456789abcdef';
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Yjs client ids that wrote the stored outbox of a note. */
function outboxClients(note: string): Set<number> {
  const ids = new Set<number>();
  for (const f of mem.l.get(`out:${V}:${note}`) ?? []) {
    const dec = decoding.createDecoder(unb64(f));
    assert.equal(decoding.readVarUint(dec), 0);
    decoding.readVarUint(dec);
    const u = decoding.readVarUint8Array(dec);
    for (const s of Y.decodeUpdate(u).structs) ids.add(s.id.client);
  }
  return ids;
}

/** The text the stored outbox of a note makes on an empty document (what a server without it would get). */
function outboxText(note: string): string {
  const doc = new Y.Doc();
  for (const f of mem.l.get(`out:${V}:${note}`) ?? []) {
    const dec = decoding.createDecoder(unb64(f));
    decoding.readVarUint(dec);
    decoding.readVarUint(dec);
    Y.applyUpdate(doc, decoding.readVarUint8Array(dec));
  }
  return doc.getText('body').toString();
}

const quiet = { changed: () => undefined, catchUp: () => undefined, replaced: () => undefined };

test('M2: 17 offline sessions of one note write under one client id, and the outbox goes as one message', async () => {
  const { liveSession } = await import('../src/engine/native-link.js');
  const N = 'fedcba9876543210';
  mem.sync = { status: 599, body: '{"error":"offline"}' };
  for (let i = 0; i < 17; i++) {
    const s = liveSession(V, N, quiet, 'Plan.md');
    await s.ready;
    s.text.insert(0, `s${i} `);
    await tick(400); // stored: the state first, then the change into the outbox
    s.destroy();
    await tick(20);
  }
  assert.equal(outboxClients(N).size, 1, `client ids in the outbox: ${[...outboxClients(N)].join(', ')}`);
  // The next start merges the outbox into one message, nothing of it lost.
  const s = liveSession(V, N, quiet, 'Plan.md');
  await s.ready;
  await tick(50);
  assert.equal(mem.l.get(`out:${V}:${N}`)?.length, 1);
  const text = outboxText(N);
  for (let i = 0; i < 17; i++) assert.ok(text.includes(`s${i} `), `session ${i} in the outbox`);
  assert.equal(s.text.toString(), text);
  s.destroy();
});

test('M4: a licence refusal (402 / 4402) keeps the outbox and the document on the phone', async () => {
  const { liveSession } = await import('../src/engine/native-link.js');
  const N = '1111111111111111';
  mem.sync = { status: 599, body: '{"error":"offline"}' };
  const s1 = liveSession(V, N, quiet, 'Lizenz.md');
  await s1.ready;
  s1.text.insert(0, 'offline geschrieben');
  await tick(400);
  s1.destroy();
  mem.sync = { status: 402, body: '{"error":"license","close":4402}' };
  let ended = 0;
  let rescued = false;
  const s2 = liveSession(V, N, { ...quiet, changed: (i) => { ended = i.ended; }, rescue: async () => { rescued = true; return true; } }, 'Lizenz.md');
  await s2.ready;
  await tick(200);
  assert.equal(ended, 4402);
  assert.equal(rescued, false, 'a licence refusal makes no copy');
  assert.ok((mem.l.get(`out:${V}:${N}`)?.length ?? 0) > 0, 'the outbox is kept');
  assert.ok(mem.e.has(`y:${V}:${N}`), 'the document is kept');
  s2.destroy();
});

test('M3/M4: a lost right (4403) clears the kept changes only after their text is safe as a copy', async () => {
  const { liveSession } = await import('../src/engine/native-link.js');
  const N = '2222222222222222';
  mem.sync = { status: 599, body: '{"error":"offline"}' };
  const s1 = liveSession(V, N, quiet, 'Recht.md');
  await s1.ready;
  s1.text.insert(0, 'mein Absatz');
  await tick(400);
  s1.destroy();
  // No copy possible (offline, no right anywhere): everything stays, the status says so.
  mem.sync = { status: 403, body: '{"error":"sync_refused","close":4403}' };
  let kept = false;
  const texts: string[] = [];
  const s2 = liveSession(V, N, { ...quiet, changed: (i) => { kept = i.kept === true; }, rescue: async (t) => { texts.push(t); return false; } }, 'Recht.md');
  await s2.ready;
  await tick(200);
  assert.deepEqual(texts, ['mein Absatz']);
  assert.equal(kept, true);
  assert.ok((mem.l.get(`out:${V}:${N}`)?.length ?? 0) > 0);
  s2.destroy();
  await tick(20);
  // Next open: the copy works now, then the note's store is cleared.
  const s3 = liveSession(V, N, { ...quiet, rescue: async () => true }, 'Recht.md');
  await s3.ready;
  await tick(200);
  assert.equal(mem.l.get(`out:${V}:${N}`)?.length ?? 0, 0);
  assert.equal(mem.e.has(`y:${V}:${N}`), false);
  s3.destroy();
});

test('M3: too large (413 / 4413) after offline edits: the text goes to a copy before the store is cleared', async () => {
  const { liveSession } = await import('../src/engine/native-link.js');
  const N = '3333333333333333';
  mem.sync = { status: 599, body: '{"error":"offline"}' };
  const s1 = liveSession(V, N, quiet, 'Gross.md');
  await s1.ready;
  s1.text.insert(0, 'OFFLINE-ABSATZ');
  await tick(400);
  s1.destroy();
  mem.sync = { status: 413, body: '{"error":"sync_refused","close":4413}' };
  const order: string[] = [];
  const s2 = liveSession(V, N, { ...quiet, rescue: async (t) => { order.push(`copy:${t}`); order.push(`outbox:${mem.l.get(`out:${V}:${N}`)?.length ?? 0}`); return true; } }, 'Gross.md');
  await s2.ready;
  await tick(200);
  assert.deepEqual(order, ['copy:OFFLINE-ABSATZ', 'outbox:1']);
  assert.equal(mem.l.get(`out:${V}:${N}`)?.length ?? 0, 0);
  s2.destroy();
});
