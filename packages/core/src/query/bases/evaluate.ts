import { formatDate } from '../../datefmt.js';
import { parseDuration } from '../../datefmt.js';
import type { Expr } from './expr.js';
import type { StepMeter } from './regex.js';
import {
  DAY, EvalError, baseName, durMs, fmtDate, fromProperty, isEmptyVal, linkFrom, parseDateText, textUpTo, truthy, typeOf,
  type BaseDoc, type DateV, type DurV, type FileV, type LinkV, type ObjV, type Val,
} from './values.js';

/**
 * Evaluation of Bases expressions (help.obsidian.md/bases/functions) over one row. Everything a formula can do is in
 * this file: no host object is ever reachable from a formula, there is no dynamic code. Each step and each piece of
 * memory (text and list sizes) is counted by `Budget`; when a limit is reached the whole evaluation stops with
 * LimitError (time, steps, memory), while a type error stays in the cell that caused it (EvalError).
 *
 * Rights: everything a formula sees about other files comes from the host (`BaseHost`), which knows only the files the
 * reader may read. A link to a hidden note resolves like a link to a missing one.
 */

export class LimitError extends Error {
  constructor(readonly kind: 'time' | 'steps' | 'memory' | 'depth') {
    super(kind === 'time' ? 'the base took too long' : kind === 'steps' ? 'the base needs too many steps' : kind === 'depth' ? 'the formulas are nested too deeply' : 'the base needs too much memory');
    this.name = 'LimitError';
  }
}

export interface BudgetLimits {
  /** Wall clock limit of one evaluation of a base (ms). */
  timeMs: number;
  /** Interpreter steps of one evaluation. */
  steps: number;
  /** Characters one evaluation may create (a list entry counts as eight). */
  memory: number;
  /** Longest text and list a formula may make. */
  maxText: number;
  maxList: number;
}

export const DEFAULT_BUDGET: BudgetLimits = { timeMs: 1500, steps: 30_000_000, memory: 64_000_000, maxText: 1_000_000, maxList: 100_000 };

export class Budget implements StepMeter {
  private steps = 0;
  private mem = 0;
  private nextCheck = 4096;
  private readonly deadline: number;

  constructor(
    readonly limits: BudgetLimits = DEFAULT_BUDGET,
    private readonly clock: () => number = () => Date.now(),
  ) {
    this.deadline = clock() + limits.timeMs;
  }

  step(n: number): void {
    this.steps += n;
    if (this.steps > this.limits.steps) throw new LimitError('steps');
    if (this.steps >= this.nextCheck) {
      this.nextCheck = this.steps + 4096;
      if (this.clock() > this.deadline) throw new LimitError('time');
    }
  }

  textAlloc(n: number): void {
    this.mem += n;
    if (this.mem > this.limits.memory) throw new LimitError('memory');
  }

  /** Counts `n` characters or list items a formula creates. */
  alloc(n: number, kind: 'text' | 'list'): void {
    if (n > (kind === 'text' ? this.limits.maxText : this.limits.maxList)) throw new EvalError(kind === 'text' ? 'text too long' : 'list too long');
    // A list entry costs about eight times a character (a pointer); counting both alike let copies of big lists through
    // (review 6.7, R67-3).
    this.mem += kind === 'list' ? n * 8 : n;
    if (this.mem > this.limits.memory) throw new LimitError('memory');
  }

  get used(): { steps: number; memory: number } {
    return { steps: this.steps, memory: this.mem };
  }
}

/** What an evaluation may know about the vault: only files the reader may read. */
export interface BaseHost {
  /** Rows the base looks at (every readable file). */
  readonly docs: readonly BaseDoc[];
  /** The readable file a link written in `from` points at, else null (missing and hidden look the same). */
  resolve(target: string, from: string): BaseDoc | null;
  /** Readable files linking to `doc`. */
  backlinks(doc: BaseDoc): BaseDoc[];
  /** `this`: the file the base is shown for (the base file, the embedding note), or null. */
  readonly thisDoc: BaseDoc | null;
  /** "Now" for now() and today() (ms). */
  readonly now: number;
}

export interface Scope {
  doc: BaseDoc | null;
  locals?: { value?: Val; index?: Val; acc?: Val };
  values?: Val[];
  /** Formulas of the base, evaluated once per row (memo) with a check for cycles. */
  formula?(name: string): Val;
}

/** Deepest nesting of evaluations; far below the stack of Node (review 6.7, R67-4). */
const MAX_NESTING = 1000;
const ZERO_DUR: DurV = { k: 'dur', months: 0, days: 0, ms: 0 };
/** Text of a value inside formulas: never longer than the text limit (review 6.7, R67-3). */
const toText = (v: Val): string => textUpTo(v, DEFAULT_BUDGET.maxText, false);
/** Text for sorting and comparing: cut at the limit instead of failing. */
const keyText = (v: Val): string => textUpTo(v, 10_000, true);
const PROPS = new WeakMap<BaseDoc, Map<string, Val>>();
const PROPS_DQL = new WeakMap<BaseDoc, Map<string, Val>>();
const DATES = new Map<string, DateV | null>();

/** One evaluation run of a base: shared caches (link resolution, converted properties) and the budget. */
export class Evaluator {
  private readonly propCache: WeakMap<BaseDoc, Map<string, Val>>;
  private readonly linkSets = new WeakMap<BaseDoc, Set<string>>();
  private readonly resolved = new Map<string, BaseDoc | null>();
  private readonly paths: Map<string, BaseDoc>;

  constructor(
    readonly host: BaseHost,
    readonly budget: Budget,
    readonly dql = false,
  ) {
    this.paths = new Map(host.docs.map((d) => [d.path, d]));
    // Converted property values are kept with the (immutable) row across runs; values are never changed in place.
    this.propCache = dql ? PROPS_DQL : PROPS;
  }

  // ---------------------------------------------------------------- helpers

  resolveLink(target: string, from: string): BaseDoc | null {
    const dir = from.slice(0, from.lastIndexOf('/') + 1);
    const key = target === '' ? `\u0001${from}` : `${dir}\u0000${target}`;
    let r = this.resolved.get(key);
    if (r === undefined) {
      r = target === '' ? (this.paths.get(from) ?? null) : this.host.resolve(target, from);
      this.resolved.set(key, r);
    }
    this.budget.step(1);
    return r;
  }

  /** The file a value points at (file, link, `this`, path text), among the readable files. */
  fileOf(v: Val, from: string): BaseDoc | null {
    if (v === null) return null;
    if (typeof v === 'string') {
      const w = /^!?\[\[([^\]]+)\]\]$/.exec(v.trim());
      if (w) return this.fileOf(linkFrom(w[1] ?? ''), from);
      const exact = this.paths.get(v) ?? this.paths.get(`${v}.md`);
      return exact ?? this.resolveLink(v, from);
    }
    if (typeof v !== 'object' || Array.isArray(v)) return null;
    if (v.k === 'file' || v.k === 'ctx') return v.doc;
    if (v.k === 'link') return this.resolveLink(v.target, from);
    return null;
  }

  private linkSet(doc: BaseDoc): Set<string> {
    let s = this.linkSets.get(doc);
    if (!s) {
      s = new Set();
      for (const l of doc.links) {
        const t = this.resolveLink(l.target, doc.path);
        if (t) s.add(t.path);
      }
      this.linkSets.set(doc, s);
    }
    return s;
  }

  hasLink(doc: BaseDoc, other: Val): boolean {
    const target = this.fileOf(other, doc.path);
    if (target) return this.linkSet(doc).has(target.path);
    // An unresolved target (missing, or hidden from the reader): compare the link text as written.
    const text = typeof other === 'string' ? other : other !== null && typeof other === 'object' && !Array.isArray(other) && other.k === 'link' ? other.target : null;
    if (text === null) return false;
    const want = text.replace(/\.md$/i, '').toLowerCase();
    return doc.links.some((l) => l.target.replace(/\.md$/i, '').toLowerCase() === want && !this.resolveLink(l.target, doc.path));
  }

  prop(doc: BaseDoc, name: string): Val {
    let m = this.propCache.get(doc);
    if (!m) {
      m = new Map();
      this.propCache.set(doc, m);
    }
    const hit = m.get(name);
    if (hit !== undefined) return hit;
    let raw = Object.prototype.hasOwnProperty.call(doc.properties, name) ? doc.properties[name] : undefined;
    if (raw === undefined) {
      const lower = name.toLowerCase();
      const key = Object.keys(doc.properties).find((k) => k.toLowerCase() === lower || (this.dql && k.toLowerCase().replace(/\s+/g, '-') === lower));
      if (key !== undefined) raw = doc.properties[key];
      else if (doc.fields) {
        const fk = Object.keys(doc.fields).find((k) => k.toLowerCase() === lower || k.toLowerCase().replace(/\s+/g, '-') === lower);
        if (fk !== undefined) raw = doc.fields[fk];
      }
    }
    const v = fromProperty(raw);
    m.set(name, v);
    return v;
  }

  propsObj(doc: BaseDoc): ObjV {
    const map = new Map<string, Val>();
    for (const k of Object.keys(doc.properties)) map.set(k, this.prop(doc, k));
    return { k: 'obj', map };
  }

  text(s: string): string {
    this.budget.alloc(s.length, 'text');
    return s;
  }

  list(items: Val[]): Val[] {
    this.budget.alloc(items.length, 'list');
    return items;
  }

  /**
   * The values with lists spread one level, counted before anything is copied (review 6.7c, R67C-4): every item costs
   * a step and a list entry, so many references to one big list cannot multiply outside the budget.
   */
  flatCounted(vals: Val[]): Val[] {
    let total = 0;
    for (const v of vals) total += Array.isArray(v) ? v.length : 1;
    this.budget.step(total);
    this.budget.alloc(total, 'list');
    const out: Val[] = [];
    for (const v of vals) {
      if (Array.isArray(v)) for (const x of v) out.push(x);
      else out.push(v);
    }
    return out;
  }

  // ---------------------------------------------------------------- evaluation

/** Nesting of evaluations (formulas calling formulas, lambdas): a clean limit instead of a stack overflow (R67-4). */  private nesting = 0;  evaluate(e: Expr, s: Scope): Val {    if (this.nesting >= MAX_NESTING) throw new LimitError('depth');    this.nesting++;    try {      return this.evaluateNode(e, s);    } finally {      this.nesting--;    }  }  private evaluateNode(e: Expr, s: Scope): Val {    this.budget.step(1);
    switch (e.t) {
      case 'lit': return e.v;
      case 'list': return this.list(e.items.map((x) => this.evaluate(x, s)));
      case 'obj': {
        const map = new Map<string, Val>();
        for (const [k, x] of e.entries) map.set(k, this.evaluate(x, s));
        return { k: 'obj', map };
      }
      case 'regex': return { k: 'regex', re: e.re };
      case 'link': return linkFrom(e.target);
      case 'id': return this.ident(e.name, s);
      case 'member': {
        if (e.obj.t === 'id' && e.obj.name === 'formula' && !this.isLocal('formula', s)) return this.formulaValue(e.name, s);
        if (e.obj.t === 'id' && e.obj.name === 'note' && !this.isLocal('note', s) && s.doc) return this.prop(s.doc, e.name);
        return this.member(this.evaluate(e.obj, s), e.name);
      }
      case 'index': {
        const idx = this.evaluate(e.index, s);
        if (e.obj.t === 'id' && e.obj.name === 'formula' && typeof idx === 'string') return this.formulaValue(idx, s);
        if (e.obj.t === 'id' && (e.obj.name === 'note' || (this.dql && e.obj.name === 'row')) && typeof idx === 'string' && s.doc) return this.prop(s.doc, idx);
        return this.index(this.evaluate(e.obj, s), idx);
      }
      case 'unary': {
        const v = this.evaluate(e.arg, s);
        if (e.op === '!') return !truthy(v);
        if (typeof v === 'number') return -v;
        if (v !== null && typeof v === 'object' && !Array.isArray(v) && v.k === 'dur') return { k: 'dur', months: -v.months, days: -v.days, ms: -v.ms };
        if (v === null) return null;
        throw new EvalError(`cannot negate a ${typeOf(v)}`);
      }
      case 'bin': {
        if (e.op === '&&') {
          const a = this.evaluate(e.a, s);
          return truthy(a) ? truthy(this.evaluate(e.b, s)) : false;
        }
        if (e.op === '||') {
          const a = this.evaluate(e.a, s);
          return truthy(a) ? true : truthy(this.evaluate(e.b, s));
        }
        return this.binary(e.op, this.evaluate(e.a, s), this.evaluate(e.b, s));
      }
      case 'call': return this.call(e.name, e.args, s);
      case 'method': return this.method(e.obj, e.name, e.args, s);
    }
  }

  private isLocal(name: string, s: Scope): boolean {
    return !!s.locals && Object.prototype.hasOwnProperty.call(s.locals, name);
  }

  private formulaValue(name: string, s: Scope): Val {
    if (!s.formula) throw new EvalError(`formula "${name}" is not available here`);
    return s.formula(name);
  }

  private ident(name: string, s: Scope): Val {
    const l = s.locals;
    if (l && Object.prototype.hasOwnProperty.call(l, name)) return (l as Record<string, Val>)[name] ?? null;
    if (name === 'values' && s.values) return s.values;
    if (name === 'file') return s.doc ? { k: 'file', doc: s.doc } : null;
    if (name === 'this') return this.host.thisDoc ? { k: 'ctx', doc: this.host.thisDoc } : null;
    if (name === 'note') return s.doc ? this.propsObj(s.doc) : null;
    if (name === 'formula') throw new EvalError('use formula.name to read a formula');
    if (this.dql && name === 'row' && s.doc) return this.propsObj(s.doc);
    return s.doc ? this.prop(s.doc, name) : null;
  }

  // ---------------------------------------------------------------- fields

  member(v: Val, name: string): Val {
    if (v === null) return null;
    if (typeof v === 'string') return name === 'length' ? v.length : null;
    if (typeof v === 'number' || typeof v === 'boolean') return null;
    if (Array.isArray(v)) return name === 'length' ? v.length : null;
    switch (v.k) {
      case 'file': return this.fileField(v.doc, name);
      case 'ctx': return name === 'file' ? { k: 'file', doc: v.doc } : this.prop(v.doc, name);
      case 'date': {
        const d = new Date(v.ms);
        switch (name) {
          case 'year': return d.getFullYear();
          case 'month': return d.getMonth() + 1;
          case 'day': return d.getDate();
          case 'hour': return d.getHours();
          case 'minute': return d.getMinutes();
          case 'second': return d.getSeconds();
          case 'millisecond': return d.getMilliseconds();
          default: return null;
        }
      }
      case 'dur': {
        const ms = durMs(v);
        switch (name) {
          case 'years': return Math.trunc(ms / (365 * DAY));
          case 'months': return Math.trunc(ms / (30 * DAY));
          case 'weeks': return Math.trunc(ms / (7 * DAY));
          case 'days': return Math.trunc(ms / DAY);
          case 'hours': return Math.trunc(ms / 3_600_000);
          case 'minutes': return Math.trunc(ms / 60_000);
          case 'seconds': return Math.trunc(ms / 1000);
          case 'milliseconds': return ms;
          default: return null;
        }
      }
      case 'obj': return v.map.get(name) ?? null;
      case 'url': return name === 'length' ? v.href.length : null;
      default: return null;
    }
  }

  fileField(doc: BaseDoc, name: string): Val {
    const slash = doc.path.lastIndexOf('/');
    const fname = doc.path.slice(slash + 1);
    const dot = fname.lastIndexOf('.');
    switch (name) {
      // Dataview's file.name is the name without extension.
      case 'name': return this.dql ? baseName(doc.path) : fname;
      case 'basename': return baseName(doc.path);
      case 'path': return doc.path;
      case 'folder': return slash >= 0 ? doc.path.slice(0, slash) : '';
      case 'ext': return dot > 0 ? fname.slice(dot + 1) : '';
      case 'size': return doc.size;
      case 'ctime': return { k: 'date', ms: doc.ctime, time: true };
      case 'mtime': return { k: 'date', ms: doc.mtime, time: true };
      case 'tags': return this.list(dedupe(doc.tags.map((t) => `#${t}`)));
      case 'links': return this.list(doc.links.map((l) => ({ k: 'link', target: l.target, subpath: l.subpath, display: l.display }) as LinkV));
      case 'embeds': return this.list(doc.embeds.map((l) => ({ k: 'link', target: l.target, subpath: l.subpath, display: l.display }) as LinkV));
      case 'backlinks': case 'inlinks': return this.list(this.host.backlinks(doc).map((d) => ({ k: 'link', target: d.path, subpath: '', display: null }) as LinkV));
      case 'properties': case 'frontmatter': return this.propsObj(doc);
      case 'file': return { k: 'file', doc };
      // Dataview extras.
      case 'link': return { k: 'link', target: doc.path, subpath: '', display: null };
      case 'outlinks': return this.list(doc.links.map((l) => ({ k: 'link', target: l.target, subpath: l.subpath, display: l.display }) as LinkV));
      case 'etags': return this.list(dedupe(doc.tags.map((t) => `#${t}`)));
      case 'cday': return { k: 'date', ms: startOfDayMs(doc.ctime), time: false };
      case 'mday': return { k: 'date', ms: startOfDayMs(doc.mtime), time: false };
      case 'day': {
        const m = /(\d{4}-\d{2}-\d{2})/.exec(baseName(doc.path));
        return m ? parseDateText(m[1] ?? '') : null;
      }
      default: return null;
    }
  }

  index(v: Val, idx: Val): Val {
    if (v === null) return null;
    if (Array.isArray(v)) {
      if (typeof idx !== 'number' || !Number.isInteger(idx)) return null;
      return v[idx < 0 ? v.length + idx : idx] ?? null;
    }
    if (typeof v === 'string') return typeof idx === 'number' && Number.isInteger(idx) ? (v[idx] ?? null) : null;
    if (typeof idx === 'string') return this.member(v, idx);
    return null;
  }

  // ---------------------------------------------------------------- operators

  binary(op: string, a: Val, b: Val): Val {
    switch (op) {
      case '==': return this.equals(a, b);
      case '!=': return !this.equals(a, b);
      case '<': case '<=': case '>': case '>=': {
        const c = this.compare(a, b);
        if (c === null) return false;
        return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0;
      }
      case '+': return this.plus(a, b);
      case '-': return this.minus(a, b);
      case '*': case '/': case '%': {
        if (isDur(a) && typeof b === 'number' && op !== '%') {
          const f = op === '*' ? b : 1 / b;
          return { k: 'dur', months: a.months * f, days: a.days * f, ms: a.ms * f };
        }
        if (a === null || b === null) return null;
        const x = numberish(a);
        const y = numberish(b);
        if (x === null || y === null) throw new EvalError(`cannot use ${op} with ${typeOf(a)} and ${typeOf(b)}`);
        return op === '*' ? x * y : op === '/' ? x / y : x % y;
      }
      default: throw new EvalError(`unknown operator ${op}`);
    }
  }

  private plus(a: Val, b: Val): Val {
    if (isDate(a)) {
      const d = this.durOf(b);
      if (d) return addDur(a, d, 1);
    }
    if (isDate(b)) {
      const d = this.durOf(a);
      if (d && isDur(a)) return addDur(b, d, 1);
    }
    if (isDur(a) && isDur(b)) return { k: 'dur', months: a.months + b.months, days: a.days + b.days, ms: a.ms + b.ms };
    if (typeof a === 'number' && typeof b === 'number') return a + b;
    if (typeof a === 'string' || typeof b === 'string') return this.concat(toText(a), toText(b));
    if (Array.isArray(a) && Array.isArray(b)) return this.list([...a, ...b]);
    if (a === null || b === null) return null;
    const x = numberish(a);
    const y = numberish(b);
    if (x !== null && y !== null) return x + y;
    return this.concat(toText(a), toText(b));
  }

  private concat(a: string, b: string): string {
    this.budget.alloc(a.length + b.length, 'text');
    return a + b;
  }

  /** Joins texts after checking the length of the result (review 6.7, R67-3). */
  private join(items: Val[], sep: string): string {
    const parts = items.map(toText);
    const len = parts.reduce((n, p) => n + p.length, 0) + Math.max(0, parts.length - 1) * sep.length;
    this.budget.alloc(len, 'text');
    return parts.join(sep);
  }

  private minus(a: Val, b: Val): Val {
    if (isDate(a)) {
      if (isDate(b)) return dateDiff(a, b);
      const d = this.durOf(b);
      if (d) return addDur(a, d, -1);
      if (typeof b === 'string') {
        const other = parseDateText(b);
        if (other) return dateDiff(a, other);
      }
    }
    if (typeof a === 'string' && isDate(b)) {
      const other = parseDateText(a);
      if (other) return dateDiff(other, b);
    }
    if (isDur(a) && isDur(b)) return { k: 'dur', months: a.months - b.months, days: a.days - b.days, ms: a.ms - b.ms };
    if (a === null || b === null) return null;
    const x = numberish(a);
    const y = numberish(b);
    if (x === null || y === null) throw new EvalError(`cannot subtract ${typeOf(b)} from ${typeOf(a)}`);
    return x - y;
  }

  /** A duration from a duration value or duration text ("1d", "2 weeks", "1M 4h"). */
  durOf(v: Val): DurV | null {
    if (isDur(v)) return v;
    if (typeof v === 'string') return parseDur(v);
    return null;
  }

  equals(a: Val, b: Val): boolean {
    this.budget.step(1);
    if (a === null || b === null) return a === b || (a === null && isEmptyVal(b)) || (b === null && isEmptyVal(a));
    if (typeof a !== 'object' && typeof b !== 'object') return a === b;
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
      return a.every((x, i) => this.equals(x, b[i] ?? null));
    }
    // Links equal files and other links when they point at the same file (else: the same text).
    const fa = linkish(a);
    const fb = linkish(b);
    if (fa && fb) {
      const from = this.host.thisDoc?.path ?? '';
      const da = this.fileOf(a, from);
      const db = this.fileOf(b, from);
      if (da || db) return da === db;
      return typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b) && a.k === 'link' && b.k === 'link' && a.target.toLowerCase() === b.target.toLowerCase();
    }
    if (isDate(a) || isDate(b)) {
      const x = isDate(a) ? a : typeof a === 'string' ? parseDateText(a) : null;
      const y = isDate(b) ? b : typeof b === 'string' ? parseDateText(b) : null;
      return !!x && !!y && x.ms === y.ms;
    }
    if (isDur(a) && isDur(b)) return durMs(a) === durMs(b);
    if (typeof a === 'object' && typeof b === 'object') {
      if (a.k === 'url' && b.k === 'url') return a.href === b.href;
      if (a.k === 'obj' && b.k === 'obj') return a.map.size === b.map.size && [...a.map].every(([k, x]) => b.map.has(k) && this.equals(x, b.map.get(k) ?? null));
      if (a.k === 'icon' && b.k === 'icon') return a.name === b.name;
      if (a.k === 'regex' && b.k === 'regex') return a.re.toString() === b.re.toString();
    }
    // A URL equals its text, a link its target text.
    if (typeof a === 'object' && a.k === 'url' && typeof b === 'string') return a.href === b;
    if (typeof b === 'object' && b.k === 'url' && typeof a === 'string') return b.href === a;
    return false;
  }

  /** Order of two values, or null when they cannot be compared. */
  compare(a: Val, b: Val): number | null {
    if (a === null || b === null) return null;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    if (isDate(a) || isDate(b)) {
      const x = isDate(a) ? a : typeof a === 'string' ? parseDateText(a) : null;
      const y = isDate(b) ? b : typeof b === 'string' ? parseDateText(b) : null;
      return x && y ? x.ms - y.ms : null;
    }
    if (isDur(a) && isDur(b)) return durMs(a) - durMs(b);
    if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
    if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
    // JavaScript compares a number with numeric text as numbers ("6.25" > 5, as in the help's `formula.ppu > 5`).
    if ((typeof a === 'number' && typeof b === 'string') || (typeof a === 'string' && typeof b === 'number')) {
      const sa = Number(a);
      const sb = Number(b);
      if (String(a).trim() !== '' && String(b).trim() !== '' && Number.isFinite(sa) && Number.isFinite(sb)) return sa - sb;
      return null;
    }
    const x = numberish(a);
    const y = numberish(b);
    if (x !== null && y !== null && typeof a !== 'string' && typeof b !== 'string') return x - y;
    return null;
  }

  // ---------------------------------------------------------------- global functions

  private arg(args: Expr[], i: number, s: Scope): Val {
    const e = args[i];
    return e ? this.evaluate(e, s) : null;
  }

  call(name: string, args: Expr[], s: Scope): Val {
    if (this.dql) {
      const r = this.dqlCall(name, args, s);
      if (r !== undefined) return r;
    }
    switch (name) {
      case 'if': {
        if (args.length < 2) throw new EvalError('if() needs a condition and a value');
        return truthy(this.arg(args, 0, s)) ? this.arg(args, 1, s) : this.arg(args, 2, s);
      }
      case 'now': return { k: 'date', ms: this.host.now, time: true };
      case 'today': return { k: 'date', ms: startOfDayMs(this.host.now), time: false };
      case 'date': return this.toDate(this.arg(args, 0, s));
      case 'duration': {
        const v = this.arg(args, 0, s);
        const d = this.durOf(v);
        if (!d) throw new EvalError(`not a duration: "${toText(v).slice(0, 40)}"`);
        return d;
      }
      case 'number': return this.toNumber(this.arg(args, 0, s));
      case 'list': {
        const v = this.arg(args, 0, s);
        return Array.isArray(v) ? v : v === null ? [] : [v];
      }
      case 'max': case 'min': {
        const nums = this.flatCounted(args.map((a) => this.evaluate(a, s))).filter((x): x is number => typeof x === 'number');
        return aggregate(name, nums);
      }
      case 'link': {
        const target = this.arg(args, 0, s);
        const display = args.length > 1 ? this.arg(args, 1, s) : null;
        if (target !== null && typeof target === 'object' && !Array.isArray(target) && (target.k === 'file' || target.k === 'ctx')) return { k: 'link', target: target.doc.path, subpath: '', display };
        if (target !== null && typeof target === 'object' && !Array.isArray(target) && target.k === 'link') return { ...target, display: args.length > 1 ? display : target.display };
        const t = toText(target).trim();
        if (/^https?:\/\//i.test(t)) return { k: 'url', href: t, display };
        const w = /^!?\[\[([^\]]+)\]\]$/.exec(t);
        const l = linkFrom(w ? (w[1] ?? '') : t);
        return args.length > 1 ? { ...l, display } : l;
      }
      case 'file': {
        const v = this.arg(args, 0, s);
        const d = this.fileOf(v, s.doc?.path ?? this.host.thisDoc?.path ?? '');
        return d ? { k: 'file', doc: d } : null;
      }
      case 'image': return { k: 'image', src: this.arg(args, 0, s) };
      case 'icon': return { k: 'icon', name: toText(this.arg(args, 0, s)).slice(0, 60) };
      case 'html': return { k: 'html', html: this.text(toText(this.arg(args, 0, s))) };
      case 'escapeHTML': return this.text(toText(this.arg(args, 0, s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
      case 'random': return Math.random();
      default: throw new EvalError(`unknown function ${name}()`);
    }
  }

  toDate(v: Val): DateV {
    if (isDate(v)) return v;
    if (typeof v === 'number') return { k: 'date', ms: v, time: true };
    const t = toText(v);
    let d = DATES.get(t);
    if (d === undefined) {
      d = t.length <= 40 ? parseDateText(t) : null;
      if (DATES.size > 10_000) DATES.clear();
      DATES.set(t, d);
    }
    if (!d) throw new EvalError(`not a date: "${t.slice(0, 40)}"`);
    return d;
  }

  toNumber(v: Val): number {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (isDate(v)) return v.ms;
    if (isDur(v)) return durMs(v);
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    throw new EvalError(`not a number: "${toText(v).slice(0, 40)}"`);
  }

  // ---------------------------------------------------------------- methods

  method(objE: Expr, name: string, args: Expr[], s: Scope): Val {
    const v = this.evaluate(objE, s);
    const a = (i: number): Val => this.arg(args, i, s);
    const all = (): Val[] => args.map((x) => this.evaluate(x, s));
    // Any type.
    switch (name) {
      case 'isTruthy': return truthy(v);
      case 'isType': return typeOf(v) === toText(a(0)).toLowerCase() || (toText(a(0)).toLowerCase() === 'regex' && typeOf(v) === 'regexp');
      case 'toString': return this.text(toText(v));
      case 'isEmpty': return isEmptyVal(v);
      default: break;
    }
    if (v === null) return null;
    if (typeof v === 'string') return this.stringMethod(v, name, a, all);
    if (typeof v === 'number') return this.numberMethod(v, name, a);
    if (typeof v === 'boolean') throw new EvalError(`booleans have no function ${name}()`);
    if (Array.isArray(v)) return this.listMethod(v, name, args, s, a, all);
    switch (v.k) {
      case 'date': return this.dateMethod(v, name, a);
      case 'file': case 'ctx': return this.fileMethod(v.k === 'ctx' ? { k: 'file', doc: v.doc } : v, name, a, all, s);
      case 'link':
        if (name === 'asFile') {
          const d = this.resolveLink(v.target, s.doc?.path ?? this.host.thisDoc?.path ?? '');
          return d ? { k: 'file', doc: d } : null;
        }
        if (name === 'linksTo') {
          const d = this.resolveLink(v.target, s.doc?.path ?? this.host.thisDoc?.path ?? '');
          return d ? this.hasLink(d, a(0)) : false;
        }
        throw new EvalError(`links have no function ${name}()`);
      case 'url': return this.stringMethod(v.href, name, a, all);
      case 'obj':
        if (name === 'keys') return this.list([...v.map.keys()]);
        if (name === 'values') return this.list([...v.map.values()]);
        throw new EvalError(`objects have no function ${name}()`);
      case 'regex':
        if (name === 'matches') return v.re.test(toText(a(0)), this.budget);
        throw new EvalError(`regular expressions have no function ${name}()`);
      case 'dur': throw new EvalError(`durations have no function ${name}(); use .days, .hours … first`);
      default: throw new EvalError(`${typeOf(v)} has no function ${name}()`);
    }
  }

  private stringMethod(v: string, name: string, a: (i: number) => Val, all: () => Val[]): Val {
    if (['lower', 'upper', 'title', 'trim', 'reverse', 'slice', 'split'].includes(name)) this.budget.alloc(v.length, 'text');
    switch (name) {
      case 'contains': return v.includes(toText(a(0)));
      case 'containsAll': return all().every((x) => v.includes(toText(x)));
      case 'containsAny': return all().some((x) => v.includes(toText(x)));
      case 'startsWith': return v.startsWith(toText(a(0)));
      case 'endsWith': return v.endsWith(toText(a(0)));
      case 'lower': return v.toLowerCase();
      case 'upper': return v.toUpperCase();
      case 'title': return v.replace(/(^|[\s\-_])(\p{L})/gu, (_m: string, sep: string, ch: string) => sep + ch.toUpperCase());
      case 'trim': return v.trim();
      case 'reverse': return [...v].reverse().join('');
      case 'repeat': {
        const n = this.toNumber(a(0));
        if (!Number.isInteger(n) || n < 0) throw new EvalError('repeat() needs a whole number');
        this.budget.alloc(v.length * n, 'text');
        return v.repeat(n);
      }
      case 'slice': {
        const start = a(0);
        const end = a(1);
        return v.slice(typeof start === 'number' ? start : 0, typeof end === 'number' ? end : undefined);
      }
      case 'replace': {
        const pat = a(0);
        const rep = toText(a(1));
        if (pat !== null && typeof pat === 'object' && !Array.isArray(pat) && pat.k === 'regex') return this.text(pat.re.replace(v, rep, this.budget));
        const p = toText(pat);
        if (p === '') return v;
        const parts = v.split(p);
        this.budget.alloc(v.length + parts.length * rep.length, 'text');
        return parts.join(rep);
      }
      case 'split': {
        const sep = a(0);
        const nv = a(1);
        const n = typeof nv === 'number' && nv >= 0 ? Math.trunc(nv) : Number.MAX_SAFE_INTEGER;
        if (sep !== null && typeof sep === 'object' && !Array.isArray(sep) && sep.k === 'regex') return this.list(sep.re.split(v, n, this.budget));
        const parts = v.split(toText(sep));
        this.budget.alloc(parts.length, 'list');
        return parts.slice(0, n);
      }
      default: throw new EvalError(`text has no function ${name}()`);
    }
  }

  private numberMethod(v: number, name: string, a: (i: number) => Val): Val {
    switch (name) {
      case 'abs': return Math.abs(v);
      case 'ceil': return Math.ceil(v);
      case 'floor': return Math.floor(v);
      case 'round': {
        const d = a(0);
        const digits = typeof d === 'number' ? Math.max(0, Math.min(15, Math.trunc(d))) : 0;
        const f = 10 ** digits;
        return Math.round((v + Number.EPSILON * Math.sign(v)) * f) / f;
      }
      case 'toFixed': {
        const p = a(0);
        const digits = typeof p === 'number' ? Math.max(0, Math.min(100, Math.trunc(p))) : 0;
        return v.toFixed(digits);
      }
      default: throw new EvalError(`numbers have no function ${name}()`);
    }
  }

  private dateMethod(v: DateV, name: string, a: (i: number) => Val): Val {
    switch (name) {
      case 'date': return { k: 'date', ms: startOfDayMs(v.ms), time: false };
      case 'format': return formatDate(new Date(v.ms), toText(a(0)).slice(0, 200) || 'YYYY-MM-DD');
      case 'time': return formatDate(new Date(v.ms), 'HH:mm:ss');
      case 'relative': return relative(v.ms, this.host.now);
      default: throw new EvalError(`dates have no function ${name}()`);
    }
  }

  private fileMethod(v: FileV, name: string, a: (i: number) => Val, all: () => Val[], s: Scope): Val {
    const doc = v.doc;
    switch (name) {
      case 'asLink': {
        const d = a(0);
        return { k: 'link', target: doc.path, subpath: '', display: d };
      }
      case 'asFile': return v;
      case 'hasLink': return this.hasLink(doc, a(0));
      case 'hasProperty': {
        const n = toText(a(0));
        return Object.prototype.hasOwnProperty.call(doc.properties, n);
      }
      case 'hasTag': {
        // Counted before copying (R67C-4); each wanted tag is made once (a Set), with its text counted.
        const want = new Set<string>();
        for (const x of this.flatCounted(all())) {
          const t = toText(x);
          this.budget.alloc(t.length, 'text');
          const w = (t.startsWith('#') ? t.slice(1) : t).toLowerCase();
          if (w !== '') want.add(w);
        }
        const tags = doc.tags.map((t) => t.toLowerCase());
        for (const w of want) if (tags.some((t) => t === w || t.startsWith(`${w}/`))) return true;
        return false;
      }
      case 'inFolder': {
        const f = toText(a(0)).replace(/^\/+|\/+$/g, '');
        if (f === '') return true;
        return doc.path.startsWith(`${f}/`);
      }
      case 'linksTo': return this.hasLink(doc, a(0));
      default:
        void s;
        throw new EvalError(`files have no function ${name}()`);
    }
  }

  private listMethod(v: Val[], name: string, args: Expr[], s: Scope, a: (i: number) => Val, all: () => Val[]): Val {
    // Copies are counted before they are made (review 6.7, R67-3).
    if (['filter', 'map', 'reverse', 'slice', 'sort', 'unique'].includes(name)) this.budget.alloc(v.length, 'list');
    const inner = (expr: Expr | undefined, locals: { value?: Val; index?: Val; acc?: Val }): Val => {
      if (!expr) throw new EvalError(`${name}() needs an expression`);
      return this.evaluate(expr, { ...s, locals: { ...(s.locals ?? {}), ...locals } });
    };
    switch (name) {
      case 'contains': {
        const x = a(0);
        return v.some((y) => this.equals(y, x));
      }
      case 'containsAll': return all().every((x) => v.some((y) => this.equals(y, x)));
      case 'containsAny': return all().some((x) => v.some((y) => this.equals(y, x)));
      case 'filter': return this.list(v.filter((value, index) => truthy(inner(args[0], { value, index }))));
      case 'map': return this.list(v.map((value, index) => inner(args[0], { value, index })));
      case 'reduce': {
        let acc = a(1);
        v.forEach((value, index) => {
          acc = inner(args[0], { value, index, acc });
        });
        return acc;
      }
      case 'flat': {
        const out: Val[] = [];
        const walk = (xs: Val[], depth: number): void => {
          for (const x of xs) {
            if (Array.isArray(x) && depth < 32) walk(x, depth + 1);
            else out.push(x);
            if (out.length > this.budget.limits.maxList) throw new EvalError('list too long');
          }
        };
        walk(v, 0);
        return this.list(out);
      }
      case 'join': return this.join(v, args.length ? toText(a(0)) : ',');
      case 'reverse': return [...v].reverse();
      case 'slice': {
        const st = a(0);
        const en = a(1);
        return v.slice(typeof st === 'number' ? st : 0, typeof en === 'number' ? en : undefined);
      }
      case 'sort': {
        this.budget.step(v.length * Math.ceil(Math.log2(v.length + 1)));
        return [...v].sort((x, y) => sortCompare(this, x, y));
      }
      case 'unique': {
        const out: Val[] = [];
        for (const x of v) if (!out.some((y) => this.equals(x, y))) out.push(x);
        return out;
      }
      case 'first': return v[0] ?? null;
      case 'last': return v[v.length - 1] ?? null;
      // Undocumented in the help but used by its own example ("values.mean()"): numeric aggregates.
      case 'sum': case 'mean': case 'average': case 'median': case 'stddev': case 'min': case 'max': {
        const nums = v.filter((x): x is number => typeof x === 'number' && !Number.isNaN(x));
        return aggregate(name, nums);
      }
      case 'count': return v.length;
      default: throw new EvalError(`lists have no function ${name}()`);
    }
  }

  // ---------------------------------------------------------------- Dataview functions

  private dqlCall(name: string, args: Expr[], s: Scope): Val | undefined {
    const a = (i: number): Val => this.arg(args, i, s);
    const asList = (v: Val): Val[] => (Array.isArray(v) ? v : v === null ? [] : [v]);
    switch (name) {
      case 'contains': case 'icontains': case 'econtains': {
        const hay = a(0);
        const needle = a(1);
        const ci = name === 'icontains';
        if (typeof hay === 'string') return ci ? hay.toLowerCase().includes(toText(needle).toLowerCase()) : hay.includes(toText(needle));
        if (Array.isArray(hay)) {
          if (name === 'econtains') return hay.some((x) => this.equals(x, needle));
          return hay.some((x) => this.equals(x, needle) || (typeof x === 'string' && typeof needle === 'string' && (ci ? x.toLowerCase().includes(needle.toLowerCase()) : x.includes(needle))));
        }
        if (hay !== null && typeof hay === 'object' && hay.k === 'obj') return hay.map.has(toText(needle));
        return false;
      }
      case 'length': {
        const v = a(0);
        return typeof v === 'string' ? v.length : Array.isArray(v) ? v.length : v !== null && typeof v === 'object' && v.k === 'obj' ? v.map.size : 0;
      }
      case 'lower': case 'upper': {
        const t = toText(a(0));
        this.budget.alloc(t.length, 'text');
        return name === 'lower' ? t.toLowerCase() : t.toUpperCase();
      }
      case 'default': {
        const v = a(0);
        return v === null || isEmptyVal(v) ? a(1) : v;
      }
      case 'choice': return truthy(a(0)) ? a(1) : a(2);
      case 'round': {
        const v = a(0);
        if (typeof v !== 'number') return null;
        return this.numberMethod(v, 'round', (i) => (i === 0 ? a(1) : null));
      }
      case 'sum': case 'average': {
        const nums = asList(a(0)).filter((x): x is number => typeof x === 'number');
        return aggregate(name === 'sum' ? 'sum' : 'mean', nums);
      }
      case 'join': return this.join(asList(a(0)), args.length > 1 ? toText(a(1)) : ', ');
      case 'split': {
        const t = toText(a(0));
        this.budget.alloc(t.length, 'text');
        return this.list(t.split(toText(a(1))));
      }
      case 'replace': {
        const t = toText(a(0));
        const p = toText(a(1));
        const r = toText(a(2));
        if (p === '') return t;
        const parts = t.split(p);
        this.budget.alloc(t.length + (parts.length - 1) * Math.max(0, r.length - p.length), 'text');
        return parts.join(r);
      }
      case 'startswith': return toText(a(0)).startsWith(toText(a(1)));
      case 'endswith': return toText(a(0)).endsWith(toText(a(1)));
      case 'string': return toText(a(0));
      case 'typeof': return typeOf(a(0));
      case 'nonnull': return this.list(asList(a(0)).filter((x) => x !== null));
      case 'all': return asList(a(0)).every(truthy);
      case 'any': return asList(a(0)).some(truthy);
      case 'none': return !asList(a(0)).some(truthy);
      case 'sort': return this.list([...asList(a(0))]).sort((x, y) => sortCompare(this, x, y));
      case 'reverse': return this.list([...asList(a(0))]).reverse();
      case 'flat': {
        const l = asList(a(0));
        this.budget.alloc(l.reduce<number>((n, x) => n + (Array.isArray(x) ? x.length : 1), 0), 'list');
        return l.flat(1) as Val[];
      }
      case 'regexmatch': case 'regextest': {
        const re = a(0);
        if (re === null || typeof re !== 'object' || Array.isArray(re) || re.k !== 'regex') throw new EvalError(`${name}() needs a /regular expression/`);
        const m = re.re.exec(toText(a(1)), 0, this.budget);
        return name === 'regextest' ? m !== null : m !== null && m.index === 0 && m.end === toText(a(1)).length;
      }
      case 'date': {
        const v = a(0);
        if (typeof v === 'string') {
          const w = v.trim().toLowerCase();
          if (w === 'today') return { k: 'date', ms: startOfDayMs(this.host.now), time: false };
          if (w === 'now') return { k: 'date', ms: this.host.now, time: true };
          if (w === 'tomorrow') return { k: 'date', ms: startOfDayMs(this.host.now) + DAY, time: false };
          if (w === 'yesterday') return { k: 'date', ms: startOfDayMs(this.host.now) - DAY, time: false };
          const d = parseDateText(v);
          if (d) return d;
          const linked = this.fileOf(v, s.doc?.path ?? '');
          if (linked) return this.fileField(linked, 'day');
          return null;
        }
        if (v !== null && typeof v === 'object' && !Array.isArray(v) && v.k === 'link') {
          const d = this.fileOf(v, s.doc?.path ?? '');
          return d ? this.fileField(d, 'day') : null;
        }
        return isDate(v) ? v : null;
      }
      case 'dur': return this.durOf(a(0));
      case 'dateformat': {
        const d = a(0);
        if (!isDate(d)) return null;
        return formatDate(new Date(d.ms), luxonToMoment(toText(a(1))));
      }
      case 'number': {
        const v = a(0);
        if (typeof v === 'number') return v;
        const m = /-?\d+(\.\d+)?/.exec(toText(v));
        return m ? Number(m[0]) : null;
      }
      case 'object': {
        const map = new Map<string, Val>();
        for (let i = 0; i + 1 < args.length; i += 2) map.set(toText(a(i)), a(i + 1));
        return { k: 'obj', map };
      }
      case 'list': return this.list(args.map((_, i) => a(i)));
      case 'min': case 'max': {
        const vals = args.length === 1 ? asList(a(0)) : args.map((_, i) => a(i));
        const sorted = vals.filter((x) => x !== null).sort((x, y) => sortCompare(this, x, y));
        return (name === 'min' ? sorted[0] : sorted[sorted.length - 1]) ?? null;
      }
      case 'striptime': {
        const d = a(0);
        return isDate(d) ? { k: 'date', ms: startOfDayMs(d.ms), time: false } : null;
      }
      default: return undefined;
    }
  }
}

// -------------------------------------------------------------------- helpers

export const isDate = (v: Val): v is DateV => v !== null && typeof v === 'object' && !Array.isArray(v) && v.k === 'date';
export const isDur = (v: Val): v is DurV => v !== null && typeof v === 'object' && !Array.isArray(v) && v.k === 'dur';
const linkish = (v: Val): boolean => v !== null && typeof v === 'object' && !Array.isArray(v) && (v.k === 'link' || v.k === 'file' || v.k === 'ctx');

function numberish(v: Val): number | null {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return null;
}

function dedupe(xs: string[]): string[] {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = x.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function startOfDayMs(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function addDur(d: DateV, dur: DurV, sign: 1 | -1): DateV {
  const out = new Date(d.ms + sign * dur.ms);
  if (dur.days) out.setDate(out.getDate() + sign * Math.trunc(dur.days));
  const fracDays = dur.days - Math.trunc(dur.days);
  if (fracDays) out.setTime(out.getTime() + sign * fracDays * DAY);
  if (dur.months) {
    const months = sign * Math.trunc(dur.months);
    const day = out.getDate();
    out.setDate(1);
    out.setMonth(out.getMonth() + months);
    const last = new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate();
    out.setDate(Math.min(day, last));
  }
  const time = d.time || dur.ms % DAY !== 0 || fracDays !== 0;
  return { k: 'date', ms: out.getTime(), time };
}

/** Difference of two dates; two plain dates differ by whole calendar days (no daylight-saving hour). */
function dateDiff(a: DateV, b: DateV): DurV {
  if (!a.time && !b.time) {
    const da = new Date(a.ms);
    const db = new Date(b.ms);
    const days = Math.round((Date.UTC(da.getFullYear(), da.getMonth(), da.getDate()) - Date.UTC(db.getFullYear(), db.getMonth(), db.getDate())) / DAY);
    return { k: 'dur', months: 0, days, ms: 0 };
  }
  return { k: 'dur', months: 0, days: 0, ms: a.ms - b.ms };
}

const UNIT: Record<string, keyof Omit<DurV, 'k'> | [keyof Omit<DurV, 'k'>, number]> = {
  y: ['months', 12], year: ['months', 12], years: ['months', 12],
  M: 'months', month: 'months', months: 'months',
  w: ['days', 7], week: ['days', 7], weeks: ['days', 7],
  d: 'days', day: 'days', days: 'days',
  h: ['ms', 3_600_000], hour: ['ms', 3_600_000], hours: ['ms', 3_600_000], hr: ['ms', 3_600_000], hrs: ['ms', 3_600_000],
  m: ['ms', 60_000], minute: ['ms', 60_000], minutes: ['ms', 60_000], min: ['ms', 60_000], mins: ['ms', 60_000],
  s: ['ms', 1000], second: ['ms', 1000], seconds: ['ms', 1000], sec: ['ms', 1000], secs: ['ms', 1000],
  ms: ['ms', 1], millisecond: ['ms', 1], milliseconds: ['ms', 1],
};

/** "1d", "2 weeks", "1M 4h", "-3 days", or ISO 8601 "P1D"; null when it is none. */
export function parseDur(text: string): DurV | null {
  const t = text.trim();
  if (t.length > 100 || t === '') return null;
  if (/^[-+]?P/i.test(t)) {
    const d = parseDuration(t.toUpperCase().replace(/^([-+]?)P/, '$1P'));
    return d ? { k: 'dur', ...d } : null;
  }
  const out: DurV = { ...ZERO_DUR };
  const rx = /\s*([-+]?\d+(?:\.\d+)?)\s*([A-Za-z]+)\s*,?/gy;
  let pos = 0;
  let any = false;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(t)) !== null) {
    const n = Number(m[1]);
    const raw = m[2] ?? '';
    const u = UNIT[raw] ?? (raw.length > 1 ? UNIT[raw.toLowerCase()] : undefined);
    if (u === undefined) return null;
    const [field, f] = Array.isArray(u) ? u : [u, 1];
    out[field] += n * f;
    pos = rx.lastIndex;
    any = true;
  }
  if (!any || pos !== t.length) return null;
  return out;
}

export function aggregate(name: string, nums: number[]): number | null {
  if (name === 'count') return nums.length;
  if (name === 'sum') return nums.reduce((x, y) => x + y, 0);
  if (!nums.length) return null;
  const sum = nums.reduce((x, y) => x + y, 0);
  const mean = sum / nums.length;
  switch (name) {
    case 'mean': case 'average': return mean;
    // Loops, no spread: a spread of a long list ends in a RangeError (review 6.7c, R67C-4). NaN wins as in Math.min.
    case 'min': case 'max': {
      let best = nums[0] ?? 0;
      for (const x of nums) {
        if (Number.isNaN(x)) return NaN;
        if (name === 'min' ? x < best : x > best) best = x;
      }
      return best;
    }
    case 'median': {
      const s = [...nums].sort((x, y) => x - y);
      const mid = s.length >> 1;
      return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
    }
    case 'stddev': return Math.sqrt(nums.reduce((acc, x) => acc + (x - mean) ** 2, 0) / nums.length);
    default: return null;
  }
}

const RANK: Record<string, number> = { boolean: 0, number: 1, duration: 2, date: 3, string: 4, link: 5, url: 5, file: 5, list: 6, object: 7 };

/** Total order for sorting: values of one type by their natural order, text "naturally"; types in a fixed order. */
export function sortCompare(ev: Evaluator, a: Val, b: Val): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const ta = typeOf(a);
  const tb = typeOf(b);
  if (ta === tb || (isDate(a) && isDate(b))) {
    if (typeof a === 'string' && typeof b === 'string') return NATURAL.compare(a, b);
    const c = ev.compare(a, b);
    if (c !== null) return c;
    return NATURAL.compare(keyText(a), keyText(b));
  }
  return (RANK[ta] ?? 9) - (RANK[tb] ?? 9) || NATURAL.compare(keyText(a), keyText(b));
}

const NATURAL = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Moment's `fromNow()` wording. */
export function relative(ms: number, now: number): string {
  const diff = ms - now;
  const sec = Math.round(Math.abs(diff) / 1000);
  const min = Math.round(sec / 60);
  const hr = Math.round(min / 60);
  const day = Math.round(hr / 24);
  const mon = Math.round(day / 30.4375);
  const yr = Math.round(day / 365.25);
  let t: string;
  if (sec < 45) t = 'a few seconds';
  else if (sec < 90) t = 'a minute';
  else if (min < 45) t = `${min} minutes`;
  else if (min < 90) t = 'an hour';
  else if (hr < 22) t = `${hr} hours`;
  else if (hr < 36) t = 'a day';
  else if (day < 26) t = `${day} days`;
  else if (day < 46) t = 'a month';
  else if (day < 320) t = `${mon} months`;
  else if (day < 548) t = 'a year';
  else t = `${yr} years`;
  return diff <= 0 ? `${t} ago` : `in ${t}`;
}

/** The common Luxon tokens of Dataview's dateformat() as Moment tokens. */
function luxonToMoment(f: string): string {
  return f.slice(0, 200).replace(/'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|dd|d|EEEE|EEE|HH|H|hh|h|mm|m|ss|s|a|WW|W|kkkk/g, (m: string, lit: string | undefined) => {
    if (lit !== undefined) return `[${lit}]`;
    const map: Record<string, string> = { yyyy: 'YYYY', yy: 'YY', MMMM: 'MMMM', MMM: 'MMM', MM: 'MM', M: 'M', dd: 'DD', d: 'D', EEEE: 'dddd', EEE: 'ddd', HH: 'HH', H: 'H', hh: 'hh', h: 'h', mm: 'mm', m: 'm', ss: 'ss', s: 's', a: 'A', WW: 'WW', W: 'W', kkkk: 'GGGG' };
    return map[m] ?? m;
  });
}

export { fmtDate };
