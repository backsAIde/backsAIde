import { randomBytes } from 'node:crypto';
import { readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join, posix, win32 } from 'node:path';

/**
 * 7.5.0: where the automatic backups go. The first folder (BSA_BACKUP_DIR) and an optional second place (a USB stick
 * or a network share, BSA_BACKUP_DIR2) are either fixed by the server's environment (shown read-only) or chosen by the
 * owner in the Verwaltung and kept in `backup-targets.json` in the data folder.
 *
 * The file is plain (mode 0600), not encrypted: the scheduler needs it while the server is locked (no key in memory),
 * like `backup-config.json`. It holds two folder paths and nothing else; a backup never contains it (it belongs to this
 * machine).
 */

export const TARGETS_FILE = 'backup-targets.json';
const MAX_PATH = 1024;

export interface Targets {
  primary: string | null;
  second: string | null;
}

export type TargetErrorCode = 'invalid' | 'not_absolute' | 'missing' | 'not_dir' | 'not_writable' | 'inside_data' | 'inside_backup' | 'same';

export class TargetError extends Error {
  constructor(readonly code: TargetErrorCode) {
    super(`backup target ${code}`);
  }
}

export async function readTargets(dataDir: string): Promise<Targets> {
  try {
    const v: unknown = JSON.parse(await readFile(join(dataDir, TARGETS_FILE), 'utf8'));
    const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
    const s = (x: unknown): string | null => (typeof x === 'string' && x.length > 0 && x.length <= MAX_PATH ? x : null);
    return { primary: s(o.primary), second: s(o.second) };
  } catch {
    return { primary: null, second: null };
  }
}

export async function writeTargets(dataDir: string, t: Targets): Promise<void> {
  const tmp = join(dataDir, `${TARGETS_FILE}.${randomBytes(4).toString('hex')}.tmp`);
  await writeFile(tmp, JSON.stringify(t), { mode: 0o600 });
  await rename(tmp, join(dataDir, TARGETS_FILE));
}

/**
 * Is the path written as a full path of this platform? On Windows a drive letter (`E:\Sicherung`) or a network share
 * (`\\nas\backup`); a path rooted without a drive (`\Sicherung`) depends on the current drive and is refused.
 */
export function absoluteFor(path: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') return /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\/?*:]+[\\/][^\\/]+/.test(path);
  return posix.isAbsolute(path);
}

/** Is `child` the folder `parent` or inside it? */
function within(parent: string, child: string, platform: NodeJS.Platform): boolean {
  const p = platform === 'win32' ? win32 : posix;
  const a = platform === 'win32' ? parent.toLowerCase() : parent;
  const b = platform === 'win32' ? child.toLowerCase() : child;
  const rel = p.relative(a, b);
  return rel === '' || (!rel.startsWith('..') && !p.isAbsolute(rel));
}

const real = async (p: string): Promise<string> => realpath(p).catch(() => p);

/**
 * Checks a folder chosen as a backup place and returns its real path: a full path, an existing folder this server may
 * write to, not the data folder or inside it, not the other backup folder or inside it (nor the other one inside it).
 */
export async function validateTarget(path: unknown, opts: { dataDir: string; other: string | null; platform?: NodeJS.Platform }): Promise<string> {
  const platform = opts.platform ?? process.platform;
  if (typeof path !== 'string' || path.length === 0 || path.length > MAX_PATH || /[\0\r\n]/.test(path)) throw new TargetError('invalid');
  const trimmed = path.trim();
  if (!absoluteFor(trimmed, platform)) throw new TargetError('not_absolute');
  const st = await stat(trimmed).catch(() => null);
  if (!st) throw new TargetError('missing');
  if (!st.isDirectory()) throw new TargetError('not_dir');
  const dir = await real(trimmed);
  if (within(await real(opts.dataDir), dir, platform)) throw new TargetError('inside_data');
  if (opts.other) {
    const other = await real(opts.other);
    if (within(other, dir, platform) && within(dir, other, platform)) throw new TargetError('same');
    if (within(other, dir, platform) || within(dir, other, platform)) throw new TargetError('inside_backup');
  }
  const probe = join(dir, `.bsa-write-test-${randomBytes(4).toString('hex')}`);
  try {
    await writeFile(probe, 'ok', { flag: 'wx', mode: 0o600 });
  } catch {
    throw new TargetError('not_writable');
  }
  await unlink(probe).catch(() => undefined);
  return dir;
}

