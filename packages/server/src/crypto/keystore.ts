import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { syncDir, writeDurable } from '../storage/durable.js';
import { CryptoError, decrypt, encrypt, newDataKey, openDataKey, sealDataKey, type SealedKey } from './envelope.js';

/** One sealed copy of the data key per access token. Revoking a token removes its copy. */
export interface KeyEntry {
  id: string;
  label: string;
  sealed: SealedKey;
  /** A reserve key only opens the server and manages keys; it never reads notes. */
  reserve?: boolean;
  /** Reserve keys only: the owner has confirmed that the key was written down. */
  confirmed?: boolean;
  /** Reserve key made by an emergency code: it only works from this time on (epoch ms), so the owner can still cancel it. */
  notBefore?: number;
  /** A Claude (MCP) key: it cannot type a code, so it is released when it is made and is only good for /mcp. */
  mcp?: boolean;
  /** Made by the signed-in owner (pairing code): the first device that uses it needs no code. Used up by that first use. */
  preapproved?: boolean;
  /**
   * Fast lookup id of the token (see lookupId), so an unlock needs exactly one scrypt run instead of one per entry.
   * Missing on entries made before 5.6.2; it is filled in on the next successful unlock with that token.
   */
  lookup?: string;
  /** 6.0: the token carries this entry's id (`<id>.<secret>`), so the entry is found by its id and never by trying. */
  named?: boolean;
  /**
   * 6.0 entries: SHA-256 of the whole token with its own prefix. Key ids are not secret (they show in device lists),
   * so without this a stranger could send <known id>.<anything> and cost a scrypt run each time. The secret part has
   * 256 random bits, so a fast hash gives a thief of the file nothing, and it cannot open the master key.
   */
  check?: string;
  /**
   * 6.1 (key separation, review 6.0 finding 4): the entry seals the user key of its person, not the master key. The
   * master key is reachable only through `admins` (sealed with an admin's user key). Entries without this flag are from
   * 6.0 or older and still seal the master key; they are converted on their next successful use.
   */
  scope?: 'user';
  /**
   * 6.2 (review 6.1, IR-7): when the server first saw this entry still sealing the master key (epoch ms). Any use
   * converts it, so an entry still old after 30 days was not used since; keys of members are then revoked.
   */
  staleSince?: number;
  /**
   * 8.2.1 (user key rotation): the user key of this entry's person changed after another key of theirs was revoked. The
   * entry may still seal an older user key; the server cannot seal the new one without the token, so it does that on
   * the entry's next successful use. While any entry of a person is marked, the person's older user keys stay known to
   * the server (and, for admins, keep their copy of the master key) so that nothing locks out.
   */
  rewrap?: boolean;
  /**
   * Review of 8.2.0 (L4): a short mark of the user key this entry seals (`userKeyMark`), written whenever the entry is
   * sealed with a user key. It tells which earlier user keys a waiting entry still needs, so the others can go
   * (Service: at most MAX_PREV_KEYS are kept). Entries sealed before this have none; then every earlier key is kept.
   */
  seals?: string;
}

/** The mark of a user key in keys.json (see KeyEntry.seals): 64 bits of a labelled hash, it opens nothing. */
export function userKeyMark(key: Buffer): string {
  return createHash('sha256').update('backsaide:user-key-mark:v1').update(key).digest('hex').slice(0, 16);
}

interface KeystoreFile {
  v: 1;
  entries: KeyEntry[];
  /** The owner switched emergency codes off: no emergency code can make a key on this server. */
  emergencyOff?: boolean;
  /** When a reserve key was last used and not yet acknowledged by the owner (ISO time). */
  reserveUsedAt?: string;
  /** Start of the former 14-day trial (6.9 and before), sealed with the data key (base64). No longer read; kept as it is. */
  trial?: string;
  /** 6.1: the master key, sealed once with the user key of every admin (base64, AES-GCM). Members' keys cannot open it. */
  admins?: string[];
  /**
   * 8.2.1 (master key rotation): a new master key, sealed like `admins` with the user key of every admin. Present only
   * while a rotation is staged: the next unlock re-encrypts everything sealed with the master key and then makes this
   * list `admins` (crypto/rotate-master.ts). Until then the old master key stays the one in use.
   */
  nextAdmins?: string[];
  /** 8.2.1: when the master key last changed (ISO time). */
  masterRotatedAt?: string;
  /**
   * 8.2.1 (user key rotation): users whose user key must change because one of their keys was revoked. Written in the
   * same save as the removal of that key, so a stop before the change still makes it at the next start.
   */
  rekeyUsers?: string[];
  /** 8.2.1: earlier master keys, sealed with the current one (see `retiredMasters`). */
  retired?: string[];
}

const ADMIN_AAD = Buffer.from('backsaide:admin-master:v1');
const TRIAL_AAD = Buffer.from('backsaide:trial:v1');
const RETIRED_AAD = Buffer.from('backsaide:retired-master:v1');
const MAX_RETIRED = 10;

/** Clock in epoch ms; the waiting time of emergency keys is measured with it (tests pass their own). */
export type Clock = () => number;

/**
 * Most entries one keystore may hold. Far more than any owner needs (devices, Claude, reserve keys), but it bounds the
 * work a forged file (for example a backup sent to /v2/setup/restore) can cause with entries that have no lookup id.
 */
export const MAX_ENTRIES = 500;

/** Exactly the format the server makes its tokens in: 32 random bytes as base64url (256 bits). */
const RANDOM_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const LOOKUP_PREFIX = 'backsaide:keystore-lookup:v1\0';

/**
 * Lookup id of a token: SHA-256 with its own domain prefix. Only made for tokens in the server's random 256-bit format,
 * where a fast hash gives someone holding the keystore file nothing (guessing 2^256 tokens stays out of reach), and it
 * cannot open the data key, which stays sealed with scrypt of the token itself. Any other secret gets no lookup id, so
 * a weak secret is never exposed to a fast offline guess; such entries are found by the slow fallback loop.
 */
export function lookupId(secret: string): string | null {
  // Same normalisation as the key derivation, so a secret that opens the entry always finds it.
  const s = secret.normalize('NFKC');
  if (!RANDOM_TOKEN.test(s)) return null;
  return createHash('sha256').update(LOOKUP_PREFIX + s).digest('base64url');
}

/**
 * Token format of 6.0: `<entry id>.<43 characters>` (16 hex characters, a dot, 32 random bytes as base64url). The id in
 * front names the one entry to try, so every check costs exactly one scrypt run, and a token with an unknown id costs
 * none. Tokens of the older format (43 characters alone) keep working through the lookup id or the fallback loop.
 */
const PREFIXED_TOKEN = /^([0-9a-f]{16})\.[A-Za-z0-9_-]{43}$/;

/** A fresh entry id and the token that carries it. */
export function newKeyToken(): { id: string; token: string } {
  const id = randomBytes(8).toString('hex');
  return { id, token: `${id}.${randomBytes(32).toString('base64url')}` };
}

/** The entry id a 6.0 token names, or null for a token of the older format. */
export function tokenKeyId(token: string): string | null {
  return PREFIXED_TOKEN.exec(token.normalize('NFKC'))?.[1] ?? null;
}

function newEntry(id: string, label: string, sealed: SealedKey, secret: string): KeyEntry {
  if (tokenKeyId(secret) === id) return { id, label, sealed, named: true, check: tokenCheck(secret) };
  const lookup = lookupId(secret);
  return { id, label, sealed, ...(lookup ? { lookup } : {}) };
}

export class Keystore {
  private constructor(
    private readonly path: string,
    private file: KeystoreFile,
    private readonly now: Clock,
  ) {}

  /** Opens the keystore, or creates it with a fresh data key and a first token entry. */
  static async create(path: string, firstSecret: string, label: string, now: Clock = Date.now): Promise<{ store: Keystore; dataKey: Buffer; id: string }> {
    const dataKey = newDataKey();
    const id = tokenKeyId(firstSecret) ?? randomBytes(8).toString('hex');
    const file: KeystoreFile = { v: 1, entries: [newEntry(id, label, await sealDataKey(dataKey, firstSecret), firstSecret)] };
    const store = new Keystore(path, file, now);
    await store.save();
    return { store, dataKey, id };
  }

  static async load(path: string, now: Clock = Date.now): Promise<Keystore> {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!isKeystoreFile(parsed)) throw new CryptoError('keystore file is damaged');
    return new Keystore(path, parsed, now);
  }

  /**
   * Whether the secret's lookup id names an entry. Only someone who holds the real token can get a hit, so callers
   * may give such checks their own lane, apart from wrong keys that have to try the old entries one by one.
   */
  isLookupHit(secret: string): boolean {
    // A 6.0 token names its entry: a hit when that entry exists (a wrong secret then still costs exactly one run).
    const named = tokenKeyId(secret);
    if (named !== null) return this.file.entries.some((e) => e.id === named && !this.waiting(e) && checkMatches(e, secret));
    const lookup = lookupId(secret);
    return lookup !== null && this.file.entries.some((e) => e.lookup === lookup);
  }

  /** Entries without a lookup id that a wrong secret has to try one by one (a waiting emergency key is skipped). */
  slowEntries(): number {
    return this.file.entries.filter((e) => e.lookup === undefined && e.named !== true && !this.waiting(e)).length;
  }

  /**
   * Returns the data key and the matching entry id, or null for a wrong secret. An entry with a lookup id is found
   * directly (one scrypt run). Only entries from before 5.6.2 that have none yet are tried one by one; the entry that
   * opens learns its lookup id, so the slow path shrinks with every old key that is used again.
   */
  /** `learn`: store the lookup id of an old entry that opens (off for the dry run of the migration, which writes nothing). */
  /**
   * `dataKey` is the sealed key of the entry: the user key for entries of 6.1 (`user: true`), the master key for older
   * entries. Callers get the master key of a user key with `masterFor`.
   */
  async unlock(secret: string, learn = true): Promise<{ dataKey: Buffer; id: string; reserve: boolean; user: boolean } | null> {
    const named = tokenKeyId(secret);
    if (named !== null) {
      // 6.0 token: exactly the named entry, one scrypt run; an unknown id costs none and never reaches the old loop.
      const e = this.file.entries.find((x) => x.id === named);
      if (!e || this.waiting(e) || !checkMatches(e, secret)) return null;
      const dataKey = await tryOpen(e, secret);
      return dataKey ? { dataKey, id: e.id, reserve: e.reserve === true, user: e.scope === 'user' } : null;
    }
    const lookup = lookupId(secret);
    const hit = lookup ? this.file.entries.find((e) => e.lookup === lookup) : undefined;
    if (hit) {
      // An emergency key does not work before its waiting time is over.
      if (this.waiting(hit)) return null;
      const dataKey = await tryOpen(hit, secret);
      return dataKey ? { dataKey, id: hit.id, reserve: hit.reserve === true, user: hit.scope === 'user' } : null;
    }
    for (const e of this.file.entries) {
      // Entries of 6.0 tokens only open with their own token, which always names them: never tried here.
      if (e.lookup !== undefined || e.named === true || this.waiting(e)) continue;
      const dataKey = await tryOpen(e, secret);
      if (!dataKey) continue;
      if (lookup && learn) {
        e.lookup = lookup;
        // Best effort: the key works even when the file cannot be written right now; it is learned again next time.
        await this.save().catch(() => undefined);
      }
      return { dataKey, id: e.id, reserve: e.reserve === true, user: e.scope === 'user' };
    }
    return null;
  }

  /**
   * Adds access for a new token. `key` is what the entry seals: the user key of the person (6.1, `user` true) or, for
   * the tests of older formats only, the master key.
   */
  async addEntry(key: Buffer, secret: string, label: string, reserve = false, notBefore?: number, user = true): Promise<string> {
    if (this.file.entries.length >= MAX_ENTRIES) throw new CryptoError('too many key entries');
    const id = tokenKeyId(secret) ?? randomBytes(8).toString('hex');
    if (this.file.entries.some((e) => e.id === id)) throw new CryptoError('key id exists');
    this.file.entries.push({ ...newEntry(id, label, await sealDataKey(key, secret), secret), ...(user ? { scope: 'user' as const, seals: userKeyMark(key) } : {}), ...(reserve ? { reserve: true, confirmed: false } : {}), ...(notBefore !== undefined ? { notBefore } : {}) });
    await this.save();
    return id;
  }

  /** Converts an entry of 6.0 or older (seals the master key) to seal the user key. Needs the token itself. */
  async sealForUser(id: string, userKey: Buffer, secret: string): Promise<void> {
    const e = this.file.entries.find((x) => x.id === id);
    if (!e || e.scope === 'user') return;
    e.sealed = await sealDataKey(userKey, secret);
    e.scope = 'user';
    e.seals = userKeyMark(userKey);
    delete e.staleSince;
    await this.save();
  }

  /** Notes the time on old entries (6.0 and older) that have none yet; returns the ids still old with that time. */
  async markStale(now: number): Promise<{ id: string; since: number }[]> {
    let changed = false;
    for (const e of this.file.entries) {
      if (e.scope === 'user' || e.staleSince !== undefined) continue;
      e.staleSince = now;
      changed = true;
    }
    if (changed) await this.save();
    return this.file.entries.filter((e) => e.scope !== 'user').map((e) => ({ id: e.id, since: e.staleSince ?? now }));
  }

  staleSince(id: string): number | null {
    const e = this.file.entries.find((x) => x.id === id);
    return e && e.scope !== 'user' ? (e.staleSince ?? null) : null;
  }

  isUserScoped(id: string): boolean {
    return this.file.entries.find((x) => x.id === id)?.scope === 'user';
  }

  /** Entries that still seal the master key (6.0 or older), by id. */
  legacyEntries(): string[] {
    return this.file.entries.filter((e) => e.scope !== 'user').map((e) => e.id);
  }

  /** The master key, when this user key belongs to an admin; else null. */
  masterFor(userKey: Buffer): Buffer | null {
    return openCopy(this.file.admins, userKey);
  }

  /** While a master key rotation is staged: the new master key, when this user key belongs to an admin; else null. */
  nextMasterFor(userKey: Buffer): Buffer | null {
    return openCopy(this.file.nextAdmins, userKey);
  }

  /** A master key rotation is staged and runs at the next unlock. */
  get masterRotationPending(): boolean {
    return this.file.nextAdmins !== undefined;
  }

  /**
   * 8.2.1: the master keys used before the last rotations (newest first), opened with the current one. The restore test
   * of the backup centre checks backups made before a rotation with them; nothing else uses them.
   */
  retiredMasters(current: Buffer): Buffer[] {
    const out: Buffer[] = [];
    for (const b of this.file.retired ?? []) {
      try {
        out.push(decrypt(current, Buffer.from(b, 'base64'), RETIRED_AAD));
      } catch {
        /* sealed with another key */
      }
    }
    return out;
  }

  get masterRotatedAt(): string | null {
    return this.file.masterRotatedAt ?? null;
  }

  /**
   * Gives (on) or takes (off) the master key to or from the holder of this user key. `next`: the staged new master key
   * (while a rotation waits for the next start), which the holder gets or loses the same way.
   */
  async setAdmin(userKey: Buffer, master: Buffer, on: boolean, next: Buffer | null = null): Promise<void> {
    await this.syncAdminKeys(on ? [userKey] : [], on ? [] : [userKey], master, next);
  }

  /**
   * Makes sure every key of `add` has a copy of the master key (and of the staged new one), and no key of `remove` has
   * one. Copies that no key of either list opens are kept as they are (they cannot be told apart from a copy the server
   * still needs, and dropping a needed copy would lock an admin out). Writes the file only when something changed.
   */
  async syncAdminKeys(add: Buffer[], remove: Buffer[], master: Buffer, next: Buffer | null = null): Promise<void> {
    const fix = (list: string[] | undefined, key: Buffer): { list: string[]; changed: boolean } => {
      const opens = (b: string, k: Buffer): boolean => openCopy([b], k) !== null;
      let changed = false;
      const kept = (list ?? []).filter((b) => {
        const drop = remove.some((k) => opens(b, k));
        if (drop) changed = true;
        return !drop;
      });
      for (const k of add) {
        if (remove.some((r) => r.equals(k))) continue;
        const have = kept.find((b) => opens(b, k));
        if (have !== undefined && openCopy([have], k)?.equals(key)) continue;
        if (have !== undefined) kept.splice(kept.indexOf(have), 1);
        kept.push(encrypt(k, key, ADMIN_AAD).toString('base64'));
        changed = true;
      }
      return { list: kept, changed };
    };
    const a = fix(this.file.admins, master);
    const n = next && this.file.nextAdmins !== undefined ? fix(this.file.nextAdmins, next) : null;
    if (!a.changed && !n?.changed) return;
    this.file.admins = a.list;
    if (n) this.file.nextAdmins = n.list;
    await this.save();
  }

  /**
   * Stages a master key rotation: the new key, sealed with each of these (admin) user keys. Nothing else changes now;
   * the next unlock re-encrypts the data and then calls `commitMasterRotation`.
   */
  async stageMasterRotation(adminKeys: Buffer[], next: Buffer): Promise<void> {
    if (adminKeys.length === 0) throw new CryptoError('no admin key for the new master key');
    this.file.nextAdmins = adminKeys.map((k) => encrypt(k, next, ADMIN_AAD).toString('base64'));
    await this.save();
  }

  /**
   * Everything is re-encrypted with the new master key: it becomes the one in use, the old copies go. `rekeyUsers`: every
   * user, whose user key must change now too (whoever held the old master key knew them all); recorded in the same save.
   */
  async commitMasterRotation(rekeyUsers: string[], old: Buffer, next: Buffer, at = new Date()): Promise<void> {
    if (this.file.nextAdmins === undefined) return;
    this.file.admins = this.file.nextAdmins;
    delete this.file.nextAdmins;
    // The former trial start (6.9 and before) was sealed with the master key too: sealed again, or kept if unreadable.
    if (this.file.trial !== undefined) {
      try {
        this.file.trial = encrypt(next, decrypt(old, Buffer.from(this.file.trial, 'base64'), TRIAL_AAD), TRIAL_AAD).toString('base64');
      } catch {
        /* already under the new key, or damaged: left as it is */
      }
    }
    // Earlier master keys, sealed with the current one: only for checking older backups (zustand), never to open data.
    const retired = [old, ...this.retiredMasters(old)].slice(0, MAX_RETIRED);
    this.file.retired = retired.map((k) => encrypt(next, k, RETIRED_AAD).toString('base64'));
    this.file.masterRotatedAt = at.toISOString();
    const due = [...new Set([...(this.file.rekeyUsers ?? []), ...rekeyUsers])];
    if (due.length > 0) this.file.rekeyUsers = due;
    await this.save();
  }

  /**
   * At least one normal key must always remain, otherwise nobody could read the notes any more. `rekeyUser`: the user
   * whose key this is; their user key must change (recorded in the same save, done by the caller).
   */
  async removeEntry(id: string, rekeyUser?: string): Promise<void> {
    const rest = this.file.entries.filter((e) => e.id !== id);
    if (!rest.some((e) => e.reserve !== true)) throw new CryptoError('cannot remove the last key entry');
    this.file.entries = rest;
    if (rekeyUser !== undefined && !(this.file.rekeyUsers ?? []).includes(rekeyUser)) this.file.rekeyUsers = [...(this.file.rekeyUsers ?? []), rekeyUser];
    await this.save();
  }

  /** Users whose user key must still change (see `removeEntry`). */
  pendingRekeys(): string[] {
    return [...(this.file.rekeyUsers ?? [])];
  }

  /**
   * The user key of `userId` changed: their entries `ids` are marked to be sealed again with it on their next use, and
   * the user leaves the list of pending changes. One save.
   */
  async finishRekey(userId: string, ids: string[]): Promise<void> {
    for (const e of this.file.entries) if (ids.includes(e.id) && e.scope === 'user') e.rewrap = true;
    const rest = (this.file.rekeyUsers ?? []).filter((u) => u !== userId);
    if (rest.length > 0) this.file.rekeyUsers = rest;
    else delete this.file.rekeyUsers;
    await this.save();
  }

  /**
   * The marks of the user keys that the waiting ones of these entries still seal (L4); null when a waiting entry has no
   * mark (sealed before 8.2.2), so nothing can be told apart.
   */
  waitingMarks(ids: string[]): Set<string> | null {
    const out = new Set<string>();
    for (const e of this.file.entries) {
      if (!ids.includes(e.id) || e.rewrap !== true) continue;
      if (e.seals === undefined) return null;
      out.add(e.seals);
    }
    return out;
  }

  /** Whether any of these entries still waits to be sealed with the current user key. */
  anyRewrap(ids: string[]): boolean {
    return this.file.entries.some((e) => ids.includes(e.id) && e.rewrap === true);
  }

  /** The entries that still wait to be sealed with the current user key (one pass, for the admin page). */
  waitingRewrap(): { id: string; reserve: boolean }[] {
    return this.file.entries.filter((e) => e.rewrap === true).map((e) => ({ id: e.id, reserve: e.reserve === true }));
  }

  /**
   * Seals an entry again with the current user key of its person (needs the token, so it runs on the entry's use).
   * `userKey` null: the entry seals the current key already; only the mark goes. False when nothing changed (no such
   * user entry, or no key given and no mark to clear).
   */
  async rewrapEntry(id: string, userKey: Buffer | null, secret: string): Promise<boolean> {
    const e = this.file.entries.find((x) => x.id === id);
    if (!e || e.scope !== 'user') return false;
    if (userKey) {
      e.sealed = await sealDataKey(userKey, secret);
      e.seals = userKeyMark(userKey);
    } else if (e.rewrap !== true) return false;
    delete e.rewrap;
    await this.save();
    return true;
  }

  /** Flags of a key entry for the second factor. */
  flagsOf(id: string): { mcp: boolean; preapproved: boolean } {
    const e = this.file.entries.find((x) => x.id === id);
    return { mcp: e?.mcp === true, preapproved: e?.preapproved === true };
  }

  async setFlag(id: string, flag: 'mcp' | 'preapproved', on: boolean): Promise<void> {
    const e = this.file.entries.find((x) => x.id === id);
    if (!e) return;
    if (on) e[flag] = true;
    else delete e[flag];
    await this.save();
  }

  /** `slow`: an entry from before 5.6.2 that has no lookup id yet (it learns it on its next use). */
  list(): { id: string; label: string; reserve: boolean; confirmed: boolean; slow: boolean }[] {
    return this.file.entries.map((e) => ({ id: e.id, label: e.label, reserve: e.reserve === true, confirmed: e.confirmed === true, slow: e.lookup === undefined && e.named !== true }));
  }

  /** The owner confirmed the reserve key: it counts from now on, and every other reserve key is removed. */
  async confirmReserve(id: string, keepNotice = false): Promise<boolean> {
    const e = this.file.entries.find((x) => x.id === id && x.reserve === true);
    if (!e) return false;
    e.confirmed = true;
    this.file.entries = this.file.entries.filter((x) => x.reserve !== true || x.id === id || this.waiting(x));
    if (!keepNotice) delete this.file.reserveUsedAt;
    await this.save();
    return true;
  }

  /** Drops a reserve key that was never confirmed, so at most one confirmed and one waiting reserve key exist. */
  async dropPendingReserve(): Promise<void> {
    const before = this.file.entries.length;
    this.file.entries = this.file.entries.filter((x) => x.reserve !== true || x.confirmed === true || this.waiting(x));
    if (this.file.entries.length !== before) await this.save();
  }

  /** When the waiting emergency key starts to work (epoch ms), or null. Readable without opening the server. */
  emergencyPending(): number | null {
    const w = this.file.entries.find((e) => this.waiting(e));
    return w?.notBefore ?? null;
  }

  /** Cancels a waiting emergency key. Returns whether there was one. */
  async cancelEmergency(): Promise<boolean> {
    const before = this.file.entries.length;
    this.file.entries = this.file.entries.filter((e) => !this.waiting(e));
    if (this.file.entries.length === before) return false;
    await this.save();
    return true;
  }

  get emergencyEnabled(): boolean {
    return this.file.emergencyOff !== true;
  }

  async setEmergencyEnabled(on: boolean): Promise<void> {
    if (on) delete this.file.emergencyOff;
    else this.file.emergencyOff = true;
    await this.save();
  }

  reserveUsedAt(): string | null {
    return this.file.reserveUsedAt ?? null;
  }

  async noteReserveUsed(): Promise<void> {
    this.file.reserveUsedAt = new Date().toISOString();
    await this.save();
  }

  async clearReserveNotice(): Promise<void> {
    if (this.file.reserveUsedAt === undefined) return;
    delete this.file.reserveUsedAt;
    await this.save();
  }

  /**
   * Atomic and durable write (review 8.2, B1): a temp file with a random part, flushed to the disk, then renamed, and the
   * folder entry flushed too. A crash never leaves a half-written keystore, and a revoke that returned survives a power
   * cut.
   */
  private writing: Promise<void> = Promise.resolve();

  /** Writes are queued so parallel changes never share the temp file. */
  private save(): Promise<void> {
    const run = async (): Promise<void> => {
      await mkdir(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.${randomBytes(6).toString('hex')}.tmp`;
      try {
        await writeDurable(tmp, Buffer.from(JSON.stringify(this.file, null, 2)));
        await rename(tmp, this.path);
      } catch (e) {
        await rm(tmp, { force: true }).catch(() => undefined);
        throw e;
      }
      await syncDir(dirname(this.path));
    };
    const next = this.writing.then(run, run);
    this.writing = next.catch(() => undefined);
    return next;
  }

  /** An emergency key that is still in its waiting time. */
  private waiting(e: KeyEntry): boolean {
    return e.reserve === true && e.notBefore !== undefined && e.notBefore > this.now();
  }
}

const CHECK_PREFIX = 'backsaide:keystore-check:v1:';

function tokenCheck(token: string): string {
  return createHash('sha256').update(CHECK_PREFIX + token.normalize('NFKC')).digest('base64url');
}

/** No check stored (an entry of an early 6.0 build): scrypt decides. */
function checkMatches(e: KeyEntry, token: string): boolean {
  if (e.check === undefined) return true;
  const a = Buffer.from(tokenCheck(token));
  const b = Buffer.from(e.check);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The data key when the secret opens this entry, else null. */
async function tryOpen(e: KeyEntry, secret: string): Promise<Buffer | null> {
  try {
    return await openDataKey(e.sealed, secret);
  } catch (err) {
    if (err instanceof CryptoError) return null;
    throw err;
  }
}

/** The master key in one of these copies that this user key opens, or null. */
function openCopy(list: string[] | undefined, userKey: Buffer): Buffer | null {
  for (const b of list ?? []) {
    try {
      return decrypt(userKey, Buffer.from(b, 'base64'), ADMIN_AAD);
    } catch {
      /* another admin's copy */
    }
  }
  return null;
}

const optional = (v: unknown, type: 'string' | 'boolean'): boolean => v === undefined || typeof v === type;
const optionalNumber = (v: unknown): boolean => v === undefined || (typeof v === 'number' && Number.isFinite(v));
const optionalStrings = (v: unknown): boolean => v === undefined || (Array.isArray(v) && v.every((b) => typeof b === 'string'));

/**
 * Strict shape check (review 8.2, B6): every field the server reads has exactly the type the server writes. The flags
 * steer the key checks (a waiting emergency key, a pre-approved first device, a Claude key, the reserve key), so a value
 * of another type, for example a `notBefore` given as text, makes the file count as damaged instead of being read
 * loosely. The flags are not signed: whoever can write keys.json can replace it as a whole anyway (see SECURITY.md).
 */
function isKeystoreFile(x: unknown): x is KeystoreFile {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  if (o.v !== 1 || !Array.isArray(o.entries) || o.entries.length > MAX_ENTRIES) return false;
  if (!optional(o.emergencyOff, 'boolean') || !optional(o.reserveUsedAt, 'string') || !optional(o.trial, 'string') || !optional(o.masterRotatedAt, 'string')) return false;
  if (!optionalStrings(o.admins) || !optionalStrings(o.nextAdmins) || !optionalStrings(o.rekeyUsers) || !optionalStrings(o.retired)) return false;
  // Two entries with the same lookup id cannot come from the server (every token is random): such a file is damaged.
  const lookups = new Set<string>();
  return o.entries.every((e: unknown) => {
    if (typeof e !== 'object' || e === null) return false;
    const k = e as Record<string, unknown>;
    if (typeof k.lookup === 'string') {
      if (lookups.has(k.lookup)) return false;
      lookups.add(k.lookup);
    }
    const sealed = k.sealed as { v?: unknown; salt?: unknown; blob?: unknown } | undefined;
    if (typeof sealed !== 'object' || sealed === null || sealed.v !== 1 || typeof sealed.salt !== 'string' || typeof sealed.blob !== 'string') return false;
    return typeof k.id === 'string' && typeof k.label === 'string' && optional(k.lookup, 'string') && optional(k.check, 'string') && (k.scope === undefined || k.scope === 'user')
      && optionalNumber(k.staleSince) && optionalNumber(k.notBefore)
      && optional(k.reserve, 'boolean') && optional(k.confirmed, 'boolean') && optional(k.mcp, 'boolean') && optional(k.preapproved, 'boolean') && optional(k.named, 'boolean') && optional(k.rewrap, 'boolean') && optional(k.seals, 'string');
  });
}
