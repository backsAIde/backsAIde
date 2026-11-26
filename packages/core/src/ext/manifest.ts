import { PermissionError, PermissionSet, MAX_PERMISSIONS, parsePermission } from './permissions.js';

/**
 * The manifest of an extension (6.9). Spec in docs/erweiterungen/manifest.md. Everything an extension can do shows
 * up here: its rights (`permissions`) and the places it plugs into (`contributes`). A contribution needs its right
 * (a command needs `ui:command` and so on); the parser refuses a manifest that asks for a place without the right, so
 * the permission dialog always shows the whole truth.
 */

export const EVENT_NAMES = ['note.created', 'note.changed', 'note.renamed', 'note.deleted', 'index.changed'] as const;
export type EventName = (typeof EVENT_NAMES)[number];

export type SettingDef =
  | { key: string; type: 'boolean'; label: string; default: boolean }
  | { key: string; type: 'string'; label: string; default: string; maxLength: number }
  | { key: string; type: 'number'; label: string; default: number; min: number; max: number }
  | { key: string; type: 'choice'; label: string; default: string; options: string[] };

export interface CommandDef {
  id: string;
  title: string;
  /** Also offered in these menus (file menu of the file list, editor menu of a note). */
  menu: ('file' | 'editor')[];
  /** Works on the open note: gets its text and selection, may hand back changes. */
  editor: boolean;
}

export interface ViewDef {
  id: string;
  title: string;
  location: 'tab' | 'sidebar';
}

export interface RunDef {
  program: string;
  /** Fixed arguments; `{name}` stands for a parameter, which only ever fills a whole argument. */
  args: string[];
  params: Record<string, { maxLength: number }>;
  /** Time limit of one run in seconds. */
  timeout: number;
}

export interface ScheduleDef {
  id: string;
  title: string;
  run?: RunDef;
}

export interface Contributions {
  commands: CommandDef[];
  views: ViewDef[];
  statusBar: boolean;
  settings: SettingDef[];
  codeBlocks: string[];
  postProcess: boolean;
  decorations: boolean;
  completions: { triggers: string[] } | null;
  events: EventName[];
  baseViews: { id: string; title: string }[];
  mcp: { name: string; description: string }[];
  cli: { name: string; description: string }[];
  schedules: ScheduleDef[];
}

export interface Manifest {
  id: string;
  name: string;
  version: string;
  author: string;
  minAppVersion: string;
  description: string;
  entries: { server?: string; ui?: string; style?: string };
  permissions: string[];
  contributes: Contributions;
}

export class ManifestError extends Error {}

const ID = /^[a-z][a-z0-9-]{1,39}$/;
const LOCAL_ID = /^[a-z][a-z0-9-]{0,39}$/;
const SEMVER = /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/;
const FILE = /^[a-z0-9][a-z0-9_-]{0,39}\.(js|css)$/;
const LANG = /^[a-z][a-z0-9-]{0,29}$/;
const KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const TRIGGER = /^[^\s\u0000-\u001f]{1,4}$/u;

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function text(o: Record<string, unknown>, key: string, max: number, required = true): string {
  const v = o[key];
  if (v === undefined && !required) return '';
  if (typeof v !== 'string' || (required && v.trim() === '') || v.length > max) throw new ManifestError(`bad field ${key}`);
   
  if (/[\u0000-\u001f\u007f<>]/.test(v)) throw new ManifestError(`bad characters in ${key}`);
  return v;
}

function list(o: Record<string, unknown>, key: string, max: number): unknown[] {
  const v = o[key];
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) throw new ManifestError(`bad list ${key}`);
  return v;
}

function flag(o: Record<string, unknown>, key: string): boolean {
  const v = o[key];
  if (v === undefined) return false;
  if (typeof v !== 'boolean') throw new ManifestError(`bad flag ${key}`);
  return v;
}

function unique<T>(items: T[], key: (t: T) => string, what: string): T[] {
  const seen = new Set<string>();
  for (const t of items) {
    const k = key(t);
    if (seen.has(k)) throw new ManifestError(`duplicate ${what} ${k}`);
    seen.add(k);
  }
  return items;
}

function setting(raw: unknown): SettingDef {
  if (!isObj(raw)) throw new ManifestError('bad setting');
  const key = text(raw, 'key', 40);
  if (!KEY.test(key)) throw new ManifestError('bad setting key');
  const label = text(raw, 'label', 120);
  switch (raw.type) {
    case 'boolean':
      if (typeof raw.default !== 'boolean') throw new ManifestError('bad setting default');
      return { key, type: 'boolean', label, default: raw.default };
    case 'string': {
      const maxLength = typeof raw.maxLength === 'number' && Number.isInteger(raw.maxLength) && raw.maxLength > 0 && raw.maxLength <= 4000 ? raw.maxLength : 200;
      if (typeof raw.default !== 'string' || raw.default.length > maxLength) throw new ManifestError('bad setting default');
      return { key, type: 'string', label, default: raw.default, maxLength };
    }
    case 'number': {
      const { min, max } = raw;
      if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max) || min > max) throw new ManifestError('bad setting range');
      if (typeof raw.default !== 'number' || raw.default < min || raw.default > max) throw new ManifestError('bad setting default');
      return { key, type: 'number', label, default: raw.default, min, max };
    }
    case 'choice': {
      const options = list(raw, 'options', 20).map((x) => {
        if (typeof x !== 'string' || x === '' || x.length > 60) throw new ManifestError('bad setting option');
        return x;
      });
      if (options.length === 0 || typeof raw.default !== 'string' || !options.includes(raw.default)) throw new ManifestError('bad setting default');
      return { key, type: 'choice', label, default: raw.default, options };
    }
    default:
      throw new ManifestError('bad setting type');
  }
}

function runDef(raw: unknown): RunDef {
  if (!isObj(raw)) throw new ManifestError('bad run');
  const program = text(raw, 'program', 40);
  const params: Record<string, { maxLength: number }> = {};
  const rawParams = raw.params ?? {};
  if (!isObj(rawParams) || Object.keys(rawParams).length > 8) throw new ManifestError('bad run params');
  for (const [k, v] of Object.entries(rawParams)) {
    if (!KEY.test(k) || !isObj(v) || typeof v.maxLength !== 'number' || !Number.isInteger(v.maxLength) || v.maxLength < 1 || v.maxLength > 8000) throw new ManifestError('bad run param');
    Object.defineProperty(params, k, { value: { maxLength: v.maxLength }, enumerable: true });
  }
  const args = list(raw, 'args', 24).map((a) => {
    if (typeof a !== 'string' || a.length > 200) throw new ManifestError('bad run argument');
    const m = /^\{([a-zA-Z][a-zA-Z0-9_]*)\}$/.exec(a);
    if (m) {
      if (!Object.hasOwn(params, m[1] ?? '')) throw new ManifestError('unknown run parameter');
    } else if (/[{}]/.test(a)) throw new ManifestError('a parameter must be a whole argument');
    return a;
  });
  const timeout = raw.timeout === undefined ? 300 : raw.timeout;
  if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 1 || timeout > 3600) throw new ManifestError('bad run timeout');
  return { program, args, params, timeout };
}

function contributions(raw: unknown): Contributions {
  const c = raw === undefined ? {} : raw;
  if (!isObj(c)) throw new ManifestError('bad contributes');
  const known = new Set(['commands', 'views', 'statusBar', 'settings', 'codeBlocks', 'postProcess', 'decorations', 'completions', 'events', 'baseViews', 'mcp', 'cli', 'schedules']);
  for (const k of Object.keys(c)) if (!known.has(k)) throw new ManifestError(`unknown contribution ${k.slice(0, 40)}`);
  const named = (key: string, max: number) =>
    unique(
      list(c, key, max).map((x) => {
        if (!isObj(x)) throw new ManifestError(`bad ${key}`);
        const id = text(x, key === 'mcp' || key === 'cli' ? 'name' : 'id', 40);
        if (!LOCAL_ID.test(id)) throw new ManifestError(`bad ${key} id`);
        return { x, id };
      }),
      (t) => t.id,
      key,
    );
  const commands = named('commands', 40).map(({ x, id }) => {
    const menu = list(x, 'menu', 2).map((m) => {
      if (m !== 'file' && m !== 'editor') throw new ManifestError('bad menu');
      return m;
    });
    return { id, title: text(x, 'title', 80), menu: [...new Set(menu)], editor: flag(x, 'editor') };
  });
  const views = named('views', 10).map(({ x, id }) => {
    const location = x.location ?? 'tab';
    if (location !== 'tab' && location !== 'sidebar') throw new ManifestError('bad view location');
    return { id, title: text(x, 'title', 80), location: location as 'tab' | 'sidebar' };
  });
  const settings = unique(list(c, 'settings', 30).map(setting), (s) => s.key, 'setting');
  const codeBlocks = unique(
    list(c, 'codeBlocks', 10).map((l) => {
      if (typeof l !== 'string' || !LANG.test(l)) throw new ManifestError('bad code block language');
      return l;
    }),
    (l) => l,
    'code block',
  );
  let completions: Contributions['completions'] = null;
  if (c.completions !== undefined) {
    if (!isObj(c.completions)) throw new ManifestError('bad completions');
    const triggers = list(c.completions, 'triggers', 10).map((t) => {
      if (typeof t !== 'string' || !TRIGGER.test(t)) throw new ManifestError('bad completion trigger');
      return t;
    });
    if (triggers.length === 0) throw new ManifestError('completions need triggers');
    completions = { triggers };
  }
  const events = unique(
    list(c, 'events', EVENT_NAMES.length).map((e) => {
      if (typeof e !== 'string' || !(EVENT_NAMES as readonly string[]).includes(e)) throw new ManifestError('bad event');
      return e as EventName;
    }),
    (e) => e,
    'event',
  );
  const baseViews = named('baseViews', 10).map(({ x, id }) => ({ id, title: text(x, 'title', 80) }));
  const mcp = named('mcp', 20).map(({ x, id }) => ({ name: id, description: text(x, 'description', 300) }));
  const cli = named('cli', 20).map(({ x, id }) => ({ name: id, description: text(x, 'description', 300) }));
  const schedules = named('schedules', 10).map(({ x, id }) => ({ id, title: text(x, 'title', 80), ...(x.run !== undefined ? { run: runDef(x.run) } : {}) }));
  return {
    commands,
    views,
    statusBar: flag(c, 'statusBar'),
    settings,
    codeBlocks,
    postProcess: flag(c, 'postProcess'),
    decorations: flag(c, 'decorations'),
    completions,
    events,
    baseViews,
    mcp,
    cli,
    schedules,
  };
}

/** Compares two x.y.z versions: negative, zero or positive. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Checks a manifest completely and returns it in canonical form (permissions as canonical strings, every list
 * present). Throws ManifestError (or PermissionError) on anything unexpected, also on unknown fields.
 */
export function parseManifest(raw: unknown, appVersion?: string): Manifest {
  if (!isObj(raw)) throw new ManifestError('manifest is not an object');
  const known = new Set(['id', 'name', 'version', 'author', 'minAppVersion', 'description', 'entries', 'permissions', 'contributes']);
  for (const k of Object.keys(raw)) if (!known.has(k)) throw new ManifestError(`unknown field ${k.slice(0, 40)}`);
  const id = text(raw, 'id', 40);
  if (!ID.test(id)) throw new ManifestError('bad id');
  const version = text(raw, 'version', 20);
  const minAppVersion = text(raw, 'minAppVersion', 20);
  if (!SEMVER.test(version) || !SEMVER.test(minAppVersion)) throw new ManifestError('bad version');
  if (appVersion !== undefined && SEMVER.test(appVersion) && compareVersions(appVersion, minAppVersion) < 0) throw new ManifestError('needs a newer backsAIde');
  const entriesRaw = raw.entries ?? {};
  if (!isObj(entriesRaw)) throw new ManifestError('bad entries');
  const entries: Manifest['entries'] = {};
  for (const k of Object.keys(entriesRaw)) {
    if (k !== 'server' && k !== 'ui' && k !== 'style') throw new ManifestError('bad entry');
    const f = entriesRaw[k];
    if (typeof f !== 'string' || !FILE.test(f) || (k === 'style') !== f.endsWith('.css')) throw new ManifestError('bad entry file');
    entries[k] = f;
  }
  const rawPerms = raw.permissions ?? [];
  if (!Array.isArray(rawPerms) || rawPerms.length > MAX_PERMISSIONS) throw new ManifestError('bad permissions');
  let perms: PermissionSet;
  try {
    perms = new PermissionSet(rawPerms.map(parsePermission));
  } catch (e) {
    if (e instanceof PermissionError) throw new ManifestError(e.message);
    throw e;
  }
  const permissions = unique(perms.strings(), (s) => s, 'permission');
  const contributes = contributions(raw.contributes);
  const need = (cond: boolean, right: string, what: string): void => {
    if (cond && !permissions.includes(right)) throw new ManifestError(`${what} needs ${right}`);
  };
  need(contributes.commands.length > 0, 'ui:command', 'commands');
  need(contributes.views.length > 0 || contributes.statusBar || contributes.baseViews.length > 0, 'ui:view', 'views');
  need(contributes.codeBlocks.length > 0 || contributes.postProcess, 'ui:codeblock', 'code blocks');
  need(contributes.decorations || contributes.completions !== null, 'editor:decorate', 'editor contributions');
  need(contributes.schedules.length > 0, 'schedule', 'schedules');
  need(contributes.events.includes('index.changed'), 'index:read', 'index events');
  if (contributes.events.some((e) => e.startsWith('note.')) && !perms.readsAny()) throw new ManifestError('note events need a notes permission');
  for (const s of contributes.schedules) if (s.run) need(true, `process:run:${s.run.program}`, 'scheduled runs');
  const uiParts = contributes.commands.length + contributes.views.length + contributes.codeBlocks.length + contributes.baseViews.length + contributes.settings.length > 0 || contributes.statusBar || contributes.postProcess || contributes.decorations || contributes.completions !== null;
  if (uiParts && !entries.ui) throw new ManifestError('ui contributions need entries.ui');
  if ((contributes.events.length > 0 || contributes.mcp.length > 0 || contributes.cli.length > 0 || contributes.schedules.some((s) => !s.run)) && !entries.server) throw new ManifestError('server contributions need entries.server');
  return {
    id,
    name: text(raw, 'name', 80),
    version,
    author: text(raw, 'author', 120),
    minAppVersion,
    description: text(raw, 'description', 600, false),
    entries,
    permissions,
    contributes,
  };
}

