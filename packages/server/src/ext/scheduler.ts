import type { Principal } from '../app/vaults.js';
import type { Actor } from './rpc-impl.js';
import { ExtError } from './rights.js';
import type { ScheduleRec } from './store.js';
import { launchMode, runProgram, type LaunchOptions } from './term/launch.js';
import type { ExtensionService } from './service.js';

/**
 * Scheduled runs of extensions (6.9, right `schedule`). A person plans a schedule the extension declared (id, every
 * N minutes, its parameters); the server runs it with that person's rights. A schedule with `run` starts the declared
 * program (right `process:run:<program>`, released by the admin) with the fixed arguments of the manifest, the
 * parameters filling whole arguments only; its output goes to the server part's handler (`bsa.onSchedule`) or into
 * the schedule's last result. Every run is logged.
 */

const MIN_EVERY = 15;
const MAX_EVERY = 7 * 24 * 60;

export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  /** Running schedules with the check that keeps a started program alive (rights at this moment). */
  private readonly running = new Map<string, { stop: AbortController; allowed: () => boolean }>();
  private readonly manual = new Map<string, number>();

  constructor(
    private readonly ext: ExtensionService,
    private readonly launch: LaunchOptions,
    tickMs: number,
  ) {
    if (tickMs > 0) {
      this.timer = setInterval(() => void this.tick().catch(() => undefined), tickMs);
      this.timer.unref();
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    for (const r of this.running.values()) r.stop.abort();
  }

  /**
   * Stops running programs whose right is gone (review 6.9c: release withdrawn or narrowed, extension switched off,
   * restricted mode, person or vault gone). Called right after such a change and every second during a run.
   */
  sweep(): void {
    for (const r of this.running.values()) {
      let ok = false;
      try {
        ok = r.allowed();
      } catch {
        ok = false;
      }
      if (!ok) r.stop.abort();
    }
  }

  private key(r: { vault: string; ext: string; user: string; id: string }): string {
    return `${r.vault}:${r.ext}:${r.user}:${r.id}`;
  }

  list(actor: Actor): unknown {
    return actor.manifest.contributes.schedules.map((def) => {
      const rec = this.ext.store.schedules().find((r) => r.vault === actor.vaultId && r.ext === actor.extId && r.user === actor.principal.userId && r.id === def.id);
      return { id: def.id, title: def.title, run: def.run ? { program: def.run.program, params: Object.keys(def.run.params) } : null, on: rec?.on ?? false, every: rec?.every ?? 1440, params: rec?.params ?? {}, last: rec?.last ?? 0, lastResult: rec?.lastResult ?? null };
    });
  }

  async set(actor: Actor, args: Record<string, unknown>): Promise<unknown> {
    if (actor.principal.claude) throw new ExtError('denied');
    const def = actor.manifest.contributes.schedules.find((d) => d.id === args.id);
    if (!def) throw new ExtError('not_found');
    const every = args.every;
    if (typeof every !== 'number' || !Number.isInteger(every) || every < MIN_EVERY || every > MAX_EVERY) throw new ExtError('bad_request', 'bad interval');
    if (typeof args.on !== 'boolean') throw new ExtError('bad_request');
    const params: Record<string, string> = {};
    const raw = args.params ?? {};
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ExtError('bad_request');
    for (const [k, spec] of Object.entries(def.run?.params ?? {})) {
      const v = (raw as Record<string, unknown>)[k];
      if (v === undefined) continue;
      if (typeof v !== 'string' || v.length > spec.maxLength || v.includes('\0')) throw new ExtError('bad_request', `bad parameter ${k}`);
      // A parameter is a value, never an option of the program (review 6.9, R69-4).
      if (/^\s*-/.test(v)) throw new ExtError('bad_request', `parameter ${k} must not start with "-"`);
      params[k] = v;
    }
    const rec: ScheduleRec = { vault: actor.vaultId, ext: actor.extId, user: actor.principal.userId, id: def.id, on: args.on, every, params, last: 0 };
    await this.ext.store.update((s) => {
      const old = s.schedules.find((r) => this.key(r) === this.key(rec));
      s.schedules = s.schedules.filter((r) => this.key(r) !== this.key(rec));
      s.schedules.push({ ...rec, last: old?.last ?? Date.now(), ...(old?.lastResult !== undefined ? { lastResult: old.lastResult } : {}) });
    });
    return this.list(actor);
  }

  async runNow(actor: Actor, id: string): Promise<unknown> {
    if (actor.principal.claude) throw new ExtError('denied');
    const rec = this.ext.store.schedules().find((r) => r.vault === actor.vaultId && r.ext === actor.extId && r.user === actor.principal.userId && r.id === id);
    if (!rec) throw new ExtError('not_found');
    // At most one run by hand per minute and schedule (review 6.9: runNow had no limit).
    const key = this.key(rec);
    const last = this.manual.get(key) ?? 0;
    if (Date.now() - last < 60_000) throw new ExtError('busy', 'once per minute');
    this.manual.set(key, Date.now());
    return this.run(rec);
  }

  /** Runs every schedule that is due. */
  async tick(now = Date.now()): Promise<void> {
    for (const r of [...this.ext.store.schedules()]) {
      if (r.on && now - r.last >= r.every * 60_000) await this.run(r).catch(() => undefined);
    }
  }

  private async run(rec: ScheduleRec): Promise<unknown> {
    const key = this.key(rec);
    if (this.running.has(key)) throw new ExtError('busy');
    const p: Principal = { userId: rec.user, keyId: `ext:${rec.ext}`, claude: false };
    const stop = new AbortController();
    const program = this.ext.catalog.get(rec.ext)?.manifest.contributes.schedules.find((d) => d.id === rec.id)?.run?.program ?? null;
    const allowed = (): boolean => {
      const perms = this.ext.actor(p, rec.vault, rec.ext, 'guest').perms;
      return perms.has('schedule') && (program === null || perms.run(program));
    };
    this.running.set(key, { stop, allowed });
    const watch = setInterval(() => this.sweep(), 1000);
    watch.unref();
    const audit = (what: string, detail: string): void => void this.ext.store.audit({ user: rec.user, ext: rec.ext, vault: rec.vault, what, detail }).catch(() => undefined);
    try {
      // The rights at the moment of the run: switched off, release withdrawn or person gone means no run.
      const actor = this.ext.actor(p, rec.vault, rec.ext, 'guest');
      if (!actor.perms.has('schedule')) throw new ExtError('denied');
      const def = actor.manifest.contributes.schedules.find((d) => d.id === rec.id);
      if (!def) throw new ExtError('not_found');
      let payload: unknown = { id: rec.id, params: rec.params };
      if (def.run) {
        const run = def.run;
        if (!actor.perms.run(run.program)) throw new ExtError('denied', `needs process:run:${run.program}`);
        const args = run.args.map((a) => {
          const m = /^\{([a-zA-Z][a-zA-Z0-9_]*)\}$/.exec(a);
          return m ? (rec.params[m[1] ?? ''] ?? '') : a;
        });
        // 7.1: a scheduled Claude run gets the person's notes (MCP configuration made by the server, placed in front).
        if (run.program === 'claude') args.unshift(...(await this.ext.terminal.claudeArgs(rec.user, { scheduled: true })));
        audit('run.start', `${run.program} (${rec.id})`);
        const result = await runProgram(launchMode(this.ext.store.admin, this.launch), this.ext.store.admin, rec.user, run.program, args, run.timeout, this.launch, stop.signal);
        if (result.stopped) {
          audit('run.stopped', `${run.program}: rights changed`);
          throw new ExtError('denied', 'stopped: rights changed');
        }
        audit('run.end', `${run.program} exit ${result.exitCode ?? 'none'}${result.timedOut ? ' timeout' : ''}`);
        payload = { id: rec.id, params: rec.params, exitCode: result.exitCode, timedOut: result.timedOut, output: result.output };
      }
      let result: unknown = payload;
      if (actor.manifest.entries.server) result = await this.ext.invokeSchedule(actor, rec.id, payload);
      await this.finish(rec, typeof result === 'string' ? result : JSON.stringify(result ?? null));
      return result;
    } catch (e) {
      const msg = e instanceof ExtError ? e.code + (e.message !== e.code ? `: ${e.message}` : '') : 'error';
      audit('run.refused', msg);
      await this.finish(rec, `error: ${msg}`);
      throw e;
    } finally {
      clearInterval(watch);
      this.running.delete(key);
    }
  }

  private async finish(rec: ScheduleRec, result: string): Promise<void> {
    await this.ext.store.update((s) => {
      const r = s.schedules.find((x) => this.key(x) === this.key(rec));
      if (r) {
        r.last = Date.now();
        r.lastResult = result.slice(0, 4000);
      }
    });
  }
}
