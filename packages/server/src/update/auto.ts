import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import type { UpdateControl } from './control.js';

/**
 * 8.3.0: the automatic update (owner's switch, off by default). Only with the owner's consent to the regular version
 * query at GitHub; only a release that has been out for at least 48 hours (time to pull a broken or forged one); only
 * at night between 3 and 5 o'clock server time; only while no cockpit session runs on the server. Otherwise it tries
 * again in the next round. The start wrapper still goes back to the previous program after three failed starts.
 *
 * The switch is stored in a small file next to the update state (not encrypted: it has to work while the server is
 * locked, and it holds no secret, only "on" and the time of the consent).
 */

export const AUTO_WAIT_MS = 48 * 3600 * 1000;
const ROUND_MS = 15 * 60 * 1000;

export interface AutoFile {
  an: boolean;
  consentAt: string | null;
}

export type AutoResult = 'off' | 'not_possible' | 'not_night' | 'busy' | 'pending' | 'current' | 'error' | 'node' | 'no_date' | 'waiting' | 'no_backup' | 'installed' | 'failed';

export interface AutoOptions {
  control: UpdateControl;
  file: string;
  /** True while a cockpit session runs on the server (then it waits for the next round). */
  busy: () => boolean;
  now?: () => number;
  /** A fresh backup right before installing; false: the update waits for the next round. */
  backup?: () => Promise<boolean>;
  /** Local hour window [from, to) (tests). */
  hours?: [number, number];
  /** Waiting time after publishing (default 48 hours; BSA_AUTO_UPDATE_TEST shortens it on a test server). */
  waitMs?: number;
  /** Time between two rounds (default 15 minutes). */
  roundMs?: number;
  log?: (m: string) => void;
}

export class AutoUpdateError extends Error {}

export class AutoUpdate {
  private timer: NodeJS.Timeout | null = null;
  private last: { at: string; result: AutoResult } | null = null;
  private running = false;
  /** The switch as last read or written (only `set` changes the file). */
  private file: AutoFile | null = null;

  constructor(private readonly o: AutoOptions) {}

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  /** Whether this server can update itself at all (update function on and a service manager that restarts it). */
  get possible(): boolean {
    return this.o.control.enabled !== false && this.o.control.restartsItself === true;
  }

  async read(): Promise<AutoFile> {
    if (this.file) return this.file;
    try {
      const raw = JSON.parse(await readFile(this.o.file, 'utf8')) as Partial<AutoFile>;
      this.file = { an: raw.an === true && typeof raw.consentAt === 'string', consentAt: typeof raw.consentAt === 'string' ? raw.consentAt : null };
    } catch {
      this.file = { an: false, consentAt: null };
    }
    return this.file;
  }

  async state(): Promise<AutoFile & { possible: boolean; last: { at: string; result: AutoResult } | null }> {
    return { ...(await this.read()), possible: this.possible, last: this.last };
  }

  /** Switching on needs the consent; switching off forgets it. */
  async set(an: boolean, consent: boolean): Promise<void> {
    if (an && !consent) throw new AutoUpdateError('consent_required');
    if (an && !this.possible) throw new AutoUpdateError('not_possible');
    const next: AutoFile = an ? { an: true, consentAt: new Date(this.now()).toISOString() } : { an: false, consentAt: null };
    const tmp = `${this.o.file}.new`;
    await writeFile(tmp, `${JSON.stringify(next)}\n`, { mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, this.o.file);
    this.file = next;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick().catch(() => undefined), this.o.roundMs ?? ROUND_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One round; answers what it did (tests, and the last result shown on the update page). */
  async tick(): Promise<AutoResult> {
    if (this.running) return 'busy';
    this.running = true;
    try {
      const r = await this.round();
      this.last = { at: new Date(this.now()).toISOString(), result: r };
      return r;
    } finally {
      this.running = false;
    }
  }

  private async round(): Promise<AutoResult> {
    if (!(await this.read()).an) return 'off';
    if (!this.possible) return 'not_possible';
    const [from, to] = this.o.hours ?? [3, 5];
    const hour = new Date(this.now()).getHours();
    if (hour < from || hour >= to) return 'not_night';
    if (this.o.busy()) return 'busy';
    const st = await this.o.control.status();
    if (st.pending) return 'pending';
    if (st.error) return 'error';
    if (!st.available) return 'current';
    if (st.nodeTooOld) return 'node';
    const at = st.publishedAt ?? null;
    if (!at) return 'no_date';
    if (this.now() - Date.parse(at) < (this.o.waitMs ?? AUTO_WAIT_MS)) return 'waiting';
    if (this.o.backup && !(await this.o.backup())) return 'no_backup';
    try {
      const v = await this.o.control.apply();
      this.o.log?.(`Automatic update: version ${v} installed, the server starts again.`);
      return 'installed';
    } catch (e) {
      this.o.log?.(`Automatic update to ${st.available} failed: ${e instanceof Error ? e.message : String(e)}`);
      return 'failed';
    }
  }
}
