import * as Y from 'yjs';
import { CANVAS_LIMITS, CANVAS_ROOTS, applyCanvasToY, canonicalPinnwand, canvasFromY, isPinnwandPath, parsePinnwand, serializePinnwand } from '@backsaide/core';
import { applyTextDiff } from './textdiff.js';
import { ROOT, checkUpdate, type UpdateCheck } from './updates.js';

/**
 * What kind of live document a note is (6.8): Markdown text (one `Y.Text` named `body`, since 6.2) or a Pinnwand
 * (`.pinnwand`: maps of cards and connections, core/pinnwand/ydoc). The room does everything else the same way; the
 * kind says how the document becomes the stored text and back, and which changes are allowed.
 *
 * `canon` is the text the room would write for a stored text without any change. The room compares with it, so a file
 * in another layout than the room's (a `.pinnwand` file written by hand) is never rewritten without a real change.
 */
export interface DocKind {
  readonly name: 'text' | 'canvas';
  readonly roots: readonly string[];
  serialize(doc: Y.Doc): string;
  /** Null when the text cannot be a document of this kind (a `.pinnwand` file that is no Pinnwand). */
  canon(text: string): string | null;
  /** Brings the document to `text` with the smallest change (`canon(text)` must not be null). */
  apply(doc: Y.Doc, text: string, origin: unknown): void;
  /** Checks an incoming update against the document it is meant for. */
  check(update: Uint8Array, doc: Y.Doc): UpdateCheck;
  /** Size of the document in characters of its text (live limit). */
  size(doc: Y.Doc): number;
  /** A checked update of `bytes` bytes was applied that adds about `inserted` characters (R68B-4; optional). */
  grew?(doc: Y.Doc, inserted: number, bytes: number): void;
}

export const textKind: DocKind = {
  name: 'text',
  roots: [ROOT],
  serialize: (doc) => doc.getText(ROOT).toString(),
  canon: (text) => text,
  apply: (doc, text, origin) => {
    applyTextDiff(doc.getText(ROOT), text, origin);
  },
  check: (update) => checkUpdate(update),
  size: (doc) => doc.getText(ROOT).length,
};

export const canvasKind: DocKind = {
  name: 'canvas',
  roots: CANVAS_ROOTS,
  serialize: (doc) => serializePinnwand(canvasFromY(doc, Y)),
  canon: (text) => canonicalPinnwand(text),
  apply: (doc, text, origin) => applyCanvasToY(doc, parsePinnwand(text), Y, origin),
  check: (update, doc) => checkCanvasUpdate(update, doc),
  size: (doc) => boardSize(doc),
  grew: (doc, inserted, bytes) => {
    // The bytes of the update are already counted; text that JSON escapes grows more in the file (R68B-4).
    const s = sizes.get(doc);
    if (s && inserted > bytes) s.grown += inserted - bytes;
  },
};

/** Length of a text as a JSON string, quotes included (control characters take six, `"` and `\` two). */
function jsonTextSize(s: string): number {
  let n = 2;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 34 || c === 92 || c === 8 || c === 9 || c === 10 || c === 12 || c === 13) n += 2;
    else if (c < 32 || (c >= 0xd800 && c <= 0xdfff)) n += 6;
    else n++;
  }
  return n;
}

/** How long an exact size of a board is reused; meanwhile the bytes of every update are added (an upper bound). */
const SIZE_FRESH_MS = 1000;
const sizes = new WeakMap<Y.Doc, { exact: number; at: number; grown: number }>();

/**
 * Size of a board in characters of its text, cheap per update (review 6.8, R68-6: serialising a board of 10,000 cards
 * for every incoming change cost 200 ms): the exact size at most once a second, in between the exact size plus the
 * bytes of all updates since (never less than the truth).
 */
function boardSize(doc: Y.Doc): number {
  let s = sizes.get(doc);
  const now = Date.now();
  if (!s) {
    const entry = { exact: 0, at: 0, grown: 0 };
    doc.on('update', (u: Uint8Array) => {
      entry.grown += u.length;
    });
    sizes.set(doc, entry);
    s = entry;
  }
  if (now - s.at >= SIZE_FRESH_MS) {
    s.exact = itemsSize(doc);
    s.at = now;
    s.grown = 0;
  }
  return s.exact + s.grown;
}

/**
 * The size of a board from its Yjs items without building its text: every visible value as JSON plus its key and a
 * few characters for the punctuation of the file (about the written size, without building it; one pass over the items).
 */
function itemsSize(doc: Y.Doc): number {
  let n = 64;
  for (const list of doc.store.clients.values()) {
    for (const st of list) {
      if (!(st instanceof Y.Item) || st.deleted) continue;
      if (st.content instanceof Y.ContentAny) {
        const key = (st.parentSub?.length ?? 0) + 4;
        for (const v of st.content.arr) n += key + (typeof v === 'string' ? (st.parentSub?.startsWith('j:') === true ? v.length : jsonTextSize(v)) : typeof v === 'number' ? 24 : typeof v === 'boolean' || v === null ? 5 : JSON.stringify(v).length);
      } else if (st.content instanceof Y.ContentType) n += (st.parentSub?.length ?? 0) + 16;
    }
  }
  return n;
}

export function kindOf(path: string): DocKind {
  return isPinnwandPath(path) ? canvasKind : textKind;
}

/**
 * Size of a field entry, or -1 when it is not allowed: `f:<name>` holds text, a number, true/false or null; `j:<name>`
 * the JSON text of a list or an object, nested at most CANVAS_LIMITS.depth.
 */
function fieldSize(key: string, v: unknown): number {
  const name = key.slice(2);
  if (name === '' || name.length > CANVAS_LIMITS.key) return -1;
  if (key.startsWith('f:')) return v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) ? JSON.stringify(v).length : -1;
  if (!key.startsWith('j:') || typeof v !== 'string') return -1;
  let parsed: unknown;
  try {
    parsed = JSON.parse(v);
  } catch {
    return -1;
  }
  // As deep as the format allows: CANVAS_LIMITS.depth, one more under `zusatz` (review 6.8b, R68B-3).
  if (typeof parsed !== 'object' || parsed === null || jsonSize(parsed, CANVAS_LIMITS.depth + (name === 'zusatz' ? 1 : 0)) < 0) return -1;
  return v.length;
}

const MAX_LIST = 200;
/** Top-level names a live change may not set: the lists and the format fields (review 6.8, R68-3). */
const TOP_FIXED = new Set(['karten', 'verbindungen', 'nodes', 'edges', 'format', 'version']);

/** Plain JSON only (no `undefined`, bytes, big integers), nested at most `depth`; its length as JSON, or -1. */
function jsonSize(v: unknown, depth: number): number {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v).length;
  if (typeof v === 'number') return Number.isFinite(v) ? JSON.stringify(v).length : -1;
  if (depth <= 0 || typeof v !== 'object') return -1;
  let n = 2;
  if (Array.isArray(v)) {
    for (const x of v) {
      const s = jsonSize(x, depth - 1);
      if (s < 0) return -1;
      n += s + 1;
    }
    return n;
  }
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return -1;
  for (const [k, x] of Object.entries(v)) {
    const s = jsonSize(x, depth - 1);
    if (s < 0) return -1;
    n += JSON.stringify(k).length + s + 2;
  }
  return n;
}

const nameList = (v: unknown): boolean => Array.isArray(v) && v.length <= MAX_LIST && v.every((x) => typeof x === 'string' && x.length > 0 && x.length <= CANVAS_LIMITS.key);

/** Where an item goes: a root map (by name), or the map of a node or edge (`entry`), or unknown (Yjs drops it). */
type Place = { at: 'root'; name: string; key: string | null } | { at: 'entry'; key: string | null; map: Y.Item } | { at: 'bad' } | { at: 'unknown' };

/**
 * Checks a Pinnwand update (6.8): only the three root maps, in `nodes` and `edges` only maps (one per card or connection, keyed
 * by its id), in those maps and in `canvas` only `z` (a number), `o` (a list of field names), `f:<field>` with a
 * primitive value and `j:<field>` with the JSON text of a list or object. No text, no other nested types, no binary content. Where an item goes is found from its parent,
 * or, for an item that continues a key, from its origin in the room's document or in the update itself.
 */
export function checkCanvasUpdate(update: Uint8Array, doc: Y.Doc): UpdateCheck {
  let decoded: ReturnType<typeof Y.decodeUpdate>;
  try {
    decoded = Y.decodeUpdate(update);
  } catch {
    return { ok: false, reason: 'undecodable' };
  }
  const own = new Map<number, (Y.Item | Y.GC)[]>();
  for (const s of decoded.structs) {
    if (s instanceof Y.Skip) continue;
    const list = own.get(s.id.client) ?? [];
    list.push(s);
    own.set(s.id.client, list);
  }
  const findOwn = (id: Y.ID): Y.Item | Y.GC | null => {
    const list = own.get(id.client);
    if (!list) return null;
    // Structs of one client come in clock order: binary search (an update holds up to 20,000).
    let lo = 0;
    let hi = list.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const s = list[mid];
      if (!s) return null;
      if (id.clock < s.id.clock) hi = mid - 1;
      else if (id.clock >= s.id.clock + s.length) lo = mid + 1;
      else return s;
    }
    return null;
  };
  const rootName = (t: Y.AbstractType<unknown>): string | null => {
    for (const [name, type] of doc.share) if (type === t) return name;
    return null;
  };
  /** Is this type item (in the document) the map of a node or edge? */
  const entryMapInDoc = (it: Y.Item): boolean => {
    if (!(it.content instanceof Y.ContentType) || !(it.content.type instanceof Y.Map)) return false;
    const p = it.parent;
    if (!(p instanceof Y.AbstractType) || p._item !== null) return false;
    const n = rootName(p);
    return n === 'nodes' || n === 'edges';
  };
  const placeInDoc = (it: Y.Item): Place => {
    const p = it.parent;
    if (!(p instanceof Y.AbstractType)) return { at: 'unknown' };
    if (p._item === null) {
      const n = rootName(p);
      return n === null ? { at: 'bad' } : { at: 'root', name: n, key: it.parentSub };
    }
    return entryMapInDoc(p._item) ? { at: 'entry', key: it.parentSub, map: p._item } : { at: 'bad' };
  };
  const memo = new Map<Y.Item, Place>();
  const placeOf = (start: Y.Item): Place => {
    const chain: Y.Item[] = [];
    let s: Y.Item = start;
    let result: Place = { at: 'unknown' };
    for (let step = 0; step < 100_000; step++) {
      const known = memo.get(s);
      if (known) {
        result = known;
        break;
      }
      chain.push(s);
      const parent: unknown = s.parent;
      if (typeof parent === 'string') {
        result = { at: 'root', name: parent, key: s.parentSub };
        break;
      }
      if (parent instanceof Y.ID) {
        const t = findOwn(parent) ?? safeGet(doc, parent);
        if (!(t instanceof Y.Item)) break;
        if (t.content instanceof Y.ContentType && t.content.type instanceof Y.Map) {
          // A map created in this update must itself sit directly in `nodes` or `edges`.
          const tp = memo.get(t) ?? (findOwn(parent) === t ? placeOf(t) : placeInDoc(t));
          result = tp.at === 'root' && (tp.name === 'nodes' || tp.name === 'edges') ? { at: 'entry', key: s.parentSub, map: t } : { at: 'bad' };
        } else result = { at: 'bad' };
        break;
      }
      // No parent written: the item continues the key (or list place) of its origin.
      const o = s.origin ?? s.rightOrigin;
      if (!o) break;
      const ownO = findOwn(o);
      if (ownO instanceof Y.Item) {
        s = ownO;
        continue;
      }
      const inDoc = safeGet(doc, o);
      if (inDoc instanceof Y.Item) result = placeInDoc(inDoc);
      break;
    }
    for (const c of chain) memo.set(c, result);
    return result;
  };
  let inserted = 0;
  let structs = 0;
  const clients = new Set<number>();
  /**
   * Field names a map gets (review 6.8, R68-3): per map the names it has in the room plus the new ones, at most
   * CANVAS_LIMITS.fields; the same for the top level, and for the number of cards and connections.
   */
  const fieldsOf = new Map<string, Set<string>>();
  const named = (owner: string, live: Y.AbstractType<unknown> | null, name: string, limit: number): boolean => {
    let set = fieldsOf.get(owner);
    if (!set) {
      set = new Set<string>();
      if (live) for (const [k, it] of live._map) if (!it.deleted && (owner.startsWith('#') || /^[fj]:/.test(k))) set.add(owner.startsWith('#') ? k : k.slice(2));
      fieldsOf.set(owner, set);
    }
    set.add(name);
    return set.size <= limit;
  };
  const rootMap = (name: string): Y.AbstractType<unknown> | null => (doc.share.get(name) as Y.AbstractType<unknown> | undefined) ?? null;
  const liveOf = (it: Y.Item): Y.AbstractType<unknown> | null => (it.content instanceof Y.ContentType && it.content.type.doc === doc ? it.content.type : null);
  for (const s of decoded.structs) {
    if (s instanceof Y.Skip) continue;
    structs++;
    clients.add(s.id.client);
    if (s instanceof Y.GC) continue;
    if (!(s instanceof Y.Item)) return { ok: false, reason: 'struct' };
    const c = s.content;
    if (!(c instanceof Y.ContentAny || c instanceof Y.ContentType || c instanceof Y.ContentDeleted)) return { ok: false, reason: 'content' };
    if (c instanceof Y.ContentType && !(c.type instanceof Y.Map)) return { ok: false, reason: 'type' };
    const place = placeOf(s);
    if (place.at === 'bad') return { ok: false, reason: 'parent' };
    if (place.at === 'unknown') {
      // Yjs keeps it pending (the room then refuses the update) or drops it next to collected items; content counts.
      if (c instanceof Y.ContentAny) inserted += c.arr.length;
      continue;
    }
    if (place.key === null) return { ok: false, reason: 'map' };
    if (c instanceof Y.ContentDeleted) continue;
    if (place.at === 'root') {
      if (!(CANVAS_ROOTS as readonly string[]).includes(place.name)) return { ok: false, reason: 'root' };
      if (place.name === 'canvas') {
        // Several values in one item: earlier values of the key that the client kept (undo history) and Yjs merged; only
        // the last one is visible, every one is checked (6.8 app path, found with the e2e test after the merge).
        if (!(c instanceof Y.ContentAny) || c.arr.length === 0) return { ok: false, reason: 'canvas' };
        let n = 0;
        for (const v of c.arr as unknown[]) {
          const one = place.key === 'o' ? (nameList(v) ? jsonSize(v, 2) : -1) : fieldSize(place.key, v);
          if (one < 0) return { ok: false, reason: 'value' };
          n += one;
        }
        // The names of the lists and the format fields are fixed: a field named like a list would take the cards'
        // place in the file, a changed format makes the file no board (review 6.8, R68-3).
        if (place.key !== 'o') {
          const name = place.key.slice(2);
          if (TOP_FIXED.has(name)) return { ok: false, reason: 'fixed' };
          if (!named('top', rootMap('canvas'), name, CANVAS_LIMITS.fields - 4)) return { ok: false, reason: 'fields' };
        }
        inserted += n;
        continue;
      }
      // `nodes` or `edges`: one map per id, at most as many as the format allows.
      if (!(c instanceof Y.ContentType) || place.key === '' || place.key.length > CANVAS_LIMITS.id) return { ok: false, reason: 'entry' };
      if (!named(`#${place.name}`, rootMap(place.name), place.key, place.name === 'nodes' ? CANVAS_LIMITS.nodes : CANVAS_LIMITS.edges)) return { ok: false, reason: 'entries' };
      inserted += place.key.length + 4;
      continue;
    }
    // A field of a node or edge.
    // Several values in one item: see the canvas fields above.
    if (!(c instanceof Y.ContentAny) || c.arr.length === 0) return { ok: false, reason: 'field' };
    const values = c.arr as unknown[];
    if (place.key === 'z') {
      if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) return { ok: false, reason: 'z' };
      inserted += 8 * values.length;
      continue;
    }
    let n = 0;
    for (const v of values) {
      const one = place.key === 'o' ? (nameList(v) ? jsonSize(v, 2) : -1) : fieldSize(place.key, v);
      if (one < 0) return { ok: false, reason: 'value' };
      n += one;
    }
    // At most as many fields as the format allows (the id is one of them; R68-3).
    if (place.key !== 'o' && !named(`${place.map.id.client}:${place.map.id.clock}`, liveOf(place.map), place.key.slice(2), CANVAS_LIMITS.fields - 1)) return { ok: false, reason: 'fields' };
    inserted += n + place.key.length;
  }
  // Deleting the format fields would make the file no board (review 6.8b, R68B-2): the delete set is checked too.
  const top = rootMap('canvas');
  if (top && decoded.ds.clients.size > 0) {
    for (const name of TOP_FIXED) {
      const it = top._map.get(`f:${name}`);
      if (it && !it.deleted && Y.isDeleted(decoded.ds, it.id)) return { ok: false, reason: 'fixed' };
    }
  }
  return { ok: true, content: structs > 0 || decoded.ds.clients.size > 0, inserted, structs, clients: [...clients] };
}

function safeGet(doc: Y.Doc, id: Y.ID): Y.Item | Y.GC | null {
  try {
    const list = doc.store.clients.get(id.client);
    if (!list || list.length === 0) return null;
    const last = list[list.length - 1];
    if (!last || id.clock >= last.id.clock + last.length) return null;
    return Y.getItem(doc.store, id) as Y.Item | Y.GC;
  } catch {
    return null;
  }
}
