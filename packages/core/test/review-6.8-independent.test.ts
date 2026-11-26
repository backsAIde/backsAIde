import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import {
  ansichtToBase, applyCanvasToY, baseToAnsicht, canonicalPinnwand, canvasFromY, csvCell, exportJsonCanvas, formatDate, importJsonCanvas, parseAnsicht,
  parseBase, parseDate, parseFrontMatter, parsePinnwand, parseYaml, readAnsicht, serializePinnwand,
} from '../src/index.js';

/**
 * Independent review of 6.8 (core). Tests named "R68-n" reproduce a finding and FAIL on the 6.8 candidate; tests named
 * "control" check that an attack is blocked and pass.
 */

const pinRoundTrip = (canvas: string): string => exportJsonCanvas(parsePinnwand(serializePinnwand(importJsonCanvas(canvas))));

// ---------------------------------------------------------------- R68-1: JSON Canvas import looks values up in plain objects

test('R68-1a: a JSON Canvas node with type "constructor" imports into a valid Pinnwand (no "art":undefined)', () => {
  const canvas = '{"nodes":[{"id":"a","type":"constructor","x":0,"y":0,"width":10,"height":10}],"edges":[]}';
  const board = serializePinnwand(importJsonCanvas(canvas));
  assert.ok(!board.includes('undefined'), board);
  assert.notEqual(canonicalPinnwand(board), null, 'the imported board must be a valid Pinnwand');
});

test('R68-1b: values named like Object.prototype members ("__proto__", "toString") survive import and export', () => {
  const canvas = JSON.stringify({
    nodes: [{ id: 'a', type: '__proto__', x: 0, y: 0, width: 10, height: 10 }, { id: 'b', type: 'text', text: 't', x: 0, y: 0, width: 10, height: 10 }],
    edges: [{ id: 'e', fromNode: 'a', fromSide: 'toString', toNode: 'b', toEnd: 'valueOf' }],
  });
  assert.deepEqual(JSON.parse(pinRoundTrip(canvas)), JSON.parse(canvas));
});

// ---------------------------------------------------------------- R68-2: Ansicht import/export, inherited keys

test('R68-2a: a .base view option named "toString" keeps its name through baseToAnsicht and ansichtToBase', () => {
  const base = 'views:\n  - type: table\n    name: T\n    toString: 3\n    order:\n      - file.name\n';
  const a = baseToAnsicht(base);
  assert.ok(!a.includes('native code'), a);
  assert.deepEqual(parseYaml(ansichtToBase(a)), parseYaml(base));
});

test('R68-2b: a .base view of an unknown type "constructor" keeps its type in the Ansicht', () => {
  const base = 'views:\n  - type: constructor\n    name: T\n';
  const a = JSON.parse(baseToAnsicht(base)) as { ansichten: { art?: unknown }[] };
  assert.equal(a.ansichten[0]?.art, 'constructor');
});

// ---------------------------------------------------------------- R68-4: import accepted, result no valid Pinnwand

test('R68-4a: a JSON Canvas value nested 20 deep (accepted by the import) still gives a valid Pinnwand', () => {
  let deep: unknown = 1;
  for (let i = 0; i < 20; i++) deep = [deep];
  const canvas = JSON.stringify({ nodes: [{ id: 'a', type: 'text', text: 'x', x: 0, y: 0, width: 1, height: 1, plugin: deep }], edges: [] });
  const doc = importJsonCanvas(canvas);
  assert.notEqual(canonicalPinnwand(serializePinnwand(doc)), null, 'the import accepted the canvas, but the stored board is invalid');
});

test('R68-4b: export of an imported canvas without an "edges" list gives the same JSON (spec: "dasselbe JSON")', () => {
  const canvas = '{"nodes":[{"id":"a","type":"text","text":"x","x":0,"y":0,"width":1,"height":1}]}';
  assert.deepEqual(JSON.parse(pinRoundTrip(canvas)), JSON.parse(canvas));
});

// ---------------------------------------------------------------- R68-5: lone surrogates and the Yjs binary encoding

test('R68-5: a lone UTF-16 surrogate in a board (JSON escape \\ud83d) survives the Yjs encoding the room stores and sends', () => {
  const text = '{"format":"backsaide-pinnwand","version":1,"karten":[{"id":"a","art":"text","text":"half \\ud83d emoji","x":0,"y":0,"breite":1,"hoehe":1}],"verbindungen":[]}';
  const server = new Y.Doc();
  applyCanvasToY(server, parsePinnwand(text), Y);
  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(server));
  // The server's own serialization equals the file; a peer (and a room reloaded from its saved state) sees U+FFFD.
  assert.equal(serializePinnwand(canvasFromY(server, Y)), canonicalPinnwand(text));
  assert.equal(serializePinnwand(canvasFromY(peer, Y)), canonicalPinnwand(text), 'peer state diverges from the stored board');
});

// ---------------------------------------------------------------- R68-7: .base files in JSON syntax (valid YAML)

test('context for R68-7: a .base file written in JSON syntax is still a valid base for parseBase (the server must not route it to parseAnsicht)', () => {
  const json = '{"views":[{"type":"table","name":"T","order":["file.name"]}]}';
  assert.doesNotThrow(() => parseBase(json));
  // The server picks the parser from the first character, not the extension: this is what it does with the same text.
  assert.throws(() => parseAnsicht(json));
});

// ---------------------------------------------------------------- controls

test('control: __proto__ in a board and in an Ansicht stays a plain key, nothing is polluted', () => {
  const board = '{"format":"backsaide-pinnwand","version":1,"__proto__":{"polluted":1},"karten":[{"id":"a","art":"text","__proto__":{"polluted":2},"x":0,"y":0,"breite":1,"hoehe":1}],"verbindungen":[]}';
  const doc = parsePinnwand(board);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  const d = new Y.Doc();
  applyCanvasToY(d, doc, Y);
  const back = serializePinnwand(canvasFromY(d, Y));
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(JSON.parse(back), JSON.parse(board));
  const a = readAnsicht('{"format":"backsaide-ansicht","version":1,"__proto__":{"polluted":3},"ansichten":[{"art":"tabelle","name":"x","constructor":{"prototype":{"polluted":4}}}]}');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.ok(Object.prototype.hasOwnProperty.call(a, '__proto__'));
});

test('control: Ansicht parse limits (size, depth, format, version)', () => {
  assert.throws(() => readAnsicht(`{"format":"backsaide-ansicht","version":1,"x":"${'a'.repeat(300_000)}"}`));
  assert.throws(() => readAnsicht(`{"format":"backsaide-ansicht","version":1,"x":${'['.repeat(50)}${']'.repeat(50)}}`));
  assert.throws(() => readAnsicht('{"format":"backsaide-ansicht","version":2}'));
  assert.throws(() => readAnsicht('{"version":1}'));
});

test('control: an Ansicht gives the same spec as the .base it came from', () => {
  const base = 'filters:\n  and:\n    - file.inFolder("P")\n    - not:\n        - status == "x"\nformulas:\n  d: budget * 2\nviews:\n  - type: table\n    name: A\n    order: [file.name, formula.d]\n    sort:\n      - property: budget\n        direction: DESC\n    limit: 5\n';
  assert.deepEqual(JSON.parse(JSON.stringify(parseAnsicht(baseToAnsicht(base)))), JSON.parse(JSON.stringify(parseBase(base))));
});

test('control: date code stays linear on attacker format strings', () => {
  const evil = ['['.repeat(5000), '\\'.repeat(5000), 'L'.repeat(5000), '[a'.repeat(2500), 'MMMMdddd'.repeat(600), 'Do'.repeat(2500)];
  for (const f of evil) {
    const t = performance.now();
    formatDate(new Date(2026, 0, 5), f);
    parseDate('x'.repeat(200), f);
    parseDate('January Monday '.repeat(13), f);
    assert.ok(performance.now() - t < 200, `slow on ${f.slice(0, 10)}`);
  }
});

test('control: date formatting follows Moment\'s documented tokens', () => {
  const d = new Date(2026, 0, 5, 14, 7, 9, 45);
  assert.equal(formatDate(d, 'YYYY-MM-DD HH:mm:ss.SSS'), '2026-01-05 14:07:09.045');
  assert.equal(formatDate(d, 'Y'), '2026');
  assert.equal(formatDate(d, 'Do MMMM, dddd [Week] W, GGGG, wo'), '5th January, Monday Week 2, 2026, 2nd');
  assert.equal(formatDate(d, 'dddd, D. MMMM YYYY [KW] ww', 'de'), 'Montag, 5. Januar 2026 KW 02');
  assert.equal(formatDate(d, 'LLLL'), 'Monday, January 5, 2026 2:07 PM');
  assert.equal(formatDate(d, 'll', 'de'), '5. Jan. 2026');
  assert.equal(formatDate(d, 'hh A k Q Qo'), '02 PM 14 1 1st');
  assert.equal(formatDate(new Date(2021, 0, 1), 'GGGG-[W]WW gggg-ww'), '2020-W53 2021-01');
  const p = parseDate('2026-01-05', 'YYYY-MM-DD');
  assert.equal(p?.getDate(), 5);
  assert.equal(parseDate('2026-02-31', 'YYYY-MM-DD'), null);
});

test('control: CSV cells that a spreadsheet would run as formulas are neutralised', () => {
  for (const s of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=x', '\r=x', '  =x', 'a,=cmd', 'a;=cmd', 'a\n=cmd', 'a =x']) {
  // Review 6.8c: a cell is safe when it does not start with a formula character (apostrophe in front) and every cell
  // that holds a separator or line break is quoted (a spreadsheet never splits a quoted cell).
    const c = csvCell(s);
    const inner = c.startsWith('"') ? c.slice(1, -1).replace(/""/g, '"') : c;
    assert.ok(!/^ *[=+\-@\t\r]/.test(inner), `${JSON.stringify(s)} -> ${c}`);
    assert.ok(!/[,;\t\r\n]/.test(inner) || c.startsWith('"'), `${JSON.stringify(s)} -> ${c}`);
  }
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('a;=cmd'), `"a;=cmd"`);
});

test('control: front matter with long blank runs and comments parses in linear time', () => {
  const t = performance.now();
  parseFrontMatter(`---\na: x${' '.repeat(200_000)}y #c\nb: ${' \t'.repeat(100_000)}#\n---\n`);
  parseFrontMatter(`---\n${'k'.repeat(200_000)}\n---\n`);
  assert.ok(performance.now() - t < 500);
});
