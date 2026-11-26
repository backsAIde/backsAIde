import { readFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { decrypt, encrypt } from '../crypto/envelope.js';
import { syncDir, writeDurable } from './durable.js';

/**
 * 8.2.2 (review of 8.2.1, B5 follow-up): the name and time of each attachment's upload into one vault, kept in the
 * vault's own folder and encrypted with the vault's data key. Written only when an attachment of this vault comes or
 * goes (the directory, rewritten on every change of rights, no longer carries it). A vault thus never shows the name or
 * time another person gave the same bytes in another vault.
 */

export const ATTACHMENT_INFO_FILE = 'attachments.bin';
const AAD = (vaultId: string): Buffer => Buffer.from(`backsaide:attachments:v1:${vaultId}`);

export interface UploadInfo {
  name: string;
  at: string;
}

export class AttachmentInfo {
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly path: string,
    private readonly vaultId: string,
    private key: Buffer,
    private readonly map: Map<string, UploadInfo>,
  ) {}

  /**
   * Opens the record of a vault. `oldKey`: the vault's previous data key while a change of key is not finished; a file
   * still under it is written again with `key`. A file that opens with neither key is set aside (logged) and the vault
   * starts with no records: its attachments then show neutral names, which never reveal anybody's upload.
   */
  static async open(vaultDir: string, vaultId: string, key: Buffer, oldKey?: Buffer): Promise<AttachmentInfo> {
    const path = join(vaultDir, ATTACHMENT_INFO_FILE);
    let bytes: Buffer | null = null;
    try {
      bytes = await readFile(path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    const map = new Map<string, UploadInfo>();
    const info = new AttachmentInfo(path, vaultId, key, map);
    if (!bytes) return info;
    for (const [k, stale] of [[key, false], ...(oldKey ? [[oldKey, true] as const] : [])] as const) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(decrypt(k, bytes, AAD(vaultId)).toString('utf8'));
      } catch {
        continue;
      }
      for (const [hash, v] of Object.entries(isRecord(parsed) ? parsed : {})) {
        if (isRecord(v) && typeof v.name === 'string' && typeof v.at === 'string') map.set(hash, { name: v.name, at: v.at });
      }
      if (stale) await info.save();
      return info;
    }
    console.error(`backsAIde: the attachment names of vault ${vaultId} could not be read; they are set aside and neutral names are shown.`);
    await rename(path, `${path}.unreadable-${Date.now()}`).catch(() => undefined);
    return info;
  }

  get(hash: string): UploadInfo | undefined {
    return this.map.get(hash);
  }

  get size(): number {
    return this.map.size;
  }

  /** Sets (or with null removes) the records of the given attachments; written once, and only when something changed. */
  change(entries: Iterable<readonly [string, UploadInfo | null]>, keepExisting = false): Promise<void> {
    return this.serial(async () => {
      let changed = false;
      for (const [hash, v] of entries) {
        const had = this.map.get(hash);
        if (v === null) {
          if (had) changed = this.map.delete(hash);
        } else if (!(had && keepExisting) && (had?.name !== v.name || had.at !== v.at)) {
          this.map.set(hash, { name: v.name, at: v.at });
          changed = true;
        }
      }
      if (changed) await this.save();
    });
  }

  /** Keeps only the records of the given attachments (those still assigned to the vault). */
  keepOnly(hashes: ReadonlySet<string>): Promise<void> {
    return this.change([...this.map.keys()].filter((h) => !hashes.has(h)).map((h) => [h, null] as const));
  }

  /** Writes the record with the vault's new data key (part of a change of the vault key, before its marker goes). */
  rekey(newKey: Buffer): Promise<void> {
    return this.serial(async () => {
      this.key = newKey;
      await this.save();
    });
  }

  private async save(): Promise<void> {
    const blob = encrypt(this.key, Buffer.from(JSON.stringify(Object.fromEntries(this.map))), AAD(this.vaultId));
    await writeDurable(`${this.path}.tmp`, blob);
    await rename(`${this.path}.tmp`, this.path);
    await syncDir(dirname(this.path));
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}
