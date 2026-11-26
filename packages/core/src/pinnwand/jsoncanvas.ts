import { CANVAS_LIMITS, CanvasError, LIST, parseJsonText, PINNWAND_FORMAT, PINNWAND_VERSION, isObj, itemLine, readLists, type CanvasDoc, type CanvasItem, type Json } from './format.js';

/**
 * JSON Canvas 1.0 (jsoncanvas.org/spec/1.0, MIT; the format of Obsidian's `.canvas` files) to and from the Pinnwand.
 * Written from the public specification only; nothing of Obsidian's code is used.
 *
 * Import maps every field the spec names to its Pinnwand field (values like `top` or `arrow` to `oben`, `pfeil`), and
 * keeps everything else (fields of plugins, values the spec does not name, unknown top-level keys) under `zusatz`, so an
 * export gives back the same JSON. Export is interop only: the app stores the Pinnwand.
 */

type Rule = { to: string; values?: Record<string, string> };

const SIDES = { top: 'oben', right: 'rechts', bottom: 'unten', left: 'links' };
const ENDS = { none: 'keins', arrow: 'pfeil' };

/** JSON Canvas field of a node → Pinnwand field (in the order a card is written: kind, content, place, colour, group fields). */
const NODE: [string, Rule][] = [
  ['type', { to: 'art', values: { text: 'text', file: 'datei', link: 'link', group: 'gruppe' } }],
  ['text', { to: 'text' }],
  ['file', { to: 'datei' }],
  ['subpath', { to: 'abschnitt' }],
  ['url', { to: 'url' }],
  ['x', { to: 'x' }],
  ['y', { to: 'y' }],
  ['width', { to: 'breite' }],
  ['height', { to: 'hoehe' }],
  ['color', { to: 'farbe' }],
  ['label', { to: 'titel' }],
  ['background', { to: 'hintergrund' }],
  ['backgroundStyle', { to: 'hintergrundStil', values: { cover: 'fuellen', ratio: 'seitenverhaeltnis', repeat: 'kacheln' } }],
];

/** Sets an own property (a key like `__proto__` stays plain data). */
function own(o: Record<string, Json>, k: string, v: Json): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
}

const EDGE: [string, Rule][] = [
  ['fromNode', { to: 'von' }],
  ['fromSide', { to: 'vonSeite', values: SIDES }],
  ['fromEnd', { to: 'vonEnde', values: ENDS }],
  ['toNode', { to: 'nach' }],
  ['toSide', { to: 'nachSeite', values: SIDES }],
  ['toEnd', { to: 'nachEnde', values: ENDS }],
  ['color', { to: 'farbe' }],
  ['label', { to: 'beschriftung' }],
];

/** Where unmapped fields go. */
export const EXTRA = 'zusatz';

function toPin(it: CanvasItem, rules: [string, Rule][]): CanvasItem {
  const src = new Map(it.fields);
  const fields: [string, Json][] = [['id', it.id]];
  const extra: Record<string, Json> = {};
  for (const [from, rule] of rules) {
    if (!src.has(from)) continue;
    const v = src.get(from) as Json;
    if (rule.values) {
      // Own keys only: a value like "constructor" or "__proto__" is no known value (review 6.8, R68-1).
      const mapped = typeof v === 'string' && Object.hasOwn(rule.values, v) ? rule.values[v] : undefined;
      if (mapped === undefined) {
        own(extra, from, v);
        continue;
      }
      fields.push([rule.to, mapped]);
    } else fields.push([rule.to, v]);
  }
  const known = new Set(['id', ...rules.map(([k]) => k)]);
  for (const [k, v] of it.fields) if (!known.has(k)) own(extra, k, v);
  if (Object.keys(extra).length > 0) fields.push([EXTRA, extra]);
  return { id: it.id, fields };
}

function fromPin(it: CanvasItem, rules: [string, Rule][]): CanvasItem {
  const src = new Map(it.fields);
  const fields: [string, Json][] = [['id', it.id]];
  const done = new Set<string>(['id']);
  for (const [from, rule] of rules) {
    if (!src.has(rule.to)) continue;
    const v = src.get(rule.to) as Json;
    if (rule.values) {
      const back = Object.entries(rule.values).find(([, pin]) => pin === v)?.[0];
      if (back === undefined) continue;
      fields.push([from, back]);
    } else fields.push([from, v]);
    done.add(from);
  }
  const extra = src.get(EXTRA);
  if (isObj(extra)) for (const [k, v] of Object.entries(extra)) if (!done.has(k)) {
    fields.push([k, v as Json]);
    done.add(k);
  }
  // Fields of the Pinnwand without a JSON Canvas counterpart (a later version) keep their own names.
  const pinNames = new Set([...rules.map(([, r]) => r.to), EXTRA, 'id']);
  for (const [k, v] of it.fields) if (!pinNames.has(k) && !done.has(k)) fields.push([k, v]);
  return { id: it.id, fields };
}

/** Reads a `.canvas` file (JSON Canvas) into a Pinnwand. Throws `CanvasError` when it is no JSON Canvas. */
export function importJsonCanvas(text: string): CanvasDoc {
  if (text.length > CANVAS_LIMITS.chars) throw new CanvasError('too large');
  let raw: unknown;
  try {
    raw = text.trim() === '' ? {} : parseJsonText(text);
  } catch {
    throw new CanvasError('not JSON');
  }
  if (isObj(raw) && (Object.prototype.hasOwnProperty.call(raw, LIST.nodes) || Object.prototype.hasOwnProperty.call(raw, LIST.edges))) {
    // Keys of the Pinnwand in a JSON Canvas would collide with its lists.
    throw new CanvasError('not a JSON Canvas');
  }
  const src = readLists(raw, { nodes: 'nodes', edges: 'edges' });
  const extra: Record<string, Json> = {};
  for (const [k, v] of src.top) if (k !== 'nodes' && k !== 'edges') own(extra, k, v);
  const top: [string, Json][] = [['format', PINNWAND_FORMAT], ['version', PINNWAND_VERSION], ['nodes', null], ['edges', null]];
  if (Object.keys(extra).length > 0) top.push([EXTRA, extra]);
  // Lists the file did not have (both are optional in JSON Canvas): the export leaves them out again while they are
  // empty (review 6.8, R68-4).
  const missing = (['nodes', 'edges'] as const).filter((k) => !src.order.includes(k));
  if (missing.length > 0) top.push([MISSING, [...missing]]);
  return { top, order: ['nodes', 'edges'], nodes: src.nodes.map((n) => toPin(n, NODE)), edges: src.edges.map((e) => toPin(e, EDGE)) };
}

/** Top-level key of a Pinnwand naming the JSON Canvas lists the imported file did not have. */
export const MISSING = 'jsonCanvasOhneListe';

/** A Pinnwand as a JSON Canvas file, in the layout Obsidian writes (tabs, one node per line, no newline at the end). */
export function exportJsonCanvas(doc: CanvasDoc): string {
  const nodes = doc.nodes.map((n) => fromPin(n, NODE));
  const edges = doc.edges.map((e) => fromPin(e, EDGE));
  const lines: string[] = [];
  const list = (name: string, items: CanvasItem[]): string => (items.length === 0 ? `\t"${name}":[]` : `\t"${name}":[\n${items.map((x) => `\t\t${itemLine(x)}`).join(',\n')}\n\t]`);
  const without = new Map(doc.top).get(MISSING);
  const skip = (name: string, items: CanvasItem[]): boolean => items.length === 0 && Array.isArray(without) && without.includes(name);
  if (!skip('nodes', nodes)) lines.push(list('nodes', nodes));
  if (!skip('edges', edges)) lines.push(list('edges', edges));
  const extra = new Map(doc.top).get(EXTRA);
  if (isObj(extra)) for (const [k, v] of Object.entries(extra)) if (k !== 'nodes' && k !== 'edges') lines.push(`\t${JSON.stringify(k)}:${JSON.stringify(v)}`);
  return `{\n${lines.join(',\n')}\n}`;
}

/** True for the path of an Obsidian canvas file (imported, never edited as such). */
export const isJsonCanvasPath = (path: string): boolean => /\.canvas$/i.test(path);
