import { WorkspaceStore } from './app/workspace.js';
import { VorgangStore } from './app/vorgaenge.js';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BackupError, Pause } from './backup.js';
import { CryptoError } from './crypto/envelope.js';
import { newKeyToken, userKeyMark, type Clock, type Keystore } from './crypto/keystore.js';
import { rekeyDataDir } from './crypto/rotate-master.js';
import { MfaStore } from './mfa.js';
import { FingerChallenges, parseFingerKey, verifyFinger, type FingerPurpose } from './finger.js';
import { DeviceRegistry, WEB_USER, deviceIdFor, webUserDevice } from './devices/registry.js';
import { OperatorStore, type OperatorPublic } from './operator.js';
import { AusweisStore, KONTROLLWORT_KEY, isKontrollwort } from './ausweis.js';
import { TlsPins } from './tlspins.js';
import { LinkStore } from './mail/links.js';
import { Weckposten } from './weckposten.js';
import { PROBE_PAIRING_TTL_MS, type Pairings } from './pairing.js';
import type { Throttle } from './throttle.js';
import { FileStore, type FileLimits } from './vault/files.js';
import { SkillStore } from './skills/store.js';
import type { BaseRev, NoteRecord } from './vault/vault.js';
import { KeyService, PRESET_TOKEN_FORMAT, type AuthResult, type EmergencyResult, type ReserveStatus, type Session } from './app/keys.js';
import { detectLayout, ownerDirectory, runMigration, writeLayout } from './app/migrate.js';
import { Keyrings } from './app/keyrings.js';
import { NoteService, type WriteMode } from './app/notes.js';
import { DeviceLimitError, MAX_DEVICES_PER_MEMBER, UserService } from './app/users.js';
import { ratingText } from './bewertung.js';
import { hintsText } from './hinweise.js';
import { VaultService, type Principal } from './app/vaults.js';
import { Directory, type Device, type ServerRole } from './users/directory.js';
import { CollabService, type CollabOptions } from './collab/service.js';
import { ChatService } from './app/chat.js';
import { ApplicationService, ApplyError } from './app/applications.js';
import { HelpStore } from './app/hilfe.js';
import { writeExamples } from './app/example-seed.js';
import { InviteService } from './app/invites.js';
import { PROBE_MAX_VAULT, ProbeService } from './app/probe.js';
import { NewerSqliteError } from './storage/sqlite.js';
import { COMMUNITY_DB_FILE, CommunityStore } from './storage/community.js';
import { DEFAULT_QUERY_LIMITS, QueryService, type QueryLimits } from './app/query.js';
import { BaseService, DEFAULT_BASE_LIMITS, type BaseLimits } from './app/bases.js';
import type { NoteStore, StoredNote } from './storage/notes.js';
import { ExtensionService, type ExtOptions } from './ext/service.js';
import { ExtStore } from './ext/store.js';
import { Zustand, type ZustandOptions } from './zustand/center.js';

/**
 * The composition root of the server (6.0). The work is done by the services in app/: keys and sessions
 * (`KeyService`), users and devices (`UserService`), vaults and rights (`VaultService`), notes (`NoteService`) and the
 * device registry. This class opens them with the master key, connects them and keeps the entry points the REST layer,
 * the Claude layer, the importer and the tests use. The second-factor policy lives here, because it joins keys, users
 * and the device registry.
 *
 * The master key is never stored: the server stays locked until the first valid key of an admin arrives.
 */

export interface ServiceOptions {
  dataDir: string;
  files?: FileLimits;
  emergencyDelayMs?: number;
  webIdleMs?: number;
  /** 7.2: idle limit of a browser session with a connected Claude Code terminal (tests shorten it). */
  webIdleTermMs?: number;
  backupDir?: string;
  /** 7.5.0: second backup place fixed by the environment (BSA_BACKUP_DIR2). */
  backupDir2?: string;
  /** 7.5.0: test clock and probes of the self-monitoring (zustand/center.ts). */
  zustand?: Partial<Pick<ZustandOptions, 'now' | 'disk' | 'memory' | 'platform' | 'lebenszeichen'>>;
  mfaNow?: () => number;
  emergencyNow?: Clock;
  /** Clock of the browser sessions (tests). */
  webNow?: Clock;
  keyChecks?: { active: number; queued: number };
  /** Log lines of the migration and of redeemed emergency codes (default: console). */
  log?: (m: string) => void;
  /** Real-time collaboration limits and timings (6.2; tests shorten them). */
  collab?: Partial<CollabOptions>;
  /** Search limits (6.4); tests set small ones. */
  query?: Partial<QueryLimits>;
  /** Limits of bases, Dataview queries and task lists (6.7); tests set small ones. */
  bases?: Partial<BaseLimits>;
  /** Extension system (6.9): catalogue, sandbox limits, network and terminal for tests. */
  ext?: ExtOptions;
  /** 9.1.0: probe server (BSA_PROBE=1): invitations, reset after idle time, closed features for testers (app/probe.ts). */
  probe?: boolean;
  /** 9.1.0: clock of the probe server (tests). */
  probeNow?: () => number;
}

export const EMERGENCY_DELAY_MS = 48 * 60 * 60 * 1000;
/** 8.4.1: the page signs out after 10 minutes (idle.tsx IDLE_MS); the server's limit is a little longer, so it never ends first. */
export const WEB_IDLE_MS = 12 * 60 * 1000;
const OWNER_MFA_KEY = 'mfa:server';
/** An old key of a member (6.0 or older) unused this long is revoked (review 6.1, IR-7). */
export const STALE_KEY_MS = 30 * 24 * 3600 * 1000;

export type { EmergencyResult, ReserveStatus, Session };

export type SaveResult = { ok: true; note: NoteRecord } | { ok: false; current: NoteRecord | null; copy?: NoteRecord };

/** How a request came in (decided by the HTTP layer, never by the client). */
export type ClientKind = 'browser' | 'app' | 'claude';

/**
 * Review of 8.2.0 (L4): earlier user keys of a person kept at most (beyond those an unused key still needs, see
 * Service.capPrevKeys). SECURITY.md, "Gerät gesperrt".
 */
export const MAX_PREV_KEYS = 5;

/** What kind of key signed in (see Service.keyKind). */
export type KeyKind = 'person' | 'mcp' | 'reserve' | 'agent';

export class Service {
  readonly keys: KeyService;
  /**
   * 7.1: the port of the loopback agent gateway (set by startAgentListener at boot). Null: no gateway, Claude Code in
   * a terminal gets no notes.
   */
  agentGateway: { port: number } | null = null;
  private filesInst: FileStore | null = null;
  private skillsInst: SkillStore | null = null;
  private devicesInst: DeviceRegistry | null = null;
  private usersInst: UserService | null = null;
  private vaultsInst: VaultService | null = null;
  private notesInst: NoteService | null = null;
  private keyringsInst: Keyrings | null = null;
  private collabInst: CollabService | null = null;
  private chatInst: ChatService | null = null;
  private chatTimer: NodeJS.Timeout | null = null;
  private applicationsInst: ApplicationService | null = null;
  private applicationsTimer: NodeJS.Timeout | null = null;
  private queryInst: QueryService | null = null;
  private basesInst: BaseService | null = null;
  private workspaceInst: WorkspaceStore | null = null;
  private vorgaengeInst: VorgangStore | null = null;
  private extStore: ExtStore | null = null;
  private extInst: ExtensionService | null = null;
  private staleTimer: NodeJS.Timeout | null = null;
  private unlocking: Promise<void> | null = null;
  private readonly listeners = new Set<(rev: number) => void>();
  private readonly vorgangListeners = new Set<(userId: string) => void>();

  readonly operator: OperatorStore;
  /** 9.1.0: the probe server (does nothing unless started with BSA_PROBE=1). */
  readonly probe: ProbeService;
  /** 9.2.0: invitation links of an ordinary server (off on a probe server, which has its own). */
  readonly invites: InviteService;
  /** 9.2.0: help videos uploaded by an admin (data folder `hilfe/`, not in backups). */
  readonly hilfe: HelpStore;
  /** 8.5.0: the identity key clients check before they send a secret. */
  readonly ausweis: AusweisStore;
  /** 8.5.0: the TLS keys this server answers with (bound Server-Ausweis, CT check). Configured at start (cli.ts). */
  readonly tlsPins = new TlsPins();
  /** 8.5.0: download links for files too large for a mail. */
  readonly links: LinkStore;
  /** 8.5.0: wakes listed computers of the home network for the person's devices on the way. */
  readonly weckposten: Weckposten;
  /** Second factor of the owner (first admin); further users have their own (`users.mfaFor`). */
  readonly mfa: MfaStore;
  /** 8.6.0: open screen-lock challenges (memory only). */
  readonly fingerChallenges: FingerChallenges;
  publicServerId: string | null = null;
  /** Why the move from 5.x cannot go on (the server then stays locked); null when all is well. */
  migrationBlocked: string | null = null;

  constructor(private readonly opts: ServiceOptions) {
    this.probe = new ProbeService(this, opts.probe === true, opts.probeNow);
    this.invites = new InviteService(this, opts.probe !== true, opts.probeNow);
    this.hilfe = new HelpStore(opts.dataDir);
    this.keys = new KeyService({
      dataDir: opts.dataDir,
      emergencyDelayMs: opts.emergencyDelayMs ?? EMERGENCY_DELAY_MS,
      webIdleMs: opts.webIdleMs ?? WEB_IDLE_MS,
      now: opts.emergencyNow ?? Date.now,
      ...(opts.webNow ? { webNow: opts.webNow } : {}),
      ...(opts.keyChecks ? { keyChecks: opts.keyChecks } : {}),
      ...(opts.webIdleTermMs ? { webIdleTermMs: opts.webIdleTermMs } : {}),
      // 9.1.19: pairing codes hold 30 minutes on a probe server.
      ...(opts.probe === true ? { pairingTtlMs: PROBE_PAIRING_TTL_MS } : {}),
    });
    // 7.2: the longer idle limit only while the terminal service sees a connected Claude Code terminal of the session.
    this.keys.longIdle = (sid) => this.extInst?.terminal.holdsLive(sid) ?? false;
    // 7.2: no idle limit for a person who switched it off (confirmed), while the admin allows that.
    this.keys.idleExempt = (userId) => !this.probe.isTester(userId) && (this.usersInst?.idleExempt(userId) ?? false);
    // 7.4.2: the longer idle limit an admin granted to the person.
    this.keys.longIdleGranted = (userId) => !this.probe.isTester(userId) && (this.usersInst?.longIdleGranted(userId) ?? false);
    this.operator = new OperatorStore(opts.dataDir);
    this.ausweis = new AusweisStore(opts.dataDir);
    this.links = new LinkStore(opts.dataDir);
    this.weckposten = new Weckposten(opts.dataDir);
    this.mfa = new MfaStore(opts.dataDir, opts.mfaNow);
    this.fingerChallenges = new FingerChallenges(opts.mfaNow);
    this.keys.hooks = {
      attach: (k, next) => this.attach(k, next ?? null),
      mayUnlock: (id, k) => this.mayUnlock(id, k),
      userOf: (id) => this.usersInst?.device(id)?.userId ?? null,
      webDevice: (id) => {
        const user = this.usersInst?.device(id)?.userId;
        return user && user !== this.users.owner().id ? webUserDevice(user) : (this.devices.deviceOf(id) ?? deviceIdFor(id));
      },
      revoked: (id) => this.afterRevoke(id),
      codeUsed: (id) => this.devices.codeUsed(id),
      spendCode: (id) => this.devices.spendCode(id),
      userKey: (id) => this.keyrings.userKey(id),
      isAdmin: (id) => this.usersInst?.isAdmin(id) ?? false,
      ownerId: () => this.users.owner().id,
      adminInFolder: (folder, keyId, master) => adminIn(folder, keyId, master),
      rekeyUser: (id) => this.rekeyUser(id),
      rewrapped: (id) => this.serialKeys(() => this.dropFinishedPrev(this.keys.keystore, this.keyrings, this.users, this.keys.masterKey, id)),
    };
  }

  // ---- forwarded key functions ----

  get pairings(): Pairings {
    return this.keys.pairings;
  }

  get throttle(): Throttle {
    return this.keys.throttle;
  }

  get setUp(): Promise<void> {
    return this.keys.setUp;
  }

  get awaitingSetup(): boolean {
    return this.keys.awaitingSetup;
  }

  retryAfter(client: string): number {
    return this.keys.retryAfter(client);
  }

  attemptsLeft(client: string): number | null {
    return this.keys.attemptsLeft(client);
  }

  authenticate(token: string | undefined, client: string): Promise<AuthResult> {
    return this.keys.authenticate(token, client);
  }

  createWebSession(session: Session): { sid: string; device: string } {
    return this.keys.createWebSession(session);
  }

  webSession(sid: string | undefined, activity = true): { session: Session; device: string; serial: number } | 'idle' | null {
    return this.keys.webSession(sid, activity);
  }

  /** 9.1.13: a fresh code for Claude on the computer was given in this browser sign-in, with the factor active now. */
  async webStepUp(sid: string | undefined, userId: string, keyId: string, set = false): Promise<boolean> {
    if (!sid) return false;
    const factor = await this.users.mfaFor(userId).then((m) => m.factorId, () => '');
    return this.keys.webStepUp(sid, userId, keyId, factor, set);
  }

  /** `idle` (7.2): the page signed out after its idle time; the person's terminals keep running for a while. */
  endWebSession(sid: string | undefined, idle = false): void {
    const who = this.keys.endWebSession(sid, idle);
    // Review 7.2 (finding 7): an explicit sign-out also ends the terminals an earlier idle browser session of the same
    // person with the same key left running.
    if (who && !idle) this.extInst?.terminal.endOrphans(who.userId, who.keyId);
    this.collabInst?.sweep();
    this.extInst?.terminal.sweep();
  }

  /** 7.2: the number of the newest browser session so far. */
  webSerial(): number {
    return this.keys.webSerial();
  }

  tokens(): { id: string; label: string; reserve: boolean; confirmed: boolean }[] {
    return this.keys.tokens();
  }

  reserveStatus(): ReserveStatus {
    return this.keys.reserveStatus();
  }

  cancelEmergency(): Promise<boolean> {
    return this.keys.cancelEmergency();
  }

  setEmergencyEnabled(on: boolean): Promise<void> {
    return this.keys.setEmergencyEnabled(on);
  }

  dismissReserveNotice(): Promise<void> {
    return this.keys.dismissReserveNotice();
  }

  async confirmReserve(id: string, fromReserve = false): Promise<boolean> {
    const ok = await this.keys.confirmReserve(id, fromReserve);
    // A reserve key that waited to be sealed again went with the confirmation: earlier user keys may go now (8.2.1).
    if (ok && this.keyringsInst && this.usersInst) await this.serialKeys(() => this.dropFinishedPrev(this.keys.keystore, this.keyrings, this.users, this.keys.masterKey, this.users.owner().id)).catch(() => undefined);
    return ok;
  }

  get isLocked(): boolean {
    return this.keys.masterKey === null;
  }

  get dataDir(): string {
    return this.opts.dataDir;
  }

  get backupDir(): string | null {
    // 7.5.0: without BSA_BACKUP_DIR the folder the owner chose in the Verwaltung.
    return this.opts.backupDir ?? this.zustandInst?.configuredPrimary ?? null;
  }

  private zustandInst: Zustand | null = null;
  /** 7.5.0: backup centre, second backup place, self-monitoring and status address (zustand/center.ts). */
  get zustand(): Zustand {
    this.zustandInst ??= new Zustand({
      dataDir: this.opts.dataDir,
      envPrimary: this.opts.backupDir ?? null,
      envSecond: this.opts.backupDir2 ?? null,
      pause: this.withWritesPaused,
      masterKey: () => this.keys.masterKey,
      // 8.2.1: backups made before a master key rotation are checked with the key they were made with.
      oldMasterKeys: () => { const m = this.keys.masterKey; return m && this.keys.keystore ? this.keys.keystore.retiredMasters(m) : []; },
      failedSignIns: () => this.throttle.recentFailures(),
      ownerRechner: () => (this.isLocked || !this.extInst ? null : this.extInst.terminal.rechner.all().some((r) => r.userId === this.users.owner().id)),
      ownCerts: () => this.tlsPins.certs(),
      ...this.opts.zustand,
    });
    return this.zustandInst;
  }

  // ---- opening ----

  private async loadPublic(): Promise<boolean> {
    await mkdir(this.opts.dataDir, { recursive: true });
    await this.operator.loadPublic();
    await this.ausweis.loadLocal();
    await this.keys.throttle.load();
    this.publicServerId = await readFile(join(this.opts.dataDir, 'server-id.txt'), 'utf8').then((t) => t.trim() || null, () => null);
    return this.keys.loadKeystore();
  }

  async initializeForSetup(): Promise<{ setupCode: string } | null> {
    if (await this.loadPublic()) return null;
    return { setupCode: this.keys.startSetup() };
  }

  completeSetup(code: string, client: string): Promise<{ token: string } | 'rate-limited' | 'done' | null> {
    return this.keys.completeSetup(code, client);
  }

  restoreFromBackup(code: string, key: string, body: AsyncIterable<unknown>, client: string): Promise<'ok' | 'rate-limited' | 'done' | 'wrong_key' | 'busy' | BackupError['code'] | null> {
    return this.keys.restoreFromBackup(code, key, body, client, async () => {
      await this.operator.loadPublic();
      // 8.5.0 (security review, finding 7): not the identity of the machine the backup came from: wait for the unlock.
      await rm(join(this.opts.dataDir, 'ausweis.key'), { force: true });
      await this.ausweis.loadLocal();
    });
  }

  /** First start: creates the keystore and returns the first access token (shown once). */
  async initialize(label: string, presetToken?: string): Promise<{ token: string } | null> {
    if (await this.loadPublic()) return null;
    if (presetToken !== undefined && !PRESET_TOKEN_FORMAT.test(presetToken)) throw new CryptoError('preset access key has the wrong format');
    const token = presetToken ?? newKeyToken().token;
    const made = await this.keys.createFirst(label, token);
    await this.attach(made.dataKey);
    await this.keys.convert(made.id, token);
    this.keys.remember(token, { tokenId: made.id, label, userId: this.users.owner().id });
    return { token };
  }

  /** After a restart only a device of an admin opens the server (owner decision 18.11.2026). Keys of 6.0 and older. */
  private async mayUnlock(keyId: string, master: Buffer): Promise<boolean> {
    if ((await detectLayout(this.opts.dataDir)) !== 'v6') return true;
    return adminIn(this.opts.dataDir, keyId, master);
  }

  get keyrings(): Keyrings {
    if (!this.keyringsInst) throw new CryptoError('service is locked');
    return this.keyringsInst;
  }

  /**
   * Exactly the admins' user keys reach the master key (after a change of roles, and once for data of 6.0). 8.2.1 (review
   * 8.2, B2): each person's earlier user keys count too (`prevKeys`): an admin keeps a copy for them while some access
   * key still seals one, and every other person's keys, current and earlier, lose theirs. A staged new master key is
   * handled the same way.
   */
  private async syncAdmins(keyrings: Keyrings, users: UserService, master: Buffer): Promise<void> {
    const ks = this.keys.keystore;
    if (!ks) return;
    await ks.syncAdminKeys(await this.userKeys(keyrings, users, true), await this.userKeys(keyrings, users, false), master, this.keys.nextMaster);
  }

  /** The user keys, current and earlier (`prevKeys`), of the admins (`admins` true) or of everybody else. */
  private async userKeys(keyrings: Keyrings, users: UserService, admins: boolean): Promise<Buffer[]> {
    const keys: Buffer[] = [];
    for (const u of users.users()) if ((u.role === 'admin') === admins) keys.push(await keyrings.userKey(u.id), ...keyrings.prevKeys(u.id));
    return keys;
  }

  /** Key changes of users run one after the other (a revoke and the next start never change the same key at once). */
  private rekeyQueue: Promise<unknown> = Promise.resolve();

  private serialKeys<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.rekeyQueue.then(fn, fn);
    this.rekeyQueue = run.catch(() => undefined);
    return run;
  }

  private rekeyUser(userId: string): Promise<void> {
    return this.serialKeys(async () => {
      const ks = this.keys.keystore;
      const master = this.keys.masterKey;
      if (!ks || !master) return;
      await this.rekeyUserWith(ks, this.keyrings, this.users, master, userId);
    });
  }

  /**
   * 8.2.1 (review 8.2, B3a): the user key of a person changes after one of their keys was revoked. Order (each step
   * durable, a stop anywhere is finished at the next start because keys.json still lists the person as due):
   * 1. the directory gets the new key and keeps the old one in `prevKeys`, the keyring is sealed with the new key;
   * 2. admin copies of the master key: the new key gets one, the earlier ones keep theirs while still needed;
   * 3. keys.json marks every access key of the person to be sealed again on its next use and drops the person from the
   *    list of due changes.
   * Earlier keys go (`dropFinishedPrev`) once no access key of the person is marked any more.
   */
  private async rekeyUserWith(ks: Keystore, keyrings: Keyrings, users: UserService, master: Buffer, userId: string): Promise<void> {
    if (!ks.pendingRekeys().includes(userId)) return;
    if (!users.user(userId)) {
      await ks.finishRekey(userId, []);
      return;
    }
    await keyrings.rotateUserKey(userId);
    await this.syncAdmins(keyrings, users, master);
    const ids = users.devicesOf(userId).map((d) => d.keyId);
    await ks.finishRekey(userId, ids);
    this.keys.forget(ids);
    await this.capPrevKeys(ks, keyrings, users, master, userId);
  }

  /**
   * Review of 8.2.0 (L4): an access key that is never used (a paper reserve key) keeps its mark for good, so without a
   * cap every later rotation added one more earlier user key (and, for admins, one more copy of the master key). Above
   * MAX_PREV_KEYS only the newest earlier key and those a waiting key still seals (KeyEntry.seals) are kept; when a
   * waiting key has no mark (sealed before 8.2.2) all are kept, as nothing can be told apart. Copies of the master key go
   * first, as in dropFinishedPrev.
   */
  private async capPrevKeys(ks: Keystore, keyrings: Keyrings, users: UserService, master: Buffer, userId: string): Promise<void> {
    const prev = keyrings.prevKeys(userId);
    if (prev.length <= MAX_PREV_KEYS) return;
    const marks = ks.waitingMarks(users.devicesOf(userId).map((d) => d.keyId));
    if (marks === null) return;
    const drop = prev.slice(0, -1).filter((k) => !marks.has(userKeyMark(k)));
    if (drop.length === 0) return;
    await ks.syncAdminKeys([], drop, master, this.keys.nextMaster);
    await keyrings.dropSomePrevKeys(userId, (k) => drop.some((d) => d.equals(k)));
  }

  /** Earlier user keys of a person go once every access key of theirs seals the current one (8.2.1). */
  private async dropFinishedPrev(ks: Keystore | null, keyrings: Keyrings, users: UserService, master: Buffer | null, userId: string): Promise<void> {
    if (!ks || !master || ks.pendingRekeys().includes(userId)) return;
    if (ks.anyRewrap(users.devicesOf(userId).map((d) => d.keyId))) {
      await this.capPrevKeys(ks, keyrings, users, master, userId);
      return;
    }
    const prev = keyrings.prevKeys(userId);
    // The copies of the master key go first: a stop before the directory forgets the keys only repeats this later.
    if (prev.length > 0) await ks.syncAdminKeys([], prev, master, this.keys.nextMaster);
    await keyrings.dropPrevKeys(userId);
  }

  /**
   * 8.2.1 (review 8.2, B3b): stages a new master key for the admins. Nothing is re-encrypted now: the next start (the
   * first unlock after it) does that before any store opens, and only then the new key is used (`finishMasterRotation`).
   * Refused while access keys of 6.0 or older exist: they seal the master key itself and would still open the old one.
   */
  private staging = false;

  async stageMasterRotation(): Promise<'staged' | 'pending' | 'legacy_keys'> {
    const ks = this.keys.keystore;
    const master = this.keys.masterKey;
    if (!ks || !master) throw new CryptoError('service is locked');
    if (ks.masterRotationPending || this.staging) return 'pending';
    if (ks.legacyEntries().length > 0) return 'legacy_keys';
    this.staging = true;
    try {
      return await this.serialKeys(async () => {
        const next = randomBytes(32);
        await ks.stageMasterRotation(await this.userKeys(this.keyrings, this.users, true), next);
        this.keys.nextMaster = next;
        return 'staged' as const;
      });
    } finally {
      this.staging = false;
    }
  }

  /**
   * State of the master key for the admin page. `waitingKeys`: keys of admins that still seal an earlier user key (each
   * is sealed again at its next use); until then their earlier user key keeps a copy of the master key (SECURITY.md).
   */
  masterKeyStatus(): { pending: boolean; rotatedAt: string | null; legacyKeys: number; waitingKeys: number; waitingReserve: number } {
    const ks = this.keys.keystore;
    const admins = this.usersInst?.users().filter((u) => u.role === 'admin') ?? [];
    const waiting = ks?.waitingRewrap() ?? [];
    const adminKeys = new Set(admins.flatMap((u) => this.users.devicesOf(u.id)).map((d) => d.keyId));
    const waitingKeys = waiting.filter((w) => adminKeys.has(w.id)).length;
    // L4: reserve keys lie unused, so they wait longest; the admin page names them on their own.
    const waitingReserve = waiting.filter((w) => w.reserve).length;
    return { pending: ks?.masterRotationPending ?? false, rotatedAt: ks?.masterRotatedAt ?? null, legacyKeys: ks?.legacyEntries().length ?? 0, waitingKeys, waitingReserve };
  }

  /**
   * Finishes a staged master key rotation at the unlock, before any store opens: re-encrypts the data folder with the new
   * key (idempotent, see crypto/rotate-master.ts), then makes it the key in use. Returns the new key.
   */
  private async finishMasterRotation(dir: string, ks: Keystore, master: Buffer, given: Buffer | null): Promise<Buffer> {
    const next = given ?? (await nextFromDirectory(dir, ks, master));
    if (!next) throw new CryptoError('a master key rotation is pending and this key does not reach the new master key; sign in with the device of an admin');
    console.error('backsAIde: master key rotation: re-encrypting the data folder …');
    const report = await rekeyDataDir(dir, master, next, (m) => console.error(m));
    // Whoever held the old master key knew every user key of that time: each user gets a new one right after this
    // (recorded with the change of key, done further down in attach like after a revoke). Vault keys change too: the
    // re-encryption marked every vault for it.
    const users = (await Directory.open(dir, next))?.data.users.map((u) => u.id) ?? [];
    await ks.commitMasterRotation(users, master, next);
    console.error(`backsAIde: master key rotation done (${report.rekeyed} files written again).`);
    return next;
  }

  private attach(given: Buffer, next: Buffer | null = null): Promise<void> {
    this.unlocking ??= (async () => {
      try {
        const dir = this.opts.dataDir;
        const ks = this.keys.keystore;
        if (!ks) throw new CryptoError('no keystore');
        const layout = await detectLayout(dir);
        let master = given;
        // The migration reports its steps on the console of the server (the command line shows them).
        // eslint-disable-next-line no-console
        if (layout === 'v5') await runMigration(dir, master, ks, { log: this.opts.log ?? ((m) => console.log(m)) });
        // 8.2.1: a staged master key rotation is finished now, before any store opens (none may read half of it).
        else if (layout === 'v6' && ks.masterRotationPending) master = await this.finishMasterRotation(dir, ks, master, next);
        const files = await FileStore.open(join(dir, 'files'), master, this.opts.files);
        const skills = await SkillStore.open(join(dir, 'skills'), master);
        // Still license.bin on disk (the format of 6.9 and before); the fields of the former licence stay untouched.
        const devices = await DeviceRegistry.open(join(dir, 'license.bin'), master);
        await this.operator.open(master);
        await this.ausweis.open(master);
        await this.links.open(master);
        await this.mfa.open(master);
        let directory = await Directory.open(dir, master);
        if (!directory) {
          const keys = ks.list().map((e) => ({ keyId: e.id, label: e.label, kind: (e.reserve ? 'reserve' : ks.flagsOf(e.id).mcp ? 'claude' : 'app') as Device['kind'] }));
          directory = await Directory.create(dir, master, ownerDirectory(master, keys, randomBytes(32)).state);
        }
        if (layout !== 'v6') await writeLayout(dir, layout === 'v5' ? '5.x' : 'new');
        const vaults = new VaultService(dir, master, directory, files);
        const keyrings = new Keyrings(dir, master, directory);
        vaults.keyrings = keyrings;
        await vaults.openAll();
        const users = new UserService(dir, master, directory, this.mfa, this.opts.mfaNow);
        await keyrings.syncAll();
        // 8.2.1: user keys still due to change (a revoke stopped half way) change now; earlier keys no longer needed go.
        for (const u of ks.pendingRekeys()) await this.rekeyUserWith(ks, keyrings, users, master, u);
        await this.syncAdmins(keyrings, users, master);
        for (const u of users.users()) await this.dropFinishedPrev(ks, keyrings, users, master, u.id);
        const notes = new NoteService(vaults);
        notes.onChange((vaultId, rev) => {
          if (vaultId === this.ownerVaultId(vaults, users)) for (const fn of this.listeners) fn(rev);
        });
        this.publicServerId = devices.serverId;
        await writeFile(join(dir, 'server-id.txt'), devices.serverId, { mode: 0o644 }).catch(() => undefined);
        this.filesInst = files;
        this.skillsInst = skills;
        this.devicesInst = devices;
        this.vaultsInst = vaults;
        this.usersInst = users;
        this.notesInst = notes;
        this.workspaceInst = new WorkspaceStore(dir, master);
        this.vorgaengeInst = new VorgangStore(dir, master, Date.now, (id) => users.user(id) !== null, (id) => {
          for (const fn of this.vorgangListeners) fn(id);
        });
        this.extStore = await ExtStore.open(dir, master);
        this.extInst = null;
        this.queryInst = null;
        this.basesInst = null;
        this.keyringsInst = keyrings;
        // 7.5: applications to join (community.sqlite, rows sealed with the master key like the directory).
        this.applicationsInst?.close();
        this.applicationsInst = null;
        this.applicationsUnavailable = false;
        try {
          this.applicationsInst = new ApplicationService(this, await CommunityStore.open(join(dir, COMMUNITY_DB_FILE), master));
        } catch (e) {
          // 7.5.1: a community.sqlite of a newer version (rollback) is left as it is; applications stay off, the server opens.
          if (!(e instanceof NewerSqliteError)) throw e;
          this.applicationsUnavailable = true;
          console.error(`backsAIde: ${COMMUNITY_DB_FILE} was written by a newer version (schema ${e.version}, this version knows ${e.known}); it is kept as it is. Applications to join stay unavailable until that version runs again.`);
        }
        this.keys.opened(master);
        // 7.5: undecided applications go after 30 days: now and every hour.
        void this.applicationsInst?.purge().catch(() => undefined);
        this.applicationsTimer ??= setInterval(() => void this.applicationsInst?.purge().catch(() => undefined), 3600 * 1000);
        this.applicationsTimer.unref();
        // Old keys of members are checked now and once a day (review 6.1, IR-7).
        void this.sweepStaleKeys().catch(() => undefined);
        this.staleTimer ??= setInterval(() => void this.sweepStaleKeys().catch(() => undefined), 24 * 3600 * 1000);
        this.staleTimer.unref();
        // 7.5: expired chat messages go every hour (at the start they went when the vaults were opened).
        this.chatTimer ??= setInterval(() => void this.chat.purgeAll().catch(() => undefined), 3600 * 1000);
        this.chatTimer.unref();
        // 9.1.0: the probe server's round (expired accesses, idle testers); does nothing unless probe mode is on.
        this.probe.start();
      } catch (e) {
        this.unlocking = null;
        // A migration that cannot go on keeps the server locked for everybody: said once in the log and in /v2/health.
        const msg = e instanceof Error ? e.message : String(e);
        if (/migration|v5-archiv/.test(msg)) {
          if (this.migrationBlocked !== msg) console.error(`backsAIde: server stays locked, the move to 6.0 cannot go on: ${msg}`);
          this.migrationBlocked = msg;
        }
        throw e;
      }
    })();
    return this.unlocking;
  }

  private ownerVaultId(vaults: VaultService, users: UserService): string | null {
    return vaults.personalOf(users.owner().id)?.id ?? null;
  }

  // ---- stores ----

  get files(): FileStore {
    if (!this.filesInst) throw new CryptoError('service is locked');
    return this.filesInst;
  }

  get skills(): SkillStore {
    if (!this.skillsInst) throw new CryptoError('service is locked');
    return this.skillsInst;
  }

  /** The devices that used the server (still `license.bin` on disk, see devices/registry.ts). */
  get devices(): DeviceRegistry {
    if (!this.devicesInst) throw new CryptoError('service is locked');
    return this.devicesInst;
  }

  get users(): UserService {
    if (!this.usersInst) throw new CryptoError('service is locked');
    return this.usersInst;
  }

  get vaults(): VaultService {
    if (!this.vaultsInst) throw new CryptoError('service is locked');
    return this.vaultsInst;
  }

  /** Real-time collaboration (6.2), started with the first connection after unlocking. */
  get collab(): CollabService {
    this.collabInst ??= new CollabService(this, this.opts.collab);
    return this.collabInst;
  }

  /** The real-time layer if it was started (presence must not start it). */
  get collabIfRunning(): CollabService | null {
    return this.collabInst;
  }

  /** 7.5: chat and presence of shared vaults; built on first use after unlocking. */
  get chat(): ChatService {
    if (!this.vaultsInst) throw new CryptoError('service is locked');
    this.chatInst ??= new ChatService(this);
    return this.chatInst;
  }

  /** The chat if it was started (the real-time layer tells it about presence without starting it). */
  get chatIfRunning(): ChatService | null {
    return this.chatInst;
  }

  /** 7.5: applications to join the server ("Bewerbung mit Freigabe"); only while unlocked. */
  get applications(): ApplicationService {
    if (this.applicationsUnavailable && !this.isLocked) throw new ApplyError('unavailable');
    if (!this.applicationsInst || this.isLocked) throw new CryptoError('service is locked');
    return this.applicationsInst;
  }

  /** 7.5.1: community.sqlite is of a newer version (rollback): applications are off, the file is left alone. */
  applicationsUnavailable = false;

  /** Search with rights (6.4); built on first use after unlocking. */
  get query(): QueryService {
    this.queryInst ??= new QueryService(this.vaults, this.notes, { ...DEFAULT_QUERY_LIMITS, ...this.opts.query });
    return this.queryInst;
  }

  /** Bases, Dataview queries and task lists with rights (6.7); built on first use after unlocking. */
  get bases(): BaseService {
    this.basesInst ??= new BaseService(this.vaults, this.notes, { ...DEFAULT_BASE_LIMITS, ...this.opts.bases });
    return this.basesInst;
  }

  /** Extensions (6.9): built on first use after unlocking. */
  get ext(): ExtensionService {
    if (!this.extStore) throw new CryptoError('service is locked');
    this.extInst ??= new ExtensionService(this, this.extStore, this.opts.ext, this.opts.dataDir);
    return this.extInst;
  }

  /** The extension host if it was started (sweeps and shutdown must not start it). */
  get extIfRunning(): ExtensionService | null {
    return this.extInst;
  }

  /** Layout, bookmarks, workspaces, homepage, recent notes and CSS snippets per person and vault (6.5). */
  get workspace(): WorkspaceStore {
    if (!this.workspaceInst) throw new CryptoError('service is locked');
    return this.workspaceInst;
  }

  /** 7.2: the shared work state per person (cockpit, PC, browser). */
  get vorgaenge(): VorgangStore {
    if (!this.vorgaengeInst) throw new CryptoError('service is locked');
    return this.vorgaengeInst;
  }

  get notes(): NoteService {
    if (!this.notesInst) throw new CryptoError('service is locked');
    return this.notesInst;
  }

  /** The owner's personal vault (the one vault of 5.x). */
  get ownerVault(): string {
    const v = this.vaults.personalOf(this.users.owner().id);
    if (!v) throw new CryptoError('owner has no vault');
    return v.id;
  }

  /** The note store of the owner's personal vault (what `vault` was in 5.x; used by tools that act for the owner). */
  get vault(): NoteStore {
    return this.vaults.store(this.ownerVault);
  }

  /** The personal vault of a user (REST v2 works on it). */
  personalVault(userId: string): string {
    const v = this.vaults.personalOf(userId);
    if (!v) throw new CryptoError('user has no vault');
    return v.id;
  }

  readonly withWritesPaused: Pause = async <T>(fn: () => Promise<T>): Promise<T> => {
    const f = this.filesInst;
    const sk = this.skillsInst;
    const v = this.vaultsInst;
    if (!f || !sk || !v) return fn();
    // Pending index snapshots are written first: a snapshot timer that fires after the backup would otherwise change
    // the data folder although no note changed (the next automatic backup then copied an unchanged store again).
    await v.flush();
    const stores = v.dir.vaults.map((x) => v.store(x.id));
    const chain = stores.reduce<() => Promise<T>>((inner, s) => () => s.exclusive(inner), () => f.exclusive(() => sk.exclusive(fn)));
    return chain();
  };

  /** Who is calling, for every rights check. A Claude key is always a Claude connection, whatever route it uses. */
  principal(session: Session, kind: ClientKind): Principal {
    return { userId: session.userId, keyId: session.tokenId, claude: kind === 'claude' || this.isMcpKey(session) };
  }

  // ---- notes of the owner (5.x entry points: importer, tests) ----

  async save(path: string, content: string, base: BaseRev, copyOnConflict: boolean): Promise<SaveResult> {
    return toSave(await this.notes.write(null, this.ownerVault, path, content, base, copyOnConflict ? 'copy' : 'reject'));
  }

  async remove(path: string, base: BaseRev): Promise<SaveResult> {
    return toSave(await this.notes.remove(null, this.ownerVault, path, base));
  }

  async restore(path: string, rev: number): Promise<SaveResult> {
    return toSave(await this.notes.restore(null, this.ownerVault, path, rev));
  }

  /** Calls `fn` after every change of the owner's vault with the new revision. */
  onChange(fn: (rev: number) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 8.2.4: a person's Vorgänge changed (only the person's id, never content). */
  onVorgaenge(fn: (userId: string) => void): () => void {
    this.vorgangListeners.add(fn);
    return () => this.vorgangListeners.delete(fn);
  }

  // ---- keys and devices ----

  /** Makes a key for a user (default: the owner) and registers it as that user's device. */
  async addToken(label: string, opts: { mcp?: boolean; preapproved?: boolean; userId?: string; replaces?: readonly string[] } = {}): Promise<{ id: string; token: string }> {
    // One key at a time: the limit check and the new device must not interleave with a parallel request (7.0).
    const run = this.keyQueue.then(() => this.addTokenNow(label, opts));
    this.keyQueue = run.catch(() => undefined);
    return run;
  }

  private keyQueue: Promise<unknown> = Promise.resolve();

  /**
   * Throws DeviceLimitError when a member has no room for one more key (7.0): one member cannot fill the server's
   * device list for everybody. Reserve keys do not count, admins have no own limit; `replacing` keys go at the same time.
   */
  assertDeviceRoom(userId: string, replacing: readonly string[] = []): void {
    if (this.users.isAdmin(userId)) return;
    const count = this.users.devicesOf(userId).filter((d) => d.kind !== 'reserve' && !replacing.includes(d.keyId)).length;
    if (count >= MAX_DEVICES_PER_MEMBER) throw new DeviceLimitError(MAX_DEVICES_PER_MEMBER);
  }

  private async addTokenNow(label: string, opts: { mcp?: boolean; preapproved?: boolean; userId?: string; replaces?: readonly string[] }): Promise<{ id: string; token: string }> {
    const userId = opts.userId ?? this.users.owner().id;
    // 9.1.0: testers of a probe server get no Claude connection (closed there, see app/probe.ts).
    if (opts.mcp && this.probe.isTester(userId)) throw new CryptoError('probe_locked');
    this.assertDeviceRoom(userId, opts.replaces);
    const mfa = await this.users.mfaFor(userId);
    const made = await this.keys.addKey(label, userId, { ...(opts.mcp ? { mcp: true } : {}), ...(opts.preapproved && (mfa.enabled || mfa.required) ? { preapproved: true } : {}) });
    await this.users.addDevice({ keyId: made.id, userId, kind: opts.mcp ? 'claude' : 'app', name: label.slice(0, 60), createdAt: new Date().toISOString() });
    return made;
  }

  async pair(code: string, label: string, client: string): Promise<{ token: string } | 'rate-limited' | 'locked' | null> {
    return this.keys.pair(code, client, async (user, foreign) => {
      const userId = user ?? this.users.owner().id;
      // A code for a user that was removed meanwhile makes nothing.
      if (!this.users.user(userId)) return null;
      // Only a code the person made in their own signed-in session releases the new device past the second factor; a
      // code an admin made for somebody else never does (else any admin could take over an account with 2FA on).
      const { token } = await this.addToken(label.trim() ? label.trim() : 'Neues Gerät', { preapproved: !foreign, userId });
      return { token };
    });
  }

  /**
   * Revokes an access key; the user key of the person changes too (review of 8.2.0, L4). That is for revokes that
   * matter: a person or an admin takes a device or app key back, a key is lost, a stolen code is redeemed twice.
   */
  async revokeToken(id: string): Promise<void> {
    await this.keys.revoke(id);
  }

  /**
   * Revokes a key the server itself replaces (a Claude connection allowed again, the cockpit's agent key, a
   * Rechner-Agent's notes key). The user key stays: nobody else ever held such a key, and rotating on each renewal only
   * piled up earlier user keys (review of 8.2.0, L4).
   */
  async replaceServerKey(id: string): Promise<void> {
    await this.keys.revoke(id, false);
  }

  /**
   * Keys from 6.0 and older still seal the master key until they are used once (review 6.1, IR-7). A member's key that
   * stays unused for `STALE_KEY_MS` after this server first saw it is revoked: with a copy of the data folder it would
   * open every vault. Keys of admins are kept (an admin reaches the master key anyway), and reserve keys too (they are
   * meant to lie unused). The admin page shows the date beforehand.
   */
  async sweepStaleKeys(): Promise<string[]> {
    const ks = this.keys.keystore;
    if (!ks || this.isLocked) return [];
    const now = (this.opts.emergencyNow ?? Date.now)();
    const revoked: string[] = [];
    for (const e of await ks.markStale(now)) {
      if (this.staleRevokeAt(e.id) === null || now < e.since + STALE_KEY_MS) continue;
      await this.keys.revoke(e.id).catch(() => undefined);
      revoked.push(e.id);
    }
    return revoked;
  }

  /** When an old key of a member will be revoked (epoch ms), or null when it is not (new key, admin, reserve). */
  staleRevokeAt(keyId: string): number | null {
    const since = this.keys.keystore?.staleSince(keyId) ?? null;
    if (since === null) return null;
    const d = this.usersInst?.device(keyId);
    // An old key without a device record belongs to nobody the server knows: it goes too, unless it is a reserve key
    // or the only key there is (review 6.2, info).
    const ks = this.keys.keystore;
    if (!d) return ks && ks.list().length > 1 && !ks.list().some((t) => t.id === keyId && t.reserve) ? since + STALE_KEY_MS : null;
    if (d.kind === 'reserve' || this.usersInst?.isAdmin(d.userId)) return null;
    return since + STALE_KEY_MS;
  }

  private async afterRevoke(keyId: string): Promise<void> {
    // Live connections with this key end now (6.2), terminal sessions too (6.9).
    this.collabInst?.sweep();
    this.extInst?.terminal.sweep();
    // 7.3 (review, finding 7): a revoked Rechner-Agent key disconnects at once, its notes key goes too.
    this.extInst?.terminal.rechner.sweep();
    const device = this.devicesInst?.deviceOf(keyId);
    const userId = this.usersInst?.device(keyId)?.userId;
    if (device && userId) await (await this.users.mfaFor(userId)).forget(device).catch(() => undefined);
    await this.devicesInst?.release(keyId);
    await this.usersInst?.removeDevice(keyId);
  }

  async createReserve(): Promise<{ id: string; token: string }> {
    const owner = this.users.owner().id;
    const made = await this.keys.createReserve(owner);
    await this.users.addDevice({ keyId: made.id, userId: owner, kind: 'reserve', name: 'Reserveschlüssel', createdAt: new Date().toISOString() });
    return made;
  }

  async redeemEmergency(code: string, client: string): Promise<EmergencyResult> {
    const r = await this.keys.redeemEmergency(code, client);
    if (r.ok) {
      await this.users.addDevice({ keyId: r.id, userId: this.users.owner().id, kind: 'reserve', name: 'Notfall-Reserveschlüssel', createdAt: new Date().toISOString() });
      // A trace on the server's console (no address, no code): the owner also sees the waiting key in every window.
      // eslint-disable-next-line no-console
      (this.opts.log ?? ((m) => console.log(m)))(`Emergency code redeemed: a reserve key of the owner works from ${new Date(r.readyAt).toISOString()} unless the owner cancels it.`);
    }
    return r;
  }

  /**
   * 9.2.0: whether `bytes` more of attachments fit into a vault: null when they do, else the reason. A file already in
   * the vault counts nothing. Limits: a probe tester's PROBE_MAX_VAULT (9.1.13) and the admin's limit per vault (none
   * unless set). Asked by every way that puts an attachment into a vault (upload, web import, text from a photo).
   */
  attachmentRoom(userId: string | null, vaultId: string, hash: string | null, bytes: number): { code: 'store_full' | 'vault_full'; message?: string } | null {
    const tester = userId !== null && this.probe.isTester(userId);
    const max = this.users.vaultFilesMax();
    if ((!tester && max === null) || (hash !== null && this.vaults.hasFile(hash, vaultId))) return null;
    const after = (this.vaults.fileBytes().get(vaultId) ?? 0) + bytes;
    if (tester && after > PROBE_MAX_VAULT) return { code: 'store_full' };
    if (max !== null && after > max) return { code: 'vault_full', message: `Dieser Tresor ist voll: höchstens ${Math.round(max / 1048576)} MB für Anhänge. Lösche alte Anhänge oder bitte einen Admin, die Grenze zu erhöhen.` };
    return null;
  }

  /** Creates a further user with a personal vault and a pairing code for their first device (admins only). */
  async createUser(name: string, role: ServerRole, examples = false): Promise<{ id: string; name: string; role: ServerRole; vaultId: string; pairing: { code: string; expiresAt: number } }> {
    const u = await this.users.create(name, role);
    try {
      const v = await this.vaults.create('Notizen', 'personal', u.id);
      // 9.2.0: example notes, only into this vault made a moment ago.
      if (examples) await writeExamples(this, v.id, Date.now());
      // A new admin reaches the master key from their first key on (not only after the next start).
      const master = this.keys.masterKey;
      if (role === 'admin' && master) await this.serialKeys(() => this.syncAdmins(this.keyrings, this.users, master));
      const pairing = await this.pairings.create(u.id, true);
      return { id: u.id, name: u.name, role: u.role, vaultId: v.id, pairing };
    } catch (e) {
      // 9.2.0 (security review): no half account (a vault without a pairing code) stays behind when a step fails.
      await this.deleteUser(u.id).catch(() => undefined);
      throw e;
    }
  }

  /**
   * Removes a user for good: their keys (and so their devices and browser sessions), their personal vault with
   * all notes, versions and attachments only they used, their memberships, rules, second factor and settings.
   */
  async deleteUser(id: string): Promise<void> {
    const u = this.users.user(id);
    if (!u) return;
    if (u.mfaFile === 'mfa.bin') throw new CryptoError('the owner cannot be removed');
    // 8.5.0 (security review, finding 6): the person's download links stop working at once.
    await this.links.revokeAll(id).catch(() => undefined);
    // Review 7.2 (finding 4): the person's terminals end first and the cockpit's last reading of their logs is waited
    // for, so nothing writes Vorgänge for them after they are gone (the store refuses that too).
    await this.extInst?.terminal.endUser(id);
    // 8.3.0 (security review): the home network of the person's system user closes with the person.
    await this.extInst?.terminal.syncHeimnetz(id, false).catch(() => undefined);
    // The person goes as a whole: their user key need not change for each key on the way (8.2.1).
    for (const d of this.users.devicesOf(id)) await this.keys.revoke(d.keyId, false).catch(() => undefined);
    const personal = this.vaults.personalOf(id);
    if (personal) {
      await this.vaults.remove(personal.id);
      await this.workspace.dropVault(personal.id);
      await this.ext.dropVault(personal.id);
    }
    // Shared vaults the user owned alone go to the owner of the server, so nothing becomes unreachable.
    for (const v of this.vaults.dir.vaults) {
      const owners = this.vaults.dir.memberships.filter((m) => m.vaultId === v.id && m.role === 'owner');
      if (owners.length === 1 && owners[0]?.userId === id) await this.vaults.directory.update((s) => {
        s.memberships = s.memberships.filter((m) => !(m.vaultId === v.id && m.userId === this.users.owner().id));
        s.memberships.push({ vaultId: v.id, userId: this.users.owner().id, role: 'owner' });
      });
    }
    // The shared vaults the person was a member of get new data keys (their keyring is deleted with them). They are
    // marked first, so a stop in between still changes the keys at the next start.
    const left = this.vaults.dir.memberships.filter((m) => m.userId === id).map((m) => m.vaultId);
    await this.vaults.directory.update((s) => VaultService.markRotation(s, left));
    // Review 8.2 (B2): every copy of the master key the person's user keys (current and earlier) open goes before the
    // person leaves the directory; after that the server could no longer tell which copies were theirs.
    const ks = this.keys.keystore;
    const master = this.keys.masterKey;
    if (ks && master) await this.serialKeys(() => ks.syncAdminKeys([], this.keyrings.keysOf(id), master, this.keys.nextMaster));
    await this.users.remove(id);
    await this.workspace.dropUser(id);
    await this.vorgaenge.dropUser(id);
    await this.ext.dropUser(id);
    await this.keyrings.drop(id);
    // Their browser device goes too.
    await this.devices.release(`${WEB_USER}${id}`);
    for (const v of left) await this.vaults.rotate(v);
  }

  /**
   * Everything the server keeps about a person, for their information (GDPR Art. 15): account, devices, browser access,
   * vaults and roles, exceptions that concern them, Claude rules, second factor (only whether it is on, never secrets),
   * settings. Note contents are not in it: each vault has its own export (they hold texts of several people, and
   * the server does not record who wrote which line).
   */
  async personalData(userId: string, forAdmin = false): Promise<Record<string, unknown>> {
    // Legal check 9.0.0: expired hint entries go before the information is made (nothing stored is left out of it).
    await this.users.pruneHints(userId);
    const u = this.users.user(userId);
    if (!u) throw new CryptoError('no such user');
    const devices = this.users.devicesOf(userId);
    const lic = this.devices.devices();
    const mfa = await this.users.mfaFor(userId);
    const vaultName = (id: string): string => this.vaults.vault(id)?.name ?? id;
    const notePath = (vaultId: string, noteId: string): string | null => {
      try {
        return this.vaults.store(vaultId).getById(noteId)?.path ?? null;
      } catch {
        return null;
      }
    };
    return {
      art: 'Auskunft nach Art. 15 DSGVO',
      erstellt: new Date().toISOString(),
      server: this.devices.serverId,
      verantwortlich: 'Der Betreiber dieses Servers (siehe Impressum und Datenschutzhinweise des Servers).',
      konto: { id: u.id, name: u.name, rolle: u.role === 'admin' ? 'Admin' : 'Mitglied', angelegt: u.createdAt, besitzer: u.mfaFile === 'mfa.bin' },
      zweiFaktor: { eingeschaltet: mfa.enabled, pflicht: mfa.required, notfallCodesUebrig: mfa.backupLeft() },
      // 7.4.2: the person's settings of the idle sign-out (own choice, and the longer time asked for or granted).
      abmeldung: { automatisch: u.autoAbmeldung !== false, laengereZeit: u.langeAbmeldung ?? 'aus' },
      // 8.3.0: whether the owner opened the home network for the person's cockpit sessions.
      heimnetz: u.heimnetz === true,
      // 8.8.0: the rating prompt (the person's own choice).
      bewertung: ratingText(u.bewertung),
      // 9.0.0: hints the person dismissed ("Später") and until when.
      ausgeblendeteHinweise: hintsText(u.hinweise, Date.now()),
      // 9.1.0: text recognition from photos switched on (and when the notice was confirmed), or off.
      texterkennung: u.texterkennung ? { eingeschaltet: true, hinweisBestaetigt: u.texterkennung.at, hinweisVersion: u.texterkennung.version } : { eingeschaltet: false },
      // 8.0.0 (review M2): the person's module switches and further MCP servers (names and addresses, never the keys).
      module: { ausgeschaltet: Object.entries(u.modules ?? {}).filter(([, on]) => on === false).map(([id]) => id) },
      weitereMcpServer: (u.mcpServers ?? []).map((s) => ({ name: s.name, adresse: s.url, mitSchluessel: s.token !== undefined })),
      // 8.1.0: the person's mailboxes, never the password; for an admin only how many (secrecy of correspondence).
      postfaecher: forAdmin
        ? { anzahl: (u.mailAccounts ?? []).length }
        : (u.mailAccounts ?? []).map((a) => ({ name: a.label, adresse: a.address, absendername: a.sender, benutzername: a.user, posteingang: `${a.imap.host}:${a.imap.port}`, postausgang: `${a.smtp.host}:${a.smtp.port}`, passwortHinterlegt: a.password !== undefined, claudeDarfNutzen: a.claudeRead === true, claudeDarfOhneBestaetigungSenden: a.claudeSend === true })),
      // 8.2.0: mails Claude prepared that wait for the person's click (for an admin only how many).
      vonClaudeVorbereiteteMails: forAdmin
        ? { anzahl: this.users.mailPending(userId).length }
        : this.users.mailPending(userId).map((p) => ({ postfach: p.account, erstellt: p.createdAt, an: p.to, kopie: p.cc, blindkopie: p.bcc, betreff: p.subject, text: p.text })),
      geraete: devices.map((d) => {
        const l = lic.find((x) => x.owner === d.keyId);
        return { id: d.keyId, name: d.name, art: d.kind, angelegt: d.createdAt, zuletztBenutzt: l?.lastSeen ?? null };
      }),
      browserZugang: lic.filter((x) => x.owner === `${WEB_USER}${userId}`).map((x) => ({ seit: x.firstSeen, zuletzt: x.lastSeen })),
      tresore: this.vaults.dir.memberships.filter((m) => m.userId === userId).map((m) => ({ id: m.vaultId, name: vaultName(m.vaultId), art: this.vaults.vault(m.vaultId)?.kind ?? '?', rolle: m.role })),
      // For the person: what is hidden from them stays hidden, also in this file (review 6.1, H2). Only the fact that
      // something was hidden is named; paths and folder names only where they may read.
      ausnahmen: this.vaults.dir.rules.filter((r) => r.userId === userId).map((r) => {
        const me = { userId, keyId: '', claude: false };
        const path = r.noteId ? notePath(r.vaultId, r.noteId) : (r.folder ?? '');
        const visible = forAdmin || (r.role !== 'none' && path !== null && this.vaults.can(me, r.vaultId, path, 'read', r.noteId));
        const vault = forAdmin || this.vaults.sees(me, r.vaultId) ? vaultName(r.vaultId) : 'ein Tresor, den du nicht siehst';
        if (!visible) return { tresor: vault, art: r.noteId ? 'Notiz' : 'Ordner', rolle: r.role, hinweis: 'Ort verborgen, weil er dir nicht zugänglich ist' };
        return { tresor: vault, ...(r.noteId ? { notiz: path ?? r.noteId } : { ordner: path ?? '' }), rolle: r.role };
      }),
      claude: this.vaults.dir.claude.filter((r) => devices.some((d) => d.keyId === r.keyId)).map((r) => ({ verbindung: r.keyId, tresor: vaultName(r.vaultId), ordner: r.folder, recht: r.access })),
      // 8.5.0: the Kontrollwort itself stays out of the file (it is a recognition word, kept only for Claude's check).
      einstellungen: { ...(await this.getSettings(userId)), ...((await this.kontrollwort(userId)) ? { kontrollwort: 'festgelegt' } : {}) },
      // 7.2: Vorgänge (shared work state), for the person in full with their histories. An admin's copy names only how
      // many there are, not their content.
      vorgaenge: forAdmin ? { anzahl: (await this.vorgaenge.list(userId)).length } : await this.vorgaenge.all(userId),
      vorgaengeAusCockpit: u.vorgaengeSync !== false,
      vorgaengeFuerClaude: u.vorgaengeClaude !== false,
      automatischeAbmeldung: u.autoAbmeldung !== false,
      // 7.5: the consent given when applying to join (time, exact text, version, SHA-256); null for people an admin added.
      einwilligungBewerbung: u.einwilligung ? { erteilt: u.einwilligung.at, text: u.einwilligung.text, sprache: u.einwilligung.lang, textversion: u.einwilligung.version, sha256: u.einwilligung.sha256 } : null,
      // 7.5: the person's own chat messages in shared vaults (for an admin only how many).
      chatNachrichten: this.ownChatMessages(userId, forAdmin),
      hinweise: [
        'Inhalte der Notizen stehen im Export des jeweiligen Tresors (Obsidian-Ordner als ZIP).',
        'Sitzungen im Browser liegen nur im Arbeitsspeicher des Servers und werden nicht gespeichert.',
        'Fehlversuche bei der Anmeldung werden nur mit gekürzter Netzadresse und nur kurz gezählt.',
        'Sicherungsdateien enthalten diese Daten ebenfalls, bis sie gelöscht werden.',
      ],
    };
  }

  private ownChatMessages(userId: string, forAdmin: boolean): { anzahl: number } | { tresor: string; zeit: string; text: string }[] {
    const me = { userId, keyId: '', claude: false };
    const out: { tresor: string; zeit: string; text: string }[] = [];
    for (const v of this.vaults.dir.vaults) {
      if (v.kind !== 'shared') continue;
      const log = this.vaults.chat(v.id);
      for (const m of log?.all ?? []) {
        if (m.from !== userId || m.sys) continue;
        out.push({ tresor: this.vaults.sees(me, v.id) ? v.name : 'ein Tresor, den du nicht mehr siehst', zeit: new Date(m.at).toISOString(), text: m.text });
      }
    }
    return forAdmin ? { anzahl: out.length } : out;
  }

  /** Changes name or server role of a user; a role change gives or takes the master key (key separation). */
  async updateUser(id: string, change: { name?: string; role?: ServerRole }): Promise<ReturnType<UserService['update']>> {
    const u = await this.users.update(id, change);
    const master = this.keys.masterKey;
    // Review 8.2 (B2): all of the person's user keys, current and earlier, get or lose their copy of the master key.
    if (change.role !== undefined && master) await this.serialKeys(() => this.syncAdmins(this.keyrings, this.users, master));
    return u;
  }

  // ---- second factor (per user) ----

  private async mfaOf(session: Session): Promise<MfaStore> {
    return this.users.mfaFor(session.userId);
  }

  private throttleKey(userId: string): string {
    return this.usersInst && this.users.user(userId)?.mfaFile !== 'mfa.bin' ? `mfa:${userId}` : OWNER_MFA_KEY;
  }

  /**
   * May this request go on? With the factor on, an app device needs its device secret (made by the server at its
   * approval, finding 9 of the 5.6.2 review), or a one-time release (pairing); Claude needs the Claude flag.
   * `issued` is a new device secret the caller must hand to the device (header x-device-secret).
   */
  async mfaAllows(session: Session, device: string | undefined, secret: string | undefined, isMcp: boolean): Promise<{ ok: boolean; issued?: string }> {
    const ks = this.keys.keystore;
    if (!ks || session.reserve) return { ok: true };
    const mfa = await this.mfaOf(session);
    if (!mfa.enabled) return { ok: true };
    const f = ks.flagsOf(session.tokenId);
    if (isMcp) return { ok: f.mcp };
    if (!device) return { ok: false };
    if (mfa.isApproved(device, secret)) return { ok: true };
    if (f.preapproved && /^[0-9a-f]{32}$/.test(device)) {
      const used = ks.setFlag(session.tokenId, 'preapproved', false);
      const issued = await mfa.approve(device);
      await used;
      return { ok: true, issued };
    }
    return { ok: false };
  }

  /** A server or user that must switch the factor on first: only the factor, legal data and the status work. */
  async mfaSetupPending(session: Session, path: string): Promise<boolean> {
    if (session.reserve) return false;
    const mfa = await this.mfaOf(session);
    if (!mfa.required || mfa.enabled) return false;
    return !(path.startsWith('/v2/mfa') || path === '/v2/operator' || path === '/v2/settings' || path === '/v2/health' || path === '/v2/reserve' || path === '/v2/license' || path === '/v3/me');
  }

  async mfaWebLogin(session: Session, code: string | undefined, client: string): Promise<'ok' | 'need_code' | 'bad_code' | 'rate-limited'> {
    const ks = this.keys.keystore;
    if (!ks || session.reserve) return 'ok';
    const mfa = await this.mfaOf(session);
    if (!mfa.enabled) return 'ok';
    if (ks.flagsOf(session.tokenId).preapproved) {
      await ks.setFlag(session.tokenId, 'preapproved', false);
      return 'ok';
    }
    if (!code) return 'need_code';
    const r = await this.mfaCheck(code, session.userId);
    void client;
    return r === 'ok' ? 'ok' : r === 'rate-limited' ? 'rate-limited' : 'bad_code';
  }

  /** Checks a code of a user (default: the owner). Wrong codes count per user for the whole server. */
  async mfaCheck(code: string, userId?: string): Promise<'ok' | 'bad' | 'rate-limited'> {
    const uid = userId ?? this.users.owner().id;
    const key = this.throttleKey(uid);
    if (this.throttle.check(key).blocked) return 'rate-limited';
    const mfa = await this.users.mfaFor(uid);
    if (await mfa.check(code.slice(0, 40))) {
      await this.throttle.success(key);
      return 'ok';
    }
    await this.throttle.fail(key);
    return 'bad';
  }

  /** Does a step that needs a fresh code ask for one at all (factor on, not the reserve key)? No side effects. */
  async mfaRequired(session: Session): Promise<boolean> {
    return !session.reserve && (await this.mfaOf(session)).enabled;
  }

  /**
   * 8.2.1 (audit A1): a fresh code for a step that gives lasting access past the factor. Only the six-digit code of the
   * authenticator app counts (no backup code: a backup code is the way back, not a proof of the app at hand); a malformed
   * code counts as a wrong try. Without the factor (or with the reserve key, which switched it off) nothing is asked.
   */
  async mfaFresh(session: Session, code: string | undefined): Promise<'ok' | 'missing' | 'bad' | 'rate-limited'> {
    if (!(await this.mfaRequired(session))) return 'ok';
    const clean = (code ?? '').replace(/\s/g, '');
    if (!clean) return 'missing';
    if (/^\d{6}$/.test(clean)) return this.mfaCheck(clean, session.userId);
    const key = this.throttleKey(session.userId);
    if (this.throttle.check(key).blocked) return 'rate-limited';
    await this.throttle.fail(key);
    return 'bad';
  }

  // ---- 8.6.0: the phone's screen lock instead of the authenticator code (finger.ts) ----

  /**
   * The approved app device a screen-lock step may use, or null. Only an app (bearer key with its device secret, which
   * the sign-in middleware already checked while the factor is on), only with the factor on, and only the one device
   * bound to this access key: a browser, a Claude key or a reserve key never gets here.
   */
  private async fingerDevice(session: Session, kind: ClientKind, device: string | undefined): Promise<{ mfa: MfaStore; device: string } | null> {
    if (kind !== 'app' || session.reserve || !device || !/^[0-9a-f]{32}$/.test(device)) return null;
    if (this.keyKind(session) !== 'person') return null;
    if (this.devices.deviceOf(session.tokenId) !== device) return null;
    const mfa = await this.mfaOf(session);
    if (!mfa.enabled || !(mfa.bound(device))) return null;
    return { mfa, device };
  }

  /**
   * What the app may do: `available` (factor on, approved app device) and `enrolled` (a key is stored for it and younger
   * than 90 days; `since` its time). An expired key reads as not enrolled: the app sets it up again with one code.
   */
  async fingerStatus(session: Session, kind: ClientKind, device: string | undefined): Promise<{ available: boolean; enrolled: boolean; since?: number }> {
    const d = await this.fingerDevice(session, kind, device);
    const since = d ? d.mfa.fingerSince(d.device) : null;
    return { available: d !== null, enrolled: since !== null, ...(since !== null ? { since } : {}) };
  }

  /**
   * Security review 8.6.0: every setup and removal of a screen-lock key is written as a Vorgang of the person, so a
   * setup the person did not make shows up. Never stops the action itself (a locked or full store only loses the note).
   */
  private async fingerNote(userId: string, keyId: string, text: string): Promise<void> {
    const label = this.tokens().find((t) => t.id === keyId)?.label ?? keyId;
    const zeit = new Date().toISOString();
    await this.vorgaenge.report(userId, { quelle: 'andere', titel: 'Sicherheit: Displaysperre am Handy', eintraege: [{ zeit, wer: 'werkzeug', text: `${text} Gerät: „${label}“.` }], herkunft: 'browser' }).catch(() => undefined);
  }

  /** For the device list in the browser: since when the device behind this access key has a screen-lock key, or null. */
  async fingerSinceOfKey(keyId: string): Promise<number | null> {
    const k = this.fingerOfKey(keyId);
    if (!k) return null;
    const mfa = await this.users.mfaFor(k.userId);
    return mfa.enabled ? mfa.fingerSince(k.device) : null;
  }

  /** The person and app device behind an access key, or null. */
  private fingerOfKey(keyId: string): { userId: string; device: string } | null {
    const u = this.users.device(keyId);
    const device = this.devices.deviceOf(keyId);
    return u && device ? { userId: u.userId, device } : null;
  }

  /** Drops a device's screen-lock key and its open challenges, notes a removal; true when there was a key. */
  private async dropFinger(mfa: MfaStore, userId: string, keyId: string, device: string, text: string): Promise<boolean> {
    const had = mfa.fingerSince(device) !== null;
    this.fingerChallenges.dropDevice(device);
    await mfa.dropFingerKey(device);
    if (had) await this.fingerNote(userId, keyId, text);
    return had;
  }

  /**
   * Removes the screen-lock key of the person's device behind `keyId` (from the browser's device list). No code: it only
   * takes a way away; the device itself stays signed in and falls back to the authenticator code.
   */
  async fingerRemoveByKey(userId: string, keyId: string): Promise<boolean> {
    const k = this.fingerOfKey(keyId);
    if (!k || k.userId !== userId) return false;
    return this.dropFinger(await this.users.mfaFor(userId), userId, keyId, k.device, 'Die Displaysperre wurde im Browser entfernt.');
  }

  /** Stores the device's screen-lock key (the route asked for a fresh authenticator code first). */
  async fingerEnrol(session: Session, kind: ClientKind, device: string | undefined, publicKey: unknown): Promise<'ok' | 'unavailable' | 'bad_key'> {
    const d = await this.fingerDevice(session, kind, device);
    if (!d) return 'unavailable';
    const spki = parseFingerKey(publicKey);
    if (spki === null) return 'bad_key';
    this.fingerChallenges.dropDevice(d.device);
    if (!(await d.mfa.setFingerKey(d.device, spki))) return 'unavailable';
    await this.fingerNote(session.userId, session.tokenId, 'Die Displaysperre wurde für Starts am PC eingerichtet. Warst du das nicht, entferne sie unter Schlüssel › Geräte und sperre das Gerät.');
    return 'ok';
  }

  /** Removes the device's screen-lock key (no code needed: it only takes a way away). */
  async fingerRemove(session: Session, kind: ClientKind, device: string | undefined): Promise<boolean> {
    const d = await this.fingerDevice(session, kind, device);
    if (!d) return false;
    await this.dropFinger(d.mfa, session.userId, session.tokenId, d.device, 'Die Displaysperre wurde in der App entfernt.');
    return true;
  }

  /** A fresh single-use challenge for a device with a key, or null. */
  async fingerChallenge(session: Session, kind: ClientKind, device: string | undefined, purpose: FingerPurpose): Promise<string | null> {
    const d = await this.fingerDevice(session, kind, device);
    if (!d || d.mfa.fingerKey(d.device) === null) return null;
    return this.fingerChallenges.issue(session.userId, session.tokenId, d.device, purpose);
  }

  /**
   * Counts like a fresh authenticator code for `purpose` (only `rechnerStepUp` asks). Every failure (unknown, spent or
   * expired challenge, wrong signature, no key) counts as a wrong code of the person, in the same throttle as `mfaCheck`.
   */
  async fingerFresh(session: Session, kind: ClientKind, device: string | undefined, challenge: unknown, signature: unknown, purpose: FingerPurpose): Promise<'ok' | 'bad' | 'rate-limited'> {
    const key = this.throttleKey(session.userId);
    if (this.throttle.check(key).blocked) return 'rate-limited';
    const d = await this.fingerDevice(session, kind, device);
    const spki = d ? d.mfa.fingerKey(d.device) : null;
    const taken = d !== null && this.fingerChallenges.take(challenge, session.userId, session.tokenId, d.device, purpose);
    if (taken && spki !== null && typeof challenge === 'string' && verifyFinger(spki, challenge, signature)) {
      await this.throttle.success(key);
      return 'ok';
    }
    await this.throttle.fail(key);
    return 'bad';
  }

  mfaRetryAfter(userId?: string): number {
    return this.retryAfter(this.throttleKey(userId ?? this.users.owner().id));
  }

  isMcpKey(session: Session): boolean {
    return this.keys.keystore?.flagsOf(session.tokenId).mcp === true;
  }

  /**
   * What kind of key signed in: a person's own access key, a reserve key, a Claude key, or the device key of a
   * Rechner-Agent / the key of the Agenten-Cockpit (8.2.1, audit A2). The single place every "is this the person's
   * own key?" check asks. When the extension host cannot say (it always can once the server is open), the key counts
   * as an agent key: refused rather than let through.
   */
  keyKind(session: Session): KeyKind {
    if (session.reserve === true) return 'reserve';
    if (this.isMcpKey(session)) return 'mcp';
    try {
      const gate = this.ext.agentGate;
      if (gate.isRechner(session.tokenId) || gate.isAgentKey(session.tokenId)) return 'agent';
    } catch {
      return 'agent';
    }
    return 'person';
  }

  /** A signed-in person proves a device with a code; returns the device secret for it. */
  async mfaApprove(session: Session, device: string, code: string): Promise<{ ok: true; secret: string } | 'bad' | 'rate-limited'> {
    const r = await this.mfaCheck(code, session.userId);
    if (r !== 'ok') return r;
    return { ok: true, secret: await (await this.mfaOf(session)).approve(device) };
  }

  async mfaStatus(session: Session): Promise<{ enabled: boolean; backupLeft: number; resetAt: string | null; required: boolean; upgrade?: boolean }> {
    const m = await this.mfaOf(session);
    return { enabled: m.enabled, backupLeft: m.backupLeft(), resetAt: m.resetAt, required: m.required };
  }

  async mfaBegin(session: Session): Promise<{ secret: string; uri: string } | 'already_on'> {
    const m = await this.mfaOf(session);
    if (m.enabled) return 'already_on';
    return m.begin(this.users.user(session.userId)?.name || session.label || 'backsAIde');
  }

  /**
   * Switches the factor on for the caller's user. The owner's known devices must give one code each afterwards to get
   * their device secret; the calling app device gets its secret right away. Claude keys are released.
   */
  async mfaActivate(code: string, session?: Session, device?: string): Promise<{ backup: string[]; secret?: string } | 'rate-limited' | null> {
    const ks = this.keys.keystore;
    if (!ks) throw new CryptoError('service is locked');
    const uid = session?.userId ?? this.users.owner().id;
    const key = this.throttleKey(uid);
    if (this.throttle.check(key).blocked) return 'rate-limited';
    const mfa = await this.users.mfaFor(uid);
    const owned = new Set(this.users.devicesOf(uid).map((d) => d.keyId));
    const known = this.devices.devices().filter((d) => d.owner !== null && owned.has(d.owner)).map((d) => d.id);
    const backup = await mfa.activate(code, known);
    if (!backup) {
      await this.throttle.fail(key);
      return null;
    }
    await this.throttle.success(key);
    // Claude keys of this user: made as such, already used on /mcp (device kind), or named after Claude.
    const usedByClaude = new Set(this.devices.devices().filter((d) => d.kind === 'claude' && d.owner !== null).map((d) => d.owner as string));
    for (const d of this.users.devicesOf(uid)) {
      if (d.kind === 'reserve') continue;
      // Not by name any more (review 6.0, finding 12): a device called "Claude ..." would get past the device secret.
      if (d.kind === 'claude' || usedByClaude.has(d.keyId)) await ks.setFlag(d.keyId, 'mcp', true);
    }
    const secret = device && /^[0-9a-f]{32}$/.test(device) ? await mfa.approve(device) : undefined;
    return { backup, ...(secret ? { secret } : {}) };
  }

  async mfaDisable(session: Session, code: string): Promise<'ok' | 'required' | 'bad' | 'rate-limited'> {
    const m = await this.mfaOf(session);
    if (m.required) return 'required';
    const r = await this.mfaCheck(code, session.userId);
    if (r !== 'ok') return r;
    await m.disable();
    return 'ok';
  }

  async mfaDismiss(session: Session): Promise<void> {
    await (await this.mfaOf(session)).dismissReset();
  }

  // ---- idle sign-out of the browser (7.2) ----

  /** What the settings page shows: the effective state, the person's choice, the admin's permission, the factor. */
  async autoSignOutStatus(userId: string): Promise<{ an: boolean; gewaehlt: boolean; erlaubt: boolean; zweiFaktor: boolean; lang: 'aus' | 'beantragt' | 'frei' }> {
    const u = this.users.user(userId);
    return { an: !this.users.idleExempt(userId), gewaehlt: u?.autoAbmeldung !== false, erlaubt: this.users.idleOptOutAllowed(), zweiFaktor: (await this.users.mfaFor(userId)).enabled, lang: u?.langeAbmeldung ?? 'aus' };
  }

  /** 7.4.2: the person asks for 30 minutes instead of 10, or withdraws the request / gives the time back. Logged. */
  async requestLongIdle(userId: string, ask: boolean): Promise<void> {
    const before = this.users.user(userId)?.langeAbmeldung;
    // Security review 7.4.2: no write when nothing changes (asking again, withdrawing nothing).
    if ((ask && before !== undefined) || (!ask && before === undefined)) return;
    await this.users.requestLongIdle(userId, ask);
    const after = this.users.user(userId)?.langeAbmeldung;
    if (before !== after) await this.extStore?.audit({ user: userId, ext: '', vault: '', what: 'session.long-idle', detail: ask ? 'requested' : before === 'frei' ? 'given back' : 'withdrawn' }).catch(() => undefined);
  }

  /**
   * 9.0.0: an admin restarts the server (no key change). Kept in the security log before the process ends.
   * Review 9.0.0 (L5): the entry is mandatory; false when there is no security log or it could not be written.
   */
  async logServerRestart(by: string): Promise<boolean> {
    if (!this.extStore) return false;
    try {
      await this.extStore.audit({ user: by, ext: '', vault: '', what: 'server.restart', detail: 'requested by an admin' });
      return true;
    } catch {
      return false;
    }
  }

  /** Review 9.0.0 (L4): a backup or restore test of the backup centre, or a master key being staged, is running now. */
  get restartBlocker(): 'backup' | 'restore_test' | 'master_key' | null {
    const z = this.zustandInst?.busy ?? null;
    if (z) return z === 'backup' ? 'backup' : 'restore_test';
    return this.staging ? 'master_key' : null;
  }

  /** 7.4.2: an admin grants the longer idle limit to one person, or refuses / takes it back. Logged with both people. */
  async grantLongIdle(by: string, userId: string, grant: boolean): Promise<void> {
    // Security review 7.4.2: nothing to write or log when the state stays the same.
    const cur = this.users.user(userId)?.langeAbmeldung;
    if (grant ? cur === 'frei' : cur === undefined) return;
    await this.users.grantLongIdle(userId, grant);
    await this.extStore?.audit({ user: by, ext: '', vault: '', what: 'session.long-idle.decision', detail: `${grant ? 'granted' : 'refused or taken back'} for ${userId}` }).catch(() => undefined);
  }

  /**
   * Switches the idle sign-out of the person's browser sessions on (no confirmation) or off. Off needs, fresh: one of
   * the person's own access keys (not a Claude, reserve or agent key; checked like a sign-in, wrong keys count against the
   * caller's address) and a six-digit code of their authenticator app (once only; wrong codes count per person, backup
   * codes are not taken). Without a second factor, or when the admin forbids it, it cannot be switched off. The log
   * names who and what, never a key or code.
   */
  async setAutoSignOut(session: Session, on: boolean, client: string, proof: { token: string; code: string } = { token: '', code: '' }): Promise<'ok' | 'forbidden' | 'no_mfa' | 'rate-limited' | 'busy' | 'key' | 'code'> {
    const userId = session.userId;
    const log = (what: string, detail: string): Promise<void> => this.extStore?.audit({ user: userId, ext: '', vault: '', what, detail }).catch(() => undefined) ?? Promise.resolve();
    if (on) {
      if (this.users.user(userId)?.autoAbmeldung === false) {
        await this.users.setAutoAbmeldung(userId, true);
        await log('session.auto-signout', 'on');
      }
      return 'ok';
    }
    if (!this.users.idleOptOutAllowed()) return 'forbidden';
    const mfa = await this.users.mfaFor(userId);
    if (!mfa.enabled) return 'no_mfa';
    // A blocked address gets no further try, also not with a key the server knows already (those skip the check).
    if (this.throttle.check(client).blocked || this.throttle.check(this.throttleKey(userId)).blocked) return 'rate-limited';
    const key = proof.token.trim();
    const r = key ? await this.keys.authenticate(key, client) : null;
    if (r === 'rate-limited') return 'rate-limited';
    if (r === 'busy') return 'busy';
    if (r === null || r === 'admin_only' || r.userId !== userId || this.keyKind(r) !== 'person') {
      // A real key of somebody else (or a Claude, reserve or agent key) counts as a wrong try too.
      // (A wrong key was counted by the check itself.)
      if (r !== null || !key) await this.throttle.fail(client);
      await log('session.auto-signout.refused', 'key');
      return 'key';
    }
    const code = proof.code.replace(/\s/g, '');
    const c = /^\d{6}$/.test(code) ? await this.mfaCheck(code, userId) : 'bad';
    if (c === 'rate-limited') return 'rate-limited';
    if (c !== 'ok') {
      if (!/^\d{6}$/.test(code)) await this.throttle.fail(this.throttleKey(userId));
      await log('session.auto-signout.refused', 'code');
      return 'code';
    }
    await this.users.setAutoAbmeldung(userId, false);
    await log('session.auto-signout', `off (key ${r.tokenId === session.tokenId ? 'of this session' : 'of another own device'})`);
    return 'ok';
  }

  /** The admin's switch: may people turn the idle sign-out off? Forbidding it brings it back for everybody at once. */
  async setIdleOptOutAllowed(by: string, allowed: boolean): Promise<void> {
    await this.users.setIdleOptOutAllowed(allowed);
    await this.extStore?.audit({ user: by, ext: '', vault: '', what: 'session.auto-signout.policy', detail: allowed ? 'allowed' : 'forbidden' }).catch(() => undefined);
  }

  /** A reserve key made a way back: the owner's factor is off and everybody sees a notice. */
  async mfaResetByReserve(): Promise<void> {
    await this.mfa.reset();
  }

  // ---- operator and settings ----

  async setOperator(value: OperatorPublic, publish = true): Promise<boolean> {
    const k = this.keys.masterKey;
    if (!k) throw new CryptoError('service is locked');
    const ok = await this.operator.setOnce(k, value, publish);
    if (ok) await this.mfa.markRequired();
    return ok;
  }

  async setOperatorPublish(publish: boolean): Promise<'ok' | 'company' | 'not_set'> {
    const k = this.keys.masterKey;
    if (!k) throw new CryptoError('service is locked');
    return this.operator.setPublish(k, publish);
  }

  /** The settings the page sees: without the Kontrollwort (8.5.0), which only Claude's identity check reads. */
  async getSettings(userId?: string): Promise<Record<string, unknown>> {
    const rest = await this.users.getSettings(userId ?? this.users.owner().id);
    delete rest[KONTROLLWORT_KEY];
    return rest;
  }

  /** The page writes its settings as a whole; the Kontrollwort it never saw stays as it is. */
  async setSettings(value: unknown, userId?: string): Promise<void> {
    const id = userId ?? this.users.owner().id;
    const word = (await this.users.getSettings(id))[KONTROLLWORT_KEY];
    const next = typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : value;
    if (typeof next === 'object' && next !== null) {
      delete (next as Record<string, unknown>)[KONTROLLWORT_KEY];
      if (typeof word === 'string') (next as Record<string, unknown>)[KONTROLLWORT_KEY] = word;
    }
    return this.users.setSettings(id, next);
  }

  /** 8.5.0: the person's Kontrollwort for Claude's identity check, or null. */
  async kontrollwort(userId: string): Promise<string | null> {
    const w = (await this.users.getSettings(userId))[KONTROLLWORT_KEY];
    return typeof w === 'string' && isKontrollwort(w) ? w : null;
  }

  /** 8.5.0: sets (or with null removes) the Kontrollwort. */
  async setKontrollwort(userId: string, word: string | null): Promise<void> {
    if (word !== null && !isKontrollwort(word)) throw new CryptoError('invalid kontrollwort');
    const s = await this.users.getSettings(userId);
    if (word === null) delete s[KONTROLLWORT_KEY];
    else s[KONTROLLWORT_KEY] = word;
    await this.users.setSettings(userId, s);
  }

  /** Writes the index snapshots and stops their timers (server shutdown, tests). */
  async close(): Promise<void> {
    this.zustandInst?.stop();
    this.probe.stop();
    if (this.staleTimer) clearInterval(this.staleTimer);
    this.staleTimer = null;
    if (this.chatTimer) clearInterval(this.chatTimer);
    this.chatTimer = null;
    this.chatInst?.close();
    this.chatInst = null;
    if (this.applicationsTimer) clearInterval(this.applicationsTimer);
    this.applicationsTimer = null;
    this.applicationsInst?.close();
    this.applicationsInst = null;
    await this.collabInst?.close().catch(() => undefined);
    this.collabInst = null;
    this.extInst?.close();
    this.extInst = null;
    await this.vaultsInst?.flush().catch(() => undefined);
    this.vaultsInst?.close();
  }
}

/**
 * The staged new master key, found through the admins' user keys in the directory (8.2.1). Used when the unlocking key
 * did not bring it (a restored backup); null when the directory no longer opens with the old key.
 */
async function nextFromDirectory(dir: string, ks: Keystore, master: Buffer): Promise<Buffer | null> {
  const d = await Directory.open(dir, master).catch(() => null);
  if (!d) return null;
  const rings = new Keyrings(dir, master, d);
  for (const u of d.data.users) {
    if (u.role !== 'admin') continue;
    for (const k of rings.keysOf(u.id)) {
      const next = ks.nextMasterFor(k);
      if (next) return next;
    }
  }
  return null;
}

/** Does a key belong to an admin, by the directory in a data folder (keys of 6.0 and older; 5.x folders: the owner)? */
async function adminIn(folder: string, keyId: string, master: Buffer): Promise<boolean> {
  const dir = await Directory.open(folder, master).catch(() => null);
  if (!dir) return (await detectLayout(folder)) !== 'v6';
  const dev = dir.data.devices.find((d) => d.keyId === keyId);
  return dev !== undefined && dir.data.users.some((u) => u.id === dev.userId && u.role === 'admin');
}

function toSave(r: { ok: true; note: StoredNote } | { ok: false; current: StoredNote | null; copy?: StoredNote }): SaveResult {
  return r.ok ? { ok: true, note: r.note } : { ok: false, current: r.current, ...(r.copy ? { copy: r.copy } : {}) };
}

export { normalizeSetupCode } from './app/keys.js';
export type { WriteMode, Principal };
