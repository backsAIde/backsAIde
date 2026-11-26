import { useEffect, useState } from 'preact/hooks';
import { buildView, type VaultView } from './derived.js';
import type { NoteRec, VaultSource } from './source.js';

/**
 * State of the open vault: the notes (only in memory, never in browser storage), the tab groups with their tabs, back
 * and forward per group, the recently opened notes. Components subscribe with `useWorkspace`; every change bumps a
 * version number. Since 6.5 the main area holds one to four tab groups side by side or one above the other (splits),
 * and a tab shows a note, the graph, a local graph, the outline or backlinks of the focused note (linked views) or a
 * PDF. `tabs`, `active` and `current` keep their meaning for the active group.
 */

export type TabKind = 'note' | 'graph' | 'local-graph' | 'outline' | 'backlinks' | 'pdf' | 'ext' | 'vorgang' | 'mail';

export interface Tab {
  /** Note path; for a PDF the attachment hash; '' for views. */
  path: string;
  kind?: TabKind;
  pinned?: boolean;
  /** Shown name of a PDF. */
  title?: string;
}

export interface Group {
  tabs: Tab[];
  active: number;
  back: string[];
  forward: string[];
  stacked?: boolean;
}

export const MAX_GROUPS = 4;
const MAX_RECENT = 50;

export const isNoteTab = (t: Tab | undefined | null): boolean => !!t && (t.kind === undefined || t.kind === 'note');
const newGroup = (): Group => ({ tabs: [], active: -1, back: [], forward: [] });

export class Workspace {
  notes = new Map<string, NoteRec>();
  rev = 0;
  loaded = false;
  groups: Group[] = [newGroup()];
  /** Index of the active group. */
  g = 0;
  /** Direction of the split: groups side by side ('row') or one above the other ('col'). */
  split: 'row' | 'col' = 'row';
  /** The last note that had the focus; linked views (local graph, outline, backlinks) follow it. */
  focused: string | null = null;
  recent: string[] = [];
  /** Closed tabs, for "reopen closed tab". */
  private closed: Tab[] = [];
  /** The saved layout of the server was applied (once per page load), and the frame state of the work area (sidebars,
   * ribbon, graph settings) while another page is shown. */
  restored = false;
  ui: unknown = null;
  /** 6.9: the extension host of this vault (set by the work area). */
  ext: import('../ext/host.js').ExtHost | null = null;
  /** Empty folders made in this session (a folder lives through its notes). */
  folders = new Set<string>();
  private version = 0;
  private layoutVer = 0;
  private viewCache: { version: number; view: VaultView } | null = null;
  private readonly subs = new Set<() => void>();
  private busy = false;
  private again = false;
  private stop: (() => void) | null = null;

  constructor(readonly source: VaultSource) {}

  get changeVersion(): number {
    return this.version;
  }

  /** Changes of the layout (tabs, groups, recent), for saving it on the server. */
  get layoutVersion(): number {
    return this.layoutVer;
  }

  subscribe(fn: () => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  private emit(layout = false): void {
    this.version++;
    if (layout) this.layoutVer++;
    for (const fn of this.subs) fn();
  }

  private get grp(): Group {
    if (!this.groups.length) this.groups = [newGroup()];
    this.g = Math.min(Math.max(0, this.g), this.groups.length - 1);
    return this.groups[this.g] as Group;
  }

  /** Tabs of the active group. */
  get tabs(): Tab[] {
    return this.grp.tabs;
  }

  set tabs(t: Tab[]) {
    this.grp.tabs = t;
  }

  get active(): number {
    return this.grp.active;
  }

  set active(i: number) {
    this.grp.active = i;
  }

  /** Index over the notes, rebuilt lazily after each change. */
  get view(): VaultView {
    const notesVersion = this.notesVersion;
    if (this.viewCache?.version !== notesVersion) this.viewCache = { version: notesVersion, view: buildView([...this.notes.values()]) };
    return this.viewCache.view;
  }

  private notesVersion = 0;

  /** Bumps with every change of the notes (for views that build something from all notes, like the graph). */
  get notesRevision(): number {
    return this.notesVersion;
  }

  start(): void {
    void this.refresh();
    // Offline for a moment (6.2: the page stays open and live): the next event catches up.
    this.stop = this.source.subscribe(() => void this.refresh().catch(() => undefined));
  }

  close(): void {
    this.stop?.();
    this.stop = null;
  }

  /** Follows the change feed; calls while one runs are folded into one more round. */
  async refresh(): Promise<void> {
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.again = false;
        const r = await this.source.changes(this.rev);
        if (r.changes.length) {
          for (const c of r.changes) {
            if ('deleted' in c) {
              const had = this.notes.get(c.path);
              if (!had || had.rev <= c.rev) this.notes.delete(c.path);
            } else this.notes.set(c.path, c);
          }
          this.notesVersion++;
        }
        this.rev = Math.max(this.rev, r.rev);
      } while (this.again);
      this.loaded = true;
      this.emit();
    } finally {
      this.busy = false;
    }
  }

  /** Takes over a note the page itself just saved (so the editor does not wait for the feed). */
  put(n: NoteRec): void {
    this.notes.set(n.path, n);
    this.notesVersion++;
    this.emit();
  }

  drop(path: string): void {
    if (!this.notes.delete(path)) return;
    this.notesVersion++;
    for (const grp of this.groups) {
      grp.tabs = grp.tabs.filter((t) => !(isNoteTab(t) && t.path === path));
      if (grp.active >= grp.tabs.length) grp.active = grp.tabs.length - 1;
    }
    this.recent = this.recent.filter((p) => p !== path);
    if (this.focused === path) this.focused = null;
    this.pruneGroups();
    this.emit(true);
  }

  /** The note of the active tab of the active group, or null (no tab, or a view such as the graph). */
  get current(): string | null {
    const t = this.tabs[this.active];
    return t && isNoteTab(t) ? t.path : null;
  }

  /** The tab shown in the active group. */
  get activeTab(): Tab | null {
    return this.tabs[this.active] ?? null;
  }

  private touch(path: string): void {
    this.focused = path;
    this.recent = [path, ...this.recent.filter((p) => p !== path)].slice(0, MAX_RECENT);
  }

  /** Opens a note in the active tab (or a new one; a pinned tab is never replaced, as in Obsidian). */
  open(path: string, newTab = false): void {
    const cur = this.current;
    if (cur === path && !newTab) return;
    const grp = this.grp;
    const here = grp.tabs[grp.active];
    if (newTab || grp.active < 0 || here?.pinned) {
      const existing = grp.tabs.findIndex((t) => isNoteTab(t) && t.path === path);
      if (existing >= 0) grp.active = existing;
      else {
        grp.tabs.splice(grp.active + 1, 0, { path });
        grp.active = grp.active + 1;
      }
    } else {
      if (cur) grp.back.push(cur);
      grp.forward = [];
      grp.tabs[grp.active] = { path };
    }
    this.touch(path);
    this.emit(true);
  }

  /** Opens a note in a new group next to the active one (Ctrl+Alt+click, "open to the right"). */
  openSplit(path: string): void {
    if (!this.splitActive(this.split)) return this.open(path, true);
    const grp = this.grp;
    grp.tabs = [{ path }];
    grp.active = 0;
    this.touch(path);
    this.emit(true);
  }

  /** Opens a view tab (graph, local graph, outline, backlinks, PDF) in the active group, or focuses one that is open. */
  openView(kind: Exclude<TabKind, 'note'>, opts: { path?: string; title?: string; newGroup?: boolean } = {}): void {
    if (opts.newGroup && this.groups.length < MAX_GROUPS) {
      this.groups.splice(this.g + 1, 0, newGroup());
      this.g++;
    }
    const grp = this.grp;
    const path = opts.path ?? '';
    const existing = grp.tabs.findIndex((t) => t.kind === kind && t.path === path);
    if (existing >= 0) grp.active = existing;
    else {
      grp.tabs.splice(grp.active + 1, 0, { path, kind, ...(opts.title ? { title: opts.title } : {}) });
      grp.active = grp.active + 1;
    }
    this.emit(true);
  }

  /** A note got a new path (rename): tabs, history and recents follow. */
  renamed(from: string, to: string): void {
    const fix = (p: string): string => (p === from ? to : p);
    for (const grp of this.groups) {
      grp.tabs = grp.tabs.map((t) => (isNoteTab(t) ? { ...t, path: fix(t.path) } : t));
      grp.back = grp.back.map(fix);
      grp.forward = grp.forward.map(fix);
    }
    this.recent = this.recent.map(fix);
    if (this.focused) this.focused = fix(this.focused);
    this.emit(true);
  }

  closeTab(i: number, group = this.g): void {
    const grp = this.groups[group];
    if (!grp || i < 0 || i >= grp.tabs.length) return;
    const [gone] = grp.tabs.splice(i, 1);
    if (gone) this.closed = [gone, ...this.closed].slice(0, 20);
    if (grp.active >= grp.tabs.length) grp.active = grp.tabs.length - 1;
    else if (i < grp.active) grp.active--;
    this.pruneGroups();
    this.emit(true);
  }

  /** Reopens the most recently closed tab (Ctrl+Shift+T). */
  reopenClosed(): boolean {
    const t = this.closed.shift();
    if (!t) return false;
    if (isNoteTab(t) && !this.notes.has(t.path)) return this.reopenClosed();
    const grp = this.grp;
    grp.tabs.splice(grp.active + 1, 0, t);
    grp.active++;
    if (isNoteTab(t)) this.touch(t.path);
    this.emit(true);
    return true;
  }

  /** An empty group goes, unless it is the only one. */
  private pruneGroups(): void {
    if (this.groups.length <= 1) return;
    const active = this.groups[this.g];
    const keep = this.groups.filter((x) => x.tabs.length > 0);
    this.groups = keep.length ? keep : [newGroup()];
    const at = active ? this.groups.indexOf(active) : -1;
    this.g = at >= 0 ? at : Math.min(this.g, this.groups.length - 1);
  }

  selectTab(i: number, group = this.g): void {
    const grp = this.groups[group];
    if (!grp || i < 0 || i >= grp.tabs.length) return;
    this.g = group;
    grp.active = i;
    const t = grp.tabs[i];
    if (t && isNoteTab(t)) this.touch(t.path);
    this.emit(true);
  }

  /** Makes a group the active one (a click into it). */
  focusGroup(group: number): void {
    if (group === this.g || !this.groups[group]) return;
    this.g = group;
    const t = this.activeTab;
    if (t && isNoteTab(t)) this.focused = t.path;
    this.emit(true);
  }

  /** Splits the active tab into a new group to the right ('row') or below ('col'), like "Split right/down". */
  splitActive(dir: 'row' | 'col'): boolean {
    if (this.groups.length >= MAX_GROUPS) return false;
    const t = this.activeTab;
    const g: Group = newGroup();
    if (t) {
      g.tabs.push({ ...t, pinned: false });
      g.active = 0;
    }
    this.split = dir;
    this.groups.splice(this.g + 1, 0, g);
    this.g++;
    this.emit(true);
    return true;
  }

  /** Moves a tab to another group (or to a new one when `to` is the number of groups). */
  moveTab(from: number, i: number, to: number): void {
    const src = this.groups[from];
    const t = src?.tabs[i];
    if (!src || !t || from === to) return;
    if (to >= this.groups.length) {
      if (this.groups.length >= MAX_GROUPS) return;
      this.groups.push(newGroup());
      to = this.groups.length - 1;
    }
    const dst = this.groups[to] as Group;
    src.tabs.splice(i, 1);
    if (src.active >= src.tabs.length) src.active = src.tabs.length - 1;
    dst.tabs.push(t);
    dst.active = dst.tabs.length - 1;
    this.g = to;
    this.pruneGroups();
    this.emit(true);
  }

  togglePin(i = this.active): void {
    const t = this.tabs[i];
    if (!t) return;
    t.pinned = !t.pinned;
    this.emit(true);
  }

  toggleStacked(group = this.g): void {
    const grp = this.groups[group];
    if (!grp) return;
    grp.stacked = !grp.stacked;
    this.emit(true);
  }

  canBack(): boolean {
    return this.grp.back.length > 0;
  }

  canForward(): boolean {
    return this.grp.forward.length > 0;
  }

  private step(from: string[], to: string[]): boolean {
    const grp = this.grp;
    const p = from.pop();
    if (!p) return false;
    const cur = this.current;
    if (cur) to.push(cur);
    if (grp.active < 0) {
      grp.tabs.push({ path: p });
      grp.active = 0;
    } else grp.tabs[grp.active] = { path: p };
    this.touch(p);
    this.emit(true);
    return true;
  }

  goBack(): boolean {
    return this.step(this.grp.back, this.grp.forward);
  }

  goForward(): boolean {
    return this.step(this.grp.forward, this.grp.back);
  }

  addFolder(path: string): void {
    this.folders.add(path);
    this.emit();
  }

  /** Replaces the whole layout (a saved workspace, or the layout from the server at start). */
  setLayout(groups: Group[], g: number, split: 'row' | 'col', recent?: string[]): void {
    this.groups = groups.length ? groups.slice(0, MAX_GROUPS) : [newGroup()];
    this.g = Math.min(Math.max(0, g), this.groups.length - 1);
    this.split = split;
    if (recent) this.recent = recent.slice(0, MAX_RECENT);
    const t = this.activeTab;
    if (t && isNoteTab(t)) this.focused = t.path;
    this.emit(true);
  }

  /** Something of the layout outside the tabs changed (sidebars, ribbon, graph settings): save it. */
  layoutChanged(): void {
    this.emit(true);
  }
}

/** Re-renders the component whenever the workspace changes. */
export function useWorkspace(ws: Workspace): number {
  const [, set] = useState(0);
  useEffect(() => ws.subscribe(() => set((n) => n + 1)), [ws]);
  return ws.changeVersion;
}
