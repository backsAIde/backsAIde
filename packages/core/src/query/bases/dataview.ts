import type { PropertyValue } from '../../frontmatter.js';
import { Budget, sortCompare, type BaseHost } from './evaluate.js';
import { ExprError, parseExpr, type Expr } from './expr.js';
import { BaseRun, type BaseColumn, type BaseGroup, type BaseResult, type BaseRow } from './engine.js';
import type { BaseSpec } from './spec.js';
import { parseTask, type TaskItem, type TasksResult } from './tasks.js';
import { EvalError, isEmptyVal, textUpTo, truthy, type BaseDoc, type Val } from './values.js';

const toText = (v: Val): string => textUpTo(v, 100_000, true);

/**
 * A subset of Dataview's query language (DQL, blacksmithgu.github.io/obsidian-dataview/queries/structure) on the Bases
 * engine, without JavaScript: `TABLE [WITHOUT ID] expr [AS name], …`, `LIST [WITHOUT ID] [expr]`, `TASK`, then
 * `FROM` (`#tag`, `"folder"`, `[[note]]` for notes linking there, `outgoing([[note]])`, `and`, `or`, `-`/`!`, brackets),
 * `WHERE`, `SORT expr [ASC|DESC], …`, `GROUP BY expr [AS name]`, `LIMIT n`. Expressions use Dataview's spelling
 * (`=`, `and`, `or`, `[[links]]`, `date(today)`, `dur(1 day)`) and its common functions (evaluate.ts, dqlCall).
 * Not supported (error): `FLATTEN`, `CALENDAR`, `dataviewjs`, lambdas.
 */

export class DqlError extends Error {}

type Source =
  | { t: 'tag'; tag: string }
  | { t: 'folder'; path: string }
  | { t: 'link'; target: string; out: boolean }
  | { t: 'and' | 'or'; a: Source; b: Source }
  | { t: 'not'; a: Source };

export interface DqlQuery {
  kind: 'table' | 'list' | 'task';
  withoutId: boolean;
  columns: { e: Expr; label: string }[];
  from: Source | null;
  where: Expr[];
  sort: { e: Expr; desc: boolean }[];
  group: { e: Expr; label: string } | null;
  limit: number | null;
}

const CLAUSE = /\b(FROM|WHERE|SORT|GROUP\s+BY|LIMIT|FLATTEN)\b/gi;

/** Splits at top-level commas (outside quotes, brackets, parentheses). */
function splitTop(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let q: string | null = null;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (q) {
      cur += c;
      if (c === '\\') {
        cur += s[i + 1] ?? '';
        i++;
      } else if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    if (depth === 0 && c === sep) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim() !== '') out.push(cur);
  return out;
}

/** Positions of clause keywords outside quotes and brackets. */
function clauses(src: string): { kw: string; body: string }[] {
  const marks: { at: number; kw: string; len: number }[] = [];
  let depth = 0;
  let q: string | null = null;
  const inside: boolean[] = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i] as string;
    inside[i] = q !== null || depth > 0;
    if (q) {
      if (c === '\\') i++;
      else if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
  }
  for (const m of src.matchAll(CLAUSE)) {
    if (m.index !== undefined && !inside[m.index]) marks.push({ at: m.index, kw: (m[1] ?? '').toUpperCase().replace(/\s+/g, ' '), len: m[0].length });
  }
  const out: { kw: string; body: string }[] = [{ kw: 'HEAD', body: src.slice(0, marks[0]?.at ?? src.length) }];
  marks.forEach((m, i) => out.push({ kw: m.kw, body: src.slice(m.at + m.len, marks[i + 1]?.at ?? src.length) }));
  return out;
}

function expr(src: string, what: string): Expr {
  try {
    return parseExpr(src.trim(), { dql: true });
  } catch (e) {
    if (e instanceof ExprError) throw new DqlError(`${what}: ${e.message}`);
    throw e;
  }
}

function parseSource(src: string): Source {
  let i = 0;
  const s = src.trim();
  const ws = (): void => {
    while (/\s/.test(s[i] ?? '')) i++;
  };
  const word = (w: string): boolean => {
    ws();
    if (s.slice(i, i + w.length).toLowerCase() === w && !/[\w]/.test(s[i + w.length] ?? '')) {
      i += w.length;
      return true;
    }
    return false;
  };
  const atom = (depth: number): Source => {
    if (depth > 30) throw new DqlError('FROM nested too deeply');
    ws();
    const c = s[i];
    if (c === '-' || c === '!') {
      i++;
      return { t: 'not', a: atom(depth + 1) };
    }
    if (c === '(') {
      i++;
      const inner = or(depth + 1);
      ws();
      if (s[i] !== ')') throw new DqlError('FROM: expected ")"');
      i++;
      return inner;
    }
    if (c === '#') {
      const m = /^#([\p{L}\p{N}_\-/]+)/u.exec(s.slice(i));
      if (!m) throw new DqlError('FROM: invalid tag');
      i += m[0].length;
      return { t: 'tag', tag: m[1] ?? '' };
    }
    if (c === '"') {
      const end = s.indexOf('"', i + 1);
      if (end < 0) throw new DqlError('FROM: unterminated text');
      const path = s.slice(i + 1, end);
      i = end + 1;
      return { t: 'folder', path };
    }
    if (s.startsWith('[[', i)) {
      const end = s.indexOf(']]', i);
      if (end < 0) throw new DqlError('FROM: unterminated link');
      const target = s.slice(i + 2, end).split('|')[0]?.split('#')[0] ?? '';
      i = end + 2;
      return { t: 'link', target, out: false };
    }
    if (word('outgoing')) {
      ws();
      if (s[i] !== '(') throw new DqlError('FROM: expected "(" after outgoing');
      i++;
      const inner = atom(depth + 1);
      ws();
      if (s[i] !== ')' || inner.t !== 'link') throw new DqlError('FROM: outgoing() needs a [[link]]');
      i++;
      return { t: 'link', target: inner.target, out: true };
    }
    throw new DqlError(`FROM: unexpected "${s.slice(i, i + 20)}"`);
  };
  const and = (depth: number): Source => {
    let a = atom(depth);
    while (word('and')) a = { t: 'and', a, b: atom(depth) };
    return a;
  };
  const or = (depth: number): Source => {
    let a = and(depth);
    while (word('or')) a = { t: 'or', a, b: and(depth) };
    return a;
  };
  const out = or(0);
  ws();
  if (i < s.length) throw new DqlError(`FROM: unexpected "${s.slice(i, i + 20)}"`);
  return out;
}

/**
 * `expr AS name` at the top level (outside quotes and brackets), found in one scan from the left (review 6.7, R67-2:
 * no backtracking regular expression over the query). The last `AS` wins.
 */
function alias(src: string, quoted: boolean): { expr: string; name: string } | null {
  const s = src.trim();
  let depth = 0;
  let q: string | null = null;
  let at = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (q) {
      if (c === '\\') i++;
      else if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") q = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (depth === 0 && /\s/.test(c) && (s[i + 1] ?? '').toLowerCase() === 'a' && (s[i + 2] ?? '').toLowerCase() === 's' && /\s/.test(s[i + 3] ?? '')) at = i;
  }
  if (at < 0) return null;
  const before = s.slice(0, at).trim();
  const name = s.slice(at + 3).trim();
  if (!before) return null;
  const first = name[0];
  if (quoted && name.length >= 2 && (first === '"' || first === "'") && name.endsWith(first) && !name.slice(1, -1).includes(first)) return { expr: before, name: name.slice(1, -1).trim() };
  if (/^[\p{L}\p{N}_-][\p{L}\p{N}_ -]*$/u.test(name) && (quoted || !name.includes(' '))) return { expr: before, name };
  return null;
}

/** `expr ASC|DESC` (also ASCENDING, DESCENDING): the last word decides. */
function direction(src: string): { expr: string; desc: boolean } | null {
  const s = src.trim();
  let i = s.length - 1;
  while (i >= 0 && !/\s/.test(s[i] as string)) i--;
  if (i < 0) return null;
  const word = s.slice(i + 1).toUpperCase();
  if (!['ASC', 'ASCENDING', 'DESC', 'DESCENDING'].includes(word)) return null;
  const before = s.slice(0, i).trim();
  return before ? { expr: before, desc: word.startsWith('DESC') } : null;
}

const label = (src: string): string => src.trim().replace(/\s+/g, ' ').slice(0, 100);

export function parseDql(src: string): DqlQuery {
  if (src.length > 8000) throw new DqlError('query too long');
  const text = src.replace(/\r\n/g, '\n').trim();
  const parts = clauses(text);
  const head = (parts[0]?.body ?? '').trim();
  const hm = /^(TABLE|LIST|TASK|CALENDAR)\b(\s+WITHOUT\s+ID\b)?([\s\S]*)$/i.exec(head);
  if (!hm) throw new DqlError('a query starts with TABLE, LIST or TASK');
  const kind = (hm[1] ?? '').toLowerCase();
  if (kind === 'calendar') throw new DqlError('CALENDAR is not supported');
  const q: DqlQuery = { kind: kind as DqlQuery['kind'], withoutId: !!hm[2], columns: [], from: null, where: [], sort: [], group: null, limit: null };
  const rest = (hm[3] ?? '').trim();
  if (q.kind === 'table' && rest) {
    for (const c of splitTop(rest, ',')) {
      const m = alias(c, true);
      q.columns.push({ e: expr(m ? m.expr : c, 'TABLE'), label: m ? m.name : label(c) });
    }
  } else if (q.kind === 'list' && rest) q.columns.push({ e: expr(rest, 'LIST'), label: label(rest) });
  else if (rest) throw new DqlError('TASK takes no expression');
  for (const p of parts.slice(1)) {
    const body = p.body.trim();
    switch (p.kw) {
      case 'FROM':
        if (q.from) throw new DqlError('only one FROM');
        q.from = parseSource(body);
        break;
      case 'WHERE': q.where.push(expr(body, 'WHERE')); break;
      case 'SORT':
        for (const s of splitTop(body, ',')) {
          const m = direction(s);
          q.sort.push({ e: expr(m ? m.expr : s, 'SORT'), desc: m?.desc === true });
        }
        break;
      case 'GROUP BY': {
        const m = alias(body, false);
        q.group = { e: expr(m ? m.expr : body, 'GROUP BY'), label: m ? m.name : label(body) };
        break;
      }
      case 'LIMIT': {
        const n = Number(body);
        if (!Number.isInteger(n) || n < 0) throw new DqlError('LIMIT needs a whole number');
        q.limit = n;
        break;
      }
      default: throw new DqlError(`${p.kw} is not supported`);
    }
  }
  return q;
}

/** `rows.x` inside a grouped TABLE means the field of each row (shown per row here). */
function unrows(e: Expr): Expr {
  switch (e.t) {
    case 'member':
      if (e.obj.t === 'id' && e.obj.name === 'rows') return { t: 'id', name: e.name };
      return { ...e, obj: unrows(e.obj) };
    case 'index': return { ...e, obj: unrows(e.obj), index: unrows(e.index) };
    case 'list': return { ...e, items: e.items.map(unrows) };
    case 'obj': return { ...e, entries: e.entries.map(([k, v]) => [k, unrows(v)] as [string, Expr]) };
    case 'call': return { ...e, args: e.args.map(unrows) };
    case 'method': return { ...e, obj: unrows(e.obj), args: e.args.map(unrows) };
    case 'unary': return { ...e, arg: unrows(e.arg) };
    case 'bin': return { ...e, a: unrows(e.a), b: unrows(e.b) };
    default: return e;
  }
}

const EMPTY_SPEC: BaseSpec = { filters: null, formulas: new Map(), displayNames: new Map(), summaries: new Map(), views: [] };

export type DqlResult = { kind: 'table' | 'list'; result: BaseResult } | { kind: 'task'; tasks: TasksResult };

/** `maxRows`: only that many rows are built (review 6.7c, R67C-3); `total` still counts all. */
export function runDql(q: DqlQuery, host: BaseHost, budget: Budget = new Budget(), maxRows = Infinity): DqlResult {
  const run = new BaseRun(EMPTY_SPEC, host, budget, true);
  const ev = run.ev;
  const from = host.thisDoc?.path ?? '';
  const inSource = (s: Source, d: BaseDoc): boolean => {
    budget.step(1);
    switch (s.t) {
      case 'tag': {
        const w = s.tag.toLowerCase();
        return d.tags.some((t) => t.toLowerCase() === w || t.toLowerCase().startsWith(`${w}/`));
      }
      case 'folder': {
        const p = s.path.replace(/^\/+|\/+$/g, '');
        if (p === '') return true;
        return d.path === p || d.path === `${p}.md` || d.path.startsWith(`${p}/`);
      }
      case 'link': {
        const target = s.target === '' ? host.thisDoc : ev.fileOf({ k: 'link', target: s.target, subpath: '', display: null }, from);
        if (!target) return false;
        if (!s.out) return ev.hasLink(d, { k: 'file', doc: target });
        return ev.hasLink(target, { k: 'file', doc: d });
      }
      case 'and': return inSource(s.a, d) && inSource(s.b, d);
      case 'or': return inSource(s.a, d) || inSource(s.b, d);
      case 'not': return !inSource(s.a, d);
    }
  };
  const safe = (e: Expr, d: BaseDoc): Val | EvalError => {
    try {
      return ev.evaluate(e, run.scope(d));
    } catch (err) {
      if (err instanceof EvalError) return err;
      throw err;
    }
  };
  const keep = (d: BaseDoc): boolean => q.where.every((w) => {
    const v = safe(w, d);
    if (v instanceof EvalError) {
      run.errors.add(`WHERE: ${v.message}`);
      return false;
    }
    return truthy(v);
  });
  const sortRows = <T>(rows: T[], docOf: (r: T) => BaseDoc): T[] => {
    if (!q.sort.length) return rows;
    const keys = new Map(rows.map((r) => [r, q.sort.map((s) => {
      const v = safe(s.e, docOf(r));
      return v instanceof EvalError ? null : v;
    })]));
    return [...rows].sort((a, b) => {
      const ka = keys.get(a) as Val[];
      const kb = keys.get(b) as Val[];
      for (let i = 0; i < q.sort.length; i++) {
        const x = ka[i] ?? null;
        const y = kb[i] ?? null;
        if (isEmptyVal(x) || isEmptyVal(y)) {
          if (isEmptyVal(x) && isEmptyVal(y)) continue;
          return isEmptyVal(x) ? 1 : -1;
        }
        const c = sortCompare(ev, x, y);
        if (c) return q.sort[i]?.desc ? -c : c;
      }
      return 0;
    });
  };

  const pages = host.docs.filter((d) => (!q.from || inSource(q.from, d)));

  if (q.kind === 'task') {
    // Each task is a row: its fields, plus the page's fields under file.*.
    const rows: { doc: BaseDoc; item: TaskItem }[] = [];
    for (const page of pages) for (const t of page.tasks ?? []) {
      const item = parseTask(page.path, t);
      const props: Record<string, PropertyValue> = { text: item.description, completed: t.done, checked: t.status !== ' ', status: t.status, line: t.line + 1, due: item.due, scheduled: item.scheduled, start: item.start, completion: item.doneDate, created: item.created, tags: item.tags };
      rows.push({ doc: { ...page, properties: { ...page.properties, ...props } }, item });
    }
    let kept = sortRows(rows.filter((r) => keep(r.doc)), (r) => r.doc);
    const total = kept.length;
    if (q.limit !== null) kept = kept.slice(0, q.limit);
    const groups = new Map<string, TaskItem[]>();
    for (const r of kept) {
      const name = q.group ? toText((() => {
        const v = safe(q.group.e, r.doc);
        return v instanceof EvalError ? null : v;
      })()) : r.item.path;
      const g = groups.get(name);
      if (g) g.push(r.item);
      else groups.set(name, [r.item]);
    }
    return { kind: 'task', tasks: { total, groups: [...groups.entries()].map(([name, tasks]) => ({ name, tasks })) } };
  }

  let docs = sortRows(pages.filter(keep), (d) => d);
  if (!q.sort.length) docs = [...docs].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const total = docs.length;
  if (q.limit !== null) docs = docs.slice(0, q.limit);
  if (docs.length > maxRows) docs = docs.slice(0, maxRows);
  const cols = q.columns.map((c) => ({ ...c, e: q.group ? unrows(c.e) : c.e }));
  const columns: BaseColumn[] = [
    ...(q.withoutId ? [] : [{ id: 'file.link', label: q.kind === 'table' ? (q.group ? q.group.label : 'File') : 'File', kind: 'file' as const }]),
    ...cols.map((c, i) => ({ id: `dql.${i}`, label: c.label, kind: 'formula' as const })),
  ];
  const rows: BaseRow[] = docs.map((d) => ({
    path: d.path,
    cells: [...(q.withoutId ? [] : [run.cell({ k: 'file', doc: d }, d.path)]), ...cols.map((c) => run.cell(safe(c.e, d), d.path))],
    props: {},
  }));
  let groups: BaseGroup[] | null = null;
  if (q.group) {
    const g = q.group;
    const by = new Map<string, { val: Val; rows: number[] }>();
    docs.forEach((d, i) => {
      const v0 = safe(g.e, d);
      const v = v0 instanceof EvalError ? null : v0;
      const key = isEmptyVal(v) ? '\u0000' : toText(v);
      const e = by.get(key);
      if (e) e.rows.push(i);
      else by.set(key, { val: v, rows: [i] });
    });
    groups = [...by.entries()].sort(([ka, a], [kb, b]) => (ka === '\u0000' ? 1 : kb === '\u0000' ? -1 : sortCompare(ev, a.val, b.val))).map(([k, e]) => ({ key: run.cell(e.val, from), value: k === '\u0000' ? null : k, rows: e.rows, summaries: null }));
  }
  const result: BaseResult = {
    views: [{ name: q.kind === 'table' ? 'Table' : 'List', type: q.kind }],
    view: { index: 0, name: q.kind === 'table' ? 'Table' : 'List', type: q.kind, options: {}, groupBy: null, sort: [], limit: q.limit, summaries: {} },
    columns,
    rows,
    groups,
    summaries: null,
    total,
    errors: [...run.errors].slice(0, 20),
  };
  return { kind: q.kind === 'table' ? 'table' : 'list', result };
}
