import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ExtError } from '../rights.js';
import { ChildFailed, helperExec, osUserFor, unisolatedHome, workFolder, type LaunchMode } from './launch.js';

/**
 * 7.2: images for Claude Code in a terminal (dropped or pasted in the Agenten-Cockpit). The page uploads the bytes, the
 * server checks them here (an image by its content, at most 10 MiB), picks a fresh name and puts the file into the
 * person's `~/arbeit/bilder` as the person: under Linux through the helper (`backsaide-term file-put`, running as the
 * person's own system user, never over a file, never through a link), in the unisolated mode into the person's own
 * HOME folder under the data folder. Nothing of the image is logged.
 */

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Review 7.2 (finding 6): ~/arbeit/bilder holds at most this many files and bytes (the helper uses the same numbers). */
export const MAX_IMAGE_FILES = 200;
export const MAX_IMAGE_TOTAL = 500 * 1024 * 1024;

/** Is there room for one more image of `size` bytes in the folder (regular files counted, nothing followed)? */
async function roomFor(dir: string, size: number): Promise<boolean> {
  let files = 0;
  let total = 0;
  for (const f of await readdir(dir, { withFileTypes: true })) {
    if (!f.isFile()) continue;
    files++;
    total += (await lstat(join(dir, f.name)).catch(() => null))?.size ?? 0;
  }
  return files < MAX_IMAGE_FILES && total + size <= MAX_IMAGE_TOTAL;
}

export type ImageKind = 'png' | 'jpg' | 'gif' | 'webp';

/** The kind of image by its first bytes, or null (the name and the type the browser sent do not count). */
export function imageKind(b: Uint8Array): ImageKind | null {
  const at = (i: number, ...v: number[]): boolean => v.every((x, k) => b[i + k] === x);
  if (b.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (b.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return 'jpg';
  if (b.length >= 6 && (at(0, 0x47, 0x49, 0x46, 0x38, 0x37, 0x61) || at(0, 0x47, 0x49, 0x46, 0x38, 0x39, 0x61))) return 'gif';
  if (b.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'webp';
  return null;
}

/**
 * A fresh file name: a cleaned stem of the name the browser sent (ASCII letters, digits, `_`, `-`, at most 40), the time
 * and a random part, and the extension of the real kind. Never a path, never starting with a dot.
 */
export function imageName(original: string | null, kind: ImageKind, d: Date = new Date()): string {
  const raw = (original ?? '').replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const stem = raw.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 40).replace(/[-_]+$/, '') || 'bild';
  const p = (n: number): string => String(n).padStart(2, '0');
  const time = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `${stem}-${time}-${randomBytes(3).toString('hex')}.${kind}`;
}

/** Puts the image into the person's `~/arbeit/bilder` and answers the full path (for the terminal). */
export async function putImage(mode: LaunchMode, userId: string, name: string, bytes: Buffer): Promise<string> {
  if (mode.kind === 'off') throw new ExtError('unavailable', mode.reason);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name) || name.includes('..')) throw new ExtError('bad_request', 'name');
  if (mode.kind === 'linux') {
    const user = osUserFor(userId);
    // The helper counts the folder itself (the server never reads the persons' homes): exit 66 means it is full.
    await helperExec(mode, ['file-put', user, name], { maxBuffer: 64 * 1024, timeout: 30_000 }, bytes).catch((e: unknown) => {
      throw e instanceof ChildFailed && e.exitCode === 66 ? new ExtError('limit', 'quota') : new ExtError('unavailable', 'file_put_failed');
    });
    return `/home/${user}/arbeit/bilder/${name}`;
  }
  // Unisolated mode (tests, single-person servers): the person's own HOME folder under the data folder.
  const dir = join(await workFolder(await unisolatedHome(mode, userId)), 'bilder');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if ((await lstat(dir)).isSymbolicLink()) throw new ExtError('unavailable', 'file_put_failed');
  if (!(await roomFor(dir, bytes.length))) throw new ExtError('limit', 'quota');
  const file = join(dir, name);
  await writeFile(file, bytes, { mode: 0o600, flag: 'wx' }).catch(() => {
    throw new ExtError('unavailable', 'file_put_failed');
  });
  return file;
}
