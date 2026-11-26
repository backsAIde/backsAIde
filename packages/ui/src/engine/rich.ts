import { MODULE_OFF, mod, moduleOfKind } from '../app/modules.js';
import { t } from '../i18n.js';
import { mountBases } from '../bases/mount.js';
import { sanitizeCss, unescapeCssFully } from '@backsaide/core';

/**
 * Math, diagrams and PDF pages in rendered notes (6.5). The renderer (render.ts) only writes placeholders with the
 * source as escaped text in a data attribute; this module draws them after the HTML is in the page. The libraries load
 * on first use (each a chunk of its own), from this server only; nothing is fetched from elsewhere.
 *
 * - Math with KaTeX: `trust: false` (no \href, \url, \includegraphics, \htmlClass …), limits for macro expansion and
 *   size, errors shown as text. KaTeX writes only its own spans.
 * - Mermaid: `securityLevel: 'strict'`, no HTML labels (`htmlLabels: false`, so no foreignObject), then our own
 *   allow-list clean-up of the SVG (elements, attributes, no events, links only inside the drawing, styles through the
 *   CSS sanitiser) before it enters the page as a DOM tree. No iframe: the page allows no frames (CSP frame-src 'none'),
 *   also in the Android WebView. Script in the SVG could not run anyway (CSP script-src 'self').
 * - PDF pages of embeds with pdf.js (pdf/pdf.ts).
 */

type Katex = typeof import('katex');
type Mermaid = (typeof import('mermaid'))['default'];

let katexP: Promise<Katex> | null = null;
let mermaidP: Promise<Mermaid> | null = null;
let mermaidN = 0;

function loadKatex(): Promise<Katex> {
  katexP ??= import('katex').then((m) => {
    if (typeof document !== 'undefined' && !document.querySelector('link[data-katex]')) {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = './katex.css';
      l.dataset.katex = '1';
      document.head.appendChild(l);
    }
    return (m as unknown as { default?: Katex }).default ?? m;
  });
  return katexP;
}

function dark(): boolean {
  const t = document.documentElement.dataset.theme;
  return t === 'dark' || (t !== 'light' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
}

function loadMermaid(): Promise<Mermaid> {
  mermaidP ??= import('mermaid').then((m) => {
    const mermaid = m.default;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      theme: dark() ? 'dark' : 'default',
      maxTextSize: 50_000,
      maxEdges: 500,
      fontFamily: 'system-ui, sans-serif',
      deterministicIds: true,
    });
    return mermaid;
  });
  return mermaidP;
}

export function renderMath(el: HTMLElement, katex: Katex): void {
  const tex = el.dataset.tex ?? '';
  try {
    katex.render(tex, el, { displayMode: el.classList.contains('math-block'), throwOnError: false, trust: false, strict: 'ignore', maxSize: 50, maxExpand: 1000, output: 'htmlAndMathml' });
    el.dataset.done = '1';
  } catch {
    el.textContent = tex;
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ALLOWED = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textpath', 'defs', 'marker', 'style', 'title', 'desc', 'clippath', 'lineargradient', 'radialgradient', 'stop', 'use', 'symbol', 'pattern', 'mask']);
const URLISH = /url\s*\(|expression|javascript:|@import|behaviou?r/i;

/**
 * Cleans an SVG (Mermaid's output, or anything) to drawing elements only: no script, no foreignObject, no event
 * attributes, no links out of the drawing (href only `#id`), styles through the CSS sanitiser. Returns a DOM tree for
 * this document, or null when nothing usable is left.
 */
export function cleanSvg(markup: string): SVGSVGElement | null {
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName.toLowerCase() !== 'svg' || root.namespaceURI !== SVG_NS || doc.querySelector('parsererror')) return null;
  const walk = (el: Element): void => {
    for (const child of [...el.children]) {
      const name = child.localName.toLowerCase();
      if (!ALLOWED.has(name) || child.namespaceURI !== SVG_NS) {
        child.remove();
        continue;
      }
      walk(child);
    }
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      const v = a.value;
      if (n.startsWith('on') || n === 'formaction' || n === 'src' || n.startsWith('xmlns:') && n !== 'xmlns:xlink') el.removeAttribute(a.name);
      else if (n === 'href' || n === 'xlink:href') {
        if (!/^#[A-Za-z0-9_:.-]+$/.test(v)) el.removeAttribute(a.name);
      } else if (n === 'style') {
        // Escapes resolved first (review 6.5c, R65C-8); what stays is written back without any escape.
        const plain = unescapeCssFully(v);
        if (URLISH.test(plain)) el.removeAttribute(a.name);
        else if (plain !== v) el.setAttribute(a.name, plain);
      } else if (/url\s*\(/i.test(unescapeCssFully(v)) && !/^url\(#[A-Za-z0-9_:.-]+\)$/.test(v.trim())) el.removeAttribute(a.name);
      else if (/javascript:|data:/i.test(unescapeCssFully(v))) el.removeAttribute(a.name);
    }
    if (el.localName.toLowerCase() === 'style') el.textContent = scopedCss(sanitizeCss(el.textContent ?? '').css, root.getAttribute('id') ?? '');
  };
  walk(root);
  return document.importNode(root, true) as unknown as SVGSVGElement;
}

/**
 * Only rules that apply inside the drawing stay (review 6.5, R65-7): every selector must start with `#<id of the svg>`,
 * as Mermaid writes them; `@keyframes` stay (they style nothing by themselves), all other at-rules and every rule for the
 * rest of the page go. Review 6.5c (R65C-7): a rule with a nested block (native CSS nesting could reach `:root:has(&)`),
 * any mention of `:root`, `html`, `body` or `:has(`, and fixed or sticky positioning (an overlay over the page) go as
 * well; the diagram box itself clips what is drawn (`contain: paint` in the page CSS).
 */
export function scopedCss(css: string, id: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(id)) return '';
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  let prelude = '';
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '{') {
      if (depth === 0) {
        prelude = css.slice(start, i).trim();
        start = i;
      }
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth < 0) return out.join('\n');
      if (depth === 0) {
        const block = css.slice(start, i + 1);
        const scoped = prelude.split(',').every((s) => new RegExp(`^#${id}(\\s|>|$)`).test(s.trim()));
        const escapes = /\{|:root|\bhtml\b|\bbody\b|:has\s*\(|position\s*:\s*(fixed|sticky)/i.test(`${prelude} ${block.slice(1, -1)}`);
        if (/^@(-webkit-)?keyframes\s+[A-Za-z0-9_-]+$/.test(prelude)) out.push(`${prelude}${block}`);
        else if (!prelude.startsWith('@') && prelude && scoped && !escapes) out.push(`${prelude}${block}`);
        start = i + 1;
      }
    }
  }
  return out.join('\n');
}

async function renderMermaid(el: HTMLElement): Promise<void> {
  const src = el.dataset.mermaid ?? '';
  if (!src.trim()) return;
  el.dataset.done = '1';
  const id = `bsa-mmd-${++mermaidN}`;
  try {
    const mermaid = await loadMermaid();
    const { svg } = await mermaid.render(id, src);
    const clean = cleanSvg(svg);
    if (!clean) return;
    // Internal links (`class A internal-link`): the node's text names the note.
    for (const node of clean.querySelectorAll('.internal-link')) {
      const name = node.textContent?.trim() ?? '';
      if (name) {
        node.setAttribute('data-link', name);
        node.setAttribute('role', 'link');
      }
    }
    el.replaceChildren(clean);
    el.classList.add('drawn');
  } catch (e) {
    const msg = document.createElement('p');
    msg.className = 'warn';
    msg.textContent = `Mermaid: ${e instanceof Error ? e.message.split('\n')[0]?.slice(0, 200) ?? '' : 'Fehler'}`;
    el.appendChild(msg);
  } finally {
    // Mermaid measures text in temporary elements; leftovers go.
    document.getElementById(`d${id}`)?.remove();
  }
}

/** Draws math, Mermaid diagrams and PDF pages inside `root` (the reading view, a widget, a preview). */
export function hydrate(root: HTMLElement | null): void {
  if (!root || typeof document === 'undefined') return;
  // 8.0.0: blocks of a module that is off stay as they are written (their source), with a short note; nothing is lost.
  for (const el of root.querySelectorAll<HTMLElement>('.base-embed:not([data-mounted])')) {
    if (mod(moduleOfKind(el.dataset.kind))) continue;
    el.dataset.mounted = '1';
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = t(MODULE_OFF);
    el.replaceChildren(note);
    const src = el.dataset.src ?? (el.dataset.path ? `![[${el.dataset.path}]]` : '');
    if (src) {
      const pre = document.createElement('pre');
      pre.textContent = src;
      el.appendChild(pre);
    }
  }
  // Live views of Bases, Dataview and Tasks blocks (6.7).
  mountBases(root);
  if (mod('formeln')) {
    const math = [...root.querySelectorAll<HTMLElement>('.math[data-tex]:not([data-done])')];
    if (math.length) void loadKatex().then((k) => math.forEach((m) => renderMath(m, k))).catch(() => undefined);
    for (const m of root.querySelectorAll<HTMLElement>('.mermaid-block[data-mermaid]:not([data-done])')) void renderMermaid(m);
  }
  const pdfs = mod('pdf') ? [...root.querySelectorAll<HTMLElement>('.pdf-embed[data-pdf]:not([data-done])')] : [];
  if (pdfs.length) void import('../pdf/pdf.js').then((p) => pdfs.forEach((d) => void p.embedPage(d))).catch(() => undefined);
}
