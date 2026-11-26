import { tagPrefixes, type NoteMeta } from '@backsaide/core';

/**
 * The graph of the vault (6.5), built from the page's index (links resolved exactly like everywhere else), and its
 * force layout on typed arrays, fast enough for 10,000 notes: repulsion only between nodes in neighbouring grid cells
 * (a spatial hash with counting sort, no objects per step), links as springs, a pull to the middle. Takes over the
 * ideas of graph-model.ts (6.1): spiral start, deterministic, ghosts for missing notes.
 *
 * Only notes the person may read are in the page at all, so hidden notes can never become nodes.
 */

export const NodeKind = { Note: 0, Ghost: 1, Tag: 2, File: 3 } as const;
export type NodeKind = (typeof NodeKind)[keyof typeof NodeKind];

export interface GraphInput {
  path: string;
  meta: NoteMeta | null;
  ctime: number;
}

export interface GraphOptions {
  tags: boolean;
  attachments: boolean;
  existingOnly: boolean;
  orphans: boolean;
  /** Only these notes (a search filter); null: all. */
  only: Set<string> | null;
}

export interface Graph {
  ids: string[];
  titles: string[];
  kinds: Uint8Array;
  ctime: Float64Array;
  /** Links as pairs of node indexes: a → b means a links to b. */
  src: Int32Array;
  dst: Int32Array;
  degree: Int32Array;
}

const NOTE_EXT = /\.md$/i;
const titleOf = (p: string): string => (p.split('/').pop() ?? p).replace(NOTE_EXT, '');

/** Resolves a link target to a note path (the page's resolver), or null. */
export type Resolve = (target: string, from: string) => string | null;

export function buildGraph(notes: readonly GraphInput[], resolve: Resolve, o: GraphOptions): Graph {
  const index = new Map<string, number>();
  const ids: string[] = [];
  const titles: string[] = [];
  const kinds: number[] = [];
  const ctimes: number[] = [];
  const add = (id: string, title: string, kind: NodeKind, ctime: number): number => {
    const have = index.get(id);
    if (have !== undefined) return have;
    const i = ids.length;
    index.set(id, i);
    ids.push(id);
    titles.push(title);
    kinds.push(kind);
    ctimes.push(ctime);
    return i;
  };
  const sorted = [...notes].filter((n) => !o.only || o.only.has(n.path)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const n of sorted) add(n.path, titleOf(n.path), NodeKind.Note, n.ctime);
  const src: number[] = [];
  const dst: number[] = [];
  const seen = new Set<string>();
  const link = (a: number, b: number): void => {
    if (a === b) return;
    const k = `${a}>${b}`;
    if (seen.has(k)) return;
    seen.add(k);
    src.push(a);
    dst.push(b);
  };
  for (const n of sorted) {
    const a = index.get(n.path) as number;
    const m = n.meta;
    if (!m) continue;
    for (const l of [...m.links, ...m.embeds]) {
      if (!l.target) continue;
      const to = resolve(l.target, n.path);
      if (to) {
        const b = index.get(to);
        if (b !== undefined) link(a, b);
        continue;
      }
      const file = /\.[A-Za-z0-9]{1,8}$/.test(l.target) && !NOTE_EXT.test(l.target);
      if (file) {
        if (o.attachments) link(a, add(`file:${l.target.toLowerCase()}`, l.target.split('/').pop() ?? l.target, NodeKind.File, n.ctime));
      } else if (!o.existingOnly && !o.only) link(a, add(`?${l.target.toLowerCase()}`, titleOf(l.target), NodeKind.Ghost, n.ctime));
    }
    if (o.tags) {
      for (const t of m.tags) {
        const key = tagPrefixes(t.tag).pop() ?? t.tag.toLowerCase();
        link(a, add(`#${key}`, `#${t.tag}`, NodeKind.Tag, n.ctime));
      }
    }
  }
  const degree = new Int32Array(ids.length);
  for (let i = 0; i < src.length; i++) {
    degree[src[i] as number]!++;
    degree[dst[i] as number]!++;
  }
  let g: Graph = { ids, titles, kinds: Uint8Array.from(kinds), ctime: Float64Array.from(ctimes), src: Int32Array.from(src), dst: Int32Array.from(dst), degree };
  if (!o.orphans) g = keepNodes(g, (i) => degree[i]! > 0);
  return g;
}

/** A graph with only the nodes `keep` says yes to (and the links between them). */
export function keepNodes(g: Graph, keep: (i: number) => boolean, keepLink: (a: number, b: number) => boolean = () => true): Graph {
  const map = new Int32Array(g.ids.length).fill(-1);
  const ids: string[] = [];
  const titles: string[] = [];
  const kinds: number[] = [];
  const ctimes: number[] = [];
  for (let i = 0; i < g.ids.length; i++) {
    if (!keep(i)) continue;
    map[i] = ids.length;
    ids.push(g.ids[i] as string);
    titles.push(g.titles[i] as string);
    kinds.push(g.kinds[i] as number);
    ctimes.push(g.ctime[i] as number);
  }
  const src: number[] = [];
  const dst: number[] = [];
  for (let e = 0; e < g.src.length; e++) {
    const a = map[g.src[e] as number] as number;
    const b = map[g.dst[e] as number] as number;
    if (a < 0 || b < 0 || !keepLink(g.src[e] as number, g.dst[e] as number)) continue;
    src.push(a);
    dst.push(b);
  }
  const degree = new Int32Array(ids.length);
  for (let i = 0; i < src.length; i++) {
    degree[src[i] as number]!++;
    degree[dst[i] as number]!++;
  }
  return { ids, titles, kinds: Uint8Array.from(kinds), ctime: Float64Array.from(ctimes), src: Int32Array.from(src), dst: Int32Array.from(dst), degree };
}

/**
 * The local graph of a note: everything within `depth` link steps, following outgoing and/or incoming links. Without
 * `neighbors`, only links between one step and the next are kept (no links among the neighbours themselves).
 */
export function localGraph(g: Graph, centre: string, depth: number, incoming: boolean, outgoing: boolean, neighbors: boolean): Graph {
  const c = g.ids.indexOf(centre);
  if (c < 0) return keepNodes(g, () => false);
  const out: number[][] = g.ids.map(() => []);
  const inc: number[][] = g.ids.map(() => []);
  for (let e = 0; e < g.src.length; e++) {
    out[g.src[e] as number]!.push(g.dst[e] as number);
    inc[g.dst[e] as number]!.push(g.src[e] as number);
  }
  const level = new Int32Array(g.ids.length).fill(-1);
  level[c] = 0;
  let front = [c];
  for (let d = 1; d <= depth && front.length; d++) {
    const next: number[] = [];
    for (const i of front) {
      for (const j of [...(outgoing ? out[i] ?? [] : []), ...(incoming ? inc[i] ?? [] : [])]) {
        if (level[j] !== -1) continue;
        level[j] = d;
        next.push(j);
      }
    }
    front = next;
  }
  return keepNodes(g, (i) => level[i] !== -1, (a, b) => neighbors || Math.abs((level[a] as number) - (level[b] as number)) === 1);
}

/** Most nodes of one grid cell a node looks at in a step. */
const SAMPLE = 16;

export interface Forces {
  center: number;
  repel: number;
  linkForce: number;
  linkDistance: number;
}

/** Positions and speeds of the nodes, and one simulation step. */
export class Layout {
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  fixed = -1;
  alpha = 1;
  private cellOf: Int32Array;
  private order: Int32Array;
  private starts: Int32Array;
  private fill: Int32Array;
  private readonly mask: number;

  constructor(readonly g: Graph, prev?: { ids: string[]; x: Float32Array; y: Float32Array }) {
    const n = g.ids.length;
    this.x = new Float32Array(n);
    this.y = new Float32Array(n);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    const old = new Map<string, number>();
    prev?.ids.forEach((id, i) => old.set(id, i));
    for (let i = 0; i < n; i++) {
      const o = old.get(g.ids[i] as string);
      if (o !== undefined && prev) {
        this.x[i] = prev.x[o] as number;
        this.y[i] = prev.y[o] as number;
        continue;
      }
      // A spiral: tidy first frames, the same picture every time.
      const r = 35 * Math.sqrt(i + 1);
      const t = i * 2.399963;
      this.x[i] = r * Math.cos(t);
      this.y[i] = r * Math.sin(t);
    }
    let size = 1;
    while (size < n * 2) size <<= 1;
    this.mask = size - 1;
    this.cellOf = new Int32Array(n);
    this.order = new Int32Array(n);
    this.starts = new Int32Array(size + 1);
    this.fill = new Int32Array(size);
  }

  /** One step; returns the mean movement (the caller stops when the picture stands still). */
  step(f: Forces): number {
    const { x, y, vx, vy, g } = this;
    const n = x.length;
    const alpha = this.alpha;
    const ideal = Math.max(10, f.linkDistance * 0.24);
    const cell = ideal * 1.5;
    const strength = (f.repel / 10) * ideal * ideal * alpha * 0.05;
    // Spatial hash: cell of each node, nodes sorted by cell (counting sort).
    const { cellOf, order, starts, mask } = this;
    starts.fill(0);
    const key = (cx: number, cy: number): number => ((Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663)) >>> 0) & mask;
    for (let i = 0; i < n; i++) {
      const k = key(Math.floor((x[i] as number) / cell), Math.floor((y[i] as number) / cell));
      cellOf[i] = k;
      starts[k + 1]!++;
    }
    for (let k = 0; k < mask + 1; k++) starts[k + 1]! += starts[k] as number;
    const fill = this.fill;
    fill.set(starts.subarray(0, mask + 1));
    for (let i = 0; i < n; i++) order[fill[cellOf[i] as number]!++] = i;
    const cut = cell * cell;
    for (let i = 0; i < n; i++) {
      const ax = x[i] as number;
      const ay = y[i] as number;
      const cx = Math.floor(ax / cell);
      const cy = Math.floor(ay / cell);
      let fx = 0;
      let fy = 0;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const k = key(cx + dx, cy + dy);
          const begin = starts[k] as number;
          const end = starts[k + 1] as number;
          // A crowded cell: a sample of it, each sampled node standing for `stride` (bounded work per node).
          const stride = end - begin > SAMPLE ? Math.ceil((end - begin) / SAMPLE) : 1;
          const off = stride > 1 ? i % stride : 0;
          for (let s = begin + off; s < end; s += stride) {
            const j = order[s] as number;
            if (j === i) continue;
            let ddx = ax - (x[j] as number);
            let ddy = ay - (y[j] as number);
            let d2 = ddx * ddx + ddy * ddy;
            if (d2 > cut) continue;
            if (d2 < 0.01) {
              ddx = 0.1 * ((i % 7) - 3) + 0.05;
              ddy = 0.1 * ((j % 5) - 2) + 0.05;
              d2 = ddx * ddx + ddy * ddy;
            }
            const q = (strength * stride) / d2;
            fx += ddx * q;
            fy += ddy * q;
          }
        }
      }
      vx[i]! += fx;
      vy[i]! += fy;
    }
    const k = 0.04 * f.linkForce * alpha;
    const { src, dst } = g;
    for (let e = 0; e < src.length; e++) {
      const a = src[e] as number;
      const b = dst[e] as number;
      const ddx = (x[b] as number) - (x[a] as number);
      const ddy = (y[b] as number) - (y[a] as number);
      const d = Math.sqrt(ddx * ddx + ddy * ddy) || 1;
      const s = ((d - ideal) / d) * k;
      vx[a]! += ddx * s;
      vy[a]! += ddy * s;
      vx[b]! -= ddx * s;
      vy[b]! -= ddy * s;
    }
    const pull = 0.004 * f.center * alpha;
    let moved = 0;
    for (let i = 0; i < n; i++) {
      if (i === this.fixed) {
        vx[i] = 0;
        vy[i] = 0;
        continue;
      }
      const nvx = ((vx[i] as number) - (x[i] as number) * pull) * 0.6;
      const nvy = ((vy[i] as number) - (y[i] as number) * pull) * 0.6;
      vx[i] = nvx;
      vy[i] = nvy;
      x[i]! += nvx;
      y[i]! += nvy;
      moved += Math.abs(nvx) + Math.abs(nvy);
    }
    this.alpha = Math.max(0.02, alpha * 0.985);
    return moved / Math.max(1, n);
  }

  /** Wakes the simulation up (after dragging or a change of the forces). */
  reheat(a = 0.5): void {
    this.alpha = Math.max(this.alpha, a);
  }

  /** The node at a point (within `r` units), or -1. */
  nodeAt(px: number, py: number, r: number): number {
    let best = -1;
    let bd = r * r;
    for (let i = 0; i < this.x.length; i++) {
      const dx = (this.x[i] as number) - px;
      const dy = (this.y[i] as number) - py;
      const d = dx * dx + dy * dy;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }

  bounds(): { minX: number; minY: number; maxX: number; maxY: number } {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < this.x.length; i++) {
      minX = Math.min(minX, this.x[i] as number);
      maxX = Math.max(maxX, this.x[i] as number);
      minY = Math.min(minY, this.y[i] as number);
      maxY = Math.max(maxY, this.y[i] as number);
    }
    return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: -1, minY: -1, maxX: 1, maxY: 1 };
  }
}

/** Radius of a node in graph units: grows with the links pointing at it, as in Obsidian. */
export const radius = (degree: number, size: number): number => (3 + Math.sqrt(degree) * 1.6) * size;
