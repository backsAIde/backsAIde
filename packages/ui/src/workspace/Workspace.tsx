import type { HelpSlot, ModuleId } from '@backsaide/core';
import { MODULE_OFF, mod, moduleOfKind } from '../app/modules.js';
import { EMPTY_PINNWAND, emptyAnsicht, isPinnwandPath, joinPath as coreJoin, noteName } from '@backsaide/core';
import { shownTheme } from '../theme.js';
import type { ComponentChildren, ComponentType } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiError, api, nativeBridge, type FileInfo } from '../api.js';
import { Icon, type IconName } from '../icons.js';
import { Confirm, Loading, Prompt, Tabs, type Say } from '../common.js';
import { t } from '../i18n.js';
import { notePathFromInput } from '../notepath.js';
import { prefsOf, type UserSettings, type VaultPrefs, type ViewMode } from '../settings-model.js';
import { dirOf } from '../tree.js';
import { effectiveHotkeys, eventHotkey, hotkeyLabel, type Command } from './commands.js';
import { splitWiki } from '../wikilink.js';
import type { EditorHandle } from '../engine/index.js';
import { HomepageDialog, PdfExportDialog, RecoveryDialog, RibbonDialog, SnippetsDialog, TagRenameDialog, WorkspacesDialog } from './Dialogs65.js';
import { FileExplorer } from './FileExplorer.js';
import { ExportDialog, type ExportWhat } from '../export/ExportDialog.js';
import { LazyTasksPane as TasksPane, registerBases } from '../bases/lazy.js';
import { CalendarPane, useFlows, type FlowIntent } from './Flows66.js';
import { ChatModel } from './chat.js';
import { ChatPane, useChat } from './ChatPane.js';
import type { VaultInfo } from './source.js';
import { NoteView, renderContext, type NoteActions } from './NoteView.js';
import { Palette, type PaletteItem } from './Palette.js';
import { findIndex, findMatches, pickFunctions, switcherAction, switcherStart } from '../app/find.js';
import { LinksPane, OutlinePane, SearchPane, TagsPane } from './Panes.js';
import { BookmarksPane, OutgoingPane, RecentPane } from './Panes65.js';
import { PagePreview } from './Preview.js';
import { exportPdf, type PdfExportOptions } from './print.js';
import { switchMatches } from './derived.js';
import { loadEngine } from './engine-loader.js';
import { isNoteTab, MAX_GROUPS, useWorkspace, type Tab, type Workspace } from './state.js';
import { MailView } from './Mail.js';
import { ProbeAgentView } from './ProbeAgent.js';
import { HelpIconButton } from '../app/help-videos.js';
import { DEFAULT_SPLIT, SplitPane, VorgaengePane, VorgangView } from './Vorgaenge.js';
import { ExtHost } from '../ext/host.js';
import { Reader } from '../app/speech.js';
import { ExtSidebar, ExtViewFrame, useHost } from '../ext/components.js';
import { composed, extractedText, snippetCss } from './tools65.js';
import { backStep } from './back.js';
import {
  applyLayout, currentLayout, DEFAULT_GRAPH, DEFAULT_LEFT, DEFAULT_RIGHT, flatBookmarks, loadWorkState, WorkStateSaver, writeLayout,
  type Bookmark, type GraphSettings, type Layout, type Side, type SideTab, type WorkState,
} from './workstate.js';

/**
 * The work area of one vault, laid out like Obsidian: a ribbon, files, search, tags, bookmarks and recent notes on the
 * left, the open notes in tab groups in the middle (splits side by side or one above the other), links, outgoing links
 * and outline on the right; a page preview on links. On a narrow screen the sidebars become drawers and only the active
 * group shows. Quick switcher and command palette work everywhere with their hotkeys. Since 6.5 the layout, bookmarks,
 * workspaces, the homepage, recent notes and CSS snippets live on the server per person and vault (workstate.ts).
 */

type LeftTab = 'files' | 'search' | 'tags' | 'bookmarks' | 'recent' | 'tasks';
type RightTab = 'links' | 'outgoing' | 'outline' | 'calendar' | 'chat';
type Ask =
  | { kind: 'new-note' | 'new-folder'; folder: string }
  | { kind: 'rename'; path: string }
  | { kind: 'rename-folder'; path: string }
  | { kind: 'recovery'; path: string | null }
  | { kind: 'workspaces' | 'homepage' | 'snippets' | 'ribbon' }
  | { kind: 'tag'; tag: string }
  | { kind: 'pdf-export'; path: string }
  | { kind: 'export'; what: ExportWhat }
  | { kind: 'bookmark'; item: Bookmark; title: string }
  | null;
type Pick = { kind: 'merge'; path: string } | { kind: 'extract'; path: string; from: number; to: number; text: string } | null;

// 8.0.0: the tabs of modules that are off are left out (the modules are known before the work area is drawn).
const leftTabs = (): LeftTab[] => (['files', 'search', 'tags', 'bookmarks', 'recent', 'tasks'] as LeftTab[]).filter((x) => x !== 'tasks' || mod('aufgaben'));
const rightTabsBase = (): RightTab[] => (['links', 'outgoing', 'outline', 'calendar'] as RightTab[]).filter((x) => x !== 'calendar' || mod('vorlagen'));
/** 7.5: a shared vault has a chat as the last tab on the right. */
const rightTabsShared = (): RightTab[] => [...rightTabsBase(), 'chat'];

type GraphProps = { ws: Workspace; local: boolean; settings: GraphSettings; onSettings(s: GraphSettings): void; onOpen(p: string, newTab: boolean): void };
type PdfProps = { url: string; name: string; say(t: string): void };

/** The graph and the PDF viewer load on first use (their libraries are large). */
let GraphLazy: ComponentType<GraphProps> | null = null;
let PdfLazy: ComponentType<PdfProps> | null = null;
const loadGraph = async (): Promise<ComponentType<GraphProps>> => (GraphLazy ??= (await import('../graph/GraphView.js')).GraphView);
const loadPdf = async (): Promise<ComponentType<PdfProps>> => (PdfLazy ??= (await import('../pdf/PdfView.js')).PdfView);

function LazyGraph(p: GraphProps) {
  // Wrapped: useState calls a bare function as an initializer, which would render GraphView without props.
  const [C, setC] = useState<ComponentType<GraphProps> | null>(() => GraphLazy);
  useEffect(() => {
    if (!C) void loadGraph().then((c) => setC(() => c)).catch(() => undefined);
  }, []);
  return C ? <C {...p} /> : <p class="muted pad">{t('Lade …')}</p>;
}

function LazyPdf(p: PdfProps) {
  const [C, setC] = useState<ComponentType<PdfProps> | null>(() => PdfLazy);
  useEffect(() => {
    if (!C) void loadPdf().then((c) => setC(() => c)).catch(() => undefined);
  }, []);
  return C ? <C {...p} /> : <p class="muted pad">{t('Lade …')}</p>;
}

/** 7.4: the last agent ask of the top bar that was handled (module wide, so a new vault does not open it again). */
let agentHandled = 0;

/** 8.8.0: where the last touch began (one finger at a time), for closing a drawer with a swipe. */
let swipeFrom = { x: 0, y: 0 };
/**
 * 8.8.0 (phone test): a drawer closes with a swipe towards its own edge, the way it came in: clearly sideways (twice as
 * far as up or down, at least 60 px), so scrolling the list inside it never closes it. Also the menu of the top bar.
 */
export function swipeToClose(towards: 'left' | 'right', close: () => void) {
  return {
    onTouchStart: (e: TouchEvent): void => {
      const p = e.touches[0];
      // Two fingers (zoom) never count as a swipe.
      swipeFrom = p && e.touches.length === 1 ? { x: p.clientX, y: p.clientY } : { x: NaN, y: NaN };
    },
    onTouchEnd: (e: TouchEvent): void => {
      const p = e.changedTouches[0];
      // Not while a finger is still down or text is being selected (dragging a selection handle sideways).
      if (!p || e.touches.length > 0 || !(window.getSelection()?.isCollapsed ?? true)) return;
      const dx = p.clientX - swipeFrom.x;
      const dy = p.clientY - swipeFrom.y;
      if (Math.abs(dx) >= 60 && Math.abs(dx) > 2 * Math.abs(dy) && (towards === 'left' ? dx < 0 : dx > 0)) close();
    },
  };
}
/** 8.8.0: the same for the Notizen button of the top bar (back from the cockpit to the notes). */
let notesHandled = 0;
/** 8.8.0: the same for the logo (back to the start). */
let homeHandled = 0;
let graphHandled = 0;

/** 9.2.0: the help video place of a workspace tab. */
function helpSlotOf(tab: Tab | undefined): HelpSlot | null {
  // No tab open: the notes start page.
  if (!tab) return 'notizen';
  if (isNoteTab(tab)) return isPinnwandPath(tab.path) ? 'pinnwand' : 'notizen';
  if (tab.kind === 'graph' || tab.kind === 'local-graph') return 'graph';
  if (tab.kind === 'mail') return 'mail';
  if (tab.kind === 'probe-agent') return 'agent-einschalten';
  if (tab.kind === 'ext') return tab.path.startsWith('agenten-cockpit/') ? 'cockpit' : tab.path.startsWith('aufgaben/') ? 'aufgaben' : null;
  return null;
}

export function WorkspaceView({ ws, settings, onSettings, readOnly, say, appCommands, findCommands = [], vaults = [], intent = null, onIntentDone = () => undefined, onSwitchVault = () => undefined, agentAsk = 0, notesAsk = 0, homeAsk = 0, graphAsk = 0, onAgentAvailable = () => undefined, topLeft = null, topRight = null, onNarrow = () => undefined, probeAgent = false }: {
  ws: Workspace;
  settings: UserSettings;
  onSettings(s: UserSettings): void;
  readOnly: boolean;
  say: Say;
  appCommands: Command[];
  /** 8.6.0: single settings the search finds besides the commands (app/find.ts). */
  findCommands?: Command[];
  /** 6.6: the vaults (share and capture choose one), and what the app hands over (direct link, share, capture). */
  vaults?: VaultInfo[];
  intent?: FlowIntent | null;
  onIntentDone?(): void;
  onSwitchVault?(id: string, intent: FlowIntent): void;
  /** 7.4: the agent button of the top bar: a new number opens the Agenten-Cockpit; the bar learns whether it exists. */
  agentAsk?: number;
  /** 8.8.0: raised by the Notizen button: an extension view in front gives way to the last note (or the note list). */
  notesAsk?: number;
  /** 8.8.0: counts taps on the logo: on a phone the drawers close and the last note comes to the front. */
  homeAsk?: number;
  /** 9.1.0: leave the graph view for the last note (other tabs such as the cockpit stay in front). */
  graphAsk?: number;
  onAgentAvailable?(on: boolean): void;
  /** 7.4.2: menu/vault and the agent button of the app, shown at the ends of the tab bar (no top bar on a wide screen). */
  topLeft?: ComponentChildren;
  topRight?: ComponentChildren;
  onNarrow?(narrow: boolean): void;
  /** 9.1.13: a tester of a probe server (9.1.16: every account there, also in the app): the agent button opens the
   *  simulated agent (ProbeAgent.tsx, Agentic OS look first), never Claude. */
  probeAgent?: boolean;
}) {
  useWorkspace(ws);
  const prefs: VaultPrefs = prefsOf(settings, ws.source.vault.id);
  const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia('(max-width: 800px)').matches);
  useEffect(() => onNarrow(narrow), [narrow]);
  // 7.4.2: full screen for the active tab group (the Agenten-Cockpit above all): everything else of the page is hidden.
  // Only the same button ends it, never Esc: Claude Code needs Esc, and the browser's own full screen would end on it
  // (so that one stays with F11).
  const [full, setFull] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle('bsa-full', full);
    return () => document.documentElement.classList.remove('bsa-full');
  }, [full]);
  // The state of the frame lives on the workspace object, so a visit to another page (settings) keeps it.
  const kept = ws.ui as { left: Side; right: Side; ribbon: { hidden: string[]; show: boolean }; graph: GraphSettings } | null;
  const [left, setLeftSide] = useState<Side>(kept?.left ?? { ...DEFAULT_LEFT, open: narrow ? false : settings.leftOpen });
  const [right, setRightSide] = useState<Side>(kept?.right ?? { ...DEFAULT_RIGHT, open: narrow ? false : settings.rightOpen });
  const [ribbon, setRibbon] = useState<{ hidden: string[]; show: boolean }>(kept?.ribbon ?? { hidden: [], show: true });
  // 9.0.0: the ribbon with its names next to the symbols (for this page session).
  const [ribbonWide, setRibbonWide] = useState(false);
  const [graph, setGraph] = useState<GraphSettings>(kept?.graph ?? DEFAULT_GRAPH);
  ws.ui = { left, right, ribbon, graph };
  const [work, setWork] = useState<WorkState | null>(null);
  const [palette, setPalette] = useState<'switcher' | 'commands' | null>(null);
  const [pick, setPick] = useState<Pick>(null);
  const [merging, setMerging] = useState<{ from: string; into: string; at: 'end' | 'start' } | null>(null);
  // 7.1: a terminal link to another host waits for the person's yes (review 7.1, finding 2).
  const [linkAsk, setLinkAsk] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask>(null);
  /** 7.2: counts deleted Vorgänge, so the list loads again at once. */
  const [vgReload, setVgReload] = useState(0);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<ViewMode>(prefs.defaultMode);
  const [files, setFiles] = useState<FileInfo[]>([]);
  const editors = useRef(new Map<string, EditorHandle>());
  const saver = useMemo(() => new WorkStateSaver(ws.source.vault.id), [ws]);
  // 7.5: chat and presence of a shared vault (personal vaults have none); in memory only.
  const chat = useMemo(() => (ws.source.vault.kind === 'shared' && ws.source.live && mod('chat') ? new ChatModel(ws.source.vault.id) : null), [ws]);
  useEffect(() => {
    chat?.start();
    return () => chat?.close();
  }, [chat]);
  useChat(chat);
  // The saved layout is applied once per page load and vault (not again after a visit to the settings).
  const restored = useRef(ws.restored);
  const vaultWrite = !readOnly && (ws.source.vault.access === 'write' || ws.source.vault.access === 'admin' || [...ws.notes.values()].some((n) => n.write));
  const setLeft = (tab: LeftTab): void => setLeftSide((s) => ({ ...s, tab }));
  const setRight = (tab: RightTab): void => setRightSide((s) => ({ ...s, tab }));
  const setLeftOpen = (f: boolean | ((o: boolean) => boolean)): void => setLeftSide((s) => ({ ...s, open: typeof f === 'function' ? f(s.open) : f }));
  const setRightOpen = (f: boolean | ((o: boolean) => boolean)): void => setRightSide((s) => ({ ...s, open: typeof f === 'function' ? f(s.open) : f }));
  // 9.0.0 (design audit P3.7, F5): a link to a note that is not there names it and offers to create it.
  const [missing, setMissing] = useState<string | null>(null);
  const flows = useFlows({ ws, prefs: prefs.flows, newFolder: prefs.newNoteFolder, locale: settings.language === 'en' ? 'en' : 'de', canWrite: vaultWrite, say, editors: editors.current, vaults, intent, onIntentDone, onSwitchVault, onMissing: setMissing });
  const leftOpen = left.open;
  const rightOpen = right.open;
  // 6.9: the extensions running for this person in this vault (none in restricted mode).
  const [extHost, setExtHost] = useState<ExtHost | null>(null);
  const extVersion = useHost(extHost);
  useEffect(() => {
    const active = (): { path: string; text: string; selection: { from: number; to: number } } | null => {
      const p = ws.current;
      if (!p) return null;
      const ed = editors.current.get(p);
      const sel = ed?.view.state.selection.main;
      return { path: p, text: ed ? ed.text() : (ws.notes.get(p)?.content ?? ''), selection: sel ? { from: sel.from, to: sel.to } : { from: 0, to: 0 } };
    };
    const h = new ExtHost({
      vaultId: ws.source.vault.id,
      say,
      openNote: (p) => ws.open(p, false),
      active,
      applyChanges: (p, changes) => {
        const ed = editors.current.get(p);
        if (!ed || ed.view.state.readOnly) return false;
        ed.view.dispatch({ changes: changes.map((c) => ({ from: c.from, to: c.to, insert: c.insert })) });
        return true;
      },
      reveal: (line) => jumpTo(line, ws.current ?? undefined),
      theme: shownTheme,
      confirmLink: setLinkAsk,
    });
    ws.ext = h;
    setExtHost(h);
    void h.load();
    const tick = setInterval(() => h.setActive(), 700);
    // The settings page switched an extension on or off.
    const again = (): void => void h.load();
    window.addEventListener('bsa-ext-reload', again);
    return () => {
      window.removeEventListener('bsa-ext-reload', again);
      clearInterval(tick);
      h.destroy();
      if (ws.ext === h) ws.ext = null;
    };
  }, [ws]);

  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const m = matchMedia('(max-width: 800px)');
    const on = (): void => {
      setNarrow(m.matches);
      if (m.matches) {
        setLeftOpen(false);
        setRightOpen(false);
      }
    };
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    void ws.source.files().then(setFiles).catch(() => setFiles([]));
  }, [ws]);

  // The work state from the server (layout, bookmarks, …). Offline (app): defaults; nothing is kept in the browser.
  useEffect(() => {
    let live = true;
    void loadWorkState(ws.source.vault.id).then((w) => live && setWork(w)).catch(() => live && setWork({ layout: null, bookmarks: [], workspaces: [], homepage: null, recent: [], snippets: [] }));
    return () => {
      live = false;
      void saver.flush();
    };
  }, [ws]);

  // The sidebars of a wide screen; on a narrow one (drawers) they are not saved, so the phone does not close them on
  // the PC (Obsidian keeps a separate mobile layout for the same reason).
  const wide = useRef<{ left: Side; right: Side }>({ left: { ...DEFAULT_LEFT, open: settings.leftOpen }, right: { ...DEFAULT_RIGHT, open: settings.rightOpen } });
  if (!narrow) wide.current = { left, right };
  const layoutRest = (): Omit<Layout, 'split' | 'g' | 'groups'> => ({ left: wide.current.left, right: wide.current.right, ribbon, graph, sizes: [] });

  // Restore once the notes are there: the saved layout, then the homepage.
  useEffect(() => {
    if (restored.current || !work || !ws.loaded) return;
    restored.current = true;
    ws.restored = true;
    const l = work.layout;
    if (l) {
      wide.current = { left: l.left, right: l.right };
      setLeftSide(narrow ? { ...l.left, open: false } : l.left);
      setRightSide(narrow ? { ...l.right, open: false } : l.right);
      setRibbon(l.ribbon);
      setGraph(l.graph);
      // Tabs opened before the saved layout arrived win: the person already started working.
      if (ws.groups.every((g) => g.tabs.length === 0)) applyLayout(ws, l, work.recent);
      else ws.recent = [...new Set([...ws.recent, ...work.recent])].filter((p) => ws.notes.has(p)).slice(0, 50);
    } else if (work.recent.length) ws.recent = work.recent.filter((p) => ws.notes.has(p));
    openHome(work);
  }, [work, ws.loaded]);

  // Save the layout (and recent notes) on the server shortly after each change.
  const layoutVer = ws.layoutVersion;
  useEffect(() => {
    if (!restored.current) return;
    saver.save({ layout: writeLayout(currentLayout(ws, layoutRest())), recent: ws.recent.slice(0, 50).map((note) => ({ note })) });
  }, [layoutVer, left, right, ribbon, graph]);

  const saveWork = (part: Partial<WorkState>): void => {
    setWork((w) => (w ? { ...w, ...part } : w));
    const out: Record<string, unknown> = {};
    if (part.bookmarks) out.bookmarks = part.bookmarks;
    if (part.workspaces) out.workspaces = part.workspaces.map((x) => ({ name: x.name, layout: writeLayout(x.layout) }));
    if ('homepage' in part) out.homepage = part.homepage;
    if (part.snippets) out.snippets = part.snippets;
    saver.save(out);
  };

  // CSS snippets of this vault (only CSS; sanitised on the server and here again).
  useEffect(() => {
    const css = snippetCss(work?.snippets ?? []);
    let el = document.getElementById('bsa-snippets') as HTMLStyleElement | null;
    if (!css) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement('style');
      el.id = 'bsa-snippets';
      document.head.appendChild(el);
    }
    el.textContent = css;
  }, [work?.snippets]);
  useEffect(() => () => document.getElementById('bsa-snippets')?.remove(), []);

  // On a narrow screen the drawer closes as soon as a note opens.
  const openPath = ws.current;
  useEffect(() => {
    if (narrow) setLeftOpen(false);
  }, [openPath]);

  const saveLayout = (l: boolean, r: boolean): void => {
    if (narrow) return;
    onSettings({ ...settings, leftOpen: l, rightOpen: r });
  };

  const randomNote = (): void => {
    const all = [...ws.notes.keys()];
    if (!all.length) return say(t('Keine Notiz im Tresor.'));
    let p = all[Math.floor(Math.random() * all.length)] as string;
    if (p === ws.current && all.length > 1) p = all.find((x) => x !== ws.current) as string;
    ws.open(p);
  };

  function loadWorkspace(l: Layout): void {
    applyLayout(ws, l);
    if (!narrow) {
      setLeftSide(l.left);
      setRightSide(l.right);
    }
    setRibbon(l.ribbon);
    setGraph(l.graph);
  }

  function openHome(w: WorkState | null): void {
    const h = w?.homepage;
    if (!h) return;
    if (h.kind === 'workspace') {
      const saved = w.workspaces.find((x) => x.name === h.name);
      if (saved) loadWorkspace(saved.layout);
      return;
    }
    if (h.keep === 'close') ws.setLayout([], 0, ws.split);
    const newTab = h.keep === 'keep';
    if (h.kind === 'note' && ws.notes.has(h.note)) ws.open(h.note, newTab);
    else if (h.kind === 'graph') ws.openView('graph');
    else if (h.kind === 'random') randomNote();
  }

  const create = async (folder: string, raw: string, content = ''): Promise<string | null> => {
    const rel = notePathFromInput(raw);
    if (!rel) {
      say(t('Dieser Name geht nicht. Bitte Buchstaben verwenden, höchstens 300 Zeichen.'));
      return null;
    }
    const path = folder ? `${folder}/${rel}` : rel;
    if (ws.notes.has(path)) {
      ws.open(path);
      return path;
    }
    try {
      const r = await ws.source.save(path, content, null);
      if (!r.ok) {
        say(t('Diese Notiz gibt es schon.'));
        return null;
      }
      ws.put({ id: null, path, content, rev: r.rev, updatedAt: new Date().toISOString(), write: true });
      await ws.refresh();
      ws.open(path);
      if (narrow) setLeftOpen(false);
      if (r.queued) say(t('„{n}“ ist offline angelegt und wird übertragen, sobald der Server erreichbar ist.', { n: noteName(path) }));
      return path;
    } catch (e) {
      say(e instanceof ApiError && (e.status === 403 || e.status === 404) ? t('Hier darfst du keine Notiz anlegen.') : e instanceof ApiError && e.status === 402 ? t('Der Server lehnt das Schreiben ab (Lizenzsperre eines Servers vor Version 7.0). Bitte den Server aktualisieren.') : t('Die Notiz konnte nicht angelegt werden.'));
      return null;
    }
  };

  // 6.7: live views of bases, Dataview and Tasks blocks inside rendered notes.
  useEffect(() => {
    const off = registerBases(ws, say);
    return off;
  }, [ws]);

  /** A new `.base` file next to the open note (Obsidian: "Bases: Create new base"). */
  // 6.8: new views in the own format `.ansicht` (Obsidian's `.base` is only imported).
  const createBase = (): Promise<void> => createNew('ansicht', emptyAnsicht(t('Tabelle')), t('Die Ansicht konnte nicht angelegt werden.'));
  /** 6.8: a new, empty Pinnwand next to the open note. */
  const createPinnwand = (): Promise<void> => createNew('pinnwand', EMPTY_PINNWAND, t('Die Pinnwand konnte nicht angelegt werden.'));

  const createNew = async (ext: string, content: string, failed: string): Promise<void> => {
    const cur = ws.current;
    const folder = cur && cur.includes('/') ? cur.slice(0, cur.lastIndexOf('/')) : '';
    let path = '';
    for (let i = 0; i < 100; i++) {
      const name = `${t('Unbenannt')}${i ? ` ${i}` : ''}.${ext}`;
      const p = folder ? `${folder}/${name}` : name;
      if (!ws.notes.has(p)) {
        path = p;
        break;
      }
    }
    if (!path) return;
    try {
      const r = await ws.source.save(path, content, null);
      if (!r.ok) {
        say(t('Diese Datei gibt es schon.'));
        return;
      }
      ws.put({ id: null, path, content, rev: r.rev, updatedAt: new Date().toISOString(), write: true });
      await ws.refresh();
      ws.open(path);
    } catch {
      say(failed);
    }
  };

  // 8.2: a whole folder in one call; the rights rules of the folder go with it.
  const moveFolder = async (from: string, to: string): Promise<void> => {
    if (!to || to === from) return;
    try {
      const r = await ws.source.moveFolder(from, to);
      if (r === 'conflict') return say(t('„{n}“ gibt es dort schon.', { n: to }));
      await ws.refresh();
      const done = r.moved === 1 ? t('Ordner verschoben: 1 Notiz.') : t('Ordner verschoben: {m} Notizen.', { m: r.moved });
      say(r.failed.length ? t('{m} Notizen verschoben, {f} nicht (bitte noch einmal versuchen).', { m: r.moved, f: r.failed.length }) : done);
    } catch (e) {
      say(e instanceof ApiError && e.status === 599 ? t('Ordner lassen sich nur mit Verbindung zum Server umbenennen.') : e instanceof ApiError && (e.status === 403 || e.status === 404) ? t('Du darfst diesen Ordner nicht verschieben.') : t('Verschieben nicht möglich.'));
    }
  };

  const move = async (path: string, to: string): Promise<void> => {
    const n = ws.notes.get(path);
    if (!n || to === path) return;
    if (ws.notes.has(to)) return say(t('„{n}“ gibt es dort schon.', { n: noteName(to) }));
    try {
      const r = await ws.source.move(n, to);
      if (r === 'conflict') return say(t('Verschieben nicht möglich: Die Notiz wurde zwischenzeitlich geändert, oder es gibt das Ziel schon.'));
      ws.drop(path);
      await ws.refresh();
      ws.renamed(path, r.path);
      if (!ws.tabs.some((x) => x.path === r.path) && ws.current === null) ws.open(r.path);
      if (r.queued) say(t('„{n}“: offline umbenannt. Das geht an den Server, sobald er erreichbar ist; Links in anderen Notizen werden dann angepasst.', { n: noteName(r.path) }));
      else say(t('„{n}“: {u} mit Links angepasst{s}.', { n: noteName(r.path), u: r.updated === 1 ? t('eine Notiz') : t('{n} Notizen', { n: r.updated }), s: r.skipped ? t(', {k} ohne Schreibrecht nicht angepasst', { k: r.skipped }) : '' }));
    } catch (e) {
      say(e instanceof ApiError && (e.status === 403 || e.status === 404) ? t('Du darfst diese Notiz nicht verschieben.') : t('Verschieben nicht möglich.'));
    }
  };

  const jumpTo = (line: number, path?: string): void => {
    window.dispatchEvent(new CustomEvent('bsa-jump', { detail: path ? { line, path } : line }));
  };

  // Bookmarks.
  const bookmarks = work?.bookmarks ?? [];
  const sameBookmark = (a: Bookmark, b: Bookmark): boolean => JSON.stringify({ ...a, title: undefined }) === JSON.stringify({ ...b, title: undefined });
  const addBookmark = (b: Bookmark): void => {
    if (flatBookmarks(bookmarks).some((x) => sameBookmark(x, b))) return say(t('Das ist schon ein Lesezeichen.'));
    saveWork({ bookmarks: [...bookmarks, b] });
    say(t('Lesezeichen gesetzt.'));
  };
  const openBookmark = (b: Bookmark, newTab: boolean): void => {
    if (b.type === 'file') ws.open(b.note, newTab);
    else if (b.type === 'heading' || b.type === 'block') {
      ws.open(b.note, newTab);
      const m = ws.view.meta(b.note);
      const sub = b.sub.replace(/^#/, '');
      const line = sub.startsWith('^') ? m?.blocks.find((x) => x.id === sub.slice(1).toLowerCase())?.line : m?.headings.find((h) => h.text.toLowerCase() === sub.toLowerCase())?.line;
      if (line !== undefined) window.setTimeout(() => jumpTo(line, b.note), 80);
    } else if (b.type === 'search') {
      setQuery(b.query);
      setLeft('search');
      setLeftOpen(true);
    } else if (b.type === 'graph') ws.openView('graph');
    else if (b.type === 'folder') {
      setLeft('files');
      setLeftOpen(true);
    }
  };
  const bookmarkActive = (): void => {
    const tab = ws.activeTab;
    if (!tab) return;
    if (isNoteTab(tab)) setAsk({ kind: 'bookmark', item: { type: 'file', note: tab.path }, title: '' });
    else if (tab.kind === 'graph') addBookmark({ type: 'graph' });
    else say(t('Diese Ansicht lässt sich nicht als Lesezeichen setzen.'));
  };

  // Note composer.
  const mergeInto = async (from: string, into: string, at: 'end' | 'start'): Promise<void> => {
    const a = ws.notes.get(from);
    const b = ws.notes.get(into);
    if (!a?.id || !b?.id) return say(t('Zusammenführen geht nur mit Verbindung zum Server.'));
    try {
      const r = await api<{ updated: string[]; skipped: string[] }>('POST', `/v3/vaults/${ws.source.vault.id}/notes/${a.id}/merge`, { into: b.id, at });
      ws.drop(from);
      await ws.refresh();
      ws.open(into);
      say(t('„{a}“ ist in „{b}“ zusammengeführt; {n} Links angepasst{s}.', { a: noteName(from), b: noteName(into), n: r.updated.length, s: r.skipped.length ? t(', {k} ohne Schreibrecht nicht', { k: r.skipped.length }) : '' }));
    } catch (e) {
      await ws.refresh().catch(() => undefined);
      say(e instanceof ApiError && e.status === 409 ? t('„{a}“ oder „{b}“ wurde währenddessen geändert; es wurde nichts zusammengeführt.', { a: noteName(from), b: noteName(into) })
        : e instanceof ApiError && e.code === 'readers_differ' ? t('Zusammenführen nicht möglich: Die Zielnotiz lesen Personen, die die Quelle nicht lesen dürfen.')
          : e instanceof ApiError && e.status === 403 ? t('Zusammenführen nicht erlaubt (eine Notiz mit eigenen Leserechten bleibt für sich, oder dir fehlt das Schreibrecht).')
            : e instanceof ApiError && e.status === 404 ? t('Dafür fehlt dir das Schreibrecht.') : t('Zusammenführen nicht möglich.'));
    }
  };
  /**
   * Extract selection (6.5; since 6.6 on the server, review 6.5c R65C-3b): the server puts the text into the target with
   * the readers check of merge; only then the selection becomes a link in the live editor.
   */
  const extractTo = async (src: { path: string; from: number; to: number; text: string }, target: string | null, newName: string | null, at: 'end' | 'start'): Promise<void> => {
    const ed = editors.current.get(src.path);
    const from = ws.notes.get(src.path);
    if (!ed) return say(t('Bitte die Notiz zum Bearbeiten öffnen und Text markieren.'));
    if (!from?.id) return say(t('Auslagern geht nur mit Verbindung zum Server.'));
    let dest: string | null = null;
    const body: Record<string, unknown> = { text: src.text, at };
    if (target) {
      const d = ws.notes.get(target);
      if (!d?.id) return say(t('Auslagern geht nur mit Verbindung zum Server.'));
      body.into = d.id;
      dest = target;
    } else if (newName) {
      const rel = notePathFromInput(newName);
      if (!rel) return say(t('Dieser Name geht nicht. Bitte Buchstaben verwenden, höchstens 300 Zeichen.'));
      dest = dirOf(src.path) ? `${dirOf(src.path)}/${rel}` : rel;
      body.path = dest;
      body.content = composed(src.text, null, { fromTitle: noteName(src.path), newTitle: newName, date: new Date() });
    }
    if (!dest) return;
    try {
      await api('POST', `/v3/vaults/${ws.source.vault.id}/notes/${from.id}/extract`, body);
    } catch (e) {
      return say(e instanceof ApiError && e.code === 'readers_differ' ? t('Auslagern nicht möglich: Die Zielnotiz lesen Personen, die diese Notiz nicht lesen dürfen.')
        : e instanceof ApiError && e.code === 'not_in_source' ? t('Der markierte Text ist noch nicht gespeichert. Bitte einen Moment warten und erneut versuchen.')
          : e instanceof ApiError && e.status === 409 ? t('Die Zielnotiz ließ sich nicht ändern (es gibt sie schon, oder sie wurde gerade geändert).')
            : t('Die Zielnotiz ließ sich nicht ändern.'));
    }
    const now = ed.text();
    // The selection may have moved meanwhile (somebody typed): only when the text is still there.
    if (now.slice(src.from, src.to) !== src.text) return say(t('Der markierte Text hat sich geändert. In der Zielnotiz steht er trotzdem.'));
    ed.replace(extractedText(now, src.from, src.to, noteName(dest), 'link'));
    await ws.refresh();
    say(t('Ausgelagert nach „{n}“.', { n: noteName(dest) }));
  };

  const doExport = async (path: string, o: PdfExportOptions): Promise<void> => {
    const n = ws.notes.get(path);
    if (!n) return;
    const engine = await loadEngine();
    await exportPdf(engine.renderMarkdown(n.content, renderContext(ws, path, files)), noteName(path), o, engine.hydrate);
  };

  const openPdf = (url: string, name: string): void => {
    // 8.0.0: without the PDF viewer the browser opens the file itself.
    if (!mod('pdf')) {
      window.open(url, '_blank', 'noopener');
      return;
    }
    const hash = /([0-9a-f]{64})/.exec(url)?.[1];
    if (hash) ws.openView('pdf', { path: hash, title: name });
  };

  const noteMenu = (path: string): { label: string; run(): void }[] => [
    { label: t('Dateiwiederherstellung'), run: () => setAsk({ kind: 'recovery', path }) },
    { label: t('Lesezeichen setzen'), run: () => setAsk({ kind: 'bookmark', item: { type: 'file', note: path }, title: '' }) },
    ...(vaultWrite && ws.notes.get(path)?.write ? [{ label: t('Mit anderer Notiz zusammenführen …'), run: () => setPick({ kind: 'merge', path }) }] : []),
    { label: t('Als PDF exportieren'), run: () => setAsk({ kind: 'pdf-export', path }) },
    { label: t('Exportieren …'), run: () => setAsk({ kind: 'export', what: { kind: 'note', path } }) },
    { label: t('Verknüpfte Ansicht: Lokaler Graph'), run: () => ws.openView('local-graph', { newGroup: !narrow }) },
    { label: t('Verknüpfte Ansicht: Gliederung'), run: () => ws.openView('outline', { newGroup: !narrow }) },
    { label: t('Verknüpfte Ansicht: Rückverweise'), run: () => ws.openView('backlinks', { newGroup: !narrow }) },
    ...(ws.groups.length < MAX_GROUPS ? [{ label: t('Rechts teilen'), run: () => void ws.splitActive('row') }, { label: t('Unten teilen'), run: () => void ws.splitActive('col') }] : []),
  ];

  // Slash commands (6.6): the same commands as the palette, those that may run now.
  const commandsRef = useRef<Command[]>([]);
  const actions: NoteActions = {
    say,
    slash: {
      list: () => commandsRef.current.filter((c) => !c.when || c.when()).map((c) => ({ id: c.id, name: c.name })),
      run: (id) => commandsRef.current.find((c) => c.id === id)?.run(),
    },
    openLink: (link, from, newTab) => {
      const w = splitWiki(link);
      const target = w.target === '' ? from : ws.view.resolve(w.target, from);
      if (target) {
        ws.open(target, newTab);
        if (w.subpath) {
          const m = ws.view.meta(target);
          const head = w.subpath.replace(/^#/, '').split('#').pop() ?? '';
          const line = head.startsWith('^') ? m?.blocks.find((b) => b.id === head.slice(1).toLowerCase())?.line : m?.headings.find((h) => h.text.toLowerCase() === head.toLowerCase())?.line;
          if (line !== undefined) window.setTimeout(() => jumpTo(line, target), 50);
        }
        return;
      }
      // A link to a PDF of this vault opens the viewer (6.5).
      if (/\.pdf$/i.test(w.target)) {
        const f = files.find((x) => x.name.toLowerCase() === (w.target.split('/').pop() ?? '').toLowerCase());
        if (f) return openPdf(ws.source.fileUrl(f.hash), f.name);
      }
      if (!vaultWrite) return say(t('„{n}“ gibt es nicht (oder du siehst sie nicht).', { n: w.target }));
      // Like Obsidian: a click on a link to a missing note creates it.
      const folder = w.target.includes('/') ? '' : prefs.newNoteFolder;
      void create(folder, w.target);
    },
    openTag: (tag) => {
      setQuery(`tag:#${tag}`);
      setLeft('search');
      setLeftOpen(true);
    },
    rename: (path) => setAsk({ kind: 'rename', path }),
    createNote: vaultWrite ? (path) => void create(dirOf(path), noteName(path)) : undefined,
    more: noteMenu,
    openPdf,
    editorReady: (path, h) => {
      if (h) editors.current.set(path, h);
      else editors.current.delete(path);
    },
  };

  // 7.1: reading aloud with a voice on the device (selection, else the whole note).
  const sayRef = useRef(say);
  sayRef.current = say;
  const reader = useMemo(() => new Reader((x) => sayRef.current(x)), []);
  useEffect(() => () => reader.stop(), [reader]);
  const readAloud = (): void => {
    const path = ws.current;
    if (!path) return say(t('Bitte zuerst eine Notiz öffnen.'));
    const ed = editors.current.get(path);
    const sel = ed?.view.state.selection.main;
    const picked = sel && !sel.empty ? ed.view.state.sliceDoc(sel.from, sel.to) : (typeof getSelection === 'function' ? String(getSelection() ?? '') : '');
    void reader.read(picked.trim() ? picked : ed ? ed.text() : (ws.notes.get(path)?.content ?? ''));
  };

  const extractSelection = (): void => {
    const path = ws.current;
    const ed = path ? editors.current.get(path) : undefined;
    if (!path || !ed) return say(t('Bitte die Notiz zum Bearbeiten öffnen und Text markieren.'));
    const sel = ed.view.state.selection.main;
    if (sel.empty) return say(t('Bitte zuerst Text markieren.'));
    setPick({ kind: 'extract', path, from: sel.from, to: sel.to, text: ed.view.state.sliceDoc(sel.from, sel.to) });
  };

  const cockpitView = extHost?.views('tab').find((v) => v.extId === 'agenten-cockpit' && v.id === 'cockpit');
  // 9.0.0 (design audit P2.7): one set of SVG symbols (Lucide) instead of characters of different fonts.
  const ribbonAll: { id: string; label: string; icon: IconName; module?: ModuleId; run(): void }[] = [
    { id: 'switcher', label: t('Schnellwechsler'), icon: 'search', run: () => setPalette('switcher') },
    { module: 'graph', id: 'graph', label: t('Graph öffnen'), icon: 'graph', run: () => ws.openView('graph') },
    { module: 'mail', id: 'mail', label: t('E-Mail öffnen'), icon: 'mail', run: () => ws.openView('mail') },
    { module: 'graph', id: 'local-graph', label: t('Lokalen Graph öffnen'), icon: 'link', run: () => ws.openView('local-graph', { newGroup: !narrow }) },
    { id: 'random', label: t('Zufällige Notiz'), icon: 'shuffle', run: randomNote },
    { id: 'home', label: t('Startseite öffnen'), icon: 'home', run: () => (work?.homepage ? openHome(work) : setAsk({ kind: 'homepage' })) },
    { id: 'bookmarks', label: t('Lesezeichen'), icon: 'bookmark', run: () => { setLeft('bookmarks'); setLeftOpen(true); } },
    { id: 'recent', label: t('Zuletzt geöffnet'), icon: 'clock', run: () => { setLeft('recent'); setLeftOpen(true); } },
    { id: 'workspaces', label: t('Arbeitsbereiche'), icon: 'grid', run: () => setAsk({ kind: 'workspaces' }) },
    { id: 'palette', label: t('Befehle'), icon: 'list', run: () => setPalette('commands') },
    { module: 'vorlagen', id: 'daily', label: t('Tagesnotiz von heute öffnen'), icon: 'calendar-day', run: () => void flows.openPeriodic(new Date(), 'daily') },
    { module: 'vorlagen', id: 'calendar', label: t('Kalender'), icon: 'calendar', run: () => { setRight('calendar'); setRightOpen(true); } },
    { module: 'vorlagen', id: 'capture', label: t('Schnell erfassen'), icon: 'pen', run: () => flows.commands.find((c) => c.id === 'quick-capture')?.run() },
    // 9.1.0: text recognition from a photo (with the Agenten-Cockpit).
    { module: 'cockpit', id: 'texterkennung', label: t('Text aus Foto'), icon: 'camera', run: () => flows.commands.find((c) => c.id === 'texterkennung')?.run() },
    { module: 'helfer', id: 'read-aloud', label: t('Vorlesen'), icon: 'volume', run: () => (reader.speaking ? reader.stop() : readAloud()) },
    // 7.4: the agent (Agenten-Cockpit) moved to the top bar.
  ];
  const ribbonItems = ribbonAll.filter((r) => mod(r.module));
  // 9.0.0 (app audit P2.8): the app has neither Strg nor ⌘: no key hints there.
  const inApp = nativeBridge() !== undefined;
  const keyHint = (id: string): string => (inApp || !hotkeys[id] ? '' : ` (${hotkeyLabel(hotkeys[id] ?? '')})`);
  // The agent behind the agent button: the Agenten-Cockpit, or (9.1.13) the simulated agent for a probe server's tester.
  const agentTab: { kind: 'ext' | 'probe-agent'; path: string; title: string } | undefined = probeAgent
    ? { kind: 'probe-agent', path: '', title: t('Agent') }
    : cockpitView ? { kind: 'ext', path: `${cockpitView.extId}/${cockpitView.id}`, title: cockpitView.title } : undefined;
  useEffect(() => onAgentAvailable(agentTab !== undefined), [agentTab !== undefined]);
  // An ask is handled once, as soon as the agent is there (the cockpit loads a moment after the work area).
  useEffect(() => {
    if (agentAsk > agentHandled && agentTab) {
      agentHandled = agentAsk;
      ws.openView(agentTab.kind, { path: agentTab.path, title: agentTab.title });
    }
  }, [agentAsk, agentTab !== undefined]);
  /** 8.8.0: on a phone the tab row hides while the agent is in front (more room for the terminal). */
  const agentInFront = (g: { tabs: Tab[]; active: number }): boolean => {
    const tab = g.tabs[g.active];
    return !!agentTab && tab?.kind === agentTab.kind && tab.path === agentTab.path;
  };
  const agentFront = !!ws.groups[ws.g] && agentInFront(ws.groups[ws.g]!);
  const rowHidden = narrow && agentFront;
  // A keyboard or screen reader in the tab row when it hides does not fall back to the top of the page.
  useEffect(() => {
    if (rowHidden && document.activeElement?.closest('.tabs-open')) document.querySelector<HTMLButtonElement>('.group.on .tabbar button.icon')?.focus();
  }, [rowHidden]);
  // 9.1.13 (owner, 18.12.2026): with the agent in front both side bars fold in by themselves (only the narrow ribbon
  // stays, from which they open again), so the agent gets the whole middle; leaving the agent brings them back as they
  // were. Not saved as the person's layout; a side may be opened by hand while the agent is in front.
  const beforeAgent = useRef<{ left: boolean; right: boolean } | null>(null);
  useEffect(() => {
    if (narrow) return;
    if (agentFront && !beforeAgent.current) {
      beforeAgent.current = { left: leftOpen, right: rightOpen };
      setLeftOpen(false);
      setRightOpen(false);
    } else if (!agentFront && beforeAgent.current) {
      const was = beforeAgent.current;
      beforeAgent.current = null;
      setLeftOpen(was.left);
      setRightOpen(was.right);
    }
  }, [agentFront, narrow]);
  useEffect(() => {
    if (notesAsk <= notesHandled) return;
    notesHandled = notesAsk;
    const g = ws.groups[ws.g];
    if (!g || isNoteTab(g.tabs[g.active])) return;
    const last = g.tabs.map((x) => isNoteTab(x)).lastIndexOf(true);
    if (last >= 0) ws.selectTab(last, ws.g);
    else {
      setLeft('files');
      setLeftOpen(true);
    }
  }, [notesAsk]);
  const leaveGraph = (): void => {
    const g = ws.groups[ws.g];
    const tab = g?.tabs[g.active];
    if (!g || (tab?.kind !== 'graph' && tab?.kind !== 'local-graph')) return;
    const lastNote = g.tabs.map((x) => isNoteTab(x)).lastIndexOf(true);
    if (lastNote >= 0) ws.selectTab(lastNote, ws.g);
  };
  useEffect(() => {
    if (graphAsk <= graphHandled) return;
    graphHandled = graphAsk;
    leaveGraph();
  }, [graphAsk]);
  useEffect(() => {
    if (homeAsk <= homeHandled) return;
    homeHandled = homeAsk;
    const g = ws.groups[ws.g];
    // A wide screen keeps its layout, but (9.1.0, owner's decision) the logo leads out of the graph view to the last note.
    if (!narrow) {
      leaveGraph();
      return;
    }
    // On a phone drawers cover the note and the cockpit hides the tab row.
    setLeftOpen(false);
    setRightOpen(false);
    if (!g || isNoteTab(g.tabs[g.active])) return;
    const last = g.tabs.map((x) => isNoteTab(x)).lastIndexOf(true);
    if (last >= 0) ws.selectTab(last, ws.g);
  }, [homeAsk]);

  const commands: Command[] = useMemo(() => ([
    { id: 'switcher', name: t('Schnellwechsler: Notiz öffnen'), run: () => setPalette('switcher') },
    { id: 'palette', name: t('Befehle anzeigen'), run: () => setPalette('commands') },
    { id: 'new-note', name: t('Neue Notiz'), run: () => setAsk({ kind: 'new-note', folder: prefs.newNoteFolder }), when: () => vaultWrite },
    { id: 'new-folder', name: t('Neuer Ordner'), run: () => setAsk({ kind: 'new-folder', folder: '' }), when: () => vaultWrite },
    { module: 'ansichten', id: 'new-ansicht', name: t('Neue Ansicht erstellen'), run: () => void createBase(), when: () => vaultWrite },
    { module: 'pinnwand', id: 'new-pinnwand', name: t('Neue Pinnwand erstellen'), run: () => void createPinnwand(), when: () => vaultWrite },
    { module: 'aufgaben', id: 'tasks', name: t('Alle Aufgaben zeigen'), run: () => { setLeft('tasks'); setLeftOpen(true); } },
    { id: 'toggle-mode', name: t('Lesen und Bearbeiten umschalten'), run: () => setMode((m) => (m === 'read' ? prefs.defaultMode === 'read' ? 'live' : prefs.defaultMode : 'read')), when: () => ws.current !== null },
    { id: 'source-mode', name: t('Quelltext und Live-Vorschau umschalten'), run: () => setMode((m) => (m === 'source' ? 'live' : 'source')), when: () => ws.current !== null },
    { id: 'back', name: t('Zurück'), run: () => ws.goBack(), when: () => ws.canBack() },
    { id: 'forward', name: t('Vorwärts'), run: () => ws.goForward(), when: () => ws.canForward() },
    { id: 'search', name: t('In allen Notizen suchen'), run: () => { setLeft('search'); setLeftOpen(true); window.setTimeout(() => document.querySelector<HTMLInputElement>('[data-search]')?.focus(), 30); } },
    { id: 'rename', name: t('Notiz umbenennen'), run: () => { const c = ws.current; if (c) setAsk({ kind: 'rename', path: c }); }, when: () => ws.current !== null && vaultWrite && ws.source.canMove },
    { id: 'close-tab', name: t('Tab schließen'), run: () => ws.closeTab(ws.active), when: () => ws.active >= 0 },
    { id: 'toggle-left', name: t('Linke Seitenleiste ein/aus'), run: () => setLeftOpen((o) => { saveLayout(!o, rightOpen); return !o; }) },
    { id: 'toggle-full', name: t('Vollbild ein/aus'), run: () => setFull((f) => !f) },
    { id: 'toggle-right', name: t('Rechte Seitenleiste ein/aus'), run: () => setRightOpen((o) => { saveLayout(leftOpen, !o); return !o; }) },
    { id: 'outline', name: t('Gliederung zeigen'), run: () => { setRight('outline'); setRightOpen(true); } },
    { id: 'backlinks', name: t('Rückverweise zeigen'), run: () => { setRight('links'); setRightOpen(true); } },
    { id: 'outgoing', name: t('Ausgehende Links zeigen'), run: () => { setRight('outgoing'); setRightOpen(true); } },
    { id: 'tags', name: t('Tags zeigen'), run: () => { setLeft('tags'); setLeftOpen(true); } },
    // 6.5
    { module: 'graph', id: 'graph', name: t('Graph öffnen'), run: () => ws.openView('graph') },
    { module: 'mail', id: 'mail', name: t('E-Mail öffnen'), run: () => ws.openView('mail') },
    { module: 'graph', id: 'local-graph', name: t('Lokalen Graph öffnen'), run: () => ws.openView('local-graph', { newGroup: !narrow }) },
    { id: 'random-note', name: t('Zufällige Notiz öffnen'), run: randomNote },
    { id: 'bookmark', name: t('Lesezeichen setzen'), run: bookmarkActive, when: () => ws.activeTab !== null },
    { id: 'bookmarks', name: t('Lesezeichen zeigen'), run: () => { setLeft('bookmarks'); setLeftOpen(true); } },
    { id: 'recent-files', name: t('Zuletzt geöffnete Notizen zeigen'), run: () => { setLeft('recent'); setLeftOpen(true); } },
    { id: 'workspaces', name: t('Arbeitsbereiche verwalten'), run: () => setAsk({ kind: 'workspaces' }) },
    { id: 'homepage', name: t('Startseite öffnen'), run: () => openHome(work), when: () => !!work?.homepage },
    { id: 'homepage-set', name: t('Startseite festlegen'), run: () => setAsk({ kind: 'homepage' }) },
    { id: 'recovery', name: t('Dateiwiederherstellung'), run: () => setAsk({ kind: 'recovery', path: ws.current }) },
    { id: 'merge', name: t('Notizen zusammenführen: aktuelle Notiz mit einer anderen'), run: () => { const c = ws.current; if (c) setPick({ kind: 'merge', path: c }); }, when: () => ws.current !== null && vaultWrite },
    { id: 'extract', name: t('Auswahl in eine andere Notiz auslagern'), run: extractSelection, when: () => ws.current !== null && vaultWrite },
    { id: 'export-pdf', name: t('Als PDF exportieren'), run: () => { const c = ws.current; if (c) setAsk({ kind: 'pdf-export', path: c }); }, when: () => ws.current !== null },
    // 6.8: exports of the note, its folder and the vault.
    { module: 'umzug', id: 'export-note', name: t('Notiz exportieren …'), run: () => { const c = ws.current; if (c) setAsk({ kind: 'export', what: { kind: 'note', path: c } }); }, when: () => ws.current !== null },
    { module: 'umzug', id: 'export-folder', name: t('Ordner exportieren …'), run: () => { const c = ws.current; const d = c ? dirOf(c) : ''; setAsk({ kind: 'export', what: d ? { kind: 'folder', path: d } : { kind: 'vault' } }); }, when: () => ws.current !== null },
    { module: 'umzug', id: 'export-vault', name: t('Tresor exportieren …'), run: () => setAsk({ kind: 'export', what: { kind: 'vault' } }) },
    { id: 'split-right', name: t('Rechts teilen'), run: () => void ws.splitActive('row'), when: () => ws.groups.length < MAX_GROUPS && ws.activeTab !== null },
    { id: 'split-down', name: t('Unten teilen'), run: () => void ws.splitActive('col'), when: () => ws.groups.length < MAX_GROUPS && ws.activeTab !== null },
    { id: 'pin-tab', name: t('Tab anheften oder lösen'), run: () => ws.togglePin(), when: () => ws.activeTab !== null },
    { id: 'reopen-tab', name: t('Geschlossenen Tab wieder öffnen'), run: () => void ws.reopenClosed() },
    { id: 'next-tab', name: t('Nächster Tab'), run: () => ws.selectTab((ws.active + 1) % Math.max(1, ws.tabs.length)), when: () => ws.tabs.length > 1 },
    { id: 'prev-tab', name: t('Voriger Tab'), run: () => ws.selectTab((ws.active - 1 + ws.tabs.length) % Math.max(1, ws.tabs.length)), when: () => ws.tabs.length > 1 },
    { id: 'stack-tabs', name: t('Tabs stapeln ein/aus'), run: () => ws.toggleStacked() },
    { id: 'snippets', name: t('CSS-Snippets verwalten'), run: () => setAsk({ kind: 'snippets' }) },
    { id: 'ribbon', name: t('Werkzeugleiste anpassen'), run: () => setAsk({ kind: 'ribbon' }) },
    // 6.6
    { module: 'vorlagen', id: 'calendar', name: t('Kalender zeigen'), run: () => { setRight('calendar'); setRightOpen(true); } },
    ...(chat ? [{ id: 'chat', name: t('Chat des Tresors zeigen'), run: () => { setRight('chat'); setRightOpen(true); } }] : []),
    // 7.1
    { module: 'helfer', id: 'read-aloud', name: t('Vorlesen (Auswahl oder ganze Notiz)'), run: readAloud, when: () => ws.current !== null },
    { module: 'helfer', id: 'read-aloud-stop', name: t('Vorlesen stoppen'), run: () => reader.stop() },
    ...flows.commands,
    ...appCommands,
    // 6.9: commands of extensions and their views in a tab.
    ...(extHost ? extHost.commands().map((c) => ({ id: c.id, name: c.name, run: () => c.run() })) : []),
    ...(extHost ? extHost.views('tab').map((v) => ({ id: `ext-view:${v.extId}:${v.id}`, name: `${t('Ansicht öffnen')}: ${v.title}`, run: () => ws.openView('ext', { path: `${v.extId}/${v.id}`, title: v.title }) })) : []),
  ] as Command[]).filter((c) => mod(c.module)), [ws, prefs, vaultWrite, appCommands, leftOpen, rightOpen, settings, work, narrow, files, flows.commands, extHost, extVersion, chat]);

  commandsRef.current = commands;
  const hotkeys = effectiveHotkeys(settings.hotkeys);
  // 8.6.0: one search for everything: functions and single settings that fit the words, shown above the notes.
  // The names and words are folded once per list and language; the matches of the search pane once per query.
  const fnIndex = useMemo(() => findIndex([...commands.filter((c) => c.id !== 'switcher' && c.id !== 'palette'), ...findCommands]), [commands, findCommands, settings.language]);
  const settingsIndex = useMemo(() => findIndex(findCommands), [findCommands, settings.language]);
  const queryMatches = useMemo(() => findMatches(query, fnIndex), [fnIndex, query]);
  const functionsFor = (q: string): Command[] => pickFunctions(findMatches(q, fnIndex));
  const runFunction = (id: string): void => [...commands, ...findCommands].find((c) => c.id === id)?.run();

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const h = eventHotkey(e);
      if (!h) return;
      const id = Object.entries(hotkeys).find(([, v]) => v === h)?.[0];
      if (!id) return;
      const c = commands.find((x) => x.id === id);
      if (!c || (c.when && !c.when())) return;
      // Typing in a field: only hotkeys with Ctrl/Cmd or Alt (and F-keys) count, plain letters belong to the field.
      const el = e.target as HTMLElement | null;
      const typing = el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      if (typing && !/^(Mod|Alt)\+|^F\d/.test(h)) return;
      if (document.querySelector('.overlay') && id !== 'palette' && id !== 'switcher') return;
      e.preventDefault();
      e.stopPropagation();
      c.run();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [commands, hotkeys]);

  // 7.4.2 (UI review): on a narrow screen an open sidebar drawer takes the focus, the notes behind it are inert (not
  // reachable by Tab or a screen reader) until it closes, and Esc closes it, like the scrim and the back key do.
  useEffect(() => {
    const main = document.getElementById('main');
    const open = narrow && (leftOpen || rightOpen);
    if (!open) return;
    // Counter-check 7.4.2: closing gives the focus back to where it was (the button that opened the drawer).
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    main?.setAttribute('inert', '');
    document.querySelector<HTMLElement>('aside.side.drawer [role="tab"][aria-selected="true"], aside.side.drawer button')?.focus();
    return () => {
      main?.removeAttribute('inert');
      if (before?.isConnected) window.setTimeout(() => before.focus(), 0);
    };
  }, [narrow, leftOpen, rightOpen]);
  useEffect(() => {
    if (!narrow || !(leftOpen || rightOpen)) return;
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.querySelector('.overlay')) return;
      setLeftOpen(false);
      setRightOpen(false);
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [narrow, leftOpen, rightOpen]);

  // The Android back key (steps in back.ts).
  useEffect(() => {
    const back = (): boolean => {
      const step = backStep({ dialog: !!(palette || ask || pick || merging), narrow, leftOpen, rightOpen, listShown: left.tab === 'files', canBack: ws.canBack() });
      if (step === 'close-dialog') {
        setPalette(null);
        setAsk(null);
        setPick(null);
        setMerging(null);
      } else if (step === 'close-drawer') {
        setLeftOpen(false);
        setRightOpen(false);
      } else if (step === 'history') ws.goBack();
      else if (step === 'show-list') {
        setLeft('files');
        setLeftOpen(true);
      }
      return step !== 'exit';
    };
    window.__bsaBack = back;
    return () => {
      if (window.__bsaBack === back) window.__bsaBack = undefined;
    };
  }, [palette, ask, pick, merging, narrow, leftOpen, rightOpen, left.tab]);

  const leftTabLabel: Record<LeftTab, string> = { files: t('Dateien'), search: t('Suche'), tags: t('Tags'), bookmarks: t('Lesezeichen'), recent: t('Zuletzt'), tasks: t('Aufgaben') };
  const unread = chat?.unread ?? 0;
  const rightTabLabel: Record<RightTab, string> = { links: t('Links'), outgoing: t('Ausgehend'), outline: t('Gliederung'), calendar: t('Kalender'), chat: unread > 0 ? t('Chat ({n} neu)', { n: unread }) : t('Chat') };
  const rightTabs = chat ? rightTabsShared() : rightTabsBase();
  const LEFT = leftTabs();
  const leftTab: LeftTab = (LEFT as SideTab[]).includes(left.tab) ? (left.tab as LeftTab) : 'files';
  const rightTab: RightTab = (rightTabs as SideTab[]).includes(right.tab) ? (right.tab as RightTab) : 'links';
  const chatOnScreen = rightOpen && rightTab === 'chat';
  const openMissing = (x: string): void => {
    const c = ws.current ?? ws.focused;
    if (c) actions.openLink(x, c, false);
  };
  const leftPane = (
    <aside class={`side left ${narrow ? 'drawer' : ''}`} aria-label={t('Linke Seitenleiste')} {...(narrow ? swipeToClose('left', () => setLeftOpen(false)) : {})} style={narrow ? undefined : { width: `${left.width}px` }}>
      {/* 7.2: the sidebar is split: its tabs above, the short list of Vorgänge below (share kept with the layout). */}
      <SplitPane split={left.split ?? DEFAULT_SPLIT} onSplit={(x) => setLeftSide((s) => ({ ...s, split: x }))} bottom={!mod('cockpit') ? null :
        <VorgaengePane reload={vgReload} current={ws.activeTab?.kind === 'vorgang' ? ws.activeTab.path : null} onOpen={(v) => {
          ws.openView('vorgang', { path: v.id, title: v.titel || t('Vorgang') });
          if (narrow) setLeftOpen(false);
        }} />
      } top={<>
      <Tabs<LeftTab> label={t('Linke Seitenleiste')} tabs={LEFT.map((id) => ({ id, label: leftTabLabel[id] }))} value={leftTab} onChange={setLeft} />
      {leftTab === 'files' && <FileExplorer ws={ws} canWrite={vaultWrite} onNewNote={(f) => setAsk({ kind: 'new-note', folder: f })} onNewFolder={(f) => setAsk({ kind: 'new-folder', folder: f })} onRename={(p) => setAsk({ kind: 'rename', path: p })} onRenameFolder={ws.source.canMove ? (p) => setAsk({ kind: 'rename-folder', path: p }) : undefined} onExport={(folder) => setAsk({ kind: 'export', what: folder ? { kind: 'folder', path: folder } : { kind: 'vault' } })} onMove={(p, folder) => void move(p, folder ? `${folder}/${p.split('/').pop() ?? p}` : (p.split('/').pop() ?? p))} />}
      {leftTab === 'search' && <SearchPane ws={ws} query={query} onQuery={setQuery} functions={pickFunctions(queryMatches)} onFunction={(id) => { if (narrow) setLeftOpen(false); runFunction(id); }} onBookmark={(q) => setAsk({ kind: 'bookmark', item: { type: 'search', query: q }, title: '' })} />}
      {leftTab === 'tags' && <TagsPane ws={ws} canRename={vaultWrite && ws.source.live} onRename={(tag) => setAsk({ kind: 'tag', tag })} />}
      {leftTab === 'bookmarks' && <BookmarksPane ws={ws} list={bookmarks} onChange={(l) => saveWork({ bookmarks: l })} onOpen={openBookmark} />}
      {leftTab === 'recent' && <RecentPane ws={ws} />}
      {leftTab === 'tasks' && <TasksPane ws={ws} say={say} />}
      </>} />
    </aside>
  );
  const rightPane = (
    <aside class={`side right ${narrow ? 'drawer' : ''}`} aria-label={t('Rechte Seitenleiste')} {...(narrow ? swipeToClose('right', () => setRightOpen(false)) : {})} style={narrow ? undefined : { width: `${right.width}px` }}>
      <Tabs<RightTab> label={t('Rechte Seitenleiste')} tabs={rightTabs.map((id) => ({ id, label: rightTabLabel[id] }))} value={rightTab} onChange={setRight} />
      {rightTab === 'links' && <LinksPane ws={ws} onOpenMissing={openMissing} />}
      {rightTab === 'outgoing' && <OutgoingPane ws={ws} canWrite={vaultWrite} say={say} onOpenMissing={openMissing} />}
      {rightTab === 'calendar' && <CalendarPane ws={ws} prefs={prefs.flows} locale={settings.language === 'en' ? 'en' : 'de'} onDay={flows.openDay} />}
      {rightTab === 'chat' && chat && <ChatPane chat={chat} ws={ws} />}
      {rightTab === 'outline' && <OutlinePane ws={ws} onJump={(line, p) => jumpTo(line, p)} onBookmark={(p, h) => addBookmark({ type: 'heading', note: p, sub: `#${h}` })} />}
      <ExtSidebar host={extHost} />
    </aside>
  );

  const groupBody = (tab: Tab | undefined, gi: number) => {
    if (!tab) {
      return gi === 0 ? (
        <div class="welcome">
          <h2>{ws.source.vault.name}</h2>
          {/* 9.0.0 (design audit F8, app audit P2.8, P3.2): the way to a note that is really on screen; no Strg in the
              app; while the first sync runs no "0 Notizen". */}
          {!ws.loaded ? <Loading text={t('Notizen werden geholt …')} /> : <p class="muted">{t(ws.notes.size === 1 ? '{n} Notiz.' : '{n} Notizen.', { n: ws.notes.size.toLocaleString(settings.language === 'en' ? 'en' : 'de') })} {inApp
            ? t('Öffne eine Notiz über das Ordnersymbol oder die Suche.')
            : t('Öffne eine Notiz in der Dateiliste links, mit dem Schnellwechsler ({a}) oder über die Befehle ({b}).', { a: hotkeyLabel(hotkeys.switcher ?? ''), b: hotkeyLabel(hotkeys.palette ?? '') })}</p>}
          {vaultWrite && <button class="primary" onClick={() => setAsk({ kind: 'new-note', folder: prefs.newNoteFolder })}>+ {t('Neue Notiz')}</button>}
          {!vaultWrite && <p class="muted">{t('Du kannst in diesem Tresor nur lesen.')}</p>}
        </div>
      ) : <p class="muted pad">{t('Leere Tab-Gruppe.')}</p>;
    }
    if (isNoteTab(tab)) return <NoteView key={`${gi}:${tab.path}`} ws={ws} path={tab.path} prefs={prefs} readOnly={readOnly} files={files} actions={actions} mode={mode} onMode={setMode} />;
    // 8.0.0: a saved tab of a module that is off now says so (and can be closed) instead of failing.
    if (!mod(moduleOfKind(tab.kind))) return <p class="muted pad">{t(MODULE_OFF)}</p>;
    if (tab.kind === 'graph' || tab.kind === 'local-graph') {
      const local = tab.kind === 'local-graph';
      return <LazyGraph key={`${gi}:${tab.kind}`} ws={ws} local={local} settings={graph} onSettings={setGraph} onOpen={(p, newTab) => {
        // From a local graph (a linked view) the note opens in the group that holds notes.
        if (local) {
          const other = ws.groups.findIndex((g, i) => i !== gi && g.tabs.some((x) => isNoteTab(x)));
          if (other >= 0) ws.focusGroup(other);
          ws.open(p, false);
        } else ws.open(p, newTab);
      }} />;
    }
    if (tab.kind === 'pdf') return <LazyPdf key={`${gi}:${tab.path}`} url={ws.source.fileUrl(tab.path)} name={tab.title ?? 'PDF'} say={say} />;
    if (tab.kind === 'outline') return <OutlinePane ws={ws} onJump={(line, p) => jumpTo(line, p)} />;
    if (tab.kind === 'vorgang') return <VorgangView key={`${gi}:${tab.path}`} id={tab.path} onDeleted={() => {
      const g = ws.groups[gi];
      const i = g ? g.tabs.findIndex((x) => x.kind === 'vorgang' && x.path === tab.path) : -1;
      if (i >= 0) ws.closeTab(i, gi);
      setVgReload((n) => n + 1);
    }} />;
    if (tab.kind === 'mail') return <MailView key={`${gi}:mail`} vaultId={ws.source.vault.id} say={say} onNote={(p) => ws.open(p, true)} />;
    if (tab.kind === 'probe-agent') return probeAgent ? <ProbeAgentView key={`${gi}:probe-agent`} ws={ws} onOpen={(p) => ws.open(p, true)} /> : <p class="muted pad">{t('Erweiterung nicht aktiv.')}</p>;
    if (tab.kind === 'ext') {
      const [extId = '', view = ''] = tab.path.split('/');
      return extHost?.has(extId) ? <ExtViewFrame key={`${gi}:${tab.path}`} host={extHost} extId={extId} view={view} title={tab.title ?? view} /> : <p class="muted pad">{t('Erweiterung nicht aktiv.')}</p>;
    }
    return <LinksPane ws={ws} onOpenMissing={openMissing} />;
  };
  const viewTitle: Record<string, string> = { graph: t('Graph'), 'local-graph': t('Lokaler Graph'), outline: t('Gliederung'), backlinks: t('Rückverweise'), mail: t('E-Mail') };
  const tabTitle = (tab: Tab): string => (isNoteTab(tab) ? noteName(tab.path) : tab.kind === 'pdf' || tab.kind === 'ext' || tab.kind === 'vorgang' ? (tab.title ?? 'PDF') : (viewTitle[tab.kind ?? ''] ?? ''));

  return (
    <div class={`ws ${leftOpen ? 'l-open' : ''} ${rightOpen ? 'r-open' : ''} ${narrow ? 'narrow' : ''} ${ribbon.show && !narrow ? 'with-ribbon' : ''} ${full ? 'full' : ''}`}>
      {ribbon.show && !narrow && (
        <nav class={`ribbon ${ribbonWide ? 'wide' : ''}`} aria-label={t('Werkzeugleiste')} onContextMenu={(e) => { e.preventDefault(); setAsk({ kind: 'ribbon' }); }}>
          {ribbonItems.filter((r) => !ribbon.hidden.includes(r.id)).map((r) => <button key={r.id} class="icon" title={r.label} aria-label={r.label} onClick={r.run}><Icon name={r.icon} />{ribbonWide && <span class="ribbon-label" aria-hidden="true">{r.label}</span>}</button>)}
          {/* 9.0.0 (counter-check 8): the names of the symbols can be shown next to them. */}
          <button class="icon ribbon-toggle" aria-expanded={ribbonWide} aria-label={ribbonWide ? t('Beschriftung ausblenden') : t('Beschriftung zeigen')} title={ribbonWide ? t('Beschriftung ausblenden') : t('Beschriftung zeigen')} onClick={() => setRibbonWide((w) => !w)}><Icon name={ribbonWide ? 'arrow-left' : 'chevron-right'} />{ribbonWide && <span class="ribbon-label" aria-hidden="true">{t('Beschriftung ausblenden')}</span>}</button>
        </nav>
      )}
      {leftOpen && leftPane}
      {leftOpen && !narrow && <Resizer side="left" width={left.width} onWidth={(w) => setLeftSide((s) => ({ ...s, width: w }))} />}
      {narrow && (leftOpen || rightOpen) && <div class="scrim" onClick={() => { setLeftOpen(false); setRightOpen(false); }} aria-hidden="true" />}
      <main class={`ws-main split-${ws.split} groups-${ws.groups.length}`} id="main">
        {missing && (
          <div class="info missing-note" role="status">
            <span>{t('Die Notiz „{n}“ gibt es nicht (mehr).', { n: missing })}</span>
            <span class="actions">
              <button class="primary" onClick={() => { const n = missing; setMissing(null); void create(n.includes('/') ? '' : prefs.newNoteFolder, n); }}>{t('Neue Notiz mit diesem Namen')}</button>
              <button class="link" onClick={() => setMissing(null)}>{t('Schließen')}</button>
            </span>
          </div>
        )}
        {ws.groups.map((g, gi) => {
          const on = gi === ws.g;
          if (narrow && !on) return null;
          const firstG = gi === 0;
          const lastG = gi === ws.groups.length - 1;
          return (
            <section key={gi} class={`group ${on ? 'on' : ''} ${g.stacked ? 'stacked' : ''}`} aria-label={t('Tab-Gruppe {n}', { n: gi + 1 })} onMouseDown={() => ws.focusGroup(gi)} onFocusCapture={() => { if (ws.g !== gi) ws.focusGroup(gi); }}>
              <div class="tabbar" role="group" aria-label={t('Offene Notizen')}>
                {firstG && !full && topLeft && <div class="tb-slot tb-slot-left">{topLeft}</div>}
                {(firstG || narrow) && <button class="icon" aria-label={t('Linke Seitenleiste')} aria-pressed={leftOpen} title={`${t('Linke Seitenleiste')}${keyHint('toggle-left')}`} onClick={() => setLeftOpen((o) => { saveLayout(!o, rightOpen); return !o; })}><Icon name={narrow ? 'folder' : 'panel-left'} /></button>}
                {(firstG || narrow) && <button class="icon" aria-label={t('Zurück')} title={t('Zurück')} disabled={!on || !ws.canBack()} onClick={() => ws.goBack()}><Icon name="arrow-left" /></button>}
                {(firstG || narrow) && <button class="icon" aria-label={t('Vorwärts')} title={t('Vorwärts')} disabled={!on || !ws.canForward()} onClick={() => ws.goForward()}><Icon name="arrow-right" /></button>}
                {/* 7.4.2 (UI review): the tabs like other tab lists: arrows and Home/End choose, Delete closes the tab; only
                    the chosen tab is in the Tab order, its close cross stays reachable by mouse, Delete or Ctrl+W. */}
                {/* 8.8.0: on a phone the cockpit in front hides the tab row (more room for the terminal); the Notizen
                    button of the top bar leads back to the notes. */}
                <div class="tabs-open" role="tablist" hidden={narrow && agentInFront(g)} aria-label={t('Tabs')} onKeyDown={(e) => {
                  const k = e.key;
                  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete'].includes(k) || g.tabs.length === 0) return;
                  e.preventDefault();
                  const list = e.currentTarget;
                  const focusActive = (): void => { window.setTimeout(() => list.querySelectorAll<HTMLButtonElement>('[role="tab"]')[g.active]?.focus(), 0); };
                  // Counter-check 7.4.2: after Delete the focus goes to the tab that is active now, not to the page.
                  if (k === 'Delete') { ws.closeTab(g.active, gi); focusActive(); return; }
                  const n = g.tabs.length;
                  const next = k === 'Home' ? 0 : k === 'End' ? n - 1 : (g.active + (k === 'ArrowRight' ? 1 : n - 1)) % n;
                  ws.selectTab(next, gi);
                  focusActive();
                }}>
                  {g.tabs.map((tab, i) => (
                    <span key={`${tab.kind ?? 'n'}-${tab.path}-${i}`} class={`otab ${i === g.active ? 'on' : ''} ${tab.pinned ? 'pinned' : ''}`} draggable onDragStart={(e) => e.dataTransfer?.setData('text/bsa-tab', `${gi}:${i}`)}>
                      <button role="tab" aria-selected={i === g.active} tabIndex={i === g.active ? 0 : -1} onClick={() => ws.selectTab(i, gi)} title={isNoteTab(tab) ? tab.path : tabTitle(tab)}>{tab.pinned && <><span class="pin" aria-hidden="true">⊙ </span><span class="sr-only">{t('angeheftet')}: </span></>}{tabTitle(tab)}</button>
                      <button class="x" tabIndex={-1} aria-label={t('Tab {n} schließen', { n: tabTitle(tab) })} onClick={() => ws.closeTab(i, gi)}>×</button>
                    </span>
                  ))}
                </div>
                <TabGroupMenu ws={ws} gi={gi} onBookmark={bookmarkActive} />
                {/* 9.2.0: the help video of the tab in front (only when its place has a video). */}
                <HelpIconButton id={helpSlotOf(g.tabs[g.active])} />
                {(lastG || narrow) && <button class="icon" aria-label={t('Schnellwechsler')} title={`${t('Notiz öffnen')}${keyHint('switcher')}`} onClick={() => setPalette('switcher')}><Icon name="search" /></button>}
                {(lastG || narrow) && <button class="icon" aria-label={t('Befehle')} title={`${t('Befehle')}${keyHint('palette')}`} onClick={() => setPalette('commands')}><Icon name="list" /></button>}
                {(lastG || narrow) && <button class="icon" aria-label={t('Rechte Seitenleiste')} title={t('Rechte Seitenleiste')} aria-pressed={rightOpen} onClick={() => setRightOpen((o) => { saveLayout(leftOpen, !o); return !o; })}><Icon name="panel-right" /></button>}
                {/* 7.5: the chat button with the number of unread messages (the chat tab of the right sidebar). */}
                {(lastG || narrow) && chat && (!chatOnScreen || narrow) && <button class={`icon chat-btn ${unread > 0 ? 'has-unread' : ''}`} aria-label={unread > 0 ? t('Chat, {n} ungelesen', { n: unread }) : t('Chat')} title={t('Chat des Tresors')} onClick={() => { setRight('chat'); setRightOpen(true); }}><Icon name="chat" />{unread > 0 && <span class="chat-count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}</button>}
                {(on || narrow) && <button class={`icon full-btn ${full ? 'on' : ''}`} aria-pressed={full} aria-label={t('Vollbild')} title={full ? t('Vollbild beenden') : t('Vollbild: nur dieser Bereich, alles andere ausgeblendet (F11 zusätzlich für den ganzen Bildschirm)')} onClick={() => { ws.focusGroup(gi); setFull((f) => !f); }}><Icon name={full ? 'minimize' : 'maximize'} /></button>}
                {/* Split one above the other: the agent stays in the top bar of the first group, not in the middle. */}
                {(ws.split === 'col' ? firstG : lastG) && !full && topRight && <div class="tb-slot tb-slot-right">{topRight}</div>}
              </div>
              <div class="group-body" onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
                const d = e.dataTransfer?.getData('text/bsa-tab');
                const m = d ? /^(\d+):(\d+)$/.exec(d) : null;
                if (m) ws.moveTab(Number(m[1]), Number(m[2]), gi);
              }}>
                {groupBody(g.tabs[g.active], gi)}
              </div>
            </section>
          );
        })}
      </main>
      {rightOpen && !narrow && <Resizer side="right" width={right.width} onWidth={(w) => setRightSide((s) => ({ ...s, width: w }))} />}
      {rightOpen && rightPane}
      <PagePreview ws={ws} files={files} />
      {palette === 'switcher' && (
        <Palette
          label={t('Schnellwechsler')}
          placeholder={t('Notiz suchen oder neuen Namen tippen …')}
          items={(q) => {
            const notes = switchMatches(q, [...ws.notes.values()].map((n) => ({ path: n.path, aliases: ws.view.aliases(n.path) })), ws.recent).map((m): PaletteItem => ({ id: m.path, kind: 'note', label: m.alias ? `${m.alias}` : m.name, detail: m.alias ? `→ ${m.path}` : dirOf(m.path) }));
            const fns = functionsFor(q);
            if (!fns.length) return notes;
            // With functions on top, Enter no longer makes a new note on its own: the last item offers it.
            const name = q.trim();
            const make: PaletteItem[] = vaultWrite && !notes.some((n) => n.label.toLowerCase() === name.toLowerCase()) ? [{ id: '', kind: 'new', label: t('Neue Notiz „{n}“ anlegen', { n: name }), group: t('Notizen') }] : [];
            return [...fns.map((c): PaletteItem => ({ id: c.id, kind: 'fn', label: c.name, group: t('Funktionen'), ...(c.where ? { detail: c.where } : {}) })), ...notes.map((n) => ({ ...n, group: t('Notizen') })), ...make];
          }}
          startAt={switcherStart}
          empty={(q) => (q.trim() && vaultWrite ? t('Enter legt „{n}“ neu an', { n: q.trim() }) : t('Keine Notiz gefunden'))}
          footer={t('↑↓ wählen · Enter öffnen · Strg+Enter in neuem Tab · Esc schließen')}
          onClose={() => setPalette(null)}
          onPick={(it, q, newTab) => {
            setPalette(null);
            const act = switcherAction(it);
            if (act === 'fn') runFunction(it.id);
            else if (act === 'open') ws.open(it.id, newTab);
            else if (vaultWrite && q.trim()) void create(prefs.newNoteFolder, q.trim());
          }}
        />
      )}
      {palette === 'commands' && (
        <Palette
          label={t('Befehle')}
          placeholder={t('Befehl suchen …')}
          items={(q) => [
            ...commands.filter((c) => !c.when || c.when()).filter((c) => c.name.toLowerCase().includes(q.toLowerCase().trim())).map((c) => ({ id: c.id, label: c.name, ...(hotkeys[c.id] ? { hint: hotkeyLabel(hotkeys[c.id] ?? '') } : {}) })),
            // 8.6.0: single settings as well, once something is typed.
            ...pickFunctions(findMatches(q, settingsIndex)).map((c) => ({ id: c.id, label: c.name, ...(c.where ? { detail: c.where } : {}) })),
          ]}
          empty={() => t('Kein Befehl gefunden')}
          onClose={() => setPalette(null)}
          onPick={(it) => {
            setPalette(null);
            runFunction(it.id);
          }}
        />
      )}
      {pick && (
        <Palette
          label={pick.kind === 'merge' ? t('Zusammenführen mit …') : t('Auslagern nach …')}
          placeholder={t('Zielnotiz suchen oder neuen Namen tippen …')}
          items={(q) => switchMatches(q, [...ws.notes.values()].filter((n) => n.path !== pick.path && n.write).map((n) => ({ path: n.path, aliases: ws.view.aliases(n.path) })), ws.recent).map((m) => ({ id: m.path, label: m.name, detail: dirOf(m.path) }))}
          empty={(q) => (q.trim() ? t('Strg+Enter legt „{n}“ neu an', { n: q.trim() }) : t('Keine Notiz gefunden'))}
          footer={t('Enter: ans Ende · Umschalt+Enter: an den Anfang · Strg+Enter: neue Notiz')}
          onClose={() => setPick(null)}
          onPick={(it, q, ctrl, shift) => {
            const p = pick;
            setPick(null);
            const at = shift ? 'start' : 'end';
            if (p.kind === 'merge') {
              if (ctrl || !it.id) {
                const name = (q.trim() || noteName(p.path)).trim();
                void (async () => {
                  const made = await create(dirOf(p.path), name, '');
                  if (made) await mergeInto(p.path, made, 'end');
                })();
              } else setMerging({ from: p.path, into: it.id, at });
              return;
            }
            const fresh = ctrl || !it.id;
            void extractTo(p, fresh ? null : it.id, fresh ? (q.trim() || t('Ausgelagert')) : null, at);
          }}
        />
      )}
      {linkAsk && <Confirm okText={t('Öffnen')} text={t('Link aus dem Terminal öffnen? Er führt zu {host}: {url}', { host: new URL(linkAsk).hostname, url: linkAsk })} onClose={() => setLinkAsk(null)} onOk={() => void window.open(linkAsk, '_blank', 'noopener,noreferrer')} />}
      {merging && <Confirm danger okText={t('Zusammenführen')} text={t('„{a}“ an {pos} von „{b}“ anhängen, Links umstellen und „{a}“ in den Papierkorb legen?', { a: noteName(merging.from), b: noteName(merging.into), pos: merging.at === 'start' ? t('den Anfang') : t('das Ende') })} onClose={() => setMerging(null)} onOk={() => { const m = merging; setMerging(null); void mergeInto(m.from, m.into, m.at); }} />}
      {ask?.kind === 'new-note' && <Prompt label={ask.folder ? t('Neue Notiz in „{f}“', { f: ask.folder }) : t('Neue Notiz')} initial="" hint={t('Unterordner mit Schrägstrich, zum Beispiel Küche/Einkauf')} okText={t('Anlegen')} onClose={() => setAsk(null)} onOk={(v) => { setAsk(null); if (v.trim()) void create(ask.folder, v); }} />}
      {ask?.kind === 'new-folder' && <Prompt label={ask.folder ? t('Neuer Ordner in „{f}“', { f: ask.folder }) : t('Neuer Ordner')} initial="" hint={t('Ein Ordner bleibt, sobald die erste Notiz darin liegt.')} okText={t('Anlegen')} onClose={() => setAsk(null)} onOk={(v) => {
        setAsk(null);
        const rel = notePathFromInput(`${v.replace(/[\s/]+$/, '')}/`);
        const folder = rel ? coreJoin(ask.folder, dirOf(rel)) : null;
        if (!folder) return say(t('Dieser Name geht nicht.'));
        ws.addFolder(folder);
      }} />}
      {ask?.kind === 'rename' && <Prompt label={t('Umbenennen oder verschieben')} initial={ask.path.replace(/\.md$/, '')} hint={t('Mit Schrägstrich in einen anderen Ordner. Links in anderen Notizen werden angepasst.')} okText={t('Umbenennen')} onClose={() => setAsk(null)} onOk={(v) => {
        setAsk(null);
        const to = notePathFromInput(v);
        if (!to) return say(t('Dieser Name geht nicht.'));
        void move(ask.path, to);
      }} />}
      {ask?.kind === 'rename-folder' && <Prompt label={t('Ordner umbenennen oder verschieben')} initial={ask.path} hint={t('Mit Schrägstrich in einen anderen Ordner. Alle Notizen darin und die Rechte des Ordners gehen mit.')} okText={t('Umbenennen')} onClose={() => setAsk(null)} onOk={(v) => {
        setAsk(null);
        const to = v.trim().replace(/^\/+|\/+$/g, '');
        if (!to || to.split('/').some((x) => x === '' || x === '.' || x === '..')) return say(t('Dieser Name geht nicht.'));
        void moveFolder(ask.path, to);
      }} />}
      {ask?.kind === 'bookmark' && <Prompt label={t('Lesezeichen setzen')} initial={ask.title} hint={t('Titel (leer lassen für den Namen)')} okText={t('Hinzufügen')} onClose={() => setAsk(null)} onOk={(v) => { const item = ask.item; setAsk(null); addBookmark(v.trim() && item.type !== 'group' ? { ...item, title: v.trim().slice(0, 200) } : item); }} />}
      {ask?.kind === 'recovery' && <RecoveryDialog ws={ws} start={ask.path} canWrite={vaultWrite} say={say} onClose={() => setAsk(null)} />}
      {ask?.kind === 'workspaces' && (
        <WorkspacesDialog
          names={(work?.workspaces ?? []).map((w) => w.name)}
          onSave={(name) => {
            const list = (work?.workspaces ?? []).filter((w) => w.name !== name);
            saveWork({ workspaces: [...list, { name, layout: currentLayout(ws, layoutRest()) }].slice(-30) });
            say(t('Arbeitsbereich „{n}“ gespeichert.', { n: name }));
          }}
          onLoad={(name) => {
            const w = work?.workspaces.find((x) => x.name === name);
            if (w) loadWorkspace(w.layout);
            setAsk(null);
          }}
          onDelete={(name) => saveWork({ workspaces: (work?.workspaces ?? []).filter((w) => w.name !== name) })}
          onClose={() => setAsk(null)}
        />
      )}
      {ask?.kind === 'homepage' && <HomepageDialog ws={ws} home={work?.homepage ?? null} workspaces={(work?.workspaces ?? []).map((w) => w.name)} onChange={(h) => saveWork({ homepage: h })} onClose={() => setAsk(null)} />}
      {ask?.kind === 'snippets' && <SnippetsDialog list={work?.snippets ?? []} onChange={(l) => saveWork({ snippets: l })} onClose={() => setAsk(null)} />}
      {ask?.kind === 'ribbon' && <RibbonDialog items={ribbonItems.map((r) => ({ id: r.id, label: r.label }))} hidden={ribbon.hidden} show={ribbon.show} onChange={(hidden, show) => setRibbon({ hidden, show })} onClose={() => setAsk(null)} />}
      {ask?.kind === 'tag' && <TagRenameDialog ws={ws} tag={ask.tag} say={say} onClose={() => setAsk(null)} />}
      {flows.dialogs}
      {ask?.kind === 'export' && <ExportDialog ws={ws} what={ask.what} files={files} say={say} onPdf={(p) => setAsk({ kind: 'pdf-export', path: p })} onClose={() => setAsk(null)} />}
      {ask?.kind === 'pdf-export' && <PdfExportDialog onClose={() => setAsk(null)} onExport={(o) => { const p = ask.path; setAsk(null); void doExport(p, o); }} />}
    </div>
  );
}

/** The tab group's menu (Obsidian's down arrow): split, stack, pin, bookmark, move, close the group's tabs. */
function TabGroupMenu({ ws, gi, onBookmark }: { ws: Workspace; gi: number; onBookmark(): void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // 7.4.2 (UI review): Esc and a click outside close the menu, focus goes to its first entry and back to the button.
  useEffect(() => {
    if (!open) return;
    const root = box.current;
    root?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const close = (back: boolean): void => {
      setOpen(false);
      if (back) root?.querySelector<HTMLButtonElement>('[aria-haspopup]')?.focus();
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = [...(root?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      e.preventDefault();
    };
    const outside = (e: PointerEvent): void => { if (root && !root.contains(e.target as Node)) close(false); };
    // A click into a frame (the cockpit) does not reach this page; the page then loses focus, which closes it too.
    const blur = (): void => close(false);
    root?.addEventListener('keydown', key);
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', blur);
    return () => {
      root?.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', blur);
    };
  }, [open]);
  const g = ws.groups[gi];
  if (!g) return null;
  const cur = g.tabs[g.active];
  const item = (label: string, run: () => void) => <button role="menuitem" onClick={() => { setOpen(false); ws.focusGroup(gi); run(); }}>{label}</button>;
  return (
    <div class="more-menu group-menu" ref={box}>
      <button class="icon" aria-haspopup="menu" aria-expanded={open} aria-label={t('Tab-Gruppe: Aktionen')} title={t('Tab-Gruppe: Aktionen')} onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <div class="menu" role="menu" aria-label={t('Tab-Gruppe')}>
          {ws.groups.length < MAX_GROUPS && cur && item(t('Rechts teilen'), () => void ws.splitActive('row'))}
          {ws.groups.length < MAX_GROUPS && cur && item(t('Unten teilen'), () => void ws.splitActive('col'))}
          {item(g.stacked ? t('Tabs nicht mehr stapeln') : t('Tabs stapeln'), () => ws.toggleStacked(gi))}
          {cur && item(cur.pinned ? t('Tab lösen') : t('Tab anheften'), () => ws.togglePin(g.active))}
          {cur && item(t('Lesezeichen setzen'), onBookmark)}
          {ws.groups.length > 1 && cur && item(t('In die nächste Gruppe verschieben'), () => ws.moveTab(gi, g.active, (gi + 1) % ws.groups.length))}
          {ws.groups.length < MAX_GROUPS && cur && g.tabs.length > 1 && item(t('In eine neue Gruppe verschieben'), () => ws.moveTab(gi, g.active, ws.groups.length))}
          {item(t('Alle Tabs der Gruppe schließen'), () => { for (let i = g.tabs.length - 1; i >= 0; i--) if (!g.tabs[i]?.pinned) ws.closeTab(i, gi); })}
        </div>
      )}
    </div>
  );
}

/**
 * Drag handle that sets a sidebar's width. 7.1: it stands beside the sidebar in the row, not inside it, so it stays in
 * sight when the sidebar's list is scrolled and does not make the sidebar scroll sideways (Pi test 21.11.2026).
 */
function Resizer({ side, width, onWidth }: { side: 'left' | 'right'; width: number; onWidth(w: number): void }) {
  const down = (e: PointerEvent): void => {
    const h = e.currentTarget as HTMLElement;
    const el = side === 'left' ? h.previousElementSibling : h.nextElementSibling;
    if (!el) return;
    // 7.4.4: no text selection while dragging.
    e.preventDefault();
    const start = e.clientX;
    const w0 = el.getBoundingClientRect().width;
    // The handle keeps the pointer while dragging, so moving over a frame (Agenten-Cockpit) does not lose the release.
    h.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent): void => onWidth(Math.round(Math.min(640, Math.max(160, w0 + (side === 'left' ? m.clientX - start : start - m.clientX)))));
    const up = (): void => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  };
  // 7.4.2 (UI review): also by keyboard, arrow keys change the width by 16 px.
  const key = (e: KeyboardEvent): void => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const h = e.currentTarget as HTMLElement;
    const el = side === 'left' ? h.previousElementSibling : h.nextElementSibling;
    if (!el) return;
    e.preventDefault();
    const wider = (e.key === 'ArrowRight') === (side === 'left');
    onWidth(Math.round(Math.min(640, Math.max(160, el.getBoundingClientRect().width + (wider ? 16 : -16)))));
  };
  return <div class={`resizer ${side}`} role="separator" aria-orientation="vertical" aria-label={t('Breite ändern')} aria-valuenow={width} aria-valuemin={160} aria-valuemax={640} tabIndex={0} onPointerDown={down} onKeyDown={key} />;
}
