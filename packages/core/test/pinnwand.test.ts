import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as Y from 'yjs';
import {
  CanvasError, EMPTY_PINNWAND, applyCanvasToY, canonicalPinnwand, canvasFromY, canvasOutline, exportJsonCanvas, fieldOf, fileRefs, importJsonCanvas, isPinnwandText,
  NOTE_FILE, jsonCanvasMeta, parsePinnwand, pinnwandMeta, renameFileRefs, serializePinnwand, type CanvasDoc,
} from '../src/index.js';

const dir = join(import.meta.dirname, 'fixtures', 'canvas');
const files = readdirSync(dir).filter((f) => f.endsWith('.canvas'));
const read = (f: string): string => readFileSync(join(dir, f), 'utf8');

type Obj = Record<string, unknown>;
const SIDE: Obj = { top: 'oben', right: 'rechts', bottom: 'unten', left: 'links' };
const END: Obj = { none: 'keins', arrow: 'pfeil' };
const ART: Obj = { text: 'text', file: 'datei', link: 'link', group: 'gruppe' };
const fields = (d: CanvasDoc, list: 'nodes' | 'edges', id: string): Obj => Object.fromEntries(d[list].find((x) => x.id === id)?.fields ?? []);

test('Obsidian canvases: the import keeps every card, connection, group, colour, label, text and position', () => {
  assert.ok(files.length >= 7);
  for (const f of files) {
    const src = JSON.parse(read(f)) as { nodes: Obj[]; edges: Obj[] };
    const pin = importJsonCanvas(read(f));
    assert.equal(pin.nodes.length, src.nodes.length, f);
    assert.equal(pin.edges.length, src.edges.length, f);
    // Same order (z-order).
    assert.deepEqual(pin.nodes.map((n) => n.id), src.nodes.map((n) => n.id), f);
    for (const n of src.nodes) {
      const p = fields(pin, 'nodes', n.id as string);
      assert.equal(p.art, ART[n.type as string], `${f} ${String(n.id)} type`);
      for (const [a, b] of [['x', 'x'], ['y', 'y'], ['width', 'breite'], ['height', 'hoehe'], ['color', 'farbe'], ['text', 'text'], ['file', 'datei'], ['url', 'url'], ['label', 'titel'], ['subpath', 'abschnitt']] as const) {
        assert.deepEqual(p[b], n[a], `${f} ${String(n.id)} ${a}`);
      }
    }
    for (const e of src.edges) {
      const p = fields(pin, 'edges', e.id as string);
      assert.equal(p.von, e.fromNode);
      assert.equal(p.nach, e.toNode);
      assert.equal(p.vonSeite, e.fromSide === undefined ? undefined : SIDE[e.fromSide as string]);
      assert.equal(p.nachSeite, e.toSide === undefined ? undefined : SIDE[e.toSide as string]);
      assert.equal(p.vonEnde, e.fromEnd === undefined ? undefined : END[e.fromEnd as string]);
      assert.equal(p.nachEnde, e.toEnd === undefined ? undefined : END[e.toEnd as string]);
      assert.equal(p.farbe, e.color);
      assert.equal(p.beschriftung, e.label);
    }
    // Exporting gives the same JSON back.
    assert.deepEqual(JSON.parse(exportJsonCanvas(pin)), JSON.parse(read(f)), f);
  }
});

test('a canvas written by Obsidian comes back byte for byte through import and export', () => {
  const t = read('jsoncanvas-sample.canvas');
  assert.equal(exportJsonCanvas(importJsonCanvas(t)), t);
});

test('the Pinnwand format: own field names, version, fixed layout, lossless round trip', () => {
  for (const f of files) {
    const text = serializePinnwand(importJsonCanvas(read(f)));
    assert.match(text, /^\{\n {2}"format": "backsaide-pinnwand",\n {2}"version": 1,\n {2}"karten": \[/);
    assert.ok(!/"(nodes|edges|fromNode|toNode|width|height)"/.test(text.replace(/"zusatz":\{[^}]*\}/g, '')), f);
    assert.ok(isPinnwandText(text));
    assert.equal(serializePinnwand(parsePinnwand(text)), text, f);
    // Through a Yjs document and the wire.
    const doc = new Y.Doc();
    applyCanvasToY(doc, parsePinnwand(text), Y);
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    assert.equal(serializePinnwand(canvasFromY(other, Y)), text, f);
    let changes = 0;
    other.on('update', () => changes++);
    applyCanvasToY(other, parsePinnwand(text), Y);
    assert.equal(changes, 0, f);
  }
  assert.equal(canonicalPinnwand(EMPTY_PINNWAND), EMPTY_PINNWAND);
  assert.equal(EMPTY_PINNWAND, '{\n  "format": "backsaide-pinnwand",\n  "version": 1,\n  "karten": [],\n  "verbindungen": []\n}\n');
});

test('unknown fields (plugins, values the spec does not name, a later version) survive import, edits and export', () => {
  const src = '{"nodes":[{"id":"a","type":"text","text":"x","x":0,"y":0,"width":10,"height":10,"styleAttributes":{"shape":"pill"},"color":"#ff0000"},{"id":"b","type":"zeichnung","x":1,"y":1,"width":1,"height":1}],"edges":[{"id":"e","fromNode":"a","toNode":"b","fromSide":"mitte","pluginData":true}],"metadata":{"version":"1.0-1.0"}}';
  const pin = importJsonCanvas(src);
  assert.deepEqual(fields(pin, 'nodes', 'a').zusatz, { styleAttributes: { shape: 'pill' } });
  assert.deepEqual(fields(pin, 'nodes', 'b').zusatz, { type: 'zeichnung' });
  assert.deepEqual(fields(pin, 'edges', 'e').zusatz, { fromSide: 'mitte', pluginData: true });
  const text = serializePinnwand(pin);
  const doc = new Y.Doc();
  applyCanvasToY(doc, parsePinnwand(text), Y);
  (doc.getMap('nodes').get('a') as Y.Map<unknown>).set('f:x', 40);
  const after = canvasFromY(doc, Y);
  assert.deepEqual(JSON.parse(exportJsonCanvas(after)), { ...(JSON.parse(src) as Obj), nodes: (JSON.parse(src) as { nodes: Obj[] }).nodes.map((n) => (n.id === 'a' ? { ...n, x: 40 } : n)) });
  // A later version's field keeps its name in the Pinnwand and in the export.
  const later = parsePinnwand(text.replace('"art":"text"', '"art":"text","neuesFeld":7'));
  assert.equal(fieldOf(later.nodes[0] ?? { id: '', fields: [] }, 'neuesFeld'), 7);
  assert.match(exportJsonCanvas(later), /"neuesFeld":7/);
});

test('invalid files are refused with a reason; a JSON Canvas is no Pinnwand and the other way round', () => {
  const bad: [string, string][] = [
    ['[]', 'not an object'],
    ['{"karten":[]}', 'not a Pinnwand'],
    ['{"format":"backsaide-pinnwand","version":2,"karten":[]}', 'unknown version'],
    ['{"format":"backsaide-pinnwand","version":1,"karten":{}}', 'karten is not a list'],
    ['{"format":"backsaide-pinnwand","version":1,"karten":[{"art":"text"}]}', 'card without a valid id'],
    ['{"format":"backsaide-pinnwand","version":1,"karten":[{"id":"a"},{"id":"a"}]}', 'duplicate id in karten'],
    ['{"format":"backsaide-pinnwand","version":1,"nodes":[]}', 'reserved key nodes'],
    ['{kaputt', 'not JSON'],
    [`{"format":"backsaide-pinnwand","version":1,"karten":[{"id":"a","x":${'['.repeat(30)}${']'.repeat(30)}}]}`, 'value nested too deeply'],
  ];
  for (const [t, why] of bad) assert.throws(() => parsePinnwand(t), (e: unknown) => e instanceof CanvasError && e.reason === why, t);
  assert.throws(() => parsePinnwand(read('jsoncanvas-sample.canvas')), CanvasError);
  assert.throws(() => importJsonCanvas(EMPTY_PINNWAND), CanvasError);
  assert.throws(() => importJsonCanvas('{"nodes":[1]}'), CanvasError);
  assert.equal(importJsonCanvas('').nodes.length, 0);
});

test('__proto__ and other odd keys are plain data', () => {
  const pin = importJsonCanvas('{"nodes":[{"id":"a","__proto__":{"polluted":1},"constructor":"x"}],"__proto__":5}');
  const text = serializePinnwand(pin);
  assert.equal(serializePinnwand(parsePinnwand(text)), text);
  const doc = new Y.Doc();
  applyCanvasToY(doc, parsePinnwand(text), Y);
  assert.equal(serializePinnwand(canvasFromY(doc, Y)), text);
  assert.equal(({} as Obj).polluted, undefined);
  assert.deepEqual(JSON.parse(exportJsonCanvas(pin)), JSON.parse('{"nodes":[{"id":"a","__proto__":{"polluted":1},"constructor":"x"}],"__proto__":5}'));
});

test('Yjs: two people moving cards at the same time converge', () => {
  const a = new Y.Doc();
  applyCanvasToY(a, importJsonCanvas(read('jsoncanvas-sample.canvas')), Y);
  const b = new Y.Doc();
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const node = (d: Y.Doc, id: string): Y.Map<unknown> => d.getMap('nodes').get(id) as Y.Map<unknown>;
  a.transact(() => {
    node(a, '8132d4d894c80022').set('f:x', 100);
    node(a, '0ba565e7f30e0652').set('f:y', 1);
    const m = new Y.Map<unknown>();
    a.getMap('nodes').set('new1', m);
    m.set('o', ['id', 'art', 'x', 'y', 'breite', 'hoehe', 'text']);
    for (const [k, v] of [['art', 'text'], ['text', 'neu'], ['x', 0], ['y', 0], ['breite', 100], ['hoehe', 50]] as const) m.set(`f:${k}`, v);
    m.set('z', 99);
  });
  b.transact(() => {
    node(b, '59e896bc8da20699').set('f:y', -999);
    node(b, '0ba565e7f30e0652').set('f:y', 2);
    b.getMap('edges').delete('6fa11ab87f90b8af');
  });
  const ua = Y.encodeStateAsUpdate(a);
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  Y.applyUpdate(b, ua);
  const ta = serializePinnwand(canvasFromY(a, Y));
  assert.equal(ta, serializePinnwand(canvasFromY(b, Y)));
  const c = parsePinnwand(ta);
  assert.equal(fields(c, 'nodes', '8132d4d894c80022').x, 100);
  assert.equal(fields(c, 'nodes', '59e896bc8da20699').y, -999);
  assert.ok([1, 2].includes(fields(c, 'nodes', '0ba565e7f30e0652').y as number));
  assert.equal(c.edges.length, 0);
  assert.equal(c.nodes.at(-1)?.id, 'new1');
});

test('Yjs: applying a file moves z, adds and removes, and writes exactly that file', () => {
  const doc = new Y.Doc();
  const v = (ids: string[]): string => serializePinnwand({ ...parsePinnwand(EMPTY_PINNWAND), nodes: ids.map((id) => ({ id, fields: [['id', id], ['art', 'text']] })) });
  applyCanvasToY(doc, parsePinnwand(v(['a', 'b', 'c'])), Y);
  const before = (doc.getMap('nodes').get('a') as Y.Map<unknown>).get('z');
  applyCanvasToY(doc, parsePinnwand(v(['a', 'b', 'c', 'd'])), Y);
  assert.equal((doc.getMap('nodes').get('a') as Y.Map<unknown>).get('z'), before);
  for (const ids of [['a', 'x', 'b', 'c', 'd'], ['d', 'a', 'c']]) {
    applyCanvasToY(doc, parsePinnwand(v(ids)), Y);
    assert.equal(serializePinnwand(canvasFromY(doc, Y)), v(ids));
  }
});

test('index metadata: file cards of notes are embeds by exact path, attachment cards by name; text card links count, tags and colours do not', () => {
  const kiln = serializePinnwand(importJsonCanvas(read('kiln-Canvas.canvas')));
  const m = pinnwandMeta(kiln);
  assert.ok(m.embeds.length > 0);
  const cards = new Set(fileRefs(parsePinnwand(kiln)).map((r) => r.file));
  assert.ok(m.embeds.filter((e) => cards.has(e.raw)).every((e) => (NOTE_FILE.test(e.raw) ? e.target.startsWith('/') && e.raw === e.target.slice(1) : e.target === e.raw)));
  // 6.8 review (R68X-4): a card showing an attachment is a use of it, so a hidden board keeps the attachment hidden.
  // Review 6.8c (R68C-1): links of text cards count like those of a note; tags and colours never.
  const colours = pinnwandMeta(serializePinnwand(importJsonCanvas('{"nodes":[{"id":"a","type":"text","text":"#tag [[Link]]","color":"#FF0000"},{"id":"b","type":"file","file":"Bilder/x.png"}]}')));
  assert.deepEqual([colours.tags.length, colours.links.map((l) => l.target), colours.embeds.map((e) => e.target)], [0, ['Link'], ['Bilder/x.png']]);
  // Text card embeds and bsa: links and the background of a group card are uses of the attachment (R68C-1).
  const h = 'a'.repeat(64);
  const uses = pinnwandMeta(serializePinnwand(importJsonCanvas(`{"nodes":[{"id":"t","type":"text","text":"![[foto.png]] ![](bsa:${h})"},{"id":"g","type":"group","label":"G","background":"hg.png"}]}`)));
  assert.deepEqual([uses.embeds.map((e) => e.target).sort(), uses.attachments], [['foto.png', 'hg.png'], [h]]);
  assert.deepEqual(jsonCanvasMeta('{"nodes":[{"id":"t","type":"text","text":"[[Ziel]]"}]}').links.map((l) => l.target), ['Ziel']);
  assert.deepEqual(jsonCanvasMeta('{"nodes":[{"id":"b","type":"file","file":"y.pdf"}]}').embeds.map((e) => e.target), ['y.pdf']);
  assert.deepEqual(pinnwandMeta('kaputt').embeds, []);
});

test('renaming a file points its cards at the new path; the outline names cards and connections', () => {
  const c = importJsonCanvas('{"nodes":[{"id":"a","type":"file","file":"A.md","x":1,"y":2,"width":3,"height":4},{"id":"b","type":"file","file":"B.md"},{"id":"t","type":"text","text":"A.md"}],"edges":[{"id":"e","fromNode":"a","toNode":"t","label":"zu","fromEnd":"arrow"}]}');
  assert.equal(renameFileRefs(c, 'A.md', 'Ordner/A.md'), 1);
  assert.deepEqual(fileRefs(c).map((r) => r.file), ['Ordner/A.md', 'B.md']);
  const o = canvasOutline(c);
  assert.match(o, /3 cards, 1 connections/);
  assert.match(o, /datei `a` at 1,2 size 3×4: Ordner\/A\.md/);
  assert.match(o, /Ordner\/A\.md ↔ A\.md \(zu\)/);
});
