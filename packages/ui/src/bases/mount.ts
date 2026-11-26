/**
 * Bases, Dataview and Tasks blocks (6.7) are placeholders in the rendered HTML (`.base-embed` with data attributes,
 * all values escaped by render.ts). The work area registers a mounter that turns each placeholder into a live view;
 * the reading view and the widgets of the live preview call `mountBases` after they put HTML into the page (via
 * engine/rich.ts `hydrate`). Placeholders that left the page are unmounted a moment later (a widget of the live
 * preview is mounted before CodeMirror puts it into the page, so the check waits).
 */

type Mounter = { mount(el: HTMLElement): void; unmount(el: HTMLElement): void };

let mounter: Mounter | null = null;
const mounted = new Set<HTMLElement>();
let sweepTimer: ReturnType<typeof setTimeout> | null = null;

function sweep(): void {
  sweepTimer = null;
  for (const el of [...mounted]) if (!el.isConnected) {
    mounter?.unmount(el);
    mounted.delete(el);
  }
}

export function setBaseMounter(m: Mounter | null): void {
  for (const el of mounted) mounter?.unmount(el);
  mounted.clear();
  mounter = m;
}

export function mountBases(root: HTMLElement | null): void {
  if (!root || !mounter) return;
  for (const el of root.querySelectorAll<HTMLElement>('.base-embed:not([data-mounted])')) {
    el.dataset.mounted = '1';
    mounted.add(el);
    mounter.mount(el);
  }
  if (sweepTimer === null && typeof setTimeout === 'function') sweepTimer = setTimeout(sweep, 2000);
}
