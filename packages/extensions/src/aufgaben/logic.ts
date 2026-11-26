import { addDays, addMonths, daysBetween, parseDay, today as todayOf } from './dates.js';

/**
 * Tasks with dates and recurrence (own code in the style of the Tasks plugin, built from its public user documentation
 * only, no source looked at). A task is a list item `- [ ] text` with optional signs: 📅 due, 🛫 start, ⏳ scheduled,
 * ✅ done (each followed by YYYY-MM-DD) and 🔁 a recurrence rule. Rules, own wording in English and German:
 * "every day|week|month|year", "every N days|weeks|months|years", "every weekday", "jeden Tag", "jede Woche",
 * "jeden Monat", "jedes Jahr", "alle N Tage|Wochen|Monate|Jahre", "werktags"; with "when done" or "ab Erledigung" the
 * next dates count from the day of completion instead of the old dates.
 */

export interface Task {
  indent: string;
  marker: string;
  done: boolean;
  status: string;
  text: string;
  due?: string;
  start?: string;
  scheduled?: string;
  doneDate?: string;
  recurrence?: string;
}

const LINE = /^(\s*)([-*+]|\d+[.)])\s+\[(.)\]\s+(.*)$/u;
const SIGN = /(📅|🛫|⏳|✅|🔁)️?/gu;

export function parseTask(line: string): Task | null {
  const m = LINE.exec(line);
  if (!m) return null;
  const status = m[3] ?? ' ';
  const rest = m[4] ?? '';
  const t: Task = { indent: m[1] ?? '', marker: m[2] ?? '-', done: status !== ' ', status, text: rest };
  const parts: { sign: string; at: number; end: number }[] = [];
  for (const x of rest.matchAll(SIGN)) parts.push({ sign: x[1] ?? '', at: x.index ?? 0, end: (x.index ?? 0) + x[0].length });
  if (parts.length === 0) return t;
  t.text = rest.slice(0, parts[0]?.at ?? rest.length).trim();
  parts.forEach((p, i) => {
    const value = rest.slice(p.end, parts[i + 1]?.at ?? rest.length).trim();
    if (p.sign === '🔁') {
      if (value) t.recurrence = value;
      return;
    }
    const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0];
    if (!day || !parseDay(day)) return;
    if (p.sign === '📅') t.due = day;
    else if (p.sign === '🛫') t.start = day;
    else if (p.sign === '⏳') t.scheduled = day;
    else if (p.sign === '✅') t.doneDate = day;
  });
  return t;
}

export function formatTask(t: Task): string {
  const bits = [t.text];
  if (t.recurrence) bits.push(`🔁 ${t.recurrence}`);
  if (t.start) bits.push(`🛫 ${t.start}`);
  if (t.scheduled) bits.push(`⏳ ${t.scheduled}`);
  if (t.due) bits.push(`📅 ${t.due}`);
  if (t.done && t.doneDate) bits.push(`✅ ${t.doneDate}`);
  return `${t.indent}${t.marker} [${t.done ? t.status : ' '}] ${bits.filter((b) => b !== '').join(' ')}`;
}

export interface Rule {
  unit: 'day' | 'week' | 'month' | 'year' | 'weekday';
  n: number;
  whenDone: boolean;
}

const DE_UNIT: Record<string, Rule['unit']> = { tag: 'day', woche: 'week', monat: 'month', jahr: 'year', tage: 'day', wochen: 'week', monate: 'month', jahre: 'year' };

export function parseRule(raw: string): Rule | null {
  const s = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  const whenDone = /(when done|ab erledigung)/.test(s);
  const r = s.replace(/(when done|ab erledigung)/, '').trim();
  if (r === 'every weekday' || r === 'werktags') return { unit: 'weekday', n: 1, whenDone };
  const en = /^every (?:(\d{1,3}) )?(day|week|month|year)s?$/.exec(r);
  if (en) return { unit: en[2] as Rule['unit'], n: Math.max(1, Number(en[1] ?? 1)), whenDone };
  const one = /^jede[nsr]? (tag|woche|monat|jahr)$/.exec(r);
  if (one) return { unit: DE_UNIT[one[1] ?? 'tag'] ?? 'day', n: 1, whenDone };
  const many = /^alle (\d{1,3}) (tage|wochen|monate|jahre)$/.exec(r);
  if (many) return { unit: DE_UNIT[many[2] ?? 'tage'] ?? 'day', n: Math.max(1, Number(many[1])), whenDone };
  return null;
}

export function nextDay(rule: Rule, from: string): string {
  switch (rule.unit) {
    case 'day':
      return addDays(from, rule.n);
    case 'week':
      return addDays(from, 7 * rule.n);
    case 'month':
      return addMonths(from, rule.n);
    case 'year':
      return addMonths(from, 12 * rule.n);
    case 'weekday': {
      let d = addDays(from, 1);
      while ([0, 6].includes(parseDay(d)?.getUTCDay() ?? 1)) d = addDays(d, 1);
      return d;
    }
  }
}

/**
 * Toggles a task line. Done → open (the done date goes). Open → done with today's date; with a valid recurrence the
 * next occurrence comes as a new line above it. Returns the new text (one or two lines) or null when it is no task.
 */
export function toggle(line: string, now = todayOf()): string | null {
  const t = parseTask(line);
  if (!t) return null;
  if (t.done) {
    const open: Task = { ...t, done: false, status: ' ' };
    delete open.doneDate;
    return formatTask(open);
  }
  const done = formatTask({ ...t, done: true, status: 'x', doneDate: now });
  const rule = t.recurrence ? parseRule(t.recurrence) : null;
  if (!rule) return done;
  const base = t.due ?? t.scheduled ?? t.start;
  const next: Task = { ...t, done: false, status: ' ' };
  delete next.doneDate;
  const move = (d: string | undefined): string | undefined => {
    if (!d) return undefined;
    // "when done": the new dates keep their distance to the main date, which moves to one step after today.
    if (rule.whenDone) return addDays(nextDay(rule, now), base ? daysBetween(base, d) : 0);
    return nextDay(rule, d);
  };
  const due = move(t.due);
  const start = move(t.start);
  const scheduled = move(t.scheduled);
  if (due) next.due = due;
  if (start) next.start = start;
  if (scheduled) next.scheduled = scheduled;
  if (!base) next.due = nextDay(rule, now);
  return `${formatTask(next)}\n${done}`;
}

export interface FoundTask extends Task {
  path: string;
  line: number;
}

/** The tasks of a note, outside code blocks. */
export function tasksOf(path: string, text: string): FoundTask[] {
  const out: FoundTask[] = [];
  let fence: string | null = null;
  text.split('\n').forEach((raw, i) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(raw);
    if (f) {
      if (fence === null) fence = f[1]?.slice(0, 1) ?? '`';
      else if (raw.trim().startsWith(fence)) fence = null;
      return;
    }
    if (fence !== null) return;
    const t = parseTask(raw.replace(/\r$/, ''));
    if (t) out.push({ ...t, path, line: i });
  });
  return out;
}

/**
 * The query of an `aufgaben` block (own syntax, one condition per line, all must hold):
 *   offen | erledigt
 *   fällig bis heute | fällig heute | überfällig | fällig diese woche | fällig bis YYYY-MM-DD | ohne fälligkeit
 *   pfad: <Teil des Pfads>      enthält: <Text>      sortieren: fälligkeit | pfad      grenze: <n> (default 100)
 */
export interface TaskQuery {
  filters: ((t: FoundTask) => boolean)[];
  sort: 'due' | 'path';
  limit: number;
  errors: string[];
}

export function parseQuery(src: string, now = todayOf()): TaskQuery {
  const q: TaskQuery = { filters: [], sort: 'due', limit: 100, errors: [] };
  const weekday = ((parseDay(now)?.getUTCDay() ?? 1) + 6) % 7;
  const weekEnd = addDays(now, 6 - weekday);
  for (const raw of src.split('\n')) {
    const l = raw.trim().toLowerCase();
    if (!l || l.startsWith('#')) continue;
    let m: RegExpExecArray | null;
    if (l === 'offen') q.filters.push((t) => !t.done);
    else if (l === 'erledigt') q.filters.push((t) => t.done);
    else if (l === 'fällig bis heute') q.filters.push((t) => !!t.due && t.due <= now);
    else if (l === 'fällig heute') q.filters.push((t) => t.due === now);
    else if (l === 'überfällig') q.filters.push((t) => !!t.due && t.due < now);
    else if (l === 'fällig diese woche') q.filters.push((t) => !!t.due && t.due <= weekEnd);
    else if (l === 'ohne fälligkeit') q.filters.push((t) => !t.due);
    else if ((m = /^fällig bis (\d{4}-\d{2}-\d{2})$/.exec(l))) {
      const d = m[1] ?? '';
      q.filters.push((t) => !!t.due && t.due <= d);
    } else if ((m = /^pfad:\s*(.+)$/.exec(l))) {
      const p = m[1] ?? '';
      q.filters.push((t) => t.path.toLowerCase().includes(p));
    } else if ((m = /^enthält:\s*(.+)$/.exec(l))) {
      const p = m[1] ?? '';
      q.filters.push((t) => t.text.toLowerCase().includes(p));
    } else if ((m = /^sortieren:\s*(fälligkeit|pfad)$/.exec(l))) q.sort = m[1] === 'pfad' ? 'path' : 'due';
    else if ((m = /^grenze:\s*(\d{1,4})$/.exec(l))) q.limit = Math.max(1, Math.min(1000, Number(m[1])));
    else q.errors.push(raw.trim());
  }
  return q;
}

export function runQuery(tasks: FoundTask[], q: TaskQuery): FoundTask[] {
  const hits = tasks.filter((t) => q.filters.every((f) => f(t)));
  hits.sort((a, b) => (q.sort === 'path' ? a.path.localeCompare(b.path) || a.line - b.line : (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.path.localeCompare(b.path) || a.line - b.line));
  return hits.slice(0, q.limit);
}
