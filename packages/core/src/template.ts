import { addDuration, addUnit, daysDuration, formatDate, parseDate, parseDuration, setWeekday, weekStart, type DateLocale, type Duration } from './datefmt.js';
import { parseFrontMatter } from './frontmatter.js';

/**
 * Templates (6.6): Obsidian's core template variables and a SAFE subset of Templater, in one pass over the template.
 *
 * Core (help.obsidian.md/plugins/templates): `{{title}}`, `{{date}}`, `{{time}}`, `{{date:FORMAT}}`, `{{time:FORMAT}}`;
 * as in Calendar and Periodic Notes (obsidian-daily-notes-interface) also offsets `{{date+1d:FORMAT}}` (units y, q, M,
 * w, d, h, m, s), `{{yesterday}}`, `{{tomorrow}}` and `{{monday:FORMAT}}` (a day of the note's week).
 *
 * Templater (silentvoid13.github.io/Templater), only what needs no script: `<% expression %>` with `tp.date.now`,
 * `tp.date.tomorrow`, `tp.date.yesterday`, `tp.date.weekday`, `tp.file.title`, `tp.file.creation_date`,
 * `tp.file.last_modified_date`, `tp.file.folder`, `tp.file.path`, `tp.file.cursor`, `tp.system.prompt`,
 * `tp.system.suggester`; literals (text, numbers, true/false/null, lists) and `+`; `await` is allowed and ignored;
 * whitespace control `<%_ _%>` and `<%- -%>`.
 *
 * Security: template text is never executed. Our own tokenizer and parser read the expression; whatever they do not
 * know (`<%* … %>` execution commands, assignments, arrow functions, other functions, `${…}`) stays in the note as it
 * was written, and a warning says so. There is no eval, no Function, no vm. Every value (a note title, an answer to a
 * prompt, a date) goes into the output as text and is never read as a template again, so a title like
 * `{{date}}` or `<% tp.system.prompt() %>` stays that text (no recursive expansion). Inside the template's front
 * matter, line breaks of values become spaces (an answer cannot add properties).
 */

export interface TemplateContext {
  /** Name of the note the template goes into (without `.md`). */
  title: string;
  /** Vault path of that note (`Ordner/Name.md`). */
  path: string;
  /** Now. */
  now: Date;
  /** The note's date (a daily note's day); `{{date}}`, `{{time}}` and weekday variables use it. Default: now. */
  date?: Date;
  /** Formats of `{{date}}` and `{{time}}` without their own format (Obsidian's defaults YYYY-MM-DD and HH:mm). */
  dateFormat?: string;
  timeFormat?: string;
  locale?: DateLocale;
  /** Creation and change time of the note (Templater's tp.file.creation_date / last_modified_date). Default: now. */
  created?: Date;
  modified?: Date;
}

export type AskRequest =
  | { kind: 'prompt'; label: string; initial: string; multiline: boolean }
  | { kind: 'suggest'; label: string; items: string[] };

/** Asks the person (a dialog). Null: cancelled. For a suggester the answer is the index of the chosen item, as text. */
export type Ask = (q: AskRequest) => Promise<string | null>;

export interface RenderResult {
  text: string;
  /** What was left as written, with the reason (shown to the person). */
  warnings: string[];
  /** Where `tp.file.cursor()` stood in the output, or null. */
  cursor: number | null;
  /** A prompt with `throw_on_cancel` was cancelled: nothing should be inserted. */
  cancelled: boolean;
}

export const TEMPLATE_LIMITS = { source: 200_000, output: 1_000_000, tags: 500, prompts: 20, tag: 2000 } as const;

const DEFAULT_DATE = 'YYYY-MM-DD';
const DEFAULT_TIME = 'HH:mm';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

class Cancelled extends Error {}
class Unsupported extends Error {}

type Value = string | number | boolean | null | Value[];

const text = (v: Value): string => (v === null ? '' : Array.isArray(v) ? v.map(text).join(',') : String(v));

/** One core variable (`{{…}}` without the braces), or null when it is none. */
function coreVariable(inner: string, ctx: TemplateContext): string | null {
  const locale = ctx.locale ?? 'en';
  const date = ctx.date ?? ctx.now;
  const df = ctx.dateFormat || DEFAULT_DATE;
  if (/^\s*title\s*$/i.test(inner)) return ctx.title;
  const y = /^\s*(yesterday|tomorrow)\s*$/i.exec(inner);
  if (y) return formatDate(addUnit(date, (y[1] ?? '').toLowerCase() === 'yesterday' ? -1 : 1, 'd'), df, locale);
  const m = /^\s*(date|time)\s*(?:(([+-]\d{1,6})([yqmwdhsQM]))\s*)?(:[\s\S]+)?$/i.exec(inner);
  if (m) {
    let d = date;
    // The time of day of a note's date is now's (as obsidian-daily-notes-interface does).
    if (ctx.date) d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), ctx.now.getHours(), ctx.now.getMinutes(), ctx.now.getSeconds());
    if (m[2]) d = addUnit(d, Number(m[3]), m[4] ?? 'd');
    const fmt = m[5] ? m[5].slice(1).trim() : (m[1] ?? '').toLowerCase() === 'date' ? df : ctx.timeFormat || DEFAULT_TIME;
    return formatDate(d, fmt, locale);
  }
  const w = /^\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s*:(.*)$/i.exec(inner);
  if (w) {
    const idx = DAYS.indexOf((w[1] ?? '').toLowerCase());
    return formatDate(setWeekday(date, (idx - weekStart(locale) + 7) % 7, locale), (w[2] ?? '').trim(), locale);
  }
  return null;
}

// ------------------------------------------------------------------ Templater expressions

type Tok = { t: 'id' | 'num' | 'str' | 'p'; v: string };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i] ?? '';
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const id = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
    if (id) {
      out.push({ t: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    const num = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ t: 'num', v: num[0] });
      i += num[0].length;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let s = '';
      let j = i + 1;
      for (; j < src.length && src[j] !== c; j++) {
        let ch = src[j] ?? '';
        if (ch === '\n' && c !== '`') throw new Unsupported('line break in text');
        // A template literal with ${…} would run code: not ours.
        if (c === '`' && ch === '$' && src[j + 1] === '{') throw new Unsupported('${…}');
        if (ch === '\\') {
          j++;
          const e = src[j] ?? '';
          ch = e === 'n' ? '\n' : e === 't' ? '\t' : e;
        }
        s += ch;
      }
      if (j >= src.length) throw new Unsupported('open text');
      out.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    if ('.(),+-[]'.includes(c)) {
      out.push({ t: 'p', v: c });
      i++;
      continue;
    }
    throw new Unsupported(`sign ${c}`);
  }
  return out;
}

type Node =
  | { k: 'lit'; v: Value }
  | { k: 'list'; items: Node[] }
  | { k: 'path'; path: string }
  | { k: 'call'; path: string; args: Node[] }
  | { k: 'add'; a: Node; b: Node }
  | { k: 'neg'; a: Node };

function parseExpr(src: string): Node {
  const toks = lex(src);
  let i = 0;
  const peek = (): Tok | undefined => toks[i];
  const eat = (v: string): boolean => {
    if (peek()?.t === 'p' && peek()?.v === v) {
      i++;
      return true;
    }
    return false;
  };
  const expect = (v: string): void => {
    if (!eat(v)) throw new Unsupported(`expected ${v}`);
  };
  const primary = (): Node => {
    const tk = peek();
    if (!tk) throw new Unsupported('empty');
    if (tk.t === 'str') {
      i++;
      return { k: 'lit', v: tk.v };
    }
    if (tk.t === 'num') {
      i++;
      return { k: 'lit', v: Number(tk.v) };
    }
    if (eat('-')) return { k: 'neg', a: primary() };
    if (eat('(')) {
      const e = sum();
      expect(')');
      return e;
    }
    if (eat('[')) {
      const items: Node[] = [];
      if (!eat(']')) {
        do items.push(sum());
        while (eat(','));
        expect(']');
      }
      return { k: 'list', items };
    }
    if (tk.t === 'id') {
      i++;
      if (tk.v === 'true' || tk.v === 'false') return { k: 'lit', v: tk.v === 'true' };
      if (tk.v === 'null' || tk.v === 'undefined') return { k: 'lit', v: null };
      let path = tk.v;
      while (eat('.')) {
        const n = peek();
        if (n?.t !== 'id') throw new Unsupported('name');
        path += `.${n.v}`;
        i++;
      }
      if (eat('(')) {
        const args: Node[] = [];
        if (!eat(')')) {
          do args.push(sum());
          while (eat(','));
          expect(')');
        }
        return { k: 'call', path, args };
      }
      return { k: 'path', path };
    }
    throw new Unsupported(`unexpected ${tk.v}`);
  };
  const sum = (): Node => {
    let a = primary();
    while (eat('+')) a = { k: 'add', a, b: primary() };
    return a;
  };
  if (peek()?.t === 'id' && peek()?.v === 'await') i++;
  const e = sum();
  if (i !== toks.length) throw new Unsupported('trailing');
  return e;
}

interface Run {
  ctx: TemplateContext;
  ask: Ask;
  prompts: number;
  cursor: boolean;
}

const str = (v: Value | undefined, d: string): string => (v === undefined || v === null ? d : typeof v === 'string' ? v : (() => { throw new Unsupported('type'); })());
const optNum = (v: Value | undefined): number | undefined => (v === undefined || v === null ? undefined : typeof v === 'number' ? v : (() => { throw new Unsupported('type'); })());
const bool = (v: Value | undefined): boolean => (v === undefined || v === null ? false : typeof v === 'boolean' ? v : (() => { throw new Unsupported('type'); })());

function reference(run: Run, ref: Value | undefined, refFmt: Value | undefined): Date {
  if (ref === undefined || ref === null) return run.ctx.now;
  const r = str(ref, '');
  const d = refFmt === undefined || refFmt === null ? parseDate(r, 'YYYY-MM-DD', run.ctx.locale) ?? isoDate(r) : parseDate(r, str(refFmt, ''), run.ctx.locale);
  if (!d) throw new Unsupported('reference date');
  return d;
}

function isoDate(s: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?$/.test(s)) return null;
  const d = new Date(s.length === 10 ? `${s}T00:00:00` : s.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d;
}

function offsetOf(v: Value | undefined): Duration {
  if (v === undefined || v === null) return daysDuration(0);
  if (typeof v === 'number') return daysDuration(v);
  if (typeof v === 'string') return parseDuration(v) ?? daysDuration(0);
  throw new Unsupported('type');
}

async function call(run: Run, path: string, args: Value[]): Promise<Value> {
  const c = run.ctx;
  const loc = c.locale ?? 'en';
  switch (path) {
    case 'tp.date.now':
      return formatDate(addDuration(reference(run, args[2], args[3]), offsetOf(args[1])), str(args[0], DEFAULT_DATE), loc);
    case 'tp.date.tomorrow':
      return formatDate(addUnit(c.now, 1, 'd'), str(args[0], DEFAULT_DATE), loc);
    case 'tp.date.yesterday':
      return formatDate(addUnit(c.now, -1, 'd'), str(args[0], DEFAULT_DATE), loc);
    case 'tp.date.weekday': {
      const n = optNum(args[1]);
      if (n === undefined) throw new Unsupported('weekday');
      return formatDate(setWeekday(reference(run, args[2], args[3]), n, loc), str(args[0], DEFAULT_DATE), loc);
    }
    case 'tp.file.creation_date':
      return formatDate(c.created ?? c.now, str(args[0], 'YYYY-MM-DD HH:mm'), loc);
    case 'tp.file.last_modified_date':
      return formatDate(c.modified ?? c.now, str(args[0], 'YYYY-MM-DD HH:mm'), loc);
    case 'tp.file.folder': {
      const dir = c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : '';
      return bool(args[0]) ? dir : (dir.split('/').pop() ?? '');
    }
    case 'tp.file.path':
      // There is no file system path on a server: the vault path in both forms.
      return c.path;
    case 'tp.file.cursor':
      run.cursor = true;
      return '';
    case 'tp.system.prompt': {
      if (++run.prompts > TEMPLATE_LIMITS.prompts) throw new Unsupported('too many prompts');
      const a = await run.ask({ kind: 'prompt', label: str(args[0], ''), initial: str(args[1], ''), multiline: bool(args[3]) });
      if (a === null && bool(args[2])) throw new Cancelled();
      return a;
    }
    case 'tp.system.suggester': {
      if (++run.prompts > TEMPLATE_LIMITS.prompts) throw new Unsupported('too many prompts');
      const labels = args[0];
      const items = args[1];
      if (!Array.isArray(labels) || !Array.isArray(items) || labels.length !== items.length || labels.length > 500) throw new Unsupported('suggester lists');
      const limit = optNum(args[4]);
      const shown = labels.slice(0, limit && limit > 0 ? limit : undefined).map(text);
      const a = await run.ask({ kind: 'suggest', label: str(args[3], ''), items: shown });
      const idx = a === null ? -1 : Number(a);
      if (!Number.isInteger(idx) || idx < 0 || idx >= shown.length) {
        if (bool(args[2])) throw new Cancelled();
        return null;
      }
      return items[idx] ?? null;
    }
    default:
      throw new Unsupported(`unknown ${path}`);
  }
}

async function evaluate(run: Run, n: Node): Promise<Value> {
  switch (n.k) {
    case 'lit':
      return n.v;
    case 'list': {
      const out: Value[] = [];
      for (const x of n.items) out.push(await evaluate(run, x));
      return out;
    }
    case 'neg': {
      const v = await evaluate(run, n.a);
      if (typeof v !== 'number') throw new Unsupported('type');
      return -v;
    }
    case 'add': {
      const a = await evaluate(run, n.a);
      const b = await evaluate(run, n.b);
      if (typeof a === 'number' && typeof b === 'number') return a + b;
      return text(a) + text(b);
    }
    case 'path':
      if (n.path === 'tp.file.title') return run.ctx.title;
      throw new Unsupported(`unknown ${n.path}`);
    case 'call': {
      const args: Value[] = [];
      for (const a of n.args) args.push(await evaluate(run, a));
      return call(run, n.path, args);
    }
  }
}

/**
 * The next position of `marker` at or after a point, for points that only grow (review 6.6c, R66C-3). A position found
 * once is kept until the point passes it, and -1 (none left) stays -1, so a text full of openers without a closer is
 * read once in all, not once per opener.
 */
function nextOf(s: string, marker: string): (from: number) => number {
  let at = -2;
  return (from) => {
    if (at === -1 || at >= from) return at;
    at = s.indexOf(marker, from);
    return at;
  };
}

/** Warnings of one run, at most 100 (a text with thousands of broken tags gives no list of thousands). */
function warnList(): { list: string[]; warn: (w: string) => void } {
  const list: string[] = [];
  return { list, warn: (w) => void (list.length < 100 && list.push(w)) };
}

/**
 * Fills in a template for a note. `templater: false` leaves `<% … %>` alone (only the core variables, as Obsidian's
 * own Templates plugin does).
 */
export async function renderTemplate(src: string, ctx: TemplateContext, ask: Ask, opts: { templater?: boolean } = {}): Promise<RenderResult> {
  const { list: warnings, warn } = warnList();
  const source = src.slice(0, TEMPLATE_LIMITS.source);
  if (src.length > TEMPLATE_LIMITS.source) warn(`Vorlage gekürzt auf ${TEMPLATE_LIMITS.source} Zeichen.`);
  const fm = parseFrontMatter(source);
  const fmEnd = fm.present ? fm.bodyStart : 0;
  const run: Run = { ctx, ask, prompts: 0, cursor: false };
  let out = '';
  let cursor: number | null = null;
  let tags = 0;
  let i = 0;
  // The output limit is checked after every value (review 6.6c, O-2): many long values never build more than it.
  let full = false;
  const put = (v: string, at: number): void => {
    out += at < fmEnd ? v.replace(/[\r\n]+/g, ' ') : v;
    if (out.length > TEMPLATE_LIMITS.output) {
      out = out.slice(0, TEMPLATE_LIMITS.output);
      full = true;
    }
  };
  // One forward pass (review 6.6c, R66C-3): every marker is searched from where the last search of it stopped.
  const openVar = nextOf(source, '{{');
  const closeVar = nextOf(source, '}}');
  const openTag = nextOf(source, '<%');
  const closeTag = nextOf(source, '%>');
  while (!full && i < source.length) {
    const a = openVar(i);
    const b = opts.templater === false ? -1 : openTag(i);
    const next = a < 0 ? b : b < 0 ? a : Math.min(a, b);
    if (next < 0) {
      out += source.slice(i);
      break;
    }
    out += source.slice(i, next);
    if (next === a) {
      const end = closeVar(a + 2);
      // Length first: `includes` over a long distance for every opener would be quadratic again.
      const inner = end < 0 || end - a - 2 > 300 ? null : source.slice(a + 2, end);
      const v = inner !== null && !inner.includes('\n') ? coreVariable(inner, ctx) : null;
      if (v === null) {
        out += '{{';
        i = a + 2;
        continue;
      }
      put(v, a);
      i = end + 2;
      continue;
    }
    // A Templater tag.
    const close = closeTag(b + 2);
    if (close < 0 || close - b > TEMPLATE_LIMITS.tag) {
      warn(`Nicht ausgewertet (kein Ende): ${source.slice(b, b + 40)}`);
      out += '<%';
      i = b + 2;
      continue;
    }
    const raw = source.slice(b, close + 2);
    let body = source.slice(b + 2, close);
    let after = close + 2;
    const left = body[0] === '_' || body[0] === '-' ? body[0] : '';
    if (left) body = body.slice(1);
    const exec = body[0] === '*';
    const right = body.endsWith('_') || body.endsWith('-') ? body[body.length - 1] : '';
    if (right) body = body.slice(0, -1);
    if (++tags > TEMPLATE_LIMITS.tags || exec) {
      warn(exec ? `Skript-Befehle werden nie ausgeführt und bleiben als Text stehen: ${raw.slice(0, 60)}` : `Zu viele Befehle, Rest bleibt als Text: ${raw.slice(0, 60)}`);
      out += raw;
      i = after;
      continue;
    }
    let value: string;
    try {
      value = text(await evaluate(run, parseExpr(body)));
    } catch (e) {
      if (e instanceof Cancelled) return { text: '', warnings, cursor: null, cancelled: true };
      warn(`Nicht unterstützt, bleibt als Text: ${raw.slice(0, 80)}`);
      out += raw;
      i = after;
      continue;
    }
    // Whitespace control: `_` all whitespace, `-` one line break, before and after the tag.
    // trimEnd is linear; a regex anchored at the end is quadratic on long whitespace runs (review 6.6, R66-2).
    if (left === '_') out = out.trimEnd();
    else if (left === '-') out = out.replace(/\r?\n$/, '');
    if (run.cursor && cursor === null) cursor = out.length;
    run.cursor = false;
    put(value, b);
    if (right === '_') while (after < source.length && /\s/.test(source[after] ?? '')) after++;
    else if (right === '-') {
      if (source.startsWith('\r\n', after)) after += 2;
      else if (source[after] === '\n') after++;
    }
    i = after;
  }
  if (full) warnings.push('Ergebnis zu groß, abgeschnitten.');
  // A value at the very start of a template without properties cannot become a property block (review 6.6, R66-3).
  const final = out.slice(0, TEMPLATE_LIMITS.output);
  if (!fm.present && parseFrontMatter(final).present) return { text: `\n${final}`, warnings, cursor: cursor === null ? null : cursor + 1, cancelled: false };
  return { text: final, warnings, cursor, cancelled: false };
}

// ------------------------------------------------------------------ daily notes, unique notes

export interface PeriodicSettings {
  /** Moment format of the file name; slashes make folders (`YYYY/MM/YYYY-MM-DD`). */
  format: string;
  /** Folder for new notes ('' = vault root). */
  folder: string;
  /** Vault path of the template note ('' = none). */
  template: string;
}

export const DEFAULT_DAILY: PeriodicSettings = { format: 'YYYY-MM-DD', folder: '', template: '' };
export const DEFAULT_WEEKLY: PeriodicSettings = { format: 'gggg-[W]ww', folder: '', template: '' };
export const DEFAULT_UNIQUE: PeriodicSettings = { format: 'YYYYMMDDHHmm', folder: '', template: '' };

/** Path segments that would leave the vault or name nothing. */
const badSegment = (s: string): boolean => s === '' || s === '.' || s === '..' || /[\u0000-\u001f\\:*?"<>|]/.test(s) || s.length > 200;

/** Vault path of a periodic note (daily, weekly) of the date, or null when the format gives no usable name. */
export function periodicPath(d: Date, s: PeriodicSettings, locale: DateLocale = 'en'): string | null {
  const name = formatDate(d, s.format || DEFAULT_DAILY.format, locale).trim();
  const folder = s.folder.replace(/^\/+|\/+$/g, '');
  const rel = [...(folder ? folder.split('/') : []), ...name.split('/')];
  if (rel.some(badSegment) || rel.length > 20) return null;
  return `${rel.join('/')}.md`;
}

/** The date a path stands for under these settings, or null when it is not such a note. */
export function periodicDate(path: string, s: PeriodicSettings, locale: DateLocale = 'en'): Date | null {
  const folder = s.folder.replace(/^\/+|\/+$/g, '');
  if (!path.endsWith('.md')) return null;
  let rel = path.slice(0, -3);
  if (folder) {
    if (!rel.startsWith(`${folder}/`)) return null;
    rel = rel.slice(folder.length + 1);
  }
  return parseDate(rel, s.format || DEFAULT_DAILY.format, locale);
}

/**
 * The name of a new unique note: the time in the format (Obsidian: YYYYMMDDHHmm); when that name is taken, the next
 * minute (as Obsidian: "the next available timestamp"), at most a day ahead.
 */
export function uniquePath(now: Date, s: PeriodicSettings, exists: (path: string) => boolean, locale: DateLocale = 'en'): string | null {
  for (let i = 0; i < 1440; i++) {
    const p = periodicPath(addUnit(now, i, 'm'), s, locale);
    if (p === null) return null;
    if (!exists(p)) return p;
  }
  return null;
}

// ------------------------------------------------------------------ QuickAdd

export interface FormatContext {
  now: Date;
  locale?: DateLocale;
  /** The value for `{{VALUE}}` / `{{NAME}}` when it is known already (a captured or shared text). */
  value?: string;
  /** The note open now (`{{LINKCURRENT}}`, `{{FILENAMECURRENT}}`), its vault path. */
  current?: string;
  /** Name of the note being made (`{{TITLE}}`). */
  title?: string;
  /** Random source for `{{RANDOM:n}}` (tests). */
  random?: () => number;
}

const UNSUPPORTED_QA = /^(MACRO|TEMPLATE|GLOBAL_VAR|CLIPBOARD|SELECTED|FIELD|FILE|MVALUE|DAILY|WEEKLY|MONTHLY|QUARTERLY|YEARLY|FOLDER|FOLDERCURRENT|LINKSECTION|CURSOR)\b/;

/** Natural words a date prompt takes besides a written date (QuickAdd takes more; these cover the usual ones). */
function vdate(answer: string, now: Date, locale: DateLocale): Date | null {
  const a = answer.trim().toLowerCase();
  const words: Record<string, number> = { today: 0, t: 0, heute: 0, tomorrow: 1, tm: 1, morgen: 1, yesterday: -1, yd: -1, gestern: -1 };
  // Own keys only (review 6.6, R66-4): "constructor" is no date word.
  if (Object.hasOwn(words, a)) return addUnit(now, words[a] ?? 0, 'd');
  return parseDate(answer.trim(), 'YYYY-MM-DD', locale) ?? parseDate(answer.trim(), 'DD.MM.YYYY', locale) ?? parseDate(answer.trim(), 'D.M.YYYY', locale);
}

/**
 * QuickAdd's format syntax (quickadd.obsidian.guide/docs/FormatSyntax), the part that needs no script: `{{VALUE}}` and
 * `{{NAME}}` (asked once), `{{VALUE:name}}` (a named question, asked once), `{{VALUE:a,b,c}}` (a choice),
 * `{{VALUE:x|default:y}}`, `{{DATE}}`, `{{DATE:FORMAT}}`, `{{DATE+3}}`, `{{DATE:FORMAT+-1}}`, `{{TIME}}`, `{{TIME:FORMAT}}`,
 * `{{VDATE:name,FORMAT}}`, `{{LINKCURRENT}}`, `{{FILENAMECURRENT}}`, `{{TITLE}}`, `{{RANDOM:n}}`. One pass, values are
 * never read again (an answer `{{DATE}}` stays that text). Macros, scripts and the rest stay as written, with a warning.
 */
export async function renderFormat(format: string, ctx: FormatContext, ask: Ask): Promise<RenderResult> {
  const warnings: string[] = [];
  const locale = ctx.locale ?? 'en';
  const named = new Map<string, string>();
  let prompts = 0;
  let out = '';
  let i = 0;
  const src = format.slice(0, TEMPLATE_LIMITS.source);
  const question = async (label: string, initial = ''): Promise<string> => {
    if (++prompts > TEMPLATE_LIMITS.prompts) throw new Unsupported('too many prompts');
    const a = await ask({ kind: 'prompt', label, initial, multiline: false });
    if (a === null) throw new Cancelled();
    return a;
  };
  // One forward pass (review 6.6c, R66C-3), as in renderTemplate.
  const open = nextOf(src, '{{');
  const close = nextOf(src, '}}');
  try {
    // Stops as soon as the output limit is passed (review 6.6c, O-2), not after building all of it.
    while (i < src.length && out.length <= TEMPLATE_LIMITS.output) {
      const a = open(i);
      if (a < 0) {
        out += src.slice(i);
        break;
      }
      out += src.slice(i, a);
      const end = close(a + 2);
      const inner = end < 0 || end - a - 2 > 300 ? '' : src.slice(a + 2, end);
      if (end < 0 || end - a - 2 > 300 || inner.includes('\n')) {
        out += '{{';
        i = a + 2;
        continue;
      }
      i = end + 2;
      const v = /^(VALUE|NAME)(?::([^|]*))?(\|.*)?$/.exec(inner);
      if (v) {
        const arg = v[2]?.trim() ?? '';
        const mods = (v[3] ?? '').split('|').filter(Boolean);
        let initial = '';
        for (const m of mods) {
          const d = /^(?:default:)?(.*)$/.exec(m);
          if (/^(label|type|case|multi|custom|optional|trim|format|name|text):?/.test(m) && !m.startsWith('default:')) warnings.push(`Zusatz „|${m}“ wird nicht unterstützt.`);
          else initial = d?.[1] ?? '';
        }
        if (arg.includes(',')) {
          const items = arg.split(',').map((x) => x.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
          const key = `choice:${arg}`;
          if (!named.has(key)) {
            if (++prompts > TEMPLATE_LIMITS.prompts) throw new Unsupported('too many prompts');
            const r = await ask({ kind: 'suggest', label: '', items });
            const idx = r === null ? -1 : Number(r);
            if (!Number.isInteger(idx) || idx < 0 || idx >= items.length) throw new Cancelled();
            named.set(key, items[idx] ?? '');
          }
          out += named.get(key) ?? '';
          continue;
        }
        const key = arg ? `name:${arg}` : 'value';
        if (!named.has(key)) named.set(key, !arg && ctx.value !== undefined ? ctx.value : await question(arg || 'Wert', initial));
        out += named.get(key) ?? '';
        continue;
      }
      const d = /^DATE(?::([^}\n\r+]*))?(\+-?\d{1,6})?$/.exec(inner);
      if (d) {
        const days = d[2] ? Number(d[2].slice(1)) : 0;
        out += formatDate(addUnit(ctx.now, days, 'd'), d[1]?.trim() || DEFAULT_DATE, locale);
        continue;
      }
      const t = /^TIME(?::(.*))?$/.exec(inner);
      if (t) {
        out += formatDate(ctx.now, t[1]?.trim() || DEFAULT_TIME, locale);
        continue;
      }
      const vd = /^VDATE:([^,]+),(.*)$/.exec(inner);
      if (vd) {
        const name = `vdate:${(vd[1] ?? '').trim()}`;
        if (!named.has(name)) {
          const answer = await question((vd[1] ?? '').trim(), '');
          const date = vdate(answer, ctx.now, locale);
          if (!date) {
            warnings.push(`„${answer}“ ist kein Datum.`);
            named.set(name, answer);
          } else named.set(name, formatDate(date, (vd[2] ?? '').split('|')[0]?.trim() || DEFAULT_DATE, locale));
        }
        out += named.get(name) ?? '';
        continue;
      }
      if (inner === 'LINKCURRENT') {
        out += ctx.current ? `[[${(ctx.current.split('/').pop() ?? '').replace(/\.md$/, '')}]]` : '';
        continue;
      }
      if (inner === 'FILENAMECURRENT') {
        out += ctx.current ? (ctx.current.split('/').pop() ?? '').replace(/\.md$/, '') : '';
        continue;
      }
      if (inner === 'TITLE') {
        out += ctx.title ?? '';
        continue;
      }
      const r = /^RANDOM:(\d{1,3})$/.exec(inner);
      if (r) {
        const n = Math.min(100, Math.max(1, Number(r[1])));
        const abc = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        const rnd = ctx.random ?? Math.random;
        for (let k = 0; k < n; k++) out += abc[Math.floor(rnd() * abc.length)] ?? 'x';
        continue;
      }
      if (UNSUPPORTED_QA.test(inner)) warnings.push(`Nicht unterstützt, bleibt als Text: {{${inner.slice(0, 40)}}}`);
      out += `{{${inner}}}`;
    }
  } catch (e) {
    if (e instanceof Cancelled) return { text: '', warnings, cursor: null, cancelled: true };
    if (e instanceof Unsupported) return { text: '', warnings: [...warnings, 'Zu viele Fragen in diesem Format.'], cursor: null, cancelled: true };
    throw e;
  }
  if (out.length > TEMPLATE_LIMITS.output) warnings.push('Ergebnis zu groß, abgeschnitten.');
  return { text: out.slice(0, TEMPLATE_LIMITS.output), warnings, cursor: null, cancelled: false };
}

export type CapturePosition = 'top' | 'bottom' | 'after';

/**
 * Puts a captured text into a note like QuickAdd's capture: at the top (below the properties), at the bottom, or after
 * a line (`after`, compared without surrounding spaces). After a heading it goes to the end of that heading's section
 * (QuickAdd's "insert at end of section", on by default). A missing line is created at the top first.
 */
export function insertCapture(content: string, captured: string, position: CapturePosition, after = ''): string {
  return noNewProperties(content, insertRaw(content, captured, position, after));
}

/**
 * Text from outside (a capture, a share, a direct link, an answer) never turns the start of a note into a property
 * block (review 6.6, R66-3): when the note had none and the result has one, a blank line goes in front.
 */
export function noNewProperties(before: string, after: string): string {
  return !parseFrontMatter(before).present && parseFrontMatter(after).present ? `\n${after}` : after;
}

function insertRaw(content: string, captured: string, position: CapturePosition, after: string): string {
  const fm = parseFrontMatter(content);
  const head = content.slice(0, fm.bodyStart);
  const body = content.slice(fm.bodyStart);
  const entry = captured.replace(/\r\n/g, '\n');
  if (position === 'bottom') {
    if (body === '' || body.endsWith('\n')) return head + body + entry + (entry.endsWith('\n') ? '' : '\n');
    return `${head}${body}\n${entry}${entry.endsWith('\n') ? '' : '\n'}`;
  }
  const line = entry.endsWith('\n') ? entry : `${entry}\n`;
  if (position === 'top' || !after.trim()) return head + line + body;
  const lines = body.split('\n');
  const at = lines.findIndex((l) => l.trim() === after.trim());
  // A missing line is created at the top, with the entry right below it.
  if (at < 0) return `${head}${after.trim()}\n${line}${body}`;
  let insertAt = at + 1;
  const heading = /^(#{1,6})\s/.exec(lines[at] ?? '');
  if (heading) {
    const level = (heading[1] ?? '#').length;
    let k = at + 1;
    for (; k < lines.length; k++) {
      const h = /^(#{1,6})\s/.exec(lines[k] ?? '');
      if (h && (h[1] ?? '').length <= level) break;
    }
    // Before the blank lines that end the section.
    while (k > at + 1 && (lines[k - 1] ?? '').trim() === '') k--;
    insertAt = k;
  }
  const before = lines.slice(0, insertAt);
  const rest = lines.slice(insertAt);
  return head + [...before, ...line.replace(/\n$/, '').split('\n'), ...rest].join('\n');
}
