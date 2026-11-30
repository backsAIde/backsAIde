/**
 * Cleans HTML an extension hands over (6.9). Two uses:
 *
 * - `page`: code block output and reading-view additions shown in the page. Only a fixed set of formatting elements
 *   survives, with few attributes; no scripts, styles, event handlers, forms, frames, images or links to anywhere: a
 *   link may only name a note (`data-link`), which the page opens itself. Class names are kept only when they start
 *   with `bsa-x-` (the page styles those), so an extension cannot dress up as parts of the app.
 * - `frame`: the interface an extension's worker describes for its own frame (review 6.9c, R69C-4: extension code never
 *   runs in a document; our frame runtime draws what the worker sends). Inside the isolated frame a few interactive
 *   elements are allowed (inputs, text areas, choice lists, buttons) and the extension's own class names and ids, plus
 *   `data-action`, `data-id` and `data-terminal` for events and the terminal widget of the runtime (8.4.0: and
 *   `data-face` with one of the four face names for its face widget, `data-submit="enter"` on a text area and
 *   `data-filedrop` for a box that takes images).
 *
 * Both: elements in DROP go with their whole content (frames of every kind, `portal`, `srcdoc` never survives because
 * no attribute is copied unless it is on the allow list); every other unknown element is unwrapped and its descendants
 * are checked one by one. Built over DOM APIs, never by string surgery.
 */

import { isFaceName } from './face-state.js';

export type SanitizeMode = 'page' | 'frame';

const ALLOWED = new Set(['p', 'div', 'span', 'b', 'i', 'em', 'strong', 'code', 'pre', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'small', 'del', 's', 'mark', 'blockquote', 'sup', 'sub', 'details', 'summary', 'input', 'label', 'button']);
const FRAME_ONLY = new Set(['section', 'main', 'header', 'footer', 'nav', 'textarea', 'select', 'option', 'caption', 'col', 'colgroup', 'dl', 'dt', 'dd', 'kbd', 'samp', 'abbr', 'u', 'progress']);
/** Elements whose whole content goes (not only the tag). */
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'applet', 'portal', 'fencedframe', 'frame', 'frameset', 'svg', 'math', 'template', 'noscript', 'link', 'meta', 'base', 'form', 'img', 'video', 'audio', 'source', 'track', 'picture', 'canvas', 'slot', 'dialog']);
const MAX_NODES = 20_000;
const INPUT_TYPES = new Set(['checkbox', 'text', 'number', 'radio', 'search']);

function cleanAttrs(el: Element, out: Element, mode: SanitizeMode): void {
  const tag = el.tagName.toLowerCase();
  for (const a of [...el.attributes]) {
    const n = a.name.toLowerCase();
    const v = a.value;
    if (n === 'class') {
      const ok = mode === 'frame' ? /^[A-Za-z][A-Za-z0-9_-]{0,40}$/ : /^bsa-x-[a-z0-9-]{1,40}$/;
      const keep = v.split(/\s+/).filter((c) => ok.test(c)).slice(0, 8);
      if (keep.length) out.setAttribute('class', keep.join(' '));
    } else if ((n === 'colspan' || n === 'rowspan') && /^\d{1,2}$/.test(v)) out.setAttribute(n, v);
    else if (n === 'title' && v.length <= 300) out.setAttribute('title', v);
    else if ((n === 'data-link' || n === 'data-tag') && v.length <= 400) out.setAttribute(n, v);
    else if ((n === 'data-line' || n === 'data-command') && /^[a-z0-9:-]{1,60}$/i.test(v)) out.setAttribute(n, v);
    else if (n === 'open' && tag === 'details') out.setAttribute('open', '');
    else if (tag === 'input' && n === 'checked') out.setAttribute('checked', '');
    else if (mode === 'frame') frameAttr(tag, n, v, out);
  }
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    out.setAttribute('type', mode === 'frame' && INPUT_TYPES.has(type) ? type : 'checkbox');
    if (mode === 'page') out.setAttribute('disabled', '');
  }
  if (tag === 'button') out.setAttribute('type', 'button');
}

/** Attributes of the frame interface: ids, events, form values. Never URLs, styles or handlers. */
function frameAttr(tag: string, n: string, v: string, out: Element): void {
  const id = /^[A-Za-z][A-Za-z0-9_-]{0,60}$/;
  if ((n === 'id' || n === 'for' || n === 'data-id' || n === 'data-action' || n === 'data-terminal' || n === 'name') && id.test(v)) out.setAttribute(n, v);
  // 8.4.0: the runtime's face widget, only with one of its four face names.
  else if (n === 'data-face' && isFaceName(v)) out.setAttribute(n, v);
  // 8.4.0: a text area that reports Enter (without Shift) like a one-line field; only this one value, only on textarea.
  else if (n === 'data-submit' && tag === 'textarea' && v === 'enter') out.setAttribute(n, v);
  // 8.4.0: a box that takes a dropped or pasted image like a terminal widget (the runtime reports `terminal.file`).
  else if (n === 'data-filedrop' && id.test(v)) out.setAttribute(n, v);
  else if ((n === 'value' || n === 'placeholder' || n === 'aria-label' || n === 'label') && v.length <= 4000) out.setAttribute(n, v);
  else if ((n === 'min' || n === 'max' || n === 'step' || n === 'maxlength' || n === 'rows' || n === 'cols' || n === 'size') && /^-?\d{1,7}$/.test(v)) out.setAttribute(n, v);
  else if ((n === 'disabled' || n === 'readonly' || n === 'selected' || n === 'multiple') && (tag === 'input' || tag === 'button' || tag === 'textarea' || tag === 'select' || tag === 'option')) out.setAttribute(n, '');
  // 7.4.4: accessibility and input hints, each only with a fixed set of values (the UI review found the cockpit's
  // status lines, current tab and input hints stripped here).
  else if (FRAME_ENUMS[n]?.has(v.toLowerCase())) out.setAttribute(n, v.toLowerCase());
}

const FRAME_ENUMS: Partial<Record<string, ReadonlySet<string>>> = Object.assign(Object.create(null) as object, {
  role: new Set(['status', 'alert', 'group', 'region', 'note', 'tab', 'tablist', 'tabpanel', 'toolbar']),
  'aria-live': new Set(['polite', 'off']),
  'aria-current': new Set(['true', 'false', 'page', 'step']),
  'aria-hidden': new Set(['true', 'false']),
  'aria-pressed': new Set(['true', 'false']),
  'aria-selected': new Set(['true', 'false']),
  'aria-expanded': new Set(['true', 'false']),
  autocomplete: new Set(['on', 'off']),
  spellcheck: new Set(['true', 'false']),
});

/** The clean content as an element of `doc` (its children are the result). */
export function sanitizeExtNodes(html: string, doc: Document = document, mode: SanitizeMode = 'page'): HTMLElement {
  const tpl = doc.createElement('template');
  tpl.innerHTML = html.slice(0, 512 * 1024);
  const target = doc.createElement('div');
  let count = 0;
  const walk = (from: Node, to: Element): void => {
    for (const child of [...from.childNodes]) {
      if (++count > MAX_NODES) return;
      if (child.nodeType === 3) {
        to.appendChild(doc.createTextNode(child.textContent ?? ''));
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const tag = el.tagName.toLowerCase();
      if (DROP.has(tag) || (mode === 'page' && (tag === 'textarea' || tag === 'select'))) continue;
      if (!ALLOWED.has(tag) && !(mode === 'frame' && FRAME_ONLY.has(tag))) {
        walk(el, to);
        continue;
      }
      const out = doc.createElement(tag);
      cleanAttrs(el, out, mode);
      to.appendChild(out);
      if (tag !== 'input' && tag !== 'br' && tag !== 'hr') walk(el, out);
    }
  };
  walk(tpl.content, target);
  return target;
}

/** Returns clean HTML; `doc` is any Document of the page (tests pass happy-dom's). */
export function sanitizeExtHtml(html: string, doc: Document = document, mode: SanitizeMode = 'page'): string {
  return sanitizeExtNodes(html, doc, mode).innerHTML;
}
