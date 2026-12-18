import { mcpServersConfig, type McpServerEntry } from '@backsaide/core';
import { randomBytes } from 'node:crypto';
import { appendFileSync, constants, existsSync, statSync } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { delimiter, join, resolve } from 'node:path';
import { format } from 'node:util';
import { homedir, hostname } from 'node:os';
import { WebSocket } from 'ws';
import { execWithInput } from '../ext/term/launch.js';
import { attachKind, folderOf } from '../ext/term/files.js';
import { projectFolder, projectList } from '../ext/term/projects.js';
import { openPipe, openPty, type Pty, type PtyOptions } from '../ext/term/pty.js';
import { STATUSLINE_JS, statusSettings } from '../ext/term/statusline.js';
import { fetchCert, isPin, pinCheck } from '../pinfetch.js';
import { verifyAusweis } from '../ausweis.js';
import { spkiPin } from '../selftls.js';
import { connect as tlsConnect } from 'node:tls';
import { inHomeNet, localNets, macsOf, sendWake } from '../wake.js';
import { VERSION } from '../version.generated.js';
import { EDITION, VERSION_LABEL } from '../edition.js';
import { AGENT_NAME, CLAUDE_CHAT_ARGS, chatInput, COMMAND_TOOLS, isCommandTool, LOG_UUID, OCR_SETTINGS, OCR_TOOLS, parseToAgent, remoteNameOk, resumeIdOk, RECHNER_LABEL_PREFIX, RECHNER_MAX_FRAME, RECHNER_PATH, RECHNER_PROTOCOL, type FromAgent, type ToAgent } from './protocol.js';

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
  /**
   * 8.5.0: fingerprint of the server's identity key (Server-Ausweis). Before the agent sends its key it lets the server
   * sign a nonce; another server under the same name cannot. Null only for a pairing from before 8.5.0 (taken over at
   * the first connection) or a server older than 8.5.0.
   */
  ausweis: string | null;
  /** 8.5.0: MAC addresses to wake the server from standby (from the server itself; empty when it cannot sleep). */
  wake?: string[];
  /** 8.5.0: the networks this computer was in when the server answered (wake packets go only there). */
  wakeNets?: string[];
  /** 8.5.0: the server's identity was bound to its TLS key once; an unbound answer after that is not taken. */
  bound?: boolean;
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

/** 8.6.0: the command tools (defined in protocol.ts, so session rules use the same list). */
export { COMMAND_TOOLS };
/** 8.2: Claude Code's tools blocked unless the person allows them at pairing (8.6.0: all command tools). */
export const DEFAULT_BLOCKED: readonly string[] = COMMAND_TOOLS;
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]{0,60}$/;
/** 8.6.0: the tray menu entry that switches commands (same text in the Windows symbol RechnerApp.cs and in the cockpit). */
export const COMMANDS_MENU = 'Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)';

/**
 * 8.6.0: one command tool in a list means all of them (a list from before 8.6.0 with only "Bash" blocks PowerShell too).
 * The command tools come first, so the cap of 40 names never cuts one of them off. An entry that is not a plain tool
 * name (a hand-edited file, "Bash " with a space) counts as a damaged list: commands stay blocked (fail closed).
 */
export function withCommandGroup(list: readonly string[]): string[] {
  const valid = list.filter((x) => TOOL_NAME.test(x));
  const out = valid.filter((x) => !isCommandTool(x));
  return valid.length < list.length || valid.some(isCommandTool) ? [...COMMAND_TOOLS, ...out].slice(0, 40) : out.slice(0, 40);
}

/** 8.6.0: whether Claude may not run commands on this computer with this list. */
export const commandsBlocked = (list: readonly string[]): boolean => list.some(isCommandTool);

/**
 * 8.2: the block list from the pairing options: `--erlauben Bash` takes Bash off the default list, `--sperren A,B` adds
 * tools. Only plain tool names (letters, digits, _); anything else is an error, so nothing odd reaches Claude's arguments.
 */
export function blockedTools(allow: string | undefined, block: string | undefined): string[] {
  return changeBlocked(DEFAULT_BLOCKED, allow, block);
}

/**
 * 8.2.1: the same change applied to an existing list (`rechner werkzeuge`): other blocked tools stay blocked. 8.6.0:
 * allowing or blocking one command tool (Bash, PowerShell, Monitor) allows or blocks all of them.
 */
export function changeBlocked(current: readonly string[], allow: string | undefined, block: string | undefined): string[] {
  const list = (s: string | undefined): string[] => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const n of [...list(allow), ...list(block)]) if (!TOOL_NAME.test(n)) throw new Error(`Ungültiger Werkzeugname: ${n.slice(0, 40)}`);
  const group = (names: string[]): string[] => (names.some(isCommandTool) ? [...names.filter((x) => !isCommandTool(x)), ...COMMAND_TOOLS] : names);
  const allowed = new Set(group(list(allow)).map((x) => x.toLowerCase()));
  const out = withCommandGroup(current).filter((x) => !allowed.has(x.toLowerCase()));
  for (const n of group(list(block))) if (!out.some((x) => x.toLowerCase() === n.toLowerCase())) out.push(n);
  return withCommandGroup(out);
}

/** What is blocked, as the agent says it after pairing or a change. */
const blockedText = (blocked: string[]): string =>
  `${commandsBlocked(blocked) ? 'Befehle (PowerShell und Bash) sind für Claude auf diesem Rechner gesperrt.' : 'Claude darf auf diesem Rechner Befehle ausführen (PowerShell und Bash).'}${blocked.some((x) => !isCommandTool(x)) ? ` Außerdem gesperrt: ${blocked.filter((x) => !isCommandTool(x)).join(', ')}.` : ''}`;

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
  return { cfg: { url: j.url, pin: j.pin, ausweis: typeof j.ausweis === 'string' && isPin(j.ausweis) ? j.ausweis : null, wake: macsOf(j.wake), bound: j.bound === true, wakeNets: Array.isArray(j.wakeNets) ? j.wakeNets.filter((n): n is string => typeof n === 'string' && /^\d{1,3}(\.\d{1,3}){2}$/.test(n)).slice(0, 16) : [], name: j.name, device: j.device, workdir: j.workdir, max: j.max, blocked: blockedOf(j) }, secrets };
}

/**
 * 8.2: a pairing from before 8.2 has no list: commands are blocked from now on. Only plain tool names count. 8.6.0: a
 * list with only "Bash" (8.2 to 8.5) blocks all command tools.
 */
function blockedOf(j: { blocked?: unknown }): string[] {
  return Array.isArray(j.blocked) ? withCommandGroup(j.blocked.map((x) => (typeof x === 'string' ? x : ''))) : [...DEFAULT_BLOCKED];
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

/** Changes to rechner.json run one after the other, so two never read the file while the other writes it. */
let patching: Promise<unknown> = Promise.resolve();

/**
 * Changes fields of rechner.json; `patch` answers null when nothing is to change. Written to a temporary file first and
 * renamed, so a reader (the tray, `rechner status`) never sees half a file.
 */
function patchConfig(dir: string, patch: (j: Record<string, unknown>) => Record<string, unknown> | null): Promise<void> {
  const run = patching.then(async () => {
    const file = join(dir, 'rechner.json');
    const j = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
    const p = patch(j);
    if (!p) return;
    await writeFile(`${file}.tmp`, `${JSON.stringify({ ...j, ...p }, null, 2)}\n`, { mode: 0o600 });
    await rename(`${file}.tmp`, file);
  });
  patching = run.catch(() => undefined);
  return run;
}

/** 8.5.0: stores the server's wake addresses (they change only with its network card). */
const saveWake = (dir: string, wake: string[], wakeNets: string[]): Promise<void> => patchConfig(dir, (j) => (JSON.stringify([j.wake ?? [], j.wakeNets ?? []]) === JSON.stringify([wake, wakeNets]) ? null : { wake, wakeNets }));
/** 8.5.0: stores the identity taken over at the first connection of a pairing from before 8.5.0. */
const saveAusweis = (dir: string, ausweis: string): Promise<void> => patchConfig(dir, (j) => (typeof j.ausweis === 'string' ? null : { ausweis }));
const saveBound = (dir: string): Promise<void> => patchConfig(dir, (j) => (j.bound === true ? null : { bound: true }));
const saveBlocked = (dir: string, blocked: string[]): Promise<void> => patchConfig(dir, () => ({ blocked }));

/** A server address the agent accepts: https, or http only on this computer (tests, a server on the same PC). */
export function checkUrl(u: string): string {
  const url = new URL(u.trim());
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('Die Adresse muss mit https:// beginnen.');
  // Review 7.4 (finding 1): nothing before "@" (https://own.example@other.example goes to other.example) and no path.
  if (url.username || url.password || (url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) throw new Error('Bitte nur die Adresse des Servers angeben, z. B. https://backsaide.example.de');
  return `${url.protocol}//${url.host}`;
}

/** Security review 9.1.2: server text for the log as one line without control characters (the symbol shows log lines). */
export function oneLine(s: string): string {
  return s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ');
}

/** 9.1.2: how much of a refused connection's answer is read (the reason is a short JSON). */
const REFUSAL_MAX = 4096;
/** 9.1.2: the largest answer a call reads; a longer one ends the call with an error. */
const CALL_MAX = 1024 * 1024;

/** One HTTP call to the server (pinned when the server has no public certificate), with the answer's headers. */
export async function call(base: string, pin: string | null, method: string, path: string, headers: Record<string, string>, body?: string): Promise<{ status: number; text: string; headers: IncomingHttpHeaders }> {
  const url = new URL(path, base);
  const tls = url.protocol === 'https:' && pin ? { ca: await fetchCert(url.hostname.replace(/^\[|\]$/g, ''), Number(url.port || 443), pin), checkServerIdentity: pinCheck(pin) } : {};
  const req = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((ok, fail) => {
    const r = req(url, { method, headers: { ...headers, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, agent: false, timeout: 30_000, ...tls }, (res) => {
      const parts: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        // Security review 9.1.2: a hostile answer cannot fill the memory.
        if (size > CALL_MAX) { fail(new Error('answer too large')); r.destroy(); return; }
        parts.push(c);
      });
      res.on('end', () => ok({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8'), headers: res.headers }));
      res.on('error', fail);
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', fail);
    r.end(body);
  });
}

/**
 * 8.5.0: what the identity check found. With `ok`, `pin` is the TLS key every request with a secret must go to from now
 * on (null: plain http on this computer, or a server that cannot bind its identity to its TLS key, see `bound`).
 * `unreachable` and `bad_answer` are no verdict (try again later, nothing sent); `old_server` has no identity yet;
 * `other_server` is a valid answer from another identity (or another TLS key than the home pin). Second review 8.5.0:
 * `not_my_tls` (the server did not sign for the key we see: a relay, or a renewal it has not noticed yet),
 * `untrusted_cert` (a certificate no authority vouches for, without a home pin) and `unbound_now` (unbound, although
 * it was bound before) are no proof of another server either: nothing is sent, the agent tries again later.
 */
export type AusweisCheck = { verdict: 'ok'; fingerprint: string; pin: string | null; bound: boolean } | { verdict: 'other_server' | 'bad_answer' | 'unreachable' | 'old_server' | 'not_my_tls' | 'untrusted_cert' | 'unbound_now' };

/** Stands in for the TLS key over plain http (tests and a server on this computer only). */
const NO_TLS = '-'.repeat(43);

/** Tests only: TLS keys treated as vouched for by an authority (stand-ins for a real one). */
export const agentTrust: { pins: string[] } = { pins: [] };

/**
 * The TLS key the server shows (base64url SHA-256 over SPKI) and whether a certificate authority vouches for it under
 * this name (chain and host name, as a normal connection checks). Only a handshake: nothing is sent.
 */
export function peekTls(base: string): Promise<{ pin: string; trusted: boolean }> {
  const url = new URL(base);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  return new Promise((resolve, reject) => {
    const s = tlsConnect({ host, port: Number(url.port || 443), servername: /^[\d.:]+$/.test(host) ? undefined : host, rejectUnauthorized: false }, () => {
      const x = s.getPeerX509Certificate();
      s.destroy();
      if (x) resolve({ pin: spkiPin(x), trusted: s.authorized || agentTrust.pins.includes(spkiPin(x)) });
      else reject(new Error('no certificate'));
    });
    s.setTimeout(15_000, () => s.destroy(new Error('timeout')));
    s.on('error', reject);
  });
}

/**
 * 8.5.0 (security review 8.5.0, finding 1): lets the server sign a fresh nonce together with the TLS key this computer
 * sees, over a connection pinned to exactly that key. The real server signs only for a TLS key of its own, so another
 * server under the same name that passes the question on gets nothing usable. With `expected` the answer must come from
 * that identity; without (first contact) any correctly signed answer is taken. Sends nothing secret.
 */
export async function checkAusweis(base: string, pin: string | null, expected: string | null, wasBound = false): Promise<AusweisCheck> {
  const nonce = randomBytes(24).toString('base64url');
  const https = new URL(base).protocol === 'https:';
  let tls: string;
  let r: { status: number; text: string };
  try {
    if (!https) tls = NO_TLS;
    else if (pin) tls = pin;
    else {
      // Second security review 8.5.0 (findings 1 and 2): a key no authority vouches for is never pinned (the app does
      // the same): a relay or a stranger with a self-made certificate gets nothing, as before 8.5.0.
      const seen = await peekTls(base);
      if (!seen.trusted) return { verdict: 'untrusted_cert' };
      tls = seen.pin;
    }
    r = await call(base, https ? tls : null, 'GET', `/v2/ausweis?nonce=${nonce}&tls=${tls}`, {});
  } catch (e) {
    // A pinned server with another TLS key is another server, not a network problem.
    return /fingerprint/.test(e instanceof Error ? e.message : '') ? { verdict: 'other_server' } : { verdict: 'unreachable' };
  }
  if (r.status === 409) return { verdict: 'not_my_tls' };
  // 8.5.1: a server before 8.5.0 answers an unknown /v2 path with 401 (8.3.0 on the Pi), not 404.
  if (r.status === 404 || r.status === 401) return { verdict: 'old_server' };
  // Security review 8.5.0 (finding 8): a proxy's error or maintenance page is no verdict; only a valid other identity is.
  if (r.status !== 200) return { verdict: r.status === 400 ? 'bad_answer' : 'unreachable' };
  let answer: unknown;
  try {
    answer = JSON.parse(r.text);
  } catch {
    return { verdict: 'unreachable' };
  }
  const a = (typeof answer === 'object' && answer !== null ? answer : {}) as { fingerprint?: unknown; bound?: unknown };
  const claimed = typeof a.fingerprint === 'string' ? a.fingerprint : '';
  const v = verifyAusweis(answer, nonce, tls, expected ?? claimed);
  if (v !== 'ok') return { verdict: v };
  const bound = a.bound === true;
  // Second review 8.5.0 (finding 3): once bound, an unbound answer is a downgrade (a relay to a server that lost its keys).
  if (wasBound && !bound) return { verdict: 'unbound_now' };
  // Bound: from now on only this TLS key. Not bound: as before 8.5.0 (normal certificate check), the home pin if any.
  return { verdict: 'ok', fingerprint: expected ?? claimed, pin: https && bound ? tls : pin, bound };
}

/** 8.5.0: the words in the log line the Windows symbol watches for to say the server is probably off (RechnerApp.cs). */
export const SERVER_OFF_MARK = 'nicht nach dem Aufwecken';

/**
 * 9.1.2 (found 10.12.2026): a server that restarted stays locked until someone signs in and refuses the agent with 503.
 * The agent took that for "off", sent wake packets and said "probably off". Now it says what to do; the symbol watches
 * for these words (RechnerApp.cs).
 */
export const SERVER_LOCKED_MARK = 'Server ist gesperrt';
const LOCKED_TEXT = `Der ${SERVER_LOCKED_MARK} (zum Beispiel nach einem Neustart). Bitte einmal in backsAIde anmelden, dann verbindet sich der Agent von selbst.`;

/** 8.5.0: the text for a failed identity check; nothing was sent in every case. */
export const AUSWEIS_FAIL = 'Das ist nicht dein backsAIde-Server: Er kann den gespeicherten Server-Ausweis nicht vorweisen. Es wurde nichts gesendet. Prüfe die Adresse und dein Netz (fremdes WLAN?) und vergleiche den Ausweis in backsAIde unter Einstellungen › Über.';

/** 8.5.0: a certificate without a home pin that no authority vouches for. */
const UNTRUSTED = 'Der Server zeigt ein Zertifikat, für das keine Zertifizierungsstelle bürgt. Es wurde nichts gesendet. Im Heimnetz mit eigenem Zertifikat: den Koppel-Text aus backsAIde nehmen (er enthält den Fingerabdruck). Sonst: Adresse und Netz prüfen (fremdes WLAN?).';

/** 8.5.0: what the agent writes when the identity check is unclear (it tries again; nothing was sent). */
const AUSWEIS_WAIT: Record<string, string> = {
  not_my_tls: 'Der Server hat seinen Ausweis nicht für das Zertifikat bestätigt, das dieser Rechner sieht (Zertifikat gerade erneuert, oder jemand leitet um). Es wurde nichts gesendet; neuer Versuch läuft …',
  untrusted_cert: UNTRUSTED + ' Neuer Versuch läuft …',
  unbound_now: 'Der Server bestätigt seinen Ausweis nicht mehr gebunden an sein Zertifikat (Proxy-Zertifikat nicht lesbar, oder jemand leitet um). Es wurde nichts gesendet; neuer Versuch läuft …',
  old_server: 'Unter der Adresse antwortet ein Server ohne Server-Ausweis. Es wurde nichts gesendet; neuer Versuch läuft …',
};

/** Device headers as the server expects them from a paired device. */
function deviceHeaders(cfg: AgentConfig, secrets: AgentSecrets): Record<string, string> {
  return {
    authorization: `Bearer ${secrets.token}`,
    'x-device': cfg.device,
    'x-device-label': encodeURIComponent(`${RECHNER_LABEL_PREFIX}${cfg.name}`.slice(0, 60)),
    ...(secrets.deviceSecret ? { 'x-device-secret': secrets.deviceSecret } : {}),
  };
}

/**
 * Pairing: trades the one-time code (made under Menü › Schlüssel › Gerät verbinden) for the computer's own device key,
 * fetches the device secret with a first call and saves everything. Answers the saved settings.
 */
export async function pairRechner(o: { url: string; code: string; pin?: string | null; ausweis?: string | null; name?: string; workdir?: string; max?: number; dir: string; blocked?: string[] }): Promise<AgentConfig> {
  const url = checkUrl(o.url);
  const pin = o.pin ? o.pin.trim() : null;
  if (pin !== null && !isPin(pin)) throw new Error('Der Fingerabdruck (PIN) hat nicht die richtige Form (43 Zeichen).');
  const name = (o.name ?? hostname()).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 40) || 'PC';
  const given = o.ausweis ? o.ausweis.trim() : null;
  if (given !== null && !isPin(given)) throw new Error('Der Server-Ausweis hat nicht die richtige Form (43 Zeichen).');
  // 8.5.0: before the pairing code leaves this computer, the server proves who it is.
  const id = await checkAusweis(url, pin, given);
  if (id.verdict === 'unreachable' || id.verdict === 'bad_answer') throw new Error('Der Server ist nicht erreichbar oder antwortet nicht wie erwartet. Bitte gleich noch einmal versuchen.');
  if (id.verdict === 'untrusted_cert') throw new Error(UNTRUSTED);
  if (id.verdict !== 'ok' && !(id.verdict === 'old_server' && !given)) throw new Error(AUSWEIS_FAIL);
  const ausweis = id.verdict === 'ok' ? id.fingerprint : null;
  const sessionPin = id.verdict === 'ok' ? id.pin : pin;
  const paired = await call(url, sessionPin, 'POST', '/v2/pair', {}, JSON.stringify({ code: o.code.trim().slice(0, 40), label: `${RECHNER_LABEL_PREFIX}${name}` }));
  if (paired.status !== 201) throw new Error(paired.status === 429 ? 'Zu viele Versuche. Bitte etwas warten.' : 'Der Koppelcode wurde nicht angenommen (falsch, abgelaufen oder schon benutzt).');
  const token = (JSON.parse(paired.text) as { token?: unknown }).token;
  if (typeof token !== 'string') throw new Error('Der Server hat keinen Schlüssel geschickt.');
  const cfg: AgentConfig = { url, pin, ausweis, ...(id.verdict === 'ok' && id.bound ? { bound: true } : {}), name, device: randomBytes(16).toString('hex'), workdir: resolve(o.workdir ?? join(homedir(), 'backsAIde-Arbeit')), max: Math.max(1, Math.min(10, o.max ?? 3)), blocked: o.blocked ?? [...DEFAULT_BLOCKED] };
  // The first call with the new key approves this device past the second factor and gives it its device secret.
  const first = await call(url, sessionPin, 'GET', '/v3/me/rechner', deviceHeaders(cfg, { token, deviceSecret: null }));
  if (first.status !== 200) throw new Error(`Der Server hat den neuen Schlüssel nicht angenommen (HTTP ${first.status}).`);
  const issued = first.headers['x-device-secret'];
  const secrets: AgentSecrets = { token, deviceSecret: typeof issued === 'string' ? issued : null };
  // The key becomes the key of this Rechner-Agent: from now on it opens nothing but the Rechner channel.
  const reg = await call(url, sessionPin, 'POST', '/v3/me/rechner/register', deviceHeaders(cfg, secrets), '{}');
  if (reg.status !== 200) throw new Error(`Der Server hat den Rechner nicht angenommen (HTTP ${reg.status}).`);
  await mkdir(cfg.workdir, { recursive: true });
  await saveConfig(o.dir, cfg, secrets);
  return cfg;
}

/** 9.1.0: the folder of the text recognition jobs in the work folder (one subfolder per job, deleted afterwards). */
export const OCR_FOLDER = '.ocr';

/** Deletes the folder of a text recognition job with its photo (never fails). */
async function dropOcrDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => undefined);
}

interface Running {
  pty: Pty;
  /** Output while the server is not reachable (sent when it is back). */
  pending: string;
  exited: { code: number | null } | null;
  /** 8.4.0: a chat session (its input lines are checked here too). */
  chat?: boolean;
  /** 9.1.0: the own folder of a text recognition job (only its photo); deleted when the session ends. */
  ocrDir?: string;
}

/** 8.4.0: output of a chat session goes in pieces of at most this many characters (the server's limit is 1 MiB). */
const CHAT_PIECE = 256 * 1024;

export interface AgentDeps {
  spawn?: (cmd: string, args: string[], o: PtyOptions) => Pty;
  /** 8.4.0: how a chat session starts (plain pipes; tests). */
  spawnPipe?: (cmd: string, args: string[], o: { env: Record<string, string>; cwd: string }) => Pty;
  claudePath?: string | null;
  claudeHome?: string;
  log?: (line: string) => void;
  /** Wait before the next try after a lost connection (ms); default 2 s growing to 60 s. */
  retryMs?: (attempt: number) => number;
  /** 7.6.0: ping the server this often (default 30 s); no answer until the next ping: connect again. */
  heartbeatMs?: number;
  /** 8.5.0: how a magic packet goes out (tests), and how long after waking the server counts as off (default 90 s). */
  wakeSend?: (macs: string[]) => Promise<number>;
  /** 8.5.0: the networks this computer is in (tests). */
  localNets?: () => string[];
  wakeGiveUpMs?: number;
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
  /** 8.5.0: when the first magic packet went out in this time away, the last one, and whether the warning was given. */
  private wokeAt = 0;
  private lastWake = 0;
  private offWarned = false;
  private lockedSaid = false;
  /** 8.5.0: the TLS key the last identity check saw; every request with the key goes only there. */
  private pin: string | null = null;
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
    // 8.5.0: with the time of day, so a lost connection can be matched with the server and the network afterwards.
    this.log = deps.log ?? ((l) => console.log(`${new Date().toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'medium' })} ${l}`));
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
    for (const s of this.sessions.values()) {
      s.pty.kill();
      if (s.ocrDir) void dropOcrDir(s.ocrDir);
    }
    this.sessions.clear();
    this.ws?.close(1000, 'agent stops');
    this.finish(why);
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    const url = new URL(RECHNER_PATH, this.cfg.url);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    // 8.5.0: the server shows its identity before the key goes out (every connection, also after a server restart).
    const id = await checkAusweis(this.cfg.url, this.cfg.pin, this.cfg.ausweis, this.cfg.bound === true);
    if (this.stopped) return;
    // Security review 8.5.0 (finding 8, second review finding 4): only a valid other identity stops the agent; anything
    // unclear (also a renewal the server has not noticed, or a 404 from somebody in between) is tried again.
    if (id.verdict === 'unreachable' || id.verdict === 'bad_answer') return this.later();
    if (id.verdict === 'other_server') return this.fatal(AUSWEIS_FAIL);
    const wait = AUSWEIS_WAIT[id.verdict];
    if (wait && (id.verdict !== 'old_server' || this.cfg.ausweis)) {
      this.log(wait);
      return this.later();
    }
    if (id.verdict === 'ok' && id.bound && !this.cfg.bound) {
      this.cfg.bound = true;
      await saveBound(this.dir).catch(() => undefined);
    }
    this.pin = id.verdict === 'ok' ? id.pin : this.cfg.pin;
    if (id.verdict === 'ok' && !this.cfg.ausweis) {
      // A pairing from before 8.5.0: the identity is taken over now and checked from the next connection on.
      this.cfg.ausweis = id.fingerprint;
      await saveAusweis(this.dir, id.fingerprint).catch(() => undefined);
      this.log(`Server-Ausweis übernommen: ${id.fingerprint.slice(0, 16)} … (zum Vergleich in backsAIde unter Einstellungen › Über).`);
    }
    let tls = {};
    try {
      if (this.pin && url.protocol === 'wss:') tls = { ca: await fetchCert(url.hostname.replace(/^\[|\]$/g, ''), Number(url.port || 443), this.pin), checkServerIdentity: pinCheck(this.pin) };
    } catch {
      // Another TLS key than the check just saw (a renewal in between, or somebody else): nothing was sent; the next
      // round checks the identity again.
      return this.later();
    }
    const ws = new WebSocket(url, { headers: deviceHeaders(this.cfg, this.secrets), maxPayload: RECHNER_MAX_FRAME, handshakeTimeout: 15_000, perMessageDeflate: false, ...tls });
    this.ws = ws;
    ws.on('unexpected-response', (_req, res) => {
      const parts: Buffer[] = [];
      let size = 0;
      res.on('error', () => this.later());
      // Security review 9.1.2: only the start of a refusal is read (a hostile answer cannot fill the memory).
      res.on('data', (c: Buffer) => { if (size < REFUSAL_MAX) { parts.push(c); size += c.length; } });
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        // Security review 9.1.13: only a clear refusal of this key by the server ends the agent (exit code: pair anew);
        // anything else with 401/403 (a proxy, a block, "set up the factor first") is tried again later.
        const refused = res.statusCode === 401 || res.statusCode === 403 ? refusalOf(text) : null;
        if (refused) this.fatal(refused === 'totp_required' ? 'Der Server verlangt einen Code: bitte neu koppeln.' : 'Der Server nimmt den Schlüssel dieses Rechners nicht mehr an (widerrufen?). Bitte neu koppeln.', true);
        else if (res.statusCode === 503) void this.lockedOrLater(text);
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
      this.send({ t: 'hello', protocol: RECHNER_PROTOCOL, name: this.cfg.name, version: VERSION, ...(EDITION === 'ja' ? { edition: 'ja' as const } : {}), max: this.cfg.max, sessions: [...this.sessions.keys()] });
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
      if (this.wokeAt) this.log('Der Server ist wieder wach.');
      this.wokeAt = 0;
      this.lastWake = 0;
      this.offWarned = false;
      this.lockedSaid = false;
      void this.learnWake();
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
      if (code === 4403) return this.fatal('Der Server hat diesen Rechner getrennt (Schlüssel widerrufen oder Person gelöscht).', true);
      if (code === 4409) return this.fatal('Ein anderer Rechner-Agent derselben Person hat sich verbunden; dieser hier hört auf.');
      if (code === 4400) return this.fatal('Server und Rechner-Agent passen nicht zusammen (Versionen prüfen).');
      this.later();
    });
    ws.on('error', () => undefined);
  }

  /** 8.5.0: asks the server (while it is awake) how to wake it later; kept with the pairing. */
  private async learnWake(): Promise<void> {
    try {
      const r = await call(this.cfg.url, this.pin, 'GET', '/v3/me/rechner', deviceHeaders(this.cfg, this.secrets));
      if (r.status !== 200) return;
      const w = (JSON.parse(r.text) as { wake?: { macs?: unknown; standby?: unknown } }).wake;
      const macs = w && w.standby !== false ? macsOf(w.macs) : [];
      // The network the server answers in: wake packets go only here later (security review 8.5.0, finding 11).
      const nets = [...new Set([...(this.cfg.wakeNets ?? []), ...(this.deps.localNets ?? localNets)()])].slice(-16);
      this.cfg.wake = macs;
      this.cfg.wakeNets = nets;
      await saveWake(this.dir, macs, nets).catch(() => undefined);
    } catch {
      // the next connection asks again
    }
  }

  /**
   * 8.5.0: the server does not answer. Where it can sleep, a magic packet goes out (at most every 30 s); when it still
   * does not answer after wakeGiveUpMs, one warning that it is probably off or without network (the tray shows it).
   */
  private wake(): void {
    const macs = this.cfg.wake ?? [];
    if (!macs.length || !inHomeNet(this.cfg.wakeNets ?? [], (this.deps.localNets ?? localNets)())) return;
    const now = Date.now();
    if (!this.wokeAt) {
      this.wokeAt = now;
      this.log('Server nicht erreichbar, ich versuche ihn aufzuwecken …');
    }
    if (now - this.lastWake >= 30_000) {
      this.lastWake = now;
      void (this.deps.wakeSend ?? sendWake)(macs).catch(() => 0);
    }
    if (!this.offWarned && now - this.wokeAt >= (this.deps.wakeGiveUpMs ?? 90_000)) {
      this.offWarned = true;
      this.log(`Server nicht erreichbar, auch ${SERVER_OFF_MARK}: vermutlich ganz aus oder ohne Netz. Der Agent versucht es weiter.`);
    }
  }

  /**
   * 9.1.2: a 503 on connecting. A locked server says `server_locked`; a server before 9.1.2 answers without a body, so
   * then its public health answer is asked. Anything else (a proxy whose backend is gone) is "not reachable" as before.
   */
  private async lockedOrLater(body: string): Promise<void> {
    let locked = body.includes('server_locked');
    if (!locked && !body) try {
      const r = await call(this.cfg.url, this.pin, 'GET', '/v2/health', {});
      locked = r.status === 200 && (JSON.parse(r.text) as { locked?: unknown }).locked === true;
    } catch {
      // no answer: as before
    }
    if (!locked) return this.later();
    if (!this.lockedSaid) {
      this.lockedSaid = true;
      this.log(LOCKED_TEXT);
    }
    this.later(true);
  }

  private later(awake = false): void {
    if (this.stopped || this.retry) return;
    // A locked server is awake: no wake packets, no "probably off".
    if (!awake) this.wake();
    const wait = this.deps.retryMs ? this.deps.retryMs(this.attempt) : Math.min(60_000, 2000 * 2 ** Math.min(this.attempt, 5));
    this.attempt++;
    if (this.attempt === 1 && !awake) this.log('Server nicht erreichbar, neuer Versuch läuft …');
    // 8.4.2 (Linux test server, 29.11.2026): this timer keeps the agent alive while the server is away. It was unref'd, so an
    // agent without running sessions ended silently after "neuer Versuch läuft" and never came back. stop() clears it.
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.connect();
    }, wait);
  }

  /** 9.1.13: the agent stopped because only a new pairing helps (see RECHNER_EXIT_PAIR). */
  pairNeeded = false;

  private fatal(why: string, pair = false): void {
    this.pairNeeded = pair;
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
        return this.open(m.id, m.cols, m.rows, m.token, m.agent, m.project, m.remote ?? null, m.mcp ?? [], m.chat === true, m.resume ?? null, m.ocr === true);
      case 'in': {
        const s = this.sessions.get(m.id);
        if (!s) return;
        if (!s.chat) return s.pty.write(m.d);
        // 8.4.0: the same input check as the server's (it alone knows the open questions): this computer never takes a
        // permission mode change or lasting permission rules, whatever the server sends. 9.1.3: allow rules for this
        // session only pass in their checked form (the server alone knows which rules Claude offered).
        const r = chatInput(m.d, () => ({ input: {}, rules: 'any' }));
        if (r.lines.length) s.pty.write(`${r.lines.join('\n')}\n`);
        return;
      }
      case 'resize':
        this.sessions.get(m.id)?.pty.resize(m.c, m.r);
        return;
      case 'kill': {
        const s = this.sessions.get(m.id);
        if (!s) return;
        this.sessions.delete(m.id);
        s.pty.kill();
        if (s.ocrDir) void dropOcrDir(s.ocrDir);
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
        // 8.6.0: with the answer whether commands are blocked here, so the cockpit can say so (and where to change it).
        this.send({ t: 'projects', req: m.req, names: await projectList(this.cfg.workdir), cmds: commandsBlocked(await this.blockedNow()) ? 'blocked' : 'allowed' });
        return;
      case 'bye':
        this.log(`Der Server beendet die Verbindung: ${oneLine(m.why)}`);
        return;
    }
  }

  /**
   * The tools blocked on this computer now (8.2.1: read again each time, so a change with `rechner werkzeuge` counts
   * without restarting the agent). If the file cannot be read, the list this agent started with stays (never fewer
   * blocks than before by a read error). 8.6.0: command tools always as a group.
   */
  private async blockedNow(): Promise<string[]> {
    return withCommandGroup((await loadBlocked(this.dir)) ?? (Array.isArray(this.cfg.blocked) ? this.cfg.blocked : DEFAULT_BLOCKED));
  }

  private async open(id: string, cols: number, rows: number, token: string, agent: string | null, project: string | null = null, remote: string | null = null, mcp: McpServerEntry[] = [], chat = false, resume: string | null = null, ocr = false): Promise<void> {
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
    // 9.1.0: a text recognition job gets no notes key and no MCP server (and never a project, agent or resume).
    if (ocr && (!chat || agent !== null || project !== null || resume !== null)) return refuse('rechner_refused');
    let mcpFile = '';
    let statusFile: string | null = null;
    // 7.6.0: Claude starts in the project folder (made if missing, only inside the work folder, never through a link).
    let cwd = this.cfg.workdir;
    // 9.1.0 (security review, M1/L1/L2): a text recognition job runs in a fresh folder of its own (`.ocr/<id>`, which
    // is no project and whose Claude logs are never read), holding only the photo; it is deleted when the job ends.
    // Leftovers of jobs that a crash or a power cut ended are removed first.
    const ocrDir = ocr ? join(this.cfg.workdir, OCR_FOLDER, id) : null;
    try {
      if (ocrDir) {
        await this.sweepOcr();
        await rm(ocrDir, { recursive: true, force: true });
        await mkdir(ocrDir, { recursive: true });
        cwd = ocrDir;
      }
      if (!ocr) mcpFile = await this.writeMcp(token, mcp);
      // 8.4.0: print mode (chat) has no status line.
      if (!chat) statusFile = await this.writeStatusline().catch(() => null);
      await mkdir(this.cfg.workdir, { recursive: true });
      if (project !== null) cwd = await projectFolder(this.cfg.workdir, project);
    } catch {
      if (ocrDir) void dropOcrDir(ocrDir);
      return refuse(project !== null ? 'bad_project' : 'rechner_refused');
    }
    // 7.7.0: with a name, the session also shows in the Claude app and on claude.ai (Remote Control of Claude Code).
    // 8.2 (security review 8.2, D3): the tools blocked on this computer (chosen here, default Bash). 8.2.1: read again
    // at every session start, so a change with `rechner werkzeuge` counts without restarting the agent. If the file
    // cannot be read, the list this agent started with stays (never fewer blocks than before by a read error).
    const blocked = await this.blockedNow();
    // 8.4.0: a chat session gets the fixed chat arguments (stream-json both ways, questions about tools on stdio, manual
    // permission mode, only the user settings and backsAIde's MCP servers) and never the status line or Remote Control.
    const resumeArgs = chat && resume !== null && resumeIdOk(resume) ? ['--resume', resume] : [];
    // 9.1.0: a text recognition job may only read (its folder holds only the photo), with no MCP server and no session log.
    const args = ocr
      ? [...CLAUDE_CHAT_ARGS.map((x, i, all) => (all[i - 1] === '--setting-sources' ? 'local' : all[i - 1] === '--settings' ? OCR_SETTINGS : x)), ...OCR_TOOLS, ...(blocked.length ? ['--disallowedTools', blocked.join(',')] : [])]
      : chat
      ? [...CLAUDE_CHAT_ARGS, '--mcp-config', mcpFile, ...(blocked.length ? ['--disallowedTools', blocked.join(',')] : []), ...(agent ? ['--agent', agent] : []), ...resumeArgs]
      : ['--mcp-config', mcpFile, ...(blocked.length ? ['--disallowedTools', blocked.join(',')] : []), ...(agent ? ['--agent', agent] : []), ...(remote !== null && remoteNameOk(remote) ? ['--remote-control', remote] : []), ...(statusFile ? ['--settings', statusFile] : [])];
    const env = childEnv(process.env, process.platform);
    const viaCmd = /\.cmd$/i.test(claude);
    const cmd = viaCmd ? (process.env.ComSpec ?? 'cmd.exe') : claude;
    const cmdArgs = viaCmd ? ['/d', '/c', claude, ...args] : args;
    let pty: Pty;
    try {
      pty = chat ? (this.deps.spawnPipe ?? openPipe)(cmd, cmdArgs, { env, cwd }) : (this.deps.spawn ?? openPty)(cmd, cmdArgs, { env, cwd, cols, rows });
    } catch {
      if (ocrDir) void dropOcrDir(ocrDir);
      return refuse('claude_missing');
    }
    // A Windows console program without a real terminal (node-pty missing) would not work in the cockpit. 8.4.0: a chat
    // session needs no terminal.
    if (!chat && !this.deps.spawn && process.platform === 'win32' && pty.backend !== 'node-pty') {
      pty.kill();
      return refuse('pty_missing');
    }
    const s: Running = { pty, pending: '', exited: null, ...(chat ? { chat: true } : {}), ...(ocrDir ? { ocrDir } : {}) };
    this.starting.delete(id);
    this.sessions.set(id, s);
    pty.onData((d) => {
      if (chat) {
        // In pieces (the server's limit per message); the server makes whole lines of them again.
        for (let i = 0; i < d.length; i += CHAT_PIECE) {
          const piece = d.slice(i, i + CHAT_PIECE);
          if (!this.send({ t: 'out', id, d: piece })) s.pending = (s.pending + piece).slice(-MAX_OFFLINE_BUFFER);
        }
        return;
      }
      if (!this.send({ t: 'out', id, d })) s.pending = (s.pending + d).slice(-MAX_OFFLINE_BUFFER);
    });
    // 8.4.0: error output of a chat session apart (lost while the server is away; it is only a hint).
    pty.onErr?.((d) => {
      for (let i = 0; i < d.length && i < 64 * 1024; i += CHAT_PIECE) this.send({ t: 'err', id, d: d.slice(i, i + CHAT_PIECE) });
    });
    pty.onExit((code) => {
      if (ocrDir) void dropOcrDir(ocrDir);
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
    // 8.5.0 (security review, finding 1): with a bound identity the key goes only to the checked TLS key, also from Claude
    // Code; the local bridge pins it (a renewed certificate takes effect with the next session).
    const server = this.pin
      ? { command: process.execPath, args: [resolve(process.argv[1] ?? ''), 'mcp'], env: { BACKSAIDE_URL: this.cfg.url, BACKSAIDE_TOKEN: token, BACKSAIDE_PIN: this.pin } }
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

  /** An image from the cockpit into `<work folder>/bilder`, since 9.1.0 a document into `dateien` (by content, never over a file). */
  private async putImage(id: string, name: string, b64: string): Promise<{ path: string } | { error: string }> {
    const session = this.sessions.get(id);
    if (!session) return { error: 'not_found' };
    // Windows: no device names (CON, NUL, COM1 …), no name ending in a dot or space.
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name) || name.includes('..') || /[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) return { error: 'failed' };
    const bytes = Buffer.from(b64, 'base64');
    // 9.1.0: documents too, each by its content; its folder follows from the name the server picked (and must match).
    const folder = folderOf(name);
    const kind = attachKind(bytes, name);
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES || !kind || !folder || kind.folder !== folder || !name.endsWith(`.${kind.ext}`)) return { error: 'not_an_image' };
    // 9.1.0: the photo of a text recognition job goes into the job's own folder, nothing else may lie beside it.
    if (session.ocrDir) {
      if (folder !== 'bilder') return { error: 'not_an_image' };
      const file = join(session.ocrDir, name);
      try {
        await writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
        return { path: file };
      } catch {
        return { error: 'failed' };
      }
    }
    const dir = join(this.cfg.workdir, folder);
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

  /** 9.1.0: removes folders of text recognition jobs that no running or starting session owns (left by a crash). */
  private async sweepOcr(): Promise<void> {
    const base = join(this.cfg.workdir, OCR_FOLDER);
    for (const f of await readdir(base, { withFileTypes: true }).catch(() => [])) {
      if (this.sessions.has(f.name) || this.starting.has(f.name)) continue;
      await rm(join(base, f.name), { recursive: true, force: true }).catch(() => undefined);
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

/** 9.1.2: console.log/console.error of the agent go to the end of `file` (UTF-8, one line each, formatted as the
 * console does), never to a pipe. */
export function logToFile(file: string): void {
  console.log = console.error = console.warn = (...a: unknown[]): void => {
    try { appendFileSync(file, `${format(...a)}\r\n`, 'utf8'); } catch { /* a full or locked disk must not stop the agent */ }
  };
}

/** 9.1.2: calls `onGone` once when the process `pid` no longer exists (checked every `everyMs`). */
export function watchParent(pid: number, onGone: () => void, everyMs = 5000): NodeJS.Timeout {
  const t = setInterval(() => {
    try {
      process.kill(pid, 0);
    } catch (e) {
      // EPERM: it exists, but belongs to someone else (cannot happen for our own symbol, keep running).
      if ((e as NodeJS.ErrnoException).code === 'EPERM') return;
      clearInterval(t);
      onGone();
    }
  }, everyMs);
  t.unref();
  return t;
}

/**
 * `rechner koppeln <server address> <code> [--pin <fingerprint>] [--name <name>] [--ordner <folder>] [--max <n>]
 *  [--erlauben <Tool,...>] [--sperren <Tool,...>]` (8.2: commands are blocked unless allowed here; 8.6.0: Bash,
 *  PowerShell and Monitor together),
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
  // 9.1.2: the Windows symbol (a plain program) starts the agent without a console and without cmd; the agent appends
  // its own output to this file instead of a shell redirect (from the first line on, also "not paired yet").
  const logFile = sub === 'start' ? opt('protokoll') : undefined;
  if (logFile) logToFile(logFile);
  if (sub === 'koppeln') {
    const url = args[1];
    const code = args[2];
    if (!url || !code || url.startsWith('--') || code.startsWith('--')) {
      console.error('Aufruf: rechner koppeln <Server-Adresse> <Koppelcode> [--pin <Fingerabdruck>] [--ausweis <Server-Ausweis>] [--name <Name>] [--ordner <Arbeitsordner>] [--max <Anzahl>] [--erlauben Bash] [--sperren <Werkzeug,...>]');
      return 2;
    }
    try {
      const max = opt('max');
      const blocked = blockedTools(opt('erlauben'), opt('sperren'));
      const cfg = await pairRechner({ url, code, pin: opt('pin') ?? null, ausweis: opt('ausweis') ?? null, ...(opt('name') ? { name: opt('name') as string } : {}), ...(opt('ordner') ? { workdir: opt('ordner') as string } : {}), ...(max ? { max: Number(max) } : {}), dir, blocked });
      console.log(`Gekoppelt: dieser Rechner heißt „${cfg.name}“, Arbeitsordner ${cfg.workdir}.`);
      console.log(`${blockedText(cfg.blocked)} Ändern: Symbol › „${COMMANDS_MENU}“ oder "rechner werkzeuge --erlauben Bash".`);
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
    // 8.5.0: the key goes only to the server that shows the stored identity.
    const id = have?.cfg.ausweis ? await checkAusweis(have.cfg.url, have.cfg.pin, have.cfg.ausweis, have.cfg.bound === true) : null;
    const real = have && (!id || id.verdict === 'ok');
    const r = have && real ? await call(have.cfg.url, id?.verdict === 'ok' ? id.pin : have.cfg.pin, 'POST', '/v3/me/rechner/abmelden', deviceHeaders(have.cfg, have.secrets), '{}').catch(() => null) : null;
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
    const id = loaded.cfg.ausweis ? await checkAusweis(loaded.cfg.url, loaded.cfg.pin, loaded.cfg.ausweis, loaded.cfg.bound === true) : null;
    if (id && id.verdict !== 'ok' && id.verdict !== 'unreachable') {
      console.error(AUSWEIS_FAIL);
      return 1;
    }
    // 8.5.1 (review 8.5.1): with a stored identity the key goes out only after it was confirmed; "not reachable"
    // (a 5xx, an error page) sends nothing, as in the connect loop.
    const r = !id || id.verdict === 'ok' ? await call(loaded.cfg.url, id?.verdict === 'ok' ? id.pin : loaded.cfg.pin, 'GET', '/v3/me/rechner', deviceHeaders(loaded.cfg, loaded.secrets)).catch(() => null) : null;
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
  // 9.1.2: started by the Windows symbol, the agent ends with it (also when the symbol crashed or was ended by an
  // update), so the symbol never has to look for or stop other processes.
  const symbol = Number(opt('symbol'));
  if (Number.isInteger(symbol) && symbol > 0) watchParent(symbol, quit);
  console.log(`backsAIde Rechner-Agent ${VERSION_LABEL}. Beenden über das Symbol unten rechts (oder Strg+C); laufende Claude-Sitzungen enden dann.`);
  await agent.start();
  const why = await agent.done;
  // 9.1.13 (found 18.12.2026, Surface after the move to the Pi): an end only a new pairing helps (key refused or
  // revoked, another server) answers RECHNER_EXIT_PAIR, so the Windows symbol stops starting it again every few seconds
  // and asks to pair anew instead.
  return why === 'beendet' ? 0 : agent.pairNeeded ? RECHNER_EXIT_PAIR : 1;
}

/** 9.1.13: the server's error code when it refuses this computer's key itself (JSON answer), else null. */
export function refusalOf(text: string): string | null {
  try {
    const e = (JSON.parse(text) as { error?: unknown }).error;
    return e === 'unauthorized' || e === 'totp_required' || e === 'not_a_rechner' ? e : null;
  } catch {
    return null;
  }
}

/** 9.1.13: exit code of `rechner start` when only the person can help (new pairing); RechnerApp.cs knows the same. */
export const RECHNER_EXIT_PAIR = 3;
