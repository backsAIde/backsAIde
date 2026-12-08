// 9.0.0 (design audit F1, owner 06.12.2026): hints the person has seen ("Später" on a banner) are kept with the person on
// the server, never in the browser. Each entry holds the hint's id and a fingerprint of its content (made by the page,
// e.g. which checks warn); the hint stays away while the content is the same and the time has not run out. When the
// content changes (another fingerprint), the hint comes back at once. Pure functions; stored in `User.hinweise`.

/** A hint id: lower-case letters, digits and dashes, starting with a letter. */
export const HINT_ID = /^[a-z][a-z0-9-]{0,31}$/;
/** A fingerprint: short printable text without spaces (the page decides what goes in). */
export const HINT_FP = /^[A-Za-z0-9_.:,|=+-]{0,128}$/;
/** At most this many entries per person; the oldest one goes first. */
export const HINT_MAX = 32;
/** "Später" without a number of days: 14 days, or until the content changes, whichever comes first. */
export const HINT_DEFAULT_DAYS = 14;
export const HINT_MAX_DAYS = 365;
const DAY = 86_400_000;

export interface HintSeen {
  id: string;
  fp: string;
  /** When it was dismissed (ISO). */
  at: string;
  /** ISO time from which the hint may show again; null: only when its content changes. */
  until: string | null;
}

/** What the page asks for: id, fingerprint and how long (days 1 to 365, null = until the content changes). */
export interface HintRequest {
  id: string;
  fp: string;
  days: number | null;
}

/** Checks the body of a request strictly; returns the field that is wrong, or the request. */
export function parseHint(b: Record<string, unknown>): HintRequest | { field: string } {
  if (typeof b.id !== 'string' || !HINT_ID.test(b.id)) return { field: 'id' };
  if (typeof b.fingerprint !== 'string' || !HINT_FP.test(b.fingerprint)) return { field: 'fingerprint' };
  const days = b.days === undefined ? HINT_DEFAULT_DAYS : b.days;
  if (days !== null && !(typeof days === 'number' && Number.isInteger(days) && days >= 1 && days <= HINT_MAX_DAYS)) return { field: 'days' };
  return { id: b.id, fp: b.fingerprint, days };
}

/** Is this entry still in force at `now`? A damaged entry is not. */
export function hintActive(h: HintSeen, now: number): boolean {
  if (h.until === null) return true;
  const u = Date.parse(h.until);
  return Number.isFinite(u) && now < u;
}

/** The entries of a stored list that are still in force (a damaged list counts as empty). */
export function activeHints(list: unknown, now: number): HintSeen[] {
  if (!Array.isArray(list)) return [];
  return list.filter((h): h is HintSeen => isHint(h) && hintActive(h, now));
}

/**
 * Legal check 9.0.0 (Art. 5 (1) e and Art. 15 GDPR): the stored list without its expired or damaged entries, or null
 * when nothing is to go (then nothing needs to be written).
 */
export function prunedHints(list: unknown, now: number): HintSeen[] | null {
  if (list === undefined) return null;
  const active = activeHints(list, now);
  return Array.isArray(list) && active.length === list.length ? null : active;
}

function isHint(h: unknown): h is HintSeen {
  if (typeof h !== 'object' || h === null) return false;
  const x = h as Record<string, unknown>;
  return typeof x.id === 'string' && typeof x.fp === 'string' && typeof x.at === 'string' && (x.until === null || typeof x.until === 'string');
}

/**
 * The list after dismissing a hint, or null when nothing is to be stored: an entry in force with the same content stays
 * as it is (so a page repeating the request cannot make the server rewrite the directory again and again).
 */
export function nextHints(list: unknown, r: HintRequest, now: number): HintSeen[] | null {
  const active = activeHints(list, now);
  // Review 9.0.0 (I7): only the same content with the same expiry is a repeat; "Später" (14 days) followed by "nicht
  // mehr zeigen" (days null) replaces the entry.
  if (active.some((h) => h.id === r.id && h.fp === r.fp && sameExpiry(h, r.days))) return null;
  const entry: HintSeen = { id: r.id, fp: r.fp, at: new Date(now).toISOString(), until: r.days === null ? null : new Date(now + r.days * DAY).toISOString() };
  const rest = active.filter((h) => h.id !== r.id);
  // Oldest first out when full (bounded per person, whatever a client sends).
  rest.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return [...rest.slice(Math.max(0, rest.length - (HINT_MAX - 1))), entry];
}

/** Was this entry made with the same expiry as the one asked for (null, or the same number of days)? */
function sameExpiry(h: HintSeen, days: number | null): boolean {
  if (days === null || h.until === null) return days === null && h.until === null;
  return Math.round((Date.parse(h.until) - Date.parse(h.at)) / DAY) === days;
}

/** Review 9.0.0 (L3): at most this many stored changes per person in `HINT_WRITES_WINDOW`, at least `HINT_WRITES_GAP` apart. */
export const HINT_WRITES_MAX = 30;
export const HINT_WRITES_WINDOW = 10 * 60_000;
export const HINT_WRITES_GAP = 1000;

/**
 * Review 9.0.0 (L3): each stored change rewrites the whole directory, and a page could change the fingerprint every
 * time. Kept in memory per person (bounded by the number of people); a refused request writes nothing.
 */
export class HintWriteLimit {
  private readonly writes = new Map<string, number[]>();

  /** May this person store a change now? Counts it when yes. */
  take(userId: string, now: number): boolean {
    const list = (this.writes.get(userId) ?? []).filter((t) => now - t < HINT_WRITES_WINDOW);
    const last = list[list.length - 1];
    const ok = list.length < HINT_WRITES_MAX && (last === undefined || now - last >= HINT_WRITES_GAP);
    if (ok) list.push(now);
    if (list.length > 0) this.writes.set(userId, list);
    else this.writes.delete(userId);
    return ok;
  }
}

/** For the page: id and fingerprint of the hints in force. */
export const hintView = (list: unknown, now: number): { id: string; fingerprint: string; until: string | null }[] =>
  activeHints(list, now).map((h) => ({ id: h.id, fingerprint: h.fp, until: h.until }));

/** The state in words for the person's information (Art. 15 DSGVO). */
export function hintsText(list: unknown, now: number): string[] {
  return activeHints(list, now).map((h) => `${h.id}: ausgeblendet seit ${h.at.slice(0, 10)}${h.until === null ? ', bis sich der Inhalt ändert' : `, längstens bis ${h.until.slice(0, 10)}`}`);
}
