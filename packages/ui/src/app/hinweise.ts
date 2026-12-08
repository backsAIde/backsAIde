import { api } from '../api.js';

/**
 * 9.0.0 (design audit F1 and P1.2): the banners of the page. "Später" is kept with the person on the server
 * (GET/POST /v3/me/hinweise), never in the browser, together with a fingerprint of the banner's content: when the
 * content changes (another check warns, a new backup date), the banner comes back at once. At most one banner is shown;
 * the others wait behind "{n} weitere Hinweise" (warnings first, then security, then recommendations).
 */

/** The banners that can be put off with "Später". */
export type HintId = 'zustand' | 'cockpit' | 'mfa' | 'backup' | 'offer' | 'reserve' | 'renew';

/** What the server keeps: a hint put off, with the fingerprint of its content then. */
export interface HintSeen {
  id: string;
  fingerprint: string;
  until: string | null;
}

/** Order of the banners: a warning before a security reminder before a recommendation. */
export type BannerKind = 'warn' | 'security' | 'tip';
const RANK: Record<BannerKind, number> = { warn: 0, security: 1, tip: 2 };

/** Sorts banners by kind, keeping the given order within a kind. */
export function orderBanners<T extends { kind: BannerKind }>(list: T[]): T[] {
  return list.map((b, i) => ({ b, i })).sort((x, y) => RANK[x.b.kind] - RANK[y.b.kind] || x.i - y.i).map((x) => x.b);
}

/**
 * The banners in sight and how many wait behind the link. Security review 9.0.0: warnings (other server, emergency
 * access, used reserve key, reset second factor) are never folded away; at least one banner shows.
 */
export function visibleBanners<T extends { kind: BannerKind }>(ordered: T[], all: boolean): { shown: T[]; more: number } {
  const keep = Math.max(1, ordered.filter((b) => b.kind === 'warn').length);
  return { shown: all ? ordered : ordered.slice(0, keep), more: Math.max(0, ordered.length - keep) };
}

/** 32-bit FNV-1a, as eight hex digits (a short, stable fingerprint of a long content). */
function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * The fingerprint of a banner's content, in the characters the server takes (A-Z a-z 0-9 _ . : , | = + -, at most 128).
 * Parts are joined with "|"; other characters become "_"; a longer text is shortened to a hash.
 */
export function fingerprint(parts: readonly (string | number | boolean | null | undefined)[]): string {
  const raw = parts.map((p) => (p === null || p === undefined ? '-' : String(p))).join('|');
  const clean = raw.replace(/[^A-Za-z0-9_.:,|=+-]/g, '_');
  return clean.length <= 128 ? clean : `h:${fnv(raw)}:${clean.length}`;
}

/** Is this banner put off with the same content? */
export const seenHint = (seen: readonly HintSeen[], id: HintId, fp: string): boolean => seen.some((h) => h.id === id && h.fingerprint === fp);

const parse = (x: unknown): HintSeen[] => {
  const list = (x as { seen?: unknown } | null)?.seen;
  if (!Array.isArray(list)) return [];
  return list.flatMap((h: unknown) => {
    const o = h as Record<string, unknown> | null;
    return o && typeof o.id === 'string' && typeof o.fingerprint === 'string' ? [{ id: o.id, fingerprint: o.fingerprint, until: typeof o.until === 'string' ? o.until : null }] : [];
  });
};

/** The hints the person put off (an older server without the endpoint: none). */
export async function loadSeenHints(): Promise<HintSeen[]> {
  try {
    return parse(await api('GET', '/v3/me/hinweise'));
  } catch {
    return [];
  }
}

/** "Später": the server keeps it (14 days or until the content changes); returns the new list, or null on failure. */
export async function dismissHint(id: HintId, fp: string): Promise<HintSeen[] | null> {
  try {
    return parse(await api('POST', '/v3/me/hinweise', { id, fingerprint: fp }));
  } catch {
    return null;
  }
}
