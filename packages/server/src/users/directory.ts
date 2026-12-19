import type { MailAccount, MailPending, McpServerEntry, ModuleSwitches } from '@backsaide/core';
import type { HintSeen } from '../hinweise.js';
import type { Invite } from '../app/invites.js';
import type { ProbeInvite } from '../app/probe.js';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CryptoError, decrypt, encrypt } from '../crypto/envelope.js';
import { syncDir, writeDurable } from '../storage/durable.js';

/**
 * Who is who on the server (6.0): users, their devices (access keys), vaults, memberships, rights exceptions, the
 * rights of Claude connections and which vault an attachment belongs to. One small encrypted document (master key),
 * kept twice with a save counter like the licence state, so a deleted or rolled back file is repaired from the other.
 *
 * Rights between users are enforced by this software, not by cryptography (owner decision 1: the server can read).
 */

export type ServerRole = 'admin' | 'member';
export type VaultRole = 'owner' | 'editor' | 'reader';
export type RuleRole = VaultRole | 'none';
/** What a Claude connection may do in a vault or folder: append means read, create new notes and add to the end. */
export type ClaudeAccess = 'none' | 'read' | 'append' | 'write';
export type DeviceKind = 'app' | 'claude' | 'reserve';

export interface User {
  id: string;
  name: string;
  role: ServerRole;
  createdAt: string;
  /** The first admin uses the server's own second factor file (mfa.bin, as in 5.x); every other user has their own. */
  mfaFile: string;
  /** The user may only sign in after setting up their second factor. */
  disabled?: boolean;
  /** 6.1: the user key (see app/keyrings.ts), sealed with the master key (base64). */
  sealedKey?: string;
  /**
   * 8.2.1: earlier user keys (sealed like `sealedKey`), kept only while some access key of the person still seals one of
   * them (it is sealed again with the current key on its next use, see KeyEntry.rewrap). Then they go.
   */
  prevKeys?: string[];
  /** 6.3: false when the person switched their presence off (others then see neither name nor cursor). Default on. */
  presence?: false;
  /** 7.2: false when the person switched off keeping their cockpit sessions as Vorgänge. Default on. */
  vorgaengeSync?: false;
  /** 7.2: false when Claude connections (MCP, REST) may not read or report the person's Vorgänge. Default on. */
  vorgaengeClaude?: false;
  /**
   * 7.2: false when the person switched off the idle sign-out of their browser sessions (confirmed with an access key
   * and a code of the authenticator app). Default on; only counts while the admin allows it (`DirectoryState.idleOptOut`).
   */
  autoAbmeldung?: false;
  /**
   * 7.4.2: a longer idle limit for this person's browser sessions (30 minutes instead of 10). The person asks for it
   * (`beantragt`), only an admin grants it (`frei`). Missing: the normal limit.
   */
  langeAbmeldung?: 'beantragt' | 'frei';
  /**
   * 8.3.0: the owner let this person's cockpit sessions reach the home network (private networks; this server itself
   * and the router's public address stay closed, see deploy/linux/agents.nft). Missing: closed (default).
   */
  heimnetz?: true;
  /**
   * 7.5: the consent the person gave when applying to join ("Bewerbung mit Freigabe"): time, exact text, its language,
   * version and SHA-256. Kept while the account exists (Art. 7 Abs. 1 DSGVO); missing for people an admin added.
   */
  einwilligung?: { at: string; text: string; lang: 'de' | 'en'; version: string; sha256: string; age?: { text: string; sha256: string } };
  /** 8.0.0: modules the person switched off for themself (only `false` is kept; missing: on when released). */
  modules?: ModuleSwitches;
  /** 8.0.0: further MCP servers for Claude in the person's cockpit sessions (web addresses, keys encrypted with the directory). */
  mcpServers?: McpServerEntry[];
  /** 8.1.0: the person's mailboxes (passwords encrypted with the directory, never sent to the page). */
  mailAccounts?: MailAccount[];
  /** 8.2.0: mails Claude prepared, waiting for the person's click (encrypted with the directory, at most 20, 7 days). */
  mailPending?: MailPending[];
  /**
   * 9.1.0: on a probe server, until when this trial access lasts (ISO time). Only accounts made through an invitation
   * have it; only they are ever reset or removed by the probe server (app/probe.ts).
   */
  probeUntil?: string;
  /** 9.1.0: when the tester confirmed the rules of the probe server and being of age (text version, no other data). */
  probeRules?: { at: string; version: string; adult: true };
  /** 8.3.0: the last version whose "Was ist neu" the person confirmed (missing: created before 8.3.0, see neuigkeiten.ts). */
  neuigkeiten?: string;
  /** 8.8.0: the rating prompt: 'fertig' or an ISO time before which it waits (missing: not asked; bewertung.ts). */
  bewertung?: string;
  /** 9.0.0: hints the person dismissed ("Später"), with a fingerprint of their content (hinweise.ts). */
  hinweise?: HintSeen[];
  /**
   * 9.1.0: the person switched the text recognition from photos on (ext/term/texterkennung.ts) and confirmed its notice:
   * when and which version of the notice. Missing: off (the default; switching off removes it).
   */
  texterkennung?: { at: string; version: string };
}

export interface Device {
  /** Id of the access key in keys.json. */
  keyId: string;
  userId: string;
  kind: DeviceKind;
  name: string;
  createdAt: string;
}

export interface VaultRec {
  id: string;
  name: string;
  kind: 'personal' | 'shared';
  /** Personal vaults: the user they belong to. */
  ownerId?: string;
  /** The vault's own data key, sealed with the master key (base64). */
  sealedKey: string;
  createdAt: string;
  /** Set while the vault changes its data key: the old key, until the files encrypted with the new key are in place. */
  prevKey?: string;
  /** A member left: the data key must change (done on the spot, or at the next start if that failed). */
  rotatePending?: boolean;
  /** 7.5: days chat messages of a shared vault are kept (1 to 365); missing: 30. */
  chatDays?: number;
}

export interface Membership {
  vaultId: string;
  userId: string;
  role: VaultRole;
}

/** An exception for one user in a folder (path prefix, '' = vault) or on one note. The most specific one wins. */
export interface Rule {
  vaultId: string;
  userId: string;
  folder?: string;
  noteId?: string;
  role: RuleRole;
}

export interface ClaudeRule {
  keyId: string;
  vaultId: string;
  /** Folder prefix, '' = the whole vault. */
  folder: string;
  access: ClaudeAccess;
}

export interface DirectoryState {
  v: 1;
  seq: number;
  users: User[];
  devices: Device[];
  vaults: VaultRec[];
  memberships: Membership[];
  rules: Rule[];
  claude: ClaudeRule[];
  /** Attachment hash to the vaults it belongs to. */
  files: Record<string, string[]>;
  /**
   * Folder an attachment was uploaded into, per vault (`<vault>:<hash>`; 6.2, review 6.1 IR-1). Missing: the top of the
   * vault. Reading the file needs the right on this folder.
   */
  homes?: Record<string, string>;
  /**
   * 8.2.1 (review 8.2 B5): name and time of an attachment's upload into a vault (`<vault>:<hash>`). Only read since
   * 8.2.2: moved into each vault's own record at the first start (`VaultService.moveFileInfo`) and then removed here.
   */
  fileInfo?: Record<string, { name: string; at: string }>;
  /**
   * 7.0: the highest number of people (user accounts, the owner included) the admin allows on this server. Missing:
   * the default (DEFAULT_MAX_MEMBERS, 10). Only creating people checks it; nobody already there is removed.
   */
  maxMembers?: number;
  /**
   * 7.2: may people switch off the idle sign-out? The admin's explicit choice; missing: allowed only while the owner is
   * the only person on the server (legal review 7.2, Art. 25 GDPR: shared servers start with the safe setting).
   */
  idleOptOut?: boolean;
  /**
   * 7.5.1 (security review): rules of a replaced Claude connection that would give the new one more than the default.
   * They are not applied on their own; the person takes them over with one click on the rights page (or drops them).
   */
  claudeOffers?: ClaudeRule[];
  /**
   * 8.0.0: the modules the admin released for this server (`false` = off). Missing entries count as released, so a
   * server from 7.x keeps everything it showed.
   */
  modules?: ModuleSwitches;
  /** 8.0.0: false while a freshly set up server waits for the owner to pick a start suggestion. */
  modulesChosen?: false;
  /** 8.0.0 (review N3): false when the admin does not allow further MCP servers for the cockpit. Missing: allowed. */
  mcpExtra?: false;
  /** 9.1.0: invitations of a probe server (only the SHA-256 of each link's token, see app/probe.ts). */
  probeInvites?: ProbeInvite[];
  /** 9.2.0: invitation links of an ordinary server (only the SHA-256 of each link's token, see app/invites.ts). */
  invites?: Invite[];
  /**
   * 9.2.0 (owner, 19.12.2026: "die speichergrenze immer bei Einrichtung ohne Begrenzung"): the most bytes of attachments
   * one vault may hold, set by an admin. Missing: no limit (every new server and every update starts without one).
   */
  vaultFilesMax?: number;
}

const AAD = Buffer.from('backsaide:directory:v1');
export const DIRECTORY_FILE = 'directory.bin';
const copyOf = (p: string): string => join(dirname(p), 'meta', 'directory.copy');
export const newId = (): string => randomBytes(8).toString('hex');

export const emptyDirectory = (): DirectoryState => ({ v: 1, seq: 0, users: [], devices: [], vaults: [], memberships: [], rules: [], claude: [], files: {} });

export class Directory {
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly path: string,
    private readonly key: Buffer,
    private state: DirectoryState,
  ) {}

  /** Opens the directory; null when none exists yet (a 5.x data folder before the migration, or a new server). */
  static async open(dataDir: string, key: Buffer): Promise<Directory | null> {
    const path = join(dataDir, DIRECTORY_FILE);
    const read = async (p: string): Promise<DirectoryState | 'bad' | null> => {
      try {
        const parsed: unknown = JSON.parse(decrypt(key, await readFile(p), AAD).toString('utf8'));
        return isState(parsed) ? parsed : 'bad';
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        if (e instanceof CryptoError || e instanceof SyntaxError) return 'bad';
        throw e;
      }
    };
    const a = await read(path);
    const b = await read(copyOf(path));
    const best = [a, b].filter((s): s is DirectoryState => s !== null && s !== 'bad').sort((x, y) => y.seq - x.seq)[0];
    if (!best) {
      if (a === 'bad' || b === 'bad') throw new CryptoError('directory files are damaged');
      return null;
    }
    const d = new Directory(path, key, best);
    if (a === null || a === 'bad' || b === null || b === 'bad' || (a.seq !== b.seq)) await d.save();
    return d;
  }

  static async create(dataDir: string, key: Buffer, state: DirectoryState): Promise<Directory> {
    const d = new Directory(join(dataDir, DIRECTORY_FILE), key, state);
    await d.save();
    return d;
  }

  /** A read-only copy of the state (callers never change it directly). */
  get data(): Readonly<DirectoryState> {
    return this.state;
  }

  /**
   * Changes the state in one step and saves it. `fn` works on a copy: when it throws half way, or the save fails,
   * nothing of the change stays (not even in memory).
   */
  private readonly listeners = new Set<() => void>();

  /** Called after every change of the state. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  update<T>(fn: (s: DirectoryState) => T): Promise<T> {
    return this.serial(async () => {
      const before = this.state;
      const draft = structuredClone(this.state);
      const out = fn(draft);
      this.state = draft;
      // Rights take effect at once (6.2: live connections are checked again right away, not only by their timer).
      for (const l of this.listeners) queueMicrotask(l);
      try {
        await this.save();
      } catch (e) {
        this.state = before;
        throw e;
      }
      return out;
    });
  }

  private async save(): Promise<void> {
    this.state.seq++;
    const blob = encrypt(this.key, Buffer.from(JSON.stringify(this.state)), AAD);
    for (const target of [this.path, copyOf(this.path)]) {
      await mkdir(dirname(target), { recursive: true });
      // On the disk before it counts: the directory records changes of keys (review 6.1, IR-8).
      await writeDurable(`${target}.tmp`, blob);
      await rename(`${target}.tmp`, target);
      await syncDir(dirname(target));
    }
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

function isState(x: unknown): x is DirectoryState {
  if (typeof x !== 'object' || x === null) return false;
  const o = x as Record<string, unknown>;
  return o.v === 1 && typeof o.seq === 'number' && [o.users, o.devices, o.vaults, o.memberships, o.rules, o.claude].every(Array.isArray) && typeof o.files === 'object' && o.files !== null;
}
