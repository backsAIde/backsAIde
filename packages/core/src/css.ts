/**
 * CSS snippets (Obsidian's `.obsidian/snippets`) and `cssclasses`: only CSS, never script, never a foreign address.
 *
 * The page enforces the same with its Content Security Policy (`img-src 'self' data:`, `font-src` and `connect-src`
 * 'self', no `unsafe-eval`); this sanitiser is the second layer and keeps the stored text honest. It works on the CSS
 * after resolving escapes (`u\72l(` is `url(`), drops comments, and then
 *
 * - keeps only the at-rules `@media`, `@supports`, `@font-face` (its `src` goes through the address check below, so
 *   only own-origin fonts), `@keyframes` and `@layer`, and removes every other one (`@import`, `@namespace`,
 *   `@charset`, `@-moz-document`, …) with its block, repeated until nothing changes (review 6.6c, R66C-4),
 * - removes every declaration that loads something (`url(`, `image-set(`, `image(`, `src(`, `-webkit-image-set(`,
 *   `cross-fade(`, `element(`) unless every address in it is an own-origin path (`/…` without `//`, or a relative path
 *   without a scheme) or a `data:image/…` address that is not SVG,
 * - removes old script hooks (`expression(`, `behavior:`, `-moz-binding`, `javascript:`, `vbscript:`),
 * - removes `<` so the text can never close the `<style>` element it is put into,
 * - limits the size.
 *
 * What it removes is reported, so the page can tell the person.
 */

export const MAX_SNIPPET = 64 * 1024;
export const MAX_SNIPPETS = 30;

const LOADERS = /(?:url|image-set|-webkit-image-set|image|src|cross-fade|element)\s*\(/gi;
const SCRIPTISH = /expression\s*\(|behaviou?r\s*:|-moz-binding|javascript\s*:|vbscript\s*:|livescript\s*:/i;
/** At-rules a snippet may use (review 6.6c, R66C-4: an allow list instead of a list of bad ones). */
const ALLOWED_AT = new Set(['media', 'supports', 'font-face', 'keyframes', 'layer']);
const AT_NAME = /@([-\w\u0080-￿]*)/y;
const NEWLINE = /[\n\r\f]/;

/**
 * Removes every at-rule that is not allowed, in one pass from left to right: the statement up to its `;` or, for a
 * rule with a block, the whole block with everything nested in it. Strings are skipped (no escapes are left at this
 * point, so a string ends at its quote or at a line break, as in the browser); brackets keep a `;` inside them.
 */
function dropAtRules(css: string, removed: string[]): string {
  let out = '';
  let quote = '';
  let i = 0;
  while (i < css.length) {
    const ch = css[i] ?? '';
    if (quote) {
      if (ch === quote || NEWLINE.test(ch)) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '@') {
      AT_NAME.lastIndex = i;
      const name = AT_NAME.exec(css)?.[1] ?? '';
      if (ALLOWED_AT.has(name.toLowerCase())) {
        out += `@${name}`;
        i += name.length + 1;
        continue;
      }
      let j = i + name.length + 1;
      let braces = 0;
      let parens = 0;
      let q = '';
      for (; j < css.length; j++) {
        const c = css[j] ?? '';
        if (q) {
          if (c === q || NEWLINE.test(c)) q = '';
        } else if (c === '"' || c === "'") q = c;
        else if (c === '(') parens++;
        else if (c === ')') parens = Math.max(0, parens - 1);
        else if (parens > 0) continue;
        else if (c === '{') braces++;
        else if (c === '}') {
          // The end of the block this statement stands in: the statement ends before it.
          if (braces === 0) break;
          if (--braces === 0) {
            j++;
            break;
          }
        } else if (c === ';' && braces === 0) {
          j++;
          break;
        }
      }
      removed.push(`@${name}`);
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** Resolves CSS escapes (`\75` and `\u`), so checks see what the browser will see. */
export function unescapeCss(css: string): string {
  return css.replace(/\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([^\n\r\f0-9a-fA-F])/g, (_all, hex: string | undefined, ch: string | undefined) => {
    if (hex !== undefined) {
      const cp = parseInt(hex, 16);
      return cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff) ? '�' : String.fromCodePoint(cp);
    }
    return ch ?? '';
  });
}

/**
 * Resolves escapes until nothing changes, then drops every backslash that is left (review 6.5c, R65C-6/6b/8): the
 * result holds no escape at all, so the browser reads exactly the text the checks saw, however often it was escaped
 * (`\\\\75rl(` is `url(` after two passes). Plain characters stand for themselves in CSS, so a normal snippet keeps
 * its meaning (`content: "\201C"` becomes `content: "“"`).
 */
export function unescapeCssFully(css: string): string {
  let cur = css;
  for (let i = 0; i < 16; i++) {
    const next = unescapeCss(cur);
    if (next === cur) break;
    cur = next;
  }
  return cur.replace(/\\/g, '');
}

/** May a `url(...)` value load this address? Own origin only (and inline raster pictures). */
export function allowedCssUrl(raw: string): boolean {
  const v = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (v === '') return false;
  if (/^data:/i.test(v)) return /^data:image\/(png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/=\s]*$/i.test(v);
  // A scheme (http:, https:, ftp:, blob:, ...) or a protocol-relative address is foreign; a backslash could become one.
  if (/^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('//') || v.includes('\\')) return false;
  return /^[A-Za-z0-9_\-./%?=&#~]+$/.test(v) && !v.includes('//');
}

/** Every address in one declaration, or null when something in it cannot be read as an address. */
function addresses(decl: string): string[] | null {
  const out: string[] = [];
  LOADERS.lastIndex = 0;
  for (let m = LOADERS.exec(decl); m; m = LOADERS.exec(decl)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < decl.length && depth > 0; i++) {
      if (decl[i] === '(') depth++;
      else if (decl[i] === ')') depth--;
    }
    if (depth !== 0) return null;
    const inner = decl.slice(start, i - 1);
    // image-set("a.png" 1x, url(b.png) 2x) and friends: the plain strings in it are addresses too.
    if (/^url\s*\(|^src\s*\(/i.test(m[0])) out.push(inner);
    else for (const s of inner.match(/"[^"]*"|'[^']*'/g) ?? []) out.push(s);
  }
  return out;
}

export interface SanitizedCss {
  css: string;
  removed: string[];
}

export function sanitizeCss(input: string): SanitizedCss {
  const removed: string[] = [];
  let css = unescapeCssFully(String(input).slice(0, MAX_SNIPPET * 2)).replace(/\/\*[\s\S]*?(\*\/|$)/g, '');
  if (css.includes('<')) {
    removed.push('<');
    css = css.replace(/</g, '');
  }
  // Second guard: repeat until nothing changes; a text that still changes after 8 passes loses every `@`.
  for (let pass = 1, next = dropAtRules(css, removed); next !== css; pass++, next = dropAtRules(css, removed)) {
    css = next;
    if (pass >= 8) {
      if (dropAtRules(css, []) !== css) {
        css = css.replace(/@/g, '');
        removed.push('@');
      }
      break;
    }
  }
  // Declarations are split at ; { } outside strings and brackets (a data: address holds a `;`).
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  let quote = '';
  for (const ch of css) {
    if (quote) {
      if (ch === quote || ch === '\n') quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (ch === ';' || ch === '{' || ch === '}')) {
      parts.push(cur, ch);
      cur = '';
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  css = parts.map((decl) => {
    if (decl.length === 1 && /[;{}]/.test(decl)) return decl;
    if (SCRIPTISH.test(decl)) {
      removed.push(decl.trim().slice(0, 60));
      return '';
    }
    LOADERS.lastIndex = 0;
    if (!LOADERS.test(decl)) return decl;
    const urls = addresses(decl);
    if (urls && urls.length > 0 && urls.every(allowedCssUrl)) return decl;
    removed.push(decl.trim().slice(0, 60));
    return '';
  }).join('');
  if (css.length > MAX_SNIPPET) {
    css = css.slice(0, MAX_SNIPPET);
    removed.push('…');
  }
  return { css, removed };
}

/** A class name from `cssclasses` the page may set: plain CSS identifiers only. */
export function cleanCssClass(raw: string): string | null {
  const c = raw.trim().replace(/^\./, '');
  return /^-?[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(c) ? c : null;
}
