import { extractMeta, tagPrefixes, type NoteMeta } from '../meta.js';
import type { PropertyValue } from '../frontmatter.js';
import { QueryError, parseQuery, type CmpOp, type Field, type ParsedQuery, type QueryNode, type Unit } from './parse.js';

/**
 * Evaluation of a parsed search over a set of notes, as Obsidian's search does it:
 *
 * - A word or phrase matches when it occurs (as a substring, case-insensitive unless match-case) in the note's path or
 *   content; `file:` looks at the file name, `path:` at the path, `content:` at the text only.
 * - Words joined by spaces must all match somewhere in the note (each one independently); OR binds weaker than AND.
 * - `line:`, `block:`, `section:`, `task:`, `task-todo:`, `task-done:` need one unit (line, Markdown block, text between
 *   two headings, task) in which the whole sub-query matches.
 * - `tag:` uses the parsed tags (not inside code, nested tags count for their parents), `[prop]` the parsed properties.
 *
 * Rights are not this module's business: the caller passes only the notes the asking person may read. Everything that
 * is computed across notes (relevance, totals) is computed over those notes only, so nothing of hidden notes shows.
 */

export interface QueryDoc {
  path: string;
  content: string;
  /** Modified and created time, milliseconds. */
  mtime: number;
  ctime: number;
  /** Parsed metadata, when the caller has it (the server index); else parsed on demand. */
  meta?: NoteMeta;
  /** A stable object for this version of the note (lower-case text and units are cached on it). */
  key?: object;
}

export type SortOrder = 'name-asc' | 'name-desc' | 'mtime-desc' | 'mtime-asc' | 'ctime-desc' | 'ctime-asc' | 'relevance';
export const SORT_ORDERS: readonly SortOrder[] = ['name-asc', 'name-desc', 'mtime-desc', 'mtime-asc', 'ctime-desc', 'ctime-asc', 'relevance'];

export interface QueryOptions {
  /** Global "match case" switch of the search view (default off). */
  matchCase?: boolean;
  sort?: SortOrder;
  /** Most hits returned (default 200). `total` counts all. */
  limit?: number;
  /** Most snippets per hit (default 5, 0 for none). */
  snippets?: number;
  /** Called between notes and units; throws to stop a query that runs too long. */
  check?: () => void;
}

export interface Snippet {
  /** 0-based line of the note. */
  line: number;
  text: string;
  /** Highlighted ranges in `text`. */
  ranges: [number, number][];
}

export interface QueryHit {
  path: string;
  score: number;
  /** Highlighted ranges in the path (the file name matched). */
  pathRanges: [number, number][];
  snippets: Snippet[];
  /** Matches in the text (highlights). */
  matches: number;
  mtime: number;
  ctime: number;
}

export interface QueryResult {
  hits: QueryHit[];
  /** All notes that match (hits may be cut by `limit`). */
  total: number;
}

type Range = { from: number; to: number };

/** Lower case that keeps the length (offsets in the lowered text are offsets in the original). */
export function foldCase(s: string): string {
  const low = s.toLowerCase();
  if (low.length === s.length) return low;
  let out = '';
  for (const ch of s) {
    const l = ch.toLowerCase();
    out += l.length === ch.length ? l : ch;
  }
  return out;
}

const lowerCache = new WeakMap<object, string>();
const unitCache = new WeakMap<object, Map<string, Range[]>>();
const metaCache = new WeakMap<object, NoteMeta>();
const tagLineCache = new WeakMap<object, { line: number; tag: string; prefixes: string[] }[]>();
/** Positions kept per word and note (beyond: indexOf). */
const MAX_POSITIONS = 20_000;

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const FRONT = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** Line ranges (without the line break). */
function lineRanges(text: string): Range[] {
  const out: Range[] = [];
  let at = 0;
  for (;;) {
    const nl = text.indexOf('\n', at);
    if (nl < 0) {
      out.push({ from: at, to: text.length });
      return out;
    }
    out.push({ from: at, to: text[nl - 1] === '\r' ? nl - 1 : nl });
    at = nl + 1;
  }
}

/**
 * Markdown blocks in the sense of Obsidian's section cache: front matter, a heading line, a fenced code block, a
 * paragraph, a whole list, a quote, a table; blank lines separate them.
 */
function blockRanges(text: string, lines: Range[]): Range[] {
  const out: Range[] = [];
  let cur: { from: number; to: number; kind: string } | null = null;
  const close = (): void => {
    if (cur) out.push({ from: cur.from, to: cur.to });
    cur = null;
  };
  let i = 0;
  const fm = FRONT.exec(text);
  if (fm) {
    const end = fm[0].length;
    while (i < lines.length && (lines[i]?.from ?? 0) < end) i++;
    out.push({ from: 0, to: lines[i - 1]?.to ?? 0 });
  }
  for (; i < lines.length; i++) {
    const r = lines[i] as Range;
    const line = text.slice(r.from, r.to);
    const fence = FENCE.exec(line);
    if (fence) {
      close();
      const mark = fence[1] ?? '```';
      let j = i + 1;
      for (; j < lines.length; j++) {
        const l = lines[j] as Range;
        const t = text.slice(l.from, l.to).trim();
        if (t.startsWith(mark[0] ?? '`') && /^(`{3,}|~{3,})$/.test(t) && t.length >= mark.length) break;
      }
      const last = lines[Math.min(j, lines.length - 1)] as Range;
      out.push({ from: r.from, to: last.to });
      i = j;
      continue;
    }
    if (line.trim() === '') {
      close();
      continue;
    }
    if (HEADING.test(line)) {
      close();
      out.push(r);
      continue;
    }
    const kind = LIST_ITEM.test(line) ? 'list' : /^\s*>/.test(line) ? 'quote' : /^\s*\|/.test(line) ? 'table' : 'text';
    const c = cur as { from: number; to: number; kind: string } | null;
    if (c && (c.kind === kind || (c.kind === 'list' && kind === 'text'))) c.to = r.to;
    else {
      close();
      cur = { from: r.from, to: r.to, kind };
    }
  }
  close();
  return out;
}

/** Text between two headings (the heading line belongs to its section); the text before the first heading is one too. */
function sectionRanges(text: string, lines: Range[]): Range[] {
  const out: Range[] = [];
  let start = 0;
  let fence: string | null = null;
  for (const r of lines) {
    const line = text.slice(r.from, r.to);
    const f = FENCE.exec(line);
    if (fence) {
      if (f && (f[1] ?? '').startsWith(fence)) fence = null;
      continue;
    }
    if (f) {
      fence = (f[1] ?? '```').slice(0, 3);
      continue;
    }
    if (HEADING.test(line) && r.from > start) {
      out.push({ from: start, to: Math.max(start, r.from - 1) });
      start = r.from;
    }
  }
  out.push({ from: start, to: text.length });
  return out;
}

/** One note while a query runs. */
class Doc {
  private lc: string | null = null;
  private units = new Map<string, Range[]>();
  private occ = new Map<string, number[]>();
  private truncated = new Set<string>();
  private tagCache: { line: number; tag: string; prefixes: string[] }[] | null = null;
  private metaValue: NoteMeta | null;
  readonly name: string;
  /** Highlights: content ranges with the term they belong to, and path ranges. */
  hits: { from: number; to: number; k: string }[] = [];
  pathHits: { from: number; to: number; k: string }[] = [];

  constructor(readonly path: string, readonly content: string, meta: NoteMeta | null, private readonly key: object | null, readonly isValue = false) {
    this.metaValue = meta;
    const slash = path.lastIndexOf('/');
    this.name = path.slice(slash + 1);
    if (key) {
      const u = unitCache.get(key);
      if (u) this.units = u;
      else unitCache.set(key, this.units);
    }
  }

  get lower(): string {
    if (this.lc === null) {
      const cached = this.key ? lowerCache.get(this.key) : undefined;
      this.lc = cached ?? foldCase(this.content);
      if (this.key && cached === undefined) lowerCache.set(this.key, this.lc);
    }
    return this.lc;
  }

  get meta(): NoteMeta {
    if (!this.metaValue) {
      this.metaValue = (this.key ? metaCache.get(this.key) : undefined) ?? extractMeta(this.content);
      if (this.key) metaCache.set(this.key, this.metaValue);
    }
    return this.metaValue;
  }

  lines(): Range[] {
    let l = this.units.get('line');
    if (!l) this.units.set('line', (l = lineRanges(this.content)));
    return l;
  }

  unitRanges(u: Unit): Range[] {
    let r = this.units.get(u);
    if (r) return r;
    const lines = this.lines();
    if (u === 'line') r = lines;
    else if (u === 'block') r = blockRanges(this.content, lines);
    else if (u === 'section') r = sectionRanges(this.content, lines);
    else {
      const tasks = this.isValue ? [] : this.meta.tasks;
      r = tasks.filter((t) => u === 'task' || (u === 'task-todo') === (t.status === ' ')).flatMap((t) => (lines[t.line] ? [lines[t.line] as Range] : []));
    }
    this.units.set(u, r);
    return r;
  }

  /** Sorted start positions of a needle in the text (lower-cased text for case-insensitive needles). */
  positions(needle: string, sensitive: boolean): number[] {
    const k = `${sensitive ? 's' : 'i'}${needle}`;
    let p = this.occ.get(k);
    if (p) return p;
    p = [];
    const hay = sensitive ? this.content : this.lower;
    if (needle) {
      for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
        // Very frequent words keep only the first positions (memory, review 6.4 R64-5); checks fall back to indexOf.
        if (p.length >= MAX_POSITIONS) {
          this.truncated.add(k);
          break;
        }
        p.push(at);
      }
    }
    this.occ.set(k, p);
    return p;
  }

  /** The positions of this needle were cut (more than MAX_POSITIONS occurrences). */
  isTruncated(needle: string, sensitive: boolean): boolean {
    return this.truncated.has(`${sensitive ? 's' : 'i'}${needle}`);
  }

  /** Drops what one evaluation pass gathered (positions and highlights), so matched notes do not hold memory. */
  release(): void {
    this.occ.clear();
    this.truncated.clear();
    this.hits = [];
    this.pathHits = [];
  }

  /** Text tags with their line and all parent tags, by line (cached per note version). */
  tagLines(): { line: number; tag: string; prefixes: string[] }[] {
    let t = this.tagCache;
    if (!t) {
      const cached = this.key ? tagLineCache.get(this.key) : undefined;
      t = cached ?? this.meta.tags.filter((x) => x.source === 'text').map((x) => ({ line: x.line, tag: x.tag, prefixes: tagPrefixes(x.tag) })).sort((a, b) => a.line - b.line);
      if (this.key && !cached) tagLineCache.set(this.key, t);
      this.tagCache = t;
    }
    return t;
  }

  lineOf(pos: number): number {
    const lines = this.lines();
    let lo = 0;
    let hi = lines.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((lines[mid]?.from ?? 0) <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
}

interface Scope {
  /** Content ranges the match must lie in; null: the whole note. */
  ranges: Range[] | null;
  field: Field;
  sensitive: boolean;
  collect: boolean;
  /** Property names: a word must equal the name (any case), not just occur in it. */
  exact: boolean;
}

/** Highlights kept per note (snippets need few; term frequencies are log-damped, so a cap barely moves relevance). */
const MAX_HIGHLIGHTS = 64;

/** First index in sorted `arr` with value >= x. */
function lowerBound(arr: number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((arr[mid] ?? 0) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function scalarStrings(v: PropertyValue): string[] {
  if (Array.isArray(v)) return v.flatMap(scalarStrings);
  if (v === null) return [];
  return [String(v)];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** Comparison of a property value with `[name:<x]`: numbers as numbers, dates as dates, else not comparable. */
function compare(v: PropertyValue, op: CmpOp, want: string): boolean {
  if (Array.isArray(v)) return v.some((x) => compare(x, op, want));
  if (v === null) return false;
  const test = (d: number): boolean => (op === '<' ? d < 0 : op === '>' ? d > 0 : op === '<=' ? d <= 0 : op === '>=' ? d >= 0 : d === 0);
  const a = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : null;
  const b = want.trim() !== '' && !Number.isNaN(Number(want)) ? Number(want) : null;
  if (a !== null && b !== null) return test(a - b);
  if (typeof v === 'string' && ISO_DATE.test(v.trim()) && ISO_DATE.test(want)) {
    const x = Date.parse(v.trim());
    const y = Date.parse(want);
    if (!Number.isNaN(x) && !Number.isNaN(y)) return test(x - y);
  }
  if (typeof v === 'boolean' && (want === 'true' || want === 'false')) return op === '=' ? String(v) === want : false;
  if (op === '=' && typeof v === 'string') return foldCase(v) === foldCase(want);
  return false;
}

class Evaluator {
  private readonly regexCache = new Map<string, RegExp>();

  constructor(private readonly matchCase: boolean, private readonly check: (() => void) | undefined) {}

  private regex(source: string, sensitive: boolean): RegExp {
    const k = `${sensitive ? 's' : 'i'}${source}`;
    let re = this.regexCache.get(k);
    if (!re) {
      try {
        re = new RegExp(source, sensitive ? 'g' : 'gi');
      } catch {
        throw new QueryError('bad_regex', 'The regular expression is not valid.');
      }
      this.regexCache.set(k, re);
    }
    return re;
  }

  top(doc: Doc, root: QueryNode, collect = true): boolean {
    return this.ev(doc, root, { ranges: null, field: 'all', sensitive: this.matchCase, collect, exact: false });
  }

  /** Occurrences of a relevance term in the text (at most MAX_HIGHLIGHTS; term frequencies are log-damped anyway). */
  count(doc: Doc, t: { kind: 'text' | 'regex'; text: string; sensitive: boolean }): number {
    if (t.kind === 'text') return Math.min(MAX_HIGHLIGHTS, doc.positions(t.sensitive ? t.text : foldCase(t.text), t.sensitive).length);
    const re = this.regex(t.text, t.sensitive);
    re.lastIndex = 0;
    let n = 0;
    let m: RegExpExecArray | null;
    while (n < MAX_HIGHLIGHTS && (m = re.exec(doc.content)) !== null) {
      n++;
      if (m[0].length === 0) re.lastIndex++;
    }
    return n;
  }

  inPath(doc: Doc, t: { kind: 'text' | 'regex'; text: string; sensitive: boolean; field: Field }): boolean {
    const hay = t.field === 'file' ? doc.name : doc.path;
    if (t.kind === 'text') return (t.sensitive ? hay : foldCase(hay)).includes(t.sensitive ? t.text : foldCase(t.text));
    const re = this.regex(t.text, t.sensitive);
    re.lastIndex = 0;
    return re.test(hay);
  }

  ev(doc: Doc, n: QueryNode, s: Scope): boolean {
    switch (n.t) {
      case 'and':
        {
          // Highlights of a part that fails with the whole do not count (an AND that does not match shows nothing).
          const h = doc.hits.length;
          const ph = doc.pathHits.length;
          for (const c of n.c) {
            if (!this.ev(doc, c, s)) {
              if (s.collect) {
                doc.hits.length = h;
                doc.pathHits.length = ph;
              }
              return false;
            }
          }
          return true;
        }
      case 'or': {
        let any = false;
        for (const c of n.c) {
          if (this.ev(doc, c, s)) {
            any = true;
            if (!s.collect) return true;
          }
        }
        return any;
      }
      case 'not':
        return !this.ev(doc, n.c, { ...s, collect: false });
      case 'term':
        return this.text(doc, n.text, s, n.phrase);
      case 'regex':
        return this.re(doc, n.source, s);
      case 'field':
        return this.ev(doc, n.c, { ...s, field: n.field });
      case 'case':
        return this.ev(doc, n.c, { ...s, sensitive: n.sensitive });
      case 'tag':
        return this.tag(doc, n.tag, s);
      case 'unit':
        return this.unit(doc, n.unit, n.c, s);
      case 'prop':
        return this.prop(doc, n.name, n.value, s);
    }
  }

  private fieldText(doc: Doc, s: Scope): string | null {
    if (s.ranges !== null || s.field === 'content') return null;
    return s.field === 'file' ? doc.name : s.field === 'path' || s.field === 'all' ? doc.path : null;
  }

  private pathOffset(doc: Doc, s: Scope): number {
    return s.field === 'file' ? doc.path.length - doc.name.length : 0;
  }

  private text(doc: Doc, raw: string, s: Scope, phrase: boolean): boolean {
    const needle = s.sensitive ? raw : foldCase(raw);
    if (needle === '') return true;
    const key = `${phrase ? 'p' : 'w'}${s.sensitive ? 's' : 'i'}${needle}`;
    if (s.exact) return (s.sensitive ? doc.content : doc.lower) === needle;
    let found = false;
    const ft = this.fieldText(doc, s);
    if (ft !== null) {
      const hay = s.sensitive ? ft : foldCase(ft);
      const at = hay.indexOf(needle);
      if (at >= 0) {
        found = true;
        if (s.collect && doc.pathHits.length < MAX_HIGHLIGHTS) doc.pathHits.push({ from: at + this.pathOffset(doc, s), to: at + needle.length + this.pathOffset(doc, s), k: key });
      }
    }
    if (s.field === 'file' || s.field === 'path') return found;
    if (s.ranges === null && !s.collect) return found || (s.sensitive ? doc.content : doc.lower).indexOf(needle) >= 0;
    const pos = doc.positions(needle, s.sensitive);
    if (pos.length === 0) return found;
    if (s.ranges === null) {
      if (s.collect) for (const p of pos) {
        if (doc.hits.length >= MAX_HIGHLIGHTS) break;
        doc.hits.push({ from: p, to: p + needle.length, k: key });
      }
      return true;
    }
    if (doc.isTruncated(needle, s.sensitive)) {
      // A word on nearly every line: its next occurrence after the start of a range is close, indexOf is cheap.
      const hay = s.sensitive ? doc.content : doc.lower;
      for (const r of s.ranges) {
        const at = hay.indexOf(needle, r.from);
        if (at >= 0 && at + needle.length <= r.to) {
          found = true;
          if (s.collect && doc.hits.length < MAX_HIGHLIGHTS) doc.hits.push({ from: at, to: at + needle.length, k: key });
          if (!s.collect) return true;
        }
      }
      return found;
    }
    for (const r of s.ranges) {
      let i = lowerBound(pos, r.from);
      let inRange = false;
      for (; i < pos.length && (pos[i] ?? 0) + needle.length <= r.to; i++) {
        inRange = true;
        if (!s.collect) break;
        if (doc.hits.length < MAX_HIGHLIGHTS) doc.hits.push({ from: pos[i] ?? 0, to: (pos[i] ?? 0) + needle.length, k: key });
        else break;
      }
      if (inRange) {
        found = true;
        if (!s.collect) return true;
      }
    }
    return found;
  }

  private re(doc: Doc, source: string, s: Scope): boolean {
    const re = this.regex(source, s.sensitive);
    const key = `r${s.sensitive ? 's' : 'i'}${source}`;
    if (s.exact) {
      re.lastIndex = 0;
      return re.test(doc.content);
    }
    let found = false;
    const ft = this.fieldText(doc, s);
    if (ft !== null) {
      re.lastIndex = 0;
      const m = re.exec(ft);
      if (m) {
        found = true;
        if (s.collect && m[0].length > 0) doc.pathHits.push({ from: m.index + this.pathOffset(doc, s), to: m.index + m[0].length + this.pathOffset(doc, s), k: key });
      }
    }
    if (s.field === 'file' || s.field === 'path') return found;
    const ranges = s.ranges ?? [{ from: 0, to: doc.content.length }];
    for (const r of ranges) {
      const text = r.from === 0 && r.to === doc.content.length ? doc.content : doc.content.slice(r.from, r.to);
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      let any = false;
      while ((m = re.exec(text)) !== null) {
        any = true;
        if (!s.collect || doc.hits.length >= MAX_HIGHLIGHTS) break;
        if (m[0].length > 0) doc.hits.push({ from: r.from + m.index, to: r.from + m.index + m[0].length, k: key });
        else re.lastIndex++;
      }
      if (any) {
        found = true;
        if (!s.collect) return true;
      }
    }
    return found;
  }

  private tag(doc: Doc, raw: string, s: Scope): boolean {
    if (doc.isValue) return false;
    const want = raw.toLowerCase();
    if (!want) return doc.meta.tags.length > 0;
    let found = false;
    // Inside units: only the text tags on the unit's lines, found by binary search (review 6.4 R64-4).
    const candidates = s.ranges === null
      ? doc.meta.tags
      : s.ranges.flatMap((r) => {
          const tl = doc.tagLines();
          const first = doc.lineOf(r.from);
          const last = doc.lineOf(Math.max(r.from, r.to - 1));
          let lo = 0;
          let hi = tl.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if ((tl[mid]?.line ?? 0) < first) lo = mid + 1;
            else hi = mid;
          }
          const out: { line: number; tag: string; source: 'text' | 'property' }[] = [];
          for (let i = lo; i < tl.length && (tl[i]?.line ?? 0) <= last; i++) {
            const t = tl[i];
            if (t && t.prefixes.includes(want)) out.push({ line: t.line, tag: t.tag, source: 'text' });
          }
          return out;
        });
    for (const t of candidates) {
      if (s.ranges === null && !tagPrefixes(t.tag).includes(want)) continue;
      found = true;
      if (!s.collect) return true;
      if (s.collect && t.source === 'text') {
        const line = doc.lines()[t.line];
        if (line) {
          const at = doc.lower.indexOf(`#${t.tag.toLowerCase()}`, line.from);
          if (at >= 0 && at < line.to && doc.hits.length < MAX_HIGHLIGHTS) doc.hits.push({ from: at, to: at + t.tag.length + 1, k: `t${want}` });
        }
      }
    }
    return found;
  }

  private unit(doc: Doc, u: Unit, c: QueryNode | null, s: Scope): boolean {
    let units = doc.unitRanges(u);
    if (s.ranges !== null) {
      // Units inside the outer ranges, found by binary search on their sorted starts (review 6.4 R64-4).
      const all = units;
      units = [];
      for (const r of s.ranges) {
        let lo = 0;
        let hi = all.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if ((all[mid]?.from ?? 0) < r.from) lo = mid + 1;
          else hi = mid;
        }
        for (let i = lo; i < all.length && (all[i]?.from ?? 0) < r.to; i++) if ((all[i]?.to ?? 0) <= r.to) units.push(all[i] as Range);
      }
    }
    // A word the sub-query cannot match without: only units holding it are evaluated (most lines lack it).
    const req = c ? requiredWord(c, s.sensitive) : null;
    let pos: number[] | null = null;
    let len = 0;
    if (req) {
      const needle = req.sensitive ? req.text : foldCase(req.text);
      pos = doc.positions(needle, req.sensitive);
      len = needle.length;
      if (pos.length === 0) return false;
      if (doc.isTruncated(needle, req.sensitive)) pos = null;
    }
    let found = false;
    let n = 0;
    for (const x of units) {
      if (++n % 256 === 0) this.check?.();
      if (pos) {
        const i = lowerBound(pos, x.from);
        if (i >= pos.length || (pos[i] ?? 0) + len > x.to) continue;
      }
      if (c === null || this.ev(doc, c, { ...s, ranges: [x], field: 'content' })) {
        found = true;
        if (!s.collect) return true;
      }
    }
    return found;
  }

  private prop(doc: Doc, name: QueryNode, value: { kind: 'null' } | { kind: 'cmp'; op: CmpOp; value: string } | { kind: 'expr'; c: QueryNode } | null, s: Scope): boolean {
    if (doc.isValue) return false;
    const props = doc.meta.properties;
    let found = false;
    for (const [k, v] of Object.entries(props)) {
      const keyDoc = new Doc('', k, null, null, true);
      if (!this.ev(keyDoc, name, { ranges: null, field: 'content', sensitive: false, collect: false, exact: true })) continue;
      let ok: boolean;
      if (value === null) ok = true;
      else if (value.kind === 'null') ok = v === null;
      else if (value.kind === 'cmp') ok = compare(v, value.op, value.value);
      else {
        ok = scalarStrings(v).some((str) => this.ev(new Doc('', str, null, null, true), value.c, { ranges: null, field: 'content', sensitive: s.sensitive, collect: false, exact: false }));
      }
      if (ok) {
        found = true;
        if (s.collect) {
          // Highlight the property line in the front matter.
          const fm = FRONT.exec(doc.content);
          if (fm) {
            // The line that starts with the key (not "a:" inside "data:", review 6.4 R64-6).
            const want = foldCase(k);
            for (const l of doc.lines()) {
              if (l.to > fm[0].length) break;
              const text = doc.content.slice(l.from, l.to);
              const indent = text.length - text.trimStart().length;
              if (!foldCase(text.trimStart()).startsWith(`${want}:`)) continue;
              if (doc.hits.length < MAX_HIGHLIGHTS) doc.hits.push({ from: l.from + indent, to: l.from + indent + k.length, k: `p${want}` });
              break;
            }
          }
        }
        if (!s.collect) return true;
      }
    }
    return found;
  }
}

/**
 * Sort key of a name: "natural" order as the file explorer shows it, without case and accents, numbers by value
 * ("Notiz 9" before "Notiz 10"). Plain string comparison of these keys is many times faster than a collator.
 */
const sortKeys = new Map<string, string>();
export function nameKey(s: string): string {
  let k = sortKeys.get(s);
  if (k === undefined) {
    k = foldCase(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/\d+/g, (d) => d.replace(/^0+(?=\d)/, '').padStart(16, '0'));
    if (sortKeys.size > 50_000) sortKeys.clear();
    sortKeys.set(s, k);
  }
  return k;
}

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function byName(a: QueryHit, b: QueryHit): number {
  return cmpStr(nameKey(a.path.slice(a.path.lastIndexOf('/') + 1)), nameKey(b.path.slice(b.path.lastIndexOf('/') + 1))) || cmpStr(nameKey(a.path), nameKey(b.path)) || cmpStr(a.path, b.path);
}

const SNIPPET_WIDTH = 160;

function snippetsOf(doc: Doc, max: number): Snippet[] {
  if (max <= 0 || doc.hits.length === 0) return [];
  const sorted = [...doc.hits].sort((a, b) => a.from - b.from || b.to - a.to);
  const byLine = new Map<number, [number, number][]>();
  for (const h of sorted) {
    const line = doc.lineOf(h.from);
    const list = byLine.get(line) ?? [];
    list.push([h.from, h.to]);
    byLine.set(line, list);
    if (byLine.size > max) break;
  }
  const out: Snippet[] = [];
  const lines = doc.lines();
  for (const [line, ranges] of [...byLine].slice(0, max)) {
    const r = lines[line] as Range;
    let from = r.from;
    let to = r.to;
    if (to - from > SNIPPET_WIDTH) {
      const first = ranges[0]?.[0] ?? from;
      from = Math.max(r.from, first - 60);
      to = Math.min(r.to, from + SNIPPET_WIDTH);
    }
    const text = doc.content.slice(from, to);
    const rel: [number, number][] = [];
    for (const [a, b] of ranges) {
      const x = Math.max(a, from) - from;
      const y = Math.min(b, to) - from;
      if (y > x && !rel.some(([p, q]) => x < q && y > p)) rel.push([x, y]);
    }
    out.push({ line, text: (from > r.from ? '…' : '') + text + (to < r.to ? '…' : ''), ranges: from > r.from ? rel.map(([a, b]) => [a + 1, b + 1]) : rel });
  }
  return out;
}

/** Runs a search over the notes the caller passes (only notes the person may read). */
export function runQuery(query: string | ParsedQuery, docs: Iterable<QueryDoc>, opts: QueryOptions = {}): QueryResult {
  const parsed = typeof query === 'string' ? parseQuery(query) : query;
  if (parsed.empty) return { hits: [], total: 0 };
  const ev = new Evaluator(opts.matchCase === true, opts.check);
  const limit = Math.max(1, Math.min(opts.limit ?? 200, 5000));
  const maxSnippets = Math.max(0, Math.min(opts.snippets ?? 5, 50));
  const sort = opts.sort ?? 'name-asc';
  const matched: { doc: Doc; hit: QueryHit }[] = [];
  let n = 0;
  // First pass decides only (no highlights, an existence test per word); highlights are gathered afterwards for the
  // notes that need them: all matches for relevance (term frequencies), else only the hits that are returned.
  const collect = (doc: Doc): void => {
    if (doc.hits.length === 0 && doc.pathHits.length === 0) ev.top(doc, parsed.root, true);
  };
  for (const d of docs) {
    if (++n % 64 === 0) opts.check?.();
    const doc = new Doc(d.path, d.content, d.meta ?? null, d.key ?? null);
    const ok = ev.top(doc, parsed.root, false);
    doc.release();
    if (!ok) continue;
    matched.push({ doc, hit: { path: d.path, score: 0, pathRanges: [], snippets: [], matches: 0, mtime: d.mtime, ctime: d.ctime } });
  }
  if (sort === 'relevance') {
    // tf-idf over the matching notes only (nothing of notes outside the caller's set enters the numbers). A term counts
    // its occurrences in the whole note (cheap: no unit evaluation); a match in the path weighs three times.
    const terms = relevanceTerms(parsed.root, opts.matchCase === true);
    const df = new Array<number>(terms.length).fill(0);
    const per = matched.map(({ doc }, i) => {
      if (i % 64 === 0) opts.check?.();
      const row = terms.map((t, ti) => {
        const tf = t.field === 'file' || t.field === 'path' ? 0 : ev.count(doc, t);
        const inPath = t.field === 'content' ? false : ev.inPath(doc, t);
        if (tf > 0 || inPath) df[ti] = (df[ti] ?? 0) + 1;
        return { tf, inPath };
      });
      doc.release();
      return row;
    });
    const total = Math.max(1, n);
    matched.forEach(({ doc, hit }, i) => {
      let score = 0;
      (per[i] ?? []).forEach(({ tf, inPath }, ti) => {
        const idf = Math.log(1 + total / Math.max(1, df[ti] ?? 1));
        if (tf > 0) score += (1 + Math.log(tf)) * idf;
        if (inPath) score += 3 * idf;
      });
      // Short notes with the same matches rank higher (as BM25 would).
      hit.score = Math.round((score / (1 + Math.log(1 + doc.content.length / 2000))) * 1000) / 1000;
    });
  }
  const cmp: Record<SortOrder, (a: QueryHit, b: QueryHit) => number> = {
    'name-asc': byName,
    'name-desc': (a, b) => byName(b, a),
    'mtime-desc': (a, b) => b.mtime - a.mtime || byName(a, b),
    'mtime-asc': (a, b) => a.mtime - b.mtime || byName(a, b),
    'ctime-desc': (a, b) => b.ctime - a.ctime || byName(a, b),
    'ctime-asc': (a, b) => a.ctime - b.ctime || byName(a, b),
    relevance: (a, b) => b.score - a.score || byName(a, b),
  };
  matched.sort((a, b) => cmp[sort](a.hit, b.hit));
  const top = matched.slice(0, limit);
  for (const { doc, hit } of top) {
    collect(doc);
    hit.matches = doc.hits.length;
    hit.snippets = snippetsOf(doc, maxSnippets);
    const pr: [number, number][] = [];
    for (const h of doc.pathHits) if (!pr.some(([a, b]) => h.from < b && h.to > a)) pr.push([h.from, h.to]);
    hit.pathRanges = pr.sort((a, b) => a[0] - b[0]);
  }
  return { hits: top.map((x) => x.hit), total: matched.length };
}

interface RelTerm {
  kind: 'text' | 'regex';
  text: string;
  sensitive: boolean;
  field: Field;
}

/** The positive words, phrases and regexes of a query (not under a negation), for relevance. */
function relevanceTerms(root: QueryNode, matchCase: boolean): RelTerm[] {
  const out: RelTerm[] = [];
  const seen = new Set<string>();
  const walk = (n: QueryNode, sensitive: boolean, field: Field): void => {
    switch (n.t) {
      case 'and': case 'or': n.c.forEach((c) => walk(c, sensitive, field)); return;
      case 'not': case 'tag': case 'prop': return;
      case 'field': walk(n.c, sensitive, n.field); return;
      case 'case': walk(n.c, n.sensitive, field); return;
      case 'unit': if (n.c) walk(n.c, sensitive, 'content'); return;
      case 'term': case 'regex': {
        const t: RelTerm = { kind: n.t === 'term' ? 'text' : 'regex', text: n.t === 'term' ? n.text : n.source, sensitive, field };
        const k = JSON.stringify(t);
        if (t.text && !seen.has(k)) {
          seen.add(k);
          out.push(t);
        }
      }
    }
  };
  walk(root, matchCase, 'all');
  return out;
}

/** A plain word or phrase that must occur for `n` to match inside a unit (null when there is none to rely on). */
function requiredWord(n: QueryNode, sensitive: boolean): { text: string; sensitive: boolean } | null {
  switch (n.t) {
    case 'term': return n.text ? { text: n.text, sensitive } : null;
    case 'case': return requiredWord(n.c, n.sensitive);
    case 'field': return n.field === 'content' ? requiredWord(n.c, sensitive) : null;
    case 'and':
      for (const c of n.c) {
        const r = requiredWord(c, sensitive);
        if (r) return r;
      }
      return null;
    default: return null;
  }
}
