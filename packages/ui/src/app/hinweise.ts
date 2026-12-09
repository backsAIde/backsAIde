import { useEffect, useRef } from 'preact/hooks';
import { api } from '../api.js';

/**
 * 9.0.0 (design audit F1 and P1.2): the banners of the page. "Später" is kept with the person on the server
 * (GET/POST /v3/me/hinweise), never in the browser, together with a fingerprint of the banner's content: when the
 * content changes (another check warns, a new backup date), the banner comes back at once. At most one banner is shown;
 * the others wait behind "{n} weitere Hinweise" (warnings first, then security, then recommendations).
 *
 * 9.1.0 (owner 06.12.2026): a banner the person has seen (in sight for a few seconds while the page is visible) is kept
 * as seen the same way, until its content changes: the next sign-in does not show the same content again. It stays in
 * sight for the rest of the visit, so it can still be read. Verwaltung › Zustand keeps showing the current warnings.
 */

/** The banners that go away once seen ("Später" or a few seconds in sight). */
export type HintId = 'zustand' | 'cockpit' | 'mfa' | 'backup' | 'offer' | 'reserve' | 'renew' | 'update' | 'probe';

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

/** Is this banner put off with the same content? `same` compares a stored fingerprint with the current one. */
export const seenHint = (seen: readonly HintSeen[], id: HintId, fp: string, same: (stored: string, now: string) => boolean = (a, b) => a === b): boolean =>
  seen.some((h) => h.id === id && same(h.fingerprint, fp));

const STATE_RANK: Record<string, number> = { off: 0, green: 0, yellow: 1, red: 2, ok: 0, warning: 1, critical: 2 };
const rank = (s: string): number => STATE_RANK[s] ?? 3;

/**
 * 9.1.0: the fingerprint of the Zustand banner: the overall state, then `check=state` or `check=state:count` for the
 * checks that count something (sign-in failures, restarts). The person saw `stored`; the banner stays away while `now`
 * is not worse: no check that was not in the banner then, no state worse than then, no higher count. A better state
 * (a check gone green, fewer restarts) keeps it away too. Shortened (hashed) fingerprints only match exactly.
 */
export function zustandNotWorse(stored: string, now: string): boolean {
  if (stored === now) return true;
  if (stored.startsWith('h:') || now.startsWith('h:')) return false;
  const parse = (fp: string): { overall: string; checks: Map<string, { state: string; count: number | null }> } => {
    const [overall = '', ...rest] = fp.split('|');
    const checks = new Map<string, { state: string; count: number | null }>();
    for (const part of rest) {
      const m = /^([a-z0-9]+)=([a-z]+)(?::(\d+))?$/.exec(part);
      if (m) checks.set(m[1] as string, { state: m[2] as string, count: m[3] === undefined ? null : Number(m[3]) });
    }
    return { overall, checks };
  };
  const a = parse(stored);
  const b = parse(now);
  if (rank(b.overall) > rank(a.overall)) return false;
  for (const [name, c] of b.checks) {
    const was = a.checks.get(name);
    if (!was || rank(c.state) > rank(was.state)) return false;
    if (c.count !== null && (was.count === null || c.count > was.count)) return false;
  }
  return true;
}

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

/** Security reminders (second factor, reserve key) come back after 30 days even without a change (owner's safety net). */
const REMIND_AGAIN_DAYS: Partial<Record<HintId, number>> = { mfa: 30, reserve: 30 };

/** The server takes one change per person a second (review 9.0.0, L3): the requests go out one after the other. */
const GAP_MS = 1100;
let queue: Promise<unknown> = Promise.resolve();

/**
 * "Später" or seen (9.1.0): the server keeps it until the content changes; returns the new list, or null on failure.
 * Requests wait for each other, so several banners seen at once do not run into the server's limit.
 */
export function dismissHint(id: HintId, fp: string): Promise<HintSeen[] | null> {
  const run = queue.then(async () => {
    try {
      return parse(await api('POST', '/v3/me/hinweise', { id, fingerprint: fp, days: REMIND_AGAIN_DAYS[id] ?? null }));
    } catch {
      return null;
    }
  });
  queue = run.then(() => new Promise((r) => setTimeout(r, GAP_MS)));
  return run;
}

/** 9.1.0: a banner counts as seen after this long in sight while the page is visible. */
export const SEEN_AFTER_MS = 3000;

/**
 * 9.1.0: records the banners in sight as seen once they stayed there `SEEN_AFTER_MS` while the page was visible (a
 * hidden tab does not count). Each content once per visit; the page's own list of seen hints is left as it is, so the
 * banner stays in sight until the next sign-in.
 */
export function useMarkSeen(list: readonly { id: HintId; fp: string }[]): void {
  const done = useRef(new Set<string>());
  const due = list.filter((h) => !done.current.has(`${h.id}:${h.fp}`));
  const key = due.map((h) => `${h.id}:${h.fp}`).join(' ');
  useEffect(() => {
    if (!key) return;
    let timer = 0;
    const fire = (): void => {
      for (const h of due) {
        done.current.add(`${h.id}:${h.fp}`);
        void dismissHint(h.id, h.fp);
      }
    };
    const arm = (): void => {
      window.clearTimeout(timer);
      if (document.visibilityState === 'visible') timer = window.setTimeout(fire, SEEN_AFTER_MS);
    };
    arm();
    document.addEventListener('visibilitychange', arm);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', arm);
    };
  }, [key]);
}

/** 9.1.0: `useMarkSeen` as a part of the page (renders nothing), so the page's own hooks keep their order. */
export function SeenMarks({ list }: { list: readonly { id: HintId; fp: string }[] }): null {
  useMarkSeen(list);
  return null;
}
