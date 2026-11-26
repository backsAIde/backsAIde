import { formatDate } from '../../datefmt.js';
import type { BaseDoc } from './values.js';

/**
 * Tasks across the vault, in the manner of the Tasks plugin (publish.obsidian.md/tasks): the emoji fields of a task line
 * (📅 due, ⏳ scheduled, 🛫 start, ✅ done, ➕ created, ❌ cancelled, 🔁 recurrence, priority ⏫ 🔼 🔽 🔺 ⏬) and Dataview's
 * `[due:: 2024-01-01]`, and a `tasks` query block with the common instructions: `done`, `not done`, date filters
 * (`due before|after|on <date>`, `no due date`, `has due date`, also for scheduled, starts, done, created, happens),
 * `description|path|filename|folder|heading includes …`, `tag includes #x`, `priority is …`, `is recurring`,
 * boolean `(…) AND (…)`, `OR`, `NOT`, `sort by …` (`reverse`), `group by …`, `limit N`. Display options (`hide`,
 * `show`, `short mode`, `explain`) are accepted and ignored. Anything else is an error naming the line.
 */

export interface TaskItem {
  path: string;
  line: number;
  status: string;
  done: boolean;
  /** The line's text after the checkbox, as written (used to check that a toggle hits the same task). */
  text: string;
  description: string;
  due: string | null;
  scheduled: string | null;
  start: string | null;
  doneDate: string | null;
  created: string | null;
  cancelled: string | null;
  /** 0 lowest … 5 highest; 2 none. */
  priority: number;
  recurrence: string | null;
  tags: string[];
}

const FIELD: [RegExp, keyof TaskItem][] = [
  [/📅️?\s*(\d{4}-\d{2}-\d{2})/u, 'due'],
  [/⏳️?\s*(\d{4}-\d{2}-\d{2})/u, 'scheduled'],
  [/🛫️?\s*(\d{4}-\d{2}-\d{2})/u, 'start'],
  [/✅️?\s*(\d{4}-\d{2}-\d{2})/u, 'doneDate'],
  [/➕️?\s*(\d{4}-\d{2}-\d{2})/u, 'created'],
  [/❌️?\s*(\d{4}-\d{2}-\d{2})/u, 'cancelled'],
];
const DV_FIELD: Record<string, keyof TaskItem> = { due: 'due', scheduled: 'scheduled', start: 'start', completion: 'doneDate', created: 'created', cancelled: 'cancelled' };
const PRIORITY: [string, number][] = [['🔺', 5], ['⏫', 4], ['🔼', 3], ['🔽', 1], ['⏬', 0]];

export function parseTask(path: string, t: { line: number; status: string; done: boolean; text: string }): TaskItem {
  const item: TaskItem = { path, line: t.line, status: t.status, done: t.done, text: t.text, description: t.text, due: null, scheduled: null, start: null, doneDate: null, created: null, cancelled: null, priority: 2, recurrence: null, tags: [] };
  let d = t.text;
  for (const [rx, key] of FIELD) {
    const m = rx.exec(d);
    if (m) {
      (item as unknown as Record<string, string>)[key] = m[1] ?? '';
      d = d.replace(rx, '');
    }
  }
  for (const m of t.text.matchAll(/\[(due|scheduled|start|completion|created|cancelled)::\s*(\d{4}-\d{2}-\d{2})\]/g)) {
    const key = DV_FIELD[m[1] ?? ''];
    if (key && (item as unknown as Record<string, unknown>)[key] === null) (item as unknown as Record<string, string>)[key] = m[2] ?? '';
    d = d.replace(m[0], '');
  }
  for (const [sym, p] of PRIORITY) if (d.includes(sym)) {
    item.priority = p;
    d = d.split(sym).join('');
  }
  const rec = /🔁️?\s*([^📅⏳🛫✅➕❌⏫🔼🔽🔺⏬]*)/u.exec(d);
  if (rec) {
    item.recurrence = (rec[1] ?? '').trim() || 'yes';
    d = d.replace(rec[0], '');
  }
  item.tags = [...t.text.matchAll(/(^|\s)#([\p{L}\p{N}_\-/]+)/gu)].map((m) => `#${m[2] ?? ''}`);
  item.description = d.replace(/\s+/g, ' ').trim();
  return item;
}

export function tasksOf(docs: readonly BaseDoc[]): TaskItem[] {
  const out: TaskItem[] = [];
  for (const d of docs) for (const t of d.tasks ?? []) out.push(parseTask(d.path, t));
  return out;
}

export class TasksQueryError extends Error {}

type Pred = (t: TaskItem) => boolean;
type Key = 'due' | 'scheduled' | 'start' | 'done' | 'created' | 'priority' | 'path' | 'description' | 'status' | 'filename' | 'folder' | 'tags' | 'happens';

export interface TasksQuery {
  filters: Pred[];
  sort: { key: Key; reverse: boolean }[];
  group: Key[];
  limit: number | null;
}

const DATE_FIELDS: Record<string, (t: TaskItem) => (string | null)[]> = {
  due: (t) => [t.due],
  scheduled: (t) => [t.scheduled],
  starts: (t) => [t.start],
  start: (t) => [t.start],
  done: (t) => [t.doneDate],
  created: (t) => [t.created],
  cancelled: (t) => [t.cancelled],
  happens: (t) => [t.due, t.scheduled, t.start],
};

const PRIO: Record<string, number> = { highest: 5, high: 4, medium: 3, none: 2, normal: 2, low: 1, lowest: 0 };

function day(ms: number): string {
  return formatDate(new Date(ms), 'YYYY-MM-DD');
}

/** A date word of the Tasks plugin as YYYY-MM-DD. */
export function tasksDate(word: string, now: number): string | null {
  const w = word.trim().toLowerCase();
  const DAYMS = 86_400_000;
  const base = new Date(now);
  const today = new Date(base.getFullYear(), base.getMonth(), base.getDate()).getTime();
  if (/^\d{4}-\d{2}-\d{2}$/.test(w)) return w;
  if (w === 'today') return day(today);
  if (w === 'tomorrow') return day(today + DAYMS + 3_600_000 * 2);
  if (w === 'yesterday') return day(today - DAYMS + 3_600_000 * 2);
  let m = /^in (\d{1,4}) days?$/.exec(w);
  if (m) return day(new Date(base.getFullYear(), base.getMonth(), base.getDate() + Number(m[1])).getTime());
  m = /^(\d{1,4}) days? ago$/.exec(w);
  if (m) return day(new Date(base.getFullYear(), base.getMonth(), base.getDate() - Number(m[1])).getTime());
  return null;
}

function filterLine(line: string, now: number): Pred {
  const l = line.trim();
  const low = l.toLowerCase();
  // Boolean combinations: (a) AND (b), (a) OR (b), NOT (a).
  if (l.startsWith('(') || /^not\s*\(/i.test(l)) return boolean(l, now);
  if (low === 'done') return (t) => t.done;
  if (low === 'not done') return (t) => !t.done;
  if (low === 'is recurring') return (t) => t.recurrence !== null;
  if (low === 'is not recurring') return (t) => t.recurrence === null;
  let m = /^(no|has) (due|scheduled|start|starts|done|created|cancelled|happens) dates?$/.exec(low);
  if (m) {
    const get = DATE_FIELDS[m[2] ?? ''] as (t: TaskItem) => (string | null)[];
    const has = m[1] === 'has';
    return (t) => get(t).some((x) => x !== null) === has;
  }
  m = /^(due|scheduled|starts|start|done|created|cancelled|happens)\s+(?:(on or before|on or after|before|after|on|in)\s+)?([\s\S]+)$/.exec(low);
  if (m) {
    const get = DATE_FIELDS[m[1] ?? ''] as (t: TaskItem) => (string | null)[];
    const op = m[2] ?? 'on';
    const d = tasksDate(m[3] ?? '', now);
    if (!d) throw new TasksQueryError(`unknown date in "${l.slice(0, 80)}"`);
    const test = (x: string): boolean => (op === 'before' ? x < d : op === 'after' ? x > d : op === 'on or before' ? x <= d : op === 'on or after' ? x >= d : x === d);
    return (t) => get(t).some((x) => x !== null && test(x));
  }
  m = /^(description|path|filename|folder|heading|tags?|status)\s+(includes|include|does not include|do not include|regex matches|regex does not match)\s+([\s\S]+)$/.exec(low);
  if (m) {
    const field = (m[1] ?? '').replace(/^tag$/, 'tags');
    const neg = /not/.test(m[2] ?? '');
    if ((m[2] ?? '').startsWith('regex')) throw new TasksQueryError('regular expressions are not supported in tasks queries');
    const needle = (m[3] ?? '').toLowerCase();
    const get = (t: TaskItem): string[] => {
      switch (field) {
        case 'description': return [t.description];
        case 'path': return [t.path];
        case 'filename': return [t.path.slice(t.path.lastIndexOf('/') + 1)];
        case 'folder': return [t.path.slice(0, t.path.lastIndexOf('/') + 1)];
        case 'status': return [t.status];
        case 'heading': return [];
        default: return t.tags;
      }
    };
    return (t) => get(t).some((x) => x.toLowerCase().includes(needle)) !== neg;
  }
  m = /^priority is (above |below |not )?(highest|high|medium|none|normal|low|lowest)$/.exec(low);
  if (m) {
    const p = PRIO[m[2] ?? 'none'] as number;
    const mod = (m[1] ?? '').trim();
    return (t) => (mod === 'above' ? t.priority > p : mod === 'below' ? t.priority < p : mod === 'not' ? t.priority !== p : t.priority === p);
  }
  throw new TasksQueryError(`unknown instruction "${l.slice(0, 80)}"`);
}

function boolean(l: string, now: number): Pred {
  // Split at top-level AND/OR between parenthesized parts.
  const parts: string[] = [];
  const ops: string[] = [];
  let depth = 0;
  let cur = '';
  let i = 0;
  while (i < l.length) {
    const c = l[i] as string;
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth === 0) {
      const rest = l.slice(i);
      const op = /^\s+(AND|OR|XOR)\s+/i.exec(rest);
      if (op) {
        parts.push(cur);
        ops.push((op[1] ?? '').toUpperCase());
        cur = '';
        i += op[0].length;
        continue;
      }
    }
    cur += c;
    i++;
  }
  parts.push(cur);
  if (depth !== 0 || parts.length > 20) throw new TasksQueryError(`unbalanced parentheses in "${l.slice(0, 80)}"`);
  const preds = parts.map((p) => {
    const t = p.trim();
    const not = /^NOT\s*\(/i.exec(t);
    const inner = (not ? t.slice(not[0].length - 1) : t).trim();
    if (!inner.startsWith('(') || !inner.endsWith(')')) throw new TasksQueryError(`expected (…) in "${l.slice(0, 80)}"`);
    const f = filterLine(inner.slice(1, -1), now);
    return not ? (x: TaskItem) => !f(x) : f;
  });
  return (t) => {
    let v = (preds[0] as Pred)(t);
    for (let k = 0; k < ops.length; k++) {
      const n = (preds[k + 1] as Pred)(t);
      v = ops[k] === 'AND' ? v && n : ops[k] === 'OR' ? v || n : v !== n;
    }
    return v;
  };
}

const KEYS: Key[] = ['due', 'scheduled', 'start', 'done', 'created', 'priority', 'path', 'description', 'status', 'filename', 'folder', 'tags', 'happens'];

export function parseTasksQuery(src: string, now: number): TasksQuery {
  const q: TasksQuery = { filters: [], sort: [], group: [], limit: null };
  const lines = src.split(/\r?\n/).slice(0, 200);
  for (const raw of lines) {
    const l = raw.trim();
    if (l === '' || l.startsWith('#')) continue;
    const low = l.toLowerCase();
    if (/^(hide|show) /.test(low) || low === 'short mode' || low === 'full mode' || low === 'explain' || low === 'short') continue;
    let m = /^sort by (\w+)( reverse)?$/.exec(low);
    if (m) {
      const k = (m[1] === 'starts' ? 'start' : m[1]) as Key;
      if (!KEYS.includes(k)) throw new TasksQueryError(`cannot sort by "${m[1] ?? ''}"`);
      q.sort.push({ key: k, reverse: !!m[2] });
      continue;
    }
    m = /^group by (\w+)$/.exec(low);
    if (m) {
      const k = (m[1] === 'starts' ? 'start' : m[1]) as Key;
      if (!KEYS.includes(k)) throw new TasksQueryError(`cannot group by "${m[1] ?? ''}"`);
      q.group.push(k);
      continue;
    }
    m = /^limit (?:to )?(\d{1,6})(?: tasks?)?$/.exec(low);
    if (m) {
      q.limit = Number(m[1]);
      continue;
    }
    q.filters.push(filterLine(l, now));
  }
  return q;
}

function keyValue(t: TaskItem, k: Key): string | number | null {
  switch (k) {
    case 'due': return t.due;
    case 'scheduled': return t.scheduled;
    case 'start': return t.start;
    case 'done': return t.doneDate;
    case 'created': return t.created;
    case 'happens': return [t.due, t.scheduled, t.start].filter((x): x is string => x !== null).sort()[0] ?? null;
    case 'priority': return 5 - t.priority;
    case 'path': return t.path;
    case 'description': return t.description.toLowerCase();
    case 'status': return t.done ? 1 : 0;
    case 'filename': return t.path.slice(t.path.lastIndexOf('/') + 1);
    case 'folder': return t.path.slice(0, t.path.lastIndexOf('/') + 1) || '/';
    case 'tags': return t.tags[0] ?? null;
  }
}

const PRIO_NAME = ['Lowest', 'Low', 'Normal', 'Medium', 'High', 'Highest'];

function groupName(t: TaskItem, k: Key): string[] {
  switch (k) {
    case 'tags': return t.tags.length ? t.tags : ['(No tags)'];
    case 'priority': return [`Priority: ${PRIO_NAME[t.priority] ?? 'Normal'}`];
    case 'status': return [t.done ? 'Done' : 'Todo'];
    default: {
      const v = keyValue(t, k);
      return [v === null ? `No ${k} date` : String(v)];
    }
  }
}

export interface TasksResult {
  total: number;
  groups: { name: string; tasks: TaskItem[] }[];
}

export function runTasksQuery(q: TasksQuery, items: TaskItem[], meter?: { step(n: number): void }): TasksResult {
  // Every filter on every task and every comparison of the sort is a step (review 6.7c: the query had no budget).
  let list = items.filter((t) => {
    meter?.step(q.filters.length + 1);
    return q.filters.every((f) => f(t));
  });
  const sort = q.sort.length ? q.sort : [{ key: 'status' as Key, reverse: false }, { key: 'due' as Key, reverse: false }, { key: 'path' as Key, reverse: false }];
  list = [...list].sort((a, b) => {
    meter?.step(1);
    for (const s of sort) {
      const x = keyValue(a, s.key);
      const y = keyValue(b, s.key);
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      const c = x < y ? -1 : 1;
      return s.reverse ? -c : c;
    }
    return a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1;
  });
  const total = list.length;
  if (q.limit !== null) list = list.slice(0, q.limit);
  if (!q.group.length) return { total, groups: [{ name: '', tasks: list }] };
  const groups = new Map<string, TaskItem[]>();
  for (const t of list) {
    let names = [''];
    for (const k of q.group) names = names.flatMap((n) => groupName(t, k).map((g) => (n ? `${n} › ${g}` : g)));
    for (const n of names) {
      const g = groups.get(n);
      if (g) g.push(t);
      else groups.set(n, [t]);
    }
  }
  return { total, groups: [...groups.entries()].sort(([a], [b]) => (a.startsWith('No ') ? 1 : b.startsWith('No ') ? -1 : a < b ? -1 : a > b ? 1 : 0)).map(([name, tasks]) => ({ name, tasks })) };
}

/** The vault-wide task list of the work area: open tasks with a due date first, grouped by due date. */
export const DEFAULT_TASKS_QUERY = 'not done\ngroup by due\nsort by due\nsort by priority';
