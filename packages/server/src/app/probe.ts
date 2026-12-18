import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Service } from '../service.js';
import { newId, type DirectoryState, type User } from '../users/directory.js';
import { probeSeed } from './probe-seed.js';
import { MemberLimitError } from './users.js';

/**
 * 9.1.0 "Probe-Server": a server for trying backsAIde out, switched on by the operator with BSA_PROBE=1. People get in
 * only with a personal invitation link from the owner (single use, valid 48 hours). Their access lasts 14 days; after
 * 10 minutes without input the page warns, and 12 minutes without input reset the person's personal vault to the
 * example content (the access itself stays). Mail, Claude connections, the cockpit, extensions, new skills, applications,
 * import, backups and updates are closed for testers (403 probe_locked); the page explains that these work on one's own
 * server.
 *
 * Nothing of this runs unless the server was started in probe mode: resets and expiry only ever touch accounts that
 * were made through an invitation (they carry `probeUntil`), never the owner and never an account an admin added.
 *
 * Invitation tokens are 32 random bytes; the server keeps only their SHA-256. No IP address is stored (failed tries are
 * counted in memory per sender, as a keyed hash).
 */

/** After this time without input the page shows the warning (idle.tsx uses the same value from /v3/me). */
export const PROBE_WARN_MS = 10 * 60_000;
/** After this time without input the person's content is reset (the page signs out at the same moment). */
export const PROBE_RESET_MS = 12 * 60_000;
/**
 * The page reports input at most once a minute, so the server's last activity can be up to a minute behind the page's.
 * The server resets only after this extra time, never before the page's countdown has run out.
 */
export const PROBE_SLACK_MS = 60_000;
/** How long an invitation link can be redeemed. */
export const PROBE_LINK_MS = 48 * 3600_000;
/** Default length of a trial access (the owner may choose 1 to 30 days). */
export const PROBE_ACCESS_DAYS = 14;
export const PROBE_MAX_ACCESS_DAYS = 30;
/** Open (not yet redeemed) invitations at most. */
export const PROBE_MAX_OPEN = 50;
/** Wrong invitation links one sender may try per hour. */
export const PROBE_FAILS_PER_HOUR = 20;
/** Upload limits on a probe server (cli.ts): per file and for the whole server (one FileStore for all vaults). */
export const PROBE_MAX_FILE = 5 * 1024 * 1024;
export const PROBE_MAX_TOTAL = 2 * 1024 * 1024 * 1024;
/**
 * 9.1.13: attachments a tester may keep in a vault (v2.ts filePut), so one tester cannot fill the server's whole limit
 * for everybody (security review 9.1.13).
 */
export const PROBE_MAX_VAULT = 50 * 1024 * 1024;

export const PROBE_NAME_MAX = 60;
export const PROBE_LABEL_MAX = 80;

/** The message of 403 probe_locked (the page shows its own notice with a link to the installation guide). */
export const PROBE_LOCKED_TEXT = 'Diese Funktion gibt es nur auf deinem eigenen backsAIde-Server.';

/** What a tester confirms when redeeming (shown on the page; the server records the text version). */
/** At most this many automatic backups on a probe server (one a day: deleted accounts leave them within a week). */
export const PROBE_BACKUP_KEEP = 7;
export const PROBE_RULES_VERSION = '9.1.13';

export interface ProbeInvite {
  id: string;
  /** SHA-256 of the token (hex). */
  hash: string;
  /** The owner's note for themself, e.g. a first name (optional, shown only in the admin list). */
  label?: string;
  createdAt: string;
  /** Until when the link can be redeemed. */
  linkUntil: string;
  /** Length of the access in days, counted from redeeming. */
  accessDays: number;
  usedAt?: string;
  userId?: string;
}

export class ProbeError extends Error {
  constructor(readonly code: 'invalid' | 'used' | 'expired' | 'rate' | 'full' | 'bad_input' | 'member_limit') {
    super(code);
  }
}

export interface ProbeStatus {
  probe: true;
  tester: boolean;
  warnMs: number;
  resetMs: number;
  until?: string;
}

const hashToken = (t: string): string => createHash('sha256').update(t, 'utf8').digest('hex');
const tokenShape = /^[A-Za-z0-9_-]{43}$/;

export class ProbeService {
  /** Last input per person (memory only). */
  private readonly last = new Map<string, number>();
  /** People whose content changed since their last reset (or who were active since the start). */
  private readonly dirty = new Set<string>();
  private readonly fails = new Map<string, number[]>();
  private readonly pepper = randomBytes(32);
  private chain: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;

  /** Redeeming, withdrawing and the sweep run one after another (review 9.1: no double reset, no half-made accounts). */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.chain.then(fn, fn);
    this.chain = p.catch(() => undefined);
    return p;
  }

  constructor(
    private readonly service: Service,
    readonly enabled: boolean,
    private readonly now: () => number = Date.now,
  ) {}

  /** A tester: on a probe server an account made by an invitation (never the owner, never one an admin made). */
  isTester(userId: string): boolean {
    if (!this.enabled) return false;
    try {
      const u = this.service.users.user(userId);
      return !!u && u.mfaFile !== 'mfa.bin' && !!u.probeUntil;
    } catch {
      // Locked server: nobody is signed in anyway.
      return false;
    }
  }

  status(userId: string): ProbeStatus | undefined {
    if (!this.enabled) return undefined;
    const u = this.service.users.user(userId);
    const tester = this.isTester(userId);
    return { probe: true, tester, warnMs: PROBE_WARN_MS, resetMs: PROBE_RESET_MS, ...(tester && u?.probeUntil ? { until: u.probeUntil } : {}) };
  }

  /** Input of a person (any request that is not a background one, and the page's "Ich bin noch da"). */
  touch(userId: string): void {
    if (!this.isTester(userId)) return;
    this.last.set(userId, this.now());
    this.dirty.add(userId);
  }

  // ---- invitations (owner) ----

  private dir(): Readonly<DirectoryState> {
    return this.service.users.directory.data;
  }

  list(): Array<Omit<ProbeInvite, 'hash'> & { state: 'offen' | 'eingelöst' | 'abgelaufen'; name?: string }> {
    const t = this.now();
    return (this.dir().probeInvites ?? []).map((full) => {
      const { hash, ...i } = full;
      void hash;
      const user = i.userId ? this.service.users.user(i.userId) : null;
      const state = i.usedAt ? 'eingelöst' : Date.parse(i.linkUntil) < t ? 'abgelaufen' : 'offen';
      return { ...i, state, ...(user ? { name: user.name } : {}) };
    });
  }

  async create(label: string | undefined, accessDays: number = PROBE_ACCESS_DAYS): Promise<{ id: string; token: string; linkUntil: string; accessDays: number }> {
    if (!this.enabled) throw new ProbeError('invalid');
    const days = Math.floor(accessDays);
    if (!Number.isFinite(days) || days < 1 || days > PROBE_MAX_ACCESS_DAYS) throw new ProbeError('bad_input');
    const note = label?.trim().slice(0, PROBE_LABEL_MAX) || undefined;
    const token = randomBytes(32).toString('base64url');
    const t = this.now();
    const inv: ProbeInvite = { id: newId(), hash: hashToken(token), createdAt: new Date(t).toISOString(), linkUntil: new Date(t + PROBE_LINK_MS).toISOString(), accessDays: days, ...(note ? { label: note } : {}) };
    await this.service.users.directory.update((s) => {
      const open = (s.probeInvites ?? []).filter((i) => !i.usedAt && Date.parse(i.linkUntil) >= t);
      if (open.length >= PROBE_MAX_OPEN) throw new ProbeError('full');
      s.probeInvites = [...(s.probeInvites ?? []), inv];
    });
    return { id: inv.id, token, linkUntil: inv.linkUntil, accessDays: days };
  }

  revoke(id: string): Promise<boolean> {
    return this.serial(async () => {
      let found = false;
      await this.service.users.directory.update((s) => {
        const before = s.probeInvites ?? [];
        s.probeInvites = before.filter((i) => !(i.id === id && !i.usedAt));
        found = s.probeInvites.length !== before.length;
      });
      return found;
    });
  }

  // ---- redeeming (public) ----

  private senderKey(sender: string): string {
    return createHmac('sha256', this.pepper).update(sender).digest('hex').slice(0, 32);
  }

  private checkRate(sender: string): string {
    const key = this.senderKey(sender);
    const t = this.now();
    const recent = (this.fails.get(key) ?? []).filter((x) => t - x < 3600_000);
    this.fails.set(key, recent);
    if (recent.length >= PROBE_FAILS_PER_HOUR) throw new ProbeError('rate');
    if (this.fails.size > 5000) for (const [k, v] of this.fails) if (!v.some((x) => t - x < 3600_000)) this.fails.delete(k);
    return key;
  }

  private fail(key: string, code: ProbeError['code']): never {
    this.fails.get(key)?.push(this.now());
    throw new ProbeError(code);
  }

  private find(token: string): ProbeInvite | null {
    if (!tokenShape.test(token)) return null;
    const h = hashToken(token);
    return (this.dir().probeInvites ?? []).find((i) => i.hash === h) ?? null;
  }

  /** What the invitation page shows before redeeming. */
  check(token: string, sender: string): { accessDays: number; linkUntil: string } {
    if (!this.enabled) throw new ProbeError('invalid');
    const key = this.checkRate(sender);
    const inv = this.find(token);
    if (!inv) this.fail(key, 'invalid');
    if (inv.usedAt) this.fail(key, 'used');
    if (Date.parse(inv.linkUntil) < this.now()) this.fail(key, 'expired');
    return { accessDays: inv.accessDays, linkUntil: inv.linkUntil };
  }

  /**
   * Redeems an invitation: a member account with a personal vault filled with the example content, and two pairing
   * codes (one for this browser, one for the app). Serial, so one link never makes two accounts.
   */
  redeem(token: string, name: string, confirmed: { adult: boolean; rules: boolean }, sender: string): Promise<{ pairing: { code: string; expiresAt: number }; app: { code: string; expiresAt: number }; until: string }> {
    const run = async () => {
      if (!this.enabled) throw new ProbeError('invalid');
      const clean = name.replace(/[\u0000-\u001f\u007f]/g, '').trim();
      if (!clean || clean.length > PROBE_NAME_MAX || confirmed.adult !== true || confirmed.rules !== true) throw new ProbeError('bad_input');
      const key = this.checkRate(sender);
      const inv = this.find(token);
      if (!inv) this.fail(key, 'invalid');
      if (inv.usedAt) this.fail(key, 'used');
      if (Date.parse(inv.linkUntil) < this.now()) this.fail(key, 'expired');
      let made;
      try {
        made = await this.service.createUser(clean, 'member');
      } catch (e) {
        if (e instanceof MemberLimitError) throw new ProbeError('member_limit');
        throw e;
      }
      const t = this.now();
      const until = new Date(t + inv.accessDays * 24 * 3600_000).toISOString();
      try {
        await this.service.users.directory.update((s) => {
          const u = s.users.find((x) => x.id === made.id);
          const i = (s.probeInvites ?? []).find((x) => x.id === inv.id);
          if (!u || !i || i.usedAt) throw new ProbeError('invalid');
          u.probeUntil = until;
          u.probeRules = { at: new Date(t).toISOString(), version: PROBE_RULES_VERSION, adult: true };
          i.usedAt = new Date(t).toISOString();
          i.userId = made.id;
        });
        await this.seed(made.vaultId);
        const app = await this.service.pairings.create(made.id, true);
        this.last.set(made.id, t);
        return { pairing: made.pairing, app, until };
      } catch (e) {
        // Never leave an account behind that no rule would reset or delete (review 9.1); the link stays usable.
        await this.service.deleteUser(made.id).catch(() => undefined);
        await this.service.users.directory
          .update((s) => {
            const i = (s.probeInvites ?? []).find((x) => x.id === inv.id && x.userId === made.id);
            if (i) {
              delete i.usedAt;
              delete i.userId;
            }
          })
          .catch(() => undefined);
        throw e;
      }
    };
    return this.serial(run);
  }

  // ---- reset and expiry ----

  private async seed(vaultId: string): Promise<void> {
    for (const [path, content] of probeSeed(this.now())) await this.service.notes.write(null, vaultId, path, content, null, 'reject');
  }

  /** Puts the person's personal vault back to the example content (their account, devices and sessions stay). */
  async reset(userId: string): Promise<void> {
    const u = this.service.users.user(userId);
    if (!this.enabled || !u || u.mfaFile === 'mfa.bin' || !u.probeUntil) return;
    const old = this.service.vaults.personalOf(userId);
    if (old) {
      await this.service.vaults.remove(old.id);
      await this.service.workspace.dropVault(old.id);
      await this.service.ext.dropVault(old.id);
    }
    const v = await this.service.vaults.create('Notizen', 'personal', userId);
    await this.seed(v.id);
    this.dirty.delete(userId);
  }

  private sweeping = false;

  /** One round: expired accesses go, idle testers with changes are reset, old invitations are tidied up. */
  sweep(): Promise<void> {
    // A round that is still queued or running makes the next tick a no-op (review 9.1: no overlapping rounds).
    if (this.sweeping) return Promise.resolve();
    this.sweeping = true;
    return this.serial(() => this.sweepNow()).finally(() => {
      this.sweeping = false;
    });
  }

  private async sweepNow(): Promise<void> {
    if (!this.enabled || this.service.isLocked) return;
    const t = this.now();
    const testers: User[] = this.service.users.users().filter((u) => u.mfaFile !== 'mfa.bin' && !!u.probeUntil);
    for (const u of testers) {
      // One person's failure never stops the round for the others (review 9.1); the next round tries again.
      try {
        if (Date.parse(u.probeUntil as string) <= t) {
          await this.service.deleteUser(u.id);
          this.last.delete(u.id);
          this.dirty.delete(u.id);
          continue;
        }
        const last = this.last.get(u.id);
        // After a restart nobody's last input is known: the count starts now, and the content is reset once.
        if (last === undefined) {
          this.last.set(u.id, t);
          this.dirty.add(u.id);
          continue;
        }
        if (this.dirty.has(u.id) && t - last >= PROBE_RESET_MS + PROBE_SLACK_MS) await this.reset(u.id);
      } catch (e) {
        console.error(`probe: ${u.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // Invitations: redeemed ones whose account is gone, and unused ones a day past their link time, are removed.
    const ids = new Set(this.service.users.users().map((u) => u.id));
    const keep = (i: ProbeInvite): boolean => (i.usedAt ? !!i.userId && ids.has(i.userId) : Date.parse(i.linkUntil) + 24 * 3600_000 > t);
    if ((this.dir().probeInvites ?? []).some((i) => !keep(i))) {
      await this.service.users.directory.update((s) => {
        s.probeInvites = (s.probeInvites ?? []).filter(keep);
      });
    }
  }

  start(everyMs = 30_000): void {
    if (!this.enabled || this.timer) return;
    this.timer = setInterval(() => void this.sweep().catch(() => undefined), everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/**
 * Routes closed for testers on a probe server (403 probe_locked). Reading stays open where it shows nothing secret;
 * everything that reaches outside (mail, Claude, the cockpit's computers), installs something, or keeps data beyond
 * the trial is closed.
 */
const LOCKED_MODULES = new Set(['mail', 'claude', 'cockpit', 'bewerbungen', 'umzug']);
export function probeLockedRoute(method: string, path: string, module?: string): boolean {
  // Looking is allowed: pages show what a feature does (testers have no mailboxes, computers or keys to show).
  if (method === 'GET' || method === 'HEAD') return false;
  if (module && LOCKED_MODULES.has(module)) return true;
  if (path.startsWith('/v3/admin/')) return true;
  if (/^\/v3\/(ext|mail|rechner)(\/|$)/.test(path) || path.startsWith('/v3/me/rechner') || path.startsWith('/v3/me/mail')) return true;
  if (/^\/v2\/(backup|update|import)(\/|$)/.test(path)) return true;
  if (/^\/v3\/vaults\/[^/]+\/import$/.test(path)) return true;
  if (/^\/v2\/skills(\/|$)/.test(path)) return true;
  // New keys (Claude connections) and shared vaults (they would outlive the trial with the owner).
  if (method === 'POST' && (path === '/v2/tokens' || path === '/v3/vaults')) return true;
  if (/^\/v3\/me\/(mcp|claude)/.test(path)) return true;
  // Extensions (switching, running, settings, secrets) and sharing the personal vault with others (review 9.1).
  if (/^\/v3\/vaults\/[^/]+\/(extensions|ext|members|rules)(\/|$)/.test(path)) return true;
  if (/^\/v3\/me\/(extensions|secrets)(\/|$)/.test(path)) return true;
  return false;
}
