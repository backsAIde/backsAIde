import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decrypt, encrypt } from '../crypto/envelope.js';

/**
 * 8.5.0: download links for a file too large for a mail. The file stays an attachment in the person's vault (encrypted
 * like every attachment); the link only names it. Owner's decision 30.11.2026: a single file above the mail limit is
 * never cut into pieces (normal mail programs cannot join them) but linked, with an expiry (7 days by default, at most
 * 30), revocable at any time.
 *
 * The link carries 256 random bits; only their SHA-256 is kept, compared in constant time. The list lives in
 * `links.bin`, sealed with the master key (the file names can be personal).
 */

export const LINK_DAYS_DEFAULT = 7;
export const LINK_DAYS_MAX = 30;
/** Links of one person at a time (expired ones are dropped). */
export const LINKS_PER_PERSON = 100;
const AAD = Buffer.from('backsaide:links:v1');
const DAY = 24 * 60 * 60_000;

export interface LinkRecord {
  /** SHA-256 (hex) of the token. */
  id: string;
  userId: string;
  vault: string;
  hash: string;
  name: string;
  size: number;
  created: number;
  expires: number;
  downloads: number;
}

export const isLinkToken = (t: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(t);
const idOf = (token: string): string => createHash('sha256').update(token).digest('hex');

export class LinkStore {
  private list: LinkRecord[] = [];
  private key: Buffer | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir: string, private readonly now: () => number = Date.now) {}

  private path(): string {
    return join(this.dir, 'links.bin');
  }

  /** After unlocking. A missing file means no links; a broken one is kept aside and replaced. */
  async open(masterKey: Buffer): Promise<void> {
    this.key = masterKey;
    try {
      const raw = JSON.parse(decrypt(masterKey, await readFile(this.path()), AAD).toString('utf8')) as unknown;
      this.list = Array.isArray(raw) ? (raw as LinkRecord[]).filter((r) => typeof r?.id === 'string' && typeof r.expires === 'number') : [];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') await rename(this.path(), `${this.path()}.defekt-${this.now()}`).catch(() => undefined);
      this.list = [];
    }
  }

  get ready(): boolean {
    return this.key !== null;
  }

  private save(): Promise<void> {
    const key = this.key;
    if (!key) return Promise.reject(new Error('locked'));
    const run = this.queue.then(async () => {
      const tmp = `${this.path()}.tmp`;
      await writeFile(tmp, encrypt(key, Buffer.from(JSON.stringify(this.list)), AAD), { mode: 0o600 });
      await rename(tmp, this.path());
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private saveTimer: NodeJS.Timeout | null = null;

  /** The download counts are not worth a write per download: at most one write a minute. */
  private saveSoon(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save().catch(() => undefined);
    }, 60_000);
    this.saveTimer.unref?.();
  }

  private sweep(): void {
    const now = this.now();
    this.list = this.list.filter((r) => r.expires > now);
  }

  /** A new link; answers the token (shown once, in the mail). */
  async create(o: { userId: string; vault: string; hash: string; name: string; size: number; days?: number }): Promise<{ token: string; record: LinkRecord }> {
    this.sweep();
    if (this.list.filter((r) => r.userId === o.userId).length >= LINKS_PER_PERSON) throw new Error('too_many_links');
    const days = Math.max(1, Math.min(LINK_DAYS_MAX, Math.round(o.days ?? LINK_DAYS_DEFAULT)));
    const token = randomBytes(32).toString('base64url');
    const now = this.now();
    const record: LinkRecord = { id: idOf(token), userId: o.userId, vault: o.vault, hash: o.hash, name: o.name, size: o.size, created: now, expires: now + days * DAY, downloads: 0 };
    this.list.push(record);
    await this.save();
    return { token, record };
  }

  /** The person's links, newest first (without expired ones). */
  mine(userId: string): LinkRecord[] {
    this.sweep();
    return this.list.filter((r) => r.userId === userId).sort((a, b) => b.created - a.created);
  }

  /** Revokes one of the person's links at once. */
  async revoke(userId: string, id: string): Promise<boolean> {
    const before = this.list.length;
    this.list = this.list.filter((r) => !(r.id === id && r.userId === userId));
    if (this.list.length === before) return false;
    await this.save();
    return true;
  }

  /** All links of a person (key revoked, person removed). */
  async revokeAll(userId: string): Promise<void> {
    const before = this.list.length;
    this.list = this.list.filter((r) => r.userId !== userId);
    if (this.list.length !== before) await this.save();
  }

  /** The record behind a token while it is valid; counts the download. */
  async use(token: string): Promise<LinkRecord | null> {
    if (!isLinkToken(token)) return null;
    const want = Buffer.from(idOf(token), 'hex');
    const now = this.now();
    const r = this.list.find((x) => x.expires > now && timingSafeEqual(Buffer.from(x.id, 'hex'), want));
    if (!r) return null;
    r.downloads++;
    this.saveSoon();
    return r;
  }
}
