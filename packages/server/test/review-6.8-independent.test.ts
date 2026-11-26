import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { CANVAS_LIMITS, applyCanvasToY, canonicalPinnwand, emptyPinnwand, parsePinnwand, serializePinnwand } from '@backsaide/core';
import { canvasKind, checkCanvasUpdate } from '../src/collab/kinds.js';
import { FAST, TestPeer, boot, destroyPeers, until, type Booted, type Client } from './support/collab-boot.js';

after(() => destroyPeers());

/**
 * Independent review of 6.8 (server). Tests named "R68-n" reproduce a finding and FAIL on the 6.8 candidate; tests
 * named "control" check that an attack is blocked and pass.
 */

const BOARD = serializePinnwand({
  ...emptyPinnwand(),
  nodes: [
    { id: 'a', fields: [['id', 'a'], ['art', 'text'], ['text', 'Alpha'], ['x', 0], ['y', 0], ['breite', 200], ['hoehe', 60]] },
    { id: 'b', fields: [['id', 'b'], ['art', 'text'], ['text', 'Beta'], ['x', 300], ['y', 0], ['breite', 200], ['hoehe', 60]] },
  ],
  edges: [{ id: 'e', fields: [['id', 'e'], ['von', 'a'], ['nach', 'b']] }],
});

async function team(b: Booted) {
  const bea = await b.member('Bea');
  const cleo = await b.member('Cleo');
  const v = (await b.service.vaults.create('Team', 'shared', b.owner.userId)).id;
  await b.service.vaults.setMember(v, bea.userId, 'editor');
  await b.service.vaults.setMember(v, cleo.userId, 'reader');
  const put = async (path: string, content: string): Promise<string> => {
    const r = await b.service.notes.write(null, v, path, content, null);
    assert.ok(r.ok);
    return r.note.id;
  };
  return { v, bea, cleo, put };
}

const stored = (b: Booted, v: string, id: string) => b.service.vaults.store(v).getById(id);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A writer's live edit; resolves with the stored text once the room wrote it back (or after 1.5 s). */
async function liveEdit(b: Booted, who: Client, v: string, id: string, edit: (d: Y.Doc) => void): Promise<string> {
  const rev = stored(b, v, id)?.rev;
  const P = new TestPeer(b, who, v, id);
  assert.equal(await P.connect(), 101);
  edit(P.doc);
  await until(() => stored(b, v, id)?.rev !== rev, 1500, 'written back').catch(() => undefined);
  P.destroy();
  await sleep(150);
  return stored(b, v, id)?.content ?? '';
}

// ---------------------------------------------------------------- R68-3: the update check does not keep the board valid

test('R68-3a: a writer\'s top-level field named like a list ("karten") is accepted and the stored board loses its cards', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea, put } = await team(b);
    const id = await put('Plan.pinnwand', BOARD);
    const text = await liveEdit(b, bea, v, id, (d) => d.getMap('canvas').set('f:karten', 'weg'));
    assert.notEqual(canonicalPinnwand(text), null, `stored board is no valid Pinnwand any more:\n${text}`);
    assert.equal(parsePinnwand(text).nodes.length, 2);
  } finally {
    await b.close();
  }
});

test('R68-3b: a writer can change "format" over the live document and the board stops being a board', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea, put } = await team(b);
    const id = await put('Plan.pinnwand', BOARD);
    const text = await liveEdit(b, bea, v, id, (d) => d.getMap('canvas').set('f:format', 'kaputt'));
    assert.notEqual(canonicalPinnwand(text), null, 'the check accepted an update whose result is no valid Pinnwand');
  } finally {
    await b.close();
  }
});

test('R68-3c: more fields per card than the format allows (64) are accepted live and written', () => {
  const room = new Y.Doc();
  applyCanvasToY(room, parsePinnwand(BOARD), Y);
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(room));
  const sv = Y.encodeStateVector(client);
  const m = client.getMap('nodes').get('a') as Y.Map<unknown>;
  client.transact(() => {
    for (let i = 0; i < CANVAS_LIMITS.fields + 10; i++) m.set(`f:feld${i}`, i);
  });
  const update = Y.encodeStateAsUpdate(client, sv);
  const check = checkCanvasUpdate(update, room);
  Y.applyUpdate(room, update);
  const after = canvasKind.serialize(room);
  assert.ok(!check.ok || canonicalPinnwand(after) !== null, 'accepted an update that makes the board invalid');
});

// ---------------------------------------------------------------- R68-5: lone surrogate, rewrite without a change

test('R68-5 (server): a board with a lone surrogate escape is rewritten (U+FFFD) by merely opening it twice', async () => {
  const b = await boot(FAST);
  try {
    const { v, put } = await team(b);
    const text = BOARD.replace('"Alpha"', '"Alpha \\ud83d"');
    const id = await put('Halb.pinnwand', text);
    const rev = stored(b, v, id)?.rev;
    for (let round = 0; round < 2; round++) {
      const A = new TestPeer(b, b.owner, v, id);
      assert.equal(await A.connect(), 101);
      await sleep(300);
      A.destroy();
      await sleep(500);
    }
    assert.equal(stored(b, v, id)?.content, text, 'the file changed without anybody changing it');
    assert.equal(stored(b, v, id)?.rev, rev);
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------- R68-6: per-update cost on large boards

test('R68-6: the live size check does not serialise the whole board for every incoming update', () => {
  const doc = emptyPinnwand();
  for (let i = 0; i < 10_000; i++) doc.nodes.push({ id: `n${i}`, fields: [['id', `n${i}`], ['art', 'text'], ['text', `Karte ${i} mit etwas Text`], ['x', i], ['y', i], ['breite', 250], ['hoehe', 60]] });
  const text = serializePinnwand(doc);
  assert.ok(text.length < CANVAS_LIMITS.chars);
  const room = new Y.Doc();
  applyCanvasToY(room, parsePinnwand(text), Y);
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(room));
  const sv = Y.encodeStateVector(client);
  (client.getMap('nodes').get('n5') as Y.Map<unknown>).set('f:x', 77);
  const u = Y.encodeStateAsUpdate(client, sv);
  // What Room.handle does per update of a writer: two checks and the size of the document.
  const t = performance.now();
  for (let i = 0; i < 10; i++) {
    canvasKind.check(u, room);
    canvasKind.check(u, room);
    canvasKind.size(room);
  }
  const per = (performance.now() - t) / 10;
  assert.ok(per < 20, `one dragged card costs ${per.toFixed(0)} ms of server time per update on a ${text.length}-char board`);
});

// ---------------------------------------------------------------- R68-7: JSON-syntax .base files

test('R68-7: a .base file in JSON syntax (valid YAML, ran in 6.7) still runs by path', async () => {
  const b = await boot(FAST);
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    await b.service.notes.write(null, own, 'A.md', '---\nstatus: x\n---\n', null);
    await b.service.notes.write(null, own, 'J.base', '{"views":[{"type":"table","name":"T","order":["file.name"]}]}', null);
    const r = await b.call(b.owner, 'POST', `/v3/vaults/${own}/base`, { path: 'J.base' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------- controls

test('control: readers cannot delete cards or edges, nor add a field, on a live board', async () => {
  const b = await boot(FAST);
  try {
    const { v, cleo, put } = await team(b);
    const id = await put('Plan.pinnwand', BOARD);
    for (const edit of [(d: Y.Doc) => d.getMap('nodes').delete('a'), (d: Y.Doc) => d.getMap('edges').delete('e'), (d: Y.Doc) => (d.getMap('nodes').get('b') as Y.Map<unknown>).set('f:neu', 1)]) {
      const R = new TestPeer(b, cleo, v, id);
      assert.equal(await R.connect(), 101);
      edit(R.doc);
      assert.equal(await R.closed(), 4403);
      R.destroy();
    }
    await sleep(200);
    assert.equal(stored(b, v, id)?.content, BOARD);
  } finally {
    await b.close();
  }
});

test('control: the update check refuses text, XML, binary, nested types and other roots in a board', () => {
  const room = new Y.Doc();
  applyCanvasToY(room, parsePinnwand(BOARD), Y);
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(room));
  const edit = (f: (d: Y.Doc) => void): boolean => {
    const d = new Y.Doc();
    Y.applyUpdate(d, Y.encodeStateAsUpdate(client));
    const sv = Y.encodeStateVector(d);
    f(d);
    return checkCanvasUpdate(Y.encodeStateAsUpdate(d, sv), room).ok;
  };
  const card = (d: Y.Doc): Y.Map<unknown> => d.getMap('nodes').get('a') as Y.Map<unknown>;
  assert.equal(edit((d) => card(d).set('f:x', 1)), true);
  assert.equal(edit((d) => d.getXmlFragment('nodes2').insert(0, [new Y.XmlText('x')])), false);
  assert.equal(edit((d) => card(d).set('f:x', new Y.XmlText('x'))), false);
  assert.equal(edit((d) => card(d).set('f:x', new Y.Doc())), false);
  assert.equal(edit((d) => card(d).set('j:x', JSON.stringify({ a: { b: { c: 1 } }, l: ['1'] }))), true);
  assert.equal(edit((d) => card(d).set('j:x', 'null')), false);
  assert.equal(edit((d) => card(d).set('o', ['id', 5])), false);
  assert.equal(edit((d) => card(d).set('f:' + 'k'.repeat(300), 1)), false);
  assert.equal(edit((d) => d.getMap('canvas').set('z', 1)), false);
  assert.equal(edit((d) => d.getArray('edges2').insert(0, [1])), false);
  assert.equal(edit((d) => d.getMap('nodes').set('n', new Y.Array())), false);
});

test('control: MCP read_pinnwand names a hidden file card only by the path written in the board, never its content', async () => {
  const b = await boot(FAST);
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    await b.service.notes.write(null, own, 'Privat/Geheim.md', 'GEHEIMER INHALT 4711', null);
    const board = serializePinnwand({ ...emptyPinnwand(), nodes: [{ id: 'f', fields: [['id', 'f'], ['art', 'datei'], ['datei', 'Privat/Geheim.md'], ['x', 0], ['y', 0], ['breite', 1], ['hoehe', 1]] }] });
    await b.service.notes.write(null, own, 'Board.pinnwand', board, null);
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    await b.service.vaults.setClaudeRule(claude.id, own, 'Privat', 'none');
    const C = { token: claude.token, device: '', userId: b.owner.userId };
    const r = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_pinnwand', arguments: { path: 'Board.pinnwand' } } });
    const s = JSON.stringify(r.body);
    assert.ok(!s.includes('4711'));
    assert.ok(!s.includes('GEHEIMER'));
  } finally {
    await b.close();
  }
});

test('control: a .pinnwand that is no valid board has no live document (422), also for a writer', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea, put } = await team(b);
    for (const text of ['{"format":"backsaide-pinnwand","version":2,"karten":[]}', '{"format":"backsaide-pinnwand","version":1,"karten":[{"id":"a"},{"id":"a"}]}', '[]']) {
      const id = await put(`K${text.length}.pinnwand`, text);
      const P = new TestPeer(b, bea, v, id);
      assert.equal(await P.connect(), 422);
      P.destroy();
    }
  } finally {
    await b.close();
  }
});
