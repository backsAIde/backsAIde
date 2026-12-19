import { HELP_SLOTS, HELP_STILL_MAX, HELP_VIDEO_MAX, isHelpSlot, type HelpSlot } from '@backsaide/core';
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { join } from 'node:path';

/**
 * 9.2.0 (owner, 19.12.2026): help videos an admin uploads, so a video can be added without a new build. They lie in the
 * data folder under `hilfe/` as `<platz>.mp4` and `<platz>.jpg`, unencrypted (they hold no personal data and are served
 * without sign-in like the built-in ones). Not part of a backup: backup.ts takes only the folders it lists
 * (owner: "kann man das sichern der videos nicht umgehen"). An uploaded video takes the place of a built-in one.
 */

export type HelpKind = 'video' | 'bild';
const EXT: Record<HelpKind, string> = { video: 'mp4', bild: 'jpg' };
const TYPE: Record<HelpKind, string> = { video: 'video/mp4', bild: 'image/jpeg' };
const HELP_DIR = 'hilfe';

/**
 * A file the page serves: its type, tag and size; `body` gives the bytes from `from` to `to` (inclusive), as a buffer
 * (embedded files, already in memory) or as a stream (uploaded files, read from disk).
 */
export interface ServedFile {
  type: string;
  tag: string;
  size: number;
  body(from: number, to: number): Buffer | Readable;
}

export class HelpError extends Error {
  constructor(readonly code: 'slot' | 'format' | 'too_large') {
    super(code);
  }
}

/** An MP4 file starts with a box whose type is "ftyp"; a JPEG with FF D8 FF. */
function looksRight(kind: HelpKind, b: Buffer): boolean {
  return kind === 'video' ? b.length > 12 && b.subarray(4, 8).toString('latin1') === 'ftyp' : b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

export class HelpStore {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = join(dataDir, HELP_DIR);
  }

  private path(slot: HelpSlot, kind: HelpKind): string {
    return join(this.dir, `${slot}.${EXT[kind]}`);
  }

  static maxBytes(kind: HelpKind): number {
    return kind === 'video' ? HELP_VIDEO_MAX : HELP_STILL_MAX;
  }

  async put(slot: string, kind: HelpKind, body: Buffer): Promise<void> {
    if (!isHelpSlot(slot)) throw new HelpError('slot');
    if (body.length > HelpStore.maxBytes(kind)) throw new HelpError('too_large');
    if (!looksRight(kind, body)) throw new HelpError('format');
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const p = this.path(slot, kind);
    const tmp = `${p}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, body, { mode: 0o600 });
    await rename(tmp, p);
  }

  async remove(slot: string, kind: HelpKind): Promise<boolean> {
    if (!isHelpSlot(slot)) throw new HelpError('slot');
    const p = this.path(slot, kind);
    return rm(p).then(
      () => true,
      (e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return false;
        throw e;
      },
    );
  }

  /** Which places have an uploaded video or still. */
  async list(): Promise<Array<{ id: HelpSlot; video: boolean; bild: boolean }>> {
    const names = new Set(await readdir(this.dir).catch(() => [] as string[]));
    return HELP_SLOTS.map((s) => ({ id: s.id, video: names.has(`${s.id}.mp4`), bild: names.has(`${s.id}.jpg`) }));
  }

  /** The uploaded file for `/hilfe/<platz>.mp4` or `.jpg`; null when there is none (then the built-in one is served). */
  async file(pathname: string): Promise<ServedFile | null> {
    const m = /^\/hilfe\/([a-z-]+)\.(mp4|jpg)$/.exec(pathname);
    if (!m || !isHelpSlot(m[1])) return null;
    const kind: HelpKind = m[2] === 'mp4' ? 'video' : 'bild';
    const p = this.path(m[1], kind);
    const st = await stat(p).catch(() => null);
    if (!st?.isFile()) return null;
    // A new upload is a new file (renamed in place): size and time tell the browser whether its copy is still current.
    // Only the asked part is read, and streamed (security review 9.2.0: a whole 50 MB video in memory per request let
    // many slow readers fill a Pi's memory); a 304 reads nothing at all.
    return {
      type: TYPE[kind],
      tag: `"h-${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`,
      size: st.size,
      body: (from, to) => createReadStream(p, { start: from, end: to }),
    };
  }
}
