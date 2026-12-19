import { MAIL_ACCOUNT_LIMIT, MAIL_PENDING_LIMIT, MCP_SERVER_LIMIT, SERVER_ONLY, cleanMailAccounts, cleanMailPending, type MailPending, releasedSwitches, cleanMcpServers, type MailAccount, cleanSwitches, moduleOn, modulesFor, type McpServerEntry, type ModuleId, type ModuleSwitches } from '@backsaide/core';
import { DEFAULT_MAX_MEMBERS, MODULE_IDS } from '@backsaide/core';
import { readFile, rename, rm, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';
import { MfaStore } from '../mfa.js';
import { newId, type Device, type Directory, type ServerRole, type User } from '../users/directory.js';
import { VaultError } from '../vault/vault.js';
import { NEUIGKEITEN } from '../neuigkeiten.generated.js';
import { allNews, unseenNews, type NewsEntry, type NewsItem } from '../neuigkeiten.js';
import type { RatingChoice } from '@backsaide/core';
import { nextRating, ratingDue as isRatingDue } from '../bewertung.js';
import { HintWriteLimit, hintView, nextHints, prunedHints, type HintRequest } from '../hinweise.js';
import { VERSION } from '../version.generated.js';

/**
 * Users and their devices (6.0). A user is a person; each access key is one device of exactly one user. The first
 * admin (the owner, also every migrated 5.x server's owner) keeps the 5.x files for the second factor and the
 * settings; every further user has their own second factor (`mfa/<id>.bin`) and settings (`settings/<id>.bin`).
 * Further users join only through a pairing code an admin made for them, and must set up their second factor first.
 */

const SETTINGS_AAD = Buffer.from('backsaide:settings:v1');
// 6.6: room for templates, daily notes and QuickAdd choices per vault.
const MAX_SETTINGS = 64 * 1024;
/** Hard upper end of people on one server (memory and lists); the admin's member limit lies between 1 and this. */
export const MAX_USERS = 200;

/**
 * Keys (devices and Claude connections, without reserve keys) one member may have (7.0). The device list of the server
 * has room for 300, so one member alone must not be able to fill it and lock everybody else out. Admins have no own
 * limit (only the one of the server).
 */
export const MAX_DEVICES_PER_MEMBER = 30;

/** A member already has `MAX_DEVICES_PER_MEMBER` keys (7.0). */
export class DeviceLimitError extends Error {
  constructor(readonly limit: number) {
    super('device limit reached');
  }
}

/** The German text of a refused new key of a member (409 device_limit). */
export function deviceLimitText(limit: number): string {
  return `Du hast schon ${limit} Geräte und Claude-Anbindungen, mehr geht für ein Mitglied nicht. Sperre unter Menü, Schlüssel ein Gerät, das du nicht mehr brauchst, und versuche es dann noch einmal.`;
}

/** A new person would go beyond the member limit the admin set (7.0). */
export class MemberLimitError extends Error {
  constructor(readonly limit: number) {
    super('member limit reached');
  }
}

export class UserService {
  private readonly mfas = new Map<string, MfaStore>();
  /** 8.3.0: the running version and the embedded release notes (tests replace them). */
  news: { current: string; notes: readonly NewsEntry[] } = { current: VERSION, notes: NEUIGKEITEN };

  constructor(
    private readonly dataDir: string,
    private readonly master: Buffer,
    readonly directory: Directory,
    private readonly ownerMfa: MfaStore,
    private readonly mfaNow: (() => number) | undefined,
  ) {}

  users(): User[] {
    return [...this.directory.data.users];
  }

  user(id: string): User | null {
    return this.directory.data.users.find((u) => u.id === id) ?? null;
  }

  /** The first admin: the owner of the server (migrated 5.x owner, or who set up a new server). */
  owner(): User {
    const u = this.directory.data.users.find((x) => x.mfaFile === 'mfa.bin') ?? this.directory.data.users.find((x) => x.role === 'admin');
    if (!u) throw new CryptoError('directory has no admin');
    return u;
  }

  isAdmin(userId: string): boolean {
    return this.user(userId)?.role === 'admin';
  }

  device(keyId: string): Device | null {
    return this.directory.data.devices.find((d) => d.keyId === keyId) ?? null;
  }

  devicesOf(userId: string): Device[] {
    return this.directory.data.devices.filter((d) => d.userId === userId);
  }

  /** The member limit (7.0): highest number of people on this server, the owner included. Set by an admin. */
  maxMembers(): number {
    return this.directory.data.maxMembers ?? DEFAULT_MAX_MEMBERS;
  }

  /** Sets the member limit: a whole number from 1 to MAX_USERS. People already on the server stay. */
  async setMaxMembers(limit: number): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_USERS) throw new VaultError('member limit out of range');
    await this.directory.update((s) => {
      s.maxMembers = limit;
    });
    return limit;
  }

  /** 9.2.0: the most bytes of attachments one vault may hold; null: no limit (the default, owner 19.12.2026). */
  vaultFilesMax(): number | null {
    return this.directory.data.vaultFilesMax ?? null;
  }

  /** Sets (bytes) or removes (null) the limit per vault. Attachments already stored stay. */
  async setVaultFilesMax(bytes: number | null): Promise<void> {
    await this.directory.update((s) => {
      if (bytes === null) delete s.vaultFilesMax;
      else s.vaultFilesMax = bytes;
    });
  }

  async create(name: string, role: ServerRole): Promise<User> {
    const clean = name.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
    if (!clean) throw new VaultError('name missing');
    if (this.directory.data.users.length >= MAX_USERS) throw new VaultError('too many users');
    const id = newId();
    const user: User = { id, name: clean, role, createdAt: new Date().toISOString(), mfaFile: `mfa/${id}.bin`, neuigkeiten: this.news.current };
    await this.directory.update((s) => {
      // Checked inside the one serialised change, so two admins adding people at the same moment cannot both pass it.
      const limit = s.maxMembers ?? DEFAULT_MAX_MEMBERS;
      if (s.users.length >= limit) throw new MemberLimitError(limit);
      // 7.2 (review 7.2b): a second person ends the one-person default; earlier opt-outs do not survive into it.
      if (s.idleOptOut === undefined) for (const u of s.users) delete u.autoAbmeldung;
      s.users.push(user);
    });
    // The second factor is mandatory for every further user.
    const mfa = await this.mfaFor(id);
    await mfa.markRequired();
    return user;
  }

  async update(id: string, change: { name?: string; role?: ServerRole }): Promise<User> {
    return this.directory.update((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw new VaultError('no such user');
      if (change.name !== undefined) {
        const clean = change.name.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
        if (!clean) throw new VaultError('name missing');
        u.name = clean;
      }
      if (change.role !== undefined) {
        if (change.role !== 'admin' && u.role === 'admin' && s.users.filter((x) => x.role === 'admin').length === 1) throw new VaultError('last admin');
        if (u.mfaFile === 'mfa.bin' && change.role !== 'admin') throw new VaultError('owner stays admin');
        u.role = change.role;
      }
      return { ...u };
    });
  }

  /** Presence on or off for this person (6.3); stored with the user, so every device and browser follows it. */
  async setPresence(id: string, on: boolean): Promise<void> {
    await this.directory.update((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw new VaultError('no such user');
      if (on) delete u.presence;
      else u.presence = false;
    });
  }

  /** 7.2: keep the person's agent cockpit sessions as Vorgänge (default) or not; stored with the user. */
  async setVorgaengeSync(id: string, on: boolean): Promise<void> {
    await this.directory.update((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw new VaultError('no such user');
      if (on) delete u.vorgaengeSync;
      else u.vorgaengeSync = false;
    });
  }

  /** 9.1.0: text recognition from photos on (with the time and version of the confirmed notice) or off (default). */
  async setTexterkennung(id: string, on: { at: string; version: string } | null): Promise<void> {
    await this.directory.update((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw new VaultError('no such user');
      if (on) u.texterkennung = { at: on.at, version: on.version };
      else delete u.texterkennung;
    });
  }

  /** 7.2: may Claude connections read and report the person's Vorgänge (default) or not; stored with the user. */
  async setVorgaengeClaude(id: string, on: boolean): Promise<void> {
    await this.directory.update((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw new VaultError('no such user');
      if (on) delete u.vorgaengeClaude;
      else u.vorgaengeClaude = false;
    });
  }

  /** 7.2: the idle sign-out of the person's browser sessions on (default) or off; the caller checks the confirmation. */
  async setAutoAbmeldung(id: string, on: boolean): Promise<void> {
    await this.directory.update((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw new VaultError('no such user');
      if (on) delete u.autoAbmeldung;
      else u.autoAbmeldung = false;
    });
  }

  /** 7.2: may people switch off the idle sign-out? The admin's choice; without one only on a one-person server. */
  idleOptOutAllowed(): boolean {
    const d = this.directory.data;
    return d.idleOptOut ?? d.users.length <= 1;
  }

  /**
   * 7.2: the admin's choice. Forbidding also clears every earlier opt-out (review 7.2b, finding 1): allowing it again
   * later must not silently bring back old opt-outs, perhaps on devices that changed hands in between.
   */
  async setIdleOptOutAllowed(allowed: boolean): Promise<void> {
    await this.directory.update((s) => {
      s.idleOptOut = allowed;
      if (!allowed) for (const u of s.users) delete u.autoAbmeldung;
    });
  }

  // ---- 8.0.0: modules ----

  /** The admin's release per module (missing entries: released, except modules new since 8.1). */
  serverModules(): ModuleSwitches {
    return releasedSwitches(this.directory.data.modules);
  }

  /** Does a freshly set up server still wait for the owner's start suggestion? */
  modulesPending(): boolean {
    return this.directory.data.modulesChosen === false;
  }

  /**
   * The admin releases or withdraws modules (`chosen` ends the wait of a fresh setup) and allows or forbids further MCP
   * servers; one save, none when nothing changes (each save writes the directory twice to the SD card).
   */
  async setServerModules(sw: ModuleSwitches, o: { chosen?: boolean; mcpExtra?: boolean } = {}): Promise<void> {
    const d = this.directory.data;
    const clean = cleanSwitches(sw);
    const changed = Object.entries(clean).some(([k, v]) => d.modules?.[k as ModuleId] !== v);
    const ends = o.chosen === true && d.modulesChosen === false;
    const extra = o.mcpExtra !== undefined && o.mcpExtra !== (d.mcpExtra !== false);
    if (!changed && !ends && !extra) return;
    await this.directory.update((s) => {
      if (changed) s.modules = { ...(s.modules ?? {}), ...clean };
      if (o.chosen) delete s.modulesChosen;
      if (o.mcpExtra === true) delete s.mcpExtra;
      else if (o.mcpExtra === false) s.mcpExtra = false;
    });
  }

  /**
   * 8.0.0: a fresh setup waited for the start suggestion. Since 9.1.19 the setup switches all modules on instead
   * (enableAllModules); only servers set up before that can still be pending, and the tests use this to make that state.
   */
  async markModulesPending(): Promise<void> {
    const d = this.directory.data;
    if (d.modules !== undefined || d.modulesChosen === false) return;
    await this.directory.update((s) => {
      if (s.modules === undefined) s.modulesChosen = false;
    });
  }

  /**
   * 9.1.19 (owner): a fresh setup switches every module on at once instead of asking what the server is for, so it
   * shows everything it can. Commands on the PC and the agent on the computer keep their own switches, off by default.
   * A restored or existing server keeps its choice.
   */
  async enableAllModules(): Promise<void> {
    const d = this.directory.data;
    if (d.modules !== undefined) return;
    await this.directory.update((s) => {
      if (s.modules !== undefined) return;
      s.modules = Object.fromEntries(MODULE_IDS.map((id) => [id, true])) as ModuleSwitches;
      delete s.modulesChosen;
    });
  }

  /** The modules on for this person (admin release and the person's own switches). */
  modulesFor(id: string): Record<ModuleId, boolean> {
    return modulesFor(this.directory.data.modules, this.user(id)?.modules);
  }

  moduleOn(id: string, m: ModuleId): boolean {
    return moduleOn(m, this.directory.data.modules, this.user(id)?.modules);
  }

  /** Changes one person in the directory (8.0.0 module and MCP settings). */
  private withUser(id: string, fn: (u: User) => void): Promise<void> {
    return this.directory.update((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw new VaultError('no such user');
      fn(u);
    });
  }

  /** The person switches released modules on or off for themself (only `false` is kept). */
  async setUserModules(id: string, sw: ModuleSwitches): Promise<void> {
    const changes = (Object.entries(cleanSwitches(sw)) as [ModuleId, boolean][]).filter(([k, v]) => !SERVER_ONLY.has(k) && (this.user(id)?.modules?.[k] !== false) !== v);
    if (!changes.length) return;
    await this.withUser(id, (u) => {
      const next: ModuleSwitches = { ...(u.modules ?? {}) };
      for (const [k, v] of changes) {
        if (v) delete next[k];
        else next[k] = false;
      }
      if (Object.keys(next).length) u.modules = next;
      else delete u.modules;
    });
  }

  /** 8.0.0: the person's further MCP servers (with keys: only for starting Claude, never for the page). */
  mcpServers(id: string): McpServerEntry[] {
    return cleanMcpServers(this.user(id)?.mcpServers ?? []);
  }

  /** 8.0.0 (review N3): the servers Claude gets: none while the admin does not allow further MCP servers. */
  mcpServersForClaude(id: string): McpServerEntry[] {
    return this.mcpExtraAllowed() ? this.mcpServers(id) : [];
  }

  mcpExtraAllowed(): boolean {
    return this.directory.data.mcpExtra !== false;
  }

  /** 8.0.0: adds or replaces one server; `token: null` keeps an existing key, `''` removes it. */
  async putMcpServer(id: string, e: { name: string; url: string; token: string | null }): Promise<void> {
    await this.withUser(id, (u) => {
      const list = cleanMcpServers(u.mcpServers ?? []);
      const old = list.find((x) => x.name === e.name);
      const token = e.token === null ? old?.token : e.token === '' ? undefined : e.token;
      const next = [...list.filter((x) => x.name !== e.name), { name: e.name, url: e.url, ...(token ? { token } : {}) }];
      if (next.length > MCP_SERVER_LIMIT) throw new VaultError('too many');
      u.mcpServers = next;
    });
  }

  async deleteMcpServer(id: string, name: string): Promise<void> {
    if (!(this.user(id)?.mcpServers ?? []).some((x) => x.name === name)) return;
    await this.withUser(id, (u) => {
      const next = (u.mcpServers ?? []).filter((x) => x.name !== name);
      if (next.length) u.mcpServers = next;
      else delete u.mcpServers;
    });
  }

  // ---- 8.1.0: mail accounts ----

  /** The person's mailboxes, with passwords (only for the mail service, never for the page). */
  mailAccounts(id: string): MailAccount[] {
    return cleanMailAccounts(this.user(id)?.mailAccounts ?? []);
  }

  mailAccount(id: string, accountId: string): MailAccount | undefined {
    return this.mailAccounts(id).find((a) => a.id === accountId);
  }

  /** Adds or replaces one mailbox; without `password` an existing one is kept. Claude's reading stays as it was. */
  async putMailAccount(id: string, a: Omit<MailAccount, 'claudeRead' | 'claudeSend'>): Promise<void> {
    await this.withUser(id, (u) => {
      const list = cleanMailAccounts(u.mailAccounts ?? []);
      const old = list.find((x) => x.id === a.id);
      const password = a.password ?? old?.password;
      // Claude's permission stays only for the same mailbox (same address, login and servers; review M1).
      const same = (x: MailAccount['imap'], y: MailAccount['imap']): boolean => x.host === y.host && x.port === y.port && x.security === y.security;
      const keepClaude = old?.claudeRead === true && old.address === a.address && old.user === a.user && same(old.imap, a.imap) && same(old.smtp, a.smtp);
      const entry: MailAccount = { ...a, ...(password ? { password } : {}), ...(keepClaude ? { claudeRead: true as const } : {}), ...(keepClaude && old?.claudeSend === true ? { claudeSend: true as const } : {}) };
      if (!password) delete entry.password;
      const next = old ? list.map((x) => (x.id === a.id ? entry : x)) : [...list, entry];
      if (next.length > MAIL_ACCOUNT_LIMIT) throw new VaultError('too many');
      u.mailAccounts = next;
    });
  }

  /** Claude may (or may no longer) read this mailbox. */
  async setMailClaude(id: string, accountId: string, on: boolean): Promise<void> {
    const a = this.mailAccount(id, accountId);
    if (!a || (a.claudeRead === true) === on) return;
    await this.withUser(id, (u) => {
      u.mailAccounts = cleanMailAccounts(u.mailAccounts ?? []).map((x) => {
        if (x.id !== accountId) return x;
        if (on) return { ...x, claudeRead: true as const };
        // 8.2.0: sending without confirmation goes with it.
        const rest = { ...x };
        delete rest.claudeRead;
        delete rest.claudeSend;
        return rest;
      });
    });
  }

  /** 8.2.0: Claude may (or may no longer) send from this mailbox without the person's confirmation. Needs claudeRead. */
  async setMailClaudeSend(id: string, accountId: string, on: boolean): Promise<boolean> {
    const a = this.mailAccount(id, accountId);
    if (!a || (on && a.claudeRead !== true)) return false;
    if ((a.claudeSend === true) === on) return true;
    await this.withUser(id, (u) => {
      // cleanMailAccounts keeps claudeSend only together with claudeRead (also if "use" went off meanwhile).
      u.mailAccounts = cleanMailAccounts(u.mailAccounts ?? []).map((x) => {
        if (x.id !== accountId) return x;
        const rest = { ...x };
        delete rest.claudeSend;
        return on ? { ...rest, claudeSend: true as const } : rest;
      });
    });
    return true;
  }

  async deleteMailAccount(id: string, accountId: string): Promise<void> {
    if (!this.mailAccount(id, accountId)) return;
    await this.withUser(id, (u) => {
      const next = cleanMailAccounts(u.mailAccounts ?? []).filter((x) => x.id !== accountId);
      if (next.length) u.mailAccounts = next;
      else delete u.mailAccounts;
      const pending = cleanMailPending(u.mailPending ?? []).filter((x) => x.account !== accountId);
      if (pending.length) u.mailPending = pending;
      else delete u.mailPending;
    });
  }

  // ---- 8.2.0: mails Claude prepared ----

  /** Mails waiting for the person's click (expired ones are left out). */
  mailPending(id: string): MailPending[] {
    const accounts = new Set(this.mailAccounts(id).map((a) => a.id));
    return cleanMailPending(this.user(id)?.mailPending ?? []).filter((x) => accounts.has(x.account));
  }

  /**
   * Adds a prepared mail; false when MAIL_PENDING_LIMIT are already waiting. `again`: a mail whose sending failed comes
   * back even over the limit (review 8.2.0 L5: it must not get lost because Claude filled the list meanwhile).
   */
  async addMailPending(id: string, m: MailPending, again = false): Promise<boolean> {
    let ok = false;
    await this.withUser(id, (u) => {
      const list = cleanMailPending(u.mailPending ?? []);
      if (list.length >= MAIL_PENDING_LIMIT && !again) return;
      const entry = cleanMailPending([m])[0];
      if (!entry) return;
      u.mailPending = again ? [entry, ...list] : [...list, entry];
      ok = true;
    });
    return ok;
  }

  /** Takes a prepared mail out (sent or dropped); the removed entry, or undefined. */
  async takeMailPending(id: string, pendingId: string): Promise<MailPending | undefined> {
    if (!(this.user(id)?.mailPending ?? []).some((x) => x.id === pendingId)) return undefined;
    let found: MailPending | undefined;
    // Decided inside the one write: two clicks at once cannot both take (and send) the same mail.
    await this.withUser(id, (u) => {
      const list = cleanMailPending(u.mailPending ?? []);
      found = list.find((x) => x.id === pendingId);
      if (!found) return;
      const next = list.filter((x) => x.id !== pendingId);
      if (next.length) u.mailPending = next;
      else delete u.mailPending;
    });
    return found;
  }

  /** 7.2: are this person's browser sessions free of the idle limit (their choice, and the admin allows it)? */
  idleExempt(id: string): boolean {
    return this.user(id)?.autoAbmeldung === false && this.idleOptOutAllowed();
  }

  /**
   * 7.4.2: the person asks for the longer idle limit (`true`) or withdraws the request / gives the granted time back
   * (`false`). Asking never grants anything; only `grantLongIdle` does.
   */
  async requestLongIdle(id: string, ask: boolean): Promise<void> {
    await this.directory.update((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw new VaultError('no such user');
      if (!ask) delete u.langeAbmeldung;
      else if (u.langeAbmeldung !== 'frei') u.langeAbmeldung = 'beantragt';
    });
  }

  /** 7.4.2: an admin grants the longer idle limit to one person, or refuses / takes it back (works at once). */
  async grantLongIdle(id: string, grant: boolean): Promise<void> {
    await this.directory.update((s) => {
      const u = s.users.find((x) => x.id === id);
      if (!u) throw new VaultError('no such user');
      if (grant) u.langeAbmeldung = 'frei';
      else delete u.langeAbmeldung;
    });
  }

  /** 8.3.0: the owner opens (or closes) the home network for this person's cockpit sessions. */
  async setHeimnetz(id: string, on: boolean): Promise<void> {
    await this.withUser(id, (u) => {
      if (on) u.heimnetz = true;
      else delete u.heimnetz;
    });
  }

  /** 8.3.0: may this person's cockpit sessions reach the home network? */
  heimnetz(id: string): boolean {
    return this.user(id)?.heimnetz === true;
  }

  // ---- 8.3.0: Was ist neu ----

  /** Notes of the versions the person has not confirmed yet, newest first (empty: nothing to show). */
  unseenNews(id: string, lang: 'de' | 'en'): NewsItem[] {
    const u = this.user(id);
    return u ? unseenNews(this.news.notes, u.neuigkeiten, this.news.current, lang) : [];
  }

  /** Every note up to the running version, newest first (Menu, About). */
  allNews(lang: 'de' | 'en'): NewsItem[] {
    return allNews(this.news.notes, this.news.current, lang);
  }

  /** The person confirmed the notes: they have seen everything up to the running version. */
  async markNewsSeen(id: string): Promise<void> {
    const current = this.news.current;
    if (this.user(id)?.neuigkeiten === current) return;
    await this.withUser(id, (u) => {
      u.neuigkeiten = current;
    });
  }

  // ---- 8.8.0: rating prompt (bewertung.ts) ----

  /** Is the rating prompt due for this person now? */
  ratingDue(id: string, now = Date.now()): boolean {
    const u = this.user(id);
    return u ? isRatingDue(u.createdAt, u.bewertung, now) : false;
  }

  /** The person's choice in the prompt; one for all their devices. */
  async setRating(id: string, choice: RatingChoice, now = Date.now()): Promise<void> {
    const u = this.user(id);
    if (!u || nextRating(u.createdAt, u.bewertung, choice, now) === null) return;
    await this.withUser(id, (x) => {
      // Decided again on the record being written: a "Später" from a second device at the same moment cannot undo a
      // final answer that was written just before it.
      const next = nextRating(x.createdAt, x.bewertung, choice, now);
      if (next !== null) x.bewertung = next;
    });
  }

  // ---- 9.0.0: hints the person has seen (hinweise.ts) ----

  /** The hints this person dismissed that are still in force, with their fingerprints. Expired entries are removed. */
  async hintsSeen(id: string, now = Date.now()): Promise<{ id: string; fingerprint: string; until: string | null }[]> {
    await this.pruneHints(id, now);
    return hintView(this.user(id)?.hinweise, now);
  }

  /**
   * Legal check 9.0.0: removes expired hint entries so that nothing expired stays stored (Art. 5 (1) e GDPR) or is left
   * out of the information (Art. 15). Writes only when an entry is to go. Not counted toward the write limit (L3): each
   * such write removes at least one entry, and entries only come in through limited writes.
   */
  async pruneHints(id: string, now = Date.now()): Promise<void> {
    const u = this.user(id);
    if (!u || prunedHints(u.hinweise, now) === null) return;
    await this.withUser(id, (x) => {
      const next = prunedHints(x.hinweise, now);
      if (next === null) return;
      if (next.length > 0) x.hinweise = next;
      else delete x.hinweise;
    });
  }

  private readonly hintWrites = new HintWriteLimit();

  /**
   * The person dismissed a hint; one list for all their devices. Expired entries are dropped on the way.
   * `too_many` (review 9.0.0, L3): the person changed hints too often lately; nothing was written.
   */
  async dismissHint(id: string, r: HintRequest, now = Date.now()): Promise<'ok' | 'too_many'> {
    const u = this.user(id);
    if (!u) return 'ok';
    if (nextHints(u.hinweise, r, now) === null) {
      // A repeat stores nothing, but expired entries next to it still go.
      await this.pruneHints(id, now);
      return 'ok';
    }
    if (!this.hintWrites.take(id, now)) return 'too_many';
    await this.withUser(id, (x) => {
      // Decided again on the record being written (a second device at the same moment).
      const next = nextHints(x.hinweise, r, now);
      if (next !== null) x.hinweise = next;
    });
    return 'ok';
  }

  /** 7.4.2: may this person's browser sessions stay 30 minutes without input (granted by an admin)? */
  longIdleGranted(id: string): boolean {
    return this.user(id)?.langeAbmeldung === 'frei';
  }

  /** Removes the user record, their devices and second factor and settings files. The caller revokes keys and vaults first. */
  async remove(id: string): Promise<void> {
    const u = this.user(id);
    if (!u) return;
    if (u.mfaFile === 'mfa.bin') throw new VaultError('the owner cannot be removed');
    await this.directory.update((s) => {
      s.users = s.users.filter((x) => x.id !== id);
      s.devices = s.devices.filter((d) => d.userId !== id);
      s.memberships = s.memberships.filter((m) => m.userId !== id);
      s.rules = s.rules.filter((r) => r.userId !== id);
    });
    this.mfas.delete(id);
    await rm(join(this.dataDir, u.mfaFile), { force: true });
    await rm(this.settingsPath(id), { force: true });
  }

  async addDevice(d: Device): Promise<void> {
    await this.directory.update((s) => {
      s.devices = s.devices.filter((x) => x.keyId !== d.keyId);
      s.devices.push(d);
    });
  }

  async removeDevice(keyId: string): Promise<void> {
    if (!this.device(keyId)) return;
    await this.directory.update((s) => {
      s.devices = s.devices.filter((d) => d.keyId !== keyId);
      s.claude = s.claude.filter((r) => r.keyId !== keyId);
      if (s.claudeOffers) s.claudeOffers = s.claudeOffers.filter((r) => r.keyId !== keyId);
    });
  }

  async renameDevice(keyId: string, name: string): Promise<void> {
    await this.directory.update((s) => {
      const d = s.devices.find((x) => x.keyId === keyId);
      if (d) d.name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 60) || d.name;
    });
  }

  /** The second factor of a user (opened on first use). */
  async mfaFor(userId: string): Promise<MfaStore> {
    const u = this.user(userId);
    if (!u) throw new CryptoError('no such user');
    if (u.mfaFile === 'mfa.bin') return this.ownerMfa;
    const have = this.mfas.get(userId);
    if (have) return have;
    const store = new MfaStore(this.dataDir, this.mfaNow, u.mfaFile);
    await mkdir(join(this.dataDir, 'mfa'), { recursive: true });
    await store.open(this.master);
    this.mfas.set(userId, store);
    return store;
  }

  /** Settings of a user (the owner keeps settings.bin of 5.x). */
  private settingsPath(userId: string): string {
    const u = this.user(userId);
    return u?.mfaFile === 'mfa.bin' ? join(this.dataDir, 'settings.bin') : join(this.dataDir, 'settings', `${userId}.bin`);
  }

  /** The owner keeps the 5.x binding of settings.bin; files of further users are bound to their user id. */
  private settingsAad(userId: string): Buffer {
    return this.user(userId)?.mfaFile === 'mfa.bin' ? SETTINGS_AAD : Buffer.from(`backsaide:settings:v1:${userId}`);
  }

  async getSettings(userId: string): Promise<Record<string, unknown>> {
    try {
      const parsed: unknown = JSON.parse(decrypt(this.master, await readFile(this.settingsPath(userId)), this.settingsAad(userId)).toString('utf8'));
      return isPlainObject(parsed) ? parsed : {};
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw e;
    }
  }

  async setSettings(userId: string, value: unknown): Promise<void> {
    if (!isPlainObject(value)) throw new VaultError('settings must be an object');
    const text = JSON.stringify(value);
    if (text.length > MAX_SETTINGS) throw new VaultError('settings too large');
    const path = this.settingsPath(userId);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(`${path}.tmp`, encrypt(this.master, Buffer.from(text), this.settingsAad(userId)), { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }
}

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}
