import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isIPv6 } from 'node:net';
import { join } from 'node:path';

/**
 * The sender an address counts for. IPv4 written as IPv6 (::ffff:1.2.3.4) is the same sender as plain IPv4. An IPv6
 * address counts for its /64 network: one connection usually gets a whole /64, so counting full addresses would let a
 * single sender pick a fresh address for every try. Anything else (other names) is used as it is.
 */
export function senderOf(addr: string): string {
  const a = addr.replace(/^::ffff:/i, '').replace(/%.*$/, '').toLowerCase();
  if (!isIPv6(a)) return a;
  const [head = '', tail] = a.split('::');
  const groups = (s: string | undefined): string[] => (s ? s.split(':').flatMap((g) => (g.includes('.') ? ['0', '0'] : [g])) : []);
  const h = groups(head);
  const t = groups(tail);
  const all = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${all.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':')}::/64`;
}

/**
 * Wrong access keys are counted per sender address (never globally, otherwise anyone could lock out the owner).
 * Like phones and other software do: a warning from the 3rd wrong try, a wait from the 5th that grows
 * (1 minute, 5, 15, then 1 hour at most). A correct key resets the count; so does 24 hours without a try.
 * The count survives a restart. Addresses are kept only as a keyed hash, not readable from the file.
 */

export const WARN_AFTER = 3;
export const LOCK_AFTER = 5;
/** Wait in minutes for the 5th, 6th, 7th and every further wrong try. */
export const WAIT_MINUTES = [1, 5, 15, 60] as const;
const FORGET_MS = 24 * 60 * 60 * 1000;
const MAX_TRACKED = 2000;

interface Entry {
  fails: number;
  last: number;
  until: number;
}

interface File {
  v: 1;
  pepper: string;
  entries: Record<string, Entry>;
}

export type Check = { blocked: false } | { blocked: true; retryAfter: number };

export class Throttle {
  private file: File = { v: 1, pepper: randomBytes(16).toString('hex'), entries: {} };
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly dir: string,
    private readonly now: () => number = Date.now,
  ) {}

  async load(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.path(), 'utf8')) as Partial<File>;
      if (raw.v === 1 && typeof raw.pepper === 'string' && raw.entries && typeof raw.entries === 'object') {
        this.file = { v: 1, pepper: raw.pepper, entries: raw.entries };
        this.purge();
      }
    } catch {
      /* missing or damaged: start empty, a damaged file only forgets old counts */
    }
  }

  /** Is this address waiting? Entries that are 24 hours old are forgotten. */
  check(addr: string): Check {
    const e = this.entry(addr);
    if (!e) return { blocked: false };
    const t = this.now();
    if (t - e.last >= FORGET_MS) return { blocked: false };
    return e.until > t ? { blocked: true, retryAfter: Math.ceil((e.until - t) / 1000) } : { blocked: false };
  }

  /** Counts a wrong key. Returns how many tries remain before the wait starts (only when a warning is due). */
  async fail(addr: string): Promise<{ fails: number; attemptsLeft: number | null; retryAfter: number }> {
    const k = this.key(addr);
    const t = this.now();
    const old = this.file.entries[k];
    const fails = (old && t - old.last < FORGET_MS ? old.fails : 0) + 1;
    const wait = fails >= LOCK_AFTER ? (WAIT_MINUTES[Math.min(fails - LOCK_AFTER, WAIT_MINUTES.length - 1)] ?? 60) * 60_000 : 0;
    this.file.entries[k] = { fails, last: t, until: t + wait };
    this.purge();
    await this.save();
    return { fails, attemptsLeft: fails >= WARN_AFTER && fails < LOCK_AFTER ? LOCK_AFTER - fails : null, retryAfter: Math.ceil(wait / 1000) };
  }

  /** A correct key: the count of this address starts again. */
  async success(addr: string): Promise<void> {
    const k = this.key(addr);
    if (!this.file.entries[k]) return;
    delete this.file.entries[k];
    await this.save();
  }

  /** Tries left before the wait starts, once the warning is due (null before that). */
  attemptsLeft(addr: string): number | null {
    const e = this.entry(addr);
    return e && e.fails >= WARN_AFTER && e.fails < LOCK_AFTER ? LOCK_AFTER - e.fails : null;
  }

  /** 7.5.0 (self-monitoring): wrong keys of the last 24 hours that no correct key followed, all senders together (a number only). */
  recentFailures(): number {
    const t = this.now();
    let n = 0;
    for (const e of Object.values(this.file.entries)) if (t - e.last < FORGET_MS) n += e.fails;
    return n;
  }

  private entry(addr: string): Entry | undefined {
    return this.file.entries[this.key(addr)];
  }

  private key(addr: string): string {
    return createHmac('sha256', this.file.pepper).update(senderOf(addr)).digest('hex').slice(0, 32);
  }

  private purge(): void {
    const t = this.now();
    const e = this.file.entries;
    for (const [k, v] of Object.entries(e)) if (t - v.last >= FORGET_MS && v.until <= t) delete e[k];
    const keys = Object.keys(e);
    if (keys.length > MAX_TRACKED) {
      keys.sort((a, b) => (e[a]?.last ?? 0) - (e[b]?.last ?? 0));
      for (const k of keys.slice(0, keys.length - MAX_TRACKED)) delete e[k];
    }
  }

  private save(): Promise<void> {
    const run = async (): Promise<void> => {
      try {
        await mkdir(this.dir, { recursive: true });
        const tmp = `${this.path()}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify(this.file), { mode: 0o600 });
        await rename(tmp, this.path());
      } catch {
        /* the count then lives in memory only until the next restart */
      }
    };
    this.saving = this.saving.then(run, run);
    return this.saving;
  }

  private path(): string {
    return join(this.dir, 'throttle.json');
  }
}

/**
 * 8.5.0: at most `max` requests per sender (IPv6 per /64) and `windowMs`, for public routes. One instance per route, so
 * one route never slows another.
 */
export class SlidingLimit {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly max: number, private readonly windowMs = 60_000) {}

  allow(addr: string, now = Date.now()): boolean {
    const k = senderOf(addr);
    const recent = (this.hits.get(k) ?? []).filter((t) => now - t < this.windowMs);
    const ok = recent.length < this.max;
    if (ok) recent.push(now);
    // Re-inserted at the end, so the oldest senders come first and are dropped first (security review 8.5.0, 12).
    this.hits.delete(k);
    this.hits.set(k, recent);
    if (this.hits.size > 5000) for (const key of this.hits.keys()) {
      if (this.hits.size <= 4000) break;
      this.hits.delete(key);
    }
    return ok;
  }
}
