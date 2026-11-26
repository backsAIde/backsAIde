import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { applyCanvasToY, canvasFromY, importJsonCanvas, parsePinnwand, serializePinnwand, type YModule } from '@backsaide/core';
import type * as YT from 'yjs';
import { Prompt, type Say } from '../common.js';
import { t } from '../i18n.js';
import type { CollabInfo, CollabSession } from '../engine/index.js';
import { engineNow, loadEngine, type Engine } from '../workspace/engine-loader.js';
import type { Workspace } from '../workspace/state.js';
import { useWorkspace } from '../workspace/state.js';
import { CardView, type CardHost } from './Cards.js';
import { AddBar, Picker, SelectionBar, ZoomControls, type AddKind, type BoardSettings, type ExportFormat } from './Controls.js';
import { EdgesLayer } from './Edges.js';
import { exportBoard } from './export.js';
import { GRID, align, bounds, facing, inside, intersects, snapGrid, snapObjects, type AlignKind, type Rect } from './geometry.js';
import { BoardModel, type Card, type Side } from './model.js';

/**
 * The Pinnwand view (6.8): an endless board of cards and connections on the live Yjs document of a `.pinnwand` file.
 * Everybody in the board sees the others' changes at once; every change is one Yjs transaction of this person, undo and
 * redo only undo the person's own changes. Pan with the background (touch, middle button or Space), zoom with
 * Ctrl+wheel or the buttons. Without a live connection, and for embeds, the board shows the stored text read-only.
 */

export interface BoardProps {
  ws: Workspace;
  path: string;
  files: { hash: string; name: string }[];
  canWrite: boolean;
  say: Say;
  openLink(path: string, newTab: boolean): void;
  /** Read-only from this text (embeds, Obsidian canvas files, no live connection). */
  text?: string;
  /** The text is a JSON Canvas (an Obsidian file shown before it is converted). */
  jsonCanvas?: boolean;
  /** Smaller frame without the add bar (embed in a note). */
  embed?: boolean;
}

interface View {
  x: number;
  y: number;
  z: number;
}

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | { kind: 'drag'; ids: string[]; lead: string; bx: number; by: number; orig: Map<string, Rect>; moved: boolean; sent: number }
  | { kind: 'resize'; id: string; bx: number; by: number; orig: Rect; ratio: boolean }
  | { kind: 'marquee'; bx: number; by: number; add: boolean }
  | { kind: 'connect'; from: string; side: Side; bx: number; by: number };

const SETTINGS: BoardSettings = { snapGrid: true, snapObjects: true, readOnly: false };
const SEND_MS = 100;

/** A Y.Doc built from a stored text (read-only views). */
function staticDoc(Y: YModule, text: string, jsonCanvas: boolean): YT.Doc | null {
  try {
    const doc = new Y.Doc();
    applyCanvasToY(doc, jsonCanvas ? importJsonCanvas(text) : parsePinnwand(text), Y);
    return doc;
  } catch {
    return null;
  }
}

export function Board(props: BoardProps) {
  const { ws, path } = props;
  useWorkspace(ws);
  const note = ws.notes.get(path);
  const [engine, setEngine] = useState<Engine | null>(engineNow());
  useEffect(() => {
    if (!engine) void loadEngine().then(setEngine);
  }, [engine]);
  const live = props.text === undefined && !!note?.id && ws.source.live;
  const [info, setInfo] = useState<CollabInfo | null>(null);
  const [model, setModel] = useState<BoardModel | null>(null);
  const [broken, setBroken] = useState(false);
  const session = useRef<CollabSession | null>(null);

  // The live session of the board, or a read-only document from the text.
  useEffect(() => {
    if (!engine) return;
    const Y = engine.Y as unknown as YModule;
    if (!live || !note?.id) {
      const doc = staticDoc(Y, props.text ?? note?.content ?? '', !!props.jsonCanvas);
      setBroken(doc === null);
      if (!doc) return;
      const m = new BoardModel(Y, doc);
      setModel(m);
      return () => {
        m.destroy();
        doc.destroy();
        setModel(null);
      };
    }
    let current: BoardModel | null = null;
    const attach = (s: CollabSession): void => {
      if (current?.doc === s.doc) return;
      current?.destroy();
      current = new BoardModel(Y, s.doc);
      setModel(current);
    };
    const s = engine.liveSession(ws.source.vault.id, note.id, {
      changed: (i) => {
        setInfo(i);
        if (i.synced || i.local) attach(s);
      },
      catchUp: (rev) => {
        if (rev > ws.rev) void ws.refresh().catch(() => undefined);
      },
      replaced: () => attach(s),
      rescue: async (local) => {
        const at = await ws.source.keepCopy(path, local);
        return at !== null;
      },
    }, path, (doc) => serializePinnwand(canvasFromY(doc, Y)));
    s.awareness.setLocalState({ cursor: null });
    session.current = s;
    return () => {
      current?.destroy();
      s.destroy();
      session.current = null;
      setModel(null);
      setInfo(null);
    };
  }, [engine, live, note?.id, props.text]);

  if (broken) return <BrokenBoard text={props.text ?? note?.content ?? ''} />;
  if (!engine || !model) return <p class="muted pw-loading">{live ? t('Verbinde …') : t('Lade …')}</p>;
  const role = live ? (info?.role ?? null) : 'reader';
  const editable = props.canWrite && role === 'editor' && info?.state !== 'closed';
  return <BoardView {...props} engine={engine} model={model} editable={editable} info={info} />;
}

/** A file that is no Pinnwand: its text, so nothing is lost (no editing on the board). */
function BrokenBoard({ text }: { text: string }) {
  return (
    <div class="pw-broken">
      <p class="warn">{t('Diese Datei ist keine gültige Pinnwand. Ihr Text bleibt unverändert.')}</p>
      <pre class="card">{text.slice(0, 20_000)}</pre>
    </div>
  );
}

function BoardView(props: BoardProps & { engine: Engine; model: BoardModel; editable: boolean; info: CollabInfo | null }) {
  const { ws, path, files, say, engine, model, info } = props;
  const [, setTick] = useState(0);
  useEffect(() => model.subscribe(() => setTick((n) => n + 1)), [model]);
  const [settings, setSettings] = useState<BoardSettings>(SETTINGS);
  const editable = props.editable && !settings.readOnly;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setViewState] = useState<View>({ x: 0, y: 0, z: 1 });
  const viewRef = useRef(view);
  const world = useRef<HTMLDivElement>(null);
  const commit = useRef<number | undefined>(undefined);
  /**
   * Panning and zooming are painted straight into the page (transform and grid of the board); which cards are in the
   * page follows a moment later. So moving the view redraws no card (500 cards stay smooth).
   */
  const setView = (next: View | ((v: View) => View)): void => {
    const v = typeof next === 'function' ? next(viewRef.current) : next;
    viewRef.current = v;
    if (world.current) world.current.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
    if (box.current) {
      box.current.style.backgroundPosition = `${v.x}px ${v.y}px`;
      box.current.style.backgroundSize = `${GRID * v.z}px ${GRID * v.z}px`;
    }
    window.clearTimeout(commit.current);
    commit.current = window.setTimeout(() => setViewState(viewRef.current), 90);
  };
  useEffect(() => () => window.clearTimeout(commit.current), []);
  const [sel, setSel] = useState<string[]>([]);
  const [edgeSel, setEdgeSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [preview, setPreview] = useState<Map<string, Rect> | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [draft, setDraft] = useState<{ from: { x: number; y: number }; side: Side; to: { x: number; y: number } } | null>(null);
  const [dialog, setDialog] = useState<null | { kind: 'note' | 'media' | 'folder' | 'background' } | { kind: 'link' | 'label' | 'title'; id?: string }>(null);
  const gesture = useRef<Gesture | null>(null);
  const space = useRef(false);
  const fitted = useRef(false);
  const host: CardHost = useMemo(() => ({ ws, path, files, engine, openLink: props.openLink, say }), [ws, path, files, engine]);

  // Size of the board on the screen; zoom to fit once at the start.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth || 800, h: el.clientHeight || 600 }));
    ro.observe(el);
    setSize({ w: el.clientWidth || 800, h: el.clientHeight || 600 });
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (fitted.current || size.w === 0) return;
    fitted.current = true;
    fit(model.cards);
  }, [size, model]);

  const cards = model.cards;
  const rectOf = (id: string): Rect | null => preview?.get(id) ?? model.byId.get(id) ?? null;
  const toBoard = (cx: number, cy: number): { x: number; y: number } => {
    const r = box.current?.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (cx - (r?.left ?? 0) - v.x) / v.z, y: (cy - (r?.top ?? 0) - v.y) / v.z };
  };
  const fit = (list: Rect[]): void => {
    const b = bounds(list);
    if (!b) return setView({ x: size.w / 2, y: size.h / 2, z: 1 });
    const z = Math.max(0.1, Math.min(1, (size.w - 80) / Math.max(b.w, 1), (size.h - 80) / Math.max(b.h, 1)));
    setView({ x: size.w / 2 - (b.x + b.w / 2) * z, y: size.h / 2 - (b.y + b.h / 2) * z, z });
  };
  const zoomAt = (f: number, cx = size.w / 2, cy = size.h / 2): void => {
    setView((v) => {
      const z = Math.max(0.1, Math.min(4, v.z * f));
      return { x: cx - ((cx - v.x) / v.z) * z, y: cy - ((cy - v.y) / v.z) * z, z };
    });
  };
  const center = (): { x: number; y: number } => ({ x: (size.w / 2 - viewRef.current.x) / viewRef.current.z, y: (size.h / 2 - viewRef.current.y) / viewRef.current.z });

  // Only cards near the visible part are in the page (500 cards stay smooth).
  const visible = useMemo(() => {
    const m = 0.5;
    const area = { x: (-view.x) / view.z - (size.w / view.z) * m, y: (-view.y) / view.z - (size.h / view.z) * m, w: (size.w / view.z) * (1 + 2 * m), h: (size.h / view.z) * (1 + 2 * m) };
    return cards.filter((c) => intersects(rectOf(c.id) ?? c, area) || sel.includes(c.id));
  }, [cards, view, size, preview, sel]);

  const hitCard = (p: { x: number; y: number }, except?: string): Card | null => {
    for (let i = cards.length - 1; i >= 0; i--) {
      const c = cards[i];
      if (!c || c.id === except) continue;
      const r = rectOf(c.id) ?? c;
      if (c.art !== 'gruppe' && p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h) return c;
    }
    return cards.find((c) => c.art === 'gruppe' && c.id !== except && p.x >= c.x && p.y >= c.y && p.x <= c.x + c.w && p.y <= c.y + c.h) ?? null;
  };

  const sendMoves = (rects: Map<string, Rect>): void => {
    const patches = new Map<string, Record<string, number>>();
    for (const [id, r] of rects) patches.set(id, { x: Math.round(r.x), y: Math.round(r.y), breite: Math.round(r.w), hoehe: Math.round(r.h) });
    model.updateCards(patches);
  };

  const down = (e: PointerEvent): void => {
    if (editing && (e.target as HTMLElement).closest('.pw-textarea')) return;
    const target = e.target as HTMLElement;
    const p = toBoard(e.clientX, e.clientY);
    box.current?.focus({ preventScroll: true });
    const cardEl = target.closest<HTMLElement>('[data-id]');
    const edgeEl = target.closest<HTMLElement>('[data-edge]');
    if (e.button === 1 || space.current || (!cardEl && !edgeEl && e.pointerType === 'touch')) {
      gesture.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y };
    } else if (edgeEl && !cardEl) {
      setEdgeSel(edgeEl.dataset.edge ?? null);
      setSel([]);
      return;
    } else if (cardEl) {
      const id = cardEl.dataset.id ?? '';
      const card = model.byId.get(id);
      if (!card) return;
      setEdgeSel(null);
      if (editable && target.dataset.side) {
        gesture.current = { kind: 'connect', from: id, side: target.dataset.side as Side, bx: p.x, by: p.y };
      } else if (editable && target.dataset.resize) {
        gesture.current = { kind: 'resize', id, bx: p.x, by: p.y, orig: { x: card.x, y: card.y, w: card.w, h: card.h }, ratio: e.shiftKey };
      } else {
        if (target.closest('a,button,audio,video,input,textarea') && !e.shiftKey) return;
        const next = e.shiftKey ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : sel.includes(id) ? sel : [id];
        setSel(next);
        if (!editable || e.shiftKey) return;
        // A group moves with the cards lying in it.
        const ids = new Set(next);
        for (const sid of next) {
          const g = model.byId.get(sid);
          if (g?.art === 'gruppe') for (const c of cards) if (c.id !== g.id && inside(c, g)) ids.add(c.id);
        }
        const orig = new Map<string, Rect>();
        for (const x of ids) {
          const c = model.byId.get(x);
          if (c) orig.set(x, { x: c.x, y: c.y, w: c.w, h: c.h });
        }
        gesture.current = { kind: 'drag', ids: [...ids], lead: id, bx: p.x, by: p.y, orig, moved: false, sent: 0 };
      }
    } else {
      setEdgeSel(null);
      if (!e.shiftKey) setSel([]);
      gesture.current = { kind: 'marquee', bx: p.x, by: p.y, add: e.shiftKey };
    }
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };

  const move = (e: PointerEvent): void => {
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pan') {
      setView((v) => ({ ...v, x: g.vx + e.clientX - g.sx, y: g.vy + e.clientY - g.sy }));
      return;
    }
    const p = toBoard(e.clientX, e.clientY);
    if (g.kind === 'marquee') {
      setMarquee({ x: Math.min(g.bx, p.x), y: Math.min(g.by, p.y), w: Math.abs(p.x - g.bx), h: Math.abs(p.y - g.by) });
      return;
    }
    if (g.kind === 'connect') {
      const c = model.byId.get(g.from);
      if (!c) return;
      const from = g.side === 'oben' ? { x: c.x + c.w / 2, y: c.y } : g.side === 'unten' ? { x: c.x + c.w / 2, y: c.y + c.h } : g.side === 'links' ? { x: c.x, y: c.y + c.h / 2 } : { x: c.x + c.w, y: c.y + c.h / 2 };
      setDraft({ from, side: g.side, to: p });
      return;
    }
    if (g.kind === 'resize') {
      let w = Math.max(40, g.orig.w + p.x - g.bx);
      let h = Math.max(40, g.orig.h + p.y - g.by);
      if (g.ratio || e.shiftKey) h = Math.max(40, (w * g.orig.h) / Math.max(g.orig.w, 1));
      if (settings.snapGrid && !space.current) {
        w = Math.max(GRID * 2, snapGrid(g.orig.x + w) - g.orig.x);
        h = Math.max(GRID * 2, snapGrid(g.orig.y + h) - g.orig.y);
      }
      setPreview(new Map([[g.id, { ...g.orig, w, h }]]));
      return;
    }
    // drag
    let dx = p.x - g.bx;
    let dy = p.y - g.by;
    if (!g.moved && Math.hypot(dx, dy) * viewRef.current.z < 3) return;
    if (!g.moved) model.toFront(g.ids);
    g.moved = true;
    if (e.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    const lead = g.orig.get(g.lead);
    if (lead && !space.current) {
      if (settings.snapGrid) {
        dx = snapGrid(lead.x + dx) - lead.x;
        dy = snapGrid(lead.y + dy) - lead.y;
      }
      if (settings.snapObjects) {
        const others = visible.filter((c) => !g.orig.has(c.id) && c.art !== 'gruppe');
        const s = snapObjects({ ...lead, x: lead.x + dx, y: lead.y + dy }, others, viewRef.current.z);
        dx += s.dx;
        dy += s.dy;
      }
    }
    const next = new Map<string, Rect>();
    for (const [id, r] of g.orig) next.set(id, { ...r, x: r.x + dx, y: r.y + dy });
    setPreview(next);
    // Others see the card move while it is dragged (a few changes a second).
    const now = Date.now();
    if (now - g.sent >= SEND_MS) {
      g.sent = now;
      sendMoves(next);
    }
  };

  const up = (e: PointerEvent): void => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.kind === 'marquee') {
      const m = marquee;
      setMarquee(null);
      if (m && m.w > 2 && m.h > 2) {
        const hit = cards.filter((c) => intersects(c, m) && (c.art !== 'gruppe' || inside(c, m))).map((c) => c.id);
        setSel(g.add ? [...new Set([...sel, ...hit])] : hit);
      }
      return;
    }
    if (g.kind === 'connect') {
      setDraft(null);
      const p = toBoard(e.clientX, e.clientY);
      const from = model.byId.get(g.from);
      if (!from) return;
      let target = hitCard(p, g.from);
      if (!target) {
        // Let go on the empty board: a new text card at the end of the line.
        const id = model.addCard({ art: 'text', text: '', x: Math.round(p.x - 125), y: Math.round(p.y - 30), breite: 250, hoehe: 60 });
        target = { id, x: p.x - 125, y: p.y - 30, w: 250, h: 60 } as Card;
        setEditing(id);
      }
      model.addEdge({ von: g.from, vonSeite: g.side, nach: target.id, nachSeite: facing(target, { x: from.x + from.w / 2, y: from.y + from.h / 2 }) });
      return;
    }
    const pv = preview;
    setPreview(null);
    if (!pv) return;
    if (g.kind === 'drag' && !g.moved) return;
    sendMoves(pv);
  };

  const wheel = (e: WheelEvent): void => {
    e.preventDefault();
    const r = box.current?.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey || space.current) zoomAt(Math.exp(-e.deltaY * 0.002), e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0));
    else if (e.shiftKey) setView((v) => ({ ...v, x: v.x - e.deltaY }));
    else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  const removeSelected = (): void => {
    if (!editable) return;
    if (edgeSel) model.removeEdges([edgeSel]);
    else if (sel.length) model.removeCards(sel);
    setSel([]);
    setEdgeSel(null);
  };

  const keys = (e: KeyboardEvent): void => {
    if (editing) return;
    if (e.key === ' ') {
      space.current = true;
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSel(cards.map((c) => c.id));
    } else if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (editable) model.undo.undo();
    } else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      if (editable) model.undo.redo();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeSelected();
    } else if (e.key === 'Escape') {
      setSel([]);
      setEdgeSel(null);
    } else if (e.shiftKey && e.key === '!') fit(cards);
    else if (e.shiftKey && (e.key === '"' || e.key === '@')) fit(sel.map((id) => model.byId.get(id)).filter((c): c is Card => !!c));
  };

  const dbl = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;
    const cardEl = target.closest<HTMLElement>('[data-id]');
    const edgeEl = target.closest<HTMLElement>('[data-edge]');
    if (!editable) {
      const c = cardEl ? model.byId.get(cardEl.dataset.id ?? '') : null;
      if (c?.art === 'datei' && ws.notes.has(c.datei)) props.openLink(c.datei, false);
      return;
    }
    if (edgeEl && !cardEl) {
      setDialog({ kind: 'label', id: edgeEl.dataset.edge ?? '' });
      return;
    }
    if (cardEl) {
      const c = model.byId.get(cardEl.dataset.id ?? '');
      if (!c) return;
      if (c.art === 'text') setEditing(c.id);
      else if (c.art === 'gruppe') setDialog({ kind: 'title', id: c.id });
      else if (c.art === 'datei' && ws.notes.has(c.datei)) props.openLink(c.datei, false);
      else if (c.art === 'link') setDialog({ kind: 'link', id: c.id });
      return;
    }
    const p = toBoard(e.clientX, e.clientY);
    const id = model.addCard({ art: 'text', text: '', x: snapGrid(p.x - 125), y: snapGrid(p.y - 30), breite: 260, hoehe: 60 });
    setSel([id]);
    setEditing(id);
  };

  const add = (k: AddKind): void => {
    const c = center();
    if (k === 'text') {
      const id = model.addCard({ art: 'text', text: '', x: snapGrid(c.x - 130), y: snapGrid(c.y - 30), breite: 260, hoehe: 60 });
      setSel([id]);
      setEditing(id);
    } else if (k === 'group') {
      const chosen = sel.map((id) => model.byId.get(id)).filter((x): x is Card => !!x);
      groupAround(chosen.length ? chosen : null);
    } else if (k === 'link') setDialog({ kind: 'link' });
    else setDialog({ kind: k });
  };

  const groupAround = (list: Card[] | null): void => {
    const c = center();
    const b = list ? bounds(list) : { x: c.x - 200, y: c.y - 150, w: 400, h: 300 };
    if (!b) return;
    const id = model.addCard({ art: 'gruppe', titel: t('Gruppe'), x: Math.round(b.x - 20), y: Math.round(b.y - 20), breite: Math.round(b.w + 40), hoehe: Math.round(b.h + 40) });
    setSel([id]);
  };

  const addFile = (file: string, at?: { x: number; y: number }): string => {
    const c = at ?? center();
    const media = !ws.notes.has(file);
    return model.addCard({ art: 'datei', datei: file, x: snapGrid(c.x - 200), y: snapGrid(c.y - 150), breite: media ? 300 : 400, hoehe: media ? 240 : 400 });
  };

  const pick = (v: string): void => {
    const d = dialog;
    setDialog(null);
    if (!d) return;
    if (d.kind === 'note' || d.kind === 'media') setSel([addFile(v)]);
    else if (d.kind === 'background' && sel[0]) model.updateCard(sel[0], { hintergrund: v, hintergrundStil: 'fuellen' });
    else if (d.kind === 'folder') {
      const inFolder = [...ws.notes.keys()].filter((p) => p.startsWith(`${v}/`) && !p.slice(v.length + 1).includes('/')).sort().slice(0, 100);
      const c = center();
      const per = Math.ceil(Math.sqrt(inFolder.length));
      const ids = inFolder.map((p, i) => addFile(p, { x: c.x + (i % per) * 440, y: c.y + Math.floor(i / per) * 440 }));
      setSel(ids);
      if (ids.length === 0) say(t('In diesem Ordner liegen keine Notizen, die du lesen darfst.'));
    }
  };

  const prompt = (v: string): void => {
    const d = dialog;
    setDialog(null);
    if (!d || !('id' in d) && d.kind !== 'link') return;
    const value = v.trim();
    if (d.kind === 'link') {
      if (!/^https?:\/\//i.test(value)) {
        say(t('Bitte eine Adresse mit http:// oder https:// eingeben.'));
        return;
      }
      if (d.id) model.updateCard(d.id, { url: value });
      else {
        const c = center();
        setSel([model.addCard({ art: 'link', url: value, x: snapGrid(c.x - 150), y: snapGrid(c.y - 60), breite: 300, hoehe: 120 })]);
      }
    } else if (d.kind === 'label' && d.id) model.updateEdge(d.id, { beschriftung: value === '' ? undefined : value });
    else if (d.kind === 'title' && d.id) model.updateCard(d.id, { titel: value });
  };

  const colorize = (c: string | null): void => {
    if (edgeSel) model.updateEdge(edgeSel, { farbe: c ?? undefined });
    else model.updateCards(new Map(sel.map((id) => [id, { farbe: c ?? undefined }])));
  };
  const doAlign = (k: AlignKind): void => {
    const list = sel.map((id) => model.byId.get(id)).filter((x): x is Card => !!x);
    const moves = align(list, k);
    if (moves.size) model.updateCards(new Map([...moves].map(([id, m]) => [id, m])));
  };
  const direction = (d: 'none' | 'one' | 'both'): void => {
    if (!edgeSel) return;
    model.updateEdge(edgeSel, { vonEnde: d === 'both' ? 'pfeil' : undefined, nachEnde: d === 'none' ? 'keins' : undefined });
  };

  const selected = sel.length === 1 ? model.byId.get(sel[0] ?? '') : undefined;
  const cur = viewRef.current;
  const transform = `translate(${cur.x}px, ${cur.y}px) scale(${cur.z})`;
  const dataVersion = ws.changeVersion;
  const noteItems = useMemo(() => [...ws.notes.keys()].filter((p) => p !== path).sort(), [ws.notesRevision]);
  const mediaItems = useMemo(() => files.map((f) => f.name).sort(), [files]);
  const folderItems = useMemo(() => [...new Set([...ws.notes.keys()].map((p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')).filter((x) => x !== ''))].sort(), [ws.notesRevision]);

  return (
    <div class={`pinnwand${props.embed ? ' pw-embedded' : ''}`} data-cards={cards.length} data-editable={editable ? '1' : '0'}>
      <div
        class="pw-viewport"
        ref={box}
        tabIndex={0}
        role="application"
        aria-label={t('Pinnwand')}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDblClick={dbl}
        onKeyDown={keys}
        onKeyUp={(e) => {
          if (e.key === ' ') space.current = false;
        }}
        style={{ backgroundPosition: `${cur.x}px ${cur.y}px`, backgroundSize: `${GRID * cur.z}px ${GRID * cur.z}px` }}
      >
        <div class="pw-world" ref={world} style={{ transform }} data-zoom={cur.z}>
          <EdgesLayer edges={model.edges} rect={rectOf} selected={edgeSel} draft={draft} />
          {visible.map((c) => {
            const r = preview?.get(c.id);
            const shown = r ? { ...c, x: r.x, y: r.y, w: r.w, h: r.h } : c;
            return <CardView key={c.id} card={shown} host={host} selected={sel.includes(c.id)} editing={editing === c.id} canWrite={editable} dataVersion={dataVersion} onEditText={(id, text) => model.updateCard(id, { text })} onEditDone={() => setEditing(null)} />;
          })}
          {marquee && <div class="pw-marquee" style={{ left: `${marquee.x}px`, top: `${marquee.y}px`, width: `${marquee.w}px`, height: `${marquee.h}px` }} />}
        </div>
      </div>
      <ZoomControls zoom={view.z} editable={editable} canUndo={model.undo.canUndo()} canRedo={model.undo.canRedo()} settings={settings} onSettings={setSettings}
        onZoom={(f) => zoomAt(f)} onFit={() => fit(cards)} onReset={() => setView((v) => ({ ...v, z: 1 }))} onUndo={() => model.undo.undo()} onRedo={() => model.undo.redo()}
        onExport={(f: ExportFormat) => void exportBoard(f, host, engine.Y as unknown as YModule, model.doc, cards, model.edges).catch(() => say(t('Der Export ist fehlgeschlagen.')))} />
      {editable && !props.embed && <AddBar onAdd={add} />}
      {editable && (sel.length > 0 || edgeSel) && (
        <SelectionBar count={sel.length} group={selected?.art === 'gruppe'} edge={!!edgeSel}
          onColor={colorize} onRemove={removeSelected} onAlign={doAlign} onGroup={() => groupAround(sel.map((id) => model.byId.get(id)).filter((x): x is Card => !!x))}
          onEdit={() => selected && (selected.art === 'text' ? setEditing(selected.id) : selected.art === 'gruppe' ? setDialog({ kind: 'title', id: selected.id }) : selected.art === 'link' ? setDialog({ kind: 'link', id: selected.id }) : selected.art === 'datei' && ws.notes.has(selected.datei) ? props.openLink(selected.datei, false) : undefined)}
          onBackground={() => setDialog({ kind: 'background' })} onLabel={() => edgeSel && setDialog({ kind: 'label', id: edgeSel })} onDirection={direction} />
      )}
      {!props.embed && <div class="pw-status muted" role="status">
        {info ? (info.state === 'online' ? t('Live') : info.state === 'connecting' ? t('Verbinde …') : info.state === 'offline' ? t('Offline, Änderungen werden nachgeholt') : t('Getrennt')) : t('Nur lesen')}
        {!editable && info?.state === 'online' && ` · ${t('Nur lesen')}`}
        {info && info.peers.length > 0 && <span class="peers"> · {info.peers.map((p) => p.name).join(', ')}</span>}
        <span> · {t('{n} Karten', { n: cards.length })}</span>
      </div>}
      {dialog && (dialog.kind === 'note' || dialog.kind === 'media' || dialog.kind === 'folder' || dialog.kind === 'background') && (
        <Picker label={dialog.kind === 'note' ? t('Notiz hinzufügen') : dialog.kind === 'folder' ? t('Ordner hinzufügen') : dialog.kind === 'background' ? t('Hintergrundbild wählen') : t('Medien hinzufügen')}
          items={dialog.kind === 'note' ? noteItems : dialog.kind === 'folder' ? folderItems : mediaItems} onPick={pick} onClose={() => setDialog(null)} />
      )}
      {dialog && (dialog.kind === 'link' || dialog.kind === 'label' || dialog.kind === 'title') && (
        <Prompt label={dialog.kind === 'link' ? t('Adresse der Webseite') : dialog.kind === 'label' ? t('Beschriftung der Verbindung') : t('Name der Gruppe')}
          initial={dialog.kind === 'label' ? (model.edges.find((x) => x.id === dialog.id)?.beschriftung ?? '') : dialog.kind === 'title' ? (model.byId.get(dialog.id ?? '')?.titel ?? '') : dialog.id ? (model.byId.get(dialog.id)?.url ?? '') : 'https://'}
          okText={t('Übernehmen')} onOk={prompt} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}
