import type { Card, Edge, Side } from './model.js';

/** Plain geometry of the Pinnwand: snapping, aligning, connection paths, bounds. No DOM. */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const GRID = 20;
/** How close (in board pixels) an edge must come to another card's edge to snap to it. */
export const SNAP = 8;

export const snapGrid = (v: number): number => Math.round(v / GRID) * GRID;

/**
 * Moves `r` by up to SNAP/zoom so that one of its left/centre/right (and top/middle/bottom) lines meets the same kind of
 * line of another card. Returns the corrected offset.
 */
export function snapObjects(r: Rect, others: Rect[], zoom: number): { dx: number; dy: number } {
  const lim = SNAP / Math.max(zoom, 0.1);
  let bestX = lim + 1;
  let bestY = lim + 1;
  let dx = 0;
  let dy = 0;
  const xs = [r.x, r.x + r.w / 2, r.x + r.w];
  const ys = [r.y, r.y + r.h / 2, r.y + r.h];
  for (const o of others) {
    for (const a of xs) for (const b of [o.x, o.x + o.w / 2, o.x + o.w]) {
      const d = b - a;
      if (Math.abs(d) < Math.abs(bestX) && Math.abs(d) <= lim) {
        bestX = d;
        dx = d;
      }
    }
    for (const a of ys) for (const b of [o.y, o.y + o.h / 2, o.y + o.h]) {
      const d = b - a;
      if (Math.abs(d) < Math.abs(bestY) && Math.abs(d) <= lim) {
        bestY = d;
        dy = d;
      }
    }
  }
  return { dx, dy };
}

export function bounds(rs: Rect[]): Rect | null {
  if (rs.length === 0) return null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const r of rs) {
    x1 = Math.min(x1, r.x);
    y1 = Math.min(y1, r.y);
    x2 = Math.max(x2, r.x + r.w);
    y2 = Math.max(y2, r.y + r.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export const intersects = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const inside = (a: Rect, b: Rect): boolean => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

export type AlignKind = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'hspace' | 'vspace' | 'row' | 'column';

/** New places of the cards for "Ausrichten" (two or more cards). */
export function align(cards: Card[], kind: AlignKind): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const b = bounds(cards);
  if (!b || cards.length < 2) return out;
  const set = (c: Card, x: number, y: number): void => {
    if (x !== c.x || y !== c.y) out.set(c.id, { x: Math.round(x), y: Math.round(y) });
  };
  if (kind === 'left') for (const c of cards) set(c, b.x, c.y);
  if (kind === 'center') for (const c of cards) set(c, b.x + b.w / 2 - c.w / 2, c.y);
  if (kind === 'right') for (const c of cards) set(c, b.x + b.w - c.w, c.y);
  if (kind === 'top') for (const c of cards) set(c, c.x, b.y);
  if (kind === 'middle') for (const c of cards) set(c, c.x, b.y + b.h / 2 - c.h / 2);
  if (kind === 'bottom') for (const c of cards) set(c, c.x, b.y + b.h - c.h);
  if (kind === 'hspace' || kind === 'row') {
    const sorted = [...cards].sort((p, q) => p.x - q.x);
    const total = sorted.reduce((n, c) => n + c.w, 0);
    const gap = kind === 'row' ? GRID * 2 : (b.w - total) / (sorted.length - 1);
    let x = b.x;
    for (const c of sorted) {
      set(c, x, kind === 'row' ? b.y : c.y);
      x += c.w + gap;
    }
  }
  if (kind === 'vspace' || kind === 'column') {
    const sorted = [...cards].sort((p, q) => p.y - q.y);
    const total = sorted.reduce((n, c) => n + c.h, 0);
    const gap = kind === 'column' ? GRID * 2 : (b.h - total) / (sorted.length - 1);
    let y = b.y;
    for (const c of sorted) {
      set(c, kind === 'column' ? b.x : c.x, y);
      y += c.h + gap;
    }
  }
  return out;
}

/** Point in the middle of a side of a card. */
export function anchor(r: Rect, side: Side): { x: number; y: number } {
  if (side === 'oben') return { x: r.x + r.w / 2, y: r.y };
  if (side === 'unten') return { x: r.x + r.w / 2, y: r.y + r.h };
  if (side === 'links') return { x: r.x, y: r.y + r.h / 2 };
  return { x: r.x + r.w, y: r.y + r.h / 2 };
}

/** The side of `r` that faces the point (for connections without a side). */
export function facing(r: Rect, p: { x: number; y: number }): Side {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const dx = (p.x - cx) / Math.max(r.w, 1);
  const dy = (p.y - cy) / Math.max(r.h, 1);
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'rechts' : 'links';
  return dy > 0 ? 'unten' : 'oben';
}

const NORMAL: Record<Side, { x: number; y: number }> = { oben: { x: 0, y: -1 }, unten: { x: 0, y: 1 }, links: { x: -1, y: 0 }, rechts: { x: 1, y: 0 } };

export interface EdgePath {
  d: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  fromSide: Side;
  toSide: Side;
  /** Middle of the curve (label). */
  mid: { x: number; y: number };
  c1: { x: number; y: number };
  c2: { x: number; y: number };
}

/** A curved connection between two cards, leaving and entering along the sides' normals. */
export function edgePath(e: Pick<Edge, 'vonSeite' | 'nachSeite'>, a: Rect, b: Rect): EdgePath {
  const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const fromSide = e.vonSeite ?? facing(a, cb);
  const toSide = e.nachSeite ?? facing(b, ca);
  return curve(anchor(a, fromSide), fromSide, anchor(b, toSide), toSide);
}

export function curve(from: { x: number; y: number }, fromSide: Side, to: { x: number; y: number }, toSide: Side): EdgePath {
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const k = Math.min(150, Math.max(30, dist / 2.5));
  const c1 = { x: from.x + NORMAL[fromSide].x * k, y: from.y + NORMAL[fromSide].y * k };
  const c2 = { x: to.x + NORMAL[toSide].x * k, y: to.y + NORMAL[toSide].y * k };
  const mid = { x: 0.125 * from.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * to.x, y: 0.125 * from.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * to.y };
  const r = (n: number): string => String(Math.round(n * 10) / 10);
  return { d: `M${r(from.x)},${r(from.y)} C${r(c1.x)},${r(c1.y)} ${r(c2.x)},${r(c2.y)} ${r(to.x)},${r(to.y)}`, from, to, fromSide, toSide, mid, c1, c2 };
}

/** An arrow head at `tip` pointing away from `toward`'s opposite (the side normal). */
export function arrowHead(tip: { x: number; y: number }, side: Side, size = 12): string {
  const n = NORMAL[side];
  // The arrow points into the card: against the side's normal.
  const bx = tip.x + n.x * size;
  const by = tip.y + n.y * size;
  const px = -n.y * (size / 2);
  const py = n.x * (size / 2);
  const r = (v: number): string => String(Math.round(v * 10) / 10);
  return `${r(tip.x)},${r(tip.y)} ${r(bx + px)},${r(by + py)} ${r(bx - px)},${r(by - py)}`;
}

/** The six preset colours (own values; the spec leaves them to the app). */
export const PRESETS: Record<string, string> = { '1': '#e5484d', '2': '#f2902b', '3': '#e8c214', '4': '#3fa35a', '5': '#2aa1b3', '6': '#8e5bd3' };
export const colorValue = (c: string | null): string | null => (c === null ? null : (PRESETS[c] ?? c));
