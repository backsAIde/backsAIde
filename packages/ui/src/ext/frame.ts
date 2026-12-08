import { shownTheme } from '../theme.js';
import { MAX_FRAME_MESSAGE, type FromFrame, type ToFrame } from './protocol.js';
import { appTokens, tokenCss } from './theme-tokens.js';

/**
 * One extension frame (6.9; worker model since review 6.9c, R69C-4): a srcdoc iframe with `sandbox="allow-scripts"` and
 * no `allow-same-origin`, so it runs under an opaque origin: no cookies, no storage, no access to the page, the Android
 * bridge or the server. The page's own CSP stays in force inside (srcdoc inherits it) and the frame adds a stricter one:
 *
 * - `script-src 'nonce-…'`: the only script of the document is our runtime, with a nonce made for this frame. No file of
 *   an extension is ever a script of a document, so a child frame or injected markup cannot run it without the runtime;
 * - `worker-src blob:`: the runtime starts the extension's code (fetched here by the page, handed over as text) in a
 *   dedicated Worker from a Blob. A Worker has no DOM, no frames, no WebRTC, and inherits this CSP (no network, no
 *   script URLs, no eval);
 * - no network at all, no images except data:, no forms, no frames.
 *
 * The page talks to it only over one MessageChannel port, handed over once per load.
 */

export interface FrameOptions {
  extId: string;
  /** The extension's UI script file and optional stylesheet (inside its own folder). */
  script: string;
  style?: string;
  title: string;
  /** Visible frames get a size; the background frame is hidden. */
  hidden: boolean;
  onMessage(m: FromFrame): void;
}

/** Where the bundled UI files live (the page's own folder: `/` in the browser, `/assets/web/` in the app). */
export function extBase(extId: string): string {
  return new URL(`ext/${extId}/`, document.baseURI).href;
}

export function runtimeUrl(): string {
  return new URL('ext/_runtime/frame.js', document.baseURI).href;
}

const attr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** A fresh nonce for one frame document (base64url of 16 random bytes). */
export function frameNonce(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * The document of a frame: nothing but the CSP, the extension's stylesheet and our runtime (with the nonce).
 * 8.4.0 (security review N3): a second nonce only for the face widget's document, handed to the runtime in
 * `data-face-nonce`. A srcdoc frame keeps the CSP of the frame it is in, so that nonce must be allowed here as well;
 * the face document itself allows only its own, so face code never learns the frame's nonce.
 */
export function frameDocument(extId: string, style: string | undefined, theme: 'light' | 'dark', nonce: string = frameNonce(), faceNonce: string = frameNonce(), tokens: Record<string, string> = {}): string {
  const base = extBase(extId);
  const runtime = runtimeUrl();
  const runtimeDir = new URL('.', runtime).href;
  const csp = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'nonce-${faceNonce}'`,
    "worker-src blob:",
    // The runtime's terminal widget and the extension's own sheet; xterm.js writes its own <style> elements. Without
    // network or images nothing can leave through CSS.
    `style-src ${base} ${runtimeDir} 'unsafe-inline'`,
    'img-src data:',
    // 8.4.0: the VT323 font of the face widget (rain) is a data: URL in the runtime's stylesheet; no network.
    'font-src data:',
    "connect-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "child-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  // 9.0.0: the page's design tokens as --bsa-* (checked values only, see theme-tokens.ts), before the extension's sheet.
  const css = tokenCss(tokens);
  return `<!doctype html><html lang="de" data-theme="${theme === 'dark' ? 'dark' : 'light'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${attr(csp)}">${css ? `<style>${css}</style>` : ''}${style ? `<link rel="stylesheet" href="${attr(base + style)}">` : ''}</head><body><script nonce="${attr(nonce)}" data-face-nonce="${attr(faceNonce)}" src="${attr(runtime)}"></script></body></html>`;
}

export class ExtFrame {
  readonly el: HTMLIFrameElement;
  private port: MessagePort | null = null;
  private readonly queue: ToFrame[] = [];
  private closed = false;
  /** The extension's script as text (the frame cannot fetch: opaque origin, no network). */
  private readonly code: Promise<string | null>;

  constructor(private readonly o: FrameOptions, theme: 'light' | 'dark') {
    this.code = fetch(extBase(o.extId) + o.script, { credentials: 'same-origin', cache: 'no-cache' })
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null);
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts');
    f.setAttribute('title', o.title);
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.setAttribute('loading', 'eager');
    f.className = o.hidden ? 'ext-frame hidden' : 'ext-frame';
    if (o.hidden) f.setAttribute('aria-hidden', 'true');
    f.srcdoc = frameDocument(o.extId, o.style, theme, undefined, undefined, appTokens());
    f.addEventListener('load', () => void this.connect());
    this.el = f;
  }

  /**
   * Hands a port and the extension's code over after the frame document loaded. A frame that loads again (moved in
   * the page) gets a new port; the page sends its init again when the runtime says ready.
   */
  private async connect(): Promise<void> {
    const code = await this.code;
    const w = this.el.contentWindow;
    if (this.closed || !w || code === null) return;
    this.port?.close();
    const ch = new MessageChannel();
    this.port = ch.port1;
    ch.port1.onmessage = (e: MessageEvent) => {
      if (this.closed) return;
      const m = e.data as FromFrame;
      // Oversized or malformed messages are dropped.
      try {
        if (JSON.stringify(m).length > MAX_FRAME_MESSAGE) return;
      } catch {
        return;
      }
      if (m && typeof m === 'object' && typeof (m as { type?: unknown }).type === 'string') this.o.onMessage(m);
    };
    // The frame's origin is opaque ("null"), so the target cannot be named; the message carries only the port and goes
    // to this frame's window directly (it cannot navigate anywhere else, frame-src 'none').
    w.postMessage({ type: 'bsa-port' }, '*', [ch.port2]);
    ch.port1.postMessage({ type: 'code', code } satisfies ToFrame);
    for (const m of this.queue.splice(0)) ch.port1.postMessage(m);
    this.watchViewport();
    this.watchTheme();
  }

  private untheme: (() => void) | null = null;
  private lastTheme = '';

  /**
   * 9.0.0 (design audit P3.8): the frame follows the page's theme and tokens live (Einstellungen › Aussehen, an own
   * accent, "auto" when the system switches), instead of keeping the theme it was made with.
   */
  private watchTheme(): void {
    this.untheme?.();
    if (this.o.hidden || typeof MutationObserver !== 'function') return;
    const report = (): void => {
      const m = { type: 'theme', theme: shownTheme(), tokens: appTokens() } satisfies ToFrame;
      const key = JSON.stringify(m);
      if (key === this.lastTheme) return;
      this.lastTheme = key;
      this.send(m);
    };
    const mo = new MutationObserver(report);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
    mq?.addEventListener('change', report);
    this.lastTheme = '';
    report();
    this.untheme = () => {
      mo.disconnect();
      mq?.removeEventListener('change', report);
    };
  }

  private lastViewport = -1;
  private unwatch: (() => void) | null = null;

  /**
   * 8.8.0: tells the frame how high the visible pane is, now and whenever it changes (phone keyboard, full screen,
   * window size). The frame grows with its content, so inside it 100vh is the frame's own height and says nothing.
   */
  private watchViewport(): void {
    this.unwatch?.();
    if (this.o.hidden) return;
    const pane = scrollPane(this.el);
    const report = (): void => {
      const px = visibleHeight(pane);
      if (px === this.lastViewport || px <= 0) return;
      this.lastViewport = px;
      this.send({ type: 'viewport', px });
    };
    // The visual viewport also resizes with the window; the window is only the fallback without it.
    const target = window.visualViewport ?? window;
    target.addEventListener('resize', report);
    const ro = pane && typeof ResizeObserver === 'function' ? new ResizeObserver(report) : null;
    if (pane) ro?.observe(pane);
    this.lastViewport = -1;
    report();
    this.unwatch = () => {
      target.removeEventListener('resize', report);
      ro?.disconnect();
    };
  }

  send(m: ToFrame): void {
    if (this.closed) return;
    if (this.port) this.port.postMessage(m);
    else this.queue.push(m);
  }

  destroy(): void {
    this.unwatch?.();
    this.untheme?.();
    this.closed = true;
    this.port?.close();
    this.el.remove();
  }
}

/** 8.8.0: the nearest ancestor that scrolls (the pane the frame is shown in), or null. */
function scrollPane(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === 'auto' || oy === 'scroll') return p;
  }
  return null;
}

/** 8.8.0: the visible height for the frame: its scrolling pane, at most what the screen shows (keyboard open). */
function visibleHeight(pane: HTMLElement | null): number {
  const screen = window.visualViewport?.height ?? window.innerHeight;
  return Math.round(pane ? Math.min(screen, pane.clientHeight) : screen);
}
