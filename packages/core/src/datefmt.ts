/**
 * Dates formatted and parsed with Moment.js format strings (6.6), as Obsidian's templates, daily notes, the unique note
 * creator, Calendar, QuickAdd and Templater use them. Own code, written only from public documentation: the format
 * tokens as listed in Moment's documentation (momentjs.com/docs/#/displaying/format/), weeks after ISO 8601 and the
 * usual locale rule "first day of the week, fewest days of January in week 1" (CLDR week data). No code of Moment.js is
 * used (rewritten clean-room in 6.8 after the provenance audit, see LIZENZEN.md). Two locales: English (week starts
 * Sunday, week 1 holds 1 January) and German (week starts Monday, week 1 holds at least four January days, as ISO).
 * All dates are local time.
 */

export type DateLocale = 'en' | 'de';

interface LocaleData {
  months: string[];
  monthsShort: string[];
  weekdays: string[];
  weekdaysShort: string[];
  weekdaysMin: string[];
  /** First day of the week (0 = Sunday) and the fewest days of January week 1 has (1: the week of 1 January; 4: ISO). */
  dow: number;
  minDays: number;
  ordinal(n: number, token: string): string;
  long: Record<'LT' | 'LTS' | 'L' | 'LL' | 'LLL' | 'LLLL', string>;
}

const EN: LocaleData = {
  months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  monthsShort: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  weekdaysShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  weekdaysMin: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
  dow: 0,
  minDays: 1,
  ordinal: (n) => {
    const b = n % 10;
    const suffix = Math.floor((n % 100) / 10) === 1 ? 'th' : b === 1 ? 'st' : b === 2 ? 'nd' : b === 3 ? 'rd' : 'th';
    return `${n}${suffix}`;
  },
  long: { LT: 'h:mm A', LTS: 'h:mm:ss A', L: 'MM/DD/YYYY', LL: 'MMMM D, YYYY', LLL: 'MMMM D, YYYY h:mm A', LLLL: 'dddd, MMMM D, YYYY h:mm A' },
};

const DE: LocaleData = {
  months: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
  monthsShort: ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sep.', 'Okt.', 'Nov.', 'Dez.'],
  weekdays: ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'],
  weekdaysShort: ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'],
  weekdaysMin: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
  dow: 1,
  minDays: 4,
  ordinal: (n) => `${n}.`,
  long: { LT: 'HH:mm', LTS: 'HH:mm:ss', L: 'DD.MM.YYYY', LL: 'D. MMMM YYYY', LLL: 'D. MMMM YYYY HH:mm', LLLL: 'dddd, D. MMMM YYYY HH:mm' },
};

const LOCALES: Record<DateLocale, LocaleData> = { en: EN, de: DE };

/** First day of the week of a locale (0 = Sunday, 1 = Monday). */
export const weekStart = (locale: DateLocale = 'en'): number => LOCALES[locale].dow;

/** Longest format string accepted (a format is typed by the person; this keeps the work bounded). */
export const MAX_FORMAT = 200;

/** The format tokens of the documentation's table (longest first wins). */
const FORMAT_TOKENS = new Set([
  'M', 'Mo', 'MM', 'MMM', 'MMMM', 'Q', 'Qo', 'D', 'Do', 'DD', 'DDD', 'DDDo', 'DDDD', 'd', 'do', 'dd', 'ddd', 'dddd', 'e', 'E',
  'w', 'wo', 'ww', 'W', 'Wo', 'WW', 'YY', 'YYYY', 'YYYYY', 'YYYYYY', 'yy', 'yyy', 'yyyy', 'y', 'yo', 'N', 'NN', 'NNN', 'NNNN', 'NNNNN',
  'gg', 'gggg', 'ggggg', 'GG', 'GGGG', 'GGGGG', 'A', 'a', 'H', 'HH', 'h', 'hh', 'k', 'kk', 'm', 'mm', 's', 'ss',
  'S', 'SS', 'SSS', 'SSSS', 'SSSSS', 'SSSSSS', 'SSSSSSS', 'SSSSSSSS', 'SSSSSSSSS', 'z', 'zz', 'Z', 'ZZ', 'X', 'x',
  'Hmm', 'Hmmss', 'hmm', 'hmmss',
]);
const LONG_TOKENS = new Set(['LT', 'LTS', 'L', 'LL', 'LLL', 'LLLL', 'l', 'll', 'lll', 'llll']);
const LONGEST = 9;

type FmtPiece = { k: 'lit'; s: string } | { k: 'esc'; s: string; raw: string } | { k: 'tok'; s: string };

/**
 * Splits a format into literal text and tokens in one pass from the left, at most LONGEST lookups per position (linear;
 * the R66C-2 guarantee of the date code): `[text]` is literal (up to the next `]`, no `[` inside), a backslash makes
 * the following token (or character) literal, otherwise the longest token of `tokens` at this place, else one character.
 */
function scanFormat(format: string, tokens: Set<string>): FmtPiece[] {
  const out: FmtPiece[] = [];
  const longest = (at: number): string => {
    for (let n = Math.min(LONGEST, format.length - at); n > 0; n--) {
      const t = format.slice(at, at + n);
      if (tokens.has(t)) return t;
    }
    return format.charAt(at);
  };
  let i = 0;
  while (i < format.length) {
    const c = format.charAt(i);
    if (c === '[') {
      const close = format.indexOf(']', i + 1);
      const nextOpen = format.indexOf('[', i + 1);
      if (close > i && (nextOpen < 0 || nextOpen > close)) {
        out.push({ k: 'esc', s: format.slice(i + 1, close), raw: format.slice(i, close + 1) });
        i = close + 1;
        continue;
      }
    }
    if (c === '\\' && i + 1 < format.length) {
      const t = longest(i + 1);
      out.push({ k: 'esc', s: t, raw: `\\${t}` });
      i += 1 + t.length;
      continue;
    }
    const t = longest(i);
    out.push(tokens.has(t) ? { k: 'tok', s: t } : { k: 'lit', s: t });
    i += t.length;
  }
  return out;
}

/** The short form of a long date format: month, day and weekday names one step shorter (`l`, `ll` …). */
function shortForm(f: string): string {
  const shorter: Record<string, string> = { MMMM: 'MMM', MM: 'M', DD: 'D', dddd: 'ddd' };
  return scanFormat(f, new Set(Object.keys(shorter))).map((p) => (p.k === 'tok' ? (shorter[p.s] ?? p.s) : p.k === 'esc' ? p.raw : p.s)).join('');
}

/** Replaces the locale's long formats (`L`, `LL`, `LT` …), up to five rounds (a long format may hold another one). */
function expandLong(format: string, L: LocaleData): string {
  let out = format;
  for (let round = 0; round < 5; round++) {
    let changed = false;
    out = scanFormat(out, LONG_TOKENS).map((p) => {
      if (p.k !== 'tok') return p.k === 'esc' ? p.raw : p.s;
      changed = true;
      const upper = p.s.toUpperCase() as keyof LocaleData['long'];
      return p.s === upper ? L.long[upper] : shortForm(L.long[upper]);
    }).join('');
    if (!changed) break;
  }
  return out;
}

const pad = (n: number, len: number): string => {
  const s = String(Math.abs(Math.trunc(n))).padStart(len, '0');
  return n < 0 ? `-${s}` : s;
};

function dayOfYear(d: Date): number {
  const start = new Date(d.getFullYear(), 0, 1);
  return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - start.getTime()) / 86_400_000) + 1;
}

/** Day number of a calendar date (days since 1970-01-01, free of summer time). */
const dayNumber = (y: number, m: number, d: number): number => Math.round(Date.UTC(y, m, d) / 86_400_000);

/**
 * Day number of the first day of week 1 of `year`: the week (starting on `firstDay`) that holds at least `minDays`
 * days of January. ISO 8601: Monday and four days (the week of 4 January).
 */
function weekOneStart(year: number, firstDay: number, minDays: number): number {
  const jan1 = dayNumber(year, 0, 1);
  const weekday = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const back = (weekday - firstDay + 7) % 7;
  const start = jan1 - back;
  // The week that starts before 1 January has 7 - back days in January.
  return 7 - back >= minDays ? start : start + 7;
}

/** Week and week year of a date; ISO weeks are `firstDay` 1, `minDays` 4. */
export function weekOfYear(d: Date, firstDay: number, minDays: number): { week: number; year: number } {
  const y = d.getFullYear();
  const day = dayNumber(y, d.getMonth(), d.getDate());
  const next = weekOneStart(y + 1, firstDay, minDays);
  if (day >= next) return { week: 1, year: y + 1 };
  const own = weekOneStart(y, firstDay, minDays);
  if (day >= own) return { week: Math.floor((day - own) / 7) + 1, year: y };
  return { week: Math.floor((day - weekOneStart(y - 1, firstDay, minDays)) / 7) + 1, year: y - 1 };
}

/** The first day of a week of a week year (for reading week numbers back). */
function weekDate(year: number, week: number, firstDay: number, minDays: number): Date {
  const n = weekOneStart(year, firstDay, minDays) + (week - 1) * 7;
  const u = new Date(n * 86_400_000);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate());
}

function offset(d: Date, sep: string): string {
  const off = -d.getTimezoneOffset();
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${sign}${pad(Math.floor(a / 60), 2)}${sep}${pad(a % 60, 2)}`;
}

function token(tok: string, d: Date, L: LocaleData): string {
  const Y = d.getFullYear();
  const M = d.getMonth();
  const D = d.getDate();
  const wd = d.getDay();
  const H = d.getHours();
  const h12 = H % 12 === 0 ? 12 : H % 12;
  const loc = (): { week: number; year: number } => weekOfYear(d, L.dow, L.minDays);
  const iso = (): { week: number; year: number } => weekOfYear(d, 1, 4);
  switch (tok) {
    case 'YYYYYY': return `${Y < 0 ? '-' : '+'}${pad(Math.abs(Y), 6)}`;
    case 'YYYYY': return pad(Y, 5);
    case 'YYYY': return Y <= 9999 ? pad(Y, 4) : `+${Y}`;
    case 'YY': return pad(Y % 100, 2);
    case 'Y': return Y <= 9999 ? String(Y) : `+${Y}`;
    case 'Q': return String(Math.floor(M / 3) + 1);
    case 'Qo': return L.ordinal(Math.floor(M / 3) + 1, 'Q');
    case 'M': return String(M + 1);
    case 'Mo': return L.ordinal(M + 1, 'M');
    case 'MM': return pad(M + 1, 2);
    case 'MMM': return L.monthsShort[M] ?? '';
    case 'MMMM': return L.months[M] ?? '';
    case 'D': return String(D);
    case 'Do': return L.ordinal(D, 'D');
    case 'DD': return pad(D, 2);
    case 'DDD': return String(dayOfYear(d));
    case 'DDDo': return L.ordinal(dayOfYear(d), 'DDD');
    case 'DDDD': return pad(dayOfYear(d), 3);
    case 'd': return String(wd);
    case 'do': return L.ordinal(wd, 'd');
    case 'dd': return L.weekdaysMin[wd] ?? '';
    case 'ddd': return L.weekdaysShort[wd] ?? '';
    case 'dddd': return L.weekdays[wd] ?? '';
    case 'e': return String((wd + 7 - L.dow) % 7);
    case 'E': return String(wd === 0 ? 7 : wd);
    case 'w': return String(loc().week);
    case 'wo': return L.ordinal(loc().week, 'w');
    case 'ww': return pad(loc().week, 2);
    case 'W': return String(iso().week);
    case 'Wo': return L.ordinal(iso().week, 'W');
    case 'WW': return pad(iso().week, 2);
    case 'gg': return pad(loc().year % 100, 2);
    case 'gggg': return pad(loc().year, 4);
    case 'ggggg': return pad(loc().year, 5);
    case 'GG': return pad(iso().year % 100, 2);
    case 'GGGG': return pad(iso().year, 4);
    case 'GGGGG': return pad(iso().year, 5);
    case 'A': return H > 11 ? 'PM' : 'AM';
    case 'a': return H > 11 ? 'pm' : 'am';
    case 'H': return String(H);
    case 'HH': return pad(H, 2);
    case 'h': return String(h12);
    case 'hh': return pad(h12, 2);
    case 'k': return String(H === 0 ? 24 : H);
    case 'kk': return pad(H === 0 ? 24 : H, 2);
    case 'm': return String(d.getMinutes());
    case 'mm': return pad(d.getMinutes(), 2);
    case 's': return String(d.getSeconds());
    case 'ss': return pad(d.getSeconds(), 2);
    case 'Hmm': return `${H}${pad(d.getMinutes(), 2)}`;
    case 'Hmmss': return `${H}${pad(d.getMinutes(), 2)}${pad(d.getSeconds(), 2)}`;
    case 'hmm': return `${h12}${pad(d.getMinutes(), 2)}`;
    case 'hmmss': return `${h12}${pad(d.getMinutes(), 2)}${pad(d.getSeconds(), 2)}`;
    case 'X': return String(Math.floor(d.getTime() / 1000));
    case 'x': return String(d.getTime());
    case 'Z': return offset(d, ':');
    case 'ZZ': return offset(d, '');
    // Time zone names need a time zone database Moment itself does not have without moment-timezone: empty, as there.
    case 'z': case 'zz': return '';
    default:
      if (/^S{1,9}$/.test(tok)) return pad(d.getMilliseconds(), 3).padEnd(9, '0').slice(0, tok.length);
      // Eras and the year of an era (N, y) are not supported: shown as written.
      return tok;
  }
}

/** Formats a date with a Moment format string. An empty format gives Moment's default ISO form without milliseconds. */
export function formatDate(d: Date, format: string, locale: DateLocale = 'en'): string {
  if (Number.isNaN(d.getTime())) return 'Invalid date';
  const L = LOCALES[locale];
  const f = format === '' ? 'YYYY-MM-DDTHH:mm:ssZ' : format.slice(0, MAX_FORMAT);
  // Literal text and escaped tokens as written; a single character outside the table goes through `token` (one-letter
  // forms like `Y` are documented there) and otherwise stays as it is.
  return scanFormat(expandLong(f, L), FORMAT_TOKENS).map((p) => (p.k === 'esc' ? p.s : token(p.s, d, L))).join('');
}

// ------------------------------------------------------------------ arithmetic

export interface Duration {
  months: number;
  days: number;
  ms: number;
}

const ZERO: Duration = { months: 0, days: 0, ms: 0 };

/**
 * The parts of an ISO 8601 duration in one pass (own scanner after the standard's form `PnYnMnWnDTnHnMnS`): index 1
 * the overall sign, 2 to 8 the numbers of Y, M, W, D, H, M, S (undefined when missing). Each part is an optional sign
 * and digits with `.` or `,`; the designators come in this order, the time ones after `T`. Null when it is no duration.
 */
function durationParts(t: string): (string | undefined)[] | null {
  const out: (string | undefined)[] = [t, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined];
  let i = 0;
  if (t[i] === '-' || t[i] === '+') out[1] = t[i++];
  if (t[i] !== 'P') return null;
  i++;
  const date = ['Y', 'M', 'W', 'D'];
  const time = ['H', 'M', 'S'];
  let slot = 0;
  let inTime = false;
  while (i < t.length) {
    if (t[i] === 'T' && !inTime) {
      inTime = true;
      slot = 0;
      i++;
      continue;
    }
    let j = i;
    if (t[j] === '-' || t[j] === '+') j++;
    while (j < t.length && /[0-9.,]/.test(t[j] ?? '')) j++;
    const designator = t[j];
    const names = inTime ? time : date;
    let k = slot;
    while (k < names.length && names[k] !== designator) k++;
    if (k >= names.length) return null;
    out[(inTime ? 6 : 2) + k] = t.slice(i, j);
    slot = k + 1;
    i = j + 1;
  }
  return out;
}

/**
 * An ISO 8601 duration like Moment's `moment.duration("P1Y2M3DT4H")`: `P[n]Y[n]M[n]W[n]D[T[n]H[n]M[n]S]`, each part may
 * be negative (`P-1M`), a sign in front negates all. Anything else gives null (Moment: a zero duration).
 */
export function parseDuration(s: string): Duration | null {
  const m = durationParts(s.trim());
  if (!m || s.trim().length > 60) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const n = (x: string | undefined): number => {
    if (x === undefined || x === '') return 0;
    const v = Number.parseFloat(x.replace(',', '.'));
    return Number.isFinite(v) ? v * sign : 0;
  };
  return {
    months: Math.trunc(n(m[2]) * 12 + n(m[3])),
    days: Math.trunc(n(m[4]) * 7 + n(m[5])),
    ms: Math.round((n(m[6]) * 3600 + n(m[7]) * 60 + n(m[8])) * 1000),
  };
}

export const daysDuration = (n: number): Duration => ({ ...ZERO, days: Math.trunc(n) });

/** Adds a duration as Moment does: milliseconds, then days (calendar days), then months (clamped to the month's end). */
export function addDuration(d: Date, dur: Duration): Date {
  const out = new Date(d.getTime() + dur.ms);
  if (dur.days) out.setDate(out.getDate() + dur.days);
  if (dur.months) {
    const day = out.getDate();
    out.setDate(1);
    out.setMonth(out.getMonth() + dur.months);
    const last = new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate();
    out.setDate(Math.min(day, last));
  }
  return out;
}

export const addDays = (d: Date, n: number): Date => addDuration(d, daysDuration(n));

/**
 * Moment's `add(n, unit)` for one-letter units, as in `{{date+1d:YYYY-MM-DD}}` (Calendar and Periodic Notes):
 * y years, Q/q quarters, M months, w weeks, d days, h hours, m minutes, s seconds.
 */
export function addUnit(d: Date, n: number, unit: string): Date {
  switch (unit) {
    case 'y': return addDuration(d, { ...ZERO, months: n * 12 });
    case 'Q': case 'q': return addDuration(d, { ...ZERO, months: n * 3 });
    case 'M': return addDuration(d, { ...ZERO, months: n });
    case 'w': return addDuration(d, { ...ZERO, days: n * 7 });
    case 'd': return addDuration(d, { ...ZERO, days: n });
    case 'h': return addDuration(d, { ...ZERO, ms: n * 3_600_000 });
    case 'm': return addDuration(d, { ...ZERO, ms: n * 60_000 });
    case 's': return addDuration(d, { ...ZERO, ms: n * 1000 });
    default: return d;
  }
}

/** Moment's `weekday(n)`: the day `n` of the locale week of `d` (0 = first day of the week; 7 = the next week's). */
export function setWeekday(d: Date, n: number, locale: DateLocale = 'en'): Date {
  const cur = (d.getDay() + 7 - LOCALES[locale].dow) % 7;
  return addDays(d, Math.trunc(n) - cur);
}

/** Start of the day (00:00 local time). */
export const startOfDay = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// ------------------------------------------------------------------ parsing

interface Parts {
  Y?: number;
  M?: number;
  D?: number;
  H?: number;
  m?: number;
  s?: number;
  ms?: number;
  pm?: boolean;
  doy?: number;
  wk?: { week: number; year?: number; iso: boolean };
  X?: number;
}

/** One piece of a parse format: fixed text, a number of `min`–`max` digits, one of some names, or a small fixed pattern. */
type Piece =
  | { k: 'lit'; s: string }
  | { k: 'num'; min: number; max: number; set: (v: string, p: Parts) => boolean }
  | { k: 'alt'; list: string[]; set: (v: string, p: Parts) => boolean }
  | { k: 're'; re: RegExp; set: (v: string, p: Parts) => boolean };

/** Work limit of one parse (review 6.6c, R66C-2): steps of the scanner, whatever the format and the text. */
const PARSE_STEPS = 5000;

const isDigit = (c: number): boolean => c >= 48 && c <= 57;

/**
 * Parses a text written with a Moment format (strictly: the text must give back exactly the same text when formatted
 * again). Supported: years, months (numbers and names), days, day of year, weekday names (checked), hours, minutes,
 * seconds, fractions, AM/PM, locale and ISO weeks with their week years, `X`/`x`, escaped text. Returns null when the
 * text does not match. Used for daily notes (which notes are daily notes, the previous and the next one) and for
 * Templater's `reference`.
 *
 * No regular expression over the whole format (review 6.6, R66-1; review 6.6c, R66C-2): a scanner reads the text from
 * left to right. Numbers take as many digits as they may (greedy), which is exact because a format in which a number
 * of variable width is followed by anything that can start with a digit (another number, a digit as text such as the
 * `1` in `Y1Y`) is ambiguous and refused. Only names can be tried in more than one way, and a step limit bounds that.
 */
export function parseDate(text: string, format: string, locale: DateLocale = 'en'): Date | null {
  if (text.length > 200) return null;
  const L = LOCALES[locale];
  const f = expandLong(format.slice(0, MAX_FORMAT), L);
  const pieces: Piece[] = [];
  let prevVar = false;
  let groups = 0;
  let ok = true;
  /** A piece that starts with a digit: refused right after a number of variable width (the split would be ambiguous). */
  const digitStart = (): void => {
    if (prevVar) ok = false;
  };
  const numeric = (variable: boolean): void => {
    digitStart();
    if (++groups > 24) ok = false;
    prevVar = variable;
  };
  const lit = (s: string): void => {
    if (!s) return;
    if (isDigit(s.charCodeAt(0))) digitStart();
    prevVar = false;
    const last = pieces[pieces.length - 1];
    if (last?.k === 'lit') last.s += s;
    else pieces.push({ k: 'lit', s });
  };
  const name = (list: string[], set: (i: number, p: Parts) => void): void => {
    prevVar = false;
    pieces.push({
      k: 'alt',
      list: [...list].sort((a, b) => b.length - a.length),
      set: (v, p) => {
        const i = list.findIndex((x) => x.toLowerCase() === v.toLowerCase());
        if (i < 0) return false;
        set(i, p);
        return true;
      },
    });
  };
  const num = (min: number, max: number, set: (n: number, p: Parts) => void): void => {
    numeric(min !== max);
    pieces.push({ k: 'num', min, max, set: (v, p) => ((set(Number(v), p)), true) });
  };
  /** A small pattern with one way to match (no choice inside that a later piece could change). */
  const pattern = (re: string, set: (v: string, p: Parts) => boolean): void => {
    pieces.push({ k: 're', re: new RegExp(re, 'y'), set });
  };
  const ord = (set: (n: number, p: Parts) => void): void => {
    numeric(false);
    pattern(locale === 'de' ? '\\d{1,3}\\.' : '\\d{1,3}(?:st|nd|rd|th)', (v, p) => (set(Number(/^\d+/.exec(v)?.[0] ?? ''), p), true));
  };
  const ignore = (r: string): void => {
    numeric(false);
    pattern(r, () => true);
  };
  for (const piece of scanFormat(f, FORMAT_TOKENS)) {
    if (piece.k === 'esc') {
      lit(piece.s);
      continue;
    }
    const t = piece.s;
    switch (t) {
      case 'YYYY': num(4, 4, (n, p) => (p.Y = n)); break;
      case 'YY': num(2, 2, (n, p) => (p.Y = n + (n > 68 ? 1900 : 2000))); break;
      case 'Y': num(1, 6, (n, p) => (p.Y = n)); break;
      case 'M': num(1, 2, (n, p) => (p.M = n - 1)); break;
      case 'MM': num(2, 2, (n, p) => (p.M = n - 1)); break;
      case 'Mo': ord((n, p) => (p.M = n - 1)); break;
      case 'MMM': name(L.monthsShort, (i, p) => (p.M = i)); break;
      case 'MMMM': name(L.months, (i, p) => (p.M = i)); break;
      case 'D': num(1, 2, (n, p) => (p.D = n)); break;
      case 'DD': num(2, 2, (n, p) => (p.D = n)); break;
      case 'Do': ord((n, p) => (p.D = n)); break;
      case 'DDD': num(1, 3, (n, p) => (p.doy = n)); break;
      case 'DDDD': num(3, 3, (n, p) => (p.doy = n)); break;
      case 'd': case 'e': case 'E': ignore('\\d'); break;
      case 'dd': name(L.weekdaysMin, () => undefined); break;
      case 'ddd': name(L.weekdaysShort, () => undefined); break;
      case 'dddd': name(L.weekdays, () => undefined); break;
      case 'w': case 'ww': num(t === 'w' ? 1 : 2, 2, (n, p) => (p.wk = { ...(p.wk ?? { iso: false }), week: n, iso: false })); break;
      case 'W': case 'WW': num(t === 'W' ? 1 : 2, 2, (n, p) => (p.wk = { ...(p.wk ?? { iso: true }), week: n, iso: true })); break;
      case 'gggg': num(4, 4, (n, p) => (p.wk = { week: p.wk?.week ?? 1, year: n, iso: false })); break;
      case 'GGGG': num(4, 4, (n, p) => (p.wk = { week: p.wk?.week ?? 1, year: n, iso: true })); break;
      case 'Q': ignore('[1-4]'); break;
      case 'H': case 'k': num(1, 2, (n, p) => (p.H = n % 24)); break;
      case 'HH': case 'kk': num(2, 2, (n, p) => (p.H = n % 24)); break;
      case 'h': num(1, 2, (n, p) => (p.H = n % 12)); break;
      case 'hh': num(2, 2, (n, p) => (p.H = n % 12)); break;
      case 'A': case 'a':
        prevVar = false;
        pattern('AM|PM|am|pm', (v, p) => ((p.pm = /pm/i.test(v)), true));
        break;
      case 'm': num(1, 2, (n, p) => (p.m = n)); break;
      case 'mm': num(2, 2, (n, p) => (p.m = n)); break;
      case 's': num(1, 2, (n, p) => (p.s = n)); break;
      case 'ss': num(2, 2, (n, p) => (p.s = n)); break;
      case 'X': num(1, 12, (n, p) => (p.X = n * 1000)); break;
      case 'x': num(1, 15, (n, p) => (p.X = n)); break;
      case 'Z': case 'ZZ': ignore('[+-]\\d\\d:?\\d\\d|Z'); break;
      default:
        if (/^S{1,9}$/.test(t)) {
          numeric(false);
          pieces.push({ k: 'num', min: t.length, max: t.length, set: (v, p) => ((p.ms = Math.floor(Number(`0.${v}`) * 1000)), true) });
        } else if (t.length === 1) lit(t);
        else ok = false;
    }
  }
  if (!ok || !pieces.some((x) => x.k !== 'lit')) return null;
  const caps: string[] = [];
  let steps = 0;
  const scan = (i: number, pos: number): boolean => {
    if (++steps > PARSE_STEPS) return false;
    const e = pieces[i];
    if (!e) return pos === text.length;
    switch (e.k) {
      case 'lit':
        return text.startsWith(e.s, pos) && scan(i + 1, pos + e.s.length);
      case 'num': {
        let end = pos;
        while (end < text.length && end - pos < e.max && isDigit(text.charCodeAt(end))) end++;
        if (end - pos < e.min) return false;
        caps[i] = text.slice(pos, end);
        return scan(i + 1, end);
      }
      case 're': {
        e.re.lastIndex = pos;
        const m = e.re.exec(text);
        if (!m) return false;
        caps[i] = m[0];
        return scan(i + 1, pos + m[0].length);
      }
      case 'alt':
        for (const a of e.list) {
          if (!text.startsWith(a, pos)) continue;
          caps[i] = a;
          if (scan(i + 1, pos + a.length)) return true;
          if (steps > PARSE_STEPS) return false;
        }
        return false;
    }
  };
  if (!scan(0, 0)) return null;
  const p: Parts = {};
  for (let i = 0; i < pieces.length; i++) {
    const e = pieces[i];
    if (e && e.k !== 'lit' && !e.set(caps[i] ?? '', p)) return null;
  }
  let d: Date;
  if (p.X !== undefined) d = new Date(p.X);
  else if (p.wk) {
    const iso = p.wk.iso;
    const year = p.wk.year ?? p.Y ?? new Date().getFullYear();
    // The first day of the week (the format checks the text afterwards, so the week alone decides the date).
    d = weekDate(year, p.wk.week, iso ? 1 : L.dow, iso ? 4 : L.minDays);
  } else {
    const year = p.Y ?? new Date().getFullYear();
    if (p.doy !== undefined) d = new Date(year, 0, p.doy);
    else d = new Date(year, p.M ?? 0, p.D ?? 1);
    if (p.Y !== undefined && p.Y < 100) d.setFullYear(p.Y);
  }
  if (p.X === undefined) d.setHours(p.pm === undefined ? (p.H ?? 0) : (p.H ?? 0) + (p.pm ? 12 : 0), p.m ?? 0, p.s ?? 0, p.ms ?? 0);
  if (Number.isNaN(d.getTime())) return null;
  // Strict: 31 February or a wrong weekday name do not count.
  return formatDate(d, f, locale) === text ? d : null;
}
