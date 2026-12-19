import type { Service } from '../service.js';
import { newId } from '../users/directory.js';
import { FailLimit, TOKEN_SHAPE, hashToken, newToken } from './invite-token.js';
import { MemberLimitError } from './users.js';

/**
 * 9.2.0 (owner, 19.12.2026, taken over from the probe server): invitation links on an ordinary server. An admin makes a
 * link (single use, valid 48 hours by default, 1 to 7 days); whoever opens it types a name and gets a member account
 * with a personal vault and two pairing codes at once (this browser and the app). The server keeps only the SHA-256 of
 * each link's token; failed tries are counted in memory per sender, as a keyed hash (no IP address is stored).
 *
 * A probe server keeps its own invitations (app/probe.ts: trial time, rules, reset); this service is off there.
 */

export const INVITE_LINK_DAYS = 2;
const INVITE_MAX_LINK_DAYS = 7;
/** Open (not yet redeemed) invitations at most. */
export const INVITE_MAX_OPEN = 50;
const INVITE_NAME_MAX = 60;
const INVITE_LABEL_MAX = 80;

export interface Invite {
  id: string;
  /** SHA-256 of the token (hex). */
  hash: string;
  /** The admin's note for themself, e.g. a first name (optional, shown only in the admin list). */
  label?: string;
  createdAt: string;
  /** Until when the link can be redeemed. */
  linkUntil: string;
  /** Fill the new personal vault with example notes. */
  examples: boolean;
  /** Who made the link (user id). */
  by: string;
  usedAt?: string;
  userId?: string;
}

export class InviteError extends Error {
  constructor(readonly code: 'invalid' | 'used' | 'expired' | 'rate' | 'full' | 'bad_input' | 'member_limit') {
    super(code);
  }
}

type InviteState = 'offen' | 'eingelöst' | 'abgelaufen';

export class InviteService {
  private readonly limit: FailLimit;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly service: Service,
    /** Off on a probe server (it has its own invitations). */
    readonly enabled: boolean,
    private readonly now: () => number = Date.now,
  ) {
    this.limit = new FailLimit(20, now, () => new InviteError('rate'));
  }

  /** Redeeming and withdrawing run one after another: one link never makes two accounts. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn, fn);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private all(): readonly Invite[] {
    return this.service.users.directory.data.invites ?? [];
  }

  list(): Array<Omit<Invite, 'hash'> & { state: InviteState; name?: string }> {
    const t = this.now();
    return this.all().map((full) => {
      const { hash, ...i } = full;
      void hash;
      const user = i.userId ? this.service.users.user(i.userId) : null;
      const state: InviteState = i.usedAt ? 'eingelöst' : Date.parse(i.linkUntil) < t ? 'abgelaufen' : 'offen';
      return { ...i, state, ...(user ? { name: user.name } : {}) };
    });
  }

  async create(by: string, label: string | undefined, linkDays: number = INVITE_LINK_DAYS, examples = true): Promise<{ id: string; token: string; linkUntil: string }> {
    if (!this.enabled) throw new InviteError('invalid');
    const days = Math.floor(linkDays);
    if (!Number.isFinite(days) || days < 1 || days > INVITE_MAX_LINK_DAYS) throw new InviteError('bad_input');
    const note = label?.trim().slice(0, INVITE_LABEL_MAX) || undefined;
    const token = newToken();
    const t = this.now();
    const inv: Invite = { id: newId(), hash: hashToken(token), createdAt: new Date(t).toISOString(), linkUntil: new Date(t + days * 24 * 3600_000).toISOString(), examples, by, ...(note ? { label: note } : {}) };
    const ids = new Set(this.service.users.users().map((u) => u.id));
    await this.service.users.directory.update((s) => {
      // Tidy up on the way: redeemed links whose account is gone, unused ones a day past their time.
      const kept = (s.invites ?? []).filter((i) => (i.usedAt ? !!i.userId && ids.has(i.userId) : Date.parse(i.linkUntil) + 24 * 3600_000 > t));
      if (kept.filter((i) => !i.usedAt && Date.parse(i.linkUntil) >= t).length >= INVITE_MAX_OPEN) throw new InviteError('full');
      s.invites = [...kept, inv];
    });
    return { id: inv.id, token, linkUntil: inv.linkUntil };
  }

  revoke(id: string): Promise<boolean> {
    return this.serial(async () => {
      let found = false;
      await this.service.users.directory.update((s) => {
        const before = s.invites ?? [];
        s.invites = before.filter((i) => !(i.id === id && !i.usedAt));
        found = s.invites.length !== before.length;
      });
      return found;
    });
  }

  private find(key: string, token: string): Invite {
    const h = TOKEN_SHAPE.test(token) ? hashToken(token) : '';
    const inv = h ? this.all().find((i) => i.hash === h) : undefined;
    const bad = !inv ? 'invalid' : inv.usedAt ? 'used' : Date.parse(inv.linkUntil) < this.now() ? 'expired' : null;
    if (bad || !inv) {
      this.limit.count(key);
      throw new InviteError(bad ?? 'invalid');
    }
    return inv;
  }

  /** What the invitation page shows before redeeming. */
  check(token: string, sender: string): { linkUntil: string } {
    if (!this.enabled) throw new InviteError('invalid');
    const inv = this.find(this.limit.check(sender), token);
    return { linkUntil: inv.linkUntil };
  }

  /** Redeems a link: a member account with its personal vault, and pairing codes for this browser and the app. */
  redeem(token: string, name: string, sender: string): Promise<{ pairing: { code: string; expiresAt: number }; app: { code: string; expiresAt: number } }> {
    return this.serial(async () => {
      if (!this.enabled) throw new InviteError('invalid');
      const clean = name.replace(/\p{Cc}/gu, '').trim();
      if (!clean || clean.length > INVITE_NAME_MAX) throw new InviteError('bad_input');
      const inv = this.find(this.limit.check(sender), token);
      let made;
      try {
        made = await this.service.createUser(clean, 'member', inv.examples);
      } catch (e) {
        if (e instanceof MemberLimitError) throw new InviteError('member_limit');
        throw e;
      }
      try {
        await this.service.users.directory.update((s) => {
          const i = (s.invites ?? []).find((x) => x.id === inv.id);
          if (!i || i.usedAt) throw new InviteError('invalid');
          i.usedAt = new Date(this.now()).toISOString();
          i.userId = made.id;
        });
        const app = await this.service.pairings.create(made.id, true);
        return { pairing: made.pairing, app };
      } catch (e) {
        // Never leave a half-made account behind; the link stays usable.
        await this.service.deleteUser(made.id).catch(() => undefined);
        await this.service.users.directory
          .update((s) => {
            const i = (s.invites ?? []).find((x) => x.id === inv.id && x.userId === made.id);
            if (i) {
              delete i.usedAt;
              delete i.userId;
            }
          })
          .catch(() => undefined);
        throw e;
      }
    });
  }
}

/** Example notes for a new personal vault (9.2.0). Only ever written into a vault that was made a moment ago. */
