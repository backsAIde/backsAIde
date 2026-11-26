import {
  addDays, formatDate, insertCapture, noNewProperties, noteName, parseFrontMatter, periodicDate, periodicPath, renderFormat, renderTemplate, setWeekday, startOfDay, uniquePath,
  type Ask, type DateLocale, type PeriodicSettings, type PropertyValue, type RenderResult, type TemplateContext,
} from '@backsaide/core';
import { readProps, writeProps, type Prop } from './props.js';
import type { FlowPrefs, QuickChoice } from './flows-model.js';
import type { NoteRec } from './source.js';

/**
 * The page side of 6.6: templates, daily, weekly and unique notes, QuickAdd and direct links. Pure functions (tested
 * in node); the dialogs and the writing live in Flows66.tsx. The template engine itself is in @backsaide/core
 * (template.ts): it never runs code from a template.
 */

/** Notes in the template folder, sorted by name (Obsidian lists the folder's notes, sub-folders included). */
export function templateNotes(notes: Iterable<NoteRec>, folder: string): NoteRec[] {
  const f = folder.replace(/^\/+|\/+$/g, '');
  if (!f) return [];
  return [...notes].filter((n) => n.path.startsWith(`${f}/`) && n.path.endsWith('.md')).sort((a, b) => a.path.localeCompare(b.path, 'de'));
}

const empty = (v: PropertyValue | undefined): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * Template properties merged into a note's properties (Obsidian: "all the properties from the template will be added to
 * the note" and existing ones merged; the exact rule is not documented, so QuickAdd's documented rule is used): a
 * property the note lacks or has empty comes from the template; a list gets the template's items it does not have yet;
 * otherwise the note's value wins.
 */
export function mergeProps(note: Prop[], tmpl: Prop[]): Prop[] {
  const out = note.map((p) => ({ ...p }));
  for (const t of tmpl) {
    const i = out.findIndex((p) => p.key.toLowerCase() === t.key.toLowerCase());
    const cur = i >= 0 ? out[i] : undefined;
    if (!cur) out.push({ ...t });
    else if (empty(cur.value)) out[i] = { ...cur, value: t.value, type: t.type };
    else if (Array.isArray(cur.value) && Array.isArray(t.value)) {
      const have = new Set(cur.value.map((x) => String(x).toLowerCase()));
      out[i] = { ...cur, value: [...cur.value, ...t.value.filter((x) => !have.has(String(x).toLowerCase()))] };
    }
  }
  return out;
}

/**
 * Inserts a filled-in template into a note at `at` (the cursor): the template's properties go into the note's
 * properties, its body at the cursor (never inside the property block). Returns the new text and where the cursor goes
 * (`cursor`: the template's `tp.file.cursor()`, else the end of the inserted text).
 */
export function insertTemplate(note: string, at: number, filled: RenderResult): { text: string; cursor: number } {
  const tfm = parseFrontMatter(filled.text);
  const tBody = filled.text.slice(tfm.bodyStart);
  const nfm = parseFrontMatter(note);
  let text = note;
  let pos = Math.max(at, nfm.bodyStart);
  if (tfm.present && tfm.ok) {
    const merged = mergeProps(readProps(note).props, readProps(filled.text).props);
    const next = writeProps(note, merged);
    const shift = parseFrontMatter(next).bodyStart - nfm.bodyStart;
    text = next;
    pos += shift;
  }
  const cursorIn = filled.cursor !== null && filled.cursor >= tfm.bodyStart ? filled.cursor - tfm.bodyStart : tBody.length;
  return { text: text.slice(0, pos) + tBody + text.slice(pos), cursor: pos + cursorIn };
}

export interface CtxInput {
  path: string;
  now: Date;
  date?: Date;
  locale: DateLocale;
  prefs: FlowPrefs;
  created?: string;
  modified?: string;
}

export function templateContext(i: CtxInput): TemplateContext {
  const t = i.prefs.templates;
  const parse = (s?: string): Date | undefined => {
    const d = s ? new Date(s) : null;
    return d && !Number.isNaN(d.getTime()) ? d : undefined;
  };
  const created = parse(i.created);
  const modified = parse(i.modified);
  return {
    title: noteName(i.path),
    path: i.path,
    now: i.now,
    ...(i.date ? { date: i.date } : {}),
    dateFormat: t.dateFormat,
    timeFormat: t.timeFormat,
    locale: i.locale,
    ...(created ? { created } : {}),
    ...(modified ? { modified } : {}),
  };
}

/** Fills in a template text for a note (core variables, and the safe Templater subset when switched on). */
export function fill(src: string, i: CtxInput, ask: Ask): Promise<RenderResult> {
  return renderTemplate(src, templateContext(i), ask, { templater: i.prefs.templates.templater });
}

/** The week start the calendar uses (0 Sunday, 1 Monday). */
export function calendarWeekStart(prefs: FlowPrefs, locale: DateLocale): number {
  return prefs.calendar.weekStart === 'sunday' ? 0 : prefs.calendar.weekStart === 'monday' ? 1 : locale === 'de' ? 1 : 0;
}

export interface CalendarDay {
  date: Date;
  inMonth: boolean;
  today: boolean;
  path: string | null;
  /** The daily note (if there is one) and how many dots it gets (Calendar plugin: about one per 250 words, 1 to 5). */
  note: NoteRec | null;
  dots: number;
}

export interface CalendarWeek {
  week: number;
  start: Date;
  weekly: string | null;
  weeklyNote: NoteRec | null;
  days: CalendarDay[];
}

const words = (s: string): number => (s.slice(parseFrontMatter(s).bodyStart).match(/[\p{L}\p{N}]+/gu) ?? []).length;

/** The month view: six weeks from the week of the 1st, with the daily (and weekly) notes there are. */
export function monthGrid(month: Date, now: Date, prefs: FlowPrefs, locale: DateLocale, find: (path: string) => NoteRec | null): CalendarWeek[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const ws = calendarWeekStart(prefs, locale);
  const start = addDays(first, -((first.getDay() - ws + 7) % 7));
  const weeks: CalendarWeek[] = [];
  for (let w = 0; w < 6; w++) {
    const ws0 = addDays(start, w * 7);
    const days: CalendarDay[] = [];
    for (let d = 0; d < 7; d++) {
      const date = addDays(ws0, d);
      const path = periodicPath(date, prefs.daily, locale);
      const note = path ? find(path) : null;
      days.push({ date, inMonth: date.getMonth() === month.getMonth(), today: startOfDay(date).getTime() === startOfDay(now).getTime(), path, note, dots: note ? Math.min(5, Math.max(1, Math.ceil(words(note.content) / 250))) : 0 });
    }
    const weekly = prefs.weekly.enabled ? periodicPath(ws0, prefs.weekly, locale) : null;
    // The week number as Moment's locale week of the week's first day (ISO weeks when the week starts on Monday).
    const week = Number(formatDate(addDays(ws0, ws === 1 ? 3 : 0), ws === 1 ? 'W' : 'w', 'en'));
    weeks.push({ week, start: ws0, weekly, weeklyNote: weekly ? find(weekly) : null, days });
  }
  return weeks;
}

/** The daily note before or after a date (Obsidian: "open previous/next daily note" skip days without one). */
export function adjacentDaily(paths: Iterable<string>, from: Date, dir: -1 | 1, s: PeriodicSettings, locale: DateLocale): string | null {
  const day = startOfDay(from).getTime();
  let best: { t: number; p: string } | null = null;
  for (const p of paths) {
    const d = periodicDate(p, s, locale);
    if (!d) continue;
    const t = startOfDay(d).getTime();
    if (dir < 0 ? t >= day : t <= day) continue;
    if (!best || (dir < 0 ? t > best.t : t < best.t)) best = { t, p };
  }
  return best?.p ?? null;
}

/** The date of a note under the daily settings, else today. */
export const dailyDateOf = (path: string | null, s: PeriodicSettings, locale: DateLocale, now: Date): Date => (path ? periodicDate(path, s, locale) : null) ?? now;

/** The first day of the week of `d` for weekly notes. */
export const weekOf = (d: Date, locale: DateLocale): Date => setWeekday(d, 0, locale);

export { uniquePath };

/** A vault path for a typed or formatted name: `.md` added, slashes and `..` checked; null when unusable. */
export function notePath(raw: string, folder = ''): string | null {
  const name = raw.replace(/[\r\n]+/g, ' ').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!name || name.length > 300) return null;
  const full = `${folder ? `${folder.replace(/^\/+|\/+$/g, '')}/` : ''}${name}`;
  const parts = full.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..' || /[\u0000-\u001f*?"<>|:]/.test(p))) return null;
  return /\.md$/i.test(full) ? full : `${full}.md`;
}

/** What a QuickAdd capture writes (format, task) for a value; null when cancelled. */
export async function captureText(choice: QuickChoice, value: string, now: Date, locale: DateLocale, current: string | null, ask: Ask): Promise<{ text: string; warnings: string[] } | null> {
  const r = await renderFormat(choice.format || '{{VALUE}}', { now, locale, value, ...(current ? { current } : {}) }, ask);
  if (r.cancelled) return null;
  const lines = r.text.split('\n');
  const text = choice.task ? lines.map((l) => (l.trim() ? `- [ ] ${l.replace(/^- (\[.\] )?/, '')}` : l)).join('\n') : r.text;
  return { text, warnings: r.warnings };
}

export { insertCapture, noNewProperties };

/** Direct links like Obsidian URIs (help.obsidian.md/uri): `/open`, `/new`, `/daily`, `/unique` with their parameters. */
export interface DirectLink {
  action: 'open' | 'new' | 'daily' | 'unique';
  vault: string | null;
  file: string | null;
  content: string | null;
  mode: 'create' | 'append' | 'prepend' | 'overwrite';
  heading: string | null;
  silent: boolean;
}

/** Longest content a direct link may carry (a URL is short anyway; this keeps it bounded). */
export const MAX_LINK_CONTENT = 20_000;

/** Reads a direct link from the address of the page, or null when the address is none. */
export function parseDirectLink(pathname: string, search: string): DirectLink | null {
  const m = /^\/(open|new|daily|unique)\/?$/.exec(pathname);
  if (!m) return null;
  const q = new URLSearchParams(search);
  const get = (k: string, max: number): string | null => {
    const v = q.get(k);
    return v === null ? null : v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max);
  };
  const flag = (k: string): boolean => q.has(k) && q.get(k) !== 'false';
  const action = m[1] as DirectLink['action'];
  const file = get('file', 500) ?? get('name', 500) ?? get('path', 500);
  return {
    action,
    vault: get('vault', 200),
    file: file ? file.replace(/^\/+/, '') : null,
    content: get('content', MAX_LINK_CONTENT),
    mode: flag('append') ? 'append' : flag('prepend') ? 'prepend' : flag('overwrite') && action === 'new' ? 'overwrite' : 'create',
    // One line (review 6.6c, O-5): a heading with line breaks would become several lines of the note.
    heading: get('heading', 200)?.replace(/[\r\n]+/g, ' ') ?? null,
    silent: flag('silent'),
  };
}

/**
 * What the confirmation dialog shows of a link's text (review 6.6c, R66C-5): all of it, never a shortened part, with
 * its length in characters, so nothing can hide behind a long run of spaces.
 */
export function linkPreview(l: DirectLink): { text: string; chars: number } | null {
  return l.content ? { text: l.content, chars: [...l.content].length } : null;
}

/** Does this link change anything (then it needs a confirmation by the person)? `open` never does. */
export const linkWrites = (l: DirectLink): boolean => l.action !== 'open';

/** Adds content to a note for `/new` or `/daily` with append/prepend (Obsidian: a blank line between, or under a heading). */
export function applyLinkContent(note: string, content: string, mode: 'append' | 'prepend', heading: string | null): string {
  return noNewProperties(note, linkContent(note, content, mode, heading));
}

function linkContent(note: string, content: string, mode: 'append' | 'prepend', heading: string | null): string {
  if (heading) {
    const name = heading.replace(/^#+\s*/, '').trim();
    const line = note.split('\n').find((l) => /^#{1,6}\s/.test(l) && l.replace(/^#{1,6}\s+/, '').trim().toLowerCase() === name.toLowerCase());
    return insertCapture(note, content, 'after', line ?? `## ${name}`);
  }
  if (mode === 'prepend') {
    const fm = parseFrontMatter(note);
    const body = note.slice(fm.bodyStart);
    return `${note.slice(0, fm.bodyStart)}${content}${body ? `\n\n${body}` : '\n'}`;
  }
  return note.trim() === '' ? `${content}\n` : `${note.replace(/\s*$/, '')}\n\n${content}\n`;
}
