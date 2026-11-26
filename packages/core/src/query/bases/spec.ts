import { ExprError, parseExpr, type Expr } from './expr.js';
import { YamlError, isYamlMap, parseYaml, type YamlMap, type YamlValue } from './yaml.js';

/**
 * The `.base` file format (help.obsidian.md/bases/syntax): `filters`, `formulas`, `properties`, `summaries`, `views`.
 * Read into a checked structure with compiled expressions. Unknown keys of a view are kept as its options (row height,
 * card size, image property …), as Obsidian lets views keep their own settings there.
 */

export class BaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BaseError';
  }
}

export type FilterNode = { t: 'expr'; src: string; e: Expr } | { t: 'and' | 'or' | 'not'; items: FilterNode[] };

export type Direction = 'ASC' | 'DESC';

export interface ViewSpec {
  type: string;
  name: string;
  limit: number | null;
  filters: FilterNode | null;
  /** Property ids in their canonical form (`name`, `file.name`, `formula.x`). */
  order: string[];
  sort: { property: string; direction: Direction }[];
  groupBy: { property: string; direction: Direction } | null;
  /** Group keys as text, null for "no value". */
  groupOrder: (string | null)[] | null;
  summaries: Record<string, string>;
  options: Record<string, YamlValue>;
}

export interface CompiledFormula {
  src: string;
  e: Expr | null;
  error: string | null;
}

export interface BaseSpec {
  filters: FilterNode | null;
  formulas: Map<string, CompiledFormula>;
  /** Display names by canonical property id. */
  displayNames: Map<string, string>;
  summaries: Map<string, CompiledFormula>;
  views: ViewSpec[];
}

export const BASE_LIMITS = { formulas: 200, views: 50, filterNodes: 500, order: 100, sorts: 20, chars: 256 * 1024 } as const;

/** `note.x` → `x`; `file.x` and `formula.x` stay. Brackets (`note["a b"]`) are accepted too. */
export function canonicalProperty(id: string): string {
  const t = id.trim();
  const br = /^(note|file|formula)\[(?:"([^"]*)"|'([^']*)')\]$/.exec(t);
  if (br) return br[1] === 'note' ? (br[2] ?? br[3] ?? '') : `${br[1]}.${br[2] ?? br[3] ?? ''}`;
  if (t.startsWith('note.')) return t.slice(5);
  return t;
}

export function propertyKind(id: string): { kind: 'note' | 'file' | 'formula'; name: string } {
  if (id.startsWith('file.')) return { kind: 'file', name: id.slice(5) };
  if (id.startsWith('formula.')) return { kind: 'formula', name: id.slice(8) };
  return { kind: 'note', name: id };
}

function compile(src: string, dql: boolean): CompiledFormula {
  try {
    return { src, e: parseExpr(src, { dql }), error: null };
  } catch (e) {
    if (e instanceof ExprError) return { src, e: null, error: `${e.message} (position ${e.pos + 1})` };
    throw e;
  }
}

/** A filter tree from YAML: a statement string or an object with exactly one of `and`, `or`, `not`. */
export function parseFilter(v: YamlValue, where: string, count: { n: number } = { n: 0 }, depth = 0): FilterNode | null {
  if (v === null) return null;
  if (++count.n > BASE_LIMITS.filterNodes) throw new BaseError('too many filters');
  if (depth > 30) throw new BaseError('filters nested too deeply');
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    const src = String(v);
    const c = compile(src, false);
    if (!c.e) throw new BaseError(`filter "${src.slice(0, 80)}" in ${where}: ${c.error ?? 'invalid'}`);
    return { t: 'expr', src, e: c.e };
  }
  if (Array.isArray(v)) return { t: 'and', items: v.map((x) => parseFilter(x, where, count, depth + 1)).filter((x): x is FilterNode => x !== null) };
  const keys = Object.keys(v);
  if (keys.length !== 1 || !['and', 'or', 'not'].includes(keys[0] as string)) throw new BaseError(`a filter in ${where} needs exactly one of "and", "or", "not"`);
  const k = keys[0] as 'and' | 'or' | 'not';
  const list = v[k] ?? null;
  const items = Array.isArray(list) ? list : list === null ? [] : [list];
  return { t: k, items: items.map((x) => parseFilter(x, where, count, depth + 1)).filter((x): x is FilterNode => x !== null) };
}

const asStr = (v: YamlValue | undefined): string | null => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : null);

function direction(v: YamlValue | undefined): Direction {
  return typeof v === 'string' && v.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
}

function parseView(v: YamlValue, i: number, count: { n: number }): ViewSpec {
  if (!isYamlMap(v)) throw new BaseError(`view ${i + 1} must be a map`);
  const type = asStr(v.type) ?? 'table';
  const name = asStr(v.name) ?? `${type[0]?.toUpperCase() ?? ''}${type.slice(1)}`;
  const where = `view "${name}"`;
  const lim = v.limit;
  const limit = typeof lim === 'number' && Number.isFinite(lim) && lim >= 0 ? Math.min(Math.trunc(lim), 1_000_000) : null;
  const order = Array.isArray(v.order) ? v.order.map(asStr).filter((x): x is string => !!x).map(canonicalProperty).slice(0, BASE_LIMITS.order) : [];
  const sortRaw = Array.isArray(v.sort) ? v.sort : isYamlMap(v.sort) ? [v.sort] : [];
  const sort = sortRaw.flatMap((s) => {
    if (typeof s === 'string') return [{ property: canonicalProperty(s), direction: 'ASC' as Direction }];
    if (!isYamlMap(s)) return [];
    const p = asStr(s.property ?? s.column ?? null);
    return p ? [{ property: canonicalProperty(p), direction: direction(s.direction) }] : [];
  }).slice(0, BASE_LIMITS.sorts);
  let groupBy: ViewSpec['groupBy'] = null;
  if (typeof v.groupBy === 'string') groupBy = { property: canonicalProperty(v.groupBy), direction: 'ASC' };
  else if (isYamlMap(v.groupBy)) {
    const p = asStr(v.groupBy.property ?? null);
    if (p) groupBy = { property: canonicalProperty(p), direction: direction(v.groupBy.direction) };
  }
  const groupOrder = Array.isArray(v.groupOrder) ? v.groupOrder.map((x) => (x === null ? null : asStr(x) ?? '')).slice(0, 500) : null;
  const summaries: Record<string, string> = {};
  if (isYamlMap(v.summaries)) for (const [k, x] of Object.entries(v.summaries)) {
    const s = asStr(x);
    if (s) Object.defineProperty(summaries, canonicalProperty(k), { value: s, enumerable: true, writable: true, configurable: true });
  }
  const options: Record<string, YamlValue> = {};
  for (const [k, x] of Object.entries(v)) {
    if (['type', 'name', 'limit', 'filters', 'order', 'sort', 'groupBy', 'groupOrder', 'summaries'].includes(k)) continue;
    Object.defineProperty(options, k, { value: x, enumerable: true, writable: true, configurable: true });
  }
  return { type, name, limit, filters: parseFilter(v.filters ?? null, where, count), order, sort, groupBy, groupOrder, summaries, options };
}

/** Reads a base; throws BaseError (with the YAML line when the YAML itself is broken). */
export function parseBase(src: string): BaseSpec {
  if (src.length > BASE_LIMITS.chars) throw new BaseError('base file too large');
  let doc: YamlValue;
  try {
    doc = parseYaml(src);
  } catch (e) {
    if (e instanceof YamlError) throw new BaseError(`YAML: ${e.message}`);
    throw e;
  }
  if (doc === null) doc = {} as YamlMap;
  if (!isYamlMap(doc)) throw new BaseError('a base must be a YAML map');
  return specOf(doc);
}

/**
 * The checked structure of a view definition in the shape of the `.base` keys (used for `.base` files and code blocks,
 * and for the own `.ansicht` format, which is mapped to this shape first: ansicht.ts).
 */
export function specOf(doc: YamlMap): BaseSpec {
  const count = { n: 0 };
  const formulas = new Map<string, CompiledFormula>();
  if (doc.formulas !== undefined && doc.formulas !== null) {
    if (!isYamlMap(doc.formulas)) throw new BaseError('"formulas" must be a map');
    const entries = Object.entries(doc.formulas);
    if (entries.length > BASE_LIMITS.formulas) throw new BaseError('too many formulas');
    for (const [k, x] of entries) formulas.set(k, compile(asStr(x) ?? '', false));
  }
  const displayNames = new Map<string, string>();
  if (isYamlMap(doc.properties)) for (const [k, x] of Object.entries(doc.properties)) {
    if (isYamlMap(x)) {
      const d = asStr(x.displayName ?? null);
      if (d !== null) displayNames.set(canonicalProperty(k), d);
    }
  }
  const summaries = new Map<string, CompiledFormula>();
  if (isYamlMap(doc.summaries)) for (const [k, x] of Object.entries(doc.summaries)) summaries.set(k, compile(asStr(x) ?? '', false));
  const viewsRaw = doc.views === undefined || doc.views === null ? [] : doc.views;
  if (!Array.isArray(viewsRaw)) throw new BaseError('"views" must be a list');
  if (viewsRaw.length > BASE_LIMITS.views) throw new BaseError('too many views');
  const views = viewsRaw.map((v, i) => parseView(v, i, count));
  return { filters: parseFilter(doc.filters ?? null, 'filters', count), formulas, displayNames, summaries, views };
}
