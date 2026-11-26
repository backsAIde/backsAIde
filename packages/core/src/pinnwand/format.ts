/**
 * The Pinnwand (6.8): backsAIde's own format for an infinite board of cards and connections, file extension
 * `.pinnwand`, described in `docs/formate/pinnwand.md`. Obsidian's JSON Canvas (`.canvas`) is only imported and
 * exported (jsoncanvas.ts); this is what the app stores and edits.
 *
 * Reading keeps everything: every field of every card and connection (also fields a later version adds), the order of
 * the fields and of the top-level keys. Writing produces one fixed layout (two spaces, one card or connection per
 * line, `JSON.stringify` for every value, a newline at the end), so a file this app wrote comes back byte for byte;
 * a file in another layout is only rewritten when something in it changed (the live room compares the canonical form).
 */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** One card or connection: its fields in file order (`id` included). Values are plain JSON. */
export interface CanvasItem {
  id: string;
  fields: [string, Json][];
}

/** A board in memory (identifiers stay "canvas" in the code; the format is the Pinnwand). */
export interface CanvasDoc {
  /** Top-level keys in file order, values for every key but the two lists (named `nodes` and `edges` here). */
  top: [string, Json][];
  /** Which of the lists the file has, in file order (`nodes` = cards, `edges` = connections). */
  order: string[];
  nodes: CanvasItem[];
  edges: CanvasItem[];
}

export const PINNWAND_FORMAT = 'backsaide-pinnwand';
export const PINNWAND_VERSION = 1;
/** Names of the two lists in the file. */
export const LIST = { nodes: 'karten', edges: 'verbindungen' } as const;
export type ListKey = keyof typeof LIST;

export const CANVAS_LIMITS = {
  /** Characters of a file (the live limit of a note). */
  chars: 1_500_000,
  nodes: 10_000,
  edges: 20_000,
  /** Length of an id. */
  id: 256,
  /** Fields of one card or connection, and of the top level. */
  fields: 64,
  /** Length of a field name. */
  key: 200,
  /** Nesting of a value below a field. */
  depth: 20,
} as const;

export class CanvasError extends Error {
  constructor(readonly reason: string) {
    super(`invalid board: ${reason}`);
  }
}

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function depthOk(v: unknown, left: number): boolean {
  if (typeof v !== 'object' || v === null) return true;
  if (left <= 0) return false;
  if (Array.isArray(v)) return v.every((x) => depthOk(x, left - 1));
  return Object.values(v).every((x) => depthOk(x, left - 1));
}

/** One card or connection of a parsed JSON object (shared with the JSON Canvas import). */
export function readItem(raw: unknown, what: string): CanvasItem {
  if (!isObj(raw)) throw new CanvasError(`${what} is not an object`);
  const id = raw.id;
  if (typeof id !== 'string' || id === '' || id.length > CANVAS_LIMITS.id) throw new CanvasError(`${what} without a valid id`);
  const keys = Object.keys(raw);
  if (keys.length > CANVAS_LIMITS.fields) throw new CanvasError(`${what} with too many fields`);
  const fields: [string, Json][] = [];
  for (const k of keys) {
    if (k.length > CANVAS_LIMITS.key) throw new CanvasError('field name too long');
    const v = raw[k];
    // `zusatz` holds imported fields one level deeper (review 6.8, R68-4).
    if (!depthOk(v, CANVAS_LIMITS.depth + (k === 'zusatz' ? 1 : 0))) throw new CanvasError('value nested too deeply');
    fields.push([k, v as Json]);
  }
  return { id, fields };
}

/**
 * The parsed JSON with every text well-formed (review 6.8, R68-5): a lone UTF-16 surrogate (a JSON escape like
 * `\ud83d`) cannot travel through Yjs's UTF-8 encoding and would read differently on the server and on every peer; it
 * becomes U+FFFD here once, so the stored text, the room and all peers agree. Keys like `__proto__` stay own keys.
 */
function wellFormed(s: string): string {
  let out = '';
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0xd800 || c > 0xdfff) continue;
    const next = s.charCodeAt(i + 1);
    if (c <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      i++;
      continue;
    }
    out += `${s.slice(from, i)}�`;
    from = i + 1;
  }
  return from === 0 ? s : out + s.slice(from);
}

export function wellFormedJson(v: unknown): unknown {
  if (typeof v === 'string') return wellFormed(v);
  if (Array.isArray(v)) return v.map(wellFormedJson);
  if (isObj(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) Object.defineProperty(out, wellFormed(k), { value: wellFormedJson(x), enumerable: true, writable: true, configurable: true });
    return out;
  }
  return v;
}

/** JSON.parse and well-formed texts; null when it is no JSON or nested beyond what the stack allows. */
export function parseJsonText(text: string): unknown {
  try {
    return wellFormedJson(JSON.parse(text));
  } catch {
    throw new CanvasError('not JSON');
  }
}

/** Reads a JSON object with two item lists (`names`: the file names of the card and connection lists). */
export function readLists(raw: unknown, names: { nodes: string; edges: string }): CanvasDoc {
  if (!isObj(raw)) throw new CanvasError('not an object');
  const doc: CanvasDoc = { top: [], order: [], nodes: [], edges: [] };
  const keys = Object.keys(raw);
  if (keys.length > CANVAS_LIMITS.fields) throw new CanvasError('too many top-level keys');
  for (const k of keys) {
    const v = raw[k];
    const list: ListKey | null = k === names.nodes ? 'nodes' : k === names.edges ? 'edges' : null;
    if (list) {
      if (!Array.isArray(v)) throw new CanvasError(`${k} is not a list`);
      if (v.length > CANVAS_LIMITS[list]) throw new CanvasError(`too many ${k}`);
      const items = v.map((x) => readItem(x, list === 'nodes' ? 'card' : 'connection'));
      const seen = new Set<string>();
      for (const it of items) {
        if (seen.has(it.id)) throw new CanvasError(`duplicate id in ${k}`);
        seen.add(it.id);
      }
      doc[list] = items;
      doc.order.push(list);
      doc.top.push([list, null]);
      continue;
    }
    if (k === 'nodes' || k === 'edges') throw new CanvasError(`reserved key ${k}`);
    if (k.length > CANVAS_LIMITS.key) throw new CanvasError('field name too long');
    if (!depthOk(v, CANVAS_LIMITS.depth + (k === 'zusatz' ? 1 : 0))) throw new CanvasError('value nested too deeply');
    doc.top.push([k, v as Json]);
  }
  return doc;
}

/** Reads a `.pinnwand` file. Throws `CanvasError` for anything that is no Pinnwand this app can keep intact. */
export function parsePinnwand(text: string): CanvasDoc {
  if (text.length > CANVAS_LIMITS.chars) throw new CanvasError('too large');
  let raw: unknown;
  try {
    raw = parseJsonText(text);
  } catch {
    throw new CanvasError('not JSON');
  }
  if (!isObj(raw)) throw new CanvasError('not an object');
  if (raw.format !== PINNWAND_FORMAT) throw new CanvasError('not a Pinnwand');
  if (raw.version !== PINNWAND_VERSION) throw new CanvasError('unknown version');
  return readLists(raw, LIST);
}

/** A new board with the format fields and both lists. */
export function emptyPinnwand(): CanvasDoc {
  return { top: [['format', PINNWAND_FORMAT], ['version', PINNWAND_VERSION], ['nodes', null], ['edges', null]], order: ['nodes', 'edges'], nodes: [], edges: [] };
}

/** True when `text` is a Pinnwand this app can show and edit. */
export function isPinnwandText(text: string): boolean {
  try {
    parsePinnwand(text);
    return true;
  } catch {
    return false;
  }
}

export function itemLine(it: CanvasItem): string {
  return `{${it.fields.map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(k === 'id' ? it.id : v)}`).join(',')}}`;
}

/** Writes a board in the Pinnwand layout. A list missing in the file and still empty stays missing. */
export function serializePinnwand(doc: CanvasDoc): string {
  const keys = doc.top.map(([k]) => k);
  const tail: ListKey[] = [];
  if (!keys.includes('nodes') && doc.nodes.length > 0) tail.push('nodes');
  if (!keys.includes('edges') && doc.edges.length > 0) tail.push('edges');
  const values = new Map(doc.top);
  const lines = [...keys, ...tail].map((k) => {
    if (k === 'nodes' || k === 'edges') {
      const list = doc[k];
      const name = JSON.stringify(LIST[k]);
      if (list.length === 0) return `  ${name}: []`;
      return `  ${name}: [\n${list.map((x) => `    ${itemLine(x)}`).join(',\n')}\n  ]`;
    }
    return `  ${JSON.stringify(k)}: ${JSON.stringify(values.get(k) ?? null)}`;
  });
  return lines.length === 0 ? '{}\n' : `{\n${lines.join(',\n')}\n}\n`;
}

/** The text the app would write for `text` without any change, or null when it is no valid Pinnwand. */
export function canonicalPinnwand(text: string): string | null {
  try {
    return serializePinnwand(parsePinnwand(text));
  } catch {
    return null;
  }
}

/** A new, empty `.pinnwand` file. */
export const EMPTY_PINNWAND = serializePinnwand(emptyPinnwand());

/** Value of a field of a card or connection. */
export function fieldOf(it: CanvasItem, key: string): Json | undefined {
  for (const [k, v] of it.fields) if (k === key) return v;
  return undefined;
}

/** Vault paths file cards point at (`datei`, with `abschnitt`). */
export function fileRefs(doc: CanvasDoc): { id: string; file: string; subpath: string }[] {
  const out: { id: string; file: string; subpath: string }[] = [];
  for (const n of doc.nodes) {
    const file = fieldOf(n, 'datei');
    if (fieldOf(n, 'art') === 'datei' && typeof file === 'string' && file !== '') {
      const sub = fieldOf(n, 'abschnitt');
      out.push({ id: n.id, file, subpath: typeof sub === 'string' ? sub : '' });
    }
  }
  return out;
}

/** Points every file card at `from` (exact vault path) to `to`; the number of cards changed. */
export function renameFileRefs(doc: CanvasDoc, from: string, to: string): number {
  let n = 0;
  for (const it of doc.nodes) {
    if (fieldOf(it, 'art') !== 'datei' || fieldOf(it, 'datei') !== from) continue;
    it.fields = it.fields.map(([k, v]) => [k, k === 'datei' ? to : v]);
    n++;
  }
  return n;
}

const str = (v: Json | undefined): string => (typeof v === 'string' ? v : '');
const short = (s: string, n: number): string => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};

/**
 * A board as readable Markdown (Claude's `read_pinnwand` and the Markdown export): every card with its kind, place
 * and content, then every connection. File cards name their path only; what a file holds is never read here.
 */
export function canvasOutline(doc: CanvasDoc, maxText = 2000): string {
  const name = new Map<string, string>();
  const lines: string[] = [`Pinnwand: ${doc.nodes.length} cards, ${doc.edges.length} connections.`, '', '## Cards'];
  for (const n of doc.nodes) {
    const art = str(fieldOf(n, 'art')) || 'unbekannt';
    const at = ['x', 'y', 'breite', 'hoehe'].map((k) => fieldOf(n, k)).map((v) => (typeof v === 'number' ? Math.round(v) : '?'));
    const color = str(fieldOf(n, 'farbe'));
    let what: string;
    if (art === 'text') what = short(str(fieldOf(n, 'text')), maxText);
    else if (art === 'datei') what = `${str(fieldOf(n, 'datei'))}${str(fieldOf(n, 'abschnitt'))}`;
    else if (art === 'link') what = str(fieldOf(n, 'url'));
    else if (art === 'gruppe') what = str(fieldOf(n, 'titel')) || '(no title)';
    else what = '';
    name.set(n.id, short(what, 60) || n.id);
    lines.push(`- ${art} \`${n.id}\` at ${at[0]},${at[1]} size ${at[2]}×${at[3]}${color ? ` colour ${color}` : ''}: ${what}`);
  }
  lines.push('', '## Connections');
  for (const e of doc.edges) {
    const from = str(fieldOf(e, 'von'));
    const to = str(fieldOf(e, 'nach'));
    const fromEnd = str(fieldOf(e, 'vonEnde')) || 'keins';
    const toEnd = str(fieldOf(e, 'nachEnde')) || 'pfeil';
    const arrow = fromEnd === 'pfeil' && toEnd === 'pfeil' ? '↔' : toEnd === 'pfeil' ? '→' : fromEnd === 'pfeil' ? '←' : '—';
    const label = str(fieldOf(e, 'beschriftung'));
    lines.push(`- ${name.get(from) ?? from} ${arrow} ${name.get(to) ?? to}${label ? ` (${short(label, 200)})` : ''}`);
  }
  if (doc.edges.length === 0) lines.push('(none)');
  return lines.join('\n');
}
