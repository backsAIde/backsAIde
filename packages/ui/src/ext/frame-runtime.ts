import { createFaces } from './frame-face.js';
import { workerMain } from './frame-worker.js';
import type { FromFrame, FromWorker, ToFrame, ToWorker, UiEvent } from './protocol.js';
import { sanitizeExtNodes } from './sanitize.js';
import { tokenCss } from './theme-tokens.js';

/**
 * Runs inside every extension frame (6.9; worker model since review 6.9c, R69C-4), bundled on its own as
 * `ext/_runtime/frame.js`. It is the only script of the frame document (CSP `script-src 'nonce-…'`, the nonce known only
 * to this document): extension code never runs in a document. The frame is a srcdoc iframe with
 * `sandbox="allow-scripts"` (opaque origin, no cookies, no storage, no page access) and a CSP without network.
 *
 * The page hands over one MessageChannel port and then the extension's script as text. This runtime starts it in a
 * dedicated Worker from a Blob (`worker-src blob:`), with `workerMain` in front, which offers the extension `bsa`. A
 * Worker has no DOM, no frames and no WebRTC (R69C-4: a child frame of the old document model ran the extension's script
 * again without the runtime and reached a STUN server). The runtime relays the page protocol between port and worker,
 * draws the interface the worker describes (HTML cleaned by `sanitizeExtNodes` in frame mode, no frames, no `srcdoc`,
 * no scripts, no styles, no URLs) and reports clicks and inputs back. Its terminal widget (xterm.js) is loaded from
 * `ext/_runtime/terminal.js` with the document's nonce only when the interface asks for one.
 */

/** Defence in depth: nothing in this document should ever see WebRTC, shadow roots or new frames. */
function noWebRtc(w: Window): void {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceTransport', 'RTCRtpSender', 'RTCRtpReceiver', 'RTCSctpTransport']) {
    try {
      Object.defineProperty(w, name, { value: undefined, writable: false, configurable: false });
    } catch {
      /* already gone */
    }
  }
}
noWebRtc(window);
try {
  Object.defineProperty(Element.prototype, 'attachShadow', {
    value: () => {
      throw new Error('no shadow roots in extension frames');
    },
    writable: false,
    configurable: false,
  });
} catch {
  /* already locked */
}
// Frames never belong here (the cleaner drops them); one that appears anyhow is removed with its subtree. 8.4.0: the
// only exception is the face widget's own frame, known by identity (made by frame-face.ts, never by markup).
const ownFrames = new WeakSet<Element>();
new MutationObserver((list) => {
  for (const m of list) {
    for (const n of m.addedNodes) {
      if (!(n instanceof Element)) continue;
      if (/^(iframe|frame|object|embed|portal|fencedframe)$/i.test(n.tagName)) {
        if (!ownFrames.has(n)) n.remove();
      } else for (const f of n.querySelectorAll('iframe, frame, object, embed, portal, fencedframe')) if (!ownFrames.has(f)) f.remove();
    }
  }
}).observe(document, { childList: true, subtree: true });

const own = document.currentScript as HTMLScriptElement | null;
const nonce = own?.nonce ?? '';
const runtimeDir = own?.src ? new URL('.', own.src).href : '';
const MAX_HTML = 512 * 1024;
const RELAY = new Set(['rpc', 'response', 'register', 'height']);
// 8.4.0 (N3): the face widget's document gets a nonce of its own (allowed by this frame's CSP), never this one.
const faceNonce = own?.dataset.faceNonce ?? '';
const faces = createFaces({ nonce: /^[A-Za-z0-9_-]{16,64}$/.test(faceNonce) ? faceNonce : '', runtimeDir, own: ownFrames });

let port: MessagePort | null = null;
/** 8.8.0: the runtime's own sheet for --bsa-vh, so the drawn DOM keeps no style attribute. */
let vhStyle: HTMLStyleElement | null = null;
/** 9.0.0: the runtime's own sheet for the page's design tokens (--bsa-*). */
let themeStyle: HTMLStyleElement | null = null;
let worker: Worker | null = null;
const toWorker: ToWorker[] = [];
let role = 'background';

function toPage(m: FromFrame): void {
  port?.postMessage(m);
}

// 7.1 (Pi test 21.11.2026): typing and clicking in a frame (Claude in the Agenten-Cockpit) never reached the page, so
// the idle sign-out ended a session someone was working in. Real input only (isTrusted), at most twice a minute; the
// extension's worker cannot send this message (it is not relayed).
let lastActivity = 0;
const activity = (e: Event): void => {
  if (!e.isTrusted || Date.now() - lastActivity < 30_000) return;
  lastActivity = Date.now();
  toPage({ type: 'activity' });
};
for (const ev of ['keydown', 'pointerdown', 'input', 'wheel', 'touchstart', 'paste', 'drop']) document.addEventListener(ev, activity, { capture: true, passive: true });

// 7.2 (Pi test 21.11.2026): an image dragged onto the cockpit opened in a new tab, and Ctrl+V with an image did nothing.
// A file dropped anywhere in the frame is caught (never opened by the browser); an image (png, jpeg, gif, webp, at most
// 10 MiB) dropped or pasted onto a terminal widget goes to the page as it is (only from real events, never from the
// worker), and the worker learns which widget got it; it then names the session (`terminal.file`), the page uploads.
const IMAGE_TYPE = /^image\/(png|jpeg|gif|webp)$/;
const MAX_IMAGE = 10 * 1024 * 1024;
const hasFiles = (d: DataTransfer | null): d is DataTransfer => d !== null && Array.from(d.types).includes('Files');
// 8.4.0: a chat input box marked `data-filedrop="<name>"` takes images the same way (the worker learns the name).
function widgetOf(t: EventTarget | null): string | null {
  const el = t instanceof Element ? t.closest<HTMLElement>('[data-terminal], [data-filedrop]') : null;
  const name = el?.dataset.terminal ?? el?.dataset.filedrop ?? '';
  return /^[A-Za-z0-9_-]{1,40}$/.test(name) ? name : null;
}
// 9.1.0: documents too (the server checks every file by its content; this only spares a useless upload). Phones often
// send no type for Markdown or CSV, so the name counts as well.
const DOC_NAME = /\.(pdf|docx|xlsx|pptx|odt|ods|odp|txt|md|markdown|csv|json)$/i;
const allowed = (x: File): boolean => IMAGE_TYPE.test(x.type) || DOC_NAME.test(x.name);
function handOver(widget: string, files: FileList): void {
  const f = Array.from(files).find((x) => allowed(x) && x.size > 0 && x.size <= MAX_IMAGE);
  const name = f ? (f.name || 'bild').slice(0, 200) : '';
  if (f) toPage({ type: 'file', file: f, name });
  sendWorker({ type: 'ui.event', kind: 'terminal.file', action: 'terminal', id: widget, value: name });
}
document.addEventListener('dragover', (e) => {
  if (!hasFiles(e.dataTransfer)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = widgetOf(e.target) ? 'copy' : 'none';
}, true);
document.addEventListener('drop', (e) => {
  if (!hasFiles(e.dataTransfer)) return;
  e.preventDefault();
  e.stopPropagation();
  const widget = widgetOf(e.target);
  if (e.isTrusted && widget) handOver(widget, e.dataTransfer.files);
}, true);
document.addEventListener('paste', (e) => {
  const widget = widgetOf(e.target);
  const data = e.clipboardData;
  // Text wins (a copied web page carries text and pictures); only a clipboard with an image and no text is an image.
  if (!e.isTrusted || !widget || !data || data.files.length === 0 || data.types.includes('text/plain')) return;
  if (!Array.from(data.files).some(allowed)) return;
  e.preventDefault();
  e.stopPropagation();
  handOver(widget, data.files);
}, true);

function sendWorker(m: ToWorker): void {
  if (worker) worker.postMessage(m);
  else toWorker.push(m);
}

/** Starts the extension's script in a Worker (once). */
function start(code: string): void {
  if (worker) return;
  const blob = new Blob([`(${String(workerMain)})();\n${code}`], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  worker = new Worker(url, { name: 'bsa-extension' });
  // The Blob URL is only for this one start; it goes once the worker spoke or after a while.
  const revoke = setTimeout(() => URL.revokeObjectURL(url), 10_000);
  worker.onmessage = (e: MessageEvent) => {
    clearTimeout(revoke);
    URL.revokeObjectURL(url);
    onWorker(e.data as FromWorker);
  };
  worker.onerror = (e: Event) => e.preventDefault();
  for (const m of toWorker.splice(0)) worker.postMessage(m);
  toPage({ type: 'ready' });
}

function onWorker(m: FromWorker): void {
  if (!m || typeof m !== 'object' || typeof (m as { type?: unknown }).type !== 'string') return;
  if (RELAY.has(m.type)) {
    toPage(m as FromFrame);
    return;
  }
  if (m.type === 'ui.render') render(m.html, m.target);
  else if (m.type === 'ui.set') setProps(m);
  else if (m.type === 'ui.terminal') void terminal(m.name, m.op, m.data);
  else if (m.type === 'ui.face') faces.update(m.id, m.state);
}

// ---- interface ----

/** The box the interface is drawn into (the runtime's own script tag stays outside it). */
let rootEl: HTMLElement | null = null;
function root(): HTMLElement {
  if (!rootEl) {
    rootEl = document.createElement('div');
    rootEl.className = 'bsa-root';
    document.body.appendChild(rootEl);
  }
  return rootEl;
}

function byId(id: unknown): HTMLElement | null {
  return typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,60}$/.test(id) ? document.getElementById(id) : null;
}

function render(html: unknown, target?: unknown): void {
  if (typeof html !== 'string' || html.length > MAX_HTML) return;
  const into = target === undefined ? root() : byId(target);
  if (!into) return;
  const clean = sanitizeExtNodes(html, document, 'frame');
  // Terminal widgets keep living when their box is drawn again with the same name.
  const keep = new Map<string, HTMLElement>();
  for (const t of into.querySelectorAll<HTMLElement>('[data-terminal]')) if (t.dataset.terminal) keep.set(t.dataset.terminal, t);
  for (const t of clean.querySelectorAll<HTMLElement>('[data-terminal]')) {
    const old = t.dataset.terminal ? keep.get(t.dataset.terminal) : undefined;
    if (old) t.replaceWith(old);
  }
  // 8.4.0: so does a face box with the same id and face.
  const faceKey = (el: HTMLElement): string => `${el.dataset.id ?? ''}|${el.dataset.face ?? ''}`;
  const keepFace = new Map<string, HTMLElement>();
  for (const f of into.querySelectorAll<HTMLElement>('[data-face]')) keepFace.set(faceKey(f), f);
  for (const f of clean.querySelectorAll<HTMLElement>('[data-face]')) {
    const old = keepFace.get(faceKey(f));
    if (old) f.replaceWith(old);
  }
  into.replaceChildren(...clean.childNodes);
  for (const t of into.querySelectorAll<HTMLElement>('[data-terminal]')) void mountTerminal(t);
  for (const f of into.querySelectorAll<HTMLElement>('[data-face]')) faces.mount(f);
  measure();
}

function setProps(m: Extract<FromWorker, { type: 'ui.set' }>): void {
  const el = byId(m.id);
  if (!el) return;
  if (typeof m.text === 'string') el.textContent = m.text.slice(0, MAX_HTML);
  if (typeof m.value === 'string' && 'value' in el) (el as HTMLInputElement).value = m.value.slice(0, 100_000);
  if (typeof m.checked === 'boolean' && el instanceof HTMLInputElement) el.checked = m.checked;
  if (typeof m.disabled === 'boolean') el.toggleAttribute('disabled', m.disabled);
  if (typeof m.hidden === 'boolean') el.hidden = m.hidden;
  if (typeof m.open === 'boolean' && el instanceof HTMLDetailsElement) el.open = m.open;
  measure();
}

let lastHeight = -1;
function measure(): void {
  if (role === 'background') return;
  requestAnimationFrame(() => {
    const h = Math.ceil(document.documentElement.scrollHeight);
    if (h === lastHeight) return;
    lastHeight = h;
    toPage({ type: 'height', px: Math.max(0, Math.min(4000, h + 4)) });
  });
}

function uiEvent(kind: UiEvent['kind'], e: Event): void {
  const t = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-action]') : null;
  if (!t) return;
  const ev: UiEvent = { type: 'ui.event', kind, action: t.dataset.action ?? '', id: t.dataset.id ?? t.id ?? '' };
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) ev.value = t.value.slice(0, 100_000);
  if (t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio')) ev.checked = t.checked;
  if (kind === 'click' && t instanceof HTMLButtonElement) e.preventDefault();
  sendWorker(ev);
}
document.addEventListener('click', (e) => uiEvent('click', e));
document.addEventListener('input', (e) => uiEvent('input', e));
document.addEventListener('change', (e) => uiEvent('change', e));
// 7.4.4 (UI review): Enter and Escape in a one-line field of the interface reach the worker as a click with the action
// `enter` or `escape` (with the field's id and value), so a question row can be answered or left from the keyboard.
// 8.4.0: so do they in a text area marked `data-submit="enter"` (a chat input); Shift+Enter stays a new line there.
function submitsOnKey(e: KeyboardEvent): boolean {
  if (!e.isTrusted || e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape') || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  const t = e.target;
  if (t instanceof HTMLTextAreaElement) return !!t.dataset.action && t.dataset.submit === 'enter';
  return t instanceof HTMLInputElement && !!t.dataset.action && /^(text|search|number)$/.test(t.type);
}
document.addEventListener('keydown', (e) => {
  if (!submitsOnKey(e)) return;
  const t = e.target as HTMLInputElement | HTMLTextAreaElement;
  e.preventDefault();
  sendWorker({ type: 'ui.event', kind: 'click', action: e.key === 'Enter' ? 'enter' : 'escape', id: t.dataset.id ?? t.id, value: t.value.slice(0, 100_000) });
});
new ResizeObserver(() => measure()).observe(document.documentElement);

// ---- terminal widget (xterm.js, loaded on demand with this document's nonce) ----

interface TermOptions {
  fontSize?: number;
  theme?: Record<string, string>;
}
interface TermApi {
  open(el: HTMLElement, onInput: (d: string) => void, onResize: (cols: number, rows: number) => void, onLink: (url: string) => void, onScreen: (text: string) => void, onFiles: (files: FileList) => void): { write(d: string): void; reset(): void; focus(): void; size(): { cols: number; rows: number }; options(o: TermOptions): void };
}
type TermInstance = ReturnType<TermApi['open']>;
const terms = new Map<string, TermInstance>();
let termApi: Promise<TermApi | null> | null = null;
/** 7.1: what arrives for a widget before it is mounted (a re-attached session sends its output at once). */
const pending = new Map<string, { data: string; options: TermOptions | null }>();
const PENDING_MAX = 512 * 1024;
const THEME_KEYS = new Set(['background', 'foreground', 'cursor', 'cursorAccent', 'selectionBackground', 'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite']);

/** Font size 10 to 28 and known colour names with #rrggbb values; everything else is dropped. */
function termOptions(raw: unknown): TermOptions | null {
  if (typeof raw !== 'string' || raw.length > 4000) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof o !== 'object' || o === null) return null;
  const r = o as { fontSize?: unknown; theme?: unknown };
  const out: TermOptions = {};
  if (typeof r.fontSize === 'number' && Number.isFinite(r.fontSize)) out.fontSize = Math.max(10, Math.min(28, Math.round(r.fontSize)));
  if (typeof r.theme === 'object' && r.theme !== null) {
    const theme: Record<string, string> = {};
    for (const [k, v] of Object.entries(r.theme as Record<string, unknown>)) if (THEME_KEYS.has(k) && typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) theme[k] = v;
    out.theme = theme;
  }
  return out;
}

function loadTerminal(): Promise<TermApi | null> {
  termApi ??= new Promise((resolve) => {
    if (!runtimeDir) return resolve(null);
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${runtimeDir}terminal.css`;
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.nonce = nonce;
    s.src = `${runtimeDir}terminal.js`;
    s.onload = () => resolve((window as unknown as { __bsaTerminal?: TermApi }).__bsaTerminal ?? null);
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
  return termApi;
}

async function mountTerminal(el: HTMLElement): Promise<void> {
  const name = el.dataset.terminal ?? '';
  if (!name || el.dataset.mounted === '1') return;
  el.dataset.mounted = '1';
  const api = await loadTerminal();
  if (!api) return;
  const t = api.open(
    el,
    (d) => sendWorker({ type: 'ui.event', kind: 'terminal.input', action: 'terminal', id: name, value: d }),
    (cols, rows) => sendWorker({ type: 'ui.event', kind: 'terminal.resize', action: 'terminal', id: name, cols, rows }),
    (url) => {
      if (typeof url === 'string' && url.length <= 4096 && /^https:\/\//i.test(url)) toPage({ type: 'link', url });
    },
    // 7.7.1: the last lines on the screen (for a status line); only to the frame's own worker, never to the page.
    (text) => sendWorker({ type: 'ui.event', kind: 'terminal.screen', action: 'terminal', id: name, value: String(text).slice(0, 2000) }),
    // 9.1.0: the "+" of the phone's input line hands a picked picture over like a drop onto the terminal.
    (files) => handOver(name, files),
  );
  terms.set(name, t);
  const early = pending.get(name);
  pending.delete(name);
  if (early?.options) t.options(early.options);
  if (early?.data) t.write(early.data);
  const s = t.size();
  sendWorker({ type: 'ui.event', kind: 'terminal.resize', action: 'terminal', id: name, cols: s.cols, rows: s.rows });
}

async function terminal(name: unknown, op: unknown, data?: unknown): Promise<void> {
  if (typeof name !== 'string') return;
  const t = terms.get(name);
  if (!t) {
    // 7.1: keep output and options until the widget is there (it mounts asynchronously).
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(name) || pending.size > 16) return;
    const p = pending.get(name) ?? { data: '', options: null };
    if (op === 'write' && typeof data === 'string') p.data = (p.data + data).slice(-PENDING_MAX);
    else if (op === 'reset') p.data = '';
    else if (op === 'options') p.options = termOptions(data) ?? p.options;
    pending.set(name, p);
    return;
  }
  if (op === 'write' && typeof data === 'string') t.write(data);
  else if (op === 'reset') t.reset();
  else if (op === 'focus') t.focus();
  else if (op === 'options') {
    const o = termOptions(data);
    if (o) t.options(o);
  }
}

// ---- the page ----

// The page sends the port once; anything else that arrives on window is ignored.
window.addEventListener('message', (e: MessageEvent) => {
  if (port || e.source !== window.parent || !e.data || (e.data as { type?: unknown }).type !== 'bsa-port' || !e.ports[0]) return;
  port = e.ports[0];
  port.onmessage = (ev: MessageEvent) => {
    const m = ev.data as ToFrame;
    if (!m || typeof m !== 'object') return;
    if (m.type === 'code') {
      if (typeof m.code === 'string') start(m.code);
      return;
    }
    if (m.type === 'viewport') {
      // 8.8.0: a number in a sane range only; the cockpit sizes its terminal on phones with it.
      if (typeof m.px === 'number' && Number.isFinite(m.px)) {
        if (!vhStyle) (document.head ?? document.documentElement).append((vhStyle = document.createElement('style')));
        vhStyle.textContent = `:root{--bsa-vh:${Math.round(Math.max(120, Math.min(4000, m.px)))}px}`;
      }
      return;
    }
    if (m.type === 'theme') {
      // 9.0.0 (design audit P3.8): the page's theme and tokens, live; checked again here (the page is trusted, the
      // values still only ever become a colour or a length in the runtime's own sheet).
      document.documentElement.dataset.theme = m.theme === 'dark' ? 'dark' : 'light';
      if (!themeStyle) (document.head ?? document.documentElement).append((themeStyle = document.createElement('style')));
      themeStyle.textContent = tokenCss(m.tokens);
      return;
    }
    if (m.type === 'init') role = m.role;
    sendWorker(m);
  };
});
