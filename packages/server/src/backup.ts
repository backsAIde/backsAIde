import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CODE_RX, LANG_DIR } from './langpacks.js';
import { snapshotSqlite, SQLITE_SIDE_FILE } from './storage/sqlite.js';

/**
 * Backups of the data folder. A backup holds the files exactly as they lie on disk, so everything stays encrypted
 * with the data key; without one of the owner's access keys a backup is worthless to anybody else.
 *
 * File format (one stream, read and written piece by piece, never as a whole in memory):
 *   "BACKSAIDE-BACKUP 1\n"
 *   per file: u32 length of the header, header JSON {"p": path, "s": size}, the bytes, 32 bytes SHA-256 of the bytes
 *   at the end: u32 length, {"end": true, "n": number of files}, 32 bytes SHA-256 of everything before
 */

/** What a backup holds: everything that makes up the notes and the keys, nothing that belongs to this one machine (TLS, throttle, pairing codes). 7.5: community.sqlite (applications to join, still encrypted) too. */
export const BACKUP_INCLUDE = ['keys.json', 'operator.public.json', 'operator.bin', 'license.bin', 'settings.bin', 'mfa.bin', 'v6.json', 'directory.bin', 'notes', 'files', 'skills', 'vaults', 'mfa', 'settings', 'keyrings', LANG_DIR, 'community.sqlite'] as const;
const TOP = new Set<string>(BACKUP_INCLUDE);
/** Folders of stores (6.0 adds the vaults, the second factor and the settings of further users). */
const STORE_DIRS = new Set(['notes', 'files', 'skills', 'vaults', 'mfa', 'settings', 'keyrings', LANG_DIR]);
/** Names Windows treats as devices, whatever the extension. */
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
const MAGIC = Buffer.from('BACKSAIDE-BACKUP 1\n');
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** vaults/<id>/notes/hist/<note>/<rev>.bin is the deepest path (6.0). */
const MAX_DEPTH = 6;
const MAX_HEADER = 4096;
const MAX_FILES = 1_000_000;
/** Automatic backups kept in the backup folder unless the owner chose another number. */
export const BACKUP_KEEP = 14;
export const KEEP_MIN = 1;
export const KEEP_MAX = 60;
/** After how many days old automatic backups are offered for deletion (0: never ask). */
export const OFFER_DAYS = 7;
export const OFFER_MAX = 365;
const CONFIG_FILE = 'backup-config.json';
const DAY = 86_400_000;
/** Largest backup a new server takes (attachments up to 4 GB, skills up to 1 GB, notes and their versions). */
export const RESTORE_MAX_BYTES = 10 * 1024 ** 3;
export const BACKUP_NAME = /^backsAIde-Sicherung-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.bsa$/;
const STATUS_FILE = 'backup-status.json';

export class BackupError extends Error {
  constructor(readonly code: 'format' | 'damaged' | 'truncated' | 'too_large' | 'no_keys' | 'changed' | 'failing') {
    super(`backup ${code}`);
  }
}

export interface BackupStatus {
  /** Last automatic backup that was written and checked (ISO time). */
  lastAuto?: string;
  lastAutoFile?: string;
  /** Why the last automatic backup failed; cleared by the next good one. */
  lastAutoError?: string | null;
  /** Content of the last automatic backup, so an unchanged store does not fill the folder with copies. */
  fingerprint?: string;
  /** Last time the automatic backup looked at the store (made one or found nothing new). */
  lastCheck?: string;
  /** Last backup the owner downloaded completely (ISO time). */
  lastDownload?: string;
  /** When the owner last answered the offer to delete old backups ("later" or deleted); the next offer waits. */
  offerAnswered?: string;
}

/** The owner's choice for the automatic backups. Plain (not secret): the scheduler needs it while the server is locked. */
export interface BackupConfig {
  keep: number;
  offerDays: number;
}

const whole = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;

export async function readConfig(dataDir: string): Promise<BackupConfig> {
  let v: Record<string, unknown> = {};
  try {
    const p: unknown = JSON.parse(await readFile(join(dataDir, CONFIG_FILE), 'utf8'));
    if (typeof p === 'object' && p !== null) v = p as Record<string, unknown>;
  } catch {
    // No choice made yet: the defaults.
  }
  return { keep: whole(v.keep, KEEP_MIN, KEEP_MAX, BACKUP_KEEP), offerDays: whole(v.offerDays, 0, OFFER_MAX, OFFER_DAYS) };
}

/** Saves the choice; anything out of range is refused, not bent. */
export async function writeConfig(dataDir: string, value: unknown): Promise<BackupConfig> {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const cur = await readConfig(dataDir);
  const keep = v.keep === undefined ? cur.keep : whole(v.keep, KEEP_MIN, KEEP_MAX, -1);
  const offerDays = v.offerDays === undefined ? cur.offerDays : whole(v.offerDays, 0, OFFER_MAX, -1);
  if (keep < 0 || offerDays < 0) throw new BackupError('format');
  const next = { keep, offerDays };
  const tmp = join(dataDir, `${CONFIG_FILE}.${randomBytes(4).toString('hex')}.tmp`);
  await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
  await rename(tmp, join(dataDir, CONFIG_FILE));
  return next;
}

/** Time in the name of a backup (local time of this server), or NaN. */
function nameTime(name: string): number {
  const m = /(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})\.bsa$/.exec(name);
  if (!m) return NaN;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  return new Date(y, mo - 1, d, h, mi).getTime();
}

/** Automatic backups in the folder, oldest first. */
async function listBackups(backupDir: string): Promise<string[]> {
  return (await readdir(backupDir).catch(() => [] as string[])).filter((n) => BACKUP_NAME.test(n)).sort();
}

/** Backups older than `days`; the newest backup is never among them, whatever its age. */
async function oldBackups(backupDir: string, days: number, now: number, known?: readonly string[]): Promise<{ names: string[]; bytes: number }> {
  if (days <= 0) return { names: [], bytes: 0 };
  // 7.5.1: with `known` only the backups this server recorded (a planted file is never offered or deleted).
  const all = (await listBackups(backupDir)).filter((n) => !known || known.includes(n));
  const names = all.slice(0, -1).filter((n) => now - nameTime(n) > days * DAY);
  let bytes = 0;
  for (const n of names) bytes += (await stat(join(backupDir, n)).catch(() => null))?.size ?? 0;
  return { names, bytes };
}

/** The offer to delete old backups, if one is due: some are older than the chosen days and the last answer is that old too. */
export async function backupOffer(dataDir: string, backupDir: string | null, now = Date.now(), ledger?: BackupLedger): Promise<{ count: number; bytes: number; days: number } | null> {
  if (!backupDir) return null;
  const { offerDays } = await readConfig(dataDir);
  if (offerDays <= 0) return null;
  const s = await readStatus(dataDir);
  if (s.offerAnswered && now - Date.parse(s.offerAnswered) < offerDays * DAY) return null;
  const old = await oldBackups(backupDir, offerDays, now, ledger ? (await knownBackups(backupDir, ledger)).map((b) => b.name) : undefined);
  return old.names.length ? { count: old.names.length, bytes: old.bytes, days: offerDays } : null;
}

/**
 * The owner's answer: delete the old backups (never the newest) or ask again later. Returns how many were deleted.
 * Deleting needs the offer the owner saw (`shown`): if the days changed or more backups would go than were shown,
 * nothing is deleted. While the automatic backup fails, nothing is deleted either: the old ones may be the only good ones.
 */
export async function answerOffer(dataDir: string, backupDir: string | null, action: 'delete' | 'later', shown?: { count: number; days: number }, now = Date.now(), ledger?: BackupLedger): Promise<number> {
  if (!backupDir) return 0;
  let n = 0;
  if (action === 'delete') {
    const { offerDays } = await readConfig(dataDir);
    const old = await oldBackups(backupDir, offerDays, now, ledger ? (await knownBackups(backupDir, ledger)).map((b) => b.name) : undefined);
    if (!shown || shown.days !== offerDays || old.names.length > shown.count) throw new BackupError('changed');
    if ((await readStatus(dataDir)).lastAutoError) throw new BackupError('failing');
    for (const name of old.names) {
      // Already gone (removed at the same time) or locked (Windows): skip it, count only what was really deleted.
      if (await unlink(join(backupDir, name)).then(() => true, () => false)) {
        ledger?.forget(name);
        n++;
      }
    }
  }
  await writeStatus(dataDir, { offerAnswered: new Date(now).toISOString() });
  return n;
}

/** Keeps the newest `keep` automatic backups. */
async function prune(backupDir: string, keep: number): Promise<void> {
  const all = await listBackups(backupDir);
  for (const old of all.slice(0, Math.max(0, all.length - keep))) await unlink(join(backupDir, old)).catch(() => undefined);
}

/** A backup this server wrote into a folder, as it recorded it (7.5.1). */
export interface RecordedBackup {
  name: string;
  sha256: string;
  size: number;
}

/**
 * 7.5.1 (security review): the backups this server wrote into one folder (kept in monitor.sqlite). A file somebody else
 * put into the folder, even with a backup's name, is never taken as the newest, never restore-tested and never deleted.
 */
export interface BackupLedger {
  /** Recorded backups of the folder, any order. */
  known(): RecordedBackup[];
  record(b: RecordedBackup): void;
  forget(name: string): void;
}

/** Recorded backups that are still there as plain files of the recorded size, oldest first. */
export async function knownBackups(dir: string, ledger: BackupLedger): Promise<RecordedBackup[]> {
  const out: RecordedBackup[] = [];
  for (const b of [...ledger.known()].sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0))) {
    if (!BACKUP_NAME.test(b.name)) continue;
    const st = await lstat(join(dir, b.name)).catch(() => null);
    if (st?.isFile() && st.size === b.size) out.push(b);
  }
  return out;
}

/** Keeps the newest `keep` recorded backups; records whose file is gone are dropped; unknown files stay untouched. */
export async function pruneKnown(dir: string, keep: number, ledger: BackupLedger): Promise<void> {
  for (const b of ledger.known()) if (!(await lstat(join(dir, b.name)).catch(() => null))) ledger.forget(b.name);
  const all = await knownBackups(dir, ledger);
  for (const old of all.slice(0, Math.max(0, all.length - keep))) {
    if (await unlink(join(dir, old.name)).then(() => true, () => false)) ledger.forget(old.name);
  }
}

export async function sha256File(file: string): Promise<string> {
  const h = createHash('sha256');
  for await (const c of createReadStream(file)) h.update(c as Buffer);
  return h.digest('hex');
}

/** A temporary file in `dir` with a random name (created exclusively, so a planted link is never followed). */
export function tmpBeside(dir: string, base: string): string {
  return join(dir, `.${base}.${randomBytes(8).toString('hex')}.tmp`);
}

/** The final name must be free or a plain file: a link or a folder planted there is refused (never replaced or followed). */
export async function assertPlainTarget(file: string): Promise<void> {
  const st = await lstat(file).catch(() => null);
  if (st && (st.isSymbolicLink() || !st.isFile())) throw Object.assign(new Error('backup target is not a plain file'), { code: 'unsafe_target' });
}

interface Entry {
  rel: string;
  abs: string;
  size: number;
  mtimeMs: number;
}

/** Runs a function while no store writes; see Service.withWritesPaused. */
export type Pause = <T>(fn: () => Promise<T>) => Promise<T>;

/** A path inside a backup that may be written on restore: only the known top names, plain segments, never "..". */
export function validBackupPath(rel: string): boolean {
  const parts = rel.split('/');
  const top = parts[0] ?? '';
  if (parts.length > MAX_DEPTH || !TOP.has(top)) return false;
  // keys.json and the other single files sit only at the top; the three stores only hold entries below their folder.
  if (STORE_DIRS.has(top) ? parts.length < 2 : parts.length !== 1) return false;
  // 7.4.5 (security review): the language files, `languages/<code>.json` only (the server checks them again on reading).
  if (top === LANG_DIR && (parts.length !== 2 || !/\.json$/.test(parts[1] ?? '') || !CODE_RX.test((parts[1] ?? '').slice(0, -5)))) return false;
  // 7.5.0: the journal files of a SQLite file never belong in a backup (it holds a consistent copy of the file itself).
  return parts.every((p) => SEGMENT.test(p) && !p.endsWith('.tmp') && !p.endsWith('.') && !WINDOWS_DEVICE.test(p) && !SQLITE_SIDE_FILE.test(p));
}

/**
 * Freezes the current state: while the stores hold their writes, every file is hard-linked (or copied, where links
 * are not possible) into a private folder. Stores replace files by renaming, so a link keeps the old content even when
 * a write follows a moment later. The writes wait only for the linking, not for the whole backup.
 */
async function snapshot(dataDir: string, pause: Pause): Promise<{ dir: string; entries: Entry[] }> {
  const dir = join(dataDir, `.backup-snap-${randomBytes(6).toString('hex')}`);
  await mkdir(dir, { mode: 0o700 });
  try {
    const entries = await pause(async () => {
      const out: Entry[] = [];
      for (const top of BACKUP_INCLUDE) await collect(dataDir, top, dir, out, 1);
      return out;
    });
    return { dir, entries };
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}

async function collect(dataDir: string, rel: string, snapDir: string, out: Entry[], depth: number): Promise<void> {
  const src = join(dataDir, ...rel.split('/'));
  // lstat: a link in the data folder is never followed into the backup.
  const st = await lstat(src).catch(() => null);
  if (!st || st.isSymbolicLink()) return;
  if (st.isDirectory()) {
    if (depth >= MAX_DEPTH) return;
    for (const name of (await readdir(src)).sort()) if (SEGMENT.test(name) && !name.endsWith('.tmp')) await collect(dataDir, `${rel}/${name}`, snapDir, out, depth + 1);
    return;
  }
  if (!st.isFile() || !validBackupPath(rel)) return;
  const dst = join(snapDir, ...rel.split('/'));
  await mkdir(dirname(dst), { recursive: true, mode: 0o700 });
  if (rel.endsWith('.sqlite')) {
    // 7.5.0: SQLite writes in place and keeps its newest changes in the -wal, so a link would change with it: a
    // consistent copy instead. Its time for the fingerprint is the later one of file and -wal (a change touches the -wal).
    await snapshotSqlite(src, dst);
    const wal = await lstat(`${src}-wal`).catch(() => null);
    out.push({ rel, abs: dst, size: (await stat(dst)).size, mtimeMs: Math.max(st.mtimeMs, wal?.mtimeMs ?? 0) });
    return;
  }
  try {
    await link(src, dst);
  } catch {
    await copyFile(src, dst);
  }
  out.push({ rel, abs: dst, size: st.size, mtimeMs: st.mtimeMs });
}

/** Removes snapshot folders left behind by a crash. */
export async function cleanLeftovers(dataDir: string): Promise<void> {
  for (const n of await readdir(dataDir).catch(() => [] as string[])) {
    if (n.startsWith('.backup-snap-') || n.startsWith('.restore-')) await rm(join(dataDir, n), { recursive: true, force: true }).catch(() => undefined);
  }
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

/** Writes with back pressure, so a slow network never makes the server hold the whole store in memory. */
async function put(out: Writable, buf: Buffer, whole: ReturnType<typeof createHash>): Promise<void> {
  whole.update(buf);
  if (out.destroyed) throw new Error('backup target closed');
  if (!out.write(buf)) {
    await new Promise<void>((resolve, reject) => {
      const done = (): void => {
        out.off('drain', done);
        out.off('close', closed);
        resolve();
      };
      const closed = (): void => {
        out.off('drain', done);
        reject(new Error('backup target closed'));
      };
      out.once('drain', done);
      out.once('close', closed);
    });
  }
}

async function writeArchive(entries: Entry[], out: Writable): Promise<void> {
  const whole = createHash('sha256');
  await put(out, MAGIC, whole);
  for (const e of entries) {
    const head = Buffer.from(JSON.stringify({ p: e.rel, s: e.size }));
    await put(out, Buffer.concat([u32(head.length), head]), whole);
    const h = createHash('sha256');
    let n = 0;
    for await (const chunk of createReadStream(e.abs)) {
      const c = chunk as Buffer;
      n += c.length;
      if (n > e.size) throw new Error(`file changed during backup: ${e.rel}`);
      h.update(c);
      await put(out, c, whole);
    }
    if (n !== e.size) throw new Error(`file changed during backup: ${e.rel}`);
    await put(out, h.digest(), whole);
  }
  const end = Buffer.from(JSON.stringify({ end: true, n: entries.length }));
  await put(out, Buffer.concat([u32(end.length), end]), whole);
  const sum = whole.digest();
  await put(out, sum, createHash('sha256'));
}

/** Reads the backup stream piece by piece and hashes everything it hands out. */
class Reader {
  private buf: Buffer = Buffer.alloc(0);
  private readonly it: AsyncIterator<unknown>;
  private total = 0;
  readonly whole = createHash('sha256');

  constructor(
    src: AsyncIterable<unknown>,
    private readonly max: number,
  ) {
    this.it = src[Symbol.asyncIterator]();
  }

  private async fill(): Promise<boolean> {
    const r = await this.it.next();
    if (r.done) return false;
    const c = Buffer.isBuffer(r.value) ? r.value : Buffer.from(r.value as Uint8Array);
    this.total += c.length;
    if (this.total > this.max) throw new BackupError('too_large');
    this.buf = this.buf.length ? Buffer.concat([this.buf, c]) : c;
    return true;
  }

  async exact(n: number, hashed = true): Promise<Buffer> {
    while (this.buf.length < n) if (!(await this.fill())) throw new BackupError('truncated');
    const out = Buffer.from(this.buf.subarray(0, n));
    this.buf = this.buf.subarray(n);
    if (hashed) this.whole.update(out);
    return out;
  }

  async *chunks(n: number): AsyncGenerator<Buffer> {
    let left = n;
    while (left > 0) {
      if (!this.buf.length && !(await this.fill())) throw new BackupError('truncated');
      const take = this.buf.subarray(0, Math.min(left, this.buf.length));
      this.buf = this.buf.subarray(take.length);
      left -= take.length;
      this.whole.update(take);
      yield take;
    }
  }

  async atEnd(): Promise<boolean> {
    return this.buf.length === 0 && !(await this.fill());
  }
}

/**
 * Reads a backup and checks every file against its checksum and the whole file against the final one.
 * With a target folder the files are written there (owner only); without one the backup is only checked.
 * Returns the paths it holds.
 */
export async function readArchive(src: AsyncIterable<unknown>, target: string | null, max = RESTORE_MAX_BYTES, afterFile?: (path: string) => Promise<void>): Promise<string[]> {
  const r = new Reader(src, max);
  // Anything that does not start like a backup (also a file shorter than the start) is simply not one.
  const magic = await r.exact(MAGIC.length).catch((e: unknown) => {
    if (e instanceof BackupError && e.code === 'truncated') throw new BackupError('format');
    throw e;
  });
  if (!magic.equals(MAGIC)) throw new BackupError('format');
  const seen = new Set<string>();
  for (;;) {
    const len = (await r.exact(4)).readUInt32BE();
    if (len === 0 || len > MAX_HEADER) throw new BackupError('format');
    const raw = await r.exact(len);
    let head: unknown;
    try {
      head = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BackupError('format');
    }
    if (typeof head !== 'object' || head === null) throw new BackupError('format');
    const h = head as Record<string, unknown>;
    if (h.end === true) {
      if (h.n !== seen.size) throw new BackupError('damaged');
      const expected = r.whole.digest();
      if (!(await r.exact(32, false)).equals(expected)) throw new BackupError('damaged');
      if (!(await r.atEnd())) throw new BackupError('format');
      return [...seen];
    }
    const p = h.p;
    const size = h.s;
    if (typeof p !== 'string' || !validBackupPath(p) || seen.has(p.toLowerCase()) || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) throw new BackupError('format');
    if (seen.size >= MAX_FILES) throw new BackupError('too_large');
    seen.add(p.toLowerCase());
    const fileHash = createHash('sha256');
    const hashed = (async function* (): AsyncGenerator<Buffer> {
      for await (const c of r.chunks(size)) {
        fileHash.update(c);
        yield c;
      }
    })();
    if (target) {
      const dst = join(target, ...p.split('/'));
      await mkdir(dirname(dst), { recursive: true, mode: 0o700 });
      await pipeline(Readable.from(hashed), createWriteStream(dst, { mode: 0o600, flags: 'wx' }));
    } else {
      for await (const _ of hashed) void _;
    }
    if (!(await r.exact(32)).equals(fileHash.digest())) throw new BackupError('damaged');
    // keys.json comes first: the caller can check the key there and stop before gigabytes are written.
    if (afterFile) await afterFile(p);
  }
}

/** A fingerprint of the state (paths, sizes, times), so an automatic backup is skipped when nothing changed. */
function fingerprint(entries: Entry[]): string {
  const h = createHash('sha256');
  for (const e of entries) h.update(`${e.rel}\0${e.size}\0${Math.trunc(e.mtimeMs)}\n`);
  return h.digest('hex');
}

export async function readStatus(dataDir: string): Promise<BackupStatus> {
  try {
    const v: unknown = JSON.parse(await readFile(join(dataDir, STATUS_FILE), 'utf8'));
    return typeof v === 'object' && v !== null ? (v as BackupStatus) : {};
  } catch {
    return {};
  }
}

async function writeStatus(dataDir: string, patch: Partial<BackupStatus>): Promise<void> {
  const next = { ...(await readStatus(dataDir)), ...patch };
  const tmp = join(dataDir, `${STATUS_FILE}.${randomBytes(4).toString('hex')}.tmp`);
  await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
  await rename(tmp, join(dataDir, STATUS_FILE));
}

function stamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}`;
}

/** File name the browser offers for a downloaded backup. */
export function backupFileName(d = new Date()): string {
  return `backsAIde-Sicherung-${stamp(d)}.bsa`;
}

/** Streams a backup to a download. Only a download that reached its end counts as the owner's last backup. */
let downloading = false;

/** True while a download runs: a second one waits, so copies (where hard links do not work) never pile up. */
export function backupBusy(): boolean {
  return downloading;
}

/** Writes a backup into a file and reads it back to check it (the 6.0 migration makes one before it changes anything). */
export async function writeBackupFile(dataDir: string, pause: Pause, target: string): Promise<void> {
  const snap = await snapshot(dataDir, pause);
  const tmp = tmpBeside(dirname(target), basename(target));
  try {
    await mkdir(dirname(target), { recursive: true });
    const out = createWriteStream(tmp, { mode: 0o600, flags: 'wx' });
    await writeArchive(snap.entries, out);
    await new Promise<void>((resolve, reject) => {
      out.once('error', reject);
      out.end(() => resolve());
    });
    await readArchive(createReadStream(tmp), null);
    await assertPlainTarget(target);
    await rename(tmp, target);
  } finally {
    await rm(snap.dir, { recursive: true, force: true });
    await rm(tmp, { force: true });
  }
}

export async function streamBackup(dataDir: string, pause: Pause, out: Writable): Promise<void> {
  downloading = true;
  let snap: Awaited<ReturnType<typeof snapshot>>;
  try {
    snap = await snapshot(dataDir, pause);
  } catch (e) {
    downloading = false;
    throw e;
  }
  try {
    await writeArchive(snap.entries, out);
    await new Promise<void>((resolve, reject) => {
      out.once('error', reject);
      out.end(() => resolve());
    });
    await writeStatus(dataDir, { lastDownload: new Date().toISOString() });
  } finally {
    downloading = false;
    await rm(snap.dir, { recursive: true, force: true });
  }
}

/**
 * One automatic backup into `backupDir`: written to a temporary file, flushed to the disk, read back and checked,
 * only then given its real name. The newest backups stay (as many as the owner chose, BACKUP_KEEP by default).
 * Nothing is made when nothing changed. With a `ledger` (7.5.1) the backup is recorded (name, SHA-256, size) and only
 * recorded backups count and are deleted. The temporary file has a random name and is created exclusively.
 */
export async function automaticBackup(dataDir: string, backupDir: string, pause: Pause, now = new Date(), ledger?: BackupLedger): Promise<'made' | 'unchanged'> {
  const status = await readStatus(dataDir);
  const { keep } = await readConfig(dataDir);
  const snap = await snapshot(dataDir, pause);
  const name = backupFileName(now);
  const tmp = tmpBeside(backupDir, name);
  const pruneAll = (): Promise<void> => (ledger ? pruneKnown(backupDir, keep, ledger) : prune(backupDir, keep));
  try {
    const fp = fingerprint(snap.entries);
    const last = status.lastAutoFile ? await stat(join(backupDir, status.lastAutoFile)).catch(() => null) : null;
    // With a ledger the last backup must be a recorded one; otherwise a new one is written (and recorded).
    const lastKnown = !ledger || (await knownBackups(backupDir, ledger)).some((b) => b.name === status.lastAutoFile);
    if (status.fingerprint === fp && last && lastKnown && !status.lastAutoError) {
      // A smaller number chosen by the owner also takes effect when nothing new was written.
      await pruneAll();
      await writeStatus(dataDir, { lastCheck: now.toISOString() });
      return 'unchanged';
    }
    await mkdir(backupDir, { recursive: true, mode: 0o700 });
    const ws = createWriteStream(tmp, { mode: 0o600, flags: 'wx' });
    const closed = new Promise<void>((resolve, reject) => {
      ws.once('close', resolve);
      ws.once('error', reject);
    });
    try {
      await writeArchive(snap.entries, ws);
    } finally {
      ws.end();
    }
    await closed;
    const fh = await open(tmp, 'r+');
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
    await readArchive(createReadStream(tmp), null, Number.MAX_SAFE_INTEGER);
    const sum = ledger ? await sha256File(tmp) : '';
    const size = (await stat(tmp)).size;
    await assertPlainTarget(join(backupDir, name));
    await rename(tmp, join(backupDir, name));
    ledger?.record({ name, sha256: sum, size });
    await pruneAll();
    await writeStatus(dataDir, { lastAuto: now.toISOString(), lastCheck: now.toISOString(), lastAutoFile: name, lastAutoError: null, fingerprint: fp });
    return 'made';
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    // Only the kind of error (for example ENOSPC), never paths: the status goes to the browser.
    await writeStatus(dataDir, { lastAutoError: (e as NodeJS.ErrnoException).code ?? 'failed' }).catch(() => undefined);
    throw e;
  } finally {
    await rm(snap.dir, { recursive: true, force: true });
  }
}

const HOUR = 3600_000;

/** Checks every hour and makes a backup when the last good one is older than a day (or failed). */
export function scheduleBackups(dataDir: string, backupDir: string, pause: Pause, log: (msg: string) => void): () => void {
  let busy = false;
  const tick = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      const s = await readStatus(dataDir);
      const since = s.lastCheck ?? s.lastAuto;
      const due = !since || s.lastAutoError || Date.now() - Date.parse(since) > 23 * HOUR;
      if (!due) return;
      const r = await automaticBackup(dataDir, backupDir, pause);
      if (r === 'made') log('backup written and checked');
    } catch (e) {
      log(`backup failed: ${e instanceof Error ? e.message : 'unknown'}`);
    } finally {
      busy = false;
    }
  };
  const first = setTimeout(() => void tick(), 5 * 60_000);
  const every = setInterval(() => void tick(), HOUR);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
