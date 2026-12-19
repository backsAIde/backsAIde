import { createHash, randomBytes } from 'node:crypto';
import { readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { BackupError, BACKUP_INCLUDE, readArchive } from '../backup.js';
import { CryptoError, safeEqual } from '../crypto/envelope.js';
import { KdfGate } from '../crypto/kdfgate.js';
import { Keystore, newKeyToken, tokenKeyId, type Clock } from '../crypto/keystore.js';
import { EmergencyCodes, emergencyCodeId, isVendorCode, normalizeEmergencyCode } from '../emergency.js';
import { Pairings } from '../pairing.js';
import { Throttle, senderOf } from '../throttle.js';

/**
 * Keys and sessions (6.0 split of the former service): the keystore with the sealed master key, the check of access
 * keys (one scrypt run per check, a server-wide limit), the cache of checked keys, browser sessions, pairing codes,
 * reserve and emergency keys and the first-run setup. Which user a key belongs to and whether it may open a locked
 * server are asked through the hooks, so this class knows nothing about users, vaults or licences.
 */

export interface Session {
  tokenId: string;
  label: string;
  /** The user the key belongs to (6.0). */
  userId: string;
  /** A reserve key: opens the server and manages keys, but never reads notes (see the http layer). */
  reserve?: boolean;
}

export interface KeyHooks {
  /**
   * Opens the stores with the master key (also migrates a 5.x folder). `nextKey`: the staged new master key when the
   * unlocking key reaches it (8.2.1, a master key rotation waits for this unlock).
   */
  attach(masterKey: Buffer, nextKey?: Buffer | null): Promise<void>;
  /** May this key open a server that is still locked? (6.0: only devices of admins.) */
  mayUnlock(keyId: string, masterKey: Buffer): Promise<boolean>;
  /** The user of a key, or null when the key belongs to nobody (it is then refused). */
  userOf(keyId: string): string | null;
  /** The device id a browser session of this key counts as. */
  webDevice(keyId: string): string;
  /** A key was removed (release its device). */
  revoked(keyId: string): Promise<void>;
  /** Whether an emergency code (by its id) was used on this server already (device registry). */
  codeUsed(id: string): boolean;
  /** Marks an emergency code as used for good; false when it was used already (device registry). */
  spendCode(id: string): Promise<boolean>;
  /** The user key of a user (6.1 key separation); the server must be open. */
  userKey(userId: string): Promise<Buffer>;
  isAdmin(userId: string): boolean;
  /** The first admin, who owns reserve and emergency keys. */
  ownerId(): string;
  /** For a key of 6.0 or older in a backup: does it belong to an admin of the folder (read with the master key)? */
  adminInFolder(dataDir: string, keyId: string, masterKey: Buffer): Promise<boolean>;
  /** 8.2.1: changes the user key of a user after one of their keys was revoked (the keystore recorded it as due). */
  rekeyUser(userId: string): Promise<void>;
  /** 8.2.1: an entry of this user was sealed again with their current user key (earlier keys may go now). */
  rewrapped(userId: string): Promise<void>;
}

export type EmergencyResult =
  | { ok: true; id: string; token: string; readyAt: number }
  | { ok: false; reason: 'rate-limited' | 'locked' | 'off' | 'waiting' | 'format' | 'vendor' | 'unknown' | 'used' };

export interface ReserveStatus {
  confirmed: boolean;
  pending: boolean;
  /** The confirmed reserve key comes from before 5.6.2 (no lookup id): the owner should make a new one. */
  renew: boolean;
  usedAt: string | null;
  emergencyReadyAt: number | null;
  emergencyEnabled: boolean;
}

export type AuthResult = Session | 'rate-limited' | 'busy' | 'admin_only' | null;

export interface KeyOptions {
  dataDir: string;
  emergencyDelayMs: number;
  webIdleMs: number;
  /**
   * 7.2: the idle limit of a browser session that holds a connected Claude Code terminal (`longIdle` says so). The page
   * allows 30 minutes; this is a little more, so the page's own warning comes first.
   */
  webIdleTermMs?: number;
  now: Clock;
  /** Clock of the browser sessions (idle and expiry); tests pass their own so they do not depend on machine load. */
  webNow?: Clock;
  keyChecks?: { active: number; queued: number };
  /** 9.1.19: how long a pairing code holds (30 minutes on a probe server, else 10). */
  pairingTtlMs?: number;
}

const WEB_SESSION_MS = 30 * 24 * 60 * 60 * 1000;
/** 9.1.13 (security review): how long one fresh code lets a browser sign-in start Claude on the computer without another. */
export const STEP_UP_MS = 30 * 60 * 1000;
/** 7.2: idle limit with a connected Claude Code terminal (the page's 30 minutes and two for its last ping). */
export const WEB_IDLE_TERM_MS = 32 * 60 * 1000;
const FAIL_WINDOW_MS = 60_000;
const PAIR_FAIL_LIMIT = 10;
/**
 * Wrong pairing, setup and emergency codes of all senders together per minute. 8.2.1 (audit A5): 1000 instead of 200,
 * so a sender rotating IPv6 addresses (now counted per /64 anyway) cannot lock everybody out so easily. Still far too few
 * to guess a code: a pairing code (31^8) lives ten minutes, setup (31^12) and emergency codes (31^20) are longer.
 */
const PAIR_GLOBAL_LIMIT = 1000;
const MAX_TRACKED = 2000;

function recent(map: Map<string, number[]>, key: string): number {
  const now = Date.now();
  return (map.get(key) ?? []).filter((t) => now - t < FAIL_WINDOW_MS).length;
}

function noteFailure(map: Map<string, number[]>, key: string): void {
  const now = Date.now();
  if (map.size > MAX_TRACKED) for (const [k, v] of map) if (v.every((t) => now - t >= FAIL_WINDOW_MS)) map.delete(k);
  map.set(key, [...(map.get(key) ?? []).filter((t) => now - t < FAIL_WINDOW_MS), now]);
}

export class KeyService {
  keystore: Keystore | null = null;
  private masterKeyValue: Buffer | null = null;
  /** 8.2.1: the staged new master key while a rotation waits for the next start (admins made meanwhile get it too). */
  nextMaster: Buffer | null = null;
  private readonly verified = new Map<string, Session>();
  private emergencyBusy = false;
  private readonly tries = new Map<string, Promise<void>>();
  private readonly kdfGate: KdfGate;
  /** Own lane for keys found by their id or lookup id (only real keys get there), with the same limits. */
  private readonly hitGate: KdfGate;
  private readonly pairFailures = new Map<string, number[]>();
  private setupCode: string | null = null;
  private readonly webSessions = new Map<string, { session: Session; device: string; expires: number; lastActive: number; serial: number; idle?: boolean; stepUp?: { factor: string; at: number } }>();
  /** 7.2: counts browser sessions as they are made (a terminal left by an idle session goes only to a later one). */
  private webSerialNow = 0;
  /**
   * 7.2: true when this browser session holds a connected Claude Code terminal (asked of the terminal service, never of
   * the page); it then gets the longer idle limit.
   */
  longIdle: ((sid: string) => boolean) | null = null;
  /** 7.2: true when the person's browser sessions have no idle limit (asked of the user directory, never of the page). */
  idleExempt: ((userId: string) => boolean) | null = null;
  /** 7.4.2: true when an admin granted this person the longer idle limit (asked of the user directory, never of the page). */
  longIdleGranted: ((userId: string) => boolean) | null = null;
  /**
   * Keys (by hash) that were right but cannot open a locked server (members). Remembered until the server opens, so a
   * member's devices retrying do not cost a scrypt run each time and cannot crowd out the admin (review 6.0, finding 11).
   */
  private readonly adminOnly = new Set<string>();
  private setupResolve: (() => void) | null = null;
  readonly setUp = new Promise<void>((r) => {
    this.setupResolve = r;
  });
  readonly pairings: Pairings;
  readonly emergencyCodes: EmergencyCodes;
  readonly throttle: Throttle;
  hooks: KeyHooks | null = null;

  constructor(private readonly opts: KeyOptions) {
    this.pairings = new Pairings(opts.dataDir, Date.now, opts.pairingTtlMs);
    this.emergencyCodes = new EmergencyCodes(opts.dataDir, opts.now);
    this.throttle = new Throttle(opts.dataDir);
    this.kdfGate = new KdfGate(opts.keyChecks?.active, opts.keyChecks?.queued);
    this.hitGate = new KdfGate(opts.keyChecks?.active, opts.keyChecks?.queued);
  }

  private get h(): KeyHooks {
    if (!this.hooks) throw new Error('key service without hooks');
    return this.hooks;
  }

  get masterKey(): Buffer | null {
    return this.masterKeyValue;
  }

  /** Set by the service once the stores are open. */
  opened(masterKey: Buffer): void {
    this.masterKeyValue = masterKey;
    this.nextMaster = null;
    this.adminOnly.clear();
  }

  /**
   * Converts a key of 6.0 or older (it seals the master key) to seal the user key of its person instead, and gives an
   * admin's user key the master key. Needs the token, so it runs when the key is used (or right after it was made).
   */
  async convert(id: string, token: string): Promise<void> {
    const ks = this.keystore;
    const master = this.masterKeyValue;
    if (!ks || !master || ks.isUserScoped(id)) return;
    const userId = this.h.userOf(id);
    if (!userId) return;
    const userKey = await this.h.userKey(userId);
    if (this.h.isAdmin(userId) && !ks.masterFor(userKey)) await ks.setAdmin(userKey, master, true, this.nextMaster);
    await ks.sealForUser(id, userKey, token);
  }

  /**
   * 8.2.1 (review 8.2, B3a): seals an entry again with the current user key of its person when it still seals an earlier
   * one (the user key changed after another key of theirs was revoked). Needs the token, so it runs on the entry's use;
   * an admin's current key gets its copy of the master key first, so the entry never loses the way to it.
   */
  async rewrap(id: string, entryKey: Buffer, token: string): Promise<void> {
    const ks = this.keystore;
    const master = this.masterKeyValue;
    if (!ks || !master || !ks.isUserScoped(id)) return;
    const userId = this.h.userOf(id);
    if (!userId) return;
    const current = await this.h.userKey(userId);
    if (current.equals(entryKey)) {
      if (!(await ks.rewrapEntry(id, null, token))) return;
    } else {
      if (this.h.isAdmin(userId) && !ks.masterFor(current)) await ks.setAdmin(current, master, true, this.nextMaster);
      await ks.rewrapEntry(id, current, token);
    }
    await this.h.rewrapped(userId);
  }

  /** Checked keys of these entries are checked again on their next use (so they are sealed again soon, 8.2.1). */
  forget(ids: string[]): void {
    for (const [k, s] of this.verified) if (ids.includes(s.tokenId)) this.verified.delete(k);
  }

  get keystorePath(): string {
    return join(this.opts.dataDir, 'keys.json');
  }

  async loadKeystore(): Promise<boolean> {
    try {
      this.keystore = await Keystore.load(this.keystorePath, this.opts.now);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      return false;
    }
  }

  retryAfter(client: string): number {
    const c = this.throttle.check(client);
    return c.blocked ? c.retryAfter : 0;
  }

  attemptsLeft(client: string): number | null {
    return this.throttle.attemptsLeft(client);
  }

  // ---- first run ----

  startSetup(): string {
    this.setupCode = newSetupCode();
    return formatSetupCode(this.setupCode);
  }

  get awaitingSetup(): boolean {
    return this.setupCode !== null;
  }

  async completeSetup(code: string, client: string): Promise<{ token: string } | 'rate-limited' | 'done' | null> {
    const checked = this.checkSetupCode(code, client);
    if (typeof checked !== 'object' || checked === null) return checked;
    const expected = checked.code;
    this.setupCode = null;
    const { token } = newKeyToken();
    let created: Awaited<ReturnType<typeof Keystore.create>>;
    try {
      created = await Keystore.create(this.keystorePath, token, 'Erstes Gerät', this.opts.now);
    } catch (e) {
      this.setupCode = expected;
      throw e;
    }
    this.keystore = created.store;
    this.setupResolve?.();
    await this.h.attach(created.dataKey).catch(() => undefined);
    await this.convert(created.id, token).catch(() => undefined);
    return { token };
  }

  private checkSetupCode(code: string, client: string): { code: string } | 'rate-limited' | 'done' | null {
    if (recent(this.pairFailures, `s:${senderOf(client)}`) >= PAIR_FAIL_LIMIT) return 'rate-limited';
    const expected = this.setupCode;
    if (!expected) return 'done';
    if (!safeEqual(normalizeSetupCode(code), expected)) {
      noteFailure(this.pairFailures, `s:${senderOf(client)}`);
      if (recent(this.pairFailures, 's:*all*') >= PAIR_GLOBAL_LIMIT) return 'rate-limited';
      noteFailure(this.pairFailures, 's:*all*');
      return null;
    }
    return { code: expected };
  }

  /** A new server takes over a backup (guarded by the setup code); see the 5.x description, unchanged. */
  async restoreFromBackup(code: string, key: string, body: AsyncIterable<unknown>, client: string, reloadPublic: () => Promise<void>): Promise<'ok' | 'rate-limited' | 'done' | 'wrong_key' | 'busy' | BackupError['code'] | null> {
    const checked = this.checkSetupCode(code, client);
    if (typeof checked !== 'object' || checked === null) return checked;
    const expected = checked.code;
    this.setupCode = null;
    const tmp = join(this.opts.dataDir, `.restore-${randomBytes(6).toString('hex')}`);
    let moved = false;
    try {
      let unlocked: Awaited<ReturnType<Keystore['unlock']>> = null;
      let backupKeys: Keystore | null = null;
      let wrongKey = false;
      let busy = false;
      const checkKeys = async (path: string): Promise<void> => {
        if (path !== 'keys.json') return;
        const ks = await Keystore.load(join(tmp, 'keys.json')).catch(() => null);
        if (!ks) throw new BackupError('no_keys');
        backupKeys = ks;
        // The file comes from the sender: its scrypt runs share the server-wide limit with every other key check.
        const r = key.length <= 200 ? await this.kdfGate.run(() => ks.unlock(key)) : null;
        if (r === 'busy') {
          busy = true;
          throw new BackupError('format');
        }
        unlocked = r;
        if (!unlocked || ks.flagsOf(unlocked.id).mcp) {
          unlocked = null;
          wrongKey = true;
          throw new BackupError('format');
        }
      };
      try {
        await readArchive(body, tmp, undefined, checkKeys);
      } catch (e) {
        if (busy) return 'busy';
        if (wrongKey) {
          noteFailure(this.pairFailures, `s:${senderOf(client)}`);
          return 'wrong_key';
        }
        if (e instanceof BackupError) return e.code;
        throw e;
      }
      const opened = unlocked as Awaited<ReturnType<Keystore['unlock']>>;
      if (!opened) return 'no_keys';
      // Only an admin's key takes over a backup (review 6.0, finding 4): a member's key opens no master key (6.1 keys),
      // and for keys of 6.0 the directory inside the backup must name an admin as the key's user.
      const bks = backupKeys as Keystore | null;
      const master = opened.user ? (bks?.masterFor(opened.dataKey) ?? null) : opened.dataKey;
      if (!master || (!opened.user && !(await this.h.adminInFolder(tmp, opened.id, master)))) {
        noteFailure(this.pairFailures, `s:${senderOf(client)}`);
        return 'wrong_key';
      }
      // 7.5: a SQLite file at the top (community.sqlite) goes with its side files, so no old -wal meets the restored file.
      for (const top of BACKUP_INCLUDE) for (const f of top.endsWith('.sqlite') ? [top, `${top}-wal`, `${top}-shm`] : [top]) await rm(join(this.opts.dataDir, f), { recursive: true, force: true });
      const names = (await readdir(tmp)).sort((a, b) => (a === 'keys.json' ? 1 : b === 'keys.json' ? -1 : 0));
      const done: string[] = [];
      try {
        for (const top of names) {
          await rename(join(tmp, top), join(this.opts.dataDir, top));
          done.push(top);
        }
      } catch (e) {
        for (const top of done) await rm(join(this.opts.dataDir, top), { recursive: true, force: true }).catch(() => undefined);
        throw e;
      }
      moved = true;
      this.keystore = await Keystore.load(this.keystorePath, this.opts.now);
      await reloadPublic();
      this.setupResolve?.();
      await this.h.attach(master, opened.user ? bks?.nextMasterFor(opened.dataKey) : null).catch(() => undefined);
      await this.convert(opened.id, key).catch(() => undefined);
      return 'ok';
    } finally {
      if (!moved) this.setupCode = expected;
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** First start with a key from the installer, or a test: creates the keystore. */
  async createFirst(label: string, token: string): Promise<{ id: string; dataKey: Buffer }> {
    const created = await Keystore.create(this.keystorePath, token, label, this.opts.now);
    this.keystore = created.store;
    return { id: created.id, dataKey: created.dataKey };
  }

  /** Caches a checked token right away (keys this server made itself). */
  remember(token: string, session: Session): void {
    this.verified.set(hash(token), session);
  }

  // ---- key checks ----

  async authenticate(token: string | undefined, client: string): Promise<AuthResult> {
    const cached = token && token.length <= 200 ? this.verified.get(hash(token)) : undefined;
    if (cached) return cached;
    if (!token || !this.keystore) return null;
    const prev = this.tries.get(client) ?? Promise.resolve();
    const run = prev.then(() => this.checkKey(token, client));
    const tail = run.then(() => undefined, () => undefined);
    this.tries.set(client, tail);
    void tail.then(() => {
      if (this.tries.get(client) === tail) this.tries.delete(client);
    });
    return run;
  }

  private async checkKey(token: string, client: string): Promise<AuthResult> {
    const again = this.verified.get(hash(token));
    if (again) return again;
    const ks = this.keystore;
    if (!ks) return null;
    if (this.throttle.check(client).blocked) return 'rate-limited';
    if (token.length > 200) return this.fail(client);
    // A member's key on a locked server: known to be right and unable to open it; no scrypt run for the retry.
    if (!this.masterKeyValue && this.adminOnly.has(hash(token)) && ks.isLookupHit(token)) return 'admin_only';
    // A hit (6.0 token naming an entry, or a lookup id) can only come from someone holding a real key: it gets its own
    // lane, so wrong keys waiting for the slow lane (old entries without lookup id) never crowd it out. A miss costs no
    // scrypt run at all when no old entries exist, and never for a 6.0 token.
    const hit = ks.isLookupHit(token);
    if (!hit && (tokenKeyId(token) !== null || ks.slowEntries() === 0)) return this.fail(client);
    const unlocked = await (hit ? this.hitGate : this.kdfGate).run(() => ks.unlock(token));
    if (unlocked === 'busy') return 'busy';
    if (!unlocked) return this.fail(client);
    await this.throttle.success(client);
    if (!this.masterKeyValue) {
      // After a restart only a device of an admin opens the server (owner decision); the key itself was right. Keys of
      // 6.1 seal a user key: only an admin's user key reaches the master key. Older keys are checked in the directory.
      const master = unlocked.user ? ks.masterFor(unlocked.dataKey) : (await this.h.mayUnlock(unlocked.id, unlocked.dataKey)) ? unlocked.dataKey : null;
      if (!master) {
        if (this.adminOnly.size < MAX_TRACKED) this.adminOnly.add(hash(token));
        return 'admin_only';
      }
      await this.h.attach(master, unlocked.user ? ks.nextMasterFor(unlocked.dataKey) : null);
    }
    const entry = ks.list().find((e) => e.id === unlocked.id);
    // Revoked while its check was running: not cached; the key was right when it was typed, so no wrong try counts.
    if (!entry) return null;
    const userId = this.h.userOf(unlocked.id);
    if (!userId) return this.fail(client);
    const session: Session = { tokenId: unlocked.id, label: entry.label, userId, ...(unlocked.reserve ? { reserve: true } : {}) };
    if (!unlocked.user) await this.convert(unlocked.id, token).catch(() => undefined);
    else await this.rewrap(unlocked.id, unlocked.dataKey, token).catch(() => undefined);
    this.verified.set(hash(token), session);
    if (unlocked.reserve) await ks.noteReserveUsed();
    return session;
  }

  private async fail(client: string): Promise<null> {
    await this.throttle.fail(client);
    return null;
  }

  // ---- browser sessions ----

  createWebSession(session: Session): { sid: string; device: string } {
    const sid = randomBytes(32).toString('base64url');
    const device = this.h.webDevice(session.tokenId);
    const now = (this.opts.webNow ?? Date.now)();
    this.webSessions.set(hash(sid), { session, device, expires: now + WEB_SESSION_MS, lastActive: now, serial: ++this.webSerialNow });
    return { sid, device };
  }

  webSession(sid: string | undefined, activity = true): { session: Session; device: string; serial: number } | 'idle' | null {
    if (!sid) return null;
    const w = this.webSessions.get(hash(sid));
    if (!w) return null;
    const now = (this.opts.webNow ?? Date.now)();
    if (w.expires < now) {
      this.webSessions.delete(hash(sid));
      return null;
    }
    // 7.2: with a connected Claude Code terminal (checked by the server, not claimed by the page) the limit is longer.
    // A person who switched the idle sign-out off (confirmed with key and code, allowed by the admin) has none; the
    // 30-day expiry above, an explicit sign-out and revoking the key still end the session.
    const exempt = !w.idle && this.idleExempt?.(w.session.userId) === true;
    // 7.4.2: the same longer limit when an admin granted it to the person (their request, the admin's decision).
    const long = !exempt && !w.idle && now - w.lastActive > this.opts.webIdleMs && (this.longIdle?.(sid) === true || this.longIdleGranted?.(w.session.userId) === true);
    const limit = long ? Math.max(this.opts.webIdleMs, this.opts.webIdleTermMs ?? WEB_IDLE_TERM_MS) : this.opts.webIdleMs;
    if (w.idle || (!exempt && now - w.lastActive > limit)) {
      w.idle = true;
      if (now - w.lastActive > 24 * 3600 * 1000) this.webSessions.delete(hash(sid));
      return 'idle';
    }
    if (activity) w.lastActive = now;
    if (!this.tokens().some((t) => t.id === w.session.tokenId)) {
      this.webSessions.delete(hash(sid));
      return null;
    }
    return w;
  }

  /**
   * Ends a browser session. 7.2: `idle` (the page signed out after its idle time) only marks it idle, like the server's
   * own idle limit: the person's terminals then keep running for a while and can be taken again after a new sign-in.
   * An explicit sign-out removes it, and its terminals end.
   */
  endWebSession(sid: string | undefined, idle = false): { userId: string; keyId: string } | null {
    if (!sid) return null;
    const w = this.webSessions.get(hash(sid));
    if (idle && w) w.idle = true;
    else this.webSessions.delete(hash(sid));
    return w ? { userId: w.session.userId, keyId: w.session.tokenId } : null;
  }

  /**
   * 9.1.13: this browser sign-in gave a fresh authenticator code for Claude on the computer, so the next starts need
   * none. `set` records it. Only a live sign-in of the same person and key counts, only for STEP_UP_MS (also when the
   * idle sign-out is switched off) and only for the same factor (`factor`: MfaStore.factorId; a new setup ends it).
   * It ends with the sign-in too (sign-out, idle, expiry, revoked key, restart of the server).
   */
  webStepUp(sid: string | undefined, userId: string, keyId: string, factor: string, set = false): boolean {
    const w = sid ? this.webSessions.get(hash(sid)) : undefined;
    if (!factor || !w || w.idle || w.session.userId !== userId || w.session.tokenId !== keyId) return false;
    const now = (this.opts.webNow ?? Date.now)();
    if (set) w.stepUp = { factor, at: now };
    return !!w.stepUp && w.stepUp.factor === factor && now - w.stepUp.at < STEP_UP_MS;
  }

  /** 7.2: the number of the newest browser session so far (compare `webSession().serial`). */
  webSerial(): number {
    return this.webSerialNow;
  }

  // ---- keys ----

  /** Adds a key (6.0 token format). The caller registers the device for its user. */
  async addKey(label: string, userId: string, opts: { mcp?: boolean; preapproved?: boolean } = {}): Promise<{ id: string; token: string }> {
    if (!this.keystore || !this.masterKeyValue) throw new CryptoError('service is locked');
    const { token } = newKeyToken();
    const id = await this.keystore.addEntry(await this.h.userKey(userId), token, label.slice(0, 60));
    if (opts.mcp) await this.keystore.setFlag(id, 'mcp', true);
    if (opts.preapproved) await this.keystore.setFlag(id, 'preapproved', true);
    this.verified.set(hash(token), { tokenId: id, label: label.slice(0, 60), userId });
    return { id, token };
  }

  /** A new device trades a pairing code for its own key. `make` creates the key for the user the code was made for. */
  async pair(code: string, client: string, make: (user: string | null, foreign: boolean) => Promise<{ token: string } | null>): Promise<{ token: string } | 'rate-limited' | 'locked' | null> {
    // 8.2.1 (audit A5): counted per sender (an IPv6 address for its /64), as wrong access keys are.
    const from = senderOf(client);
    if (recent(this.pairFailures, from) >= PAIR_FAIL_LIMIT || recent(this.pairFailures, '*all*') >= PAIR_GLOBAL_LIMIT) return 'rate-limited';
    if (!this.keystore || !this.masterKeyValue) return 'locked';
    const r = await this.pairings.redeemUser(code);
    if (!r) {
      noteFailure(this.pairFailures, from);
      noteFailure(this.pairFailures, '*all*');
      return null;
    }
    return make(r.user, r.foreign);
  }

  /**
   * Removes a key. 8.2.1 (review 8.2, B3a): the user key of its person changes too (`rekey`, off when the person is being
   * removed anyway): the need is recorded in the same save as the removal, the change follows at once and, if it fails,
   * at the next start. A thief holding the revoked key and an old copy of the data folder then opens nothing in later
   * copies (see SECURITY.md for the one exception while other keys of an admin wait to be sealed again).
   */
  async revoke(id: string, rekey = true): Promise<void> {
    if (!this.keystore) throw new CryptoError('service is locked');
    const userId = rekey && this.masterKeyValue ? this.h.userOf(id) : null;
    await this.keystore.removeEntry(id, userId ?? undefined);
    for (const [k, s] of this.verified) if (s.tokenId === id) this.verified.delete(k);
    await this.h.revoked(id);
    if (userId) {
      await this.h.rekeyUser(userId).catch((e: unknown) => {
        console.error(`backsAIde: the user key did not change after a revoke (${e instanceof Error ? e.message : String(e)}); it changes at the next start.`);
      });
    }
  }

  tokens(): { id: string; label: string; reserve: boolean; confirmed: boolean }[] {
    return this.keystore?.list() ?? [];
  }

  // ---- reserve and emergency ----

  async createReserve(userId: string): Promise<{ id: string; token: string }> {
    if (!this.keystore || !this.masterKeyValue) throw new CryptoError('service is locked');
    await this.keystore.dropPendingReserve();
    const { token } = newKeyToken();
    const id = await this.keystore.addEntry(await this.h.userKey(userId), token, 'Reserveschlüssel', true);
    return { id, token };
  }

  async confirmReserve(id: string, fromReserve = false): Promise<boolean> {
    if (!this.keystore) throw new CryptoError('service is locked');
    const before = this.keystore.list().filter((e) => e.reserve && e.id !== id).map((e) => e.id);
    if (!(await this.keystore.confirmReserve(id, fromReserve))) return false;
    for (const [k, s] of this.verified) if (before.includes(s.tokenId)) this.verified.delete(k);
    return true;
  }

  reserveStatus(): ReserveStatus {
    const r = (this.keystore?.list() ?? []).filter((e) => e.reserve);
    return {
      confirmed: r.some((e) => e.confirmed),
      pending: r.some((e) => !e.confirmed),
      renew: r.some((e) => e.confirmed && e.slow) && !r.some((e) => !e.confirmed),
      usedAt: this.keystore?.reserveUsedAt() ?? null,
      emergencyReadyAt: this.keystore?.emergencyPending() ?? null,
      emergencyEnabled: this.keystore?.emergencyEnabled ?? true,
    };
  }

  async redeemEmergency(code: string, client: string): Promise<EmergencyResult> {
    if (recent(this.pairFailures, `e:${senderOf(client)}`) >= PAIR_FAIL_LIMIT || recent(this.pairFailures, 'e:*all*') >= PAIR_GLOBAL_LIMIT) return { ok: false, reason: 'rate-limited' };
    if (!this.keystore || !this.masterKeyValue) return { ok: false, reason: 'locked' };
    if (!this.keystore.emergencyEnabled) return { ok: false, reason: 'off' };
    if (this.keystore.emergencyPending() !== null || this.emergencyBusy) return { ok: false, reason: 'waiting' };
    this.emergencyBusy = true;
    try {
      // Only codes made on this server with the `emergency-code` command count; codes of the rights holder (until 6.9) do not.
      const c = normalizeEmergencyCode(code);
      const codeId = c ? emergencyCodeId(c) : '';
      const reason = !c ? (isVendorCode(code) ? 'vendor' : 'format') : this.h.codeUsed(codeId) ? 'used' : !(await this.emergencyCodes.has(c)) ? 'unknown' : (await this.h.spendCode(codeId)) ? null : 'used';
      if (reason !== null || !c) {
        noteFailure(this.pairFailures, `e:${senderOf(client)}`);
        noteFailure(this.pairFailures, 'e:*all*');
        return { ok: false, reason: reason ?? 'format' };
      }
      // Spent for good in the registry already; a leftover line in the code file cannot be used again.
      await this.emergencyCodes.remove(c).catch(() => undefined);
      const readyAt = this.opts.now() + this.opts.emergencyDelayMs;
      const { token } = newKeyToken();
      const id = await this.keystore.addEntry(await this.h.userKey(this.h.ownerId()), token, 'Notfall-Reserveschlüssel', true, readyAt);
      return { ok: true, id, token, readyAt };
    } finally {
      this.emergencyBusy = false;
    }
  }

  async cancelEmergency(): Promise<boolean> {
    return (await this.keystore?.cancelEmergency()) ?? false;
  }

  async setEmergencyEnabled(on: boolean): Promise<void> {
    if (!this.keystore) throw new CryptoError('service is locked');
    await this.keystore.setEmergencyEnabled(on);
  }

  async dismissReserveNotice(): Promise<void> {
    await this.keystore?.clearReserveNotice();
  }
}

/** Letters and digits that cannot be mixed up when read aloud or typed (no 0/O, 1/I/L). */
const SETUP_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function newSetupCode(): string {
  let out = '';
  while (out.length < 12) {
    const b = randomBytes(1)[0] ?? 255;
    if (b < 248) out += SETUP_ALPHABET[b % 31];
  }
  return out;
}

const formatSetupCode = (c: string): string => `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`;

export const normalizeSetupCode = (c: string): string => c.slice(0, 60).toUpperCase().replace(/[\s-]/g, '');

export function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** 32 random bytes as base64url, the 5.x format the installers make (still accepted for the first key). */
export const PRESET_TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;
