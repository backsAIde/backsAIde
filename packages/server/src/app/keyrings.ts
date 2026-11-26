import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';
import type { Directory, VaultRec } from '../users/directory.js';
import { syncDir, writeDurable } from '../storage/durable.js';

/**
 * Key separation per person (6.1, review 6.0 finding 4).
 *
 * Every user has a user key. Their access keys (keys.json) seal that user key, never the master key. The master key
 * is sealed only for admins (keys.json `admins`). For each user a keyring (`keyrings/<user id>.bin`, sealed with the
 * user key) holds the data keys of exactly the vaults the user is a member of. So a member's key together with a copy
 * of the data folder opens that member's vaults and nothing else; the directory, other vaults, the licence and the
 * attachments stay closed (attachments are sealed with the master key, so they stay closed even for the member).
 *
 * The running server holds the master key (owner decision 1: the server can read) and keeps every keyring current.
 * Removing a member gives the vault a new data key (`VaultService.rotate`), so a copy taken later is closed to them.
 */

const USER_AAD = (id: string): Buffer => Buffer.from(`backsaide:userkey:${id}`);
const RING_AAD = (id: string): Buffer => Buffer.from(`backsaide:keyring:v1:${id}`);
const VAULT_AAD = (id: string): Buffer => Buffer.from(`backsaide:vaultkey:${id}`);

export interface KeyringFile {
  v: 1;
  /** Vault id to its data key (base64). */
  vaults: Record<string, string>;
}

export function ringPath(dataDir: string, userId: string): string {
  return join(dataDir, 'keyrings', `${userId}.bin`);
}

/** Opens a keyring with a user key (also usable without a running server, e.g. by a member holding a copy). */
export async function openKeyring(dataDir: string, userId: string, userKey: Buffer): Promise<Map<string, Buffer>> {
  const raw = JSON.parse(decrypt(userKey, await readFile(ringPath(dataDir, userId)), RING_AAD(userId)).toString('utf8')) as KeyringFile;
  if (raw.v !== 1 || typeof raw.vaults !== 'object' || raw.vaults === null) throw new CryptoError('keyring is damaged');
  return new Map(Object.entries(raw.vaults).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
}

export function openVaultKey(master: Buffer, rec: Pick<VaultRec, 'id' | 'sealedKey'>): Buffer {
  return decrypt(master, Buffer.from(rec.sealedKey, 'base64'), VAULT_AAD(rec.id));
}

export class Keyrings {
  constructor(
    private readonly dataDir: string,
    private readonly master: Buffer,
    private readonly directory: Directory,
  ) {}

  /** The user key of a user, made on first need (users from before 6.1 have none yet). */
  async userKey(userId: string): Promise<Buffer> {
    const u = this.directory.data.users.find((x) => x.id === userId);
    if (!u) throw new CryptoError('no such user');
    if (u.sealedKey) return decrypt(this.master, Buffer.from(u.sealedKey, 'base64'), USER_AAD(userId));
    const key = randomBytes(32);
    await this.directory.update((s) => {
      const x = s.users.find((y) => y.id === userId);
      if (x && !x.sealedKey) x.sealedKey = encrypt(this.master, key, USER_AAD(userId)).toString('base64');
    });
    const stored = this.directory.data.users.find((x) => x.id === userId)?.sealedKey;
    if (!stored) throw new CryptoError('no such user');
    const k = decrypt(this.master, Buffer.from(stored, 'base64'), USER_AAD(userId));
    await this.sync(userId);
    return k;
  }

  /**
   * 8.2.1 (review 8.2, B3a): gives the user a new user key, after one of their access keys was revoked. The old key is
   * kept (sealed with the master key, `prevKeys`) because the person's other access keys still seal it until their next
   * use; the keyring is sealed with the new key at once. Both steps are durable; a stop between them is mended by the
   * keyring sync at the next start.
   */
  async rotateUserKey(userId: string): Promise<void> {
    await this.userKey(userId);
    const next = randomBytes(32);
    await this.directory.update((s) => {
      const x = s.users.find((y) => y.id === userId);
      if (!x?.sealedKey) return;
      x.prevKeys = [...(x.prevKeys ?? []), x.sealedKey];
      x.sealedKey = encrypt(this.master, next, USER_AAD(userId)).toString('base64');
    });
    await this.sync(userId);
  }

  /** The earlier user keys of a user that are still kept (see `rotateUserKey`). */
  prevKeys(userId: string): Buffer[] {
    const u = this.directory.data.users.find((x) => x.id === userId);
    const out: Buffer[] = [];
    for (const b of u?.prevKeys ?? []) {
      try {
        out.push(decrypt(this.master, Buffer.from(b, 'base64'), USER_AAD(userId)));
      } catch {
        /* a damaged copy opens nothing */
      }
    }
    return out;
  }

  /** The current and the earlier user keys of a user, without making one (empty for a user without a key yet). */
  keysOf(userId: string): Buffer[] {
    const u = this.directory.data.users.find((x) => x.id === userId);
    if (!u?.sealedKey) return [];
    try {
      return [decrypt(this.master, Buffer.from(u.sealedKey, 'base64'), USER_AAD(userId)), ...this.prevKeys(userId)];
    } catch {
      return this.prevKeys(userId);
    }
  }

  /**
   * Forgets those earlier user keys of a user that `drop` picks (L4: the cap on kept keys); damaged copies stay. The
   * caller (capPrevKeys) calls only when there is something to drop.
   */
  async dropSomePrevKeys(userId: string, drop: (key: Buffer) => boolean): Promise<void> {
    const pick = (b: string): boolean => {
      try {
        return drop(decrypt(this.master, Buffer.from(b, 'base64'), USER_AAD(userId)));
      } catch {
        return false;
      }
    };
    await this.directory.update((s) => {
      const x = s.users.find((y) => y.id === userId);
      if (!x?.prevKeys) return;
      x.prevKeys = x.prevKeys.filter((b) => !pick(b));
      if (x.prevKeys.length === 0) delete x.prevKeys;
    });
  }

  /** Forgets the earlier user keys of a user (no access key seals them any more). */
  async dropPrevKeys(userId: string): Promise<void> {
    if (!this.directory.data.users.some((x) => x.id === userId && x.prevKeys !== undefined)) return;
    await this.directory.update((s) => {
      const x = s.users.find((y) => y.id === userId);
      if (x) delete x.prevKeys;
    });
  }

  /** Writes the keyring of a user: the data keys of the vaults they are a member of now. */
  async sync(userId: string): Promise<void> {
    const u = this.directory.data.users.find((x) => x.id === userId);
    if (!u) {
      await rm(ringPath(this.dataDir, userId), { force: true });
      return;
    }
    if (!u.sealedKey) {
      await this.userKey(userId);
      return;
    }
    const key = decrypt(this.master, Buffer.from(u.sealedKey, 'base64'), USER_AAD(userId));
    const vaults: Record<string, string> = {};
    for (const m of this.directory.data.memberships) {
      if (m.userId !== userId) continue;
      const rec = this.directory.data.vaults.find((v) => v.id === m.vaultId);
      if (rec) vaults[rec.id] = openVaultKey(this.master, rec).toString('base64');
    }
    const file: KeyringFile = { v: 1, vaults };
    const path = ringPath(this.dataDir, userId);
    await mkdir(join(this.dataDir, 'keyrings'), { recursive: true });
    await writeDurable(`${path}.tmp`, encrypt(key, Buffer.from(JSON.stringify(file)), RING_AAD(userId)));
    await rename(`${path}.tmp`, path);
    await syncDir(join(this.dataDir, 'keyrings'));
  }

  /** Keyrings of every member of a vault (after a change of its members or its key). */
  async syncVault(vaultId: string, alsoUsers: string[] = []): Promise<void> {
    const ids = new Set([...this.directory.data.memberships.filter((m) => m.vaultId === vaultId).map((m) => m.userId), ...alsoUsers]);
    for (const id of ids) await this.sync(id);
  }

  /** Every user gets a user key and a current keyring (on unlock; also converts data of 6.0). */
  async syncAll(): Promise<void> {
    for (const u of this.directory.data.users) await this.sync(u.id);
  }

  async drop(userId: string): Promise<void> {
    await rm(ringPath(this.dataDir, userId), { force: true });
  }
}
