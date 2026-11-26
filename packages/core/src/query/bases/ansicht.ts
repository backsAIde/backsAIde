import { BASE_LIMITS, BaseError, specOf, type BaseSpec } from './spec.js';
import { YamlError, isYamlMap, parseYaml, type YamlMap, type YamlValue } from './yaml.js';

/**
 * The Ansicht (6.8): backsAIde's own format for database views over notes, file extension `.ansicht`, described in
 * `docs/formate/ansicht.md`. JSON with own German keys and a version; the formula language inside is the one of 6.7.
 * Obsidian's `.base` files (YAML) are only imported (`baseToAnsicht`) and exported (`ansichtToBase`).
 *
 *   { "format": "backsaide-ansicht", "version": 1,
 *     "filter": <Filter>, "formeln": { name: Ausdruck }, "eigenschaften": { id: { "anzeigename": … } },
 *     "zusammenfassungen": { name: Ausdruck },
 *     "ansichten": [ { "art": "tabelle" | "karten" | "liste" | "kanban", "name", "filter", "spalten": [id],
 *                      "sortierung": [{ "eigenschaft", "richtung": "auf" | "ab" }], "gruppierung": { "eigenschaft", "richtung" },
 *                      "grenze": n, "zusammenfassungen": { id: name }, "optionen": { … } } ],
 *     "zusatz": { … } }
 *   Filter: "Ausdruck" | { "und": [Filter] } | { "oder": [Filter] } | { "nicht": [Filter] }
 */

export const ANSICHT_FORMAT = 'backsaide-ansicht';
export const ANSICHT_VERSION = 1;

type J = YamlValue;
const map = (): YamlMap => Object.create(null) as YamlMap;
const own = (o: YamlMap, k: string, v: J): void => {
  Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
};

/** A value of a lookup table, own keys only ("toString" or "constructor" are no entries; review 6.8, R68-2). */
const look = (m: Record<string, string>, k: string): string | undefined => (Object.hasOwn(m, k) ? m[k] : undefined);

const ART: Record<string, string> = { table: 'tabelle', cards: 'karten', list: 'liste', kanban: 'kanban' };
const ART_BACK: Record<string, string> = Object.fromEntries(Object.entries(ART).map(([a, b]) => [b, a]));
const DIR: Record<string, string> = { ASC: 'auf', DESC: 'ab' };
const DIR_BACK: Record<string, string> = { auf: 'ASC', ab: 'DESC' };
const FILTER: Record<string, string> = { and: 'und', or: 'oder', not: 'nicht' };
const FILTER_BACK: Record<string, string> = { und: 'and', oder: 'or', nicht: 'not' };

function depth(v: unknown, left: number): boolean {
  if (typeof v !== 'object' || v === null) return true;
  if (left <= 0) return false;
  return (Array.isArray(v) ? v : Object.values(v)).every((x) => depth(x, left - 1));
}

/** A parsed JSON value as YAML-like data (objects without prototype, so `__proto__` stays a key). */
function fromJson(v: unknown): J {
  if (Array.isArray(v)) return v.map(fromJson);
  if (typeof v === 'object' && v !== null) {
    const m = map();
    for (const [k, x] of Object.entries(v)) own(m, k, fromJson(x));
    return m;
  }
  return v as J;
}

function filterTo(f: J, names: Record<string, string>): J {
  if (!isYamlMap(f)) return f;
  const out = map();
  for (const [k, x] of Object.entries(f)) own(out, look(names, k) ?? k, Array.isArray(x) ? x.map((y) => filterTo(y, names)) : x);
  return out;
}

function mapKeys(m: J, names: Record<string, string>): J {
  if (!isYamlMap(m)) return m;
  const out = map();
  for (const [k, x] of Object.entries(m)) own(out, look(names, k) ?? k, x);
  return out;
}

function sortTo(list: J, prop: string, dirKey: string, propBack: string, dirBack: string, dirs: Record<string, string>): J {
  if (!Array.isArray(list)) return list;
  return list.map((s) => {
    if (!isYamlMap(s)) return s;
    const out = map();
    for (const [k, x] of Object.entries(s)) {
      if (k === prop) own(out, propBack, x);
      else if (k === dirKey) own(out, dirBack, typeof x === 'string' ? (look(dirs, x) ?? x) : x);
      else own(out, k, x);
    }
    return out;
  });
}

const VIEW_TO_BASE: Record<string, string> = { name: 'name', filter: 'filters', spalten: 'order', grenze: 'limit', zusammenfassungen: 'summaries' };
const VIEW_TO_ANSICHT: Record<string, string> = Object.fromEntries(Object.entries(VIEW_TO_BASE).map(([a, b]) => [b, a]));

/** An Ansicht (parsed JSON) in the shape of `.base` keys. */
function toBaseShape(a: YamlMap): YamlMap {
  const out = map();
  if (a.filter !== undefined) own(out, 'filters', filterTo(a.filter, FILTER_BACK));
  if (a.formeln !== undefined) own(out, 'formulas', a.formeln);
  if (isYamlMap(a.eigenschaften)) {
    const p = map();
    for (const [k, x] of Object.entries(a.eigenschaften)) own(p, k, mapKeys(x, { anzeigename: 'displayName' }));
    own(out, 'properties', p);
  }
  if (a.zusammenfassungen !== undefined) own(out, 'summaries', a.zusammenfassungen);
  if (Array.isArray(a.ansichten)) {
    own(out, 'views', a.ansichten.map((v) => {
      if (!isYamlMap(v)) return v;
      const view = map();
      for (const [k, x] of Object.entries(v)) {
        if (k === 'art') own(view, 'type', typeof x === 'string' ? (look(ART_BACK, x) ?? x) : x);
        else if (k === 'filter') own(view, 'filters', filterTo(x, FILTER_BACK));
        else if (k === 'sortierung') own(view, 'sort', sortTo(x, 'eigenschaft', 'richtung', 'property', 'direction', DIR_BACK));
        else if (k === 'gruppierung') own(view, 'groupBy', (sortTo([x], 'eigenschaft', 'richtung', 'property', 'direction', DIR_BACK) as J[])[0] ?? null);
        else if (k === 'reihenfolgeGruppen') own(view, 'groupOrder', x);
        else if (k === 'optionen' && isYamlMap(x)) for (const [ok, ox] of Object.entries(x)) own(view, ok, ox);
        else own(view, look(VIEW_TO_BASE, k) ?? k, x);
      }
      return view;
    }));
  }
  return out;
}

/** A `.base` document (YAML data) in the shape of an Ansicht. Unknown keys go to `zusatz` (top) or `optionen` (views). */
function toAnsichtShape(b: YamlMap): YamlMap {
  const out = map();
  own(out, 'format', ANSICHT_FORMAT);
  own(out, 'version', ANSICHT_VERSION);
  const extra = map();
  for (const [k, x] of Object.entries(b)) {
    if (k === 'filters') own(out, 'filter', filterTo(x, FILTER));
    else if (k === 'formulas') own(out, 'formeln', x);
    else if (k === 'properties' && isYamlMap(x)) {
      const p = map();
      for (const [pk, px] of Object.entries(x)) own(p, pk, mapKeys(px, { displayName: 'anzeigename' }));
      own(out, 'eigenschaften', p);
    } else if (k === 'summaries') own(out, 'zusammenfassungen', x);
    else if (k === 'views' && Array.isArray(x)) {
      own(out, 'ansichten', x.map((v) => {
        if (!isYamlMap(v)) return v;
        const view = map();
        const options = map();
        for (const [vk, vx] of Object.entries(v)) {
          if (vk === 'type') own(view, 'art', typeof vx === 'string' ? (look(ART, vx) ?? vx) : vx);
          else if (vk === 'filters') own(view, 'filter', filterTo(vx, FILTER));
          else if (vk === 'sort') own(view, 'sortierung', sortTo(vx, 'property', 'direction', 'eigenschaft', 'richtung', DIR));
          else if (vk === 'groupBy') own(view, 'gruppierung', (sortTo([vx], 'property', 'direction', 'eigenschaft', 'richtung', DIR) as J[])[0] ?? null);
          else if (vk === 'groupOrder') own(view, 'reihenfolgeGruppen', vx);
          else if (look(VIEW_TO_ANSICHT, vk) !== undefined) own(view, look(VIEW_TO_ANSICHT, vk) as string, vx);
          else own(options, vk, vx);
        }
        if (Object.keys(options).length > 0) own(view, 'optionen', options);
        return view;
      }));
    } else own(extra, k, x);
  }
  if (Object.keys(extra).length > 0) own(out, 'zusatz', extra);
  return out;
}

/** The parsed Ansicht data; throws BaseError when it is no Ansicht this app can read. */
export function readAnsicht(text: string): YamlMap {
  if (text.length > BASE_LIMITS.chars) throw new BaseError('view file too large');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BaseError('not JSON');
  }
  if (!depth(raw, 40)) throw new BaseError('nested too deeply');
  const a = fromJson(raw);
  if (!isYamlMap(a) || a.format !== ANSICHT_FORMAT) throw new BaseError('not an Ansicht (format "backsaide-ansicht")');
  if (a.version !== ANSICHT_VERSION) throw new BaseError('unknown version of the Ansicht format');
  return a;
}

/** Reads a `.ansicht` file into the checked structure the engine runs. */
export function parseAnsicht(text: string): BaseSpec {
  return specOf(toBaseShape(readAnsicht(text)));
}

/** JSON text of Ansicht data (two spaces, newline at the end). */
export function ansichtText(a: YamlMap): string {
  return `${JSON.stringify(a, null, 2)}\n`;
}

/** A new, empty Ansicht with one table (`name`: the table's name). */
export function emptyAnsicht(name: string): string {
  return ansichtText(fromJson({ format: ANSICHT_FORMAT, version: ANSICHT_VERSION, ansichten: [{ art: 'tabelle', name, spalten: ['file.name'] }] }) as YamlMap);
}

/** Import: an Obsidian `.base` file (YAML) as Ansicht text. Throws BaseError when it is no readable base. */
export function baseToAnsicht(yaml: string): string {
  if (yaml.length > BASE_LIMITS.chars) throw new BaseError('base file too large');
  let doc: YamlValue;
  try {
    doc = parseYaml(yaml);
  } catch (e) {
    if (e instanceof YamlError) throw new BaseError(`YAML: ${e.message}`);
    throw e;
  }
  if (doc === null) doc = map();
  if (!isYamlMap(doc)) throw new BaseError('a base must be a YAML map');
  // Checked like a base before it is converted (an invalid formula is refused here, not later).
  specOf(doc);
  return ansichtText(toAnsichtShape(doc));
}

/** YAML in block style for `.base` export: maps and lists in blocks, every text double-quoted (JSON is valid YAML). */
function yaml(v: J, indent: string): string {
  if (Array.isArray(v)) {
    if (v.length === 0) return ' []';
    return v.map((x) => {
      if (isYamlMap(x) && Object.keys(x).length > 0) {
        const inner = yaml(x, `${indent}  `);
        return `\n${indent}- ${inner.slice(indent.length + 3)}`;
      }
      return `\n${indent}-${yaml(x, `${indent}  `)}`;
    }).join('');
  }
  if (isYamlMap(v)) {
    const keys = Object.keys(v);
    if (keys.length === 0) return ' {}';
    return keys.map((k) => `\n${indent}${/^[A-Za-z_][A-Za-z0-9_.]*$/.test(k) ? k : JSON.stringify(k)}:${yaml(v[k] as J, `${indent}  `)}`).join('');
  }
  return ` ${JSON.stringify(v)}`;
}

/** Export: an Ansicht as an Obsidian `.base` file (YAML). */
export function ansichtToBase(text: string): string {
  const shape = toBaseShape(readAnsicht(text));
  const extra = readAnsicht(text).zusatz;
  if (isYamlMap(extra)) for (const [k, x] of Object.entries(extra)) if (!(k in shape)) own(shape, k, x);
  return `${yaml(shape, '').slice(1)}\n`;
}

/** True for the path of a view file of the app. */
export const isAnsichtPath = (path: string): boolean => /\.ansicht$/i.test(path);
/** True for an Obsidian base file (imported, not edited as such). */
export const isBasePath = (path: string): boolean => /\.base$/i.test(path);
