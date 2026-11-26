import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rewriteLinks } from '../src/export.js';

const H = 'a'.repeat(64);
const names = new Map([[H, 'Bild.png']]);

test('R68B-6: links of the hand-over file are rewritten in one pass (runs of "[" and of "](bsa:" stay fast)', () => {
  for (const text of ['['.repeat(200_000), `${'[x'.repeat(100_000)}](bsa:${H})`, `](bsa:${'b'.repeat(64)})`.repeat(20_000)]) {
    const t0 = Date.now();
    rewriteLinks('a.md', text, names);
    assert.ok(Date.now() - t0 < 1000);
  }
});

test('R68B-6: the scanner gives the same links as before', () => {
  assert.equal(rewriteLinks('a.md', `![x](bsa:${H})`, names), '![x](<Anhänge/Bild.png>)');
  assert.equal(rewriteLinks('O/b.md', `Siehe [Plan](bsa:${H}).`, names), 'Siehe [Plan](<../Anhänge/Bild.png>).');
  assert.equal(rewriteLinks('a.md', `[a[b](bsa:${H})`, names), '[a[b](<Anhänge/Bild.png>)');
  assert.equal(rewriteLinks('a.md', `[a] [b](bsa:${H}) [c](bsa:${'c'.repeat(64)})`, names), `[a] [b](<Anhänge/Bild.png>) [c](bsa:${'c'.repeat(64)})`);
  assert.equal(rewriteLinks('a.md', `x](bsa:${H})`, names), `x](bsa:${H})`);
  assert.equal(rewriteLinks('a.md', `[1](bsa:${H})[2](bsa:${H})`, names), '[1](<Anhänge/Bild.png>)[2](<Anhänge/Bild.png>)');
});

// Observation of review 6.8b: two accounts that stop reading could hold both server-wide slots for the full 10 minutes.
test('R68B observation: an export whose client stops reading ends after the idle limit and frees its slot', async () => {
  const { streamExport } = await import('../src/export.js');
  const { EXPORT_LIMITS, claimExport } = await import('../src/umzug/stream.js');
  const files = [{ hash: H, name: 'x.bin', size: 4 }];
  const service = {
    notes: { list: () => [] },
    vaults: { filesOf: () => files, fileHome: () => '', can: () => true, notesUsingFile: () => [] },
    files: { get: async () => ({ data: new Uint8Array(4) }) },
    devices: { serverId: 's' },
  };
  const stalled = { destroyed: false, writableNeedDrain: true, writeHead: () => stalled, write: () => false, once: () => stalled, on: () => stalled, end: () => undefined, destroy: () => undefined };
  const keep = EXPORT_LIMITS.idleMs;
  EXPORT_LIMITS.idleMs = 50;
  try {
    const run = streamExport(service as never, stalled as never, 'v', null);
    const p = { userId: 'idle-user', keyId: 'k', claude: false };
    const second = streamExport(service as never, stalled as never, 'v', p as never);
    await Promise.race([Promise.all([run, second]), new Promise((r) => setTimeout(r, 2000))]);
    const slot = claimExport('idle-user');
    assert.ok(slot, 'the slot of the stalled export is free after the idle limit');
    slot();
  } finally {
    EXPORT_LIMITS.idleMs = keep;
  }
});

// Found while checking the app e2e test (6.8 merge): a client that keeps old values (undo history) and sends its state
// since the server's (the app's HTTP rounds) merges a card's earlier values of one field into one item with several values.
test('6.8 app path: a field item with several values (earlier values kept for undo, merged by Yjs) passes the live check', async () => {
  const Y = await import('yjs');
  const { applyCanvasToY, parsePinnwand } = await import('@backsaide/core');
  const { checkCanvasUpdate } = await import('../src/collab/kinds.js');
  const room = new Y.Doc();
  applyCanvasToY(room, parsePinnwand('{"format":"backsaide-pinnwand","version":1,"karten":[{"id":"a1","art":"text","text":"x","x":0,"y":0,"breite":240,"hoehe":120}],"verbindungen":[]}\n'), Y);
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(room));
  const sv = Y.encodeStateVector(room);
  const card = client.getMap('nodes').get('a1') as import('yjs').Map<unknown>;
  const undo = new Y.UndoManager([client.getMap('nodes')], { captureTimeout: 0 });
  for (let i = 1; i <= 6; i++) client.transact(() => card.set('f:y', i * 20), undo);
  const update = Y.encodeStateAsUpdate(client, sv);
  const multi = Y.decodeUpdate(update).structs.some((s) => s instanceof Y.Item && s.content instanceof Y.ContentAny && s.content.arr.length > 1);
  assert.ok(multi, 'the update holds a merged item (else this test proves nothing)');
  const r = checkCanvasUpdate(update, room);
  assert.equal(r.ok, true, JSON.stringify(r));
  // Every value still counts: a bad one in such an item is refused.
  const bad = new Y.Doc();
  Y.applyUpdate(bad, Y.encodeStateAsUpdate(room));
  const card2 = bad.getMap('nodes').get('a1') as import('yjs').Map<unknown>;
  const undo2 = new Y.UndoManager([bad.getMap('nodes')], { captureTimeout: 0 });
  bad.transact(() => card2.set('f:y', { no: 'object' }), undo2);
  bad.transact(() => card2.set('f:y', 5), undo2);
  bad.transact(() => card2.set('f:y', 6), undo2);
  assert.equal(checkCanvasUpdate(Y.encodeStateAsUpdate(bad, sv), room).ok, false);
});
