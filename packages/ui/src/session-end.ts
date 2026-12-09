import { clearSearchCaches } from './workspace/search.js';

/**
 * The end of a session in the page (review 6.4c, F5): idle sign-out, a session the server ended, a key that stopped
 * working. Nothing of the person's data may stay in this tab for the next person who signs in here: the caches are
 * emptied and the page is loaded anew (a fresh JavaScript realm, so no module-level state survives).
 */

const IDLE_FLAG = 'abgemeldet';

/** 7.1: a window event for input that happened in an extension frame (the page cannot see it); keeps the session. */
export const ACTIVITY_EVENT = 'bsa-activity';

/** 7.2: what the sign-in page says after an idle sign-out: the real idle time if known, and whether terminals ran. */
export interface IdleInfo {
  minutes: number | null;
  terminals: boolean;
  /** 9.1.0: a tester of a probe server; their content is reset (the sign-in page says so). */
  probe?: boolean;
}

let navigate = (url: string): void => location.replace(url);

/** Tests replace the navigation. */
export function setNavigate(f: (url: string) => void): void {
  navigate = f;
}

/** `idle`: true for an idle sign-out the page did not time itself (the server's), or the page's own with its details. */
export function endSession(idle: boolean | IdleInfo): void {
  clearSearchCaches();
  const here = typeof location === 'undefined' ? '/' : location.pathname;
  const p = new URLSearchParams();
  if (idle !== false) p.set(IDLE_FLAG, '1');
  if (typeof idle === 'object') {
    if (idle.minutes !== null) p.set('nach', String(Math.max(1, Math.min(1440, Math.round(idle.minutes)))));
    if (idle.terminals) p.set('terminals', '1');
    if (idle.probe) p.set('probe', '1');
  }
  const q = p.toString();
  navigate(`${here}${q ? `?${q}` : ''}`);
}

/** Set once after a reload caused by an idle sign-out (the sign-in page says why); the flag leaves the address. */
export function takeIdleFlag(): IdleInfo | false {
  if (typeof location === 'undefined') return false;
  const p = new URLSearchParams(location.search);
  if (!p.has(IDLE_FLAG)) return false;
  history.replaceState(null, '', location.pathname);
  const n = Number(p.get('nach'));
  return { minutes: Number.isInteger(n) && n >= 1 && n <= 1440 ? n : null, terminals: p.get('terminals') === '1', ...(p.get('probe') === '1' ? { probe: true } : {}) };
}
