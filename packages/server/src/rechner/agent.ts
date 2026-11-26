import { mcpServersConfig, type McpServerEntry } from '@backsaide/core';
import { randomBytes } from 'node:crypto';
import { constants, existsSync, statSync } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { delimiter, join, resolve } from 'node:path';
import { homedir, hostname } from 'node:os';
import { WebSocket } from 'ws';
import { execWithInput } from '../ext/term/launch.js';
import { imageKind } from '../ext/term/files.js';
import { projectFolder, projectList } from '../ext/term/projects.js';
import { openPty, type Pty, type PtyOptions } from '../ext/term/pty.js';
import { STATUSLINE_JS, statusSettings } from '../ext/term/statusline.js';
import { fetchCert, isPin, pinCheck } from '../pinfetch.js';
import { VERSION } from '../version.generated.js';
import { AGENT_NAME, LOG_UUID, parseToAgent, remoteNameOk, RECHNER_MAX_FRAME, RECHNER_PATH, RECHNER_PROTOCOL, type FromAgent, type ToAgent } from './protocol.js';

/**
 * 7.3: the Rechner-Agent on the person's own computer (`backsaide-server.cjs rechner …`). It connects itself to the
 * person's backsAIde server (no open port on the computer) and starts Claude Code there for the person's cockpit
 * sessions, so the computer does the work and the server only carries the bytes.
 *
 * What it does and nothing else:
 * - starts only Claude Code (found on this computer), in its own work folder, with the person's notes connected;
 * - at most `max` sessions; an agent name the cockpit asks for must exist in the person's own agent folder;
 * - images from the cockpit go into `<work folder>/bilder` (only images by content, size and room limited);
 * - for the Vorgänge it lists and reads only the Claude logs of its work folder, never other Claude sessions.
 * The device key stays on the computer protected by Windows (DPAPI, only this Windows user); elsewhere in a file only
 * the user can read.
 */

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_FILES = 200;
const MAX_IMAGE_TOTAL = 500 * 1024 * 1024;
const MAX_LOG_BYTES = 4 * 1024 * 1024;
const MAX_OFFLINE_BUFFER = 256 * 1024;

export interface AgentConfig {
  url: string;
  pin: string | null;
  name: string;
  device: string;
  workdir: string;
  max: number;
  /**
   * 8.2 (security review 8.2, D3): Claude Code tools blocked on this computer (--disallowedTools), chosen here at
   * pairing, never by the server. Default: Bash (commands on this computer) is blocked.
   */
  blocked: string[];
}

/** 8.2: Claude Code's tools blocked unless the person allows them at pairing. */
export const DEFAULT_BLOCKED = ['Bash'];
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,60}$/;

/**
 * 8.2: the block list from the pairing options: `--erlauben Bash` takes Bash off the default list, `--sperren A,B` adds
 * tools. Only plain tool names (letters, digits, _); anything else is an error, so nothing odd reaches Claude's arguments.
 */
export function blockedTools(allow: string | undefined, block: string | undefined): string[] {
  return changeBlocked(DEFAULT_BLOCKED, allow, block);
}

/** 8.2.1: the same change applied to an existing list (`rechner werkzeuge`): other blocked tools stay blocked. */
export function changeBlocked(current: readonly string[], allow: string | undefined, block: string | undefined): string[] {
  const list = (s: string | undefined): string[] => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const n of [...list(allow), ...list(block)]) if (!TOOL_NAME.test(n)) throw new Error(`Ungültiger Werkzeugname: ${n.slice(0, 40)}`);
  const allowed = new Set(list(allow).map((x) => x.toLowerCase()));
  const out = current.filter((x) => !allowed.has(x.toLowerCase()));
  for (const n of list(block)) if (!out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n);
  return out.slice(0, 40);
}

/** What is blocked, as the agent says it after pairing or a change. */
const blockedText = (blocked: string[]): string => (blocked.length ? `Für Claude gesperrt: ${blocked.join(', ')}.` : 'Für Claude ist kein Werkzeug gesperrt (auch Befehle auf diesem Rechner sind erlaubt).');

export interface AgentSecrets {
  token: string;
  deviceSecret: string | null;
}

/**
 * 7.4.1: node-pty runs calls queued before the terminal was ready inside its own event handler; if the program ended
 * meanwhile, "Cannot resize a pty that has already exited" escapes there. It concerns one finished session, so the
 * agent goes on. Only that kind of message: every other error still ends the agent (the tray can restart it).
 */
export function isPtyNoise(e: unknown): boolean {
  return e instanceof Error && /\bpty\b/i.test(e.message);
}

/** Claude Code's folder name for a project: the working folder with every other character than A-Z, a-z, 0-9 as '-'. */
export function projectDirName(workdir: string): string {
  return resolve(workdir).replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * 7.4.2: the environment of a Claude session. Our own variables stay out, and so do the session markers of a Claude Code
 * that started this agent (installed from a Claude session): with them the new Claude took itself for a child session
 * and did not save its transcript; the messaging token must not leak into it either. Security review 7.4.2: also the
 * parent's program path, plugin data folder and effort level of that session.
 */
const CLAUDE_SESSION_VARS = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_PLUGIN_DATA|CLAUDE_CODE_(CHILD_[A-Z_]+|ENTRYPOINT|EXECPATH|MESSAGING_[A-Z_]+|SESSION_[A-Z_]+|SSE_PORT))$/i;
export function childEnv(src: NodeJS.ProcessEnv, platform: NodeJS.Platform): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) if (v !== undefined && !/^(BACKSAIDE_|BSA_)/i.test(k) && !CLAUDE_SESSION_VARS.test(k)) env[k] = v;
  if (platform !== 'win32') env.TERM = 'xterm-256color';
  // 7.4.4: Claude Code would take the mouse (its own selection, copied by OSC 52 the cockpit terminal ignores), so
  // marking text and Ctrl+C did not copy. With the mouse left to the terminal, marking and copying work as usual.
  env.CLAUDE_CODE_DISABLE_MOUSE = '1';
  return env;
}

/** The Claude Code configuration folder of this user (CLAUDE_CONFIG_DIR if set). */
export function claudeHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR && env.CLAUDE_CONFIG_DIR.trim() ? resolve(env.CLAUDE_CONFIG_DIR) : join(homedir(), '.claude');
}

/** Where Claude Code is on this computer: the native installer's place first, then the PATH. */
export function findClaude(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const win = platform === 'win32';
  const cands: string[] = win ? [join(homedir(), '.local', 'bin', 'claude.exe')] : [join(homedir(), '.local', 'bin', 'claude'), '/usr/local/bin/claude', '/opt/homebrew/bin/claude'];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (!dir.trim()) continue;
    for (const n of win ? ['claude.exe', 'claude.cmd'] : ['claude']) cands.push(join(dir.trim(), n));
  }
  for (const c of cands) {
    try {
      if (existsSync(c) && statSync(c).isFile()) return c;
    } catch {
      // next one
    }
  }
  return null;
}

/** The folder of the agent's settings (key, server, work folder). */
export function configDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.BSA_RECHNER_DIR) return resolve(env.BSA_RECHNER_DIR);
  if (process.platform === 'win32') return join(env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'backsAIde-Rechner');
  return join(homedir(), '.config', 'backsaide-rechner');
}

const PS = ['-NoProfile', '-NonInteractive', '-Command'];
const PS_PROTECT = "Add-Type -AssemblyName System.Security; $t=[Console]::In.ReadToEnd(); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($t),$null,'CurrentUser'))";
const PS_UNPROTECT = "Add-Type -AssemblyName System.Security; $t=[Console]::In.ReadToEnd().Trim(); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($t),$null,'CurrentUser'))";

function powershell(): string {
  return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

/** Protects the secrets for this Windows user (DPAPI); elsewhere they are kept as they are in a file only the user reads. */
export async function protect(text: string): Promise<string> {
  if (process.platform !== 'win32') return `plain:${Buffer.from(text).toString('base64')}`;
  const out = await execWithInput(powershell(), [...PS, PS_PROTECT], { env: { ...process.env } as Record<string, string>, maxBuffer: 64 * 1024, timeout: 30_000 }, text);
  return `dpapi:${out.trim()}`;
}

export async function unprotect(blob: string): Promise<string> {
  if (blob.startsWith('plain:')) return Buffer.from(blob.slice(6), 'base64').toString('utf8');
  if (blob.startsWith('dpapi:') && process.platform === 'win32') return (await execWithInput(powershell(), [...PS, PS_UNPROTECT], { env: { ...process.env } as Record<string, string>, maxBuffer: 64 * 1024, timeout: 30_000 }, blob.slice(6))).replace(/\r?\n$/, '');
  throw new Error('secrets of another computer or user');
}

export async function saveConfig(dir: string, cfg: AgentConfig, secrets: AgentSecrets): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, 'rechner.json'), `${JSON.stringify({ ...cfg, secrets: await protect(JSON.stringify(secrets)) }, null, 2)}\n`, { mode: 0o600 });
}

export async function loadConfig(dir: string): Promise<{ cfg: AgentConfig; secrets: AgentSecrets } | null> {
  let raw: string;
  try {
    raw = await readFile(join(dir, 'rechner.json'), 'utf8');
  } catch {
    return null;
  }
  const j = JSON.parse(raw) as AgentConfig & { secrets: string };
  const secrets = JSON.parse(await unprotect(j.secrets)) as AgentSecrets;
  return { cfg: { url: j.url, pin: j.pin, name: j.name, device: j.device, workdir: j.workdir, max: j.max, blocked: blockedOf(j) }, secrets };
}

/** 8.2: a pairing from before 8.2 has no list: Bash is blocked from now on. Only plain tool names count. */
function blockedOf(j: { blocked?: unknown }): string[] {
  return Array.isArray(j.blocked) ? j.blocked.filter((x): x is string => typeof x === 'string' && TOOL_NAME.test(x)).slice(0, 40) : [...DEFAULT_BLOCKED];
}

/**
 * 8.2.1: only the block list of the pairing, without opening the protected secrets (on Windows every unprotect starts
 * PowerShell for DPAPI, seconds each): read at every session start, and changed by `rechner werkzeuge`.
 */
export async function loadBlocked(dir: string): Promise<string[] | null> {
  try {
    return blockedOf(JSON.parse(await readFile(join(dir, 'rechner.json'), 'utf8')) as { blocked?: unknown });
  } catch {
    return null;
  }
}

async function saveBlocked(dir: string, blocked: string[]): Promise<void> {
  const file = join(dir, 'rechner.json');
  const j = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  await writeFile(file, `${JSON.stringify({ ...j, blocked }, null, 2)}\n`, { mode: 0o600 });
}

/** A server address the agent accepts: https, or http only on this computer (tests, a server on the same PC). */
export function checkUrl(u: string): string {
  const url = new URL(u.trim());
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('Die Adresse muss mit https:// beginnen.');
  // Review 7.4 (finding 1): nothing before "@" (https://own.example@other.example goes to other.example) and no path.
  if (url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) throw new Error('Bitte nur die Adresse des Servers angeben, z. B. https://backsaide.example.de');
  return `${url.protocol}//${url.host}`;
}

/** One HTTP call to the server (pinned when the server has no public certificate), with the answer's headers. */
export async function call(base: string, pin: string | null, method: string, path: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string; headers: IncomingHttpHeaders }> {
  const url = new URL(path, base);
  const tls = url.protocol === 'https:' && pin ? { ca: await fetchCert(url.hostname.replace(/^\[|\]$/g, ''), Number(url.port || 443), pin), checkServerIdentity: pinCheck(pin) } : {};
  const req = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((ok, fail) => {
    const r = req(url, { method, headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, agent: false, timeout: 30_000, ...tls }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => ok({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8'), headers: res.headers }));
      res.on('error', fail);
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', fail);
    r.end(body);
  });
}

/** Device headers as the server expects them from a paired device. */
function deviceHeaders(cfg: AgentConfig, secrets: AgentSecrets): Record<string, string> {
  return {
    authorization: `Bearer ${secrets.token}`,
    'x-device': cfg.device,
    'x-device-label': encodeURIComponent(`Rechner ${cfg.name}`.slice(0, 60)),
    ...(secrets.deviceSecret ? { 'x-device-secret': secrets.deviceSecret } : {}),
  };
}

/**
 * Pairing: trades the one-time code (made under Menü › Schlüssel › Gerät verbinden) for the computer's own device key,
 * fetches the device secret with a first call and saves everything. Answers the saved settings.
 */
export async function pairRechner(o: { url: string; code: string; pin?: string | null; name?: string; workdir?: string; max?: number; dir: string; blocked?: string[] }): Promise<AgentConfig> {
  const url = checkUrl(o.url);
  const pin = o.pin ? o.pin.trim() : null;
  if (pin !== null && !isPin(pin)) throw new Error('Der Fingerabdruck (PIN) hat nicht die richtige Form (43 Zeichen).');
  const name = (o.name ?? hostname()).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40) || 'PC';
  const paired = await call(url, pin, 'POST', '/v2/pair', {}, JSON.stringify({ code: o.code.trim().slice(0, 40), label: `Rechner ${name}` }));
  if (paired.status !== 201) throw new Error(paired.status === 429 ? 'Zu viele Versuche. Bitte etwas warten.' : 'Der Koppelcode wurde nicht angenommen (falsch, abgelaufen oder schon benutzt).');
  const token = (JSON.parse(paired.text) as { token?: unknown }).token;
  if (typeof token !== 'string') throw new Error('Der Server hat keinen Schlüssel geschickt.');
  const cfg: AgentConfig = { url, pin, name, device: randomBytes(16).toString('hex'), workdir: resolve(o.workdir ?? join(homedir(), 'backsAIde-Arbeit')), max: Math.max(1, Math.min(10, o.max ?? 3)), blocked: o.blocked ?? [...DEFAULT_BLOCKED] };
  // The first call with the new key approves this device past the second factor and gives it its device secret.
  const first = await call(url, pin, 'GET', '/v3/me/rechner', deviceHeaders(cfg, { token, deviceSecret: null }));
  if (first.status !== 200) throw new Error(`Der Server hat den neuen Schlüssel nicht angenommen (HTTP ${first.status}).`);
  const issued = first.headers['x-device-secret'];
  const secrets: AgentSecrets = { token, deviceSecret: typeof issued === 'string' ? issued : null };
  // The key becomes the key of this Rechner-Agent: from now on it opens nothing but the Rechner channel.
  const reg = await call(url, pin, 'POST', '/v3/me/rechner/register', deviceHeaders(cfg, secrets), '{}');
  if (reg.status !== 200) throw new Error(`Der Server hat den Rechner nicht angenommen (HTTP ${reg.status}).`);
  await mkdir(cfg.workdir, { recursive: true });
  await saveConfig(o.dir, cfg, secrets);
  return cfg;
}

interface Running {
  pty: Pty;
  /** Output while the server is not reachable (sent when it is back). */
  pending: string;
  exited: { code: number | null } | null;
}

export interface AgentDeps {
  spawn?: (cmd: string, args: string[], o: PtyOptions) => Pty;
  claudePath?: string | null;
  claudeHome?: string;
  log?: (line: string) => void;
  /** Wait before the next try after a lost connection (ms); default 2 s growing to 60 s. */
  retryMs?: (attempt: number) => number;
  /** 7.6.0: ping the server this often (default 30 s); no answer until the next ping: connect again. */
  heartbeatMs?: number;
}

export class RechnerAgent {
  private ws: WebSocket | null = null;
  private readonly sessions = new Map<string, Running>();
  /** Sessions being started (counted for the limit). */
  private readonly starting = new Set<string>();
  private stopped = false;
  private attempt = 0;
  private retry: NodeJS.Timeout | null = null;
  /** 7.6.0: the ping timer of the current connection and whether the server answered since the last ping. */
  private beat: NodeJS.Timeout | null = null;
  private alive = true;
  private readonly log: (line: string) => void;
  /** Settles when the agent stops for good (key revoked, replaced, stopped). */
  readonly done: Promise<string>;
  private finish!: (why: string) => void;

  constructor(
    private readonly cfg: AgentConfig,
    private readonly secrets: AgentSecrets,
    private readonly dir: string,
    private readonly deps: AgentDeps = {},
  ) {
    this.log = deps.log ?? ((l) => console.log(l));
    this.done = new Promise((r) => (this.finish = r));
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  running(): number {
    return this.sessions.size;
  }

  async start(): Promise<void> {
    await mkdir(this.cfg.workdir, { recursive: true });
    await this.connect();
  }

  /** Ends everything: the sessions on this computer stop, the connection closes. */
  stop(why = 'beendet'): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    if (this.beat) clearInterval(this.beat);
    for (const s of this.sessions.values()) s.pty.kill();
    this.sessions.clear();
    this.ws?.close(1000, 'agent stops');
    this.finish(why);
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const url = new URL(RECHNER_PATH, this.cfg.url);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    let tls = {};
    try {
      if (this.cfg.pin && url.protocol === 'wss:') tls = { ca: await fetchCert(url.hostname.replace(/^\[|\]$/g, ''), Number(url.port || 443), this.cfg.pin), checkServerIdentity: pinCheck(this.cfg.pin) };
    } catch (e) {
      if (/fingerprint/.test(e instanceof Error ? e.message : '')) return this.fatal('Der Server hat nicht den gespeicherten Fingerabdruck. Es wurde nichts gesendet.');
      return this.later();
    }
    const ws = new WebSocket(url, { headers: deviceHeaders(this.cfg, this.secrets), maxPayload: RECHNER_MAX_FRAME, handshakeTimeout: 15_000, perMessageDeflate: false, ...tls });
    this.ws = ws;
    ws.on('unexpected-response', (_req, res) => {
      const parts: Buffer[] = [];
      res.on('error', () => this.later());
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        if (res.statusCode === 401 || res.statusCode === 403) this.fatal(text.includes('totp_required') ? 'Der Server verlangt einen Code: bitte neu koppeln.' : 'Der Server nimmt den Schlüssel dieses Rechners nicht mehr an (widerrufen?). Bitte neu koppeln.');
        else this.later();
      });
    });
    ws.on('pong', () => {
      this.alive = true;
    });
    ws.on('open', () => {
      this.attempt = 0;
      // 7.6.0 (found 24.11.2026): a connection that died on the way (router change) looked alive on both sides; the
      // agent now notices it within two pings and connects again.
      this.alive = true;
      if (this.beat) clearInterval(this.beat);
      this.beat = setInterval(() => {
        if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
        if (!this.alive) {
          this.log('Der Server antwortet nicht mehr, ich verbinde neu …');
          ws.terminate();
          return;
        }
        this.alive = false;
        try {
          ws.ping();
        } catch {
          ws.terminate();
        }
      }, this.deps.heartbeatMs ?? 30_000);
      this.beat.unref?.();
      this.send({ t: 'hello', protocol: RECHNER_PROTOCOL, name: this.cfg.name, version: VERSION, max: this.cfg.max, sessions: [...this.sessions.keys()] });
      // What happened while the server was away.
      for (const [id, s] of this.sessions) {
        if (s.pending) this.send({ t: 'out', id, d: s.pending });
        s.pending = '';
        if (s.exited) {
          this.send({ t: 'exit', id, code: s.exited.code });
          this.sessions.delete(id);
        }
      }
      this.log(`Verbunden mit ${this.cfg.url} als „${this.cfg.name}“. Claude-Sitzungen aus dem Cockpit laufen jetzt auf diesem Rechner.`);
    });
    ws.on('message', (data: Buffer, isBinary: boolean) => {
      if (isBinary) return;
      this.alive = true;
      const m = parseToAgent(data.toString('utf8'));
      if (m) void this.handle(m).catch(() => undefined);
    });
    ws.on('close', (code) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.beat) clearInterval(this.beat);
      this.beat = null;
      if (code === 4403) return this.fatal('Der Server hat diesen Rechner getrennt (Schlüssel widerrufen oder Person gelöscht).');
      if (code === 4409) return this.fatal('Ein anderer Rechner-Agent derselben Person hat sich verbunden; dieser hier hört auf.');
      if (code === 4400) return this.fatal('Server und Rechner-Agent passen nicht zusammen (Versionen prüfen).');
      this.later();
    });
    ws.on('error', () => undefined);
  }

  private later(): void {
    if (this.stopped || this.retry) return;
    const wait = this.deps.retryMs ? this.deps.retryMs(this.attempt) : Math.min(60_000, 2000 * 2 ** Math.min(this.attempt, 5));
    this.attempt++;
    if (this.attempt === 1) this.log('Server nicht erreichbar, neuer Versuch läuft …');
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.connect();
    }, wait);
    this.retry.unref?.();
  }

  private fatal(why: string): void {
    this.log(why);
    this.stop(why);
  }

  private send(m: FromAgent): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(m));
    return true;
  }

  private async handle(m: ToAgent): Promise<void> {
    switch (m.t) {
      case 'open':
        return this.open(m.id, m.cols, m.rows, m.token, m.agent, m.project, m.remote ?? null, m.mcp ?? []);
      case 'in':
        this.sessions.get(m.id)?.pty.write(m.d);
        return;
      case 'resize':
        this.sessions.get(m.id)?.pty.resize(m.c, m.r);
        return;
      case 'kill': {
        const s = this.sessions.get(m.id);
        if (!s) return;
        this.sessions.delete(m.id);
        s.pty.kill();
        this.log('Eine Claude-Sitzung wurde im Cockpit geschlossen.');
        return;
      }
      case 'file':
        this.send({ t: 'file', req: m.req, ...(await this.putImage(m.id, m.name, m.b64)) });
        return;
      case 'logs':
        this.send({ t: 'logs', req: m.req, files: await this.logList() });
        return;
      case 'log': {
        const text = await this.logGet(m.uuid).catch(() => null);
        this.send(text === null ? { t: 'log', req: m.req, error: 'not_found' } : { t: 'log', req: m.req, text });
        return;
      }
      case 'projects':
        this.send({ t: 'projects', req: m.req, names: await projectList(this.cfg.workdir) });
        return;
      case 'bye':
        this.log(`Der Server beendet die Verbindung: ${m.why}`);
        return;
    }
  }

  private async open(id: string, cols: number, rows: number, token: string, agent: string | null, project: string | null = null, remote: string | null = null, mcp: McpServerEntry[] = []): Promise<void> {
    const refuse = (code: string): void => {
      this.starting.delete(id);
      this.send({ t: 'refused', id, code });
    };
    // Review 7.3 (finding 8): the id and the place are taken before anything is awaited.
    if (this.sessions.has(id) || this.starting.has(id)) return void this.send({ t: 'refused', id, code: 'rechner_refused' });
    if (this.sessions.size + this.starting.size >= this.cfg.max) return void this.send({ t: 'refused', id, code: 'rechner_full' });
    this.starting.add(id);
    const claude = this.deps.claudePath !== undefined ? this.deps.claudePath : findClaude();
    if (!claude) return refuse('claude_missing');
    const home = this.deps.claudeHome ?? claudeHome();
    if (agent !== null && (!AGENT_NAME.test(agent) || !existsSync(join(home, 'agents', `${agent}.md`)))) return refuse('agent_not_found');
    let mcpFile: string;
    let statusFile: string | null = null;
    // 7.6.0: Claude starts in the project folder (made if missing, only inside the work folder, never through a link).
    let cwd = this.cfg.workdir;
    try {
      mcpFile = await this.writeMcp(token, mcp);
      statusFile = await this.writeStatusline().catch(() => null);
      await mkdir(this.cfg.workdir, { recursive: true });
      if (project !== null) cwd = await projectFolder(this.cfg.workdir, project);
    } catch {
      return refuse(project !== null ? 'bad_project' : 'rechner_refused');
    }
    // 7.7.0: with a name, the session also shows in the Claude app and on claude.ai (Remote Control of Claude Code).
    // 8.2 (security review 8.2, D3): the tools blocked on this computer (chosen here, default Bash). 8.2.1: read again
    // at every session start, so a change with `rechner werkzeuge` counts without restarting the agent. If the file
    // cannot be read, the list this agent started with stays (never fewer blocks than before by a read error).
    const blocked = ((await loadBlocked(this.dir)) ?? (Array.isArray(this.cfg.blocked) ? this.cfg.blocked : DEFAULT_BLOCKED)).filter((x) => TOOL_NAME.test(x));
    const args = ['--mcp-config', mcpFile, ...(blocked.length ? ['--disallowedTools', blocked.join(',')] : []), ...(agent ? ['--agent', agent] : []), ...(remote !== null && remoteNameOk(remote) ? ['--remote-control', remote] : []), ...(statusFile ? ['--settings', statusFile] : [])];
    const env = childEnv(process.env, process.platform);
    const viaCmd = /\.cmd$/i.test(claude);
    const cmd = viaCmd ? (process.env.ComSpec ?? 'cmd.exe') : claude;
    const cmdArgs = viaCmd ? ['/d', '/c', claude, ...args] : args;
    let pty: Pty;
    try {
      pty = (this.deps.spawn ?? openPty)(cmd, cmdArgs, { env, cwd, cols, rows });
    } catch {
      return refuse('claude_missing');
    }
    // A Windows console program without a real terminal (node-pty missing) would not work in the cockpit.
    if (!this.deps.spawn && process.platform === 'win32' && pty.backend !== 'node-pty') {
      pty.kill();
      return refuse('pty_missing');
    }
    const s: Running = { pty, pending: '', exited: null };
    this.starting.delete(id);
    this.sessions.set(id, s);
    pty.onData((d) => {
      if (!this.send({ t: 'out', id, d })) s.pending = (s.pending + d).slice(-MAX_OFFLINE_BUFFER);
    });
    pty.onExit((code) => {
      if (s.exited || !this.sessions.has(id)) return;
      if (this.send({ t: 'exit', id, code })) this.sessions.delete(id);
      else s.exited = { code };
      this.log('Eine Claude-Sitzung ist zu Ende.');
    });
    this.send({ t: 'opened', id, pid: pty.pid > 0 ? pty.pid : 0 });
    this.log(`Claude-Sitzung gestartet (${this.sessions.size} von höchstens ${this.cfg.max}).`);
  }

  /** Claude Code's MCP configuration for the notes, in the agent's own folder (only this user reads it). */
  private async writeMcp(token: string, extra: McpServerEntry[] = []): Promise<string> {
    const file = join(this.dir, 'backsaide-mcp.json');
    const server = this.cfg.pin
      ? { command: process.execPath, args: [resolve(process.argv[1] ?? ''), 'mcp'], env: { BACKSAIDE_URL: this.cfg.url, BACKSAIDE_TOKEN: token, BACKSAIDE_PIN: this.cfg.pin } }
      : { type: 'http', url: `${this.cfg.url}/mcp`, headers: { Authorization: `Bearer ${token}` } };
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    // 8.0.0: the person's further MCP servers beside backsAIde (backsAIde wins a name clash; names are checked anyway).
    await writeFile(file, `${JSON.stringify({ mcpServers: { ...mcpServersConfig(extra), backsaide: server } }, null, 2)}\n`, { mode: 0o600 });
    return file;
  }

  /**
   * 7.7.0: Claude's status line in the cockpit (model, context, subscription limits; the page reads the line). The
   * script lies in the agent's own folder and runs with the agent's Node. Null when the path cannot be written as a
   * command safely (a quote in it); Claude then keeps the person's own status line.
   */
  private async writeStatusline(): Promise<string | null> {
    const script = join(this.dir, 'backsaide-statusline.js');
    const node = process.execPath;
    let command: string;
    if (process.platform === 'win32') {
      // Review 7.7.0 (N3): only plain path characters; `$`, backtick, `&`, `;` and quotes would mean something to Bash
      // or PowerShell.
      if (!/^[A-Za-z0-9:\\/._ ~()-]+$/.test(node + script)) return null;
      const fwd = (p: string): string => p.replace(/\\/g, '/');
      // Without spaces and brackets the same text works in Git Bash and PowerShell; otherwise PowerShell starts it.
      command = /[\s()]/.test(node + script) ? `powershell -NoProfile -Command "& '${node}' '${script}'"` : `${fwd(node)} ${fwd(script)}`;
    } else {
      if (/['\n]/.test(node + script)) return null;
      command = `'${node}' '${script}'`;
    }
    const file = join(this.dir, 'backsaide-statusline.json');
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeFile(script, `${STATUSLINE_JS}\n`, { mode: 0o600 });
    await writeFile(file, `${statusSettings(command)}\n`, { mode: 0o600 });
    return file;
  }

  /** An image from the cockpit into `<work folder>/bilder` (only images by content, never over a file). */
  private async putImage(id: string, name: string, b64: string): Promise<{ path: string } | { error: string }> {
    if (!this.sessions.has(id)) return { error: 'not_found' };
    // Windows: no device names (CON, NUL, COM1 …), no name ending in a dot or space.
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name) || name.includes('..') || /[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) return { error: 'failed' };
    const bytes = Buffer.from(b64, 'base64');
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES || !imageKind(bytes)) return { error: 'not_an_image' };
    const dir = join(this.cfg.workdir, 'bilder');
    try {
      await mkdir(dir, { recursive: true });
      if ((await lstat(dir)).isSymbolicLink()) return { error: 'failed' };
      let files = 0;
      let total = 0;
      for (const f of await readdir(dir, { withFileTypes: true })) {
        if (!f.isFile()) continue;
        files++;
        total += (await lstat(join(dir, f.name)).catch(() => null))?.size ?? 0;
      }
      if (files >= MAX_IMAGE_FILES || total + bytes.length > MAX_IMAGE_TOTAL) return { error: 'quota' };
      const file = join(dir, name);
      await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
      return { path: file };
    } catch {
      return { error: 'failed' };
    }
  }

  /** Claude's log folders of the work folder and (7.6.0) of its project folders, nothing else. */
  private async projectDirs(): Promise<string[]> {
    const base = join(this.deps.claudeHome ?? claudeHome(), 'projects');
    return [this.cfg.workdir, ...(await projectList(this.cfg.workdir)).map((p) => join(this.cfg.workdir, p))].map((w) => join(base, projectDirName(w)));
  }

  /** Claude's logs of the work folder and its projects only (newest 20, regular files, no links). */
  async logList(): Promise<{ uuid: string; size: number; mtime: number }[]> {
    const out: { uuid: string; size: number; mtime: number }[] = [];
    for (const dir of await this.projectDirs()) {
      for (const f of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const uuid = f.name.endsWith('.jsonl') ? f.name.slice(0, -6) : '';
        if (!f.isFile() || !LOG_UUID.test(uuid)) continue;
        const st = await lstat(join(dir, f.name)).catch(() => null);
        if (st?.isFile()) out.push({ uuid, size: st.size, mtime: Math.floor(st.mtimeMs / 1000) * 1000 });
      }
    }
    return out.sort((a, b) => b.mtime - a.mtime).slice(0, 20);
  }

  async logGet(uuid: string): Promise<string> {
    if (!LOG_UUID.test(uuid)) throw new Error('bad uuid');
    let path = '';
    for (const dir of await this.projectDirs()) {
      const p = join(dir, `${uuid}.jsonl`);
      if (await lstat(p).then(() => true, () => false)) {
        path = p;
        break;
      }
    }
    if (path === '') throw new Error('not found');
    // Windows has no O_NOFOLLOW: links and junctions are refused before opening.
    if (!(await lstat(path)).isFile()) throw new Error('not a file');
    const fh = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const st = await fh.stat();
      if (!st.isFile()) throw new Error('not a file');
      const len = Math.min(st.size, MAX_LOG_BYTES);
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh.read(buf, 0, len, st.size - len);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await fh.close();
    }
  }
}

/**
 * `rechner koppeln <server address> <code> [--pin <fingerprint>] [--name <name>] [--ordner <folder>] [--max <n>]
 *  [--erlauben <Tool,...>] [--sperren <Tool,...>]` (8.2: Bash is blocked unless allowed here),
 * `rechner start`, `rechner status`, `rechner werkzeuge [--erlauben <Tool,...>] [--sperren <Tool,...>]` (8.2.1: change
 * the block list on this computer), `rechner trennen`.
 */
export async function rechnerCommand(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const dir = configDir(env);
  const sub = args[0] ?? 'start';
  const opt = (name: string): string | undefined => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (sub === 'koppeln') {
    const url = args[1];
    const code = args[2];
    if (!url || !code || url.startsWith('--') || code.startsWith('--')) {
      console.error('Aufruf: rechner koppeln <Server-Adresse> <Koppelcode> [--pin <Fingerabdruck>] [--name <Name>] [--ordner <Arbeitsordner>] [--max <Anzahl>] [--erlauben Bash] [--sperren <Werkzeug,...>]');
      return 2;
    }
    try {
      const max = opt('max');
      const blocked = blockedTools(opt('erlauben'), opt('sperren'));
      const cfg = await pairRechner({ url, code, pin: opt('pin') ?? null, ...(opt('name') ? { name: opt('name') as string } : {}), ...(opt('ordner') ? { workdir: opt('ordner') as string } : {}), ...(max ? { max: Number(max) } : {}), dir, blocked });
      console.log(`Gekoppelt: dieser Rechner heißt „${cfg.name}“, Arbeitsordner ${cfg.workdir}.`);
      console.log(`${blockedText(cfg.blocked)} Ändern: Symbol › „Claude darf Befehle ausführen (Bash)“ oder "rechner werkzeuge --erlauben Bash".`);
      console.log('Er steht jetzt in backsAIde unter Menü › Schlüssel › Geräte und kann dort jederzeit widerrufen werden.');
      console.log('Zum Starten: das Symbol „backsAIde Rechner“ (oder "rechner start").');
      return 0;
    } catch (e) {
      console.error(`Koppeln nicht möglich: ${e instanceof Error ? e.message : String(e)}`);
      return 1;
    }
  }
  if (sub === 'trennen') {
    // The server revokes the computer's key and its notes key; the files here go in any case.
    const have = await loadConfig(dir).catch(() => null);
    const r = have ? await call(have.cfg.url, have.cfg.pin, 'POST', '/v3/me/rechner/abmelden', deviceHeaders(have.cfg, have.secrets), '{}').catch(() => null) : null;
    await rm(join(dir, 'rechner.json'), { force: true });
    await rm(join(dir, 'backsaide-mcp.json'), { force: true });
    console.log(r?.status === 200 ? 'Getrennt: Der Server hat die Schlüssel dieses Rechners widerrufen, die Kopplung hier ist gelöscht.' : 'Die Kopplung ist auf diesem Rechner gelöscht. Der Server war nicht erreichbar: bitte das Gerät in backsAIde unter Menü › Schlüssel › Geräte widerrufen.');
    return 0;
  }
  if (sub === 'werkzeuge') {
    // 8.2.1: change the block list here on this computer without pairing again (never from the server); the change
    // applies to the stored list (`--erlauben Bash` takes Bash off it, `--sperren A,B` adds tools), the protected
    // secrets are not opened.
    const current = await loadBlocked(dir);
    if (!current) {
      console.error('Dieser Rechner ist noch nicht gekoppelt. Erst "rechner koppeln <Server-Adresse> <Koppelcode>".');
      return 1;
    }
    try {
      const blocked = changeBlocked(current, opt('erlauben'), opt('sperren'));
      await saveBlocked(dir, blocked);
      console.log(blockedText(blocked));
      console.log('Gilt ab der nächsten Claude-Sitzung (laufende Sitzungen bleiben, wie sie gestartet wurden).');
      return 0;
    } catch (e) {
      console.error(`Nicht geändert: ${e instanceof Error ? e.message : String(e)}`);
      return 1;
    }
  }
  let loaded: Awaited<ReturnType<typeof loadConfig>>;
  try {
    loaded = await loadConfig(dir);
  } catch (e) {
    console.error(`Die Kopplung lässt sich nicht lesen (${e instanceof Error ? e.message : String(e)}). Bitte neu koppeln.`);
    return 1;
  }
  if (!loaded) {
    console.error('Dieser Rechner ist noch nicht gekoppelt. Erst "rechner koppeln <Server-Adresse> <Koppelcode>".');
    return 1;
  }
  if (sub === 'status') {
    const r = await call(loaded.cfg.url, loaded.cfg.pin, 'GET', '/v3/me/rechner', deviceHeaders(loaded.cfg, loaded.secrets)).catch(() => null);
    console.log(`Server: ${loaded.cfg.url}\nName: ${loaded.cfg.name}\nArbeitsordner: ${loaded.cfg.workdir}\nHöchstens ${loaded.cfg.max} Sitzungen\nFür Claude gesperrt: ${loaded.cfg.blocked.join(', ') || 'nichts'}\nClaude Code: ${findClaude() ?? 'NICHT GEFUNDEN'}`);
    console.log(r ? (r.status === 200 ? `Server antwortet: ${r.text}` : `Server antwortet mit HTTP ${r.status}`) : 'Server nicht erreichbar.');
    return 0;
  }
  if (sub !== 'start') {
    console.error('Befehle: rechner koppeln | start | status | werkzeuge [--erlauben Bash] [--sperren <Werkzeug,...>] | trennen');
    return 2;
  }
  if (!findClaude()) console.log('Achtung: Claude Code wurde auf diesem Rechner nicht gefunden. Sitzungen werden abgelehnt, bis es installiert ist.');
  const agent = new RechnerAgent(loaded.cfg, loaded.secrets, dir);
  const quit = (): void => agent.stop('beendet');
  process.on('SIGINT', quit);
  process.on('SIGTERM', quit);
  console.log(`backsAIde Rechner-Agent ${VERSION}. Beenden über das Symbol unten rechts (oder Strg+C); laufende Claude-Sitzungen enden dann.`);
  await agent.start();
  const why = await agent.done;
  return why === 'beendet' ? 0 : 1;
}
