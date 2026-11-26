import { Window } from 'happy-dom';

/**
 * A browser-like document for component tests (happy-dom, MIT). Installed once per test file before any component is
 * imported; nothing of it ends up in the shipped page.
 */
export function installDom(): Window {
  const w = new Window({ url: 'http://localhost/', width: 1280, height: 800 });
  const g = globalThis as unknown as Record<string, unknown>;
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'Element', 'Node', 'Text', 'Event', 'KeyboardEvent', 'MouseEvent', 'CustomEvent', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'DocumentFragment', 'Range', 'getSelection', 'CSS', 'matchMedia', 'ResizeObserver', 'InputEvent', 'FocusEvent', 'DOMRect', 'IntersectionObserver'] as const;
  const win = w as unknown as Record<string, unknown>;
  for (const k of keys) {
    if (k === 'window') g.window = w;
    else if (k === 'navigator') Object.defineProperty(globalThis, 'navigator', { value: w.navigator, configurable: true });
    else if (win[k] !== undefined) g[k] = typeof win[k] === 'function' && /^[a-z]/.test(k) ? (win[k] as (...a: unknown[]) => unknown).bind(w) : win[k];
  }
  g.document = w.document;
  return w;
}

/** Waits for pending renders and timers of Preact. */
export const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
