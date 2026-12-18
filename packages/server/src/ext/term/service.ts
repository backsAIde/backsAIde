import { mcpServersConfig } from '@backsaide/core';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { freemem, totalmem } from 'node:os';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { buildAuth, signIn } from '../../api/rest/router.js';
import { HttpError } from '../../api/rest/util.js';
import type { Principal } from '../../app/vaults.js';
import { publicBase } from '../../netinfo.js';
import type { Service } from '../../service.js';
import type { Rights } from '../rights.js';
import type { ExtStore } from '../store.js';
import { readOnlyToolsArg, type AgentGate } from '../agentgate.js';
import { ExtError } from '../rights.js';
import { agentGate as agentFolder, claudeOnServer, launchMode, serverProjects, setHomeNetwork, terminalCommand, type LaunchOptions } from './launch.js';
import { CLAUDE_CHAT_ARGS, chatInput, projectNameOk, remoteName, resumeIdOk } from '../../rechner/protocol.js';
import { statusCommand, statusSettings } from './statusline.js';
import { openPipe, openPty, type Pty } from './pty.js';
import { launcherPipe, launcherPty } from './launcher.js';
import { ChatStream } from './chat.js';
import { CockpitSync } from './vorgaenge-sync.js';
import { MAX_IMAGE_BYTES, MAX_IMAGE_FILES, MAX_IMAGE_TOTAL, attachKind, imageKind, imageName, putImage } from './files.js';
import { OCR_NOTICE_VERSION, TextRecognition, type OcrProposal } from './texterkennung.js';
import { stripImageMeta } from './bildmeta.js';
import { RechnerHub, RemotePty, type HubOptions, type MachineInfo } from './rechner-hub.js';
import type { FingerProof } from '../../finger.js';

/**
 * Terminal sessions of extensions (6.9, `process:terminal`). A session is opened by a REST call of the page
 * (`POST /v3/vaults/<v>/ext/<id>/terminal`, checked: rights of the extension for this person, admin release, the
 * launch mode, limits, free memory) and gets a random id. It is then attached within 30 seconds by the same person
 * with the same key or browser session: in the browser over the WebSocket `/v3/ext/terminal` (first message names
 * the session; the page's own Origin is required), in the app over HTTP rounds (`POST /v3/ext/terminal/<id>/io`).
 * The extension's frame never talks to the server itself: the page carries the bytes.
 *
 * 7.1: a lost connection detaches the session instead of ending it (page reloaded, tab closed, app in the background);
 * it keeps running for 30 minutes and only the same person with the same key or browser session can attach it again
 * (also from a second window of the same browser, which takes it over). The page lists its own running sessions.
 *
 * Every session start, refusal, re-attach and end is logged (who, extension, vault, process id, exit code), never the
 * content. The sweep ends sessions whose rights went away (extension switched off, release withdrawn, key revoked,
 * signed out) and detached ones nobody came back to.
 *
 * 7.2: a browser session that goes idle (the page's idle sign-out, `DELETE /v2/session?grund=leerlauf`, or the server's
 * own idle limit) does not end its terminals: they are detached and keep running `detachMs` like a lost connection.
 * Only the same person with the same key can take them again, and only from a browser session signed in after that
 * (a fresh, full sign-in); the first one to attach takes them over. An explicit sign-out, a revoked key or lost rights
 * still end them at once. While a browser session holds a connected Claude Code terminal, its idle limit is longer
 * (`holdsLive`, asked by the key service). Images dropped into a terminal are put into the person's folder (`putFile`).
 */

export interface TermOptions extends LaunchOptions {
  attachMs: number;
  /** HTTP-attached sessions are detached after this long without a round. */
  pollIdleMs: number;
  /** 7.1: a detached session keeps running this long for its owner. */
  detachMs?: number;
  /** 7.1: no new session while the machine has less free memory than this (MB); 0 switches the check off. */
  minFreeMb?: number;
  /** For tests: the free memory in MB instead of reading the machine. */
  freeMb?: () => number;
  /** For tests: the machine's memory in bytes (automatic limit). */
  totalBytes?: number;
  sweepMs: number;
  backend?: 'node-pty' | 'script' | 'pipe';
  /** 7.3: timings of the Rechner-Agent connections (tests). */
  rechner?: HubOptions;
  /** 7.3: extensions whose Claude sessions may go to a person's computer (default: the built-in Agenten-Cockpit). */
  rechnerExtensions?: readonly string[];
}

export const RECHNER_EXTENSIONS: readonly string[] = ['agenten-cockpit'];

export const DEFAULT_TERM = { attachMs: 30_000, pollIdleMs: 60_000, detachMs: 30 * 60_000, minFreeMb: 400, sweepMs: 1000 };

/** Free memory of the machine in MB: MemAvailable on Linux (what new processes can really get), else the OS figure. */
export function freeMemoryMb(): number {
  try {
    const m = /^MemAvailable:\s+(\d+)\s+kB/m.exec(readFileSync('/proc/meminfo', 'utf8'));
    if (m) return Math.floor(Number(m[1]) / 1024);
  } catch {
    // not Linux
  }
  return Math.floor(freemem() / 1024 / 1024);
}

/**
 * 7.1: the session limit that fits the machine: one session per 2 GB of memory, at least 1, at most 8 (a Pi 4 with
 * 4 GB gets 2). Each running Claude Code needs several hundred MB.
 */
export function autoMaxSessions(totalBytes: number = totalmem()): number {
  // A "4 GB" machine reports about 3.7 GiB: round to whole GiB first (Pi test 21.11.2026: 3.7 GiB gave 1 instead of 2).
  return Math.max(1, Math.min(8, Math.floor(Math.round(totalBytes / 1024 ** 3) / 2)));
}

/** What opening a session answers (8.7.0: on a computer also where it runs and which computers did not answer). */
export interface OpenResult {
  id: string;
  backend: string;
  machine?: string;
  skipped?: string[];
}

/** What the cockpit learns about where Claude starts (`projects`). */
export interface ProjectsResult {
  place: 'pc' | 'server' | 'none';
  names: string[];
  update?: boolean;
  serverAgents: boolean;
  commands?: 'blocked' | 'allowed';
  /** 8.7.0: the computer a new session would start on now, and all of the person's computers in order. */
  machine?: string;
  machines?: MachineInfo[];
}

/** What the page sees of one of its own running sessions. */
export interface SessionInfo {
  id: string;
  program: string | null;
  title: string | null;
  since: string;
  attached: boolean;
  /** 7.3: runs on the person's own computer (Rechner-Agent), not on the server. */
  onPc: boolean;
  /** 8.4.0: a chat session (stream-json lines) instead of a terminal. */
  chat: boolean;
  /** 8.7.0: on a computer: its paired name, and the computers before it in the person's order that did not answer. */
  machine?: string;
  skipped?: string[];
}

interface Session {
  id: string;
  userId: string;
  keyId: string;
  /** Browser session cookie id when opened from the browser. */
  sid: string | null;
  principal: Principal;
  vaultId: string;
  extId: string;
  program: string | null;
  /** 7.1: the page's name for the session (a tab title), shown in the list. */
  title: string | null;
  pty: Pty | null;
  /** 'none': not attached yet, or detached since `detachedAt`. */
  attached: 'none' | 'ws' | 'http';
  everAttached: boolean;
  detachedAt: number | null;
  ws: WebSocket | null;
  created: number;
  lastPoll: number;
  out: string;
  /** Characters produced so far (HTTP rounds read from a position). */
  seq: number;
  exited: number | null | undefined;
  closed: boolean;
  /**
   * 7.2: set when the browser session went idle: the number of the newest browser session at that moment. Only a later
   * browser session of the same person and key may take the session (see `owns`).
   */
  orphan: number | null;
  /** 8.4.0: a chat session: whole JSON lines out, checked lines in (see chat.ts, protocol.ts chatInput). */
  chat: ChatStream | null;
  /** 8.4.0: started with the Linux helper's `run-in` (a helper from before 8.4.0 refuses it with its usage error). */
  runIn?: boolean;
}

const MAX_BUFFER = 256 * 1024;
const MAX_INPUT = 64 * 1024;

export class TerminalService {
  private readonly sessions = new Map<string, Session>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_INPUT + 1024, perMessageDeflate: false, clientTracking: false });
  private readonly timer: NodeJS.Timeout;
  /** People with an image upload under way (one at a time each). */
  private readonly uploads = new Set<string>();
  /** 7.3: the connections of the persons' own computers (Rechner-Agent). */
  readonly rechner: RechnerHub;
  /** 7.2: Claude terminals feed the person's Vorgänge (see vorgaenge-sync.ts); 7.3 also from the person's computer. */
  readonly vorgangSync: CockpitSync;
  /** 9.1.0: text recognition from a photo through Claude Code on the person's computer (texterkennung.ts). */
  readonly texterkennung: TextRecognition;

  constructor(
    private readonly service: Service,
    private readonly store: ExtStore,
    private readonly rights: Rights,
    private readonly opts: TermOptions,
    private readonly gate?: AgentGate,
  ) {
    this.rechner = new RechnerHub(
      service,
      {
        rechnerOwner: (keyId) => this.gate?.rechnerOwner(keyId) ?? null,
        audit: (user, what, detail) => void this.store.audit({ user, ext: '', vault: '', what, detail }).catch(() => undefined),
        sweepKeys: () => void this.gate?.sweepRechner().catch(() => undefined),
        order: (userId) => this.gate?.rechnerOrder(userId) ?? [],
        label: (keyId) => this.service.tokens().find((t) => t.id === keyId)?.label ?? null,
      },
      opts.rechner,
    );
    this.vorgangSync = new CockpitSync(() => this.service.vorgaenge, () => this.mode(), undefined, undefined, (userId) => this.service.users.user(userId)?.vorgaengeSync !== false, {
      list: (userId) => this.rechner.logList(userId),
      get: (userId, uuid) => this.rechner.logGet(userId, uuid),
    });
    this.texterkennung = new TextRecognition({
      // Security review 9.1 (L3): no notes key is made or sent for a recognition job.
      open: (userId, id) => this.rechner.open(userId, id, 80, 24, () => Promise.reject(new ExtError('unavailable', 'notes_setup_failed')), null, null, null, [], { chat: true, ocr: true }),
      putFile: (userId, id, name, bytes) => this.rechner.putFile(userId, id, imageName(name, name.slice(name.lastIndexOf('.') + 1)), bytes),
      audit: (user, what, detail) => void this.store.audit({ user, ext: '', vault: '', what, detail }).catch(() => undefined),
    });
    this.timer = setInterval(() => this.sweep(), opts.sweepMs);
    this.timer.unref();
  }

  /**
   * 7.3: where Claude Code starts for this person now: on the person's computer, on the server, or nowhere. Only the
   * built-in Agenten-Cockpit may send sessions to a person's computer (review 7.3, finding 1: a session there can run
   * commands on that computer); other extensions with a terminal stay on the server.
   */
  claudePlace(userId: string, extId?: string): 'pc' | 'server' | 'none' {
    const on = this.store.admin.claudeOn ?? 'pc';
    if (on !== 'server' && this.rechnerAllowed(extId) && this.rechner.connected(userId)) return 'pc';
    return on === 'pc-only' ? 'none' : 'server';
  }

  /** Whether this extension may use the person's computers (default: only the built-in Agenten-Cockpit). */
  private rechnerAllowed(extId?: string): boolean {
    const list = this.opts.rechnerExtensions ?? RECHNER_EXTENSIONS;
    return list.includes(extId ?? list[0] ?? '');
  }

  /** 7.4: open cockpit sessions in all, on the server and on the persons' computers (admin overview). */
  counts(): { server: number; pc: number } {
    let server = 0;
    let pc = 0;
    for (const s of this.sessions.values()) {
      if (s.closed) continue;
      if (s.pty?.backend === 'rechner') pc++;
      else server++;
    }
    return { server, pc };
  }

  /** Sessions that run on the server itself (the ones its memory limit is about). */
  private localCount(userId?: string): number {
    let n = userId === undefined ? this.startingAll : (this.starting.get(userId) ?? 0);
    for (const s of this.sessions.values()) if (!s.closed && s.pty?.backend !== 'rechner' && (userId === undefined || s.userId === userId)) n++;
    return n;
  }

  /** 8.4.0 (N1): server sessions being started right now, per person and in all; they count like open ones. */
  private readonly starting = new Map<string, number>();
  private startingAll = 0;
  private hold(userId: string, d: 1 | -1): void {
    const n = (this.starting.get(userId) ?? 0) + d;
    if (n > 0) this.starting.set(userId, n);
    else this.starting.delete(userId);
    this.startingAll += d;
  }

  mode() {
    return launchMode(this.store.admin, this.opts);
  }

  /** 8.3.0: whether this server run already reconciled the home network markers (see reconcileHeimnetz). */
  private heimnetzChecked = false;

  /** 8.3.0: cockpit sessions running on the server itself (the automatic update waits while there are any). */
  serverSessions(): number {
    return this.localCount();
  }

  /**
   * 8.3.0 (security review): the root helper's markers follow the directory again (after a restore of an older
   * directory, or a marker left by a failed save). Once per server run, before the first session on the server (the
   * directory is readable only after the unlock). One helper call per person; people without a cockpit user are
   * refused by the helper, which changes nothing.
   */
  async reconcileHeimnetz(): Promise<void> {
    if (this.mode().kind !== 'linux') return;
    for (const u of this.service.users.users()) await this.syncHeimnetz(u.id, u.heimnetz === true).catch(() => undefined);
  }

  /** 8.3.0: the owner switched the home network for one person: tell the helper at once (closing cuts running sessions). */
  syncHeimnetz(userId: string, on: boolean): Promise<boolean | null> {
    return setHomeNetwork(this.mode(), userId, on);
  }

  /** 7.1: the limits as they count now. */
  limits(): { maxPerUser: number; maxSessions: number; auto: boolean; autoMax: number; freeMb: number; minFreeMb: number; running: number } {
    const a = this.store.admin;
    const autoMax = autoMaxSessions(this.opts.totalBytes);
    const auto = a.sessionsAuto !== false;
    return {
      maxPerUser: a.maxPerUser,
      maxSessions: auto ? Math.min(a.maxSessions, autoMax) : a.maxSessions,
      auto,
      autoMax,
      freeMb: (this.opts.freeMb ?? freeMemoryMb)(),
      minFreeMb: this.opts.minFreeMb ?? DEFAULT_TERM.minFreeMb,
      running: this.localCount(),
    };
  }

  /**
   * 7.1: the arguments the server adds when Claude Code starts for a person: the MCP configuration with the person's
   * gate secret (written into the person's own `~/.claude` at every start, so a revoked key is replaced) and an agent
   * from the person's own agent folder. Scheduled runs allow only the read-only notes tools without asking (nobody is
   * there to answer). Nothing here comes from an extension except the agent's name, which must exist.
   */
  async claudeArgs(userId: string, o: { agent?: string | null; scheduled?: boolean; chat?: boolean } = {}): Promise<string[]> {
    const folder = agentFolder(() => this.mode());
    const args: string[] = [];
    if (this.gate?.enabled) {
      const gate = await this.gate.ensureKey(userId);
      // 8.0.0: the person's further MCP servers come along (not for scheduled runs, which only read notes).
      await folder.putMcp(userId, this.gate.config(gate, o.scheduled ? {} : mcpServersConfig(this.service.users.mcpServersForClaude(userId))));
      args.push('--mcp-config', await folder.mcpPath(userId));
      // Review 7.1 (finding 4): nobody watches a scheduled run, so only the read-only notes tools go without asking.
      if (o.scheduled) args.push('--allowedTools', ...readOnlyToolsArg());
    }
    // 7.7.0: the cockpit's status line (model, context, subscription limits; the page reads it). Inline, with the
    // server's own Node; not for scheduled runs (no screen) and not on Windows (the quoting is for a POSIX shell).
    // 8.4.0: not for chat sessions either (print mode has no status line).
    if (!o.scheduled && !o.chat && process.platform !== 'win32') {
      try {
        args.push('--settings', statusSettings(statusCommand(process.execPath)));
      } catch {
        /* a path that cannot be quoted: the person's own status line stays */
      }
    }
    if (o.agent) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(o.agent)) throw new ExtError('bad_request', 'agent');
      if (!(await folder.list(userId, 'agents')).includes(`${o.agent}.md`)) throw new ExtError('not_found', 'agent');
      args.push('--agent', o.agent);
    }
    return args;
  }

  private get detachMs(): number {
    return this.opts.detachMs ?? DEFAULT_TERM.detachMs;
  }

  /** Can the session be attached now (by its owner, checked elsewhere)? A WebSocket may take over another WebSocket. */
  private attachable(s: Session, via: 'ws' | 'http', now = Date.now()): boolean {
    if (s.closed) return false;
    if (s.attached === 'ws') return via === 'ws';
    if (s.attached === 'http') return via === 'http';
    return s.everAttached ? s.detachedAt !== null && now - s.detachedAt <= this.detachMs : now - s.created <= this.opts.attachMs;
  }

  /** Ends the longest-detached session that `which` allows, to make room for a new one; false when there is none. */
  private makeRoom(which: (s: Session) => boolean): boolean {
    const victim = [...this.sessions.values()]
      .filter((s) => !s.closed && s.attached === 'none' && s.everAttached && s.detachedAt !== null && which(s))
      .sort((a, b) => (a.detachedAt ?? 0) - (b.detachedAt ?? 0))[0];
    if (!victim) return false;
    this.end(victim, 'detached, made room for a new session');
    return true;
  }

  /** The connection went away: the session keeps running for its owner (an ended program ends it). */
  private detach(s: Session): void {
    if (s.closed) return;
    s.ws = null;
    if (s.exited !== undefined) return this.end(s, 'exited');
    s.attached = 'none';
    s.detachedAt = Date.now();
    this.log(s, 'terminal.detach', 'connection gone, keeps running');
  }

  /** The person's own running sessions of this extension in this vault (only those this key or browser may attach). */
  list(p: Principal, sid: string | null, vaultId: string, extId: string): SessionInfo[] {
    let perms;
    try {
      perms = this.rights.effective(p, vaultId, extId).perms;
    } catch {
      throw new HttpError(404, 'not_found');
    }
    if (p.claude || !perms.has('process:terminal')) throw new HttpError(403, 'denied');
    return [...this.sessions.values()]
      .filter((s) => !s.closed && s.exited === undefined && s.vaultId === vaultId && s.extId === extId && this.owns(s, p, sid))
      .sort((a, b) => a.created - b.created)
      .map((s) => ({ id: s.id, program: s.program, title: s.title, since: new Date(s.created).toISOString(), attached: s.attached !== 'none', onPc: s.pty?.backend === 'rechner', chat: s.chat !== null, ...(s.pty instanceof RemotePty ? { machine: s.pty.machine, skipped: s.pty.skipped } : {}) }));
  }

  private log(s: { userId: string; extId: string; vaultId: string }, what: string, detail: string): void {
    void this.store.audit({ user: s.userId, ext: s.extId, vault: s.vaultId, what, detail }).catch(() => undefined);
  }

  /** Opens a session (not yet attached). Throws HttpError with the reason. */
  async open(principal: Principal, sid: string | null, vaultId: string, extId: string, program: string | null, cols: number, rows: number, extra: { title?: string | null; agent?: string | null; project?: string | null; app?: boolean; code?: string | null; finger?: FingerProof | null; chat?: boolean; resume?: string | null } = {}): Promise<OpenResult> {
    const who = { userId: principal.userId, extId, vaultId };
    const refuse = (status: number, code: string): never => {
      this.log(who, 'terminal.refused', code);
      throw new HttpError(status, code);
    };
    if (principal.claude) refuse(403, 'mcp_key');
    let perms;
    try {
      perms = this.rights.effective(principal, vaultId, extId).perms;
    } catch {
      return refuse(404, 'not_found');
    }
    if (!perms.has('process:terminal')) refuse(403, 'denied');
    if (program !== null && !perms.run(program)) refuse(403, 'program_not_allowed');
    const agent = typeof extra.agent === 'string' && extra.agent !== '' ? extra.agent : null;
    if (agent !== null && program !== 'claude') refuse(400, 'bad_request');
    // 7.6.0: Claude starts in one of the person's project folders (only Claude, only a valid folder name).
    const project = typeof extra.project === 'string' && extra.project !== '' ? extra.project : null;
    if (project !== null && (program !== 'claude' || !projectNameOk(project))) refuse(400, 'bad_project');
    // 7.7.0: the session also in the Claude app (Remote Control); only Claude, the name made from the tab title here.
    const remote = extra.app === true && program === 'claude' ? remoteName(extra.title) : null;
    // 8.4.0: a chat session (stream-json instead of a terminal): only Claude, not in the Claude app; a session to resume
    // only as a chat, by its id.
    const chat = extra.chat === true;
    if (chat && (program !== 'claude' || extra.app === true)) refuse(400, 'bad_request');
    const resume = typeof extra.resume === 'string' && extra.resume !== '' ? extra.resume : null;
    if (resume !== null && (!chat || !resumeIdOk(resume))) refuse(400, 'bad_request');
    // 7.3: Claude Code goes to the person's own computer when its Rechner-Agent is connected (the server only carries
    // the bytes); with "only on the computer" it never starts on the server.
    if (program === 'claude') {
      const place = this.claudePlace(principal.userId, extId);
      if (place === 'none') refuse(409, 'rechner_offline');
      if (place === 'pc') {
        await this.rechnerStepUp(principal, extra.code ?? null, refuse, extra.finger ?? null, sid);
        return this.openOnPc(principal, sid, vaultId, extId, cols, rows, extra.title, agent, refuse, project, remote, chat, resume);
      }
      // 8.4.2: the Rechner-Agent is away and Claude Code is not on this server either: say so, instead of trying here
      // and failing with a text about the notes (Linux test server, 29.11.2026).
      if (!claudeOnServer(this.mode(), this.store.admin)) refuse(409, 'claude_nowhere');
    }
    const mode = this.mode();
    if (mode.kind === 'off') refuse(503, `terminal_${mode.reason}`);
    const lim = this.limits();
    // Review 7.1 (finding 5): detached sessions make room. One's own at once (the person opens a new one instead),
    // another person's only after two minutes away (a reload comes back within seconds). 7.3: only sessions on the
    // server count; those on the persons' computers do not use its memory.
    const mine = this.localCount(principal.userId);
    const local = (s: Session): boolean => s.pty?.backend !== 'rechner';
    if (mine >= lim.maxPerUser && !this.makeRoom((s) => local(s) && s.userId === principal.userId)) refuse(429, 'too_many_sessions');
    if (this.localCount() >= lim.maxSessions && !this.makeRoom((s) => local(s) && (s.userId === principal.userId || Date.now() - (s.detachedAt ?? Date.now()) > 120_000))) refuse(429, 'too_many_sessions');
    // 7.1: a new program must not push the machine into swapping (Claude Code needs several hundred MB).
    if (lim.minFreeMb > 0 && lim.freeMb < lim.minFreeMb) refuse(503, 'low_memory');
    // Security review 8.4.0 (N1): the place is held from the count above through every await up to sessions.set
    // (claudeArgs, terminalCommand, up to 800 ms for run-in), so parallel opens cannot all pass the count.
    this.hold(principal.userId, 1);
    try {
      let args: string[] = [];
      if (program === 'claude') {
        try {
          args = await this.claudeArgs(principal.userId, { agent, chat });
          if (remote !== null) args.push('--remote-control', remote);
          if (chat) args = [...CLAUDE_CHAT_ARGS, ...args, ...(resume !== null ? ['--resume', resume] : [])];
        } catch (e) {
          // Only a missing or bad agent name is the caller's fault; anything else is the notes setup (Pi test 21.11.2026:
          // a failed helper call showed up as "agent not found").
          if (e instanceof ExtError && e.message === 'agent') return refuse(e.code === 'not_found' ? 404 : 400, e.code === 'not_found' ? 'agent_not_found' : 'bad_request');
          return refuse(503, 'notes_setup_failed');
        }
      }
      if (!this.heimnetzChecked) {
        this.heimnetzChecked = true;
        await this.reconcileHeimnetz();
      }
      let cmd;
      try {
        cmd = await terminalCommand(mode, this.store.admin, principal.userId, program, this.opts, args, project, chat);
      } catch (e) {
        if (project !== null && e instanceof ExtError && /project|link|folder/.test(e.message)) return refuse(400, 'bad_project');
        return refuse(403, 'program_not_allowed');
      }
      const s: Session = {
        id: randomBytes(16).toString('hex'), userId: principal.userId, keyId: principal.keyId, sid, principal, vaultId, extId, program,
        title: typeof extra.title === 'string' && extra.title.trim() ? extra.title.trim().slice(0, 60) : null,
        pty: null, attached: 'none', everAttached: false, detachedAt: null, ws: null, created: Date.now(), lastPoll: Date.now(), out: '', seq: 0, exited: undefined, closed: false, orphan: null,
        chat: chat ? new ChatStream() : null, runIn: chat && mode.kind === 'linux' && project !== null,
      };
      // 8.2 (security review 8.2, D1): under Linux through the root launcher (the service keeps NoNewPrivileges).
      // 8.4.0: a chat session gets plain pipes (stdout and stderr apart), in the same sandbox.
      const pty = chat
        ? cmd.launcher
          ? launcherPipe(cmd.launcher.socket, cmd.launcher.args)
          : openPipe(cmd.cmd, cmd.args, { env: cmd.env, cwd: cmd.cwd })
        : cmd.launcher
          ? launcherPty(cmd.launcher.socket, cmd.launcher.args, clamp(cols, 20, 400, 80), clamp(rows, 5, 200, 24))
          : openPty(cmd.cmd, cmd.args, { env: cmd.env, cwd: cmd.cwd, cols: clamp(cols, 20, 400, 80), rows: clamp(rows, 5, 200, 24), ...(this.opts.backend ? { backend: this.opts.backend } : {}) });
      s.pty = pty;
      let waiting: ((code: number | null) => void) | null = null;
      pty.onData((d) => this.output(s, d));
      pty.onErr?.((d) => this.errOutput(s, d));
      pty.onExit((code) => (waiting ? waiting(code) : this.exited(s, code)));
      // 8.4.0: a Linux helper from before 8.4.0 refuses `run-in` at once (usage error 64, or the launcher's bad_mode):
      // the page is told to update the helper instead of getting a session that just ends.
      let early: number | null | undefined;
      if (s.runIn) {
        early = await new Promise<number | null | undefined>((resolve) => {
          const timer = setTimeout(() => {
            waiting = null;
            resolve(undefined);
          }, 800);
          waiting = (code) => {
            clearTimeout(timer);
            waiting = null;
            resolve(code);
          };
        });
        if (early === 64 && s.chat?.seq === 0) return refuse(409, 'helper_update');
      }
      this.sessions.set(s.id, s);
      if (program === 'claude') this.vorgangSync.started(s.userId, 'server');
      this.log(who, 'terminal.start', `pid ${pty.pid} ${pty.backend} ${mode.kind}${program ? ` program ${program}` : ''}${chat ? ' chat' : ''}`);
      // Ended at once for another reason: the session still opens, the page sees its output and the end.
      if (early !== undefined) this.exited(s, early);
      return { id: s.id, backend: pty.backend };
    } finally {
      this.hold(principal.userId, -1);
    }
  }

  /**
   * 8.2 (security review 8.2, D3): Claude Code on the person's computer may run commands there. Whoever controls the
   * cockpit page (a stolen browser session) must not be able to start it alone: with two-factor sign-in switched on,
   * a session on the computer needs a fresh code of the authenticator app (6 digits; an emergency code does not
   * count), since 9.1.13 once per browser sign-in. Wrong codes, malformed ones too, count like every other code of the person (rate limit for the whole server).
   */
  private async rechnerStepUp(principal: Principal, code: string | null, refuse: (status: number, code: string) => never, finger: FingerProof | null = null, sid: string | null = null): Promise<void> {
    const session = { tokenId: principal.keyId, label: '', userId: principal.userId };
    // 9.1.13 (owner, 18.12.2026: "einmal reicht"): one fresh code per browser sign-in, recorded on the sign-in itself
    // (KeyService.webStepUp): it holds 30 minutes, ends with the sign-in and with a new setup of the factor. Accepted
    // risk (security review 9.1.13): in that time whoever controls this signed-in page can start Claude on the computer
    // without a code, which D3 above ruled out before. The app has no browser sign-in and keeps asking.
    if (await this.service.webStepUp(sid ?? undefined, principal.userId, principal.keyId)) return;
    // 8.6.0: in the Android app the phone's screen lock may stand in for the code: a signature of the device's own
    // keystore key over a fresh single-use challenge (finger.ts). Only when the factor is on (without it nothing is
    // asked); a failed signature counts like a wrong code.
    if (finger !== null && (await this.service.mfaRequired(session))) {
      const f = await this.service.fingerFresh(session, finger.kind, finger.device, finger.challenge, finger.signature, 'rechner');
      if (f === 'ok') return;
      if (f === 'rate-limited') refuse(429, 'too_many_attempts');
      refuse(403, 'finger_invalid');
    }
    // The same check as every other step that needs a fresh code (router `freshCode`): same answers, same throttle.
    const r = await this.service.mfaFresh(session, code ?? undefined);
    if (r === 'ok') {
      // Without the factor nothing was asked, so there is nothing to remember (switching it on later asks again).
      if (await this.service.mfaRequired(session)) await this.service.webStepUp(sid ?? undefined, principal.userId, principal.keyId, true);
      return;
    }
    if (r === 'missing') refuse(403, 'code_required');
    if (r === 'rate-limited') refuse(429, 'too_many_attempts');
    refuse(403, 'code_invalid');
  }

  /**
   * 7.3: Claude Code for this session starts on the person's own computer. The agent gets the person's "Für Claude"
   * key for the notes; the session is then a normal cockpit session (attach, detach, take over, Vorgänge, images).
   */
  private async openOnPc(principal: Principal, sid: string | null, vaultId: string, extId: string, cols: number, rows: number, title: string | null | undefined, agent: string | null, refuse: (status: number, code: string) => never, project: string | null = null, remote: string | null = null, chat = false, resume: string | null = null): Promise<OpenResult> {
    const userId = principal.userId;
    const gate = this.gate;
    if (!gate) return refuse(503, 'notes_setup_failed');
    // Review 7.3 (finding 8): a bad agent name is the caller's fault, checked here (not after a wait on the computer).
    if (agent !== null && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(agent)) return refuse(400, 'bad_request');
    const id = randomBytes(16).toString('hex');
    let pty: RemotePty;
    try {
      pty = await this.rechner.open(userId, id, clamp(cols, 20, 400, 80), clamp(rows, 5, 200, 24), (keyId) => gate.rechnerToken(keyId), agent, project, remote, this.service.users.mcpServersForClaude(userId), { chat, resume });
    } catch (e) {
      const code = e instanceof ExtError ? e.message : 'rechner_offline';
      const status: Record<string, number> = { bad_request: 400, rechner_offline: 409, rechner_full: 429, agent_not_found: 404, claude_missing: 503, pty_missing: 503, notes_setup_failed: 503, rechner_timeout: 504, bad_project: 400, rechner_update: 409 };
      return refuse(status[code] ?? 503, code in status ? code : 'rechner_refused');
    }
    const s: Session = {
      id, userId, keyId: principal.keyId, sid, principal, vaultId, extId, program: 'claude',
      title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 60) : null,
      pty, attached: 'none', everAttached: false, detachedAt: null, ws: null, created: Date.now(), lastPoll: Date.now(), out: '', seq: 0, exited: undefined, closed: false, orphan: null,
      chat: chat ? new ChatStream() : null,
    };
    pty.onData((d) => this.output(s, d));
    pty.onErr?.((d) => this.errOutput(s, d));
    pty.onExit((code) => this.exited(s, code));
    this.sessions.set(id, s);
    this.vorgangSync.started(userId, 'rechner');
    this.log({ userId, extId, vaultId }, 'terminal.start', `pid ${pty.pid} rechner ${pty.machine}${pty.skipped.length ? ` (switched, ${pty.skipped.join(', ')} not reachable)` : ''} program claude${chat ? ' chat' : ''}`);
    return { id, backend: pty.backend, machine: pty.machine, skipped: pty.skipped };
  }

  /** Who may start Claude in this extension's cockpit (and see or choose where it starts): no Claude key, both rights. */
  private claudeRights(principal: Principal, vaultId: string, extId: string): void {
    if (principal.claude) throw new HttpError(403, 'mcp_key');
    let perms;
    try {
      perms = this.rights.effective(principal, vaultId, extId).perms;
    } catch {
      throw new HttpError(404, 'not_found');
    }
    if (!perms.has('process:terminal') || !perms.run('claude')) throw new HttpError(403, 'denied');
  }

  /**
   * 9.1.0: may the person use the text recognition now? Switched on by them (with the current notice), the cockpit runs
   * for them in this vault or in their personal vault, and Claude starts on their computer (not on the server). Throws
   * HttpError: 403 `ocr_off`, `cockpit_off`, `mcp_key`; 409 `rechner_offline` with `claudeStarts`.
   */
  ocrReady(principal: Principal, vaultId: string): void {
    if (principal.claude) throw new HttpError(403, 'mcp_key');
    if (this.service.users.user(principal.userId)?.texterkennung?.version !== OCR_NOTICE_VERSION) throw new HttpError(403, 'ocr_off');
    const ext = (this.opts.rechnerExtensions ?? RECHNER_EXTENSIONS)[0] ?? '';
    const cockpitIn = (v: string): boolean => {
      try {
        this.claudeRights(principal, v, ext);
        return true;
      } catch {
        return false;
      }
    };
    let personal: string | null = null;
    try {
      personal = this.service.personalVault(principal.userId);
    } catch {
      personal = null;
    }
    if (!cockpitIn(vaultId) && (personal === null || !cockpitIn(personal))) throw new HttpError(403, 'cockpit_off');
    const place = this.claudePlace(principal.userId, ext);
    if (place !== 'pc') throw new HttpError(409, 'rechner_offline', { claudeStarts: place });
  }

  /**
   * 9.1.0: recognises the text in a picture of the person (see texterkennung.ts). Only png, jpg, gif or webp by content;
   * the JSON body (base64) allows about 4.5 MiB of picture. Its metadata (Exif with the place, XMP, comments) is removed
   * before it goes anywhere (security review 9.1, L4). The answer is a proposal (`job`) the person confirms or throws away.
   */
  async recognize(principal: Principal, vaultId: string, bytes: Buffer): Promise<OcrProposal & { job: string; machine: string }> {
    this.ocrReady(principal, vaultId);
    if (bytes.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'too_large');
    const kind = imageKind(bytes);
    const clean = kind ? stripImageMeta(bytes, kind) : null;
    if (!kind || !clean) throw new HttpError(415, 'not_an_image');
    try {
      return await this.texterkennung.run(principal.userId, clean, kind);
    } catch (e) {
      if (!(e instanceof ExtError)) throw e;
      const code = e.message;
      if (code === 'ocr_rate') throw new HttpError(429, 'ocr_rate', { waitMs: this.texterkennung.rate.wait(principal.userId, Date.now()) });
      if (code.startsWith('claude_error')) throw new HttpError(502, 'claude_error', code.length > 13 ? { detail: code.slice(13) } : {});
      const status: Record<string, number> = { ocr_busy: 429, rechner_offline: 409, rechner_update: 409, rechner_full: 429, rechner_timeout: 504, ocr_timeout: 504, claude_missing: 503, pty_missing: 503, notes_setup_failed: 503, rechner_refused: 503, file_put_failed: 503, quota: 507, ocr_failed: 502, ocr_cancelled: 409, bad_request: 400 };
      throw new HttpError(status[code] ?? 503, code in status ? code : 'rechner_refused');
    }
  }

  /**
   * 7.6.0: the person's project folders where Claude Code runs for them now: on their computer (Rechner-Agent) or in
   * their work folder on the server. Same rights as opening a session.
   */
  async projects(principal: Principal, vaultId: string, extId: string): Promise<ProjectsResult> {
    this.claudeRights(principal, vaultId, extId);
    // 8.4.0: whether the person's agent folder on the server can be read at all (`agent.list` and the like): not where
    // the server has no terminals (Windows, "Claude nur am PC"), so the cockpit does not ask and get 503s back.
    const serverAgents = this.mode().kind !== 'off';
    // An answer, not an error, when Claude cannot start anywhere now or the computer needs an update (the cockpit says
    // so in words; e2e 7.6.0: a 409 here was an error in the console of every cockpit page).
    const place = this.claudePlace(principal.userId, extId);
    // 8.7.0: the person's computers in the order a new session tries them (for the cockpit's choice of the first).
    const list = this.rechnerAllowed(extId) ? this.rechner.machines(principal.userId) : [];
    const base = { serverAgents, ...(list.length ? { machines: list } : {}) };
    // 8.4.2: "on the server" only where Claude Code is installed there.
    if (place === 'none' || (place === 'server' && !claudeOnServer(this.mode(), this.store.admin))) return { place: 'none', names: [], ...base };
    if (place === 'pc') {
      try {
        // 8.6.0: whether Claude may run commands on the computer (switch in the tray menu there), for the cockpit.
        const r = await this.rechner.projects(principal.userId);
        return { place, names: r.names, ...(r.cmds ? { commands: r.cmds } : {}), machine: r.machine, ...base };
      } catch (e) {
        if (e instanceof ExtError && e.message === 'rechner_update') return { place, names: [], update: true, ...base };
        return { place: 'none', names: [], ...base };
      }
    }
    return { place, names: await serverProjects(this.mode(), principal.userId).catch(() => []), ...base };
  }

  /**
   * 8.7.0: the person puts one of their own computers first for new cockpit sessions (null: pairing order again). Same
   * rights as starting Claude in the cockpit; only the person's own Rechner-Agents.
   */
  async setFirstMachine(principal: Principal, vaultId: string, extId: string, keyId: string | null): Promise<void> {
    this.claudeRights(principal, vaultId, extId);
    // Security review 8.7.0, L1: only an extension that may send sessions to the person's computers may order them.
    if (!this.gate || !this.rechnerAllowed(extId)) throw new HttpError(404, 'not_found');
    if (keyId !== null && !/^[0-9a-f]{16}$/.test(keyId)) throw new HttpError(400, 'bad_request');
    try {
      await this.gate.setRechnerFirst(principal.userId, keyId);
    } catch (e) {
      if (e instanceof ExtError) throw new HttpError(404, 'not_found');
      throw e;
    }
  }

  private output(s: Session, d: string): void {
    if (s.chat) return this.deliver(s, s.chat.push(d));
    s.seq += d.length;
    s.out = (s.out + d).slice(-MAX_BUFFER);
    if (s.ws && s.ws.readyState === s.ws.OPEN) s.ws.send(JSON.stringify({ t: 'out', d }));
    if (s.program === 'claude') this.vorgangSync.activity(s.userId);
  }

  /** 8.4.0: error output of a chat session, as its own lines (a terminal session has it in `output`). */
  private errOutput(s: Session, d: string): void {
    if (s.chat) this.deliver(s, s.chat.pushErr(d));
    else this.output(s, d);
  }

  /** 8.4.0: whole lines of a chat session to the page (none while a line is still coming). */
  private deliver(s: Session, lines: string): void {
    if (!s.chat || lines === '') return;
    s.seq = s.chat.seq;
    if (s.ws && s.ws.readyState === s.ws.OPEN) s.ws.send(JSON.stringify({ t: 'out', d: lines }));
    this.vorgangSync.activity(s.userId);
  }

  /**
   * Input of the page. 8.4.0: in a chat session only checked lines go through (see protocol.ts chatInput); refused
   * ones are logged by their kind, never their content.
   */
  private input(s: Session, d: string): void {
    const chat = s.chat;
    if (!chat) return s.pty?.write(d);
    const r = chatInput(d, (id) => chat.open.get(id) ?? null);
    for (const why of r.refused) this.log(s, 'terminal.chat_refused', why);
    for (const id of r.answered) chat.answered(id);
    if (r.lines.length) s.pty?.write(`${r.lines.join('\n')}\n`);
  }

  private exited(s: Session, code: number | null): void {
    if (s.exited !== undefined) return;
    if (s.chat) {
      this.deliver(s, s.chat.flush());
      // 8.4.0: the Linux helper or its launcher is older than 8.4.0 and does not know `run-in` (found after the start).
      if (s.runIn && code === 64 && s.chat.seq === 0) this.deliver(s, s.chat.note({ type: 'backsaide_error', error: 'helper_update' }));
    }
    s.exited = code;
    this.log(s, 'terminal.end', `exit ${code === null ? 'signal' : code}`);
    if (s.ws && s.ws.readyState === s.ws.OPEN) {
      s.ws.send(JSON.stringify({ t: 'exit', code }));
      s.ws.close(1000, 'exited');
    }
    if (s.attached !== 'http') this.end(s, 'exited');
  }

  private end(s: Session, why: string, wsCode = 1000): void {
    if (s.closed) return;
    s.closed = true;
    this.sessions.delete(s.id);
    if (s.program === 'claude') this.vorgangSync.ended(s.userId, s.pty?.backend === 'rechner' ? 'rechner' : 'server');
    s.pty?.kill();
    if (s.ws && s.ws.readyState === s.ws.OPEN) s.ws.close(wsCode, why);
    if (s.exited === undefined) this.log(s, 'terminal.end', why);
  }

  /**
   * Is the caller the person (and key or browser session) that opened the session? 7.2: a session left by an idle
   * browser session also belongs to a browser session of the same person and key signed in after that.
   */
  private owns(s: Session, p: Principal, sid: string | null): boolean {
    if (s.userId !== p.userId || s.keyId !== p.keyId || p.claude) return false;
    if (s.sid === sid) return true;
    if (s.orphan === null || sid === null) return false;
    const w = this.service.webSession(sid, false);
    return w !== null && w !== 'idle' && w.serial > s.orphan;
  }

  /** 7.2: a left session taken by the caller's new browser session belongs to it from now on. */
  private adopt(s: Session, sid: string | null): void {
    if (s.orphan === null || sid === null || s.sid === sid) return;
    s.sid = sid;
    s.orphan = null;
    this.log(s, 'terminal.reattach', 'after a new sign-in');
  }

  /**
   * 7.2: the browser session went idle. The session keeps running for its owner (`detachMs`), detached from the old
   * browser session; an ended program ends it.
   */
  private orphaned(s: Session): void {
    if (s.closed || s.orphan !== null) return;
    if (s.exited !== undefined) return this.end(s, 'exited');
    const ws = s.ws;
    s.ws = null;
    s.attached = 'none';
    s.everAttached = true;
    s.detachedAt = Date.now();
    s.orphan = this.service.webSerial();
    if (ws && ws.readyState === ws.OPEN) ws.close(4401, 'signed out');
    this.log(s, 'terminal.orphan', 'browser session idle, keeps running');
  }

  /**
   * 7.2: does this browser session hold a connected Claude Code terminal right now? Then the key service gives it the
   * longer idle limit. Only the server's own view counts: a WebSocket of this browser session attached to a running
   * Claude Code (an extension needs `process:terminal` and `process:run:claude` for one), never a claim of the page.
   */
  holdsLive(sid: string): boolean {
    for (const s of this.sessions.values()) {
      if (s.sid === sid && s.orphan === null && s.attached === 'ws' && s.program === 'claude' && !s.closed && s.exited === undefined) return true;
    }
    return false;
  }

  /**
   * 7.2: an image for the program in one of the caller's own sessions (dropped or pasted in the Agenten-Cockpit). Only
   * the session's owner, only a running session of this extension and vault, only png, jpeg, gif or webp by content,
   * at most 10 MiB. Answers the full path of the new file. Logged without the content or the name.
   */
  async putFile(p: Principal, sid: string | null, vaultId: string, extId: string, id: string, bytes: Buffer, name: string | null): Promise<{ path: string }> {
    const s = this.fileSession(p, sid, vaultId, extId, id);
    if (bytes.length > MAX_IMAGE_BYTES) throw new HttpError(413, 'too_large');
    // 9.1.0: pictures and documents, each by its content (attachKind); anything else is refused.
    const found = attachKind(bytes, name);
    if (!found) {
      this.log(s, 'terminal.file', 'refused: kind not allowed');
      throw new HttpError(415, 'not_an_image');
    }
    const kind = found.ext;
    const onPc = s.pty?.backend === 'rechner';
    const mode = this.mode();
    if (!onPc && mode.kind === 'off') throw new HttpError(503, `terminal_${mode.reason}`);
    let path: string;
    try {
      // 7.3: a session on the person's computer gets the image there (its agent checks size and room again).
      path = onPc ? await this.rechner.putFile(s.userId, s.id, imageName(name, kind), bytes) : await putImage(mode, s.userId, imageName(name, kind), bytes);
    } catch (e) {
      if (e instanceof ExtError && e.message === 'quota') {
        this.log(s, 'terminal.file', 'refused: folder full');
        throw new HttpError(507, 'quota', { message: `Der Ordner ~/arbeit/${found.folder} ist voll (höchstens ${MAX_IMAGE_FILES} Dateien und ${MAX_IMAGE_TOTAL / 1024 / 1024} MiB). Bitte dort alte Dateien löschen, dann geht es wieder.` });
      }
      this.log(s, 'terminal.file', 'refused: could not write');
      throw new HttpError(503, 'file_put_failed');
    }
    this.log(s, 'terminal.file', `${kind} ${bytes.length} bytes`);
    return { path };
  }

  /**
   * The running session of the caller an image may go to; checked before the upload is read (review 7.2, finding 6).
   * Throws 404 (not the caller's, ended, left by an idle browser session) or 403 (no terminal right).
   */
  checkFile(p: Principal, sid: string | null, vaultId: string, extId: string, id: string): void {
    this.fileSession(p, sid, vaultId, extId, id);
  }

  private fileSession(p: Principal, sid: string | null, vaultId: string, extId: string, id: string): Session {
    const s = this.sessions.get(id);
    if (!s || s.closed || s.exited !== undefined || s.vaultId !== vaultId || s.extId !== extId || s.orphan !== null || !this.owns(s, p, sid)) throw new HttpError(404, 'not_found');
    let perms;
    try {
      perms = this.rights.effective(p, vaultId, extId).perms;
    } catch {
      throw new HttpError(404, 'not_found');
    }
    if (!perms.has('process:terminal')) throw new HttpError(403, 'denied');
    return s;
  }

  /** Review 7.2 (finding 6): one upload at a time per person; false while one runs. Pair with `uploadDone`. */
  uploadStart(userId: string): boolean {
    if (this.uploads.has(userId)) return false;
    this.uploads.add(userId);
    return true;
  }

  uploadDone(userId: string): void {
    this.uploads.delete(userId);
  }

  /** HTTP rounds (app): input and size in, output since a position out. */
  io(p: Principal, sid: string | null, id: string, body: { input?: unknown; cols?: unknown; rows?: unknown; since?: unknown }): { out: string; seq: number; exited: boolean; code: number | null } {
    const s = this.sessions.get(id);
    if (!s || !this.owns(s, p, sid)) throw new HttpError(404, 'not_found');
    if (!this.attachable(s, 'http')) throw new HttpError(404, 'not_found');
    this.adopt(s, sid);
    if (s.attached === 'none' && s.everAttached) this.log(s, 'terminal.reattach', 'http');
    s.attached = 'http';
    s.everAttached = true;
    s.detachedAt = null;
    s.lastPoll = Date.now();
    if (typeof body.input === 'string') {
      if (body.input.length > MAX_INPUT) throw new HttpError(413, 'too_large');
      this.input(s, body.input);
    }
    if (!s.chat && typeof body.cols === 'number' && typeof body.rows === 'number') s.pty?.resize(clamp(body.cols, 20, 400, 80), clamp(body.rows, 5, 200, 24));
    const since = typeof body.since === 'number' && Number.isInteger(body.since) && body.since >= 0 ? body.since : 0;
    const have = s.seq - s.out.length;
    // 8.4.0: a chat session answers whole lines after the position (from 0: its replay).
    const out = s.chat ? s.chat.since(since) : since >= s.seq ? '' : s.out.slice(Math.max(0, since - have));
    if (s.exited !== undefined && since >= s.seq) this.end(s, 'exited');
    return { out, seq: s.seq, exited: s.exited !== undefined, code: s.exited ?? null };
  }

  close(p: Principal, sid: string | null, id: string): void {
    const s = this.sessions.get(id);
    if (!s || !this.owns(s, p, sid)) throw new HttpError(404, 'not_found');
    this.end(s, 'closed by the page');
  }

  /** 7.1: the page's new name for a session (a renamed tab), kept for the list after a reload. */
  rename(p: Principal, sid: string | null, id: string, title: unknown): void {
    const s = this.sessions.get(id);
    if (!s || s.closed || !this.owns(s, p, sid)) throw new HttpError(404, 'not_found');
    if (typeof title !== 'string') throw new HttpError(400, 'bad_request');
    const t = title.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60);
    s.title = t === '' ? null : t;
  }

  /** WebSocket upgrades of `/v3/ext/terminal`; false when the path is not ours. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://local').pathname;
    } catch {
      return false;
    }
    if (this.rechner.upgrade(req, socket, head)) return true;
    if (pathname !== '/v3/ext/terminal') return false;
    void this.accept(req, socket, head).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : 500;
      if (socket.writable) socket.end(`HTTP/1.1 ${status} Refused\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
      socket.destroy();
    });
    return true;
  }

  private async accept(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const key = req.headers['sec-websocket-key'];
    if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' || typeof key !== 'string' || !/^[+/0-9A-Za-z]{22}==$/.test(key)) throw new HttpError(400, 'bad_request');
    const bearer = (req.headers.authorization ?? '').startsWith('Bearer ');
    const origin = req.headers.origin;
    // Cross-site WebSocket hijacking: only the server's own page (or an app with its key and no Origin).
    if (origin !== undefined ? origin !== publicBase(req) : !bearer) throw new HttpError(403, 'origin');
    const session = await signIn(this.service, req, { setHeader: () => undefined }, '/v3/ext/terminal');
    if (session.reserve) throw new HttpError(403, 'reserve_key');
    const auth = buildAuth(this.service, req, session);
    if (auth.claude) throw new HttpError(403, 'mcp_key');
    const principal = this.service.principal(session, auth.kind);
    const sid = auth.kind === 'browser' ? cookieOf(req) : null;
    await new Promise<void>((resolve) => {
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        resolve();
        const first = setTimeout(() => ws.close(4400, 'no session'), 5000);
        let s: Session | null = null;
        ws.on('message', (data: Buffer, isBinary: boolean) => {
          if (isBinary) return ws.close(4400, 'text only');
          let m: { t?: unknown; session?: unknown; d?: unknown; c?: unknown; r?: unknown };
          try {
            m = JSON.parse(data.toString('utf8')) as typeof m;
          } catch {
            return ws.close(4400, 'bad message');
          }
          if (!s) {
            clearTimeout(first);
            const cand = typeof m.session === 'string' ? this.sessions.get(m.session) : undefined;
            if (!cand || !this.owns(cand, principal, sid) || !this.attachable(cand, 'ws')) return ws.close(4403, 'no such session');
            s = cand;
            this.adopt(s, sid);
            // 7.1: a second window of the same browser takes the session over; the first one is told so.
            const old = s.ws;
            if (old && old !== ws) {
              s.ws = null;
              old.close(4409, 'taken over');
            }
            if (s.everAttached) this.log(s, 'terminal.reattach', 'ws');
            s.attached = 'ws';
            s.everAttached = true;
            s.detachedAt = null;
            s.ws = ws;
            // 8.4.0: a chat session replays its kept lines (whole lines, see chat.ts).
            const replay = s.chat ? s.chat.replay() : s.out;
            if (replay) ws.send(JSON.stringify({ t: 'out', d: replay }));
            if (s.exited !== undefined) this.exited(s, s.exited);
            return;
          }
          if (m.t === 'in' && typeof m.d === 'string' && m.d.length <= MAX_INPUT) this.input(s, m.d);
          else if (m.t === 'resize' && !s.chat && typeof m.c === 'number' && typeof m.r === 'number') s.pty?.resize(clamp(m.c, 20, 400, 80), clamp(m.r, 5, 200, 24));
        });
        // 7.1: a lost connection detaches (only if this socket still holds the session, not after a take-over).
        ws.on('close', () => {
          clearTimeout(first);
          if (s && s.ws === ws) this.detach(s);
        });
        ws.on('error', () => {
          if (s && s.ws === ws) this.detach(s);
        });
      });
    });
  }

  /** Ends sessions whose rights are gone; also unattached ones after the attach time and idle HTTP ones. */
  sweep(): void {
    if (this.sessions.size === 0) return;
    let keys: Set<string>;
    try {
      keys = new Set(this.service.tokens().map((t) => t.id));
    } catch {
      keys = new Set();
    }
    const now = Date.now();
    for (const s of [...this.sessions.values()]) {
      let ok = true;
      let why = 'rights changed';
      let idle = false;
      try {
        const perms = this.rights.effective(s.principal, s.vaultId, s.extId).perms;
        ok = perms.has('process:terminal') && (s.program === null || perms.run(s.program));
        // 7.2: the key counts for every session (an idle browser session must not keep a revoked key's terminal).
        ok &&= keys.has(s.keyId);
        if (ok && s.sid !== null && s.orphan === null) {
          const w = this.service.webSession(s.sid, false);
          if (w === null) {
            ok = false;
            why = 'signed out';
          } else if (w === 'idle') idle = true;
        }
        // 7.3: a session on the person's computer does not need the server's own terminal mode.
        if (this.mode().kind === 'off' && s.pty?.backend !== 'rechner') ok = false;
      } catch {
        ok = false;
      }
      if (!ok) this.end(s, why, 4403);
      else if (idle) this.orphaned(s);
      else if (s.attached === 'none' && !this.attachable(s, 'http', now)) this.end(s, s.everAttached ? 'detached too long' : 'not attached');
      else if (s.attached === 'http' && now - s.lastPoll > this.opts.pollIdleMs) this.detach(s);
    }
  }

  /**
   * Review 7.2 (finding 7): an explicit sign-out of a browser session of this person with this key also ends the
   * sessions an earlier, idle browser session left running for a new sign-in.
   */
  endOrphans(userId: string, keyId: string): void {
    for (const s of [...this.sessions.values()]) if (s.userId === userId && s.keyId === keyId && s.orphan !== null) this.end(s, 'signed out', 4403);
  }

  /** Review 7.2 (finding 4): the person is deleted: all their sessions end and the cockpit's last pull is waited for. */
  async endUser(userId: string): Promise<void> {
    this.texterkennung.dropUser(userId);
    for (const s of [...this.sessions.values()]) if (s.userId === userId) this.end(s, 'person deleted', 4403);
    this.rechner.dropUser(userId);
    await this.vorgangSync.drop(userId);
  }

  /** Server shutdown or tests: every session ends. */
  closeAll(): void {
    clearInterval(this.timer);
    for (const s of [...this.sessions.values()]) this.end(s, 'server stops');
    this.rechner.closeAll();
  }

  count(): number {
    return this.sessions.size;
  }
}

function clamp(v: number, min: number, max: number, dflt: number): number {
  return Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : dflt;
}

function cookieOf(req: IncomingMessage): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === 'bsa_session') return v.join('=');
  }
  return null;
}
