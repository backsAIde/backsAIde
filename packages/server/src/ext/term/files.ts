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
 * 9.1.0 (owner's wish 08.12.): besides pictures, documents may go to Claude through the cockpit's "+" (or a drop). Each
 * kind is recognised by its content: PDF by its header, Office files (Word, Excel, PowerPoint, OpenDocument) as a ZIP
 * archive with the matching name, plain text (txt, md, csv, json) as valid UTF-8 without NUL bytes. Anything else,
 * above all programs and scripts, is refused. Pictures keep their folder `bilder`, documents go to `dateien`.
 */
export const DOC_ZIP = ['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp'] as const;
export const DOC_TEXT = ['txt', 'md', 'csv', 'json'] as const;
export interface AttachKind { ext: string; folder: 'bilder' | 'dateien' }

/** The kind of an attachment by its content (and, for ZIP and text, the extension of the name the browser sent). */
export function attachKind(b: Uint8Array, original: string | null): AttachKind | null {
  const img = imageKind(b);
  if (img) return { ext: img, folder: 'bilder' };
  const named = /\.([A-Za-z0-9]{1,8})$/.exec(original ?? '')?.[1]?.toLowerCase() ?? '';
  const at = (i: number, ...v: number[]): boolean => v.every((x, k) => b[i + k] === x);
  if (b.length >= 5 && at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return { ext: 'pdf', folder: 'dateien' };
  if (b.length >= 4 && at(0, 0x50, 0x4b, 0x03, 0x04)) return (DOC_ZIP as readonly string[]).includes(named) && officeZip(b, named) ? { ext: named, folder: 'dateien' } : null;
  const ext = named === 'markdown' ? 'md' : named;
  if (b.length > 0 && (DOC_TEXT as readonly string[]).includes(ext)) {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch {
      return null;
    }
    // Security review 9.1.0 (L2): no terminal controls (C0 but tab and line ends, DEL, C1) and no bidi overrides, which
    // could redraw a terminal or hide words from the reader.
    return TEXT_FORBIDDEN.test(text) || LONE_CR.test(text) ? null : { ext, folder: 'dateien' };
  }
  return null;
}

const TEXT_FORBIDDEN = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/;
/** Re-check 9.1.0: a carriage return only before a line feed (a lone one lets text overwrite itself on screen). */
const LONE_CR = /\r(?!\n)/;
/** Security review 9.1.0 (L1): at most this much unpacked, so a ZIP bomb named .docx is refused. */
export const MAX_UNPACKED = 200 * 1024 * 1024;

/**
 * An Office file is a ZIP archive with its sign: OOXML (docx, xlsx, pptx) has an entry named exactly
 * "[Content_Types].xml", an OpenDocument file starts with the stored entry "mimetype" holding its type. Security review
 * 9.1.0 (L1, re-check): the archive is read the proper way, from its end record through every central directory entry
 * (no search for signatures, which hidden fake headers could steer). The declared unpacked sizes together stay under
 * MAX_UNPACKED; ZIP64, entries that claim 0 bytes but hold data, and anything not adding up exactly are refused. The real
 * unpacked size cannot be bounded without unpacking; this bounds honest archives and refuses the usual tricks.
 */
function officeZip(b: Uint8Array, ext: string): boolean {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const latin = (from: number, n: number): string => Buffer.from(b.buffer, b.byteOffset + from, n).toString('latin1');
  const sig = (at: number, x: number): boolean => at >= 0 && at + 4 <= b.length && v.getUint32(at, true) === x;
  // The end record: 22 bytes plus a comment of exactly the length it names, within the last 64 KiB.
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (sig(i, 0x06054b50) && v.getUint16(i + 20, true) === b.length - i - 22) {
      end = i;
      break;
    }
  }
  if (end < 0) return false;
  const count = v.getUint16(end + 10, true);
  const size = v.getUint32(end + 12, true);
  const offset = v.getUint32(end + 16, true);
  if (count === 0 || count === 0xffff || v.getUint16(end + 8, true) !== count || offset + size !== end) return false;
  let at = offset;
  let total = 0;
  let marked = false;
  for (let k = 0; k < count; k++) {
    if (at + 46 > end || !sig(at, 0x02014b50)) return false;
    const packed = v.getUint32(at + 20, true);
    const unpacked = v.getUint32(at + 24, true);
    const n = v.getUint16(at + 28, true);
    const extra = v.getUint16(at + 30, true);
    const note = v.getUint16(at + 32, true);
    if (packed === 0xffffffff || unpacked === 0xffffffff || (unpacked === 0 && packed > 0)) return false;
    total += unpacked;
    if (total > MAX_UNPACKED) return false;
    const name = latin(at + 46, Math.min(n, end - at - 46));
    if (ext.startsWith('od') ? k === 0 && name === 'mimetype' : name === '[Content_Types].xml') marked = true;
    at += 46 + n + extra + note;
  }
  if (at !== end || !marked) return false;
  // OpenDocument: the first local entry is the stored "mimetype" with the OpenDocument type in it.
  return !ext.startsWith('od') || (latin(30, 8) === 'mimetype' && latin(38, 80).includes('application/vnd.oasis.opendocument.'));
}

/** The folder of a file name the server picked (by its extension); null for any other name. */
export function folderOf(name: string): 'bilder' | 'dateien' | null {
  const ext = /\.([a-z0-9]{1,5})$/.exec(name)?.[1] ?? '';
  if (['png', 'jpg', 'gif', 'webp'].includes(ext)) return 'bilder';
  if (ext === 'pdf' || (DOC_ZIP as readonly string[]).includes(ext) || (DOC_TEXT as readonly string[]).includes(ext)) return 'dateien';
  return null;
}

/**
 * A fresh file name: a cleaned stem of the name the browser sent (ASCII letters, digits, `_`, `-`, at most 40), the time
 * and a random part, and the extension of the real kind. Never a path, never starting with a dot.
 */
export function imageName(original: string | null, kind: string, d: Date = new Date()): string {
  const raw = (original ?? '').replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const stem = raw.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 40).replace(/[-_]+$/, '') || (folderOf(`x.${kind}`) === 'dateien' ? 'datei' : 'bild');
  const p = (n: number): string => String(n).padStart(2, '0');
  const time = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `${stem}-${time}-${randomBytes(3).toString('hex')}.${kind}`;
}

/** Puts the file into the person's `~/arbeit/bilder` or (9.1.0, documents) `~/arbeit/dateien` and answers its full path. */
export async function putImage(mode: LaunchMode, userId: string, name: string, bytes: Buffer): Promise<string> {
  if (mode.kind === 'off') throw new ExtError('unavailable', mode.reason);
  const folder = folderOf(name);
  if (!folder || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name) || name.includes('..')) throw new ExtError('bad_request', 'name');
  if (mode.kind === 'linux') {
    const user = osUserFor(userId);
    // The helper counts the folder itself (the server never reads the persons' homes): exit 66 means it is full.
    await helperExec(mode, ['file-put', user, name], { maxBuffer: 64 * 1024, timeout: 30_000 }, bytes).catch((e: unknown) => {
      throw e instanceof ChildFailed && e.exitCode === 66 ? new ExtError('limit', 'quota') : new ExtError('unavailable', 'file_put_failed');
    });
    return `/home/${user}/arbeit/${folder}/${name}`;
  }
  // Unisolated mode (tests, single-person servers): the person's own HOME folder under the data folder.
  const dir = join(await workFolder(await unisolatedHome(mode, userId)), folder);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if ((await lstat(dir)).isSymbolicLink()) throw new ExtError('unavailable', 'file_put_failed');
  if (!(await roomFor(dir, bytes.length))) throw new ExtError('limit', 'quota');
  const file = join(dir, name);
  await writeFile(file, bytes, { mode: 0o600, flag: 'wx' }).catch(() => {
    throw new ExtError('unavailable', 'file_put_failed');
  });
  return file;
}
