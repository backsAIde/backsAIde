import type { McpServerEntry } from '@backsaide/core';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { buildAuth, deviceGate, signIn } from '../../api/rest/router.js';
import { HttpError } from '../../api/rest/util.js';
import type { Service } from '../../service.js';
import { agentKnowsChat, agentKnowsOcr, agentKnowsProjects, parseFromAgent, resumeIdOk, RECHNER_LABEL_PREFIX, RECHNER_MAX_FRAME, RECHNER_PATH, RECHNER_PROTOCOL, type FromAgent, type ToAgent } from '../../rechner/protocol.js';
import { ExtError } from '../rights.js';
import type { Pty } from './pty.js';
import type { LogFile } from './vorgaenge-sync.js';

/**
 * 7.3: the server side of the Rechner-Agent (see rechner/protocol.ts). Claude Code of a cockpit session runs on the
 * person's own computer instead of the server: the server only carries the bytes, so many people can work at the same
 * time without the server (a Pi) running out of memory.
 *
 * - Only the device key of a registered Rechner-Agent signs in here (no browser cookie, no Origin, no "Für Claude"
 *   key, no reserve key, no phone key); the device is registered and counted like a phone and is gone with its key.
 * - Sessions of a person go only to that person's own agents (8.7.0: the first that answers in the person's order for
 *   a new session, up to 8.6 the newest connection; a running session stays with the agent that runs it). An agent of one key replaces only an older connection of the same key.
 * - A lost connection keeps the sessions `graceMs` long: the agent comes back and names the sessions it still runs;
 *   whatever it names that the server does not know (any more) is ended on the computer.
 * - The agent decides what it starts; the server can only ask for Claude Code (see the protocol).
 */

/** 8.5.0: how long a session waits for its agent after a lost connection. */
export const RECHNER_GRACE_MS = 10 * 60_000;

/** 8.7.0: one of the person's computers for the cockpit (paired name, connected now), in the order of new sessions. */
export interface MachineInfo {
  id: string;
  name: string;
  connected: boolean;
}

export interface RechnerInfo {
  name: string;
  version: string;
  /** 8.4.0: 'ja' for a J/A agent. */
  edition?: 'ja';
  since: string;
  max: number;
}

interface Conn {
  ws: WebSocket;
  userId: string;
  keyId: string;
  info: RechnerInfo | null;
  at: number;
  /** 7.6.0: heard from since the last ping (pong or any message); when it was pinged last. */
  alive: boolean;
  pingAt: number;
  /** 8.7.0: waiting reachability checks (`probe`), answered by the next pong. */
  pongs: (() => void)[];
}

/** 8.7.0: start failures after which a new session tries the person's next computer. */
const SWITCH_ON = new Set(['rechner_offline', 'rechner_timeout', 'rechner_full', 'claude_missing', 'pty_missing', 'rechner_update', 'rechner_refused']);

interface Wait {
  keyId: string;
  resolve: (m: FromAgent) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export interface HubOptions {
  /** How long sessions wait for their agent to come back (default 10 minutes since 8.5.0). */
  graceMs?: number;
  /** 8.5.0: the clock of that wait (tests jump over minutes; the heartbeat keeps the real time). */
  graceNow?: () => number;
  /** How long a start or a request may take (default 20 s). */
  replyMs?: number;
  sweepMs?: number;
  /**
   * 7.6.0: a ping to every agent this often (default 30 s); no answer until the next one ends the connection, so the
   * agent connects again. Found 24.11.2026: after a change in the router both sides took a dead connection for alive
   * and "+ Claude" ran into "Dein Rechner hat nicht rechtzeitig geantwortet".
   */
  heartbeatMs?: number;
  /**
   * 8.7.0: how long the first computer of the person's order may take to answer a ping before a new session goes to the
   * next one (default 4 s). A sleeping laptop keeps its connection open on the server until the heartbeat cuts it.
   */
  probeMs?: number;
}

export interface HubDeps {
  /** The person a registered Rechner-Agent key belongs to, or null for any other key. */
  rechnerOwner: (keyId: string) => string | null;
  audit: (userId: string, what: string, detail: string) => void;
  /** Device keys that went away: their agents' notes keys go too. */
  sweepKeys?: () => void;
  /** 8.7.0: the person's Rechner-Agent keys in the order a new session tries them (agentgate.ts rechnerOrder). */
  order?: (userId: string) => string[];
  /** 8.7.0: the name a Rechner-Agent was paired under (its device key's label), or null. */
  label?: (keyId: string) => string | null;
}

/** One cockpit session that runs on a person's computer (bound to the agent key that runs it). */
export class RemotePty implements Pty {
  readonly backend = 'rechner' as const;
  pid = 0;
  lostAt: number | null = null;
  done = false;
  /** 8.7.0: the computer it runs on (its paired name) and the ones before it in the order that did not answer. */
  machine = '';
  skipped: string[] = [];
  private data: ((d: string) => void)[] = [];
  private errs: ((d: string) => void)[] = [];
  private exits: ((code: number | null) => void)[] = [];

  constructor(
    readonly id: string,
    readonly userId: string,
    readonly keyId: string,
    private readonly send: (m: ToAgent) => boolean,
    private readonly gone: (p: RemotePty) => void,
  ) {}

  write(d: string): void {
    if (!this.done) this.send({ t: 'in', id: this.id, d });
  }

  resize(c: number, r: number): void {
    if (!this.done) this.send({ t: 'resize', id: this.id, c, r });
  }

  /** Ends it on the computer (an agent away now ends it when it comes back: unknown ids are killed at hello). */
  kill(): void {
    if (this.done) return;
    this.send({ t: 'kill', id: this.id });
    this.exit(null);
  }

  onData(cb: (d: string) => void): void {
    this.data.push(cb);
  }

  /** 8.4.0: error output of a chat session (the agent sends it apart). */
  onErr(cb: (d: string) => void): void {
    this.errs.push(cb);
  }

  onExit(cb: (code: number | null) => void): void {
    this.exits.push(cb);
  }

  out(d: string): void {
    if (!this.done) for (const cb of this.data) cb(d);
  }

  err(d: string): void {
    if (!this.done) for (const cb of this.errs) cb(d);
  }

  exit(code: number | null): void {
    if (this.done) return;
    this.done = true;
    // Review 7.3 (finding 4): an ended session leaves the hub at once (it held the session and its buffer).
    this.gone(this);
    for (const cb of this.exits) cb(code);
    this.data = [];
    this.errs = [];
    this.exits = [];
  }
}

export class RechnerHub {
  /** Connections by agent key id. */
  private readonly conns = new Map<string, Conn>();
  private readonly ptys = new Map<string, RemotePty>();
  private readonly waits = new Map<string, Wait>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: RECHNER_MAX_FRAME, perMessageDeflate: false, clientTracking: false });
  private readonly timer: NodeJS.Timeout;
  private readonly graceMs: number;
  private readonly graceNow: () => number;
  private readonly replyMs: number;
  private readonly heartbeatMs: number;
  private readonly probeMs: number;

  constructor(
    private readonly service: Service,
    private readonly deps: HubDeps,
    opts: HubOptions = {},
  ) {
    // 8.5.0 (owner, 30.11.2026: a session died after a short network loss): 10 minutes instead of 2. The session keeps
    // running on the computer meanwhile; the agent names it when it is back.
    this.graceMs = opts.graceMs ?? RECHNER_GRACE_MS;
    this.graceNow = opts.graceNow ?? Date.now;
    this.replyMs = opts.replyMs ?? 20_000;
    this.heartbeatMs = opts.heartbeatMs ?? 30_000;
    this.probeMs = opts.probeMs ?? 4000;
    this.timer = setInterval(() => this.sweep(), opts.sweepMs ?? 5000);
    this.timer.unref();
  }

  /**
   * 8.7.0: the person's connected agents in the person's order (see `HubDeps.order`); agents the order does not know
   * come last, newest first. Up to 8.6 a new session always went to the newest connection.
   */
  private ordered(userId: string): Conn[] {
    const order = this.deps.order?.(userId) ?? [];
    const rank = (c: Conn): number => {
      const i = order.indexOf(c.keyId);
      return i < 0 ? order.length : i;
    };
    return [...this.conns.values()].filter((c) => c.userId === userId && c.info !== null).sort((a, b) => rank(a) - rank(b) || b.at - a.at);
  }

  /** The first connected agent of the person's order. */
  private first(userId: string): Conn | null {
    return this.ordered(userId)[0] ?? null;
  }

  /**
   * The name a computer is shown under: the name it gives itself when connected (its pairing name), else the label of
   * its device key without the "Rechner " the pairing puts in front.
   */
  private nameOf(keyId: string, c?: Conn): string {
    const label = this.deps.label?.(keyId);
    return c?.info?.name || (label?.startsWith(RECHNER_LABEL_PREFIX) ? label.slice(RECHNER_LABEL_PREFIX.length) : label) || 'Rechner';
  }

  /** 8.7.0: true when the agent answers a ping within `ms` (a sleeping computer's connection stays open but is silent). */
  private probe(c: Conn, ms: number): Promise<boolean> {
    if (c.ws.readyState !== c.ws.OPEN) return Promise.resolve(false);
    return new Promise((resolve) => {
      const done = (ok: boolean): void => {
        clearTimeout(timer);
        c.pongs = c.pongs.filter((f) => f !== hit);
        resolve(ok);
      };
      const hit = (): void => done(true);
      const timer = setTimeout(() => done(false), ms);
      c.pongs.push(hit);
      try {
        c.ws.ping();
      } catch {
        done(false);
      }
    });
  }

  /**
   * 8.7.0: which of these agents (in order) answer a ping within `probeMs`, all pinged at once. The last one counts as
   * answering without a ping: with nothing behind it, its own requests time out as before.
   */
  private answering(list: Conn[]): Promise<boolean[]> {
    return Promise.all(list.map((c, i) => (i === list.length - 1 ? Promise.resolve(true) : this.probe(c, this.probeMs))));
  }

  /** 8.7.0: the first agent of the person's order that answers (where a new session would start now). */
  private async reachable(userId: string): Promise<Conn | null> {
    const list = this.ordered(userId);
    const ok = await this.answering(list);
    return list.find((_, i) => ok[i]) ?? null;
  }

  /** The person's agent as it introduced itself (the first of the order), or null when none is connected. */
  info(userId: string): RechnerInfo | null {
    return this.first(userId)?.info ?? null;
  }

  connected(userId: string): boolean {
    return this.first(userId) !== null;
  }

  /** 7.4: all connected agents for the admin overview (who, which computer, since when, how many sessions; never content). */
  all(): { userId: string; keyId: string; name: string; version: string; edition?: 'ja'; since: string; max: number; running: number }[] {
    const out: { userId: string; keyId: string; name: string; version: string; edition?: 'ja'; since: string; max: number; running: number }[] = [];
    for (const c of this.conns.values()) if (c.info) out.push({ userId: c.userId, keyId: c.keyId, ...c.info, running: this.running(c.userId, c.keyId) });
    return out;
  }

  /** Sessions of the person that run on a computer now (all agents). */
  running(userId: string, keyId?: string): number {
    let n = 0;
    for (const p of this.ptys.values()) if (p.userId === userId && !p.done && (keyId === undefined || p.keyId === keyId)) n++;
    return n;
  }

  private send(keyId: string, m: ToAgent): boolean {
    const c = this.conns.get(keyId);
    if (!c || c.info === null || c.ws.readyState !== c.ws.OPEN) return false;
    c.ws.send(JSON.stringify(m));
    return true;
  }

  /** Asks an agent for something and waits for its answer with the same request id. */
  private ask(keyId: string, m: (req: string) => ToAgent): Promise<FromAgent> {
    const req = randomBytes(8).toString('hex');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waits.delete(req);
        reject(new ExtError('unavailable', 'rechner_timeout'));
      }, this.replyMs);
      this.waits.set(req, { keyId, resolve, reject, timer });
      if (!this.send(keyId, m(req))) {
        clearTimeout(timer);
        this.waits.delete(req);
        reject(new ExtError('unavailable', 'rechner_offline'));
      }
    });
  }

  /**
   * Starts Claude Code on one of the person's computers for the cockpit session `id`. `token(keyId)` gives that agent's
   * own "Für Claude" key for the notes. Rejects with ExtError `rechner_offline`, `rechner_full`, `agent_not_found`,
   * `claude_missing`, `pty_missing`, `rechner_refused` or `rechner_timeout`.
   *
   * 8.7.0 (owner, 06.12.2026): the computers are tried in the person's order. One that does not answer a ping within
   * `probeMs`, or that cannot start the session (away, full, too old, no Claude Code), hands over to the next connected
   * one; the session tells where it runs and which computers before it were not reachable. Resuming a chat stays on the
   * first computer (the conversation is stored only there).
   */
  async open(userId: string, id: string, cols: number, rows: number, token: (keyId: string) => Promise<string>, agent: string | null, project: string | null = null, remote: string | null = null, mcp: McpServerEntry[] = [], o: { chat?: boolean; resume?: string | null; ocr?: boolean } = {}): Promise<RemotePty> {
    const chat = o.chat === true;
    const resume = chat && o.resume ? o.resume : null;
    // 9.1.0: a text recognition job is a fresh chat without agent, project, Remote Control, resume or MCP servers.
    const ocr = o.ocr === true;
    if (ocr && (!chat || resume !== null || agent !== null || project !== null || remote !== null || mcp.length > 0)) throw new ExtError('bad_request', 'bad_request');
    if (resume !== null && !resumeIdOk(resume)) throw new ExtError('bad_request', 'bad_request');
    if (chat && remote !== null) throw new ExtError('bad_request', 'bad_request');
    const order = this.deps.order?.(userId) ?? [];
    const list = this.ordered(userId);
    const tries = resume !== null ? list.slice(0, 1) : list;
    const ok = await this.answering(tries);
    let last: Error = new ExtError('unavailable', 'rechner_offline');
    for (let i = 0; i < tries.length; i++) {
      const c = tries[i];
      if (!c) continue;
      const more = i < tries.length - 1;
      if (!ok[i]) {
        last = new ExtError('unavailable', 'rechner_timeout');
        continue;
      }
      let pty: RemotePty;
      try {
        pty = await this.openOn(c, userId, id, cols, rows, token, agent, project, remote, mcp, chat, resume, ocr);
      } catch (e) {
        if (more && e instanceof ExtError && SWITCH_ON.has(e.message)) {
          last = e;
          continue;
        }
        throw e;
      }
      pty.machine = this.nameOf(c.keyId, c);
      // Everything before it in the order did not take it: not connected, silent, or refused.
      const at = order.indexOf(c.keyId);
      const before = at < 0 ? tries.slice(0, i).map((x) => x.keyId) : order.slice(0, at);
      pty.skipped = before.map((k) => this.nameOf(k, this.conns.get(k)));
      if (pty.skipped.length) this.deps.audit(userId, 'rechner.switch', `${pty.machine} (${pty.skipped.join(', ')} nicht erreichbar)`);
      return pty;
    }
    throw last;
  }

  /** Starts the session on this one agent (see `open`). */
  private async openOn(c: Conn, userId: string, id: string, cols: number, rows: number, token: (keyId: string) => Promise<string>, agent: string | null, project: string | null, remote: string | null, mcp: McpServerEntry[], chat: boolean, resume: string | null, ocr = false): Promise<RemotePty> {
    if (!c.info || this.conns.get(c.keyId) !== c) throw new ExtError('unavailable', 'rechner_offline');
    // 7.6.0: an older agent ignores the project and would start in the work folder; it is asked to update instead.
    if (project !== null && !agentKnowsProjects(c.info.version)) throw new ExtError('unavailable', 'rechner_update');
    // 8.4.0: an older agent drops `chat` and would start a terminal instead.
    if (chat && !agentKnowsChat(c.info.version)) throw new ExtError('unavailable', 'rechner_update');
    // 9.1.0: an older agent drops `ocr` and would start a chat with every tool and the notes.
    if (ocr && !agentKnowsOcr(c.info.version)) throw new ExtError('unavailable', 'rechner_update');
    if (this.running(userId, c.keyId) >= c.info.max) throw new ExtError('limit', 'rechner_full');
    const keyId = c.keyId;
    const pty = new RemotePty(id, userId, keyId, (m) => this.send(keyId, m), (p) => {
      if (this.ptys.get(p.id) === p) this.ptys.delete(p.id);
    });
    // Counted at once, so two starts at the same time cannot both pass the limit.
    this.ptys.set(id, pty);
    let tok = '';
    try {
      // 9.1.0 (security review, L3): a text recognition job never gets a notes key (it has no MCP server anyway).
      if (!ocr) tok = await token(keyId);
    } catch {
      this.ptys.delete(id);
      throw new ExtError('unavailable', 'notes_setup_failed');
    }
    return new Promise((resolve, reject) => {
      const fail = (e: Error): void => {
        if (this.ptys.get(id) === pty) this.ptys.delete(id);
        pty.done = true;
        reject(e);
      };
      const timer = setTimeout(() => {
        this.waits.delete(id);
        this.send(keyId, { t: 'kill', id });
        fail(new ExtError('unavailable', 'rechner_timeout'));
      }, this.replyMs);
      this.waits.set(id, {
        keyId,
        timer,
        resolve: (m) => {
          if (m.t === 'opened') {
            pty.pid = m.pid;
            resolve(pty);
          } else fail(new ExtError(m.t === 'refused' && m.code === 'agent_not_found' ? 'not_found' : 'unavailable', m.t === 'refused' ? m.code : 'rechner_refused'));
        },
        reject: fail,
      });
      if (!this.send(keyId, { t: 'open', id, cols, rows, token: tok, agent, project, ...(remote !== null ? { remote } : {}), ...(mcp.length ? { mcp } : {}), ...(chat ? { chat: true as const } : {}), ...(resume !== null ? { resume } : {}), ...(ocr ? { ocr: true as const } : {}) })) {
        clearTimeout(timer);
        this.waits.delete(id);
        fail(new ExtError('unavailable', 'rechner_offline'));
      }
    });
  }

  /** An image for a session on a computer; answers the path on the computer. */
  async putFile(userId: string, id: string, name: string, bytes: Buffer): Promise<string> {
    const p = this.ptys.get(id);
    if (!p || p.userId !== userId || p.done) throw new ExtError('not_found');
    const r = await this.ask(p.keyId, (req) => ({ t: 'file', req, id, name, b64: bytes.toString('base64') }));
    if (r.t !== 'file' || typeof r.path !== 'string') throw new ExtError(r.t === 'file' && r.error === 'quota' ? 'limit' : 'unavailable', r.t === 'file' && r.error === 'quota' ? 'quota' : 'file_put_failed');
    return r.path;
  }

  /**
   * 7.6.0: the project folders in the work folder of the person's computer (empty for an older agent). 8.6.0: with
   * whether Claude may run commands there (`cmds`; an older agent does not say). 8.7.0: of the first computer of the
   * person's order that answers (where a new session would start), with its name (`machine`).
   */
  async projects(userId: string): Promise<{ names: string[]; cmds?: 'blocked' | 'allowed'; machine: string }> {
    const c = await this.reachable(userId);
    if (!c?.info) throw new ExtError('unavailable', 'rechner_offline');
    if (!agentKnowsProjects(c.info.version)) throw new ExtError('unavailable', 'rechner_update');
    const machine = this.nameOf(c.keyId, c);
    const r = await this.ask(c.keyId, (req) => ({ t: 'projects', req }));
    if (r.t !== 'projects') return { names: [], machine };
    return { names: [...r.names].sort((a, b) => a.localeCompare(b, 'de')), ...(r.cmds ? { cmds: r.cmds } : {}), machine };
  }

  /**
   * 8.7.0: the person's paired computers in the order a new session tries them, whether each is connected now and
   * which one the person put first (for the cockpit's choice).
   */
  machines(userId: string): MachineInfo[] {
    const order = this.deps.order?.(userId) ?? [];
    return order.map((k) => {
      const c = this.conns.get(k);
      return { id: k, name: this.nameOf(k, c), connected: c?.info != null && c.userId === userId };
    });
  }

  /** The session logs in the work folder of the person's first computer that answers (Vorgänge). */
  async logList(userId: string): Promise<LogFile[]> {
    const c = await this.reachable(userId);
    if (!c) return [];
    const r = await this.ask(c.keyId, (req) => ({ t: 'logs', req }));
    return r.t === 'logs' ? r.files.sort((a, b) => b.mtime - a.mtime) : [];
  }

  async logGet(userId: string, uuid: string): Promise<string> {
    const c = await this.reachable(userId);
    if (!c) throw new ExtError('not_found');
    const r = await this.ask(c.keyId, (req) => ({ t: 'log', req, uuid }));
    if (r.t !== 'log' || typeof r.text !== 'string') throw new ExtError('not_found');
    return r.text;
  }

  /** WebSocket upgrades of `/v3/ext/rechner`; false when the path is not ours. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://local').pathname;
    } catch {
      return false;
    }
    if (pathname !== RECHNER_PATH) return false;
    void this.accept(req, socket, head).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : 500;
      const code = e instanceof HttpError ? e.code : 'error';
      const body = JSON.stringify({ error: code });
      if (socket.writable) socket.end(`HTTP/1.1 ${status} Refused\r\nconnection: close\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
      socket.destroy();
    });
    return true;
  }

  private async accept(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const key = req.headers['sec-websocket-key'];
    if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' || typeof key !== 'string' || !/^[+/0-9A-Za-z]{22}==$/.test(key)) throw new HttpError(400, 'bad_request');
    // Only a program with a device key: no page (Origin), no browser cookie.
    if (req.headers.origin !== undefined || !(req.headers.authorization ?? '').startsWith('Bearer ')) throw new HttpError(403, 'device_key_only');
    delete req.headers.cookie;
    const session = await signIn(this.service, req, { setHeader: () => undefined }, RECHNER_PATH);
    if (session.reserve) throw new HttpError(403, 'reserve_key');
    const auth = buildAuth(this.service, req, session);
    if (auth.claude || auth.kind !== 'app') throw new HttpError(403, 'device_key_only');
    // Review 7.3 (finding 2): only the key of a registered Rechner-Agent of this very person, never a phone's key.
    if (this.deps.rechnerOwner(auth.keyId) !== auth.userId) throw new HttpError(403, 'not_a_rechner');
    await deviceGate(this.service, req, session.tokenId, session.userId);
    const userId = auth.userId;
    const keyId = auth.keyId;
    await new Promise<void>((resolve) => {
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        resolve();
        const c: Conn = { ws, userId, keyId, info: null, at: Date.now(), alive: true, pingAt: Date.now(), pongs: [] };
        ws.on('pong', () => {
          c.alive = true;
          for (const f of c.pongs.splice(0)) f();
        });
        const first = setTimeout(() => ws.close(4400, 'no hello'), 10_000);
        ws.on('message', (data: Buffer, isBinary: boolean) => {
          if (isBinary) return ws.close(4400, 'text only');
          c.alive = true;
          const m = parseFromAgent(data.toString('utf8'));
          if (!m) return;
          if (c.info === null) {
            if (m.t !== 'hello' || m.protocol !== RECHNER_PROTOCOL) return ws.close(4400, 'protocol');
            clearTimeout(first);
            this.hello(c, m);
            return;
          }
          this.message(c, m);
        });
        ws.on('close', () => {
          clearTimeout(first);
          this.lost(c);
        });
        ws.on('error', () => this.lost(c));
      });
    });
  }

  /** The agent introduced itself: it takes over its key's sessions; ids it names that are not running here end there. */
  private hello(c: Conn, m: Extract<FromAgent, { t: 'hello' }>): void {
    const old = this.conns.get(c.keyId);
    if (old && old !== c) {
      this.conns.delete(c.keyId);
      old.ws.close(4409, 'replaced by a newer connection of this computer');
    }
    c.info = { name: m.name, version: m.version, ...(m.edition ? { edition: m.edition } : {}), max: m.max, since: new Date().toISOString() };
    c.at = Date.now();
    this.conns.set(c.keyId, c);
    const still = new Set(m.sessions);
    for (const p of [...this.ptys.values()]) {
      if (p.keyId !== c.keyId || p.done) continue;
      if (still.has(p.id)) p.lostAt = null;
      // The computer does not run it any more (restarted): the session ends. One still starting is left alone.
      else if (p.pid !== 0) p.exit(null);
    }
    // Review 7.3 (finding 5): what the computer still runs but the server does not know (any more) ends there.
    for (const id of still) {
      const p = this.ptys.get(id);
      if (!p || p.done || p.keyId !== c.keyId) c.ws.send(JSON.stringify({ t: 'kill', id } satisfies ToAgent));
    }
    this.deps.audit(c.userId, 'rechner.connect', `${m.name} ${m.version}`);
  }

  private message(c: Conn, m: FromAgent): void {
    if (m.t === 'out' || m.t === 'err' || m.t === 'exit') {
      const p = this.ptys.get(m.id);
      // Only sessions this agent runs: an agent can never write into another terminal.
      if (!p || p.keyId !== c.keyId) return;
      if (m.t === 'out') p.out(m.d);
      else if (m.t === 'err') p.err(m.d);
      else p.exit(m.code);
      return;
    }
    const key = m.t === 'opened' || m.t === 'refused' ? m.id : m.t === 'hello' ? '' : m.req;
    const w = this.waits.get(key);
    if (!w || w.keyId !== c.keyId) return;
    clearTimeout(w.timer);
    this.waits.delete(key);
    w.resolve(m);
  }

  /** The connection is gone: open requests fail, sessions wait `graceMs` for the agent to come back. */
  private lost(c: Conn): void {
    if (this.conns.get(c.keyId) !== c) return;
    this.conns.delete(c.keyId);
    const now = this.graceNow();
    for (const p of this.ptys.values()) if (p.keyId === c.keyId && !p.done) p.lostAt ??= now;
    for (const [k, w] of [...this.waits]) {
      if (w.keyId !== c.keyId) continue;
      clearTimeout(w.timer);
      this.waits.delete(k);
      w.reject(new ExtError('unavailable', 'rechner_offline'));
    }
    if (c.info) this.deps.audit(c.userId, 'rechner.disconnect', c.info.name);
  }

  /** Ends sessions whose agent did not come back, and connections whose key was revoked or is no agent's any more. */
  sweep(): void {
    const now = Date.now();
    this.heartbeat(now);
    const g = this.graceNow();
    for (const p of [...this.ptys.values()]) if (p.lostAt !== null && g - p.lostAt > this.graceMs) p.exit(null);
    this.deps.sweepKeys?.();
    if (this.conns.size === 0) return;
    let keys: Set<string>;
    try {
      keys = new Set(this.service.tokens().map((t) => t.id));
    } catch {
      return;
    }
    for (const c of [...this.conns.values()]) if (!keys.has(c.keyId) || this.deps.rechnerOwner(c.keyId) !== c.userId) this.drop(c, 'key revoked');
  }

  /** 7.6.0: pings the agents; one that did not answer the last ping is cut off (it connects again by itself). */
  private heartbeat(now: number): void {
    const every = this.heartbeatMs;
    for (const c of [...this.conns.values()]) {
      if (now - c.pingAt < every) continue;
      if (!c.alive) {
        this.deps.audit(c.userId, 'rechner.timeout', c.info?.name ?? '');
        c.ws.terminate();
        this.lost(c);
        continue;
      }
      c.alive = false;
      c.pingAt = now;
      try {
        c.ws.ping();
      } catch {
        this.lost(c);
      }
    }
  }

  private drop(c: Conn, why: string): void {
    this.send(c.keyId, { t: 'bye', why });
    c.ws.close(4403, why);
    this.lost(c);
    for (const p of [...this.ptys.values()]) if (p.keyId === c.keyId) p.exit(null);
  }

  /** The person was deleted: the agents are sent away, their sessions end. */
  dropUser(userId: string): void {
    for (const c of [...this.conns.values()]) if (c.userId === userId) this.drop(c, 'person deleted');
  }

  closeAll(): void {
    clearInterval(this.timer);
    for (const c of [...this.conns.values()]) c.ws.close(1001, 'server stops');
    for (const p of [...this.ptys.values()]) p.exit(null);
    this.ptys.clear();
    this.conns.clear();
  }
}
