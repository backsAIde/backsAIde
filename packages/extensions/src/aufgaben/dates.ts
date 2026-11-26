/** Calendar days as `YYYY-MM-DD`, computed in UTC so no time zone moves a day. */

export function iso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function today(now = new Date()): string {
  return iso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}

export function parseDay(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return iso(d) === s ? d : null;
}

export function addDays(s: string, n: number): string {
  const d = parseDay(s);
  if (!d) return s;
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/** Adds months, clamped to the last day of the month (31 January plus one month is 28/29 February). */
export function addMonths(s: string, n: number): string {
  const d = parseDay(s);
  if (!d) return s;
  const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return iso(t);
}

/** Days from a to b (b later: positive). */
export function daysBetween(a: string, b: string): number {
  return Math.round(((parseDay(b)?.getTime() ?? 0) - (parseDay(a)?.getTime() ?? 0)) / 86_400_000);
}
