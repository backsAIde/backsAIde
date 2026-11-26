import type { PropertyValue } from '../../frontmatter.js';
import type { Expr } from './expr.js';
import { Budget, Evaluator, LimitError, aggregate, isDate, isDur, sortCompare, type BaseHost, type Scope } from './evaluate.js';
import { BaseError, canonicalProperty, propertyKind, type BaseSpec, type CompiledFormula, type Direction, type FilterNode, type ViewSpec } from './spec.js';
import type { YamlValue } from './yaml.js';
import { EvalError, baseName, durMs, fmtDate, fmtDur, isEmptyVal, textUpTo, truthy, type BaseDoc, type Val } from './values.js';

/**
 * Runs one view of a base over the rows the host offers (help.obsidian.md/bases/views): global and view filters joined
 * with AND, the toolbar search, sorting (several keys), the limit, grouping (with `groupOrder`), the columns of `order`
 * and the summaries (built-in and the base's own). The result is plain JSON for the page, the CSV export and MCP.
 */

export type Cell =
  | { t: 'null'; text: string }
  | { t: 'bool'; v: boolean; text: string }
  | { t: 'num'; v: number; text: string }
  | { t: 'text'; text: string }
  | { t: 'date'; v: number; time: boolean; text: string }
  | { t: 'dur'; ms: number; text: string }
  | { t: 'list'; items: Cell[]; text: string }
  | { t: 'link'; text: string; path: string | null }
  | { t: 'url'; text: string; href: string }
  | { t: 'image'; text: string; path?: string; href?: string; color?: string }
  | { t: 'icon'; text: string; name: string }
  | { t: 'html'; text: string }
  | { t: 'obj'; text: string }
  | { t: 'error'; text: string };

export interface BaseColumn {
  id: string;
  label: string;
  kind: 'note' | 'file' | 'formula';
}

export interface BaseRow {
  path: string;
  cells: Cell[];
  /** The note properties of the shown note columns as written (for editing in the table). */
  props: Record<string, PropertyValue>;
  /** Cards and Kanban: the value of the view's image property (`image: note.cover`). */
  image?: Cell;
}

export interface BaseGroup {
  key: Cell;
  /** The group value as text ('' for no value), as `groupOrder` and editing use it. */
  value: string | null;
  rows: number[];
  summaries: (Cell | null)[] | null;
}

export interface BaseResult {
  views: { name: string; type: string }[];
  view: { index: number; name: string; type: string; options: Record<string, YamlValue>; groupBy: { property: string; direction: Direction } | null; sort: { property: string; direction: Direction }[]; limit: number | null; summaries: Record<string, string> };
  columns: BaseColumn[];
  rows: BaseRow[];
  groups: BaseGroup[] | null;
  summaries: (Cell | null)[] | null;
  /** Rows that matched before the limit. */
  total: number;
  /** Problems worth showing (broken formulas, a failing filter); never text from files the reader cannot see. */
  errors: string[];
}

export interface RunOptions {
  /** View name or index (default: the first view). */
  view?: string | number;
  /** Toolbar search over the shown columns. */
  search?: string;
  /** Sorting chosen in the page (replaces the view's sorting for this run). */
  sort?: { property: string; direction: Direction }[];
  /** At most this many rows in the answer (on top of the view's limit; the page pages through big results). */
  maxRows?: number;
  budget?: Budget;
}

const DEFAULT_VIEW: ViewSpec = { type: 'table', name: 'Table', limit: null, filters: null, order: ['file.name'], sort: [], groupBy: null, groupOrder: null, summaries: {}, options: {} };

/** Built-in summaries (help.obsidian.md/bases/syntax, "Default Summary Formulas"). */
/** Most characters one cell shows. */
const CELL_TEXT = 100_000;
/** Text of a value for cells, search and groups, cut at CELL_TEXT. */
const toText = (v: Val): string => textUpTo(v, CELL_TEXT, true);

export const BUILTIN_SUMMARIES = ['Average', 'Min', 'Max', 'Sum', 'Range', 'Median', 'Stddev', 'Earliest', 'Latest', 'Checked', 'Unchecked', 'Empty', 'Filled', 'Unique'] as const;

export class BaseRun {
  readonly ev: Evaluator;
  private readonly memo = new Map<BaseDoc, Map<string, Val | EvalError>>();
  private readonly computing = new Set<string>();
  readonly errors = new Set<string>();

  constructor(
    readonly spec: BaseSpec,
    readonly host: BaseHost,
    budget: Budget,
    dql = false,
  ) {
    this.ev = new Evaluator(host, budget, dql);
  }

  scope(doc: BaseDoc | null): Scope {
    return { doc, formula: (name) => (doc ? this.formula(doc, name) : null) };
  }

  formula(doc: BaseDoc, name: string): Val {
    let m = this.memo.get(doc);
    if (!m) {
      m = new Map();
      this.memo.set(doc, m);
    }
    const hit = m.get(name);
    if (hit instanceof EvalError) throw hit;
    if (hit !== undefined) return hit;
    const f: CompiledFormula | undefined = this.spec.formulas.get(name);
    if (!f) throw new EvalError(`unknown formula "${name}"`);
    if (!f.e) throw new EvalError(`formula "${name}": ${f.error ?? 'invalid'}`);
    const key = `${doc.path}\u0000${name}`;
    if (this.computing.has(key)) throw new EvalError(`formula "${name}" refers to itself`);
    this.computing.add(key);
    try {
      const v = this.ev.evaluate(f.e, this.scope(doc));
      m.set(name, v);
      return v;
    } catch (e) {
      if (e instanceof EvalError) m.set(name, e);
      throw e;
    } finally {
      this.computing.delete(key);
    }
  }

  /** The value of a property id for a row (note property, file property or formula). */
  value(doc: BaseDoc, id: string): Val {
    const { kind, name } = propertyKind(id);
    if (kind === 'formula') return this.formula(doc, name);
    if (kind === 'file') return this.ev.fileField(doc, name);
    return this.ev.prop(doc, name);
  }

  /** Like value(), with errors as an error value instead of an exception. */
  safeValue(doc: BaseDoc, id: string): Val | EvalError {
    try {
      return this.value(doc, id);
    } catch (e) {
      if (e instanceof EvalError) return e;
      throw e;
    }
  }

  test(f: FilterNode, doc: BaseDoc): boolean {
    switch (f.t) {
      case 'expr': {
        try {
          return truthy(this.ev.evaluate(f.e, this.scope(doc)));
        } catch (e) {
          if (!(e instanceof EvalError)) throw e;
          this.errors.add(`filter ${f.src.slice(0, 80)}: ${e.message}`);
          return false;
        }
      }
      case 'and': return f.items.every((x) => this.test(x, doc));
      case 'or': return f.items.some((x) => this.test(x, doc));
      case 'not': return !f.items.some((x) => this.test(x, doc));
    }
  }

  /**
   * A value as a JSON cell; links carry a path only when they resolve to a file the reader may read. Every cell of the
   * answer is counted against the memory budget (review 6.7c, R67C-3: one big value shown in many columns and rows made
   * answers of hundreds of MB without any limit).
   */
  cell(v: Val | EvalError, from: string, depth = 0): Cell {
    const c = this.cellOf(v, from, depth);
    if (depth === 0) this.ev.budget.textAlloc(cellSize(c));
    return c;
  }

  private cellOf(v: Val | EvalError, from: string, depth: number): Cell {
    if (v instanceof EvalError) return { t: 'error', text: v.message };
    if (v === null || v === undefined) return { t: 'null', text: '' };
    if (typeof v === 'boolean') return { t: 'bool', v, text: v ? 'true' : 'false' };
    if (typeof v === 'number') return { t: 'num', v, text: String(v) };
    // A cell shows at most CELL_TEXT characters (review 6.7, R67-3: a list of references to one big text would make
    // an answer of gigabytes).
    if (typeof v === 'string') return { t: 'text', text: v.length > CELL_TEXT ? v.slice(0, CELL_TEXT) : v };
    if (Array.isArray(v)) {
      const items: Cell[] = [];
      let len = 0;
      for (const x of depth > 4 ? [] : v.slice(0, 1000)) {
        if (len >= CELL_TEXT) break;
        const c = this.cell(x, from, depth + 1);
        len += c.text.length + 2;
        items.push(c);
      }
      const text = items.map((c) => c.text).join(', ');
      return { t: 'list', items, text: text.length > CELL_TEXT ? text.slice(0, CELL_TEXT) : text };
    }
    switch (v.k) {
      case 'date': return { t: 'date', v: v.ms, time: v.time, text: fmtDate(v) };
      case 'dur': return { t: 'dur', ms: durMs(v), text: fmtDur(v) };
      case 'link': {
        const d = this.ev.resolveLink(v.target, from);
        const text = v.display !== null ? toText(v.display) : d ? baseName(d.path) : v.target + v.subpath;
        return { t: 'link', text, path: d ? d.path : null };
      }
      case 'file': case 'ctx': return { t: 'link', text: baseName(v.doc.path), path: v.doc.path };
      case 'url': return { t: 'url', text: v.display !== null ? toText(v.display) : v.href, href: v.href };
      case 'image': {
        const src = v.src;
        const text = toText(src);
        if (typeof src === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(src.trim())) return { t: 'image', text, color: src.trim() };
        if (src !== null && typeof src === 'object' && !Array.isArray(src) && src.k === 'url') return { t: 'image', text, href: src.href };
        if (typeof src === 'string' && /^https?:\/\//i.test(src.trim())) return { t: 'image', text, href: src.trim() };
        const target = src !== null && typeof src === 'object' && !Array.isArray(src) && src.k === 'link' ? src.target : text.replace(/^!?\[\[|\]\]$/g, '');
        return { t: 'image', text, path: target };
      }
      case 'icon': return { t: 'icon', text: v.name, name: v.name };
      case 'html': return { t: 'html', text: v.html };
      case 'regex': return { t: 'text', text: v.re.toString() };
      case 'obj': return { t: 'obj', text: toText(v) };
    }
  }

  summary(name: string, values: Val[]): Cell | null {
    const custom = this.spec.summaries.get(name);
    try {
      if (custom) {
        if (!custom.e) return { t: 'error', text: custom.error ?? 'invalid summary' };
        return this.cell(this.ev.evaluate(custom.e as Expr, { doc: null, values }), this.host.thisDoc?.path ?? '');
      }
      const nums = values.filter((x): x is number => typeof x === 'number' && !Number.isNaN(x));
      const dates = values.filter(isDate);
      const n = (x: number | null): Cell | null => (x === null ? null : { t: 'num', v: x, text: String(Math.round(x * 1e6) / 1e6) });
      switch (name.toLowerCase()) {
        case 'average': return n(aggregate('mean', nums));
        case 'min': return n(aggregate('min', nums));
        case 'max': return n(aggregate('max', nums));
        case 'sum': return n(aggregate('sum', nums));
        case 'median': return n(aggregate('median', nums));
        case 'stddev': return n(aggregate('stddev', nums));
        case 'range': {
          if (dates.length && dates.length >= nums.length) {
            const ms = dates.map((d) => d.ms);
            const all = !dates.some((d) => d.time);
            const span = Math.max(...ms) - Math.min(...ms);
            return this.cell(all ? { k: 'dur', months: 0, days: Math.round(span / 86_400_000), ms: 0 } : { k: 'dur', months: 0, days: 0, ms: span }, '');
          }
          return nums.length ? n(Math.max(...nums) - Math.min(...nums)) : null;
        }
        case 'earliest': return dates.length ? this.cell(dates.reduce((a, b) => (b.ms < a.ms ? b : a)), '') : null;
        case 'latest': return dates.length ? this.cell(dates.reduce((a, b) => (b.ms > a.ms ? b : a)), '') : null;
        case 'checked': return n(values.filter((x) => x === true).length);
        case 'unchecked': return n(values.filter((x) => x === false || x === null).length);
        case 'empty': return n(values.filter((x) => isEmptyVal(x)).length);
        case 'filled': return n(values.filter((x) => !isEmptyVal(x)).length);
        case 'unique': {
          const seen = new Set<string>();
          for (const x of values) if (!isEmptyVal(x)) seen.add(`${isDate(x) ? 'd' : isDur(x) ? 'u' : typeof x}:${toText(x)}`);
          return n(seen.size);
        }
        default: return { t: 'error', text: `unknown summary "${name}"` };
      }
    } catch (e) {
      if (e instanceof EvalError) return { t: 'error', text: e.message };
      throw e;
    }
  }
}

export function chooseView(spec: BaseSpec, view: string | number | undefined): { index: number; view: ViewSpec } {
  if (spec.views.length === 0) return { index: 0, view: DEFAULT_VIEW };
  if (typeof view === 'number' && spec.views[view]) return { index: view, view: spec.views[view] as ViewSpec };
  if (typeof view === 'string' && view !== '') {
    const i = spec.views.findIndex((v) => v.name === view);
    if (i < 0) {
      const ci = spec.views.findIndex((v) => v.name.toLowerCase() === view.toLowerCase());
      if (ci < 0) throw new BaseError(`no view "${view.slice(0, 80)}"`);
      return { index: ci, view: spec.views[ci] as ViewSpec };
    }
    return { index: i, view: spec.views[i] as ViewSpec };
  }
  return { index: 0, view: spec.views[0] as ViewSpec };
}

export function columnLabel(spec: BaseSpec, id: string): string {
  const d = spec.displayNames.get(id);
  if (d !== undefined) return d;
  const { kind, name } = propertyKind(id);
  return kind === 'note' ? name : kind === 'file' ? `file ${name}` : name;
}

/** Runs a view. Throws BaseError (no such view), LimitError (time, steps, memory). */
export function runBase(spec: BaseSpec, host: BaseHost, opts: RunOptions = {}): BaseResult {
  const budget = opts.budget ?? new Budget();
  const run = new BaseRun(spec, host, budget);
  const { index, view } = chooseView(spec, opts.view);
  const order = view.order.length ? view.order : ['file.name'];
  const columns: BaseColumn[] = order.map((id) => ({ id, label: columnLabel(spec, id), kind: propertyKind(id).kind }));
  for (const [name, f] of spec.formulas) if (f.error && order.includes(`formula.${name}`)) run.errors.add(`formula ${name}: ${f.error}`);

  // Filter: global AND view.
  let docs = host.docs.filter((d) => {
    budget.step(1);
    return (!spec.filters || run.test(spec.filters, d)) && (!view.filters || run.test(view.filters, d));
  });

  // Values of the shown columns (formulas once per row).
  const values = new Map<BaseDoc, (Val | EvalError)[]>();
  const valuesOf = (d: BaseDoc): (Val | EvalError)[] => {
    let v = values.get(d);
    if (!v) {
      v = order.map((id) => run.safeValue(d, id));
      values.set(d, v);
    }
    return v;
  };

  const term = (opts.search ?? '').trim().toLowerCase().slice(0, 200);
  if (term) docs = docs.filter((d) => valuesOf(d).some((v) => !(v instanceof EvalError) && toText(v).toLowerCase().includes(term)));

  const sort = opts.sort ?? view.sort;
  if (sort.length) {
    // Keys once per row (empty values and errors as null), then a sort of the decorated rows.
    const dec = docs.map((d) => ({ d, k: sort.map((s) => {
      const v = run.safeValue(d, s.property);
      return v instanceof EvalError || isEmptyVal(v) ? null : v;
    }) }));
    budget.step(docs.length * Math.ceil(Math.log2(docs.length + 1)) * sort.length);
    dec.sort((a, b) => {
      for (let i = 0; i < sort.length; i++) {
        const x = a.k[i] ?? null;
        const y = b.k[i] ?? null;
        // Empty values stay at the end in both directions.
        if (x === null || y === null) {
          if (x === y) continue;
          return x === null ? 1 : -1;
        }
        const c = sortCompare(run.ev, x, y);
        if (c !== 0) return (sort[i] as { direction: Direction }).direction === 'DESC' ? -c : c;
      }
      return 0;
    });
    docs = dec.map((x) => x.d);
  } else docs = [...docs].sort((a, b) => NATURAL.compare(a.path, b.path));

  const total = docs.length;
  if (view.limit !== null) docs = docs.slice(0, view.limit);
  const shown = docs.slice(0, opts.maxRows ?? docs.length);

  const imageOpt = view.options.image;
  const imageId = typeof imageOpt === 'string' && imageOpt.trim() !== '' ? canonicalProperty(imageOpt) : null;
  const rows: BaseRow[] = shown.map((d) => {
    const props: Record<string, PropertyValue> = {};
    for (const c of columns) if (c.kind === 'note') {
      const key = Object.keys(d.properties).find((k) => k === c.id) ?? Object.keys(d.properties).find((k) => k.toLowerCase() === c.id.toLowerCase());
      if (key !== undefined) Object.defineProperty(props, c.id, { value: d.properties[key] ?? null, enumerable: true, writable: true, configurable: true });
    }
    const img = imageId ? run.safeValue(d, imageId) : null;
    return { path: d.path, cells: valuesOf(d).map((v) => run.cell(v, d.path)), props, ...(imageId && img !== null ? { image: run.cell(img, d.path) } : {}) };
  });

  const summaryNames = columns.map((c) => view.summaries[c.id] ?? null);
  const anySummary = summaryNames.some((s) => s !== null);
  const summarize = (list: BaseDoc[]): (Cell | null)[] => summaryNames.map((name, ci) => (name ? run.summary(name, list.map((d) => {
    const v = valuesOf(d)[ci];
    return v instanceof EvalError || v === undefined ? null : v;
  })) : null));

  let groups: BaseGroup[] | null = null;
  if (view.groupBy) {
    const g = view.groupBy;
    const byKey = new Map<string, { val: Val; docs: BaseDoc[]; idx: number[] }>();
    docs.forEach((d, i) => {
      const v0 = run.safeValue(d, g.property);
      const v = v0 instanceof EvalError ? null : v0;
      const key = isEmptyVal(v) ? '\u0000' : toText(v);
      let e = byKey.get(key);
      if (!e) {
        e = { val: isEmptyVal(v) ? null : v, docs: [], idx: [] };
        byKey.set(key, e);
      }
      e.docs.push(d);
      if (i < shown.length) e.idx.push(i);
    });
    let entries = [...byKey.entries()];
    if (view.groupOrder) {
      const out: [string, { val: Val; docs: BaseDoc[]; idx: number[] }][] = [];
      for (const want of view.groupOrder) {
        const key = want === null ? '\u0000' : want;
        const hit = entries.find(([k]) => k === key);
        out.push(hit ?? [key, { val: want, docs: [], idx: [] }]);
      }
      entries = out;
    } else {
      entries.sort(([ka, a], [kb, b]) => {
        if (ka === '\u0000' || kb === '\u0000') return ka === kb ? 0 : ka === '\u0000' ? 1 : -1;
        const c = sortCompare(run.ev, a.val, b.val);
        return g.direction === 'DESC' ? -c : c;
      });
    }
    groups = entries.map(([k, e]) => ({
      key: run.cell(e.val, host.thisDoc?.path ?? ''),
      value: k === '\u0000' ? null : k,
      rows: e.idx,
      summaries: anySummary ? summarize(e.docs) : null,
    }));
  }

  return {
    views: spec.views.length ? spec.views.map((v) => ({ name: v.name, type: v.type })) : [{ name: DEFAULT_VIEW.name, type: 'table' }],
    view: { index, name: view.name, type: view.type, options: view.options, groupBy: view.groupBy, sort, limit: view.limit, summaries: view.summaries },
    columns,
    rows,
    groups,
    summaries: anySummary ? summarize(docs) : null,
    total,
    errors: [...run.errors].slice(0, 20),
  };
}

/** Characters a cell adds to an answer (texts of the cell and its items, paths, addresses). */
export function cellSize(c: Cell): number {
  let n = c.text.length + 16;
  if (c.t === 'list') for (const x of c.items) n += cellSize(x);
  if (c.t === 'link' && c.path) n += c.path.length;
  if ((c.t === 'url' || c.t === 'image') && 'href' in c && c.href) n += c.href.length;
  if (c.t === 'image' && c.path) n += c.path.length;
  return n;
}

const NATURAL = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * One CSV cell, safe for spreadsheets (review 6.7c, R67C-5; review 6.8c): a cell that starts (after spaces) with a
 * formula character (`= + - @`, TAB, CR) gets a leading apostrophe; every cell with `"` `,` `;` TAB CR LF is quoted,
 * whatever the separator of the spreadsheet (German Excel splits at `;`). A quoted cell is never split, so its inside
 * keeps its text unchanged (no apostrophe after separators).
 */
export function csvCell(s: string): string {
  let i = 0;
  while (s.charAt(i) === ' ') i++;
  const safe = i < s.length && '=+-@\t\r'.includes(s.charAt(i)) ? `'${s}` : s;
  return /[",;\t\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** CSV (RFC 4180) of a result as shown; cells that a spreadsheet would run as a formula get a leading apostrophe. */
export function toCsv(r: BaseResult): string {
  const q = csvCell;
  const lines = [r.columns.map((c) => q(c.label)).join(',')];
  for (const i of orderOf(r)) {
    const row = r.rows[i];
    if (row) lines.push(row.cells.map((c) => q(c.text)).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** A Markdown table of a result as shown ("Copy to clipboard"). */
export function toMarkdown(r: BaseResult): string {
  const esc = (s: string): string => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const lines = [`| ${r.columns.map((c) => esc(c.label)).join(' | ')} |`, `| ${r.columns.map(() => '---').join(' | ')} |`];
  for (const i of orderOf(r)) {
    const row = r.rows[i];
    if (!row) continue;
    lines.push(`| ${row.cells.map((c, ci) => esc(c.t === 'link' && c.path && ci === 0 ? `[[${c.path.replace(/\.md$/i, '')}|${c.text}]]` : c.t === 'link' && c.path ? `[[${c.path.replace(/\.md$/i, '')}|${c.text}]]` : c.text)).join(' | ')} |`);
  }
  return `${lines.join('\n')}\n`;
}

/** Row indices in the order shown (grouped results group by group). */
function orderOf(r: BaseResult): number[] {
  if (!r.groups) return r.rows.map((_, i) => i);
  return r.groups.flatMap((g) => g.rows);
}

export { LimitError };
