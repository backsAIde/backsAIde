import { createHash, createHmac } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';
import { syncDir, writeDurable } from '../storage/durable.js';

/**
 * Encrypted store for attachments (pictures, PDFs, any file).
 * A file is addressed by the SHA-256 of its bytes: the same bytes are stored once, a stored file never changes,
 * so there are no revisions or conflicts. On disk the name is a keyed hash, so neither names nor content hashes show.
 * Files are only deleted through `remove`, which the vault service calls once no vault, note or version refers to them.
 */

export interface FileMeta {
  hash: string;
  name: string;
  /** Only real raster images get an image type; everything else is `application/octet-stream` and is offered as a download. */
  mime: string;
  inline: boolean;
  size: number;
  createdAt: string;
}

export class FileError extends Error {
  constructor(readonly code: 'bad_size' | 'too_large' | 'store_full') {
    super(code);
  }
}

export interface FileLimits {
  maxFileBytes?: number;
  maxTotalBytes?: number;
}

const DEFAULT_MAX_FILE = 50 * 1024 * 1024;
const DEFAULT_MAX_TOTAL = 4 * 1024 * 1024 * 1024;
const MAX_NAME = 200;
const HASH = /^[0-9a-f]{64}$/;

/** The type from the first bytes, never from the file name or what the client says. */
export function sniffMime(b: Buffer): string {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && (b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a')) return 'image/gif';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return 'application/octet-stream';
}

export function cleanFileName(raw: string): string {
  const last = raw.normalize('NFC').split(/[\\/]/).pop() ?? '';
  const name = last.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME).trim();
  return name === '' || name === '.' || name === '..' ? 'Datei' : name;
}

export class FileStore {
  private readonly index = new Map<string, FileMeta>();
  private total = 0;
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly dir: string,
    private readonly key: Buffer,
    private readonly maxFile: number,
    private readonly maxTotal: number,
  ) {}

  /**
   * Opens the store. Review 8.2 (B4): a record that cannot be read (half written before a power cut of an older version,
   * damaged on the disk) is skipped with a line in the log instead of keeping the whole server from starting; its file
   * stays on the disk as it is.
   */
  static async open(dir: string, key: Buffer, limits: FileLimits = {}, log: (msg: string) => void = (m) => console.error(m)): Promise<FileStore> {
    const s = new FileStore(dir, key, limits.maxFileBytes ?? DEFAULT_MAX_FILE, limits.maxTotalBytes ?? DEFAULT_MAX_TOTAL);
    await mkdir(dir, { recursive: true });
    for (const f of await readdir(dir)) {
      if (!f.endsWith('.meta')) continue;
      const disk = f.slice(0, -5);
      let meta: FileMeta | null = null;
      try {
        meta = parseMeta(JSON.parse(decrypt(key, await readFile(join(dir, f)), metaAad(disk)).toString('utf8')));
      } catch (e) {
        if (!(e instanceof CryptoError) && !(e instanceof SyntaxError)) throw e;
      }
      if (!meta || s.diskName(meta.hash) !== disk) {
        log(`backsAIde: attachment record ${f} cannot be read and is skipped (the file stays on the disk).`);
        continue;
      }
      s.index.set(meta.hash, meta);
      s.total += meta.size;
    }
    return s;
  }

  get usedBytes(): number {
    return this.total;
  }

  get maxFileBytes(): number {
    return this.maxFile;
  }

  list(): FileMeta[] {
    return [...this.index.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.hash.localeCompare(b.hash));
  }

  meta(hash: string): FileMeta | null {
    return HASH.test(hash) ? (this.index.get(hash) ?? null) : null;
  }

  put(data: Buffer, name: string): Promise<FileMeta> {
    return this.serial(async () => {
      if (data.length === 0) throw new FileError('bad_size');
      if (data.length > this.maxFile) throw new FileError('too_large');
      const hash = createHash('sha256').update(data).digest('hex');
      const have = this.index.get(hash);
      // Review 8.2 (B5): the same bytes uploaded before, maybe by somebody else in another vault. The caller gets its own
      // name and the time of its own upload, never the first uploader's (the size and type follow from the bytes).
      if (have) return { ...have, name: cleanFileName(name), size: data.length, createdAt: new Date().toISOString() };
      if (this.total + data.length > this.maxTotal) throw new FileError('store_full');
      const mime = sniffMime(data);
      const meta: FileMeta = { hash, name: cleanFileName(name), mime, inline: mime.startsWith('image/'), size: data.length, createdAt: new Date().toISOString() };
      const disk = this.diskName(hash);
      await this.write(`${disk}.bin`, encrypt(this.key, data, dataAad(hash)));
      await this.write(`${disk}.meta`, encrypt(this.key, Buffer.from(JSON.stringify(meta)), metaAad(disk)));
      this.index.set(hash, meta);
      this.total += data.length;
      return meta;
    });
  }

  async get(hash: string): Promise<{ meta: FileMeta; data: Buffer } | null> {
    const meta = this.meta(hash);
    if (!meta) return null;
    const data = decrypt(this.key, await readFile(join(this.dir, `${this.diskName(hash)}.bin`)), dataAad(hash));
    if (createHash('sha256').update(data).digest('hex') !== hash) throw new CryptoError('stored file does not match its hash');
    return { meta, data };
  }

  /** Deletes a file for good (no vault and no note refers to it any more, or a person asked for erasure). */
  remove(hash: string): Promise<boolean> {
    return this.serial(async () => {
      const meta = this.meta(hash);
      if (!meta) return false;
      const disk = this.diskName(hash);
      await rm(join(this.dir, `${disk}.meta`), { force: true });
      await rm(join(this.dir, `${disk}.bin`), { force: true });
      this.index.delete(hash);
      this.total -= meta.size;
      return true;
    });
  }

  private diskName(hash: string): string {
    return createHmac('sha256', this.key).update(`file:${hash}`).digest('hex');
  }

  /** Review 8.2 (B4): on the disk (fsync) before the rename, and the folder entry flushed, so a power cut never leaves half a file. */
  private async write(file: string, blob: Buffer): Promise<void> {
    const tmp = join(this.dir, `${file}.tmp`);
    await writeDurable(tmp, blob);
    await rename(tmp, join(this.dir, file));
    await syncDir(this.dir);
  }

  /** Runs `fn` while no write of this store is in progress and holds new writes until it is done (used by the backup). */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.serial(fn);
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const dataAad = (hash: string): Buffer => Buffer.from(`file:${hash}`);
const metaAad = (disk: string): Buffer => Buffer.from(`filemeta:${disk}`);

function parseMeta(x: unknown): FileMeta | null {
  if (typeof x !== 'object' || x === null) return null;
  const o = x as Record<string, unknown>;
  if (typeof o.hash !== 'string' || !HASH.test(o.hash) || typeof o.name !== 'string' || typeof o.mime !== 'string') return null;
  if (typeof o.inline !== 'boolean' || typeof o.size !== 'number' || typeof o.createdAt !== 'string') return null;
  return { hash: o.hash, name: o.name, mime: o.mime, inline: o.inline, size: o.size, createdAt: o.createdAt };
}
