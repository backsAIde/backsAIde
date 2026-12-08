/**
 * 9.0.0 (design audit P2.4, P3.8): the page hands its design tokens to extension frames, so an extension (the
 * Agenten-Cockpit) draws with the app's colours instead of copies of its own, and follows a theme change at once. The
 * frame gets them as `--bsa-<name>` custom properties (prefixed, so they never clash with an extension's own names):
 * first inline in the frame document, later in a `theme` message the runtime writes into its own sheet.
 *
 * Only colours and one length pass, each checked against a strict pattern, so nothing but a value can reach the
 * frame's CSS (no `;`, braces, `url(` or comments).
 */

export const TOKEN_NAMES = [
  'bg', 'surface', 'surface-2', 'raised', 'text', 'muted', 'line', 'line-strong', 'accent', 'accent-hover', 'on-accent',
  'accent-soft', 'accent-text', 'focus', 'danger', 'danger-soft', 'danger-text', 'warn', 'ok', 'ok-soft', 'selection', 'radius',
] as const;

const NAMES = new Set<string>(TOKEN_NAMES);
const COLOUR = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}(\.\d+)?\s*,\s*\d{1,3}(\.\d+)?\s*,\s*\d{1,3}(\.\d+)?\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/;
const LENGTH = /^\d{1,2}(\.\d{1,3})?px$/;

/** The tokens that pass the check (unknown names and odd values are left out). */
export function cleanTokens(t: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof t !== 'object' || t === null) return out;
  for (const [k, raw] of Object.entries(t as Record<string, unknown>)) {
    if (!NAMES.has(k) || typeof raw !== 'string') continue;
    const v = raw.trim();
    if (k === 'radius' ? LENGTH.test(v) : COLOUR.test(v)) out[k] = v;
  }
  return out;
}

/** The checked tokens as one CSS rule for the frame (`:root{--bsa-bg:#…;…}`), '' without any. */
export function tokenCss(t: unknown): string {
  const c = cleanTokens(t);
  const body = Object.entries(c).map(([k, v]) => `--bsa-${k}:${v}`).join(';');
  return body ? `:root{${body}}` : '';
}

/** The page's tokens as it shows them now (the person's own accent included); {} outside a browser. */
export function appTokens(): Record<string, string> {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return {};
  const s = getComputedStyle(document.documentElement);
  const out: Record<string, string> = {};
  for (const n of TOKEN_NAMES) {
    const v = s.getPropertyValue(`--${n}`).trim();
    if (v) out[n] = v;
  }
  return cleanTokens(out);
}
