import type { RefObject } from 'preact';
import { useEffect } from 'preact/hooks';

/**
 * Makes a dialog box movable and resizable on wide screens: drag it by its title bar (the grip strip at the top or a
 * heading), resize it at the lower right corner (CSS `resize: both`), double-click the title bar to put it back in the
 * middle. The title bar never leaves the visible area. Position and size are kept per kind of dialog for this page
 * session only (in memory: no content, nothing in browser storage). On narrow screens (phones) nothing changes.
 */

export interface Placement { x: number; y: number; w: number | null; h: number | null; vw?: number; vh?: number }

const placements = new Map<string, Placement>();
const NARROW = '(max-width: 640px)';
/** Horizontal part of the title bar that always stays on screen, and the height of the title bar. */
const KEEP = 80;
const BAR = 36;
/** Size of the corner (CSS px) where the browser's resize handle sits. */
const CORNER = 20;
const MIN_W = 260;
const MIN_H = 120;
const INTERACTIVE = 'button, input, select, textarea, a[href], summary, label, [contenteditable], [role=option], [role=listbox]';

export const narrowScreen = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia(NARROW).matches;

/** Puts the box at (x, y), clamped so the title bar stays reachable, and limits its size to the visible area. */
function setPos(el: HTMLElement, x: number, y: number): { x: number; y: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = el.offsetWidth;
  const cx = Math.round(Math.min(Math.max(x, KEEP - w), vw - KEEP));
  const cy = Math.round(Math.min(Math.max(y, 0), Math.max(0, vh - BAR)));
  const s = el.style;
  s.position = 'fixed';
  s.margin = '0';
  s.left = `${cx}px`;
  s.top = `${cy}px`;
  s.maxWidth = `${Math.max(MIN_W, vw - Math.max(cx, 0) - 8)}px`;
  s.maxHeight = `${Math.max(MIN_H, vh - cy - 8)}px`;
  el.classList.add('placed');
  return { x: cx, y: cy };
}

function reset(el: HTMLElement): void {
  for (const p of ['position', 'margin', 'left', 'top', 'width', 'height', 'max-width', 'max-height']) el.style.removeProperty(p);
  el.classList.remove('placed');
}

const px = (v: string): number | null => (v.endsWith('px') ? Number.parseFloat(v) : null);

/** Is this pointer target part of the title bar (grip strip or a heading, not a control)? */
function onBar(el: HTMLElement, t: EventTarget | null): boolean {
  if (!(t instanceof Element) || !el.contains(t)) return false;
  if (t.closest('[data-grip]')) return true;
  return !!t.closest('h1, h2, h3') && !t.closest(INTERACTIVE);
}

/**
 * Wires the box in `ref` up. `key` names the kind of dialog (its remembered place); `active` is false while the box
 * is not rendered.
 */
/**
 * Does a kept place still fit into a window of this size? A place the person chose (even partly off the edge) stays as
 * long as the window is not smaller than when it was kept; a smaller window takes it only when the box fits whole.
 */
export function placementFits(p: Placement, vw: number, vh: number, boxWidth = 0): boolean {
  if (p.vw === undefined || (vw >= p.vw && vh >= (p.vh ?? 0))) return true;
  const w = p.w ?? boxWidth;
  return p.x >= 0 && p.y >= 0 && p.x + w <= vw && p.y < vh;
}

export function useMovable(ref: RefObject<HTMLElement | null>, key: string, active = true): void {
  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    el.classList.add('movable');
    const saved = placements.get(key);
    // 9.0.0 (design audit P1.7): a kept place that no longer fits the window (made smaller since) is dropped; the box
    // opens in its normal place again instead of being pushed against the edge.
    if (saved && !placementFits(saved, window.innerWidth, window.innerHeight, el.offsetWidth)) placements.delete(key);
    else if (saved && !narrowScreen()) {
      if (saved.w !== null) el.style.width = `${saved.w}px`;
      if (saved.h !== null) el.style.height = `${saved.h}px`;
      setPos(el, saved.x, saved.y);
    }
    const remember = (): void => {
      if (!el.classList.contains('placed')) return;
      placements.set(key, { x: px(el.style.left) ?? 0, y: px(el.style.top) ?? 0, w: px(el.style.width), h: px(el.style.height), vw: window.innerWidth, vh: window.innerHeight });
    };

    let drag: { id: number; dx: number; dy: number; on: Element } | null = null;
    const move = (e: PointerEvent): void => {
      if (!drag || e.pointerId !== drag.id) return;
      e.preventDefault();
      setPos(el, e.clientX - drag.dx, e.clientY - drag.dy);
    };
    const up = (e: PointerEvent): void => {
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.on.hasPointerCapture(e.pointerId)) drag.on.releasePointerCapture(e.pointerId);
      drag = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      remember();
    };
    const down = (e: PointerEvent): void => {
      if (e.button !== 0 || narrowScreen()) return;
      const r = el.getBoundingClientRect();
      // The browser's resize handle: pin the box first so it grows to the lower right and stays under the pointer.
      if (e.target === el && e.clientX > r.right - CORNER && e.clientY > r.bottom - CORNER) {
        setPos(el, r.left, r.top);
        return;
      }
      if (!onBar(el, e.target) || !(e.target instanceof Element)) return;
      e.preventDefault(); // no text selection while dragging
      drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, on: e.target };
      e.target.setPointerCapture?.(e.pointerId);
      setPos(el, r.left, r.top);
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    };
    const dbl = (e: MouseEvent): void => {
      if (!onBar(el, e.target)) return;
      reset(el);
      placements.delete(key);
    };
    const fit = (): void => {
      if (narrowScreen()) return reset(el);
      if (el.classList.contains('placed')) setPos(el, px(el.style.left) ?? 0, px(el.style.top) ?? 0);
      else if (placements.has(key)) {
        const p = placements.get(key);
        if (p) setPos(el, p.x, p.y);
      }
    };
    // The user resized it at the corner (the browser writes width and height into the style).
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (el.style.width || el.style.height) remember(); }) : null;
    sizes?.observe(el);
    el.addEventListener('pointerdown', down);
    el.addEventListener('dblclick', dbl);
    window.addEventListener('resize', fit);
    return () => {
      sizes?.disconnect();
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('dblclick', dbl);
      window.removeEventListener('resize', fit);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [active, key]);
}
