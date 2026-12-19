import { createHash, createHmac, randomBytes } from 'node:crypto';

/**
 * 9.2.0: what invitation links of a probe server (app/probe.ts) and of an ordinary server (app/invites.ts) share: a
 * link carries 32 random bytes (base64url), the server keeps only their SHA-256, and wrong tries are counted per sender
 * in memory only, as a keyed hash (no IP address is stored).
 */

export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (t: string): string => createHash('sha256').update(t, 'utf8').digest('hex');
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** Wrong links one sender may try per hour. */
export class FailLimit {
  private readonly fails = new Map<string, number[]>();
  private readonly pepper = randomBytes(32);

  constructor(
    private readonly perHour: number,
    private readonly now: () => number,
    /** The error thrown when the sender used up their tries. */
    private readonly rateError: () => Error,
  ) {}

  /** The sender's key; throws when the sender used up their tries. */
  check(sender: string): string {
    const key = createHmac('sha256', this.pepper).update(sender).digest('hex').slice(0, 32);
    const t = this.now();
    const recent = (this.fails.get(key) ?? []).filter((x) => t - x < 3600_000);
    this.fails.set(key, recent);
    if (recent.length >= this.perHour) throw this.rateError();
    if (this.fails.size > 5000) for (const [k, v] of this.fails) if (!v.some((x) => t - x < 3600_000)) this.fails.delete(k);
    return key;
  }

  /** Counts a wrong try of the sender. */
  count(key: string): void {
    this.fails.get(key)?.push(this.now());
  }
}
