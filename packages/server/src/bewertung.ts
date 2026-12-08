// 8.8.0: the rating prompt ("Gefällt dir backsAIde?"). Shown at the start of the page on every device of the person, from
// three days after the account was made; the choice is kept with the person on the server, so it counts on all devices.
// "Jetzt bewerten" and "Nicht mehr anzeigen" are final and stored alike ('fertig': whether the person went to GitHub is
// not kept); "Später" waits 14 days, counts only while the prompt is due and can never undo a final choice.
import type { RatingChoice } from '@backsaide/core';

export const RATING_FIRST_MS = 3 * 24 * 3600_000;
export const RATING_LATER_MS = 14 * 24 * 3600_000;

/** Stored value: 'fertig' (never ask again) or an ISO time before which the prompt waits; missing: not asked yet. */
const FINAL = 'fertig';

/** Is the prompt due now for a person made at `createdAt` with this stored state? */
export function ratingDue(createdAt: string, state: string | undefined, now: number): boolean {
  if (state === FINAL) return false;
  const from = state === undefined ? Date.parse(createdAt) + RATING_FIRST_MS : Date.parse(state);
  return Number.isFinite(from) && now >= from;
}

/**
 * The state after a choice, or null when nothing is to be stored: a final state stays, and "Später" counts only while
 * the prompt is due (so a client repeating it cannot make the server rewrite the directory again and again).
 */
export function nextRating(createdAt: string, state: string | undefined, choice: RatingChoice, now: number): string | null {
  if (state === FINAL) return null;
  if (choice !== 'spaeter') return FINAL;
  return ratingDue(createdAt, state, now) ? new Date(now + RATING_LATER_MS).toISOString() : null;
}

/** The state in words for the person's information (Art. 15 DSGVO). */
export function ratingText(state: unknown): string {
  if (state === FINAL) return 'beantwortet, wird nicht mehr gefragt';
  return typeof state === 'string' ? `später, frühestens ab ${state.slice(0, 10)}` : 'noch nicht gefragt';
}
