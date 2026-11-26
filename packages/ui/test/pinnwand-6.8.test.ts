import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { EMPTY_PINNWAND, applyCanvasToY, canvasFromY, parsePinnwand, serializePinnwand, type YModule } from '@backsaide/core';
import { BoardModel, color } from '../src/pinnwand/model.js';
import { align, arrowHead, bounds, edgePath, facing, snapGrid, snapObjects } from '../src/pinnwand/geometry.js';
import { wrapText } from '../src/pinnwand/export.js';
import { cleanFileName } from '../src/download.js';
import { renderMarkdown } from '../src/engine/render.js';

/** The Pinnwand in the page (6.8): model on the live document, undo per person, geometry, export text, embeds. */

const Ym = Y as unknown as YModule;
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function pair(): { a: BoardModel; b: BoardModel; sync(): void } {
  const da = new Y.Doc();
  applyCanvasToY(da, parsePinnwand(EMPTY_PINNWAND), Ym);
  const db = new Y.Doc();
  Y.applyUpdate(db, Y.encodeStateAsUpdate(da));
  da.on('update', (u: Uint8Array, o: unknown) => o !== 'remote' && Y.applyUpdate(db, u, 'remote'));
  db.on('update', (u: Uint8Array, o: unknown) => o !== 'remote' && Y.applyUpdate(da, u, 'remote'));
  return { a: new BoardModel(Ym, da), b: new BoardModel(Ym, db), sync: () => undefined };
}

test('model: cards and connections are written in the Pinnwand format, in the canonical field order', async () => {
  const { a } = pair();
  const t1 = a.addCard({ art: 'text', text: 'Hallo', x: 0, y: 0, breite: 200, hoehe: 60 });
  const g = a.addCard({ art: 'gruppe', titel: 'G', x: -20, y: -20, breite: 400, hoehe: 300 });
  const t2 = a.addCard({ art: 'datei', datei: 'Notiz.md', x: 300, y: 0, breite: 400, hoehe: 400 });
  a.addEdge({ von: t1, vonSeite: 'rechts', nach: t2, nachSeite: 'links', beschriftung: 'zu' });
  a.updateCard(t1, { farbe: '3' });
  await tick();
  const text = serializePinnwand(canvasFromY(a.doc, Ym));
  const c = parsePinnwand(text);
  // The group is below everything (first in the file), the others on top in the order they came.
  assert.deepEqual(c.nodes.map((n) => n.id), [g, t1, t2]);
  assert.match(text, new RegExp(`\\{"id":"${t1}","art":"text","text":"Hallo","x":0,"y":0,"breite":200,"hoehe":60,"farbe":"3"\\}`));
  assert.match(text, /"von":"[0-9a-f]{16}","vonSeite":"rechts","nach":"[0-9a-f]{16}","nachSeite":"links","beschriftung":"zu"/);
  assert.equal(a.cards.length, 3);
  assert.equal(a.edges.length, 1);
  // Removing a card removes its connections.
  a.removeCards([t2]);
  await tick();
  assert.equal(a.edges.length, 0);
});

test('model: two people at once converge; undo takes back only one\'s own change', async () => {
  const { a, b } = pair();
  const id = a.addCard({ art: 'text', text: 'x', x: 0, y: 0, breite: 100, hoehe: 50 });
  a.undo.stopCapturing();
  await tick();
  b.updateCard(id, { y: 200 });
  a.updateCard(id, { x: 100 });
  await tick();
  assert.deepEqual([a.byId.get(id)?.x, a.byId.get(id)?.y], [100, 200]);
  assert.deepEqual([b.byId.get(id)?.x, b.byId.get(id)?.y], [100, 200]);
  a.undo.undo();
  await tick();
  assert.deepEqual([a.byId.get(id)?.x, a.byId.get(id)?.y], [0, 200], 'A undoes its move, B\'s move stays');
  assert.deepEqual([b.byId.get(id)?.x, b.byId.get(id)?.y], [0, 200]);
  a.undo.redo();
  await tick();
  assert.equal(b.byId.get(id)?.x, 100);
});

test('model: unchanged cards keep their object (cheap redraws), colours only from the allowed set', async () => {
  const { a } = pair();
  const one = a.addCard({ art: 'text', text: '1', x: 0, y: 0, breite: 100, hoehe: 50 });
  const two = a.addCard({ art: 'text', text: '2', x: 0, y: 0, breite: 100, hoehe: 50 });
  await tick();
  const before = a.byId.get(one);
  a.updateCard(two, { x: 5 });
  await tick();
  assert.equal(a.byId.get(one), before);
  for (const ok of ['1', '6', '#abc', '#A1B2C3']) assert.equal(color(ok), ok);
  for (const bad of ['7', 'red', '#12', 'url(x)', '#1234567', ';background:red']) assert.equal(color(bad), null);
});

test('geometry: grid and object snapping, alignment, distribution, sides and arrows', () => {
  assert.equal(snapGrid(29), 20);
  assert.equal(snapGrid(31), 40);
  assert.deepEqual(snapObjects({ x: 103, y: 50, w: 100, h: 40 }, [{ x: 100, y: 300, w: 80, h: 80 }], 1), { dx: -3, dy: 0 });
  const cards = [
    { id: 'a', x: 0, y: 0, w: 100, h: 50 },
    { id: 'b', x: 300, y: 40, w: 50, h: 50 },
    { id: 'c', x: 120, y: 80, w: 100, h: 20 },
  ].map((c) => ({ ...c, art: 'text', farbe: null, text: '', datei: '', abschnitt: '', url: '', titel: '', hintergrund: '', hintergrundStil: '', z: 0 }));
  assert.deepEqual([...align(cards, 'left')].map(([id, p]) => [id, p.x]), [['b', 0], ['c', 0]]);
  assert.deepEqual([...align(cards, 'top')].map(([id, p]) => [id, p.y]), [['b', 0], ['c', 0]]);
  const spread = align(cards, 'hspace');
  assert.equal(spread.get('c')?.x, 150);
  assert.deepEqual(bounds(cards), { x: 0, y: 0, w: 350, h: 100 });
  assert.equal(facing({ x: 0, y: 0, w: 100, h: 100 }, { x: 500, y: 50 }), 'rechts');
  assert.equal(facing({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: -300 }), 'oben');
  const p = edgePath({ vonSeite: null, nachSeite: null }, { x: 0, y: 0, w: 100, h: 100 }, { x: 400, y: 0, w: 100, h: 100 });
  assert.equal(p.fromSide, 'rechts');
  assert.equal(p.toSide, 'links');
  assert.match(p.d, /^M100,50 C/);
  assert.equal(arrowHead({ x: 400, y: 50 }, 'links'), '400,50 388,44 388,56');
});

test('export: Markdown becomes plain wrapped text for pictures; file names stay names', () => {
  assert.deepEqual(wrapText('# Titel\n\nEin **fetter** [[Link|Text]] und [x](https://a)', 120, 10), ['Titel', '', 'Ein fetter Text', 'und x']);
  assert.equal(wrapText('a '.repeat(500), 50, 3).length, 3);
  assert.equal(cleanFileName('../../etc/passwd'), 'passwd');
  assert.equal(cleanFileName('...versteckt'), 'versteckt');
  assert.equal(cleanFileName('Plan: <neu>?.png'), 'Plan neu .png');
  assert.equal(cleanFileName(''), 'Export');
});

test('render: ![[x.pinnwand]] becomes an escaped placeholder only at the top level', () => {
  const ctx = { resolve: (t: string) => (t === 'Plan.pinnwand' ? 'Ordner/Plan "x".pinnwand' : null), fileUrl: () => '', fileByName: () => null, noteText: () => null, bases: true, self: 'a.md' };
  const html = renderMarkdown('![[Plan.pinnwand]]\n\n![[Fehlt.pinnwand]]', ctx);
  assert.match(html, /<div class="base-embed" data-kind="pinnwand" data-path="Ordner\/Plan &quot;x&quot;\.pinnwand">/);
  assert.match(html, /class="internal unresolved"[^>]*>Fehlt\.pinnwand/);
  assert.ok(!renderMarkdown('![[Plan.pinnwand]]', { ...ctx, bases: false }).includes('base-embed'));
});
