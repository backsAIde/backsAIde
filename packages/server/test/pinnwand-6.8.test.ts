import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Y from 'yjs';
import { applyCanvasToY, baseToAnsicht, canvasFromY, importJsonCanvas, parsePinnwand, serializePinnwand } from '@backsaide/core';
import { checkCanvasUpdate } from '../src/collab/kinds.js';
import type { Principal } from '../src/app/vaults.js';
import { FAST, TestPeer, boot, destroyPeers, until, type Booted } from './support/collab-boot.js';

after(() => destroyPeers());

/**
 * Pinnwand on the server (6.8): the live document of a `.pinnwand` file (maps per card and connection), the check of
 * every incoming change, writing back in the Pinnwand layout (and not at all without a change), writers without the
 * board editor, rights, renames that point file cards at the new path, the index and MCP `read_pinnwand`.
 */

const fixture = (name: string): string => readFileSync(join(import.meta.dirname, '..', '..', 'core', 'test', 'fixtures', 'canvas', name), 'utf8');
const SAMPLE = serializePinnwand(importJsonCanvas(fixture('jsoncanvas-sample.canvas')));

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
  const P = (userId: string): Principal => ({ userId, keyId: 'test', claude: false });
  return { v, bea, cleo, put, beaP: P(bea.userId), cleoP: P(b.owner.userId) };
}

const nodeMap = (d: Y.Doc, id: string): Y.Map<unknown> => d.getMap('nodes').get(id) as Y.Map<unknown>;
const stored = (b: Booted, v: string, id: string) => b.service.vaults.store(v).getById(id);

test('unit: the canvas update check takes real edits and refuses everything else', () => {
  const room = new Y.Doc();
  applyCanvasToY(room, parsePinnwand(SAMPLE), Y);
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(room));
  const edit = (f: (d: Y.Doc) => void): ReturnType<typeof checkCanvasUpdate> => {
    const d = new Y.Doc();
    Y.applyUpdate(d, Y.encodeStateAsUpdate(client));
    const sv = Y.encodeStateVector(d);
    f(d);
    return checkCanvasUpdate(Y.encodeStateAsUpdate(d, sv), room);
  };
  // Allowed: moving (a key set again continues its origin), a new card, a new field, deleting cards and edges.
  assert.equal(edit((d) => nodeMap(d, '8132d4d894c80022').set('f:x', 5)).ok, true, 'move');
  assert.equal(edit((d) => {
    const m = new Y.Map<unknown>();
    d.getMap('nodes').set('neu', m);
    m.set('o', ['id', 'art', 'text']);
    m.set('f:art', 'text');
    m.set('f:text', 'hallo');
    m.set('z', 10.5);
  }).ok, true, 'new card');
  assert.equal(edit((d) => nodeMap(d, '8132d4d894c80022').set('j:zusatz', JSON.stringify({ shape: 'pill', list: [1, null, true] }))).ok, true, 'unknown field');
  assert.equal(edit((d) => d.getMap('nodes').delete('8132d4d894c80022')).ok, true, 'delete');
  assert.equal(edit((d) => d.getMap('canvas').set('j:zusatz', JSON.stringify({ v: 1 }))).ok, true, 'top-level field');
  const refused: [string, (d: Y.Doc) => void][] = [
    ['other root', (d) => d.getMap('other').set('a', 1)],
    ['text root', (d) => d.getText('body').insert(0, 'x')],
    ['text in a card', (d) => nodeMap(d, '8132d4d894c80022').set('f:text', new Y.Text('x'))],
    ['map in a card', (d) => nodeMap(d, '8132d4d894c80022').set('f:x', new Y.Map())],
    ['array in a card', (d) => nodeMap(d, '8132d4d894c80022').set('f:x', new Y.Array())],
    ['value in nodes', (d) => d.getMap('nodes').set('x', 1)],
    ['map in canvas', (d) => d.getMap('canvas').set('f:x', new Y.Map())],
    ['bad key', (d) => nodeMap(d, '8132d4d894c80022').set('evil', 1)],
    ['bytes', (d) => nodeMap(d, '8132d4d894c80022').set('f:x', new Uint8Array([1, 2]))],
    ['object under f:', (d) => nodeMap(d, '8132d4d894c80022').set('f:x', { a: 1 })],
    ['j: not JSON', (d) => nodeMap(d, '8132d4d894c80022').set('j:x', '{kaputt')],
    ['j: a number', (d) => nodeMap(d, '8132d4d894c80022').set('j:x', 5)],
    ['j: JSON text of a number', (d) => nodeMap(d, '8132d4d894c80022').set('j:x', '5')],
    ['undefined', (d) => nodeMap(d, '8132d4d894c80022').set('f:x', undefined)],
    ['z text', (d) => nodeMap(d, '8132d4d894c80022').set('z', 'oben')],
    ['order not a list', (d) => nodeMap(d, '8132d4d894c80022').set('o', 'id')],
    ['too deep', (d) => nodeMap(d, '8132d4d894c80022').set('j:x', '['.repeat(40) + ']'.repeat(40))],
    ['huge id', (d) => d.getMap('nodes').set('x'.repeat(300), new Y.Map())],
    ['nested map in a new card', (d) => {
      const m = new Y.Map<unknown>();
      d.getMap('nodes').set('neu', m);
      m.set('f:inner', new Y.Map());
    }],
    ['a card map nested in a card map', (d) => {
      const outer = new Y.Map<unknown>();
      d.getMap('nodes').set('a', outer);
      const inner = new Y.Map<unknown>();
      outer.set('f:x', inner);
      inner.set('f:y', 1);
    }],
  ];
  for (const [what, f] of refused) assert.equal(edit(f).ok, false, what);
});

test('live Pinnwand: two people move cards at the same time; the file keeps the Pinnwand layout', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea, put } = await team(b);
    const id = await put('Plan.pinnwand', SAMPLE);
    const A = new TestPeer(b, b.owner, v, id);
    const B = new TestPeer(b, bea, v, id);
    assert.equal(await A.connect(), 101);
    assert.equal(await B.connect(), 101);
    assert.equal(serializePinnwand(canvasFromY(A.doc, Y)), SAMPLE);
    // Both at once: different cards, the same card (last writer wins), a new card and a deleted edge.
    nodeMap(A.doc, '8132d4d894c80022').set('f:x', -100);
    nodeMap(B.doc, '59e896bc8da20699').set('f:y', -999);
    nodeMap(A.doc, '0ba565e7f30e0652').set('f:breite', 111);
    nodeMap(B.doc, '0ba565e7f30e0652').set('f:breite', 222);
    B.doc.getMap('edges').delete('6fa11ab87f90b8af');
    await until(() => serializePinnwand(canvasFromY(A.doc, Y)) === serializePinnwand(canvasFromY(B.doc, Y)) && !serializePinnwand(canvasFromY(A.doc, Y)).includes('6fa11ab87f90b8af'), 3000, 'converge');
    const live = serializePinnwand(canvasFromY(A.doc, Y));
    await until(() => stored(b, v, id)?.content === live, 3000, 'written back');
    const c = JSON.parse(live) as { karten: { id: string; x: number; y: number; breite: number }[]; verbindungen: unknown[] };
    assert.equal(c.karten.find((n) => n.id === '8132d4d894c80022')?.x, -100);
    assert.equal(c.karten.find((n) => n.id === '59e896bc8da20699')?.y, -999);
    const w = c.karten.find((n) => n.id === '0ba565e7f30e0652')?.breite ?? 0;
    assert.ok([111, 222].includes(w));
    assert.equal(c.verbindungen.length, 0);
    // The Pinnwand layout: only the moved values differ.
    assert.equal(live, SAMPLE.replace('"x":-280,"y":-200', '"x":-100,"y":-200').replace('"y":-440,"breite":250', '"y":-999,"breite":250').replace('"breite":400,"hoehe":400', `"breite":${w},"hoehe":400`).replace(/ {2}"verbindungen": \[[^\]]*\]/, '  "verbindungen": []'));
    A.destroy();
    B.destroy();
  } finally {
    await b.close();
  }
});

test('live Pinnwand: opening and closing without a change never rewrites the file, also in another layout', async () => {
  const b = await boot(FAST);
  try {
    const { v, put } = await team(b);
    for (const [name, text] of [['Eigen.pinnwand', SAMPLE], ['Anders.pinnwand', JSON.stringify(JSON.parse(SAMPLE), null, 1)]] as const) {
      const id = await put(name, text);
      const rev = stored(b, v, id)?.rev;
      const A = new TestPeer(b, b.owner, v, id);
      assert.equal(await A.connect(), 101);
      await new Promise((r) => setTimeout(r, 300));
      A.destroy();
      await new Promise((r) => setTimeout(r, 400));
      const again = new TestPeer(b, b.owner, v, id);
      assert.equal(await again.connect(), 101);
      again.destroy();
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(stored(b, v, id)?.rev, rev, name);
      assert.equal(stored(b, v, id)?.content, text, name);
    }
  } finally {
    await b.close();
  }
});

test('live Pinnwand: a writer without the editor (REST) merges with what is being dragged', async () => {
  const b = await boot(FAST);
  try {
    const { v, put } = await team(b);
    const id = await put('Plan.pinnwand', SAMPLE);
    const A = new TestPeer(b, b.owner, v, id);
    assert.equal(await A.connect(), 101);
    nodeMap(A.doc, '8132d4d894c80022').set('f:x', 7);
    // REST writes the version of the file it read (the card at its old place) with another card moved.
    const base = stored(b, v, id);
    const viaRest = SAMPLE.replace('"x":40,"y":-440', '"x":41,"y":-440');
    assert.notEqual(viaRest, SAMPLE);
    const w = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.pinnwand', content: viaRest, baseRev: base?.rev });
    assert.equal(w.status, 200);
    await until(() => (nodeMap(A.doc, '59e896bc8da20699').get('f:x') as number) === 41, 3000, 'REST change in the editor');
    await until(() => {
      const t = stored(b, v, id)?.content ?? '';
      return t.includes('"x":7,') && t.includes('"x":41,');
    }, 3000, 'both in the file');
    A.destroy();
  } finally {
    await b.close();
  }
});

test('live Pinnwand: readers cannot change it, a broken file has no live document', async () => {
  const b = await boot(FAST);
  try {
    const { v, cleo, put } = await team(b);
    const id = await put('Plan.pinnwand', SAMPLE);
    const R = new TestPeer(b, cleo, v, id);
    assert.equal(await R.connect(), 101);
    assert.equal(R.hello?.role, 'reader');
    nodeMap(R.doc, '8132d4d894c80022').set('f:x', 1);
    assert.equal(await R.closed(), 4403);
    assert.equal(stored(b, v, id)?.content, SAMPLE);
    R.destroy();
    const broken = await put('Kaputt.pinnwand', '{"karten": [kaputt');
    const K = new TestPeer(b, b.owner, v, broken);
    assert.equal(await K.connect(), 422);
    K.destroy();
    // An attacker's update with a text root into a board room: refused (4400), nothing written.
    const E = new TestPeer(b, b.owner, v, id);
    assert.equal(await E.connect(), 101);
    E.doc.getText('body').insert(0, 'böse');
    assert.equal(await E.closed(), 4400);
    E.destroy();
    assert.equal(stored(b, v, id)?.content, SAMPLE);
  } finally {
    await b.close();
  }
});

test('Pinnwand: renaming a note points file cards at it; links of the board follow the reader\'s rights', async () => {
  const b = await boot(FAST);
  try {
    const { v, bea, put } = await team(b);
    await put('Projekt.md', 'Projekt');
    await put('Geheim/Gehalt.md', 'Gehalt 5000');
    const canvas = serializePinnwand(importJsonCanvas('{\n\t"nodes":[\n\t\t{"id":"a","type":"file","file":"Projekt.md","x":0,"y":0,"width":400,"height":400},\n\t\t{"id":"b","type":"file","file":"Geheim/Gehalt.md","x":500,"y":0,"width":400,"height":400},\n\t\t{"id":"c","type":"file","file":"Gibt es nicht.md","x":1000,"y":0,"width":400,"height":400},\n\t\t{"id":"t","type":"text","text":"Projekt.md [[Projekt]] #FF0000","x":0,"y":500,"width":200,"height":60,"color":"#FF0000"}\n\t],\n\t"edges":[]\n}'));
    const id = await put('Board.pinnwand', canvas);
    await b.service.vaults.setRule(v, bea.userId, { folder: 'Geheim' }, 'none');
    // The index: file cards are embeds; text cards and colours are not read as Markdown (no tag #FF0000).
    const tags = await b.call(b.owner, 'GET', `/v3/vaults/${v}/tags`);
    assert.ok(!JSON.stringify(tags.body).includes('FF0000'));
    const projekt = b.service.vaults.store(v).get('Projekt.md');
    const back = await b.call(b.owner, 'GET', `/v3/vaults/${v}/notes/${projekt?.id ?? ''}/backlinks`);
    assert.ok(JSON.stringify(back.body).includes('Board.pinnwand'));
    // For Bea the hidden note looks exactly like a missing file.
    const links = await b.call(bea, 'GET', `/v3/vaults/${v}/notes/${id}/links`);
    const list = (links.body.links ?? links.body.outgoing ?? []) as { status: string; path?: string; ref?: { raw: string } }[];
    // Three file cards and, since review 6.8c (R68C-1), the wiki link of the text card.
    assert.equal(list.length, 4);
    assert.equal(list.find((l) => JSON.stringify(l).includes("Projekt"))?.status, "resolved");
    const hidden = JSON.stringify(list.find((l) => JSON.stringify(l).includes('Gehalt')) ?? null);
    const missing = JSON.stringify(list.find((l) => JSON.stringify(l).includes('Gibt es nicht')) ?? null);
    assert.equal(hidden.replace('Geheim/Gehalt.md', 'X').replace(/Gehalt/g, 'X'), missing.replace('Gibt es nicht.md', 'X').replace(/Gibt es nicht/g, 'X'));
    assert.ok(!hidden.includes('"resolved"'));
    // Renaming the note changes the file field of its card; the text card's [[Projekt]] still resolves (unique name), so
    // it stays as written, and the plain text "Projekt.md" is no link.
    const moved = await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${projekt?.id ?? ''}/move`, { to: 'Archiv/Projekt.md', baseRev: projekt?.rev });
    assert.equal(moved.status, 200);
    assert.equal(stored(b, v, id)?.content, canvas.replace('"datei":"Projekt.md"', '"datei":"Archiv/Projekt.md"'));
  } finally {
    await b.close();
  }
});

test('MCP read_pinnwand: an outline with Claude\'s rules; missing, hidden and other files answer the same', async () => {
  const b = await boot(FAST);
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    await b.service.notes.write(null, own, 'Plan.pinnwand', SAMPLE, null);
    await b.service.notes.write(null, own, 'Privat/Geheim.pinnwand', SAMPLE, null);
    await b.service.notes.write(null, own, 'Notiz.md', 'x', null);
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    await b.service.vaults.setClaudeRule(claude.id, own, 'Privat', 'none');
    const C = { token: claude.token, device: '', userId: b.owner.userId };
    const call = async (args: Record<string, unknown>) => {
      const r = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_pinnwand', arguments: args } });
      const res = r.body.result as { isError?: boolean; content: { text: string }[] };
      return { error: res.isError === true, text: res.content.map((x) => x.text).join('\n') };
    };
    const ok = await call({ path: 'Plan.pinnwand' });
    assert.ok(!ok.error, ok.text);
    assert.match(ok.text, /5 cards, 1 connections/);
    assert.match(ok.text, /datei `8132d4d894c80022` at -280,-200 size 570×560 colour 6: readme\.md/);
    assert.match(ok.text, /_site\/logo\.svg → Learn more:/);
    const answers = await Promise.all(['Privat/Geheim.pinnwand', 'Fehlt.pinnwand', 'Notiz.md'].map((path) => call({ path })));
    for (const a of answers) assert.ok(a.error);
    assert.equal(new Set(answers.map((a) => a.text)).size, 1, 'hidden, missing and not a canvas look the same');
    const list = await b.call(C, 'POST', '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tool = ((list.body.result as { tools: { name: string; annotations?: { readOnlyHint?: boolean } }[] }).tools).find((t) => t.name === 'read_pinnwand');
    assert.equal(tool?.annotations?.readOnlyHint, true);
  } finally {
    await b.close();
  }
});

test('Ansicht: an .ansicht file runs by path like a base, gives the same rows as the .base it came from; no tags from its JSON', async () => {
  const b = await boot(FAST);
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    await b.service.notes.write(null, own, 'P/A.md', '---\nstatus: offen\n---\n', null);
    await b.service.notes.write(null, own, 'P/B.md', '---\nstatus: fertig\n---\n', null);
    const base = 'filters: file.inFolder("P")\nviews:\n  - type: table\n    name: Alle\n    order: [file.name, status]\n    sort:\n      - property: status\n        direction: DESC\n';
    const view = baseToAnsicht(base).replace('"Alle"', '"Alle #keintag"');
    await b.service.notes.write(null, own, 'Sicht.ansicht', view, null);
    await b.service.notes.write(null, own, 'Alt.base', base.replace('Alle', 'Alle #keintag'), null);
    const a = await b.call(b.owner, 'POST', `/v3/vaults/${own}/base`, { path: 'Sicht.ansicht' });
    const o = await b.call(b.owner, 'POST', `/v3/vaults/${own}/base`, { path: 'Alt.base' });
    assert.equal(a.status, 200);
    assert.equal(JSON.stringify((a.body as { rows: unknown }).rows), JSON.stringify((o.body as { rows: unknown }).rows));
    const inline = await b.call(b.owner, 'POST', `/v3/vaults/${own}/base`, { source: view });
    assert.equal(inline.status, 200);
    const missing = await b.call(b.owner, 'POST', `/v3/vaults/${own}/base`, { path: 'Fehlt.ansicht' });
    assert.equal(missing.status, 404);
    const bad = await b.call(b.owner, 'POST', `/v3/vaults/${own}/base`, { source: '{"format":"backsaide-ansicht","version":9}' });
    assert.equal(bad.status, 400);
    // The JSON of an Ansicht is not read as Markdown: "#keintag" in it is no tag (in the old .base it still is).
    const meta = async (path: string) => (await b.call(b.owner, 'GET', `/v3/vaults/${own}/notes/${b.service.vaults.store(own).get(path)?.id ?? ''}/meta`)).body;
    assert.ok(!JSON.stringify(await meta('Sicht.ansicht')).includes('keintag'));
    assert.ok(JSON.stringify(await meta('Alt.base')).includes('keintag'));
  } finally {
    await b.close();
  }
});
