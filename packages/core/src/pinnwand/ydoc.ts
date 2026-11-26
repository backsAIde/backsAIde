import type * as YT from 'yjs';
import { wellFormedJson, type CanvasDoc, type CanvasItem, type Json } from './format.js';

/**
 * A canvas as a Yjs document (6.8), shared by the server's room and the page:
 *
 * - root map `nodes`: node id → `Y.Map` of that node; root map `edges`: edge id → `Y.Map`; root map `canvas`: the
 *   top level.
 * - in a node or edge map: `f:<name>` the value of a field when it is text, a number, true/false or null, `j:<name>`
 *   the JSON text of a field whose value is a list or an object (Yjs would rebuild objects with plain assignment, which
 *   loses a key like `__proto__`; as text nothing is lost), `id` is the key and not stored; `z` its place
 *   in the file (the spec's z-order; a number, new ones go above the highest), `o` the order of its fields (list of
 *   names, `id` included).
 * - in `canvas`: `f:`/`j:` top-level keys other than the lists, `o` the order of all top-level keys.
 *
 * So two people moving cards at the same time touch different keys (or the same key, last writer wins), and nothing a
 * file holds is lost: unknown fields ride along as `f:` entries. Yjs itself is passed in (`Y`), so this module has no
 * import of its own and every bundle keeps exactly one copy of Yjs.
 */

export type YModule = typeof YT;

export const CANVAS_ROOTS = ['nodes', 'edges', 'canvas'] as const;
export const FIELD = 'f:';
/** Prefix of a field held as JSON text (lists and objects). */
export const JSON_FIELD = 'j:';

type Loose = Record<string, unknown>;

/** Field name of a map key, or null for the bookkeeping keys `z` and `o`. */
export function fieldName(key: string): string | null {
  return key.startsWith(FIELD) || key.startsWith(JSON_FIELD) ? key.slice(2) : null;
}

/** The value of a map entry as JSON (a `j:` entry parsed; undefined when it cannot be read). */
export function entryValue(key: string, v: unknown): Json | undefined {
  if (!key.startsWith(JSON_FIELD)) return v as Json;
  if (typeof v !== 'string') return undefined;
  try {
    // A JSON escape of a lone surrogate becomes U+FFFD as when a board is read (review 6.8b, R68B-5).
    return wellFormedJson(JSON.parse(v)) as Json;
  } catch {
    return undefined;
  }
}

/** Sets a field with the fewest changes: primitives under `f:`, lists and objects as JSON text under `j:`. */
export function setField(m: YT.Map<unknown>, name: string, v: Json): void {
  const nested = typeof v === 'object' && v !== null;
  const key = (nested ? JSON_FIELD : FIELD) + name;
  const other = (nested ? FIELD : JSON_FIELD) + name;
  const stored = nested ? JSON.stringify(v) : v;
  if (m.has(other)) m.delete(other);
  if (!m.has(key) || m.get(key) !== stored) m.set(key, stored);
}

/** Removes a field (both forms). */
export function deleteField(m: YT.Map<unknown>, name: string): void {
  if (m.has(FIELD + name)) m.delete(FIELD + name);
  if (m.has(JSON_FIELD + name)) m.delete(JSON_FIELD + name);
}

/** Every field of a map with its value. */
function fieldsOf(m: YT.Map<unknown>): Map<string, Json> {
  const present = new Map<string, Json>();
  for (const [k, v] of m.entries()) {
    const f = fieldName(k);
    if (f === null || f === 'id') continue;
    const val = entryValue(k, v);
    if (val !== undefined) present.set(f, val);
  }
  return present;
}

function readItem(id: string, m: YT.Map<unknown>): { item: CanvasItem; z: number } {
  const order = m.get('o');
  const names = Array.isArray(order) ? order.filter((x): x is string => typeof x === 'string') : [];
  const present = fieldsOf(m);
  const fields: [string, Json][] = [];
  const done = new Set<string>();
  for (const n of names) {
    if (done.has(n)) continue;
    if (n === 'id') {
      fields.push(['id', id]);
      done.add(n);
    } else if (present.has(n)) {
      fields.push([n, present.get(n) as Json]);
      done.add(n);
    }
  }
  // Fields without a place in the order (added at the same time by somebody else): after the others, by name.
  if (!done.has('id')) fields.unshift(['id', id]);
  for (const n of [...present.keys()].filter((k) => !done.has(k)).sort()) fields.push([n, present.get(n) as Json]);
  const z = m.get('z');
  return { item: { id, fields }, z: typeof z === 'number' && Number.isFinite(z) ? z : 0 };
}

function readList(map: YT.Map<unknown>, Y: YModule): CanvasItem[] {
  const all: { item: CanvasItem; z: number }[] = [];
  for (const [id, m] of map.entries()) if (m instanceof Y.Map) all.push(readItem(id, m as YT.Map<unknown>));
  all.sort((a, b) => a.z - b.z || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));
  return all.map((x) => x.item);
}

/** The canvas held by a document. */
export function canvasFromY(doc: YT.Doc, Y: YModule): CanvasDoc {
  const top = doc.getMap<unknown>('canvas');
  const order = top.get('o');
  const names = Array.isArray(order) ? order.filter((x): x is string => typeof x === 'string') : ['nodes', 'edges'];
  const out: CanvasDoc = { top: [], order: [], nodes: readList(doc.getMap('nodes'), Y), edges: readList(doc.getMap('edges'), Y) };
  const present = fieldsOf(top);
  const seen = new Set<string>();
  for (const n of names) {
    if (seen.has(n)) continue;
    seen.add(n);
    if (n === 'nodes' || n === 'edges') {
      out.top.push([n, null]);
      out.order.push(n);
    } else if (present.has(n)) out.top.push([n, present.get(n) as Json]);
  }
  for (const f of [...present.keys()].sort()) if (f !== 'nodes' && f !== 'edges' && !seen.has(f)) out.top.push([f, present.get(f) as Json]);
  return out;
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

function writeItem(m: YT.Map<unknown>, it: CanvasItem, z: number): void {
  const names = it.fields.map(([k]) => k);
  if (!same(m.get('o'), names)) m.set('o', names);
  const want = new Map(it.fields.filter(([k]) => k !== 'id'));
  for (const k of [...m.keys()]) {
    const f = fieldName(k);
    if (f !== null && !want.has(f)) m.delete(k);
  }
  for (const [k, v] of want) setField(m, k, v);
  if (m.get('z') !== z) m.set('z', z);
}

function writeList(map: YT.Map<unknown>, list: CanvasItem[], Y: YModule): void {
  const want = new Set(list.map((x) => x.id));
  for (const id of [...map.keys()]) if (!want.has(id)) map.delete(id);
  // The order of the file decides z; existing z values stay when the order did not change (fewer changes).
  const current = readList(map, Y).map((x) => x.id);
  const has = (id: string): boolean => map.get(id) instanceof Y.Map;
  const kept = list.filter((x) => has(x.id)).map((x) => x.id);
  const firstNew = list.findIndex((x) => !has(x.id));
  // New ones only at the end, the others in the same order: their z values stay and the new ones go on top.
  const tailOnly = firstNew < 0 || list.slice(firstNew).every((x) => !has(x.id));
  const orderKept = tailOnly && current.length === kept.length && current.every((id, i) => id === kept[i]);
  let top = -Infinity;
  for (const m of map.values()) if (m instanceof Y.Map) {
    const z = (m as YT.Map<unknown>).get('z');
    if (typeof z === 'number' && Number.isFinite(z)) top = Math.max(top, z);
  }
  list.forEach((it, i) => {
    let m = map.get(it.id);
    if (!(m instanceof Y.Map)) {
      m = new Y.Map<unknown>();
      map.set(it.id, m);
      if (orderKept) top = top === -Infinity ? i : top + 1;
      writeItem(m as YT.Map<unknown>, it, orderKept ? top : i);
      return;
    }
    const z = (m as YT.Map<unknown>).get('z');
    writeItem(m as YT.Map<unknown>, it, orderKept && typeof z === 'number' ? z : i);
  });
}

/**
 * Brings `doc` to the canvas `c` with the fewest changes (one transaction): only fields that differ are set, only
 * nodes and edges that went are deleted. Used to load a file and for writers without the canvas editor (REST, MCP,
 * restore, link updates).
 */
export function applyCanvasToY(doc: YT.Doc, c: CanvasDoc, Y: YModule, origin: unknown = null): void {
  doc.transact(() => {
    const top = doc.getMap<unknown>('canvas');
    const names = c.top.map(([k]) => k);
    if (!same(top.get('o'), names)) top.set('o', names);
    const want = new Map(c.top.filter(([k]) => k !== 'nodes' && k !== 'edges'));
    for (const k of [...top.keys()]) {
      const f = fieldName(k);
      if (f !== null && !want.has(f)) top.delete(k);
    }
    for (const [k, v] of want) setField(top, k, v);
    writeList(doc.getMap('nodes'), c.nodes, Y);
    writeList(doc.getMap('edges'), c.edges, Y);
  }, origin);
}

/** Reads a plain object of a node or edge map (for the page): id and every field. */
export function itemObject(id: string, m: YT.Map<unknown>): Loose {
  const o: Loose = Object.create(null) as Loose;
  for (const [f, v] of fieldsOf(m)) o[f] = v;
  o.id = id;
  return o;
}
