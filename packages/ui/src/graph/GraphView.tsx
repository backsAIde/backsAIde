import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { searchLocal } from '../workspace/search.js';
import { useWorkspace, type Workspace } from '../workspace/state.js';
import { DEFAULT_GRAPH, type GraphSettings } from '../workspace/workstate.js';
import { buildGraph, Layout, localGraph, NodeKind, radius, type Graph } from './model.js';
import { GraphPainter, parseColor, type Frame, type View } from './render.js';

/**
 * Graph view (6.5), global or local, like Obsidian's core plugin: filters (search, tags, attachments, existing files
 * only, orphans), colour groups by search, display (arrows, text fade, node size, link thickness, time-lapse) and forces
 * (centre, repel, link force, link distance); the local graph adds depth and the link directions. Settings are kept on
 * the server with the layout. Built from the notes in the page, so it holds only notes the person may read.
 *
 * Fluid with 10,000 notes: WebGL draws links and nodes in two calls; the simulation runs at most one step per frame and
 * skips frames when a step takes long, then stops when the picture stands still; panning and zooming only draw.
 */

const css = (name: string, fallback: string): string => (typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() : '') || fallback;

/** Paths matching a search (only searches the page can run; regex searches are not used as graph filters). */
function matching(ws: Workspace, q: string): Set<string> | null {
  if (!q.trim()) return null;
  const r = searchLocal(ws, q, { sort: 'name-asc', matchCase: false, limit: 100_000, snippets: 0 });
  return r.kind === 'result' ? new Set(r.result.hits.map((h) => h.path)) : new Set();
}

export function GraphView({ ws, local, settings, onSettings, onOpen }: { ws: Workspace; local: boolean; settings: GraphSettings; onSettings(s: GraphSettings): void; onOpen(path: string, newTab: boolean): void }) {
  useWorkspace(ws);
  const s = settings;
  const [panel, setPanel] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [lapse, setLapse] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const glc = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const centre = local ? ws.focused : null;

  // The graph data: rebuilt when the notes or the filters change.
  const notesRev = ws.notesRevision;
  const full: Graph = useMemo(() => {
    const view = ws.view;
    const only = matching(ws, s.search);
    const input = [...ws.notes.values()].map((n) => ({ path: n.path, meta: view.meta(n.path), ctime: Date.parse(n.createdAt ?? n.updatedAt) || 0 }));
    return buildGraph(input, (tg, from) => view.resolve(tg, from), { tags: s.tags, attachments: s.attachments, existingOnly: s.existingOnly, orphans: s.orphans || local, only: local ? null : only });
  }, [notesRev, s.search, s.tags, s.attachments, s.existingOnly, s.orphans, local]);
  const graph: Graph = useMemo(() => (local && centre ? localGraph(full, centre, s.depth, s.incoming, s.outgoing, s.neighbors) : local ? localGraph(full, '', 1, true, true, false) : full), [full, local, centre, s.depth, s.incoming, s.outgoing, s.neighbors]);

  // Colours: groups by search, first match wins.
  const groupSets = useMemo(() => s.groups.map((g) => ({ color: parseColor(g.color, [0.5, 0.5, 0.5]), paths: matching(ws, g.query) ?? new Set<string>() })), [notesRev, s.groups]);

  const state = useRef<{ layout: Layout | null; view: View; frame: Frame | null; painter: GraphPainter | null; raf: number; dirty: boolean; frames: number; lastStep: number; skip: boolean; drag: { node: number; x: number; y: number; moved: boolean } | null; pointers: Map<number, { x: number; y: number }>; pinch: number; quality: number; lastDraw: number; slow: number; viewAt: number }>({
    layout: null, view: { k: 1, tx: 0, ty: 0 }, frame: null, painter: null, raf: 0, dirty: true, frames: 0, lastStep: 0, skip: false, drag: null, pointers: new Map(), pinch: 0, quality: 1, lastDraw: 0, slow: 0, viewAt: 0,
  });

  // New layout for a new graph (positions of nodes that stay are kept).
  useEffect(() => {
    const st = state.current;
    const prev = st.layout ? { ids: st.layout.g.ids, x: st.layout.x, y: st.layout.y } : undefined;
    const layout = new Layout(graph, prev);
    if (!prev) {
      // A head start before the first picture (bounded by time, so a large vault opens quickly).
      const until = performance.now() + 120;
      while (performance.now() < until && layout.alpha > 0.05) layout.step(s);
    }
    st.layout = layout;
    st.dirty = true;
    if (!prev) fit();
  }, [graph]);

  // Node colours and sizes.
  useEffect(() => {
    const st = state.current;
    const n = graph.ids.length;
    const text = parseColor(css('--muted', '#888888'), [0.5, 0.5, 0.5]);
    const accent = parseColor(css('--accent', '#7c3aed'), [0.49, 0.23, 0.93]);
    const colors = new Float32Array(n * 4);
    const sizes = new Float32Array(n);
    const near = new Set<number>();
    const hi = hover ? graph.ids.indexOf(hover) : -1;
    if (hi >= 0) {
      near.add(hi);
      for (let e = 0; e < graph.src.length; e++) {
        if (graph.src[e] === hi) near.add(graph.dst[e] as number);
        if (graph.dst[e] === hi) near.add(graph.src[e] as number);
      }
    }
    for (let i = 0; i < n; i++) {
      const kind = graph.kinds[i];
      let c = kind === NodeKind.Tag ? [0.3, 0.65, 0.4] : kind === NodeKind.File ? [0.8, 0.62, 0.2] : text;
      const id = graph.ids[i] as string;
      for (const g of groupSets) if (g.paths.has(id)) {
        c = g.color;
        break;
      }
      if (local && id === centre) c = accent;
      if (hi >= 0 && near.has(i)) c = accent;
      const alpha = (hi >= 0 && !near.has(i) ? 0.25 : 1) * (kind === NodeKind.Ghost ? 0.45 : 1);
      colors.set([c[0] ?? 0.5, c[1] ?? 0.5, c[2] ?? 0.5, alpha], i * 4);
      sizes[i] = radius(graph.degree[i] as number, s.nodeSize);
    }
    const line = parseColor(css('--line', '#cccccc'), [0.8, 0.8, 0.8]);
    let visible: Uint8Array | null = null;
    if (lapse !== null) {
      visible = new Uint8Array(n);
      const order = [...graph.ids.keys()].sort((a, b) => (graph.ctime[a] as number) - (graph.ctime[b] as number));
      for (let i = 0; i < Math.min(lapse, n); i++) visible[order[i] as number] = 1;
    }
    const layout = st.layout;
    st.frame = layout ? { x: layout.x, y: layout.y, src: graph.src, dst: graph.dst, colors, sizes, visible, lineColor: [line[0], line[1], line[2], hi >= 0 ? 0.35 : 0.9], lineWidth: s.linkThickness } : null;
    st.painter?.style(st.frame ?? { x: new Float32Array(0), y: new Float32Array(0), src: new Int32Array(0), dst: new Int32Array(0), colors, sizes, visible, lineColor: [0, 0, 0, 0], lineWidth: 1 });
    st.dirty = true;
  }, [graph, groupSets, hover, s.nodeSize, s.linkThickness, lapse, centre]);

  const fit = (): void => {
    const st = state.current;
    const el = box.current;
    if (!st.layout || !el) return;
    const b = st.layout.bounds();
    const w = el.clientWidth || 800;
    const h = el.clientHeight || 600;
    const k = Math.min(w / (b.maxX - b.minX + 80), h / (b.maxY - b.minY + 80), 2);
    st.view = { k, tx: w / 2 - k * ((b.minX + b.maxX) / 2), ty: h / 2 - k * ((b.minY + b.maxY) / 2) };
    st.dirty = true;
  };

  // The drawing loop.
  useEffect(() => {
    const st = state.current;
    const el = box.current;
    if (!glc.current || !top.current || !el) return;
    st.painter = new GraphPainter(glc.current, top.current);
    if (st.frame) st.painter.style(st.frame);
    const ro = new ResizeObserver(() => {
      st.painter?.resize(el.clientWidth, el.clientHeight);
      st.dirty = true;
    });
    ro.observe(el);
    st.painter.resize(el.clientWidth, el.clientHeight);
    const tick = (): void => {
      st.raf = requestAnimationFrame(tick);
      const layout = st.layout;
      const f = st.frame;
      if (!layout || !f || !st.painter) return;
      let moving = false;
      const now = performance.now();
      // 7.4.5: while the person pans or zooms, the layout waits and the frames only draw (a step took 18 ms of a frame
      // with 10,000 notes on an older PC, panning came to about 25 frames a second); it goes on 200 ms after the last move.
      const viewing = now - st.viewAt < 200;
      if (layout.alpha > 0.021 || (st.drag && st.drag.node >= 0)) {
        // One step per frame; a slow step (a large vault) lets the next frame only draw.
        if (viewing && !(st.drag && st.drag.node >= 0)) {
          /* panning or zooming: draw only */
        } else if (!st.skip) {
          const t0 = performance.now();
          const m = layout.step(live.current.s);
          st.lastStep = performance.now() - t0;
          if (m < 0.02 && !st.drag) layout.alpha = 0.02;
          st.skip = st.lastStep > 14;
        } else st.skip = false;
        moving = true;
      }
      if (!moving && !st.dirty) {
        // At rest again: full resolution for a sharp picture.
        if (st.quality < 1 && now - st.lastDraw > 250) {
          st.quality = 1;
          st.slow = 0;
          st.painter.setQuality(1);
          st.dirty = true;
        }
        return;
      }
      // Frames come slowly while the picture moves (a software renderer, an old phone): fewer pixels until it rests.
      const gap = now - st.lastDraw;
      st.lastDraw = now;
      if (gap < 250) st.slow = st.slow * 0.75 + gap * 0.25;
      if (st.slow > 40 && st.quality > 0.34) {
        st.quality = st.quality > 0.5 ? 0.5 : 0.34;
        st.painter.setQuality(st.quality);
        st.slow = 33;
      }
      st.dirty = false;
      const ctx = top.current?.getContext('2d');
      if (ctx && top.current) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, top.current.width, top.current.height);
      }
      const t1 = performance.now();
      st.painter.draw(f, st.view);
      const t2 = performance.now();
      if (ctx) live.current.labels(ctx, f, st.view);
      const t3 = performance.now();
      st.frames++;
      // Frame count and the cost of the last frame (step, draw, names in ms): for the measurements in the tests.
      if (glc.current) {
        glc.current.dataset.frames = String(st.frames);
        glc.current.dataset.cost = `${st.lastStep.toFixed(1)},${(t2 - t1).toFixed(1)},${(t3 - t2).toFixed(1)}`;
      }
    };
    st.raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(st.raf);
      ro.disconnect();
    };
  }, []);

  /** Names (from a zoom level on, most linked first, at most 300) and arrows. */
  const byDegree = useMemo(() => [...graph.ids.keys()].sort((a, b) => (graph.degree[b] as number) - (graph.degree[a] as number)), [graph]);
  const labels = (ctx: CanvasRenderingContext2D, f: Frame, v: View): void => {
    const d = state.current.painter?.ratio ?? 1;
    const w = (top.current?.width ?? 0) / d;
    const h = (top.current?.height ?? 0) / d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    const color = css('--text', '#222');
    if (s.arrows && f.src.length < 4000 && v.k > 0.4) {
      ctx.fillStyle = css('--muted', '#888');
      for (let e = 0; e < f.src.length; e++) {
        const a = f.src[e] as number;
        const b = f.dst[e] as number;
        if (f.visible && (!f.visible[a] || !f.visible[b])) continue;
        const bx = (f.x[b] as number) * v.k + v.tx;
        const by = (f.y[b] as number) * v.k + v.ty;
        if (bx < 0 || by < 0 || bx > w || by > h) continue;
        const ax = (f.x[a] as number) * v.k + v.tx;
        const ay = (f.y[a] as number) * v.k + v.ty;
        const ang = Math.atan2(by - ay, bx - ax);
        const r = (f.sizes[b] as number) * v.k;
        const px = bx - Math.cos(ang) * r;
        const py = by - Math.sin(ang) * r;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px - 7 * Math.cos(ang - 0.4), py - 7 * Math.sin(ang - 0.4));
        ctx.lineTo(px - 7 * Math.cos(ang + 0.4), py - 7 * Math.sin(ang + 0.4));
        ctx.fill();
      }
    }
    const minK = 0.9 * Math.pow(2, -s.textFade);
    const hi = hover ? graph.ids.indexOf(hover) : -1;
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    let shown = 0;
    if (v.k >= minK) {
      ctx.globalAlpha = Math.min(1, (v.k - minK) / (minK * 0.5) + 0.2);
      for (const i of byDegree) {
        if (shown >= 300) break;
        if (f.visible && !f.visible[i]) continue;
        const x = (f.x[i] as number) * v.k + v.tx;
        const y = (f.y[i] as number) * v.k + v.ty;
        if (x < -50 || y < -20 || x > w + 50 || y > h + 20) continue;
        ctx.fillText(graph.titles[i] ?? '', x, y + (f.sizes[i] as number) * v.k + 12);
        shown++;
      }
      ctx.globalAlpha = 1;
    }
    if (hi >= 0) {
      const x = (f.x[hi] as number) * v.k + v.tx;
      const y = (f.y[hi] as number) * v.k + v.ty;
      ctx.font = 'bold 13px system-ui, sans-serif';
      ctx.fillText(graph.titles[hi] ?? '', x, y + (f.sizes[hi] as number) * v.k + 14);
    }
  };

  const live = useRef({ s, labels });
  live.current = { s, labels };

  // Pointer: pan, zoom (wheel, two fingers), drag a node, click opens.
  const toGraph = (cx: number, cy: number): { x: number; y: number } => {
    const v = state.current.view;
    const r = top.current?.getBoundingClientRect();
    return { x: (cx - (r?.left ?? 0) - v.tx) / v.k, y: (cy - (r?.top ?? 0) - v.ty) / v.k };
  };
  const zoomAt = (cx: number, cy: number, factor: number): void => {
    const st = state.current;
    const r = top.current?.getBoundingClientRect();
    const px = cx - (r?.left ?? 0);
    const py = cy - (r?.top ?? 0);
    const k = Math.min(8, Math.max(0.02, st.view.k * factor));
    st.view = { k, tx: px - ((px - st.view.tx) * k) / st.view.k, ty: py - ((py - st.view.ty) * k) / st.view.k };
    st.viewAt = performance.now();
    st.dirty = true;
  };
  const onDown = (e: PointerEvent): void => {
    const st = state.current;
    try {
      top.current?.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer the browser does not track (synthetic events): no capture, the rest works */
    }
    st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (st.pointers.size === 2) {
      const [a, b] = [...st.pointers.values()];
      st.pinch = Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.y ?? 0) - (b?.y ?? 0));
      st.drag = null;
      return;
    }
    const p = toGraph(e.clientX, e.clientY);
    const node = st.layout?.nodeAt(p.x, p.y, Math.max(8 / st.view.k, 6)) ?? -1;
    st.drag = { node, x: e.clientX, y: e.clientY, moved: false };
    if (node >= 0 && st.layout) st.layout.fixed = node;
  };
  const onMove = (e: PointerEvent): void => {
    const st = state.current;
    if (st.pointers.has(e.pointerId)) st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (st.pointers.size === 2) {
      const [a, b] = [...st.pointers.values()];
      const dist = Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.y ?? 0) - (b?.y ?? 0));
      if (st.pinch > 0) zoomAt(((a?.x ?? 0) + (b?.x ?? 0)) / 2, ((a?.y ?? 0) + (b?.y ?? 0)) / 2, dist / st.pinch);
      st.pinch = dist;
      return;
    }
    const d = st.drag;
    if (!d) {
      const p = toGraph(e.clientX, e.clientY);
      const node = st.layout?.nodeAt(p.x, p.y, Math.max(8 / st.view.k, 6)) ?? -1;
      const id = node >= 0 ? (graph.ids[node] ?? null) : null;
      if (id !== hover) setHover(id);
      return;
    }
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (!d.moved) return;
    if (d.node >= 0 && st.layout) {
      const p = toGraph(e.clientX, e.clientY);
      st.layout.x[d.node] = p.x;
      st.layout.y[d.node] = p.y;
      st.layout.reheat(0.3);
    } else {
      st.view = { ...st.view, tx: st.view.tx + dx, ty: st.view.ty + dy };
      st.viewAt = performance.now();
      d.x = e.clientX;
      d.y = e.clientY;
    }
    st.dirty = true;
  };
  const onUp = (e: PointerEvent): void => {
    const st = state.current;
    st.pointers.delete(e.pointerId);
    if (st.pointers.size < 2) st.pinch = 0;
    const d = st.drag;
    st.drag = null;
    if (st.layout) st.layout.fixed = -1;
    if (d && !d.moved && d.node >= 0) {
      const id = graph.ids[d.node] ?? '';
      const kind = graph.kinds[d.node];
      if (kind === NodeKind.Note) onOpen(id, e.ctrlKey || e.metaKey || !local);
    }
  };
  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
  };
  const onKey = (e: KeyboardEvent): void => {
    const st = state.current;
    const step = e.shiftKey ? 120 : 40;
    const r = top.current?.getBoundingClientRect();
    const cx = (r?.left ?? 0) + (r?.width ?? 0) / 2;
    const cy = (r?.top ?? 0) + (r?.height ?? 0) / 2;
    if (e.key === 'ArrowLeft') st.view = { ...st.view, tx: st.view.tx + step };
    else if (e.key === 'ArrowRight') st.view = { ...st.view, tx: st.view.tx - step };
    else if (e.key === 'ArrowUp') st.view = { ...st.view, ty: st.view.ty + step };
    else if (e.key === 'ArrowDown') st.view = { ...st.view, ty: st.view.ty - step };
    else if (e.key === '+' || e.key === '=') zoomAt(cx, cy, e.shiftKey ? 1.5 : 1.2);
    else if (e.key === '-') zoomAt(cx, cy, e.shiftKey ? 1 / 1.5 : 1 / 1.2);
    else return;
    e.preventDefault();
    st.viewAt = performance.now();
    st.dirty = true;
  };
  useEffect(() => {
    const c = top.current;
    if (!c) return;
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
  });

  // Time-lapse: notes appear in the order they were created.
  useEffect(() => {
    if (lapse === null) return;
    const n = graph.ids.length;
    if (lapse >= n) {
      const done = window.setTimeout(() => setLapse(null), 800);
      return () => window.clearTimeout(done);
    }
    const id = window.setTimeout(() => setLapse(Math.min(n, lapse + Math.max(1, Math.ceil(n / 120)))), 40);
    return () => window.clearTimeout(id);
  }, [lapse, graph]);

  // A change of the forces wakes the simulation.
  useEffect(() => {
    state.current.layout?.reheat(0.6);
  }, [s.center, s.repel, s.linkForce, s.linkDistance]);

  const set = (p: Partial<GraphSettings>): void => onSettings({ ...s, ...p });
  const slider = (label: string, key: 'textFade' | 'nodeSize' | 'linkThickness' | 'center' | 'repel' | 'linkForce' | 'linkDistance' | 'depth', min: number, max: number, step: number) => (
    <label class="gs-row">{label}<input type="range" min={min} max={max} step={step} value={s[key]} onInput={(e) => set({ [key]: Number(e.currentTarget.value) })} /></label>
  );
  const toggle = (label: string, key: 'tags' | 'attachments' | 'existingOnly' | 'orphans' | 'arrows' | 'incoming' | 'outgoing' | 'neighbors') => (
    <label class="gs-row check"><input type="checkbox" checked={s[key]} onChange={(e) => set({ [key]: e.currentTarget.checked })} /> {label}</label>
  );
  return (
    <div class={`graph-view ${local ? 'local' : ''}`} ref={box}>
      <canvas ref={glc} class="graph-gl" data-nodes={graph.ids.length} data-links={graph.src.length} aria-hidden="true" />
      <canvas ref={top} class="graph-top" tabIndex={0} role="img" aria-label={local ? t('Lokaler Graph: {n} Notizen', { n: graph.ids.length }) : t('Graph: {n} Knoten, {m} Verbindungen. Pfeiltasten verschieben, Plus und Minus zoomen.', { n: graph.ids.length, m: graph.src.length })} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={() => { if (!state.current.drag) setHover(null); }} onKeyDown={onKey} />
      {local && !centre && <p class="graph-empty muted">{t('Öffne eine Notiz, der lokale Graph folgt ihr.')}</p>}
      <div class="graph-tools">
        <button class="icon" aria-label={t('An Fenster anpassen')} title={t('An Fenster anpassen')} onClick={fit}>⤢</button>
        <button class="icon" aria-label={t('Zeitraffer')} title={t('Zeitraffer')} onClick={() => setLapse(0)}>▶</button>
        <button class="icon" aria-expanded={panel} aria-label={t('Graph-Einstellungen')} title={t('Graph-Einstellungen')} onClick={() => setPanel(!panel)}>⚙</button>
      </div>
      {panel && (
        <div class="graph-settings" role="region" aria-label={t('Graph-Einstellungen')}>
          <details open><summary>{t('Filter')}</summary>
            {local && slider(t('Tiefe'), 'depth', 1, 5, 1)}
            {local && toggle(t('Eingehende Links'), 'incoming')}
            {local && toggle(t('Ausgehende Links'), 'outgoing')}
            {local && toggle(t('Links zwischen Nachbarn'), 'neighbors')}
            {!local && <label class="gs-row">{t('Dateien suchen')}<input type="search" value={s.search} placeholder="tag:#projekt" onChange={(e) => set({ search: e.currentTarget.value })} /></label>}
            {toggle(t('Tags'), 'tags')}
            {toggle(t('Anhänge'), 'attachments')}
            {toggle(t('Nur vorhandene Dateien'), 'existingOnly')}
            {!local && toggle(t('Verwaiste Notizen'), 'orphans')}
          </details>
          <details><summary>{t('Gruppen')}</summary>
            {s.groups.map((g, i) => (
              <div class="gs-row" key={i}>
                <input type="search" value={g.query} aria-label={t('Suche der Gruppe')} onChange={(e) => set({ groups: s.groups.map((x, j) => (j === i ? { ...x, query: e.currentTarget.value } : x)) })} />
                <input type="color" value={g.color} aria-label={t('Farbe')} onChange={(e) => set({ groups: s.groups.map((x, j) => (j === i ? { ...x, color: e.currentTarget.value } : x)) })} />
                <button class="icon" aria-label={t('Gruppe entfernen')} onClick={() => set({ groups: s.groups.filter((_, j) => j !== i) })}>×</button>
              </div>
            ))}
            <button onClick={() => set({ groups: [...s.groups, { query: '', color: '#e0731f' }] })}>{t('Neue Gruppe')}</button>
          </details>
          <details><summary>{t('Anzeige')}</summary>
            {toggle(t('Pfeile'), 'arrows')}
            {slider(t('Text ausblenden ab'), 'textFade', -3, 3, 0.1)}
            {slider(t('Knotengröße'), 'nodeSize', 0.1, 5, 0.1)}
            {slider(t('Linienstärke'), 'linkThickness', 0.1, 5, 0.1)}
          </details>
          <details><summary>{t('Kräfte')}</summary>
            {slider(t('Zentrierkraft'), 'center', 0, 1, 0.01)}
            {slider(t('Abstoßung'), 'repel', 0, 20, 0.1)}
            {slider(t('Linkkraft'), 'linkForce', 0, 1, 0.01)}
            {slider(t('Linkabstand'), 'linkDistance', 30, 500, 1)}
          </details>
          <button onClick={() => onSettings({ ...DEFAULT_GRAPH })}>{t('Standard wiederherstellen')}</button>
        </div>
      )}
    </div>
  );
}
