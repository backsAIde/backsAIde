import { api } from '../api.js';
import { isNoteTab, MAX_GROUPS, type Group, type Tab, type TabKind, type Workspace } from './state.js';

/**
 * The work area of the person in this vault (6.5), kept on the server (`/v3/vaults/<v>/workspace`, encrypted, per
 * person and vault), never in browser storage: the layout (tab groups, splits, sidebars, ribbon, graph settings),
 * bookmarks, saved workspaces, the homepage, recently opened notes and CSS snippets. Notes are written as paths in a
 * field `note`; the server keeps them by id, follows renames and leaves out what the person cannot read.
 */

export type SideTab = 'files' | 'search' | 'tags' | 'bookmarks' | 'recent' | 'links' | 'outline' | 'outgoing' | 'calendar' | 'tasks' | 'chat';

export interface Side {
  open: boolean;
  width: number;
  tab: SideTab;
  /** 7.2: share of the file tree when the left sidebar is split with the list of Vorgänge (0.15–0.85). */
  split?: number;
}

export interface GraphSettings {
  search: string;
  tags: boolean;
  attachments: boolean;
  existingOnly: boolean;
  orphans: boolean;
  groups: { query: string; color: string }[];
  arrows: boolean;
  textFade: number;
  nodeSize: number;
  linkThickness: number;
  center: number;
  repel: number;
  linkForce: number;
  linkDistance: number;
  depth: number;
  incoming: boolean;
  outgoing: boolean;
  neighbors: boolean;
}

export const DEFAULT_GRAPH: GraphSettings = {
  search: '', tags: false, attachments: false, existingOnly: false, orphans: true, groups: [], arrows: false, textFade: 0, nodeSize: 1,
  linkThickness: 1, center: 0.5, repel: 10, linkForce: 1, linkDistance: 250, depth: 1, incoming: true, outgoing: true, neighbors: false,
};

export interface Layout {
  split: 'row' | 'col';
  g: number;
  groups: Group[];
  left: Side;
  right: Side;
  ribbon: { hidden: string[]; show: boolean };
  graph: GraphSettings;
  sizes: number[];
}

export type Bookmark =
  | { type: 'file'; note: string; title?: string }
  | { type: 'heading' | 'block'; note: string; sub: string; title?: string }
  | { type: 'folder'; path: string; title?: string }
  | { type: 'search'; query: string; title?: string }
  | { type: 'graph'; title?: string }
  | { type: 'group'; title: string; items: Bookmark[] };

export type Homepage = { kind: 'note'; note: string; keep: 'keep' | 'replace' | 'close' } | { kind: 'graph' | 'random'; keep: 'keep' | 'replace' | 'close' } | { kind: 'workspace'; name: string; keep: 'keep' | 'replace' | 'close' };

export interface Snippet {
  name: string;
  css: string;
  on: boolean;
}

export interface WorkState {
  layout: Layout | null;
  bookmarks: Bookmark[];
  workspaces: { name: string; layout: Layout }[];
  homepage: Homepage | null;
  recent: string[];
  snippets: Snippet[];
}

export const DEFAULT_LEFT: Side = { open: true, width: 280, tab: 'files' };
export const DEFAULT_RIGHT: Side = { open: true, width: 280, tab: 'links' };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown, max = 500): string => (typeof x === 'string' ? x.slice(0, max) : '');
const num = (x: unknown, min: number, max: number, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : d);
const bool = (x: unknown, d: boolean): boolean => (typeof x === 'boolean' ? x : d);

const SIDE_TABS: readonly SideTab[] = ['files', 'search', 'tags', 'bookmarks', 'recent', 'links', 'outline', 'outgoing', 'calendar', 'tasks', 'chat'];
const VIEW_KINDS: readonly TabKind[] = ['graph', 'local-graph', 'outline', 'backlinks', 'pdf'];

function readSide(x: unknown, d: Side): Side {
  const o = isObj(x) ? x : {};
  const split = typeof o.split === 'number' && Number.isFinite(o.split) ? { split: Math.min(0.85, Math.max(0.15, o.split)) } : {};
  return { open: bool(o.open, d.open), width: num(o.width, 160, 640, d.width), tab: SIDE_TABS.includes(o.tab as SideTab) ? (o.tab as SideTab) : d.tab, ...split };
}

export function readGraph(x: unknown): GraphSettings {
  const o = isObj(x) ? x : {};
  const d = DEFAULT_GRAPH;
  const groups = Array.isArray(o.groups) ? o.groups.slice(0, 20).flatMap((g) => (isObj(g) && /^#[0-9a-f]{6}$/i.test(str(g.color)) ? [{ query: str(g.query, 300), color: str(g.color) }] : [])) : [];
  return {
    search: str(o.search, 300), tags: bool(o.tags, d.tags), attachments: bool(o.attachments, d.attachments), existingOnly: bool(o.existingOnly, d.existingOnly),
    orphans: bool(o.orphans, d.orphans), groups, arrows: bool(o.arrows, d.arrows), textFade: num(o.textFade, -3, 3, d.textFade), nodeSize: num(o.nodeSize, 0.1, 5, d.nodeSize),
    linkThickness: num(o.linkThickness, 0.1, 5, d.linkThickness), center: num(o.center, 0, 1, d.center), repel: num(o.repel, 0, 20, d.repel),
    linkForce: num(o.linkForce, 0, 1, d.linkForce), linkDistance: num(o.linkDistance, 30, 500, d.linkDistance), depth: Math.round(num(o.depth, 1, 5, d.depth)),
    incoming: bool(o.incoming, d.incoming), outgoing: bool(o.outgoing, d.outgoing), neighbors: bool(o.neighbors, d.neighbors),
  };
}

function readTab(x: unknown): Tab | null {
  if (!isObj(x)) return null;
  const kind = x.kind === 'note' || x.kind === undefined ? 'note' : VIEW_KINDS.includes(x.kind as TabKind) ? (x.kind as TabKind) : null;
  if (!kind) return null;
  const pinned = x.pinned === true ? { pinned: true } : {};
  if (kind === 'note') return typeof x.note === 'string' && x.note ? { path: x.note, ...pinned } : null;
  if (kind === 'pdf') return /^[0-9a-f]{64}$/.test(str(x.file)) ? { path: str(x.file), kind, title: str(x.title, 300), ...pinned } : null;
  return { path: '', kind, ...pinned };
}

export function readLayout(x: unknown): Layout | null {
  if (!isObj(x)) return null;
  const groups: Group[] = (Array.isArray(x.groups) ? x.groups : []).slice(0, MAX_GROUPS).flatMap((g) => {
    if (!isObj(g)) return [];
    const tabs = (Array.isArray(g.tabs) ? g.tabs : []).slice(0, 50).map(readTab).filter((t): t is Tab => t !== null);
    return [{ tabs, active: tabs.length ? Math.min(tabs.length - 1, Math.max(0, Math.round(num(g.active, 0, 99, 0)))) : -1, back: [], forward: [], ...(g.stacked === true ? { stacked: true } : {}) }];
  });
  const ribbon = isObj(x.ribbon) ? x.ribbon : {};
  return {
    split: x.split === 'col' ? 'col' : 'row',
    g: Math.round(num(x.g, 0, MAX_GROUPS - 1, 0)),
    groups,
    left: readSide(x.left, DEFAULT_LEFT),
    right: readSide(x.right, DEFAULT_RIGHT),
    ribbon: { hidden: Array.isArray(ribbon.hidden) ? ribbon.hidden.filter((h): h is string => typeof h === 'string').slice(0, 50) : [], show: bool(ribbon.show, true) },
    graph: readGraph(x.graph),
    sizes: Array.isArray(x.sizes) ? x.sizes.slice(0, MAX_GROUPS).map((s) => num(s, 0.1, 10, 1)) : [],
  };
}

function writeTab(t: Tab): Record<string, unknown> {
  const pinned = t.pinned ? { pinned: true } : {};
  if (isNoteTab(t)) return { kind: 'note', note: t.path, ...pinned };
  if (t.kind === 'pdf') return { kind: 'pdf', file: t.path, title: t.title ?? '', ...pinned };
  return { kind: t.kind, ...pinned };
}

export function writeLayout(l: Layout): Record<string, unknown> {
  return {
    v: 1, split: l.split, g: l.g, sizes: l.sizes, left: l.left, right: l.right, ribbon: l.ribbon, graph: l.graph,
    // Notes created offline and not on the server yet have no id; the server leaves such tabs out (they reopen by hand).
    groups: l.groups.map((g) => ({ active: g.active, ...(g.stacked ? { stacked: true } : {}), tabs: g.tabs.map(writeTab) })),
  };
}

function readBookmark(x: unknown, depth = 0): Bookmark | null {
  if (!isObj(x)) return null;
  const title = typeof x.title === 'string' && x.title.trim() ? { title: str(x.title, 200) } : {};
  switch (x.type) {
    case 'file': return typeof x.note === 'string' ? { type: 'file', note: x.note, ...title } : null;
    case 'heading':
    case 'block': return typeof x.note === 'string' ? { type: x.type, note: x.note, sub: str(x.sub, 300), ...title } : null;
    case 'folder': return typeof x.path === 'string' ? { type: 'folder', path: str(x.path, 500), ...title } : null;
    case 'search': return typeof x.query === 'string' ? { type: 'search', query: str(x.query, 1000), ...title } : null;
    case 'graph': return { type: 'graph', ...title };
    case 'group': return depth < 3 ? { type: 'group', title: str(x.title, 200) || 'Gruppe', items: (Array.isArray(x.items) ? x.items : []).map((i) => readBookmark(i, depth + 1)).filter((b): b is Bookmark => b !== null) } : null;
    default: return null;
  }
}

function readHome(x: unknown): Homepage | null {
  if (!isObj(x)) return null;
  const keep = x.keep === 'keep' || x.keep === 'close' ? x.keep : 'replace';
  if (x.kind === 'note' && typeof x.note === 'string') return { kind: 'note', note: x.note, keep };
  if (x.kind === 'graph' || x.kind === 'random') return { kind: x.kind, keep };
  if (x.kind === 'workspace' && typeof x.name === 'string') return { kind: 'workspace', name: str(x.name, 100), keep };
  return null;
}

export function readWorkState(x: unknown): WorkState {
  const o = isObj(x) ? x : {};
  return {
    layout: readLayout(o.layout),
    bookmarks: (Array.isArray(o.bookmarks) ? o.bookmarks : []).map((b) => readBookmark(b)).filter((b): b is Bookmark => b !== null),
    workspaces: (Array.isArray(o.workspaces) ? o.workspaces : []).flatMap((w) => {
      const l = isObj(w) ? readLayout(w.layout) : null;
      return l && isObj(w) && typeof w.name === 'string' ? [{ name: str(w.name, 100), layout: l }] : [];
    }),
    homepage: readHome(o.homepage),
    recent: (Array.isArray(o.recent) ? o.recent : []).flatMap((r) => (isObj(r) && typeof r.note === 'string' ? [r.note] : [])),
    snippets: (Array.isArray(o.snippets) ? o.snippets : []).flatMap((s) => (isObj(s) && typeof s.name === 'string' && typeof s.css === 'string' ? [{ name: s.name, css: s.css, on: s.on === true }] : [])),
  };
}

/** The layout of the work area now (tab groups from the workspace, the rest from the caller). */
export function currentLayout(ws: Workspace, rest: Omit<Layout, 'split' | 'g' | 'groups'>): Layout {
  return { split: ws.split, g: ws.g, groups: ws.groups.map((g) => ({ ...g, back: [], forward: [], tabs: g.tabs.map((t) => ({ ...t })) })), ...rest };
}

/** Puts a layout into the workspace; notes that are not there (any more) are left out. */
export function applyLayout(ws: Workspace, l: Layout, recent?: string[]): void {
  const groups = l.groups.map((g) => {
    const tabs = g.tabs.filter((t) => !isNoteTab(t) || ws.notes.has(t.path));
    return { ...g, tabs, active: tabs.length ? Math.min(Math.max(0, g.active), tabs.length - 1) : -1 };
  }).filter((g, i, all) => g.tabs.length > 0 || all.length === 1);
  ws.setLayout(groups, l.g, l.split, recent?.filter((p) => ws.notes.has(p)));
}

export async function loadWorkState(vaultId: string): Promise<WorkState> {
  return readWorkState(await api('GET', `/v3/vaults/${vaultId}/workspace`));
}

/**
 * Saves parts of the work state, a short while after the last change (several changes become one request). A failed
 * save (offline) stays pending and goes with the next change or `flush`.
 */
export class WorkStateSaver {
  private pending: Record<string, unknown> = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** When the oldest unsaved change came: changes in a row never delay a save longer than `maxMs`. */
  private since = 0;

  constructor(private readonly vaultId: string, private readonly delayMs = 800, private readonly maxMs = 2500) {}

  save(part: Partial<Record<keyof WorkState, unknown>>): void {
    Object.assign(this.pending, part);
    clearTimeout(this.timer);
    const now = Date.now();
    if (!this.since) this.since = now;
    this.timer = setTimeout(() => void this.flush(), Math.max(0, Math.min(this.delayMs, this.since + this.maxMs - now)));
  }

  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.since = 0;
    const body = this.pending;
    if (!Object.keys(body).length) return;
    this.pending = {};
    try {
      await api('PUT', `/v3/vaults/${this.vaultId}/workspace`, body);
    } catch {
      this.pending = { ...body, ...this.pending };
    }
  }
}

/** All bookmarks, groups opened up (for "is this bookmarked?"). */
export function flatBookmarks(list: Bookmark[]): Bookmark[] {
  return list.flatMap((b) => (b.type === 'group' ? [b, ...flatBookmarks(b.items)] : [b]));
}
