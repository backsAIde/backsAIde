import { formatDate } from '../../datefmt.js';
import type { PropertyValue } from '../../frontmatter.js';
import type { LinearRegExp } from './regex.js';

/**
 * Values of the Bases type system (help.obsidian.md/bases/syntax, "Types"): the JavaScript primitives, lists (arrays),
 * and tagged objects for dates, durations, objects, links, URLs, files, regular expressions, images, icons and HTML.
 */

export interface BaseLink {
  /** Link target as written (path or name, without `#subpath` and `|display`). */
  target: string;
  subpath: string;
  display: string | null;
  embed: boolean;
}

/** One row of a base: a file of the vault as the reader may see it. Built by the host (server) from its index. */
export interface BaseDoc {
  path: string;
  ctime: number;
  mtime: number;
  size: number;
  properties: Record<string, PropertyValue>;
  /** Tags without `#` (text and `tags` property), as written. */
  tags: string[];
  /** Internal links of the note including links in properties (not embeds). */
  links: BaseLink[];
  embeds: BaseLink[];
  /** Tasks of the note (Dataview TASK). */
  tasks?: { line: number; status: string; done: boolean; text: string }[];
  /** Dataview inline fields (`key:: value`), only when a DQL query asks for them. */
  fields?: Record<string, PropertyValue>;
}

export type Val = null | boolean | number | string | Val[] | DateV | DurV | ObjV | LinkV | UrlV | FileV | RegexV | ImageV | IconV | HtmlV | CtxV;

export interface DateV { k: 'date'; ms: number; time: boolean }
export interface DurV { k: 'dur'; months: number; days: number; ms: number }
export interface ObjV { k: 'obj'; map: Map<string, Val> }
export interface LinkV { k: 'link'; target: string; subpath: string; display: Val }
export interface UrlV { k: 'url'; href: string; display: Val }
export interface FileV { k: 'file'; doc: BaseDoc }
export interface RegexV { k: 'regex'; re: LinearRegExp }
export interface ImageV { k: 'image'; src: Val }
export interface IconV { k: 'icon'; name: string }
export interface HtmlV { k: 'html'; html: string }
/** `this`: the file the base is shown for; `.file` is its file, other names its properties. */
export interface CtxV { k: 'ctx'; doc: BaseDoc }

export class EvalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvalError';
  }
}

export const isTagged = (v: Val): v is Exclude<Val, null | boolean | number | string | Val[]> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function typeOf(v: Val): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'string') return 'string';
  if (Array.isArray(v)) return 'list';
  switch (v.k) {
    case 'date': return 'date';
    case 'dur': return 'duration';
    case 'obj': return 'object';
    case 'link': return 'link';
    case 'url': return 'url';
    case 'file': case 'ctx': return 'file';
    case 'regex': return 'regexp';
    case 'image': return 'image';
    case 'icon': return 'icon';
    case 'html': return 'html';
  }
}

export const DAY = 86_400_000;

export function durMs(d: DurV): number {
  return d.months * 30 * DAY + d.days * DAY + d.ms;
}

/** Truthiness (JavaScript's, plus: an empty list or object is false; an inference, see docs/versionen/6.7.0.md). */
export function truthy(v: Val): boolean {
  if (v === null || v === false || v === 0 || v === '') return false;
  if (typeof v === 'number') return !Number.isNaN(v);
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object' && v.k === 'obj') return v.map.size > 0;
  return true;
}

export function isEmptyVal(v: Val): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v === '';
  if (typeof v === 'number') return Number.isNaN(v);
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object' && v.k === 'obj') return v.map.size === 0;
  return false;
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** A date from text in the forms Obsidian writes and `date()` reads; null when it is none. */
export function parseDateText(s: string): DateV | null {
  const t = s.trim();
  let m = DATE_ONLY.exec(t);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
    return { k: 'date', ms: d.getTime(), time: false };
  }
  m = DATE_TIME.exec(t);
  if (m) {
    const [y, mo, da, h, mi, se, msr, zone] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0), Number((m[7] ?? '0').padEnd(3, '0')), m[8]];
    if (mo < 1 || mo > 12 || da < 1 || da > 31 || h > 23 || mi > 59 || se > 59) return null;
    let ms: number;
    if (zone) {
      const off = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
      ms = Date.UTC(y, mo - 1, da, h, mi, se, msr) - off * 60_000;
    } else ms = new Date(y, mo - 1, da, h, mi, se, msr).getTime();
    return Number.isNaN(ms) ? null : { k: 'date', ms, time: true };
  }
  return null;
}

const URL_RX = /^https?:\/\/[^\s]+$/i;
const WIKI_RX = /^!?\[\[([^\]\n]+)\]\]$/;

/** A link from its inner text `target#sub|display`. */
export function linkFrom(inner: string, display?: Val): LinkV {
  const text = inner.replace(/\\\|/g, '|');
  const bar = text.indexOf('|');
  const main = bar >= 0 ? text.slice(0, bar) : text;
  const disp = bar >= 0 ? text.slice(bar + 1).trim() : null;
  const hash = main.indexOf('#');
  return { k: 'link', target: (hash >= 0 ? main.slice(0, hash) : main).trim(), subpath: hash >= 0 ? main.slice(hash) : '', display: display !== undefined ? display : disp };
}

/** A note property as a Bases value: wiki links, URLs and dates are recognized as Obsidian does in properties. */
export function fromProperty(v: PropertyValue | undefined): Val {
  if (v === undefined || v === null) return null;
  if (Array.isArray(v)) return v.map(fromProperty);
  if (typeof v !== 'string') return v;
  const w = WIKI_RX.exec(v.trim());
  if (w) return linkFrom(w[1] ?? '');
  if (URL_RX.test(v.trim())) return { k: 'url', href: v.trim(), display: null };
  if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(v.trim())) return parseDateText(v) ?? v;
  return v;
}

const p2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

export function fmtDate(d: DateV, format?: string): string {
  if (format !== undefined) return formatDate(new Date(d.ms), format);
  // The default forms directly (thousands of date cells per table; the general formatter is slower).
  const x = new Date(d.ms);
  if (Number.isNaN(x.getTime())) return 'Invalid date';
  const y = x.getFullYear();
  if (y < 0 || y > 9999) return formatDate(x, d.time ? 'YYYY-MM-DD HH:mm' : 'YYYY-MM-DD');
  const day = `${String(y).padStart(4, '0')}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`;
  return d.time ? `${day} ${p2(x.getHours())}:${p2(x.getMinutes())}` : day;
}

/** A duration as short text: "3d 4h", "-2d", "0s". */
export function fmtDur(d: DurV): string {
  const parts: string[] = [];
  const neg = durMs(d) < 0;
  const abs = (n: number): number => Math.abs(n);
  if (d.months) {
    const y = Math.trunc(abs(d.months) / 12);
    const mo = abs(d.months) % 12;
    if (y) parts.push(`${y}y`);
    if (mo) parts.push(`${mo}M`);
  }
  let ms = abs(d.days) * DAY + abs(d.ms);
  const units: [number, string][] = [[7 * DAY, 'w'], [DAY, 'd'], [3_600_000, 'h'], [60_000, 'm'], [1000, 's']];
  for (const [u, n] of units) {
    const q = Math.floor(ms / u);
    if (q) parts.push(`${q}${n}`);
    ms -= q * u;
  }
  if (ms) parts.push(`${Math.round(ms)}ms`);
  return (neg ? '-' : '') + (parts.join(' ') || '0s');
}

export function baseName(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** Text form of a value (toString(), string concatenation, CSV, searching the shown rows). */
export function toText(v: Val): string {
  if (v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v)) return v.map(toText).join(', ');
  switch (v.k) {
    case 'date': return fmtDate(v);
    case 'dur': return fmtDur(v);
    case 'obj': return `{${[...v.map].map(([k, x]) => `${k}: ${toText(x)}`).join(', ')}}`;
    case 'link': return v.display !== null ? toText(v.display) : v.target + v.subpath;
    case 'url': return v.display !== null ? toText(v.display) : v.href;
    case 'file': return baseName(v.doc.path);
    case 'ctx': return baseName(v.doc.path);
    case 'regex': return v.re.toString();
    case 'image': return toText(v.src);
    case 'icon': return v.name;
    case 'html': return v.html;
  }
}

/**
 * toText with a length limit (review 6.7, R67-3): the text is built piece by piece and the limit checked before each
 * piece, so a list of many references to one large text never makes a huge string. `clip` cuts the text at the limit
 * (display, search, sorting); otherwise an EvalError says the text is too long (formulas).
 */
export function textUpTo(v: Val, max: number, clip: boolean): string {
  if (typeof v === 'string') {
    if (v.length <= max) return v;
    if (clip) return v.slice(0, max);
    throw new EvalError('text too long');
  }
  if (!Array.isArray(v) && !(v !== null && typeof v === 'object' && v.k === 'obj')) {
    const s = toText(v);
    if (s.length <= max) return s;
    if (clip) return s.slice(0, max);
    throw new EvalError('text too long');
  }
  const parts: string[] = [];
  let len = 0;
  const add = (s: string): boolean => {
    if (len + s.length > max) {
      if (!clip) throw new EvalError('text too long');
      parts.push(s.slice(0, max - len));
      len = max;
      return false;
    }
    parts.push(s);
    len += s.length;
    return true;
  };
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      if (i && !add(', ')) break;
      if (!add(textUpTo(v[i] ?? null, max - len, clip))) break;
    }
    return parts.join('');
  }
  const map = (v as ObjV).map;
  add('{');
  let first = true;
  for (const [k, x] of map) {
    if (!first && !add(', ')) break;
    first = false;
    if (!add(`${k}: `) || !add(textUpTo(x, Math.max(0, max - len), clip))) break;
  }
  if (len < max) add('}');
  return parts.join('');
}
