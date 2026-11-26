import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { decrypt, encrypt } from '../crypto/envelope.js';
import { RefusalLog, SecurityLog, isSecurityEntry, type AuditEntry } from './audit.js';

export type { AuditEntry } from './audit.js';

/**
 * Everything the extension system keeps (6.9), encrypted with the master key like the settings, never in the browser:
 *
 * - `ext/state.bin`: admin settings (high-privilege approvals per extension and person, terminal and program rules),
 *   per vault the restricted mode and the confirmed extensions with the confirmed rights, the schedules;
 * - `ext/data/<vault>/<ext>.bin`: the data store of one extension in one vault, and the settings values per person;
 * - `ext/secrets/<user>.bin`: secrets of one person (names and values; values leave this file only into a request the
 *   host makes for an extension that declared the name);
 * - `ext/security.log` and `ext/audit.bin`: the admin's log (`audit.ts`): security entries append-only and never
 *   evicted, refusals and drops counted per minute (who, which extension, when, result; never what was typed or shown).
 */

export interface Grant {
  /** The confirmed rights, canonical strings, exactly as declared by the version below. */
  perms: string[];
  version: string;
  by: string;
  at: string;
}

export interface VaultExtState {
  /** Restricted mode: no extension runs in this vault. The default for every vault. */
  restricted: boolean;
  enabled: Record<string, Grant>;
}

export interface ScheduleRec {
  vault: string;
  ext: string;
  user: string;
  id: string;
  on: boolean;
  /** Minutes between runs (15 to 10080). */
  every: number;
  params: Record<string, string>;
  last: number;
  lastResult?: string;
}

export interface AdminExtState {
  /**
   * High-privilege rights per extension and person: exactly the rights the admin released (review 6.9c, R69C-2: a
   * release covers these rights only, a later version with more needs a new release).
   */
  approvals: Record<string, Record<string, string[]>>;
  /** Allow terminal and program runs without per-person OS isolation (Windows, containers). Off unless the admin says so. */
  unisolated: boolean;
  /** Program name → absolute path, the only programs `process:run` can start. */
  programs: Record<string, string>;
  /** Terminal sessions at the same time, per person and in all. */
  maxPerUser: number;
  maxSessions: number;
  /** 7.1: in all at most what the machine's memory carries (autoMaxSessions); off: maxSessions alone counts. */
  sessionsAuto: boolean;
  /**
   * 7.3: where Claude Code of the cockpit runs. 'pc': on the person's own computer when its Rechner-Agent is connected,
   * else on the server (default). 'pc-only': only on the person's computer, never on the server. 'server': always on the
   * server (as up to 7.2).
   */
  claudeOn?: ClaudeOn;
}

export type ClaudeOn = 'pc' | 'pc-only' | 'server';
export const CLAUDE_ON: readonly ClaudeOn[] = ['pc', 'pc-only', 'server'];

export interface ExtState {
  admin: AdminExtState;
  vaults: Record<string, VaultExtState>;
  schedules: ScheduleRec[];
  /**
   * Per person: the extensions whose requests may carry the person's secrets also when Claude (MCP) runs a command
   * (review 6.9c, observation 1). Off unless the person switched it on.
   */
  claudeSecrets: Record<string, string[]>;
  /**
   * 7.1 (Agenten-Cockpit): per person the "Für Claude" key the agent gateway uses for Claude Code in the person's
   * terminal, and the gate secret Claude Code gets instead (agentgate.ts). The key never leaves this encrypted state.
   */
  agentKeys: Record<string, { keyId: string; token: string; gate?: string }>;
  /**
   * 7.3: the Rechner-Agents by their device key id: whose they are and their own "Für Claude" key for the notes (label
   * "Claude auf meinem Rechner"), which goes to the agent at every start and is revoked with the device key.
   */
  rechnerDevices: Record<string, { userId: string; mcpKeyId: string; mcpToken: string }>;
}


export function emptyState(): ExtState {
  return { admin: { approvals: {}, unisolated: false, programs: {}, maxPerUser: 2, maxSessions: 8, sessionsAuto: true, claudeOn: 'pc' }, vaults: {}, schedules: [], claudeSecrets: {}, agentKeys: {}, rechnerDevices: {} };
}

/**
 * Releases as stored. A release of the first 6.9 candidates (a list of persons without the rights) counts as none: the
 * admin releases again and sees which rights (review 6.9c, R69C-2).
 */
function cleanApprovals(raw: unknown): Record<string, Record<string, string[]>> {
  const out = dict<Record<string, string[]>>();
  if (typeof raw !== 'object' || raw === null) return out;
  for (const [ext, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) continue;
    const users = dict<string[]>();
    for (const [u, perms] of Object.entries(v as Record<string, unknown>)) if (Array.isArray(perms) && perms.every((x) => typeof x === 'string')) users[u] = perms as string[];
    out[ext] = users;
  }
  return out;
}

/** Plain objects without prototype tricks (data that came out of JSON). */
function dict<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

const SAFE_ID = /^[0-9a-f]{16}$/;
const EXT_ID = /^[a-z][a-z0-9-]{1,39}$/;

export class ExtStore {
  private state_: ExtState = emptyState();
  private readonly locks = new Map<string, Promise<unknown>>();
  private refusals = new RefusalLog([]);
  private readonly security: SecurityLog;
  private auditWrite: Promise<void> | null = null;

  private constructor(private readonly dataDir: string, private readonly master: Buffer) {
    this.security = new SecurityLog(this.file('security.log'), master);
  }

  static async open(dataDir: string, master: Buffer): Promise<ExtStore> {
    const s = new ExtStore(dataDir, master);
    const st = await s.readJson<ExtState>(s.file('state.bin'), 'state');
    if (st) s.state_ = { ...emptyState(), ...st, admin: { ...emptyState().admin, ...st.admin, approvals: cleanApprovals(st.admin?.approvals) } };
    const old = (await s.readJson<AuditEntry[]>(s.file('audit.bin'), 'audit')) ?? [];
    await s.security.load();
    // Review 6.9c (R69C-1): security entries of the old shared ring move into the security log once.
    if (s.security.entries().length === 0) for (const e of old) if (isSecurityEntry(e.what)) await s.security.append(e);
    s.refusals = new RefusalLog(old.filter((e) => !isSecurityEntry(e.what)));
    return s;
  }

  private file(...parts: string[]): string {
    return join(this.dataDir, 'ext', ...parts);
  }

  private aad(what: string): Buffer {
    return Buffer.from(`backsaide:ext:v1:${what}`);
  }

  private async readJson<T>(file: string, what: string): Promise<T | null> {
    let bytes: Buffer;
    try {
      bytes = await readFile(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    try {
      return JSON.parse(decrypt(this.master, bytes, this.aad(what)).toString('utf8')) as T;
    } catch {
      await rename(file, `${file}.broken-${Date.now()}`).catch(() => undefined);
      return null;
    }
  }

  private async writeJson(file: string, what: string, value: unknown): Promise<void> {
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, encrypt(this.master, Buffer.from(JSON.stringify(value)), this.aad(what)), { mode: 0o600 });
    await rename(tmp, file).catch(async (e: unknown) => {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    });
  }

  private locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined);
    this.locks.set(key, tail);
    void tail.then(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    });
    return run;
  }

  // ---- state ----

  get state(): Readonly<ExtState> {
    return this.state_;
  }

  get admin(): Readonly<AdminExtState> {
    return this.state_.admin;
  }

  vault(vaultId: string): Readonly<VaultExtState> {
    return this.state_.vaults[vaultId] ?? { restricted: true, enabled: {} };
  }

  grant(vaultId: string, extId: string): Grant | null {
    const v = this.state_.vaults[vaultId];
    if (!v || v.restricted) return null;
    return Object.hasOwn(v.enabled, extId) ? (v.enabled[extId] ?? null) : null;
  }

  schedules(): readonly ScheduleRec[] {
    return this.state_.schedules;
  }

  /** Changes the state under the one lock and writes it. */
  update(fn: (s: ExtState) => void): Promise<void> {
    return this.locked('state', async () => {
      const next = structuredClone(this.state_);
      fn(next);
      await this.writeJson(this.file('state.bin'), 'state', next);
      this.state_ = next;
    });
  }

  setVault(vaultId: string, fn: (v: VaultExtState) => void): Promise<void> {
    return this.update((s) => {
      const v = s.vaults[vaultId] ?? { restricted: true, enabled: dict<Grant>() };
      fn(v);
      s.vaults[vaultId] = v;
    });
  }

  // ---- data per extension and vault ----

  private dataFile(vaultId: string, extId: string): string {
    if (!SAFE_ID.test(vaultId) || !EXT_ID.test(extId)) throw new Error('bad id');
    return this.file('data', vaultId, `${extId}.bin`);
  }

  async data(vaultId: string, extId: string): Promise<{ data: Record<string, unknown>; settings: Record<string, Record<string, unknown>> }> {
    const d = await this.readJson<{ data?: Record<string, unknown>; settings?: Record<string, Record<string, unknown>> }>(this.dataFile(vaultId, extId), `data:${vaultId}:${extId}`);
    return { data: Object.assign(dict<unknown>(), d?.data ?? {}), settings: Object.assign(dict<Record<string, unknown>>(), d?.settings ?? {}) };
  }

  changeData<T>(vaultId: string, extId: string, fn: (d: { data: Record<string, unknown>; settings: Record<string, Record<string, unknown>> }) => T): Promise<T> {
    return this.locked(`data:${vaultId}:${extId}`, async () => {
      const d = await this.data(vaultId, extId);
      const r = fn(d);
      await this.writeJson(this.dataFile(vaultId, extId), `data:${vaultId}:${extId}`, d);
      return r;
    });
  }

  async dropVault(vaultId: string): Promise<void> {
    if (!SAFE_ID.test(vaultId)) return;
    await rm(this.file('data', vaultId), { recursive: true, force: true });
    await this.update((s) => {
      delete s.vaults[vaultId];
      s.schedules = s.schedules.filter((x) => x.vault !== vaultId);
    });
  }

  async dropUser(userId: string): Promise<void> {
    if (!SAFE_ID.test(userId)) return;
    await rm(this.file('secrets', `${userId}.bin`), { force: true });
    await this.update((s) => {
      s.schedules = s.schedules.filter((x) => x.user !== userId);
      delete s.claudeSecrets[userId];
      delete s.agentKeys[userId];
      for (const [k, v] of Object.entries(s.rechnerDevices)) if (v.userId === userId) delete s.rechnerDevices[k];
      for (const k of Object.keys(s.admin.approvals)) delete s.admin.approvals[k]?.[userId];
    });
    // Settings values of the person in every extension data file.
    const root = this.file('data');
    for (const v of await readdir(root).catch(() => [] as string[])) {
      for (const f of await readdir(join(root, v)).catch(() => [] as string[])) {
        const ext = f.replace(/\.bin$/, '');
        if (!SAFE_ID.test(v) || !EXT_ID.test(ext)) continue;
        await this.changeData(v, ext, (d) => {
          delete d.settings[userId];
          delete d.data[userId];
          for (const k of Object.keys(d.data)) if (k.startsWith(`${userId}:`)) delete d.data[k];
        });
      }
    }
  }

  // ---- secrets per person ----

  private secretFile(userId: string): string {
    if (!SAFE_ID.test(userId)) throw new Error('bad id');
    return this.file('secrets', `${userId}.bin`);
  }

  private async secretMap(userId: string): Promise<Record<string, string>> {
    return Object.assign(dict<string>(), (await this.readJson<Record<string, string>>(this.secretFile(userId), `secrets:${userId}`)) ?? {});
  }

  /** The names only (what the page may see). */
  async secretNames(userId: string): Promise<string[]> {
    return Object.keys(await this.secretMap(userId)).sort();
  }

  /** The value, for the host only, at the moment it builds a request. */
  async secretValue(userId: string, name: string): Promise<string | null> {
    const m = await this.secretMap(userId);
    return Object.hasOwn(m, name) ? (m[name] ?? null) : null;
  }

  setSecret(userId: string, name: string, value: string | null): Promise<void> {
    return this.locked(`secrets:${userId}`, async () => {
      const m = await this.secretMap(userId);
      if (value === null) delete m[name];
      else m[name] = value;
      await this.writeJson(this.secretFile(userId), `secrets:${userId}`, m);
    });
  }

  // ---- audit ----

  /**
   * Logs an entry. Security entries go into the append-only security log at once (review 6.9c, R69C-1). Refusals and
   * drops are counted per minute in memory and written at most every 500 ms (review 6.9, R69-3: one rewrite of the
   * whole file per entry made the log a disk load).
   */
  audit(e: Omit<AuditEntry, 'at' | 'count'>): Promise<void> {
    const entry = { ...e, detail: e.detail.slice(0, 300) };
    if (isSecurityEntry(e.what)) return this.security.append({ at: new Date().toISOString(), ...entry });
    this.refusals.add(entry);
    this.auditWrite ??= new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        this.auditWrite = null;
        void this.locked('audit', () => this.writeJson(this.file('audit.bin'), 'audit', this.refusals.entries())).catch(() => undefined).then(resolve);
      }, 500);
      t.unref();
    });
    return this.auditWrite;
  }

  /** Both parts of the log, oldest first (security: the newest in memory; the file keeps all). */
  auditLog(kind: 'all' | 'security' | 'refusals' = 'all'): AuditEntry[] {
    const sec = kind === 'refusals' ? [] : this.security.entries();
    const other = kind === 'security' ? [] : this.refusals.entries();
    return [...sec, ...other].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  }

  /** Size of the security log and whether the admin should look at it. */
  securityLogInfo(): { bytes: number; alert: boolean } {
    return this.security.info();
  }
}
