import { createHash, randomBytes, timingSafeEqual, X509Certificate } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, rename, rm, stat, statfs } from 'node:fs/promises';
import { freemem, totalmem } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { assertPlainTarget, automaticBackup, BackupError, knownBackups, pruneKnown, readArchive, readConfig, readStatus, sha256File, tmpBeside, type BackupLedger, type Pause, type RecordedBackup } from '../backup.js';
import { Keystore } from '../crypto/keystore.js';
import { LAYOUT_FILE } from '../app/migrate.js';
import { loadSqlite, NewerSqliteError, SQLITE_APP_ID, type SqliteLoader } from '../storage/sqlite.js';
import { Directory } from '../users/directory.js';
import { MonitorDb, MONITOR_FILE, SEV, type BackupPlace, type BackupRow, type CheckState } from './monitor-db.js';
import { readTargets, TargetError, validateTarget, writeTargets, type Targets } from './targets.js';
import { Lebenszeichen, type LzResolve, type LzSend } from './lebenszeichen.js';
import { compareVersions } from '../update/update.js';
import { VERSION } from '../version.generated.js';
import { CtWatch } from './ct.js';
import { probeWakeWindows } from '../wake.js';
import { ownDomain, piPower, probeClock, probeDomain, probePi, probeWritable, type DomainProbe, type PiProbe } from './probes.js';

/**
 * 7.5.0 (plan item 13): the backup centre, the second backup place, the self-monitoring and the status address.
 *
 * - Backups: the same checked automatic backup as before (`backup.ts`: snapshot while writes are paused, written to a
 *   temporary file, flushed, read back and checked, then renamed, the newest `keep` kept). "Jetzt sichern" runs exactly
 *   that path; one run at a time, a manual one at most every two minutes.
 * - Second place: after a backup was written and checked it is copied there (temporary name, flushed, the copy read
 *   back and its SHA-256 compared with the original, then renamed), with the same number kept. A failure there is a
 *   warning and never stops the first backup.
 * - Restore test: the newest backup is unpacked into an empty folder `.restore-test-*` (checksums of every file and of
 *   the whole), then checked: the key file parses, every SQLite file passes `integrity_check`, every encrypted file
 *   has at least the size of its envelope, and (while the server is open) the user directory of the backup opens with
 *   the server's key. The folder is deleted afterwards (a crash leaves it to `cleanLeftovers`). The live data is only
 *   read by the backup itself, never by the test.
 * - Checks every 10 minutes and at the start, kept 30 days in `monitor.sqlite` (numbers and states only).
 * - Status address: a random token, stored only as its SHA-256; off until an admin makes one.
 * - 7.5.1 (security review): only backups this server wrote count (recorded with name, SHA-256 and size in
 *   monitor.sqlite, `BackupLedger`): the newest, the restore test (which also compares the SHA-256 while reading) and
 *   deleting old ones never use a file somebody else put into a backup folder, and such a file is never deleted. The
 *   temporary files have random names and are created exclusively; a link planted at the final name is refused.
 *   Without a usable monitor.sqlite nothing is recorded: then no backup counts and nothing is deleted.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
export const CHECK_EVERY = 10 * MIN;
export const MANUAL_GAP = 2 * MIN;
/** A backup older than this is critical. */
export const BACKUP_MAX_AGE = 26 * HOUR;
/** Size of the smallest encrypted file: iv (12) and tag (16) of the envelope. */
const ENVELOPE_MIN = 28;

// 7.6.0: domain, clock, pi and writable (owner, 24.11.2026).
// 8.5.0: ct (a certificate for the own domain that this server never showed: a possible redirect).
// 8.5.0: wake (may a magic packet wake this server from standby; Windows only).
export type CheckName = 'backup' | 'second' | 'disk' | 'memory' | 'tls' | 'rechner' | 'signins' | 'restarts' | 'restore' | 'domain' | 'clock' | 'pi' | 'writable' | 'systemteile' | 'ct' | 'wake';
export const CHECK_NAMES: readonly CheckName[] = ['backup', 'second', 'disk', 'memory', 'tls', 'rechner', 'signins', 'restarts', 'restore', 'domain', 'clock', 'pi', 'writable', 'systemteile', 'ct', 'wake'];

/**
 * 8.3.0: the system parts of the Agenten-Cockpit (root helper, launcher, port filter) are never installed by the server
 * itself (a stolen signing key alone must not give root). After an update the admin installs them with
 * `sudo backsaide-systemteile`; this check says when that is due. Off where there is no Linux cockpit. Paths can be
 * replaced for tests.
 */
export async function systemteileCheck(current: string, paths = { helper: '/usr/local/libexec/backsaide-term', version: '/usr/local/lib/backsaide2/cockpit-version', command: '/usr/local/sbin/backsaide-systemteile' }): Promise<Check> {
  if (process.platform !== 'linux' && paths.helper.startsWith('/usr/')) return { name: 'systemteile', state: 'off', value: null };
  const exists = (f: string): Promise<boolean> => stat(f).then(() => true, () => false);
  if (!(await exists(paths.helper))) return { name: 'systemteile', state: 'off', value: null };
  const have = (await readFile(paths.version, 'utf8').catch(() => '')).trim();
  if (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(have) && compareVersions(have, current) >= 0) return { name: 'systemteile', state: 'green', value: null };
  return { name: 'systemteile', state: 'yellow', value: null, why: (await exists(paths.command)) ? 'update' : 'installer' };
}

export interface Check {
  name: CheckName;
  state: CheckState;
  /** A number that explains the state (hours, percent, days, a count); null when there is none. */
  value: number | null;
  /** A short reason code (no path, no name): e.g. no_target, failed, ENOSPC, unreachable. */
  why?: string;
}

export type Overall = 'ok' | 'warning' | 'critical';

export interface RestoreTest {
  at: number;
  result: 'ok' | 'failed';
  error: string | null;
  files: number;
  bytes: number;
  sqlite: number;
  /**
   * `old-key`: opened with the master key in use before a rotation (8.2.1). `other-key`: made with a master key this
   * server no longer keeps (before a rotation); the files themselves were checked, restoring works with a key of then.
   */
  directory: 'ok' | 'old-key' | 'other-key' | 'skipped' | 'failed';
  ms: number;
}

export class ZustandError extends Error {
  constructor(readonly code: 'no_target' | 'busy' | 'rate' | 'from_env' | 'no_backup' | 'no_space') {
    super(`zustand ${code}`);
  }
}

export interface ZustandOptions {
  dataDir: string;
  /** BSA_BACKUP_DIR / BSA_BACKUP_DIR2: fixed by the environment, shown read-only. */
  envPrimary: string | null;
  envSecond: string | null;
  pause: Pause;
  /** The master key while the server is open (restore test of the directory), else null. */
  masterKey(): Buffer | null;
  /** 8.2.1: master keys used before rotations (to check older backups), newest first. */
  oldMasterKeys?(): Buffer[];
  /** Wrong keys of the last 24 hours (throttle). */
  failedSignIns(): number;
  /** Is a Rechner-Agent of the owner connected? null when this cannot be known (locked). */
  ownerRechner(): boolean | null;
  now?: () => number;
  disk?: (dir: string) => Promise<{ free: number; total: number } | null>;
  memory?: () => { free: number; total: number };
  load?: SqliteLoader;
  platform?: NodeJS.Platform;
  /** 8.3.0: the check of the cockpit's system parts (tests replace it). */
  systemteile?: () => Promise<Check>;
  /** 7.6.0: the measurements of the new checks (tests replace them). */
  probes?: {
    domain?: () => Promise<DomainProbe>;
    clock?: () => Promise<boolean | null>;
    pi?: () => Promise<PiProbe>;
    writable?: () => Promise<boolean | 'unknown'>;
    /** 8.5.0: the own domain for the CT check (tests). */
    ctDomain?: () => Promise<string | null>;
    /** 8.5.0: may a magic packet wake this computer (tests). */
    wake?: () => Promise<boolean | null>;
  };
  /** 8.5.0: the Certificate Transparency watch (tests give one with their own list). Off with BSA_CT_CHECK=0. */
  ct?: CtWatch | null;
  /** 8.5.0: the certificates this server or its proxy serves, from files (security review 8.5.0, finding 2). */
  ownCerts?: () => Promise<{ serial: string }[]>;
  /** 8.3.0: requests and name lookups of the heartbeat (tests replace them). */
  lebenszeichen?: { send?: LzSend; resolve?: LzResolve };
}

const errCode = (e: unknown): string => {
  if (e instanceof BackupError) return e.code;
  if (e instanceof ZustandError) return e.code;
  const c = (e as NodeJS.ErrnoException | null)?.code;
  return typeof c === 'string' && /^[A-Za-z_0-9]{2,30}$/.test(c) ? c : 'failed';
};

async function realDisk(dir: string): Promise<{ free: number; total: number } | null> {
  try {
    const st = await statfs(dir);
    return { free: st.bavail * st.bsize, total: st.blocks * st.bsize };
  } catch {
    return null;
  }
}

const sha256Of = sha256File;
/** The second folder's identity in monitor.sqlite: a hash, never the path itself. */
const pathHash = (p: string): string => createHash('sha256').update(`bsa-second:${p}`).digest('hex');

async function walk(dir: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(dir, r)));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

export const overallOf = (checks: Check[]): Overall => {
  const worst = Math.max(0, ...checks.map((c) => SEV[c.state]));
  return worst >= SEV.red ? 'critical' : worst >= SEV.yellow ? 'warning' : 'ok';
};

export class Zustand {
  private db: MonitorDb | null = null;
  private targets: Targets = { primary: null, second: null };
  private loaded: Promise<void> | null = null;
  private running: 'backup' | 'test' | null = null;
  private lastManual = 0;
  private certFile: string | null = null;
  /** 7.6.0: when this centre was made (the domain check waits a few minutes after the start). */
  private readonly created = Date.now();
  private last: { at: number; checks: Check[] } | null = null;
  private timers: NodeJS.Timeout[] = [];
  private log: (m: string) => void = () => undefined;
  private readonly now: () => number;
  /** Why monitor.sqlite is not used (7.5.1): the file of a newer version is left alone. */
  private historyOff: 'newer_schema' | null = null;

  /** 8.3.0: heartbeat and alerts to an outside monitoring service (off by default, lebenszeichen.ts). */
  readonly lebenszeichen: Lebenszeichen;
  private onExit: ((code: number) => void) | null = null;

  /** 8.5.0: see ct.ts. */
  readonly ct: CtWatch | null;
  /** 8.5.0: the last answer of the wake check. */
  private wakeSeen: { at: number; v: boolean | null } | null = null;

  constructor(private readonly o: ZustandOptions) {
    this.now = o.now ?? Date.now;
    this.ct = o.ct !== undefined ? o.ct : process.env.BSA_CT_CHECK === '0' ? null : new CtWatch(o.dataDir);
    this.lebenszeichen = new Lebenszeichen({ dataDir: o.dataDir, now: this.now, kv: () => this.db, ...(o.lebenszeichen ?? {}) });
  }

  /** Loads the chosen folders and opens monitor.sqlite (once). */
  ready(): Promise<void> {
    this.loaded ??= (async () => {
      this.targets = await readTargets(this.o.dataDir);
      // Without its history file the backups and checks still run (nothing is kept then).
      this.db = await MonitorDb.open(join(this.o.dataDir, MONITOR_FILE), this.o.load ?? loadSqlite).catch((e: unknown) => {
        if (e instanceof NewerSqliteError) {
          this.historyOff = 'newer_schema';
          console.error(`backsAIde: ${MONITOR_FILE} was written by a newer version (schema ${e.version}, this version knows ${e.known}); it is kept as it is. History, backup records (no backup counts, none is deleted) and the status address stay off until that version runs again.`);
        } else this.log(`monitor.sqlite not usable: ${errCode(e)}`);
        return null;
      });
    })();
    return this.loaded;
  }

  /** At the server start: counts the start, checks at once, then every 10 minutes; the backup is due-checked every hour. */
  async start(opts: { certFile?: string | null; log?: (m: string) => void } = {}): Promise<void> {
    this.certFile = opts.certFile ?? null;
    if (opts.log) this.log = opts.log;
    await this.ready();
    this.db?.addEvent(this.now(), 'start');
    // 8.3.0: `running` is set while the server runs and cleared on a clean end (stop, or exit code 0). Still set at the
    // next start: the server ended unexpectedly (crash, power cut, killed).
    const unclean = this.db?.get('running') === '1';
    this.db?.set('running', '1');
    if (this.onExit) process.off('exit', this.onExit);
    this.onExit = (code) => {
      if (code === 0) this.db?.set('running', null);
    };
    process.on('exit', this.onExit);
    await this.runChecks().catch(() => undefined);
    await this.lebenszeichen.ready();
    // Heartbeat now and every 5 minutes (also while locked); after the first one the unexpected end, if any.
    this.lebenszeichen.start(unclean ? () => this.lebenszeichen.alarm('crash', 'backsAIde: Neustart nach unerwartetem Ende') : undefined);
    const every = (ms: number, fn: () => Promise<unknown>): void => {
      const t = setInterval(() => void fn().catch(() => undefined), ms);
      t.unref();
      this.timers.push(t);
    };
    every(CHECK_EVERY, () => this.runChecks());
    every(HOUR, () => this.backupIfDue());
    const first = setTimeout(() => void this.backupIfDue().catch(() => undefined), 5 * MIN);
    first.unref();
    this.timers.push(first);
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.lebenszeichen.stop();
    if (this.onExit) process.off('exit', this.onExit);
    this.onExit = null;
    // A clean end (8.3.0): the next start is not reported as unexpected.
    this.db?.set('running', null);
    this.db?.close();
    this.db = null;
    this.loaded = null;
  }

  /** The folder the owner chose (not the environment's); Service.backupDir falls back to it. */
  get configuredPrimary(): string | null {
    return this.targets.primary;
  }

  get primaryDir(): string | null {
    return this.o.envPrimary ?? this.targets.primary;
  }

  get secondDir(): string | null {
    return this.o.envSecond ?? this.targets.second;
  }

  /**
   * The record of the backups this server wrote into a place. Without monitor.sqlite it knows nothing and records
   * nothing: no backup counts and nothing is deleted (never an unknown file).
   */
  private ledger(place: BackupPlace): BackupLedger {
    return {
      known: () => this.db?.files(place) ?? [],
      record: (b) => this.db?.recordFile(place, b, this.now()),
      forget: (name) => this.db?.forgetFile(place, name),
    };
  }

  /** The ledger of the first folder (the offer to delete old backups uses it too). */
  async primaryLedger(): Promise<BackupLedger> {
    await this.ready();
    return this.ledger('primary');
  }

  get busy(): 'backup' | 'test' | null {
    return this.running;
  }

  /** The owner sets or clears a folder; one fixed by the environment cannot be changed here. */
  async setTargets(patch: { primary?: unknown; second?: unknown }): Promise<Targets> {
    await this.ready();
    const next: Targets = { ...this.targets };
    for (const which of ['primary', 'second'] as const) {
      const v = patch[which];
      if (v === undefined) continue;
      if ((which === 'primary' ? this.o.envPrimary : this.o.envSecond) !== null) throw new ZustandError('from_env');
      if (v === null || v === '') {
        next[which] = null;
        continue;
      }
      const other = which === 'primary' ? (this.o.envSecond ?? next.second) : (this.o.envPrimary ?? next.primary);
      next[which] = await validateTarget(v, { dataDir: this.o.dataDir, other, ...(this.o.platform ? { platform: this.o.platform } : {}) });
    }
    // Both changed in one call: checked against each other too.
    if (next.primary && next.second && patch.primary !== undefined && patch.second !== undefined) {
      await validateTarget(next.second, { dataDir: this.o.dataDir, other: next.primary, ...(this.o.platform ? { platform: this.o.platform } : {}) });
    }
    await writeTargets(this.o.dataDir, next);
    this.targets = next;
    // The checks run again at once; the answer waits for them at most 2 s (a gone network folder can take a while).
    const checks = this.runChecks().catch(() => undefined);
    await Promise.race([checks, new Promise((r) => setTimeout(r, 2000).unref())]);
    return next;
  }

  // ---- backups ----

  private async backupIfDue(): Promise<void> {
    if (this.running || !this.primaryDir) return;
    const s = await readStatus(this.o.dataDir);
    const since = s.lastCheck ?? s.lastAuto;
    if (since && !s.lastAutoError && this.now() - Date.parse(since) <= 23 * HOUR) return;
    const r = await this.runBackup('auto').catch(() => null);
    if (r?.result === 'made') this.log('backup written and checked');
    else if (r?.result === 'failed') this.log(`backup failed: ${r.error ?? 'unknown'}`);
  }

  /**
   * "Jetzt sichern": the same path as the automatic backup, one at a time, at most every two minutes. Refusals come at
   * once; the backup itself runs on (`done`), the page asks for the state.
   */
  async startBackupNow(): Promise<{ done: Promise<BackupRow> }> {
    await this.ready();
    if (!this.primaryDir) throw new ZustandError('no_target');
    if (this.running) throw new ZustandError('busy');
    if (this.now() - this.lastManual < MANUAL_GAP) throw new ZustandError('rate');
    this.lastManual = this.now();
    return { done: this.runBackup('manual') };
  }

  /**
   * 8.3.0: a fresh backup right before an automatic update (legal review 8.3.0: the way back after three failed starts
   * restores the program only). False when there is no backup folder, a backup runs already, or it failed: then the
   * update waits.
   */
  async backupBeforeUpdate(): Promise<boolean> {
    await this.ready();
    if (!this.primaryDir || this.running) return false;
    const r = await this.runBackup('manual').catch(() => null);
    return r !== null && r.result !== 'failed';
  }

  /** Callers have awaited `ready()`; `running` is set before the first await, so two runs never overlap. */
  private async runBackup(kind: 'auto' | 'manual'): Promise<BackupRow> {
    const dir = this.primaryDir;
    if (!dir) throw new ZustandError('no_target');
    if (this.running) throw new ZustandError('busy');
    this.running = 'backup';
    const t0 = Date.now();
    try {
      let result: BackupRow['result'];
      let error: string | null = null;
      try {
        result = await automaticBackup(this.o.dataDir, dir, this.o.pause, new Date(this.now()), this.ledger('primary'));
      } catch (e) {
        result = 'failed';
        error = errCode(e);
      }
      const status = await readStatus(this.o.dataDir);
      const list = await knownBackups(dir, this.ledger('primary'));
      const newest = status.lastAutoFile ? list.find((b) => b.name === status.lastAutoFile) : undefined;
      let second: BackupRow['second'] = 'off';
      let secondError: string | null = null;
      if (this.secondDir && result !== 'failed' && newest) {
        try {
          await this.copySecond(dir, newest);
          second = 'ok';
        } catch (e) {
          second = 'failed';
          secondError = errCode(e);
          this.log(`second backup place failed: ${secondError}`);
        }
        this.db?.set('second', JSON.stringify({ at: this.now(), ok: second === 'ok', error: secondError }));
      }
      const row: BackupRow = { at: this.now(), kind, result, error, bytes: newest?.size ?? null, kept: list.length, second, secondError, ms: Date.now() - t0 };
      this.db?.addBackup(row);
      // 7.5.1: the checks (and so the status address and the banner) follow at once, not with the next 10-minute round.
      await this.runChecks().catch(() => undefined);
      return row;
    } finally {
      this.running = null;
    }
  }

  /**
   * Copies one checked backup to the second place: temporary name, flushed, read back and compared by SHA-256 with
   * the original, then renamed. An identical copy already there is kept. The same number is kept as in the first folder.
   * 7.5.1: the source must still have its recorded SHA-256; the temporary file has a random name and is created
   * exclusively (`wx`, a planted link is never followed); a link or folder at the final name is refused; only copies
   * recorded in monitor.sqlite are counted or deleted.
   */
  private async copySecond(fromDir: string, b: RecordedBackup): Promise<void> {
    const to = this.secondDir;
    if (!to) return;
    const where = await this.secondPlace(to);
    if (where !== 'ok') throw Object.assign(new Error('second place unreachable'), { code: where });
    const name = b.name;
    const src = join(fromDir, name);
    const dst = join(to, name);
    const want = await sha256Of(src);
    if (want !== b.sha256) throw Object.assign(new Error('backup changed on disk'), { code: 'mismatch' });
    const have = await lstat(dst).catch(() => null);
    if (!have?.isFile() || (await sha256Of(dst).catch(() => '')) !== want) {
      const tmp = tmpBeside(to, name);
      try {
        await pipeline(createReadStream(src), createWriteStream(tmp, { mode: 0o600, flags: 'wx' }));
        const fh = await open(tmp, 'r+');
        try {
          await fh.sync();
        } finally {
          await fh.close();
        }
        if ((await sha256Of(tmp)) !== want) throw Object.assign(new Error('copy differs'), { code: 'copy_differs' });
        await assertPlainTarget(dst);
        await rename(tmp, dst);
      } finally {
        await rm(tmp, { force: true }).catch(() => undefined);
      }
    }
    const ledger = this.ledger('second');
    ledger.record({ name, sha256: want, size: b.size });
    // The device of the folder from the first good copy on: an unplugged stick leaves an empty mount folder on another
    // device. Kept as the device number and a hash of the folder's path (to notice another folder), never the path.
    const dev = (await stat(to)).dev;
    if (this.db && this.secondDevice(to) === null) this.db.set('second_dev', JSON.stringify({ pathHash: pathHash(to), dev }));
    const { keep } = await readConfig(this.o.dataDir);
    await pruneKnown(to, keep, ledger);
  }

  /** The device the second folder was on at its first good copy (null: none recorded for this folder). */
  private secondDevice(to: string): number | null {
    try {
      const v = JSON.parse(this.db?.get('second_dev') ?? 'null') as { pathHash?: unknown; dev?: unknown } | null;
      return v && v.pathHash === pathHash(to) && typeof v.dev === 'number' ? v.dev : null;
    } catch {
      return null;
    }
  }

  /** Is the second folder there, and on the same device as before (a USB stick that is not plugged in is "not_mounted")? */
  private async secondPlace(to: string): Promise<'ok' | 'unreachable' | 'not_mounted'> {
    const st = await stat(to).catch(() => null);
    if (!st?.isDirectory()) return 'unreachable';
    const dev = this.secondDevice(to);
    return dev !== null && dev !== st.dev ? 'not_mounted' : 'ok';
  }

  // ---- restore test ----

  /** Unpacks the newest backup into an empty folder, checks it and deletes the folder again (refusals at once, the test runs on). */
  async startRestoreTest(): Promise<{ done: Promise<RestoreTest> }> {
    await this.ready();
    const dir = this.primaryDir;
    if (!dir) throw new ZustandError('no_target');
    if (this.running) throw new ZustandError('busy');
    this.running = 'test';
    try {
      const newest = (await knownBackups(dir, this.ledger('primary'))).at(-1);
      if (!newest) throw new ZustandError('no_backup');
      // Unpacked it needs about its own size again on the disk of the data folder.
      const disk = await (this.o.disk ?? realDisk)(this.o.dataDir);
      if (disk && disk.free < newest.size * 1.1 + 64 * 1024 ** 2) throw new ZustandError('no_space');
      return { done: this.restoreTest(dir, newest) };
    } catch (e) {
      this.running = null;
      throw e;
    }
  }

  private async restoreTest(dir: string, newest: RecordedBackup): Promise<RestoreTest> {
    const t0 = Date.now();
    const tmp = join(this.o.dataDir, `.restore-test-${randomBytes(6).toString('hex')}`);
    const r: RestoreTest = { at: this.now(), result: 'failed', error: null, files: 0, bytes: newest.size, sqlite: 0, directory: 'skipped', ms: 0 };
    try {
      await mkdir(tmp, { mode: 0o700 });
      // What is read must have the recorded SHA-256 (a file swapped in meanwhile fails the test).
      const h = createHash('sha256');
      const src = createReadStream(join(dir, newest.name));
      const hashed = (async function* (): AsyncGenerator<Buffer> {
        for await (const c of src) {
          h.update(c as Buffer);
          yield c as Buffer;
        }
      })();
      const paths = await readArchive(hashed, tmp, Number.MAX_SAFE_INTEGER);
      if (h.digest('hex') !== newest.sha256) throw Object.assign(new Error('backup changed on disk'), { code: 'mismatch' });
      r.files = paths.length;
      const files = await walk(tmp);
      if (!files.includes('keys.json')) throw new BackupError('no_keys');
      const backupKeys = await Keystore.load(join(tmp, 'keys.json'));
      for (const f of files) {
        if (f.endsWith('.sqlite')) {
          this.checkSqlite(join(tmp, ...f.split('/')));
          r.sqlite++;
        } else if (f.endsWith('.bin') && (await stat(join(tmp, ...f.split('/')))).size < ENVELOPE_MIN) {
          throw new BackupError('damaged');
        }
      }
      const master = this.o.masterKey();
      if (master && files.includes(LAYOUT_FILE)) {
        // 8.2.1: a backup made before a master key rotation is checked with the key it was made with (kept sealed with the
        // current one); one sealed with a key this server no longer keeps is reported as such, never as broken.
        const keys = [master, ...(this.o.oldMasterKeys?.() ?? [])];
        r.directory = 'failed';
        for (const [i, k] of keys.entries()) {
          const opened = await Directory.open(tmp, k).catch(() => null);
          if (opened) {
            r.directory = i === 0 ? 'ok' : 'old-key';
            break;
          }
        }
        if (r.directory === 'failed') {
          const current = await Keystore.load(join(this.o.dataDir, 'keys.json')).catch(() => null);
          if (current && current.masterRotatedAt !== null && backupKeys.masterRotatedAt !== current.masterRotatedAt) r.directory = 'other-key';
        }
        if (r.directory === 'failed') throw Object.assign(new Error('directory'), { code: 'directory' });
      }
      r.result = 'ok';
    } catch (e) {
      r.result = 'failed';
      r.error = errCode(e);
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      r.ms = Date.now() - t0;
      this.running = null;
    }
    this.db?.set('restoretest', JSON.stringify(r));
    await this.runChecks().catch(() => undefined);
    return r;
  }

  private checkSqlite(file: string): void {
    const sqlite = (this.o.load ?? loadSqlite)();
    if (!sqlite) throw Object.assign(new Error('sqlite'), { code: 'sqlite' });
    const db = new sqlite.DatabaseSync(file, { readOnly: true });
    try {
      const ok = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined;
      const app = Number((db.prepare('PRAGMA application_id').get() as Record<string, unknown> | undefined)?.application_id ?? 0);
      if (Object.values(ok ?? {})[0] !== 'ok' || (app !== 0 && app !== SQLITE_APP_ID)) throw new BackupError('damaged');
    } catch (e) {
      throw e instanceof BackupError ? e : new BackupError('damaged');
    } finally {
      db.close();
    }
  }

  lastRestoreTest(): RestoreTest | null {
    const raw = this.db?.get('restoretest');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as RestoreTest;
    } catch {
      return null;
    }
  }

  // ---- overview of the backups ----

  async backupOverview(): Promise<Record<string, unknown>> {
    await this.ready();
    const primary = this.primaryDir;
    const list = primary ? await knownBackups(primary, this.ledger('primary')) : [];
    const status = await readStatus(this.o.dataDir);
    const { keep } = await readConfig(this.o.dataDir);
    const second = this.secondDir;
    const secondList = second ? await knownBackups(second, this.ledger('second')) : [];
    const secondState = this.db?.get('second');
    let secondLast: { at: number; ok: boolean; error: string | null } | null = null;
    try {
      secondLast = secondState ? (JSON.parse(secondState) as { at: number; ok: boolean; error: string | null }) : null;
    } catch {
      secondLast = null;
    }
    return {
      primary: { path: primary, fromEnv: this.o.envPrimary !== null, kept: list.length, bytes: list.reduce((a, b) => a + b.size, 0) },
      second: { path: second, fromEnv: this.o.envSecond !== null, kept: secondList.length, reachable: second ? (await this.secondPlace(second)) === 'ok' : null, last: secondLast },
      keep,
      last: {
        at: status.lastAuto ?? null,
        checkedAt: status.lastCheck ?? null,
        error: status.lastAutoError ?? null,
        // 9.0.0 (design audit F6): no result before the first backup ("none"), so the page never says "in Ordnung"
        // under "Noch keine Sicherung geschrieben".
        result: status.lastAutoError ? 'error' : status.lastAuto ? 'ok' : 'none',
        bytes: list.find((b) => b.name === status.lastAutoFile)?.size ?? list.at(-1)?.size ?? null,
      },
      history: this.db?.backups(30) ?? [],
      restoreTest: this.lastRestoreTest(),
      historyOff: this.historyOff,
      busy: this.running,
      nextManualIn: Math.max(0, MANUAL_GAP - (this.now() - this.lastManual)),
    };
  }

  // ---- self-monitoring ----

  /** Computes every check now (nothing is stored). */
  async checks(): Promise<Check[]> {
    await this.ready();
    const now = this.now();
    const out: Check[] = [];
    // Backup: none set up (warning), failed or older than 26 hours (critical).
    const primary = this.primaryDir;
    if (!primary) out.push({ name: 'backup', state: 'yellow', value: null, why: 'no_target' });
    else {
      const s = await readStatus(this.o.dataDir);
      const last = s.lastCheck ?? s.lastAuto;
      const hours = last ? Math.floor((now - Date.parse(last)) / HOUR) : null;
      if (s.lastAutoError) out.push({ name: 'backup', state: 'red', value: hours, why: s.lastAutoError.replace(/[^A-Za-z0-9_]/g, '').slice(0, 30) || 'failed' });
      else if (!last) out.push({ name: 'backup', state: 'yellow', value: null, why: 'pending' });
      else out.push({ name: 'backup', state: now - Date.parse(last) > BACKUP_MAX_AGE ? 'red' : 'green', value: hours, ...(now - Date.parse(last) > BACKUP_MAX_AGE ? { why: 'old' } : {}) });
    }
    // Second place: unreachable or last copy failed (warning).
    const second = this.secondDir;
    if (!second) out.push({ name: 'second', state: 'off', value: null });
    else {
      let last: { ok?: unknown; error?: unknown } | null = null;
      try {
        last = JSON.parse(this.db?.get('second') ?? 'null') as { ok?: unknown; error?: unknown } | null;
      } catch {
        last = null;
      }
      const where = await this.secondPlace(second);
      if (where !== 'ok') out.push({ name: 'second', state: 'yellow', value: null, why: where });
      else if (last && last.ok === false) out.push({ name: 'second', state: 'yellow', value: null, why: typeof last.error === 'string' ? last.error : 'failed' });
      else out.push({ name: 'second', state: 'green', value: null });
    }
    // Disk of the data folder (and of the first backup folder): > 90 % used warning, > 97 % critical.
    const diskOf = this.o.disk ?? realDisk;
    let used: number | null = null;
    for (const d of [this.o.dataDir, ...(primary ? [primary] : [])]) {
      const x = await diskOf(d);
      if (x && x.total > 0) used = Math.max(used ?? 0, ((x.total - x.free) / x.total) * 100);
    }
    out.push({ name: 'disk', state: used === null ? 'off' : used > 97 ? 'red' : used > 90 ? 'yellow' : 'green', value: used === null ? null : Math.round(used) });
    // Memory: less than 5 % free is a warning.
    const mem = (this.o.memory ?? (() => ({ free: freemem(), total: totalmem() })))();
    const memUsed = mem.total > 0 ? ((mem.total - mem.free) / mem.total) * 100 : 0;
    out.push({ name: 'memory', state: memUsed > 95 ? 'yellow' : 'green', value: Math.round(memUsed) });
    // TLS certificate of the server (own, Let's Encrypt or given files): < 14 days warning, < 3 days or expired critical.
    if (!this.certFile) out.push({ name: 'tls', state: 'off', value: null });
    else {
      try {
        const cert = new X509Certificate(await readFile(this.certFile));
        const days = Math.floor((Date.parse(cert.validTo) - now) / DAY);
        // 7.6.0: Let's Encrypt certificates are renewed from 30 days before the end; at 25 the renewal is not working.
        const le = /Let's Encrypt/i.test(cert.issuer);
        if (le && days >= 3 && days < 25) out.push({ name: 'tls', state: 'yellow', value: days, why: 'renew' });
        else out.push({ name: 'tls', state: days < 3 ? 'red' : days < 14 ? 'yellow' : 'green', value: days });
      } catch {
        out.push({ name: 'tls', state: 'yellow', value: null, why: 'unreadable' });
      }
    }
    // Rechner-Agent of the owner: once seen, away for more than a day is a warning.
    const on = this.o.ownerRechner();
    const seenRaw = this.db?.get('rechner_seen');
    const seen = seenRaw ? Number(seenRaw) : null;
    if (on === true) {
      this.db?.set('rechner_seen', String(now));
      out.push({ name: 'rechner', state: 'green', value: 0 });
    } else if (on === false && seen !== null) {
      const h = Math.floor((now - seen) / HOUR);
      out.push({ name: 'rechner', state: now - seen > DAY ? 'yellow' : 'green', value: h });
    } else out.push({ name: 'rechner', state: 'off', value: null });
    // Failed sign-ins of the last 24 hours (all senders together).
    const fails = this.o.failedSignIns();
    out.push({ name: 'signins', state: fails >= 100 ? 'red' : fails >= 20 ? 'yellow' : 'green', value: fails });
    // Server starts of the last 24 hours.
    const starts = this.db?.events('start', now - DAY) ?? 0;
    out.push({ name: 'restarts', state: starts > 10 ? 'red' : starts > 3 ? 'yellow' : 'green', value: starts });
    // Last restore test.
    const rt = this.lastRestoreTest();
    out.push({ name: 'restore', state: !rt ? 'off' : rt.result === 'ok' ? 'green' : 'red', value: null, ...(rt?.error ? { why: rt.error } : {}) });
    out.push(...(await this.newChecks()));
    out.push(await (this.o.systemteile ?? (() => systemteileCheck(VERSION)))());
    return out;
  }

  /**
   * 7.6.0: domain (does the own domain lead to this very server?), clock (kept by a time server; the authenticator codes
   * need it), pi (temperature, under-voltage) and writable (the data folder can still be written).
   */
  private async newChecks(): Promise<Check[]> {
    const p = this.o.probes ?? {};
    const out: Check[] = [];
    // Security review 7.6.0 (N1): not in the first minutes (the first round runs before the server listens).
    const early = !p.domain && Date.now() - this.created < 3 * MIN;
    const domain = await (p.ctDomain ?? (() => ownDomain(process.env, this.certFile)))().catch(() => null);
    const d = early ? ({ kind: 'off' } as DomainProbe) : await (p.domain ?? (() => probeDomain(domain)))().catch((): DomainProbe => ({ kind: 'none', why: 'failed' }));
    if (d.kind === 'off') out.push({ name: 'domain', state: 'off', value: null });
    else if (d.kind === 'self') out.push({ name: 'domain', state: 'green', value: null });
    else if (d.kind === 'other') out.push({ name: 'domain', state: 'red', value: null, why: 'other_server' });
    // Asked from inside, the own router may not route the domain back to the server: a warning, not critical.
    else out.push({ name: 'domain', state: 'yellow', value: null, why: d.why.replace(/[^a-z0-9_]/g, '').slice(0, 30) || 'unreachable' });
    out.push(await this.ctCheck(domain));
    // 8.5.0: asked at most once a day (it starts PowerShell). Yellow, not red: the server runs, it only cannot be woken.
    if (!this.wakeSeen || this.now() - this.wakeSeen.at > 24 * HOUR) this.wakeSeen = { at: this.now(), v: await (p.wake ?? (() => probeWakeWindows(this.o.platform)))().catch(() => null) };
    const wv = this.wakeSeen.v;
    out.push(wv === null ? { name: 'wake', state: 'off', value: null } : wv ? { name: 'wake', state: 'green', value: null } : { name: 'wake', state: 'yellow', value: null, why: 'wol_off' });
    const synced = await (p.clock ?? (() => probeClock(this.o.platform)))().catch(() => null);
    out.push({ name: 'clock', state: synced === null ? 'off' : synced ? 'green' : 'yellow', value: null, ...(synced === false ? { why: 'not_synced' } : {}) });
    const pi = await (p.pi ?? probePi)().catch((): PiProbe => ({ temp: null, throttled: null }));
    const power = piPower(pi.throttled);
    if (pi.temp === null && power === null) out.push({ name: 'pi', state: 'off', value: null });
    else {
      const hot = pi.temp === null ? 'green' : pi.temp > 85 ? 'red' : pi.temp > 80 ? 'yellow' : 'green';
      const state = power === 'now' || hot === 'red' ? 'red' : power === 'past' || hot === 'yellow' ? 'yellow' : 'green';
      const why = power === 'now' ? 'undervoltage' : power === 'past' ? 'undervoltage_past' : hot !== 'green' ? 'hot' : undefined;
      out.push({ name: 'pi', state, value: pi.temp === null ? null : Math.round(pi.temp), ...(why ? { why } : {}) });
    }
    const w = await (p.writable ?? (() => probeWritable(this.o.dataDir)))().catch((): 'unknown' => 'unknown');
    out.push({ name: 'writable', state: w === true ? 'green' : w === false ? 'red' : 'off', value: null, ...(w === false ? { why: 'read_only' } : {}) });
    return out;
  }

  /**
   * 8.5.0: certificates of the own domain in the public logs. Only the certificates in the server's own files (or shown by
   * its proxy, asked directly) count as its own; another certificate is red. Never throws.
   */
  private async ctCheck(domain: string | null): Promise<Check> {
    if (!this.ct || !domain) return { name: 'ct', state: 'off', value: null };
    // Security review 8.5.0 (finding 2): only certificates from the server's own files count as its own. What answered
    // under the domain does not: a server relaying the self-check would otherwise get its certificate accepted.
    const own = await (this.o.ownCerts ?? (async () => []))().catch(() => []);
    if (!own.length) return { name: 'ct', state: 'yellow', value: null, why: 'ct_no_own_cert' };
    for (const c of own) await this.ct.seen(domain, c.serial).catch(() => undefined);
    const v = await this.ct.check(domain).catch(() => ({ state: 'yellow', why: 'ct_unknown' }) as const);
    if (v.state === 'off') return { name: 'ct', state: 'off', value: null };
    if (v.state === 'green') return { name: 'ct', state: 'green', value: null };
    return { name: 'ct', state: v.state, value: null, why: v.why };
  }

  /** One round of checks: stored, older than 30 days removed. Security review 7.6.0 (N4): one round at a time. */
  async runChecks(): Promise<Check[]> {
    if (this.checking) return this.checking;
    this.checking = this.runChecksNow().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private checking: Promise<Check[]> | null = null;

  private async runChecksNow(): Promise<Check[]> {
    const list = await this.checks();
    const at = this.now();
    this.db?.addChecks(at, list.map((c) => ({ name: c.name, state: c.state, value: c.value })));
    this.db?.purge(at);
    this.last = { at, checks: list };
    // 8.3.0: alerts to the outside monitor (critical state, many failed sign-ins); never holds up the checks.
    void this.lebenszeichen.observe(list, this.o.failedSignIns()).catch(() => undefined);
    return list;
  }

  /** For the admins: current checks (fresh), overall state and the daily history of 30 days. */
  async report(): Promise<{ overall: Overall; at: number; checks: Check[]; history: ReturnType<MonitorDb['daily']> }> {
    const checks = await this.checks();
    return { overall: overallOf(checks), at: this.now(), checks, history: this.db?.daily(this.now()) ?? [] };
  }

  // ---- status address ----

  async statusTokenInfo(): Promise<{ enabled: boolean; createdAt: number | null }> {
    await this.ready();
    const at = this.db?.get('status_token_at');
    return { enabled: !!this.db?.get('status_token'), createdAt: at ? Number(at) : null };
  }

  /** Makes a new token (an old one stops working at once). Returned once; kept only as SHA-256. */
  async rotateStatusToken(): Promise<string> {
    await this.ready();
    const token = randomBytes(32).toString('base64url');
    this.db?.set('status_token', createHash('sha256').update(token).digest('hex'));
    this.db?.set('status_token_at', String(this.now()));
    return token;
  }

  async revokeStatusToken(): Promise<void> {
    await this.ready();
    this.db?.set('status_token', null);
    this.db?.set('status_token_at', null);
  }

  /** Is this the token of the status address? False while none is set (off by default). */
  async statusTokenValid(token: string): Promise<boolean> {
    await this.ready();
    const want = this.db?.get('status_token');
    if (!want || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
    const got = createHash('sha256').update(token).digest();
    return timingSafeEqual(got, Buffer.from(want, 'hex'));
  }

  /** What the status address answers: the overall state and every check's name and state, nothing else. */
  async publicStatus(): Promise<{ status: Overall; checks: { name: CheckName; state: CheckState }[] }> {
    const fresh = this.last && this.now() - this.last.at < CHECK_EVERY ? this.last.checks : await this.runChecks();
    return { status: overallOf(fresh), checks: fresh.map((c) => ({ name: c.name, state: c.state })) };
  }
}

export { TargetError };
