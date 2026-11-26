import { DEFAULT_DAILY, DEFAULT_UNIQUE, DEFAULT_WEEKLY, MAX_FORMAT, type PeriodicSettings } from '@backsaide/core';

/**
 * Settings of 6.6 per person and vault (stored with the other vault settings on the server, never in the browser):
 * the template folder and formats (Obsidian's Templates plugin), daily notes, weekly notes (Calendar / Periodic Notes),
 * the unique note creator, the calendar, and QuickAdd choices (capture and template). Everything read from the server
 * is checked here; unknown or broken values fall back to the defaults.
 */

export interface QuickChoice {
  id: string;
  name: string;
  kind: 'capture' | 'template';
  /** Capture: the note (QuickAdd format syntax allowed; '' = today's daily note). */
  target: string;
  /** Capture: what is written (QuickAdd format syntax; '' = `{{VALUE}}`). */
  format: string;
  position: 'top' | 'bottom' | 'after';
  /** Capture: the line to insert after (position `after`). */
  after: string;
  /** Capture: write as a task (`- [ ] …`). */
  task: boolean;
  /** Template: the template note; capture: template of a note it creates. */
  template: string;
  /** Template: name of the new note (format syntax; '' = ask). */
  fileName: string;
  /** Template: folder of the new note ('' = the vault's folder for new notes). */
  folder: string;
}

export interface FlowPrefs {
  templates: { folder: string; dateFormat: string; timeFormat: string; templater: boolean };
  daily: PeriodicSettings & { openOnStart: boolean };
  weekly: PeriodicSettings & { enabled: boolean };
  unique: PeriodicSettings;
  calendar: { weekStart: 'locale' | 'sunday' | 'monday'; confirmCreate: boolean; weekNumbers: boolean };
  choices: QuickChoice[];
}

export const MAX_CHOICES = 20;

export const DEFAULT_FLOWS: FlowPrefs = {
  templates: { folder: '', dateFormat: 'YYYY-MM-DD', timeFormat: 'HH:mm', templater: true },
  daily: { ...DEFAULT_DAILY, openOnStart: false },
  weekly: { ...DEFAULT_WEEKLY, enabled: false },
  unique: DEFAULT_UNIQUE,
  calendar: { weekStart: 'locale', confirmCreate: true, weekNumbers: false },
  choices: [],
};

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const text = (v: unknown, max: number, d = ''): string => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, max) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

/** A vault folder or note path as typed in the settings: no `..`, no leading or trailing slash. */
export function cleanVaultPath(v: unknown, max = 300): string {
  const s = text(v, max).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
  return s.split('/').some((p) => p === '..' || p === '.') ? '' : s;
}

const format = (v: unknown, d: string): string => {
  const s = text(v, MAX_FORMAT).replace(/[\r\n]/g, '').trim();
  return s || d;
};

function periodic(raw: unknown, d: PeriodicSettings): PeriodicSettings {
  const o = isObj(raw) ? raw : {};
  return { format: format(o.format, d.format), folder: cleanVaultPath(o.folder), template: cleanVaultPath(o.template) };
}

function choice(raw: unknown, i: number): QuickChoice | null {
  if (!isObj(raw)) return null;
  const name = text(raw.name, 80).replace(/[\r\n]/g, ' ').trim();
  if (!name) return null;
  const pos = raw.position === 'top' || raw.position === 'after' ? raw.position : 'bottom';
  return {
    id: /^[a-z0-9]{1,16}$/.test(String(raw.id)) ? String(raw.id) : `c${i}`,
    name,
    kind: raw.kind === 'template' ? 'template' : 'capture',
    target: text(raw.target, 300).replace(/[\r\n]/g, ''),
    format: text(raw.format, 2000),
    position: pos,
    after: text(raw.after, 300).replace(/[\r\n]/g, ''),
    task: bool(raw.task, false),
    template: cleanVaultPath(raw.template),
    fileName: text(raw.fileName, 300).replace(/[\r\n]/g, ''),
    folder: cleanVaultPath(raw.folder),
  };
}

export function sanitizeFlows(raw: unknown): FlowPrefs {
  const o = isObj(raw) ? raw : {};
  const t = isObj(o.templates) ? o.templates : {};
  const dl = isObj(o.daily) ? o.daily : {};
  const wk = isObj(o.weekly) ? o.weekly : {};
  const cal = isObj(o.calendar) ? o.calendar : {};
  const list = Array.isArray(o.choices) ? o.choices.slice(0, MAX_CHOICES).map(choice).filter((x): x is QuickChoice => x !== null) : [];
  const seen = new Set<string>();
  return {
    templates: {
      folder: cleanVaultPath(t.folder),
      dateFormat: format(t.dateFormat, DEFAULT_FLOWS.templates.dateFormat),
      timeFormat: format(t.timeFormat, DEFAULT_FLOWS.templates.timeFormat),
      templater: bool(t.templater, true),
    },
    daily: { ...periodic(dl, DEFAULT_DAILY), openOnStart: bool(dl.openOnStart, false) },
    weekly: { ...periodic(wk, DEFAULT_WEEKLY), enabled: bool(wk.enabled, false) },
    unique: periodic(o.unique, DEFAULT_UNIQUE),
    calendar: {
      weekStart: cal.weekStart === 'sunday' || cal.weekStart === 'monday' ? cal.weekStart : 'locale',
      confirmCreate: bool(cal.confirmCreate, true),
      weekNumbers: bool(cal.weekNumbers, false),
    },
    choices: list.map((c, i) => {
      const id = seen.has(c.id) ? `c${i}x` : c.id;
      seen.add(id);
      return { ...c, id };
    }),
  };
}
