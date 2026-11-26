import { EXTENSION_MODULE } from '@backsaide/core';
import { PermissionSet, isHighPrivilege, parsePermission, permissionString, type Manifest, type SettingDef } from '@backsaide/core';
import type { Principal } from '../app/vaults.js';
import type { Service } from '../service.js';
import { Catalog, defaultCatalog } from './catalog.js';
import { ChangeTracker, type ExtEvent } from './events.js';
import { realNet, type NetDeps } from './net.js';
import { ExtError, Rights, grantMatches } from './rights.js';
import { runRpc, type Actor, type RpcDeps } from './rpc-impl.js';
import { DEFAULT_SANDBOX, Sandbox, SandboxError, type SandboxOptions } from './sandbox/sandbox.js';
import { Scheduler } from './scheduler.js';
import { CLAUDE_ON, ExtStore, type AdminExtState, type ClaudeOn } from './store.js';
import { agentGate } from './term/launch.js';
import { AgentGate } from './agentgate.js';
import { DEFAULT_TERM, TerminalService, type TermOptions } from './term/service.js';

/**
 * The extension host of the server (6.9): catalogue, confirmations per vault, admin releases, the sandboxes of the
 * server parts (one per extension, vault and acting person, so a server part never mixes what it read for different
 * people), the call channel, events, schedules, settings, secrets and terminal sessions.
 */

export interface ExtOptions {
  catalog?: Catalog;
  sandbox?: Partial<SandboxOptions>;
  net?: NetDeps;
  term?: Partial<TermOptions>;
  /** Events per extension and vault per minute (a server part that writes on every change cannot run in circles). */
  eventsPerMinute?: number;
  /** Scheduler tick; 0 = no timer (tests run schedules by hand). */
  scheduleTickMs?: number;
  /** Sandboxes at the same time (default 24; tests use fewer). */
  maxSandboxes?: number;
}

const SECRET_NAME = /^[a-z0-9_-]{1,40}$/;
/** 24 × 32 MB of heap (DEFAULT_SANDBOX) = 768 MB at most (review 6.9c). */
const MAX_SANDBOXES = 24;
/** Invocations that may wait for a free sandbox when all are busy. */
const MAX_WAITING = 64;
/** Calls of the page parts per person and extension per minute, on the server (review 6.9: the page limit alone was advisory). */
const RPC_PER_MINUTE = 600;

export class ExtensionService {
  readonly catalog: Catalog;
  readonly rights: Rights;
  readonly terminal: TerminalService;
  /** 7.1: how Claude Code in a terminal reaches the person's notes (loopback MCP gateway). */
  readonly agentGate: AgentGate;
  readonly scheduler: Scheduler;
  private readonly sandboxes = new Map<string, Sandbox>();
  /** Invocations that hold a sandbox now (handed out, not yet finished): such a sandbox is never evicted. */
  private readonly inUse = new Map<string, number>();
  private waiters: (() => void)[] = [];
  private readonly trackers = new Map<string, ChangeTracker>();
  private readonly eventBudget = new Map<string, { minute: number; n: number }>();
  private readonly sandboxOpts: SandboxOptions;
  private readonly offChange: () => void;
  private readonly deps: RpcDeps;
  /** One queue per vault (review 6.9c: a slow extension in one vault held up the events of all others). */
  private readonly eventQueues = new Map<string, Promise<void>>();

  constructor(
    private readonly service: Service,
    readonly store: ExtStore,
    private readonly opts: ExtOptions = {},
    dataDir = '',
  ) {
    this.catalog = opts.catalog ?? defaultCatalog();
    this.rights = new Rights(this.catalog, store, service.vaults, (userId, extId) => {
      const m = Object.hasOwn(EXTENSION_MODULE, extId) ? EXTENSION_MODULE[extId] : undefined;
      return !m || service.users.moduleOn(userId, m);
    });
    this.sandboxOpts = { ...DEFAULT_SANDBOX, ...opts.sandbox };
    const termOpts: TermOptions = { ...DEFAULT_TERM, dataDir, ...opts.term };
    this.agentGate = new AgentGate(service, store);
    this.terminal = new TerminalService(service, store, this.rights, termOpts, this.agentGate);
    this.scheduler = new Scheduler(this, termOpts, opts.scheduleTickMs ?? 30_000);
    this.deps = {
      service,
      store,
      net: opts.net ?? realNet,
      agent: agentGate(() => this.terminal.mode()),
      callServer: (actor, name, args) => this.callServer(actor, name, args),
      schedules: {
        list: (actor) => this.scheduler.list(actor),
        set: (actor, args) => this.scheduler.set(actor, args),
        runNow: (actor, id) => this.scheduler.runNow(actor, id),
      },
      claudeSecrets: (userId, extId) => this.claudeSecrets(userId, extId),
      log: (actor, msg) => {
        if (process.env.BSA_EXT_DEBUG === '1') console.warn(`[ext ${actor.extId}] ${msg.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ').slice(0, 300)}`);
      },
    };
    for (const [id, v] of Object.entries(store.state.vaults)) if (!v.restricted && Object.keys(v.enabled).length > 0) this.track(id);
    this.offChange = service.notes.onChange((vaultId) => {
      const next = (this.eventQueues.get(vaultId) ?? Promise.resolve()).then(() => this.dispatchEvents(vaultId)).catch(() => undefined);
      this.eventQueues.set(vaultId, next);
      void next.then(() => {
        if (this.eventQueues.get(vaultId) === next) this.eventQueues.delete(vaultId);
      });
    });
  }

  /** Follows the change feed of a vault from now on (when an extension is switched on, and at start). */
  private track(vaultId: string): void {
    if (this.trackers.has(vaultId) || !this.service.vaults.vault(vaultId)) return;
    this.trackers.set(vaultId, new ChangeTracker(this.service.vaults.store(vaultId)));
  }

  close(): void {
    this.offChange();
    this.scheduler.stop();
    this.terminal.closeAll();
    for (const s of this.sandboxes.values()) s.close();
    this.sandboxes.clear();
    this.wake();
  }

  /** Waits until queued events of every vault are handed out (tests). */
  async settled(): Promise<void> {
    while (this.eventQueues.size > 0) await Promise.all([...this.eventQueues.values()]);
  }

  // ---- acting ----

  actor(p: Principal, vaultId: string, extId: string, via: 'page' | 'guest'): Actor {
    const eff = this.rights.effective(p, vaultId, extId);
    return { principal: p, vaultId, extId, manifest: eff.manifest, perms: eff.perms, via };
  }

  /** A call of the page part (REST). */
  rpc(p: Principal, vaultId: string, extId: string, method: string, args: unknown): Promise<unknown> {
    if (!this.spend(`rpc:${p.userId}:${extId}`, RPC_PER_MINUTE)) return Promise.reject(new ExtError('busy', 'too many calls'));
    return runRpc(this.deps, this.actor(p, vaultId, extId, 'page'), method, args);
  }

  /**
   * Runs one invocation in the sandbox of this actor. A cap on sandboxes in all (review 6.9: each one holds a worker
   * with its own WebAssembly memory); when the pool is full the longest unused idle sandbox goes. A sandbox with a
   * running invocation is never evicted (review 6.9c: that ended calls of other people); the call waits instead, at
   * most the wall-clock limit of an invocation.
   */
  private async invokeIn(actor: Actor, kind: 'events' | 'calls' | 'schedules', name: string, payload: unknown): Promise<unknown> {
    const key = this.sandboxKey(actor);
    const s = await this.acquire(actor, key);
    try {
      return await s.invoke(kind, name, payload);
    } finally {
      const n = (this.inUse.get(key) ?? 1) - 1;
      if (n > 0) this.inUse.set(key, n);
      else this.inUse.delete(key);
      this.wake();
    }
  }

  private sandboxKey(actor: Actor): string {
    const p = actor.principal;
    return `${actor.vaultId}:${actor.extId}:${p.userId}:${p.claude ? p.keyId : ''}`;
  }

  /** Hands out the sandbox for `key` and counts it as in use (synchronously, so nobody evicts it in between). */
  private async acquire(actor: Actor, key: string): Promise<Sandbox> {
    const deadline = Date.now() + this.sandboxOpts.wallMs;
    for (;;) {
      let s = this.sandboxes.get(key);
      if (s) {
        // Most recently used last, so eviction finds the longest unused one first.
        this.sandboxes.delete(key);
        this.sandboxes.set(key, s);
      } else if (this.sandboxes.size < (this.opts.maxSandboxes ?? MAX_SANDBOXES) || this.evictIdle()) {
        s = this.create(actor, key);
      }
      if (s) {
        this.inUse.set(key, (this.inUse.get(key) ?? 0) + 1);
        return s;
      }
      if (this.waiters.length >= MAX_WAITING || Date.now() >= deadline) throw new ExtError('busy', 'all sandboxes are busy');
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.max(1, deadline - Date.now()));
        t.unref();
        this.waiters.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  }

  /** Closes the longest unused sandbox that nobody uses right now; false when every one is busy. */
  private evictIdle(): boolean {
    for (const [k, s] of this.sandboxes) {
      if (s.active || (this.inUse.get(k) ?? 0) > 0) continue;
      s.close();
      this.sandboxes.delete(k);
      return true;
    }
    return false;
  }

  private wake(): void {
    const all = this.waiters;
    this.waiters = [];
    for (const w of all) w();
  }

  private create(actor: Actor, key: string): Sandbox {
    const p = actor.principal;
    const entry = this.catalog.get(actor.extId);
    if (!entry?.server) throw new ExtError('not_found');
    const s = new Sandbox(
      entry.server,
      // Rights are decided again for every call of the guest: a switch-off or a withdrawn release acts at once.
      (method, args) => runRpc(this.deps, this.actor(p, actor.vaultId, actor.extId, 'guest'), method, args),
      this.sandboxOpts,
      (what, detail) => void this.store.audit({ user: p.userId, ext: actor.extId, vault: actor.vaultId, what: `sandbox.${what}`, detail }).catch(() => undefined),
    );
    this.sandboxes.set(key, s);
    return s;
  }

  async callServer(actor: Actor, name: string, args: unknown): Promise<unknown> {
    try {
      return await this.invokeIn(actor, 'calls', name, args);
    } catch (e) {
      throw sandboxToExt(e);
    }
  }

  /** An MCP tool or CLI command of an extension (declared in its manifest). */
  async command(p: Principal, vaultId: string, extId: string, kind: 'mcp' | 'cli', name: string, input: unknown): Promise<unknown> {
    const actor = this.actor(p, vaultId, extId, 'page');
    const list = kind === 'mcp' ? actor.manifest.contributes.mcp : actor.manifest.contributes.cli;
    if (!list.some((c) => c.name === name)) throw new ExtError('not_found');
    return this.callServer(actor, `${kind}.${name}`, input);
  }

  async invokeSchedule(actor: Actor, id: string, payload: unknown): Promise<unknown> {
    try {
      return await this.invokeIn(actor, 'schedules', id, payload);
    } catch (e) {
      throw sandboxToExt(e);
    }
  }

  // ---- events ----

  private async dispatchEvents(vaultId: string): Promise<void> {
    const v = this.store.vault(vaultId);
    if (v.restricted) return;
    const tracker = this.trackers.get(vaultId);
    if (!tracker) return;
    const events = tracker.next();
    if (events.length === 0) return;
    for (const extId of Object.keys(v.enabled)) {
      const entry = this.catalog.get(extId);
      const grant = this.store.grant(vaultId, extId);
      if (!entry?.server || !grant || !grantMatches(entry.manifest, grant) || entry.manifest.contributes.events.length === 0) continue;
      const p: Principal = { userId: grant.by, keyId: `ext:${extId}`, claude: false };
      let actor: Actor;
      try {
        actor = this.actor(p, vaultId, extId, 'guest');
      } catch {
        continue;
      }
      for (const ev of events) {
        if (!entry.manifest.contributes.events.includes(ev.name) || !this.visible(actor, vaultId, ev)) continue;
        if (!this.spend(`${vaultId}:${extId}`)) {
          void this.store.audit({ user: p.userId, ext: extId, vault: vaultId, what: 'event.dropped', detail: 'too many events' }).catch(() => undefined);
          break;
        }
        await this.invokeIn(actor, 'events', ev.name, ev.name === 'note.renamed' ? { path: ev.path, from: ev.from } : ev.name === 'index.changed' ? {} : { path: ev.path }).catch(() => undefined);
      }
    }
  }

  private visible(actor: Actor, vaultId: string, ev: ExtEvent): boolean {
    if (ev.name === 'index.changed') return actor.perms.has('index:read');
    // With the note's id, so exceptions on single notes count too (review 6.9, R69-8).
    const can = (path: string): boolean => actor.perms.canRead(path) && this.service.vaults.can(actor.principal, vaultId, path, 'read', ev.id);
    return can(ev.path) && (ev.from === undefined || can(ev.from));
  }

  private spend(key: string, max = this.opts.eventsPerMinute ?? 120): boolean {
    const minute = Math.floor(Date.now() / 60_000);
    const b = this.eventBudget.get(key);
    if (!b || b.minute !== minute) {
      this.eventBudget.set(key, { minute, n: 1 });
      return true;
    }
    b.n++;
    return b.n <= max;
  }

  // ---- management ----

  private vaultOwner(p: Principal, vaultId: string): void {
    if (!this.service.vaults.sees(p, vaultId)) throw new ExtError('not_found');
    if (p.claude || !this.service.vaults.can(p, vaultId, '', 'admin')) throw new ExtError('denied');
  }

  /** The catalogue as one person sees it in one vault (null vault: the admin page). */
  listFor(p: Principal, vaultId: string | null) {
    const vault = vaultId ? this.store.vault(vaultId) : null;
    const mode = this.terminal.mode();
    return {
      restricted: vault ? vault.restricted : true,
      terminal: mode.kind === 'off' ? { available: false, reason: mode.reason } : { available: true, mode: mode.kind },
      // 7.1: the session limits and the free memory, only on the admin page (server-wide numbers, review 7.1).
      ...(vaultId === null ? { limits: this.terminal.limits() } : {}),
      extensions: this.catalog.list().map(({ manifest, bundled }) => {
        const grant = vault && Object.hasOwn(vault.enabled, manifest.id) ? vault.enabled[manifest.id] : undefined;
        const high = PermissionSet.parse(manifest.permissions).highPrivilege();
        return {
          manifest,
          bundled,
          highPrivilege: high,
          approvedForMe: this.rights.approved(manifest.id, p.userId, high),
          enabled: grant !== undefined,
          current: grant !== undefined && grantMatches(manifest, grant),
          confirmed: grant ? { perms: grant.perms, version: grant.version, at: grant.at } : null,
          claudeSecrets: this.claudeSecrets(p.userId, manifest.id),
        };
      }),
    };
  }

  /** What the page needs to load the extensions running for this person here. */
  contributions(p: Principal, vaultId: string) {
    const v = this.store.vault(vaultId);
    if (v.restricted || p.claude) return [];
    const out: { manifest: Manifest; perms: string[]; settings: Record<string, unknown> }[] = [];
    for (const id of Object.keys(v.enabled)) {
      try {
        const eff = this.rights.effective(p, vaultId, id);
        out.push({ manifest: eff.manifest, perms: eff.perms.strings(), settings: {} });
      } catch {
        /* not current or not visible */
      }
    }
    return out;
  }

  async setRestricted(p: Principal, vaultId: string, on: boolean): Promise<void> {
    this.vaultOwner(p, vaultId);
    await this.store.setVault(vaultId, (v) => {
      v.restricted = on;
    });
    if (on) this.dropSandboxes(vaultId);
    this.scheduler.sweep();
    await this.store.audit({ user: p.userId, ext: '', vault: vaultId, what: 'restricted', detail: on ? 'on' : 'off' });
  }

  /** Switches an extension on with exactly the rights the owner saw in the dialog. */
  async enable(p: Principal, vaultId: string, extId: string, perms: unknown): Promise<void> {
    this.vaultOwner(p, vaultId);
    const entry = this.catalog.get(extId);
    if (!entry) throw new ExtError('not_found');
    const m = entry.manifest;
    // Compared as sets (review 6.9, R69-7: a repeated right stood in for a missing one).
    const confirmed = Array.isArray(perms) && perms.every((x) => typeof x === 'string') ? new Set(perms as string[]) : null;
    if (!confirmed || confirmed.size !== (perms as string[]).length || confirmed.size !== m.permissions.length || !m.permissions.every((x) => confirmed.has(x))) throw new ExtError('bad_request', 'the confirmed rights must be exactly the declared ones');
    // Every high-privilege right must be among those the admin released for this person (review 6.9c, R69C-2).
    const high = m.permissions.map(parsePermission).filter(isHighPrivilege).map(permissionString);
    if (!this.rights.approved(extId, p.userId, high)) throw new ExtError('admin_approval_required');
    await this.store.setVault(vaultId, (v) => {
      if (v.restricted) throw new ExtError('denied', 'restricted mode is on');
      Object.defineProperty(v.enabled, extId, { value: { perms: [...m.permissions], version: m.version, by: p.userId, at: new Date().toISOString() }, enumerable: true, writable: true, configurable: true });
    });
    this.track(vaultId);
    await this.store.audit({ user: p.userId, ext: extId, vault: vaultId, what: 'enabled', detail: m.permissions.join(' ') });
  }

  async disable(p: Principal, vaultId: string, extId: string): Promise<void> {
    this.vaultOwner(p, vaultId);
    await this.store.setVault(vaultId, (v) => {
      delete v.enabled[extId];
    });
    this.dropSandboxes(vaultId, extId);
    this.terminal.sweep();
    this.scheduler.sweep();
    await this.store.audit({ user: p.userId, ext: extId, vault: vaultId, what: 'disabled', detail: '' });
  }

  private dropSandboxes(vaultId: string, extId?: string): void {
    for (const [k, s] of this.sandboxes) {
      if (extId === undefined ? k.startsWith(`${vaultId}:`) : k.startsWith(`${vaultId}:${extId}:`)) {
        s.close();
        this.sandboxes.delete(k);
      }
    }
    this.wake();
  }

  /**
   * Admin: release the high-privilege rights of the current version of an extension for exactly these persons (others
   * lose theirs). The release names the rights (review 6.9c, R69C-2); `perms`, when given, must be the rights the admin
   * saw. Sessions and running programs that lost their right end at once.
   */
  async setApproval(extId: string, users: unknown, by = '', perms?: unknown): Promise<void> {
    const entry = this.catalog.get(extId);
    if (!entry) throw new ExtError('not_found');
    if (!Array.isArray(users) || users.length > 500 || !users.every((u) => typeof u === 'string' && this.service.users.user(u) !== null)) throw new ExtError('bad_request');
    const high = PermissionSet.parse(entry.manifest.permissions).highPrivilege();
    if (perms !== undefined && (!Array.isArray(perms) || perms.length !== high.length || !high.every((x) => perms.includes(x)))) throw new ExtError('conflict', 'the rights changed, look again');
    const list = [...new Set(users as string[])];
    await this.store.update((s) => {
      const next = Object.create(null) as Record<string, string[]>;
      for (const u of list) next[u] = [...high];
      Object.defineProperty(s.admin.approvals, extId, { value: next, enumerable: true, writable: true, configurable: true });
    });
    this.terminal.sweep();
    this.scheduler.sweep();
    await this.store.audit({ user: by, ext: extId, vault: '', what: 'approval', detail: `${high.join(' ')} for ${list.length} person(s)` });
  }

  async setAdmin(patch: Record<string, unknown>): Promise<Readonly<AdminExtState>> {
    await this.store.update((s) => {
      if (patch.unisolated !== undefined) {
        if (typeof patch.unisolated !== 'boolean') throw new ExtError('bad_request');
        s.admin.unisolated = patch.unisolated;
      }
      if (patch.programs !== undefined) {
        const p = patch.programs;
        if (typeof p !== 'object' || p === null || Array.isArray(p) || Object.keys(p).length > 20) throw new ExtError('bad_request');
        const next: Record<string, string> = Object.create(null) as Record<string, string>;
        for (const [k, v] of Object.entries(p as Record<string, unknown>)) {
          if (!/^[a-z0-9][a-z0-9._-]{0,39}$/.test(k) || typeof v !== 'string' || v.length > 400 || !/^(\/|[A-Za-z]:\\)/.test(v) || v.includes('..')) throw new ExtError('bad_request');
          next[k] = v;
        }
        s.admin.programs = next;
      }
      if (patch.sessionsAuto !== undefined) {
        if (typeof patch.sessionsAuto !== 'boolean') throw new ExtError('bad_request');
        s.admin.sessionsAuto = patch.sessionsAuto;
      }
      if (patch.claudeOn !== undefined) {
        if (typeof patch.claudeOn !== 'string' || !(CLAUDE_ON as readonly string[]).includes(patch.claudeOn)) throw new ExtError('bad_request');
        s.admin.claudeOn = patch.claudeOn as ClaudeOn;
      }
      for (const k of ['maxPerUser', 'maxSessions'] as const) {
        const v = patch[k];
        if (v === undefined) continue;
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100) throw new ExtError('bad_request');
        s.admin[k] = v;
      }
    });
    this.terminal.sweep();
    this.scheduler.sweep();
    return this.store.admin;
  }

  // ---- settings and secrets ----

  async settings(p: Principal, vaultId: string, extId: string): Promise<Record<string, unknown>> {
    const actor = this.actor(p, vaultId, extId, 'page');
    const d = await this.store.data(vaultId, extId);
    const mine = d.settings[p.userId] ?? {};
    return Object.fromEntries(actor.manifest.contributes.settings.map((s) => [s.key, Object.hasOwn(mine, s.key) ? mine[s.key] : s.default]));
  }

  async putSettings(p: Principal, vaultId: string, extId: string, values: unknown): Promise<Record<string, unknown>> {
    const actor = this.actor(p, vaultId, extId, 'page');
    if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new ExtError('bad_request');
    const clean: Record<string, unknown> = {};
    for (const def of actor.manifest.contributes.settings) {
      const v = (values as Record<string, unknown>)[def.key];
      if (v === undefined) continue;
      if (!settingOk(def, v)) throw new ExtError('bad_request', `bad value for ${def.key}`);
      clean[def.key] = v;
    }
    await this.store.changeData(vaultId, extId, (d) => {
      Object.defineProperty(d.settings, p.userId, { value: { ...(d.settings[p.userId] ?? {}), ...clean }, enumerable: true, writable: true, configurable: true });
    });
    return this.settings(p, vaultId, extId);
  }

  /** Has the person let requests of this extension carry their secrets when Claude runs a command? */
  claudeSecrets(userId: string, extId: string): boolean {
    const list = Object.hasOwn(this.store.state.claudeSecrets, userId) ? this.store.state.claudeSecrets[userId] : undefined;
    return Array.isArray(list) && list.includes(extId);
  }

  /** The person's switch "Claude may use the secrets of this extension" (browser only, never for a Claude key). */
  async setClaudeSecrets(p: Principal, extId: string, allow: unknown): Promise<void> {
    if (p.claude) throw new ExtError('denied');
    if (typeof allow !== 'boolean') throw new ExtError('bad_request');
    if (!this.catalog.get(extId)) throw new ExtError('not_found');
    await this.store.update((s) => {
      const cur = new Set(Object.hasOwn(s.claudeSecrets, p.userId) ? (s.claudeSecrets[p.userId] ?? []) : []);
      if (allow) cur.add(extId);
      else cur.delete(extId);
      Object.defineProperty(s.claudeSecrets, p.userId, { value: [...cur], enumerable: true, writable: true, configurable: true });
    });
    await this.store.audit({ user: p.userId, ext: extId, vault: '', what: 'claude-secrets', detail: allow ? 'on' : 'off' });
  }

  secretNames(p: Principal): Promise<string[]> {
    if (p.claude) throw new ExtError('denied');
    return this.store.secretNames(p.userId);
  }

  async setSecret(p: Principal, name: string, value: string | null): Promise<void> {
    if (p.claude) throw new ExtError('denied');
    if (!SECRET_NAME.test(name)) throw new ExtError('bad_request', 'bad name');
    if (value !== null && (value.length === 0 || value.length > 4000 || /[\r\n\0]/.test(value))) throw new ExtError('bad_request', 'bad value');
    await this.store.setSecret(p.userId, name, value);
    // The name only, never the value (review 6.9c, R69C-1: secret changes are security entries).
    await this.store.audit({ user: p.userId, ext: '', vault: '', what: value === null ? 'secret.deleted' : 'secret.set', detail: name });
  }

  // ---- lifecycle of vaults and users ----

  async dropVault(vaultId: string): Promise<void> {
    this.dropSandboxes(vaultId);
    this.trackers.delete(vaultId);
    await this.store.dropVault(vaultId);
  }

  async dropUser(userId: string): Promise<void> {
    for (const [k, s] of this.sandboxes) {
      if (k.split(':')[2] === userId) {
        s.close();
        this.sandboxes.delete(k);
      }
    }
    await this.store.dropUser(userId);
    this.terminal.sweep();
    this.scheduler.sweep();
  }
}

function settingOk(def: SettingDef, v: unknown): boolean {
  switch (def.type) {
    case 'boolean':
      return typeof v === 'boolean';
    case 'string':
      return typeof v === 'string' && v.length <= def.maxLength;
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) && v >= def.min && v <= def.max;
    case 'choice':
      return typeof v === 'string' && def.options.includes(v);
  }
}

function sandboxToExt(e: unknown): ExtError {
  if (e instanceof ExtError) return e;
  if (e instanceof SandboxError) {
    if (e.code === 'limit' || e.code === 'timeout') return new ExtError('limit', e.code);
    if (e.code === 'busy') return new ExtError('busy');
    if (e.code === 'no_handler') return new ExtError('not_found', 'no handler');
    if (e.code === 'guest') return new ExtError('bad_request', e.message.slice(0, 300));
    return new ExtError('unavailable', e.code);
  }
  return new ExtError('unavailable');
}
