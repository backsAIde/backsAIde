import { createHmac } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';

/**
 * Storage slot for the real-time state of a note (Yjs from 6.2; pinned to yjs 13.6.x then). Built now so 6.2 needs no
 * second data migration. The bytes are opaque here: this class never parses them.
 *
 * Layout per note (measured in the Yjs spike, 05-spike-yjs-editor.md): one encrypted snapshot (`.snap`) plus an
 * encrypted append-only update log (`.log`). Updates are not written one by one (one encrypted append per keystroke
 * was too slow); the caller hands over batches (for example everything of 250 to 500 ms, merged), and each batch is one
 * log frame. After `COMPACT_AFTER` frames, or when a room closes, the caller writes a new snapshot with `compact`,
 * which replaces the log. File names are a keyed hash of the note id, the AAD binds every block to note id and kind.
 *
 * Frame = length (u32, big endian) + encrypted block. A torn last frame (crash while appending) is ignored. A crash
 * between writing the snapshot and clearing the log applies some updates twice, which Yjs ignores.
 */

export const COMPACT_AFTER = 500;
const MAX_FRAME = 16 * 1024 * 1024;

export class CrdtSlot {
  private queue: Promise<unknown> = Promise.resolve();
  /** Frames in the log per note, so appending does not read the whole log again (6.2). */
  private readonly frames = new Map<string, number>();
  /**
   * Notes erased for good and a vault that is gone (review 6.2, F7): a write still queued behind the erasure must not
   * bring their state back.
   */
  private readonly erased = new Set<string>();
  private shut = false;

  constructor(
    private readonly dir: string,
    private key: Buffer,
  ) {}

  /** The vault got a new data key: the old state is dropped (it is rebuilt from the Markdown text, see NoteStore.rekey). */
  rekey(newKey: Buffer): Promise<void> {
    return this.serial(async () => {
      await rm(this.dir, { recursive: true, force: true });
      this.frames.clear();
      this.key = newKey;
    });
  }

  private base(noteId: string): string {
    return join(this.dir, createHmac('sha256', this.key).update(`crdt:${noteId}`).digest('hex'));
  }

  /** Appends one batch of updates as one frame. Returns the number of frames in the log afterwards. */
  appendBatch(noteId: string, batch: Uint8Array): Promise<number> {
    return this.serial(async () => {
      if (batch.length === 0 || batch.length > MAX_FRAME) throw new CryptoError('crdt batch size');
      if (this.shut || this.erased.has(noteId)) return 0;
      await mkdir(this.dir, { recursive: true });
      const block = encrypt(this.key, Buffer.from(batch), aad(noteId, 'log'));
      const head = Buffer.alloc(4);
      head.writeUInt32BE(block.length);
      const before = this.frames.get(noteId) ?? (await this.readLog(noteId)).length;
      await appendFile(`${this.base(noteId)}.log`, Buffer.concat([head, block]), { mode: 0o600 });
      this.frames.set(noteId, before + 1);
      return before + 1;
    });
  }

  /** The snapshot (or null) and the logged batches after it, oldest first. */
  read(noteId: string): Promise<{ snapshot: Buffer | null; updates: Buffer[] }> {
    return this.serial(async () => {
      let snapshot: Buffer | null = null;
      try {
        snapshot = decrypt(this.key, await readFile(`${this.base(noteId)}.snap`), aad(noteId, 'snap'));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
      const updates = await this.readLog(noteId);
      this.frames.set(noteId, updates.length);
      return { snapshot, updates };
    });
  }

  /** Replaces snapshot and log by one merged state. */
  compact(noteId: string, state: Uint8Array): Promise<void> {
    return this.serial(async () => {
      if (this.shut || this.erased.has(noteId)) return;
      await mkdir(this.dir, { recursive: true });
      const base = this.base(noteId);
      await writeFile(`${base}.snap.tmp`, encrypt(this.key, Buffer.from(state), aad(noteId, 'snap')), { mode: 0o600 });
      await rename(`${base}.snap.tmp`, `${base}.snap`);
      await rm(`${base}.log`, { force: true });
      this.frames.set(noteId, 0);
    });
  }

  /** The vault is being deleted: nothing is written any more. */
  close(): void {
    this.shut = true;
  }

  /** Drops the state of a note (purge, or text written outside the editor in 6.0). */
  remove(noteId: string): Promise<void> {
    this.erased.add(noteId);
    return this.serial(async () => {
      const base = this.base(noteId);
      await rm(`${base}.snap`, { force: true });
      await rm(`${base}.log`, { force: true });
      this.frames.delete(noteId);
    });
  }

  private async readLog(noteId: string): Promise<Buffer[]> {
    let raw: Buffer;
    try {
      raw = await readFile(`${this.base(noteId)}.log`);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    const out: Buffer[] = [];
    let at = 0;
    while (at + 4 <= raw.length) {
      const len = raw.readUInt32BE(at);
      if (len > MAX_FRAME + 64 || at + 4 + len > raw.length) break; // torn last frame
      out.push(decrypt(this.key, raw.subarray(at + 4, at + 4 + len), aad(noteId, 'log')));
      at += 4 + len;
    }
    return out;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const aad = (noteId: string, kind: 'snap' | 'log'): Buffer => Buffer.from(`backsaide:crdt:${kind}:${noteId}`);
