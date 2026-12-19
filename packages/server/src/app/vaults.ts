import { randomBytes } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { decrypt, encrypt } from '../crypto/envelope.js';
import type { Keyrings } from './keyrings.js';
import { IndexDb } from '../index/index-db.js';
import { INDEX_DB_FILE, VaultIndex } from '../index/vault-index.js';
import { CHAT_DB_FILE, ChatLog } from '../storage/chat.js';
import { NewerSqliteError } from '../storage/sqlite.js';
import { CrdtSlot } from '../storage/crdt.js';
import { NoteStore } from '../storage/notes.js';
import { AttachmentInfo } from '../storage/attachment-info.js';
import { newId, type ClaudeAccess, type ClaudeRule, type Directory, type DirectoryState, type RuleRole, type VaultRec, type VaultRole } from '../users/directory.js';
import type { FileMeta, FileStore } from '../vault/files.js';
import { copyFolderRules, dropFolderRules, type FolderRuleLike, type RuleRanks } from '../vaults/follow.js';
import { RANK, CLAUDE_RANK, CLAUDE_BY_RANK, ROLE_BY_RANK, accessOf, allowed, claudeAccessOf, claudeDefault, claudeRulesOf, claudeAtLeast, claudeSeesVault, inFolder, ownsVault, roleAccess, seesVault, type Access, type Operation } from '../vaults/acl.js';

type FolderRule = DirectoryState['rules'][number] & { folder: string };

/**
 * Vaults (6.0): each vault has its own data key (sealed with the master key), its own note store, index and CRDT
 * slot. Memberships, rights exceptions and Claude rules live in the directory; every check goes through `acl.ts`.
 * Attachments stay in the one content-addressed store and are assigned to the vaults that use them.
 */

export interface Principal {
  userId: string;
  keyId: string;
  /** Set for a Claude (MCP) connection: its own rules cut down the user's rights. */
  claude: boolean;
}

export class VaultError6 extends Error {
  constructor(readonly code: 'not_found' | 'forbidden' | 'exists' | 'invalid' | 'last_owner') {
    super(code);
  }
}

const KEY_AAD = (id: string): Buffer => Buffer.from(`backsaide:vaultkey:${id}`);
export const MAX_NAME = 80;
/** An attachment younger than this is never cleaned up (it was just uploaded and the note that uses it may follow). */
export const GC_GRACE_MS = 24 * 3600 * 1000;

interface Open {
  rec: VaultRec;
  key: Buffer;
  store: NoteStore;
  index: VaultIndex;
  crdt: CrdtSlot;
  /** 7.5: the chat of a shared vault (personal vaults have none). */
  chat: ChatLog | null;
  /** 8.2.2: name and time of each attachment's upload into this vault. */
  info: AttachmentInfo;
}

export class VaultService {
  private readonly open = new Map<string, Open>();
  /** Set by the service (6.1): keeps the keyrings of the members current. */
  keyrings: Keyrings | null = null;
  /** Set by the real-time layer (6.2): open rooms write their state with a new key, and close when a vault goes. */
  live: { rekeyed(vaultId: string): Promise<void>; removed(vaultId: string): void } | null = null;

  constructor(
    private readonly dataDir: string,
    private readonly master: Buffer,
    readonly directory: Directory,
    private readonly files: FileStore,
  ) {}

  get dir(): Readonly<DirectoryState> {
    return this.directory.data;
  }

  static vaultDir(dataDir: string, id: string): string {
    return join(dataDir, 'vaults', id);
  }

  static sealKey(master: Buffer, id: string, key: Buffer): string {
    return encrypt(master, key, KEY_AAD(id)).toString('base64');
  }

  async openAll(): Promise<void> {
    for (const rec of this.dir.vaults) await this.openVault(rec);
    await this.moveFileInfo();
    // A change of key that was due but did not finish (crash, full disk) is done now (review 6.1, M1).
    for (const rec of [...this.dir.vaults]) if (rec.rotatePending) await this.rotate(rec.id);
  }

  /** Marks vaults whose key must change (written together with the change of members that makes it due). */
  static markRotation(s: DirectoryState, vaultIds: string[]): void {
    for (const v of s.vaults) if (vaultIds.includes(v.id)) v.rotatePending = true;
  }

  private async openVault(given: VaultRec): Promise<Open> {
    const have = this.open.get(given.id);
    if (have) return have;
    const dir = VaultService.vaultDir(this.dataDir, given.id);
    // A change of the data key that a crash interrupted: once the new key is recorded (prevKey set), the new files
    // are put in place; before that, half-written new files are thrown away.
    if (given.prevKey !== undefined) {
      // 7.5: the chat cannot be rebuilt from the notes; what is still under the old key is written with the new one.
      // 8.2.2: so are the attachment names.
      const oldKey = decrypt(this.master, Buffer.from(given.prevKey, 'base64'), KEY_AAD(given.id));
      const newKey = decrypt(this.master, Buffer.from(given.sealedKey, 'base64'), KEY_AAD(given.id));
      if (given.kind === 'shared') (await VaultService.openChat(join(dir, CHAT_FILE), given.id, newKey, oldKey))?.close();
      await AttachmentInfo.open(dir, given.id, newKey, oldKey);
      await NoteStore.finishRekey(join(dir, 'notes'));
      await rm(join(dir, 'index.bin'), { force: true });
      await IndexDb.remove(join(dir, INDEX_DB_FILE));
      await rm(join(dir, 'crdt'), { recursive: true, force: true });
      await this.directory.update((s) => {
        const v = s.vaults.find((x) => x.id === given.id);
        if (v) delete v.prevKey;
      });
    } else await rm(join(dir, 'notes.new'), { recursive: true, force: true });
    const rec = this.vault(given.id) ?? given;
    const key = decrypt(this.master, Buffer.from(rec.sealedKey, 'base64'), KEY_AAD(rec.id));
    const store = await NoteStore.open(join(dir, 'notes'), key);
    const index = await VaultIndex.attach(store, dir, key);
    const chat = rec.kind === 'shared' ? await VaultService.openChat(join(dir, CHAT_FILE), rec.id, key) : null;
    // Expired messages go at the start too, not only with the next hourly round (7.5).
    await chat?.purge(Date.now(), chatDaysOf(rec)).catch(() => undefined);
    const info = await AttachmentInfo.open(dir, rec.id, key);
    const o: Open = { rec, key, store, index, crdt: new CrdtSlot(join(dir, 'crdt'), key), chat, info };
    this.open.set(rec.id, o);
    return o;
  }

  /**
   * 7.5.1: the chat of a shared vault, or null when its file was written by a newer version (rollback): the file is
   * left as it is and the chat of that vault is unavailable (said in the log), the vault itself opens.
   */
  private static async openChat(file: string, vaultId: string, key: Buffer, oldKey?: Buffer): Promise<ChatLog | null> {
    try {
      return await ChatLog.open(file, vaultId, key, oldKey);
    } catch (e) {
      if (!(e instanceof NewerSqliteError)) throw e;
      console.error(`backsAIde: the chat of vault ${vaultId} was written by a newer version (schema ${e.version}, this version knows ${e.known}); it is kept as it is and stays unavailable until that version runs again.`);
      return null;
    }
  }

  private get(id: string): Open {
    const o = this.open.get(id);
    if (!o) throw new VaultError6('not_found');
    return o;
  }

  store(id: string): NoteStore {
    return this.get(id).store;
  }

  index(id: string): VaultIndex {
    return this.get(id).index;
  }

  crdt(id: string): CrdtSlot {
    return this.get(id).crdt;
  }

  /** 7.5: the chat of a shared vault, null for a personal vault. */
  chat(id: string): ChatLog | null {
    return this.get(id).chat;
  }

  vault(id: string): VaultRec | null {
    return this.dir.vaults.find((v) => v.id === id) ?? null;
  }

  personalOf(userId: string): VaultRec | null {
    return this.dir.vaults.find((v) => v.kind === 'personal' && v.ownerId === userId) ?? null;
  }

  async flush(): Promise<void> {
    for (const o of this.open.values()) await o.index.flush();
  }

  close(): void {
    for (const o of this.open.values()) {
      o.index.close();
      o.chat?.close();
    }
  }

  // ---- rights ----

  /** The one check every route, tool and query uses. */
  can(p: Principal, vaultId: string, path: string, op: Operation, noteId?: string): boolean {
    if (!this.vault(vaultId)) return false;
    return allowed(this.dir, { userId: p.userId, ...(p.claude ? { claudeKey: p.keyId } : {}) }, vaultId, path, op, noteId);
  }

  /** A read filter for index queries. */
  reader(p: Principal, vaultId: string): (n: { id: string; path: string }) => boolean {
    return (n) => this.can(p, vaultId, n.path, 'read', n.id);
  }

  sees(p: Principal, vaultId: string): boolean {
    if (!this.vault(vaultId) || !seesVault(this.dir, p.userId, vaultId)) return false;
    return !p.claude || claudeSeesVault(this.dir, p.keyId, vaultId, p.userId);
  }

  /**
   * Review 7.2 (finding 1): what a caller may do with the person's Vorgänge. They hold texts from every vault, so a
   * Claude connection gets them only where it may see at least one vault as a whole: the best right it has at the top
   * of a vault it sees with no folder of that vault closed to it. Everybody else (browser, app) may do everything.
   *
   * Review 8.2 (C1): the cockpit's output in a Vorgang can quote any vault and folder the person can read, so another
   * Claude connection must also be able to read all of them: every vault the person is a member of, at the top and in
   * every folder it has a rule for. Otherwise it gets nothing. The cockpit's own agent key (`cockpitKey`) stays on the
   * rule of 7.2: what it reads there it could read in the notes itself.
   */
  vorgaengeAccess(p: Principal, cockpitKey = false): ClaudeAccess {
    if (!p.claude) return 'write';
    // The connection's rules in each vault the person is a member of, worked out once.
    const rulesOf = new Map(this.dir.vaults.filter((v) => seesVault(this.dir, p.userId, v.id)).map((v) => [v.id, claudeRulesOf(this.dir, p.keyId, v.id, p.userId)] as const));
    if (!cockpitKey && !claudeAtLeast(this.claudeLeast(p.userId, rulesOf), 'read')) return 'none';
    let best: ClaudeAccess = 'none';
    for (const v of this.dir.vaults) {
      if (!this.sees(p, v.id)) continue;
      if (rulesOf.get(v.id)?.some((r) => r.folder !== '' && r.access === 'none')) continue;
      // At the top of the vault, for the person and the connection together.
      const top: ClaudeAccess = this.can(p, v.id, '', 'overwrite') ? 'write' : this.can(p, v.id, '', 'append') ? 'append' : this.can(p, v.id, '', 'read') ? 'read' : 'none';
      if (claudeAtLeast(top, best)) best = top;
    }
    return best;
  }

  /**
   * The least a Claude connection may do anywhere in the vaults its person is a member of: its right at the top of each
   * vault (rule or default) and every folder rule of it count. 'none' when the person has no vault. `rulesOf`: the
   * connection's rules per vault of the person.
   */
  private claudeLeast(userId: string, rulesOf: ReadonlyMap<string, readonly ClaudeRule[]>): ClaudeAccess {
    let least: ClaudeAccess | null = null;
    for (const [vaultId, rules] of rulesOf) {
      const here = rules.map((r) => r.access);
      // Without a rule at the top, the vault's default holds there.
      if (!rules.some((r) => r.folder === '')) here.push(claudeDefault(this.dir, vaultId, userId));
      for (const a of here) if (least === null || CLAUDE_RANK[a] < CLAUDE_RANK[least]) least = a;
    }
    return least ?? 'none';
  }

  /** The vaults a person sees, with their role and access at the top. */
  vaultsFor(p: Principal): { id: string; name: string; kind: 'personal' | 'shared'; role: VaultRole | null; access: Access; claude?: ClaudeAccess }[] {
    return this.dir.vaults
      .filter((v) => this.sees(p, v.id))
      .map((v) => ({
        id: v.id,
        name: v.name,
        kind: v.kind,
        role: this.dir.memberships.find((m) => m.vaultId === v.id && m.userId === p.userId)?.role ?? null,
        access: accessOf(this.dir, p.userId, v.id, ''),
        ...(p.claude ? { claude: claudeAccessOf(this.dir, p.keyId, v.id, '', p.userId) } : {}),
      }))
      // The person's own personal vault first (review 6.4b, R64B-1: a personal vault of somebody else the person is a
      // member of must never be taken for theirs), then personal before shared, then by name.
      .sort((a, b) => {
        const own = (x: typeof a): number => (x.kind === 'personal' && x.role === 'owner' ? 0 : 1);
        if (own(a) !== own(b)) return own(a) - own(b);
        return a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'personal' ? -1 : 1;
      });
  }

  /** Finds a vault by id or (case-insensitive) name among those the person sees. */
  find(p: Principal, ref: string | undefined): VaultRec | null {
    if (ref === undefined || ref === '') {
      const own = this.personalOf(p.userId);
      if (own && this.sees(p, own.id)) return own;
      return this.dir.vaults.find((v) => this.sees(p, v.id)) ?? null;
    }
    const seen = this.dir.vaults.filter((v) => this.sees(p, v.id));
    return seen.find((v) => v.id === ref) ?? seen.find((v) => v.name.toLowerCase() === ref.toLowerCase()) ?? null;
  }

  // ---- managing vaults ----

  async create(name: string, kind: 'personal' | 'shared', ownerId: string): Promise<VaultRec> {
    const clean = cleanName(name);
    if (!clean) throw new VaultError6('invalid');
    if (kind === 'personal' && this.personalOf(ownerId)) throw new VaultError6('exists');
    const id = newId();
    const key = randomBytes(32);
    const rec: VaultRec = { id, name: clean, kind, sealedKey: VaultService.sealKey(this.master, id, key), createdAt: new Date().toISOString(), ...(kind === 'personal' ? { ownerId } : {}) };
    await mkdir(VaultService.vaultDir(this.dataDir, id), { recursive: true });
    await this.directory.update((s) => {
      s.vaults.push(rec);
      s.memberships.push({ vaultId: id, userId: ownerId, role: 'owner' });
    });
    await this.openVault(rec);
    await this.keyrings?.sync(ownerId);
    return rec;
  }

  /**
   * Gives a vault a new data key and encrypts all its notes and versions anew (a member left, review 6.0 finding 4):
   * a copy of the data folder taken later cannot be opened with the key the former member may still have.
   */
  rotate(id: string): Promise<void> {
    // One change of key per vault at a time (review 6.1, L2): two leavers in a row give two complete rotations.
    const prev = this.rotations.get(id) ?? Promise.resolve();
    const run = prev.then(() => this.rotateNow(id), () => this.rotateNow(id));
    const tail = run.catch(() => undefined);
    this.rotations.set(id, tail);
    void tail.then(() => {
      if (this.rotations.get(id) === tail) this.rotations.delete(id);
    });
    return run;
  }

  private readonly rotations = new Map<string, Promise<void>>();

  private async rotateNow(id: string): Promise<void> {
    const o = this.get(id);
    const newKey = randomBytes(32);
    await o.store.rekey(newKey, async () => {
      await this.directory.update((s) => {
        const v = s.vaults.find((x) => x.id === id);
        if (!v) return;
        v.prevKey = v.sealedKey;
        v.sealedKey = VaultService.sealKey(this.master, id, newKey);
      });
    });
    o.key = newKey;
    // Index snapshot and CRDT state follow before the marker goes (review 6.1, L1).
    await o.index.rekey(newKey);
    await o.crdt.rekey(newKey);
    // 7.5: the chat is written with the new key before the marker of the old one goes.
    await o.chat?.rekey(newKey);
    await o.info.rekey(newKey);
    await this.live?.rekeyed(id).catch(() => undefined);
    await this.directory.update((s) => {
      const v = s.vaults.find((x) => x.id === id);
      if (!v) return;
      delete v.prevKey;
      delete v.rotatePending;
    });
    const rec = this.vault(id);
    if (rec) o.rec = rec;
    await this.keyrings?.syncVault(id);
  }

  /** 7.5: how many days chat messages of a shared vault are kept (owners of the vault set it, 1 to 365). */
  async setChatDays(id: string, days: number): Promise<void> {
    if (!Number.isInteger(days) || days < CHAT_DAYS_MIN || days > CHAT_DAYS_MAX) throw new VaultError6('invalid');
    await this.directory.update((s) => {
      const v = s.vaults.find((x) => x.id === id);
      if (!v || v.kind !== 'shared') throw new VaultError6('not_found');
      if (days === CHAT_DAYS_DEFAULT) delete v.chatDays;
      else v.chatDays = days;
    });
    const o = this.open.get(id);
    const rec = this.vault(id);
    if (o && rec) o.rec = rec;
  }

  async rename(id: string, name: string): Promise<void> {
    const clean = cleanName(name);
    if (!clean) throw new VaultError6('invalid');
    await this.directory.update((s) => {
      const v = s.vaults.find((x) => x.id === id);
      if (!v) throw new VaultError6('not_found');
      v.name = clean;
    });
  }

  /**
   * Deletes a vault for good: its notes, versions, index and CRDT state, its rules and memberships. Its key is dropped
   * from the directory, so even a copy of the old files can no longer be opened with the master key. Attachments that
   * no other vault uses are deleted too.
   */
  async remove(id: string): Promise<void> {
    const o = this.open.get(id);
    this.live?.removed(id);
    o?.crdt.close();
    o?.chat?.close();
    o?.index.close();
    // Exactly the attachments this vault was the last one to keep; files of other vaults (or just uploaded) stay.
    const orphaned: string[] = [];
    const members = this.dir.memberships.filter((m) => m.vaultId === id).map((m) => m.userId);
    await this.directory.update((s) => {
      s.vaults = s.vaults.filter((v) => v.id !== id);
      s.memberships = s.memberships.filter((m) => m.vaultId !== id);
      s.rules = s.rules.filter((r) => r.vaultId !== id);
      s.claude = s.claude.filter((r) => r.vaultId !== id);
      if (s.claudeOffers) s.claudeOffers = s.claudeOffers.filter((r) => r.vaultId !== id);
      if (s.homes) for (const k of Object.keys(s.homes)) if (k.startsWith(`${id}:`)) delete s.homes[k];
      for (const [h, vs] of Object.entries(s.files)) {
        if (!vs.includes(id)) continue;
        const rest = vs.filter((v) => v !== id);
        if (rest.length) s.files[h] = rest;
        else {
          delete s.files[h];
          orphaned.push(h);
        }
      }
    });
    this.open.delete(id);
    await rm(VaultService.vaultDir(this.dataDir, id), { recursive: true, force: true });
    for (const h of orphaned) await this.files.remove(h);
    for (const u of members) await this.keyrings?.sync(u);
  }

  async setMember(vaultId: string, userId: string, role: VaultRole | null): Promise<void> {
    const v = this.vault(vaultId);
    if (!v) throw new VaultError6('not_found');
    if (!this.dir.users.some((u) => u.id === userId)) throw new VaultError6('not_found');
    // A personal vault belongs to one person: nobody else becomes its owner, and its owner cannot be removed.
    if (v.kind === 'personal' && userId === v.ownerId) throw new VaultError6('last_owner');
    if (v.kind === 'personal' && role === 'owner') throw new VaultError6('invalid');
    const wasMember = this.dir.memberships.some((m) => m.vaultId === vaultId && m.userId === userId);
    await this.directory.update((s) => {
      const owners = s.memberships.filter((m) => m.vaultId === vaultId && m.role === 'owner' && m.userId !== userId);
      if (role !== 'owner' && owners.length === 0) throw new VaultError6('last_owner');
      s.memberships = s.memberships.filter((m) => !(m.vaultId === vaultId && m.userId === userId));
      if (role) s.memberships.push({ vaultId, userId, role });
      // Leaving ends the exceptions too, in the same step (review 6.1, IR-3).
      if (role === null) s.rules = s.rules.filter((r) => !(r.vaultId === vaultId && r.userId === userId));
      // The change of key is due from this moment on, also when the process stops before it is done.
      if (role === null && wasMember) VaultService.markRotation(s, [vaultId]);
    });
    // 7.5: a leaver's read marker in the chat goes with them.
    if (role === null && wasMember) await this.open.get(vaultId)?.chat?.forget(userId).catch(() => undefined);
    // Somebody left: the vault gets a new data key, then every keyring follows (the leaver's loses the vault).
    if (role === null && wasMember && this.open.has(vaultId)) await this.rotate(vaultId);
    await this.keyrings?.sync(userId);
    await this.keyrings?.syncVault(vaultId);
  }

  members(vaultId: string): { userId: string; name: string; role: VaultRole }[] {
    return this.dir.memberships
      .filter((m) => m.vaultId === vaultId)
      .map((m) => ({ userId: m.userId, name: this.dir.users.find((u) => u.id === m.userId)?.name ?? '?', role: m.role }));
  }

  /** Sets or removes (role null) an exception for a user on a folder or a note. */
  async setRule(vaultId: string, userId: string, target: { folder: string } | { noteId: string }, role: RuleRole | null): Promise<void> {
    if (!this.vault(vaultId) || !this.dir.users.some((u) => u.id === userId)) throw new VaultError6('not_found');
    const folder = 'folder' in target ? cleanFolder(target.folder) : undefined;
    if (folder === null || role === 'owner') throw new VaultError6('invalid');
    await this.directory.update((s) => {
      s.rules = s.rules.filter((r) => !(r.vaultId === vaultId && r.userId === userId && ('noteId' in target ? r.noteId === target.noteId : r.folder === folder)));
      if (role) s.rules.push({ vaultId, userId, role, ...('noteId' in target ? { noteId: target.noteId } : { folder: folder ?? '' }) });
    });
  }

  rules(vaultId: string): DirectoryState['rules'] {
    return this.dir.rules.filter((r) => r.vaultId === vaultId);
  }

  async setClaudeRule(keyId: string, vaultId: string, folderRaw: string, access: ClaudeAccess | null): Promise<void> {
    const folder = cleanFolder(folderRaw);
    if (folder === null || !this.vault(vaultId)) throw new VaultError6('invalid');
    await this.directory.update((s) => {
      s.claude = s.claude.filter((r) => !(r.keyId === keyId && r.vaultId === vaultId && r.folder === folder));
      if (access) s.claude.push({ keyId, vaultId, folder, access });
    });
  }

  claudeRules(keyId: string): DirectoryState['claude'] {
    return this.dir.claude.filter((r) => r.keyId === keyId);
  }

  /**
   * Review 8.2 (C5): a folder is renamed or moved (NotesService.moveFolder). Before its notes move, the folder rules of
   * every Claude connection and the folder exceptions of every person on `from` and below are copied to `to`; the old
   * ones go with dropFolderRules once nothing is left in the old folder. A move that stops half-way thus leaves no note
   * without its rule.
   *
   * Review of 8.2.0 (M1): the home folders of the attachments uploaded into `from` or below move to `to` in the same
   * save, so an attachment no note embeds stays under the rules of its folder and does not fall back to the vault default.
   * `mover`: the person who moves (not a Claude connection); rules they may set are not capped (see maySetRulesOf).
   */
  async copyRulesForFolderMove(vaultId: string, from: string, to: string, mover?: string): Promise<void> {
    await this.directory.update((s) => {
      editFolderRules(s, vaultId, (mine, ranks) => copyFolderRules(mine, from, to, ranks), mover);
      if (!s.homes) return;
      const prefix = `${vaultId}:`;
      for (const [k, home] of Object.entries(s.homes)) {
        if (homeIn(k, home, prefix, from)) s.homes[k] = to + home.slice(from.length);
      }
    });
  }

  /** The folder rules on `from` and below go, once no note (also none in the trash) and no attachment is left there. */
  async dropRulesOfFolder(vaultId: string, from: string): Promise<void> {
    const store = this.store(vaultId);
    const paths = [...store.list().map((n) => n.path), ...(await store.trash()).map((t) => t.path)];
    if (paths.some((p) => inFolder(p, from))) return;
    const prefix = `${vaultId}:`;
    if (Object.entries(this.dir.homes ?? {}).some(([k, home]) => homeIn(k, home, prefix, from))) return;
    await this.directory.update((s) => editFolderRules(s, vaultId, (mine) => dropFolderRules(mine, from)));
  }

  /**
   * 7.5.1: a Claude connection allowed again with the same access key replaces the older one (oauth makeClaudeKey).
   * Rules of the older one that limit Claude (at most the default of the vault) apply at once. Rules that would give
   * more (security review 7.5.1: a consent obtained by someone else must not silently get "write" or a shared vault)
   * wait as an offer the person takes over with one click on the rights page. Several older rules for the same place:
   * the strictest wins.
   */
  async inheritClaudeRules(fromKeyIds: string[], toKeyId: string): Promise<void> {
    if (fromKeyIds.length === 0) return;
    await this.directory.update((s) => {
      const best = new Map<string, DirectoryState['claude'][number]>();
      for (const r of s.claude.filter((x) => fromKeyIds.includes(x.keyId))) {
        const k = `${r.vaultId}\u0000${r.folder}`;
        const had = best.get(k);
        if (!had || CLAUDE_RANK[r.access] < CLAUDE_RANK[had.access]) best.set(k, r);
      }
      const offers = (s.claudeOffers ?? []).filter((x) => !fromKeyIds.includes(x.keyId) && x.keyId !== toKeyId);
      for (const r of best.values()) {
        if (s.claude.some((x) => x.keyId === toKeyId && x.vaultId === r.vaultId && x.folder === r.folder)) continue;
        const rule = { keyId: toKeyId, vaultId: r.vaultId, folder: r.folder, access: r.access };
        if (CLAUDE_RANK[r.access] <= CLAUDE_RANK[claudeDefault(s, r.vaultId)]) s.claude.push(rule);
        else offers.push(rule);
      }
      s.claudeOffers = offers;
    });
  }

  claudeOffers(keyId: string): DirectoryState['claude'] {
    return (this.dir.claudeOffers ?? []).filter((r) => r.keyId === keyId);
  }

  /** Takes the offered rules over (accept) or drops them; either way the offer is gone. */
  async answerClaudeOffers(keyId: string, accept: boolean): Promise<void> {
    await this.directory.update((s) => {
      const mine = (s.claudeOffers ?? []).filter((r) => r.keyId === keyId);
      s.claudeOffers = (s.claudeOffers ?? []).filter((r) => r.keyId !== keyId);
      if (!accept) return;
      for (const r of mine) {
        if (!s.vaults.some((v) => v.id === r.vaultId)) continue;
        s.claude = s.claude.filter((x) => !(x.keyId === keyId && x.vaultId === r.vaultId && x.folder === r.folder));
        s.claude.push(r);
      }
    });
  }

  // ---- attachments ----

  /**
   * Adds an attachment to a vault; `folder`: where it was uploaded (kept from the first upload into this vault).
   * `info` (8.2.1, review 8.2 B5): the name and time of the upload into this vault, kept in the vault's own record
   * (8.2.2), so a vault never shows the name or time another person gave the same bytes in another vault. It is written
   * before the attachment counts as the vault's, so the vault never shows it without its own name.
   */
  async assignFile(hash: string, vaultId: string, folder = '', info?: { name: string; at: string }): Promise<void> {
    if ((this.dir.files[hash] ?? []).includes(vaultId)) return;
    // A record left from an earlier assignment that a crash cut short is replaced (or dropped when none is given).
    await this.open.get(vaultId)?.info.change([[hash, info ?? null]]);
    await this.directory.update((s) => {
      s.files[hash] = [...(s.files[hash] ?? []), vaultId];
      if (folder !== '') s.homes = { ...(s.homes ?? {}), [`${vaultId}:${hash}`]: folder };
    });
  }

  /**
   * 8.2.2: the upload records of 8.2.1 move from the directory into each vault's own record, once, at the start. Each
   * vault's record is written first (an entry already there wins), then the directory drops them in one step; a crash in
   * between repeats the move at the next start. Records of attachments no longer in a vault are dropped on the way.
   */
  private async moveFileInfo(): Promise<void> {
    const legacy = this.dir.fileInfo ?? {};
    for (const [id, o] of this.open) {
      const mine = Object.entries(legacy)
        .filter(([k]) => k.startsWith(`${id}:`))
        .map(([k, v]) => [k.slice(id.length + 1), v] as const);
      await o.info.change(mine, true);
      await o.info.keepOnly(new Set(Object.entries(this.dir.files).filter(([, vs]) => vs.includes(id)).map(([h]) => h)));
    }
    if (this.dir.fileInfo) {
      await this.directory.update((s) => {
        delete s.fileInfo;
      });
    }
  }

  /**
   * An attachment as this vault sees it (8.2.1, review 8.2 B5): its own name and time of upload. Without a record for
   * the vault (uploads before 8.2.1) the stored ones are shown only while the file belongs to this vault alone; when other
   * vaults share it, a neutral name and the time the vault was made stand in (they cannot be told apart from another
   * person's upload).
   */
  fileView(vaultId: string, f: FileMeta): FileMeta {
    const info = this.open.get(vaultId)?.info.get(f.hash);
    if (info) return { ...f, name: info.name, createdAt: info.at };
    const shared = (this.dir.files[f.hash] ?? []).some((v) => v !== vaultId);
    if (!shared) return f;
    const ext = /\.[A-Za-z0-9]{1,8}$/.exec(f.name)?.[0] ?? '';
    return { ...f, name: `Anhang-${f.hash.slice(0, 8)}${ext}`, createdAt: this.vault(vaultId)?.createdAt ?? f.createdAt };
  }

  /** The name of an attachment for a person: as the first vault they may read it in sees it, else neutral. */
  fileNameFor(p: Principal, f: FileMeta): string {
    for (const v of this.dir.files[f.hash] ?? []) {
      if (this.open.has(v) && this.can(p, v, this.fileHome(v, f.hash), 'read')) return this.fileView(v, f).name;
    }
    return `Anhang-${f.hash.slice(0, 8)}`;
  }

  /** The folder an attachment was uploaded into ('' = top of the vault). */
  fileHome(vaultId: string, hash: string): string {
    return this.dir.homes?.[`${vaultId}:${hash}`] ?? '';
  }

  filesOf(vaultId: string): FileMeta[] {
    return this.files.list().filter((f) => (this.dir.files[f.hash] ?? []).includes(vaultId)).map((f) => this.fileView(vaultId, f));
  }

  /**
   * The notes of a vault that use an attachment: by hash (`bsa:HASH`) and by file name (`![[name.png]]`, review 6.1 H1:
   * name embeds count as a use, so a picture in a hidden folder stays hidden and cannot be deleted by others).
   */
  notesUsingFile(vaultId: string, hash: string): { id: string; path: string }[] {
    const idx = this.index(vaultId);
    const out = new Map(idx.notesWithAttachment(hash).map((n) => [n.id, n] as const));
    const f = this.files.list().find((x) => x.hash === hash);
    // The stored name and the vault's own name (8.2.1): an embed by either counts as a use.
    for (const name of new Set(f ? [f.name, this.fileView(vaultId, f).name] : [])) for (const n of idx.notesWithFileName(name)) out.set(n.id, n);
    return [...out.values()];
  }

  /**
   * May the person read this attachment (review 6.1, IR-1)? In a vault it belongs to, the person must be allowed to read
   * the folder it was uploaded into and every note that uses it. The most restrictive answer wins: a picture that a
   * hidden note embeds stays hidden, and a note of one's own that names the file never opens it.
   */
  canReadFile(p: Principal, hash: string): boolean {
    for (const v of this.dir.files[hash] ?? []) {
      if (!this.open.has(v)) continue;
      if (!this.can(p, v, this.fileHome(v, hash), 'read')) continue;
      if (this.notesUsingFile(v, hash).every((n) => this.can(p, v, n.path, 'read', n.id))) return true;
    }
    return false;
  }

  /** 9.2.0: bytes of all attachments per vault, in one pass (for the limits and the storage page). */
  fileBytes(): Map<string, number> {
    const out = new Map<string, number>();
    for (const [hash, vaults] of Object.entries(this.dir.files)) {
      const size = this.files.meta(hash)?.size ?? 0;
      for (const v of vaults) out.set(v, (out.get(v) ?? 0) + size);
    }
    return out;
  }

  /** 9.1.0: whether the attachment already belongs to this vault. */
  hasFile(hash: string, vaultId: string): boolean {
    return (this.dir.files[hash] ?? []).includes(vaultId);
  }

  /** Takes an attachment out of a vault; when no vault keeps it, the file itself is deleted. */
  async unassignFile(hash: string, vaultId: string): Promise<boolean> {
    if (!(this.dir.files[hash] ?? []).includes(vaultId)) return false;
    await this.directory.update((s) => {
      const rest = (s.files[hash] ?? []).filter((v) => v !== vaultId);
      if (rest.length) s.files[hash] = rest;
      else delete s.files[hash];
      if (s.homes) delete s.homes[`${vaultId}:${hash}`];
    });
    await this.open.get(vaultId)?.info.change([[hash, null]]);
    if (!this.dir.files[hash]) await this.files.remove(hash);
    return true;
  }

  /**
   * Clean-up of attachments: in every vault, an attachment that no note and no version of a note mentions any more
   * (and that is older than a day) is taken out; files no vault keeps are deleted. `dry` only reports.
   */
  async collectGarbage(dry: boolean, now = Date.now()): Promise<{ removed: { hash: string; name: string; vaults: string[] }[]; bytes: number }> {
    const used = new Map<string, Set<string>>();
    for (const v of this.dir.vaults) used.set(v.id, await this.store(v.id).referencedInHistory());
    const plan: { hash: string; name: string; vaults: string[] }[] = [];
    let bytes = 0;
    for (const f of this.files.list()) {
      if (now - Date.parse(f.createdAt) < GC_GRACE_MS) continue;
      const vaults = this.dir.files[f.hash] ?? [];
      const drop = vaults.filter((v) => !used.get(v)?.has(f.hash));
      if (drop.length === 0 && vaults.length > 0) continue;
      plan.push({ hash: f.hash, name: f.name, vaults: drop });
      if (drop.length === vaults.length) bytes += f.size;
    }
    if (!dry) {
      for (const p of plan) {
        for (const v of p.vaults) await this.unassignFile(p.hash, v);
        if (!this.dir.files[p.hash]) await this.files.remove(p.hash);
      }
    }
    return { removed: plan, bytes };
  }
}

/**
 * Applies `edit` to the folder rules of one vault, one subject at a time: each Claude connection's rules (by key) and
 * each person's folder exceptions (by user). `ranks` orders a rule's right for that subject (see RuleRanks): for a Claude
 * connection the vault default is the fallback, for a person the membership. Null from `edit`: no change.
 */
function editFolderRules(s: DirectoryState, vaultId: string, edit: <R extends FolderRuleLike>(mine: readonly R[], ranks: RuleRanks<R>) => R[] | null, mover?: string): void {
  for (const keyId of new Set(s.claude.filter((r) => r.vaultId === vaultId).map((r) => r.keyId))) {
    const mine = s.claude.filter((r) => r.keyId === keyId && r.vaultId === vaultId);
    const next = edit(mine, {
      rank: (r) => CLAUDE_RANK[r.access],
      fallback: CLAUDE_RANK[claudeDefault(s, vaultId)],
      lower: (r, n) => ({ ...r, access: CLAUDE_BY_RANK[Math.max(0, Math.min(n, CLAUDE_BY_RANK.length - 1))] ?? 'none' }),
      capped: !maySetRulesOf(s, vaultId, mover, { keyId }),
    });
    if (next) s.claude = [...s.claude.filter((r) => !mine.includes(r)), ...next];
  }
  for (const userId of new Set(s.rules.filter((r) => r.vaultId === vaultId && r.folder !== undefined).map((r) => r.userId))) {
    const mine = s.rules.filter((r): r is FolderRule => r.vaultId === vaultId && r.userId === userId && r.folder !== undefined);
    const member = s.memberships.find((m) => m.vaultId === vaultId && m.userId === userId);
    const next = edit(mine, {
      rank: (r) => RANK[roleAccess(r.role)],
      fallback: RANK[roleAccess(member?.role)],
      lower: (r, n) => ({ ...r, role: ROLE_BY_RANK[Math.max(0, Math.min(n, ROLE_BY_RANK.length - 1))] ?? 'none' }),
      capped: !maySetRulesOf(s, vaultId, mover, { userId }),
    });
    if (next) s.rules = [...s.rules.filter((r) => !(mine as DirectoryState['rules']).includes(r)), ...next];
  }
}

/** Is the attachment home `home` (entry `key` of DirectoryState.homes) one of the vault (`prefix`) inside `folder`? */
function homeIn(key: string, home: string, prefix: string, folder: string): boolean {
  return key.startsWith(prefix) && home !== '' && inFolder(home, folder);
}

/**
 * Review of 8.2.0 (M2): may the person who moves a folder set the rules of `subject` themselves? Then those rules
 * travel uncapped. The same checks as the routes that set them (api/rest/v3.ts): a Claude connection's rules only its
 * own person, and opening a vault to Claude only its owners; folder exceptions of people only the vault's admins.
 * No mover (a Claude connection moves, or the server itself): nobody sets rules.
 */
function maySetRulesOf(s: DirectoryState, vaultId: string, mover: string | undefined, subject: { keyId: string } | { userId: string }): boolean {
  if (mover === undefined) return false;
  if ('keyId' in subject) return ownsVault(s, mover, vaultId) && s.devices.some((d) => d.keyId === subject.keyId && d.userId === mover);
  return allowed(s, { userId: mover }, vaultId, '', 'admin');
}

/** 7.5.0: the chat of a shared vault is a SQLite file (see storage/chat.ts). */
export const CHAT_FILE = CHAT_DB_FILE;
export const CHAT_DAYS_DEFAULT = 30;
export const CHAT_DAYS_MIN = 1;
export const CHAT_DAYS_MAX = 365;

/** Days chat messages of a vault are kept. */
export function chatDaysOf(rec: VaultRec): number {
  return rec.chatDays ?? CHAT_DAYS_DEFAULT;
}

function cleanName(raw: string): string {
  return raw.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME);
}

/** A folder prefix as rules use it: no leading or trailing slash, no empty or dot parts. '' is the whole vault. */
export function cleanFolder(raw: string): string | null {
  // 9.1.1: the length check comes first and the trailing trim has a lookbehind (a long `/` run was quadratic, ReDoS).
  // Only a raw value padded with blanks or slashes beyond 300 characters is refused now that used to be trimmed.
  if (raw.length > 300) return null;
  const f = raw.normalize('NFC').trim().replace(/^\/+|(?<!\/)\/+$/g, '');
  if (f === '') return '';
  if (f.length > 300 || /[\u0000\\]/.test(f) || f.split('/').some((s) => s === '' || s === '.' || s === '..')) return null;
  return f;
}

export { inFolder };
