/** The editor and the reading-view renderer (CodeMirror, lezer) load on first use, so the start page stays small. */
export type Engine = typeof import('../engine/index.js');

let loading: Promise<Engine> | null = null;
let ready: Engine | null = null;

export function loadEngine(): Promise<Engine> {
  loading ??= import('../engine/index.js').then((e) => {
    ready = e;
    return e;
  });
  return loading;
}

/** The engine when it has loaded already, else null. */
export function engineNow(): Engine | null {
  return ready;
}

/** Draws math, diagrams and PDF pages in `el` (6.5), once the engine is there. */
export function hydrateNow(el: HTMLElement | null): void {
  if (!el) return;
  if (ready) ready.hydrate(el);
  else void loadEngine().then((e) => e.hydrate(el));
}
