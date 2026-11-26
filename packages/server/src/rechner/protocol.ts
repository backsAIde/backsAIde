import { cleanMcpServers, type McpServerEntry } from '@backsaide/core';
/**
 * 7.3: the channel between the server and a person's own computer (the "Rechner-Agent").
 *
 * The agent on the person's computer opens a WebSocket to `/v3/ext/rechner` with the person's device key (made with a
 * pairing code, like a phone). The server never connects to the computer. Over this one connection the server asks the
 * agent to start Claude Code for a cockpit session of the same person, carries the terminal bytes both ways, hands over
 * dropped images and reads the session logs of the agent's work folder (Vorgänge).
 *
 * The agent decides itself what it runs: it starts only Claude Code, in its own work folder, and nothing the server sends
 * can name another program, a path or an argument (an agent name is checked against the agent files on the computer).
 * All messages are JSON text frames; anything that does not fit is dropped.
 */

export const RECHNER_PATH = '/v3/ext/rechner';
export const RECHNER_PROTOCOL = 1;
/** Largest frame: an image of 10 MiB as base64 plus a little. */
export const RECHNER_MAX_FRAME = 15 * 1024 * 1024;
export const MAX_TERM_INPUT = 64 * 1024;
/** Session ids are made by the server (32 hex), request ids too (16 hex). */
export const SESSION_ID = /^[0-9a-f]{32}$/;
export const REQ_ID = /^[0-9a-f]{16}$/;
export const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
export const LOG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 7.6.0: a project is a folder directly in the person's work folder. Its name: letters, digits, `.`, `_`, `-`, not
 * starting with a dot, no `..`, not ending in a dot (Windows), no Windows device name, not `bilder` (the images of the
 * cockpit). Checked by the server, the Linux helper and the Rechner-Agent each on their own.
 */
const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
export function projectNameOk(name: unknown): name is string {
  return typeof name === 'string' && PROJECT_NAME.test(name) && !name.includes('..') && !name.endsWith('.') && name.toLowerCase() !== 'bilder' && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name);
}

/**
 * 7.7.0: the name a Claude session shows in the Claude app and on claude.ai (Remote Control of Claude Code). Plain
 * ASCII letters, digits, `.`, `_`, `-`, no space (it passes through cmd.exe on Windows, which drops quotes around
 * a program path with spaces when an argument is quoted too; review 7.7.0, N1). Checked by the server and by the
 * Rechner-Agent.
 */
const REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/;
export function remoteNameOk(name: unknown): name is string {
  return typeof name === 'string' && REMOTE_NAME.test(name);
}

/** 7.7.0: a tab title made into a Remote Control name (umlauts written out, spaces and other signs become a dash). */
export function remoteName(title: string | null | undefined): string {
  const map: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };
  const s = (title ?? '')
    .replace(/[äöüÄÖÜß]/g, (c) => map[c] ?? '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 60)
    .replace(/[.-]+$/, '');
  return remoteNameOk(s) ? s : 'Claude';
}

/** 7.6.0: agents from this version on know projects (`open.project`, `projects`); older ones are asked to update. */
export function agentKnowsProjects(version: string): boolean {
  const [a, b] = version.split('.').map((x) => Number.parseInt(x, 10));
  return Number.isFinite(a) && Number.isFinite(b) && ((a as number) > 7 || ((a as number) === 7 && (b as number) >= 6));
}

/** Server → agent. */
export type ToAgent =
  | { t: 'open'; id: string; cols: number; rows: number; token: string; agent: string | null; project: string | null; remote?: string | null; mcp?: McpServerEntry[] }
  | { t: 'in'; id: string; d: string }
  | { t: 'resize'; id: string; c: number; r: number }
  | { t: 'kill'; id: string }
  | { t: 'file'; req: string; id: string; name: string; b64: string }
  | { t: 'logs'; req: string }
  | { t: 'log'; req: string; uuid: string }
  | { t: 'projects'; req: string }
  | { t: 'bye'; why: string };

/** Agent → server. */
export type FromAgent =
  | { t: 'hello'; protocol: number; name: string; version: string; max: number; sessions: string[] }
  | { t: 'opened'; id: string; pid: number }
  | { t: 'refused'; id: string; code: string }
  | { t: 'out'; id: string; d: string }
  | { t: 'exit'; id: string; code: number | null }
  | { t: 'file'; req: string; path?: string; error?: string }
  | { t: 'logs'; req: string; files: { uuid: string; size: number; mtime: number }[] }
  | { t: 'log'; req: string; text?: string; error?: string }
  | { t: 'projects'; req: string; names: string[] };

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
const int = (x: unknown, min: number, max: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;

/** A clean one-line name of a computer for lists (no control characters, at most 60). */
export function cleanName(s: string): string {
  return s.replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim().slice(0, 60);
}

/** Parses a frame the agent sent; null when it is not one of the known messages. */
export function parseFromAgent(text: string): FromAgent | null {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(m)) return null;
  switch (m.t) {
    case 'hello':
      if (!int(m.protocol, 1, 1000) || !str(m.name, 200) || !str(m.version, 40) || !int(m.max, 1, 20) || !Array.isArray(m.sessions) || m.sessions.length > 50 || !m.sessions.every((x) => typeof x === 'string' && SESSION_ID.test(x))) return null;
      return { t: 'hello', protocol: m.protocol, name: cleanName(m.name) || 'Rechner', version: m.version.replace(/[^0-9A-Za-z.+-]/g, ''), max: m.max, sessions: m.sessions as string[] };
    case 'opened':
      return str(m.id, 32) && SESSION_ID.test(m.id) && int(m.pid, 0, 2 ** 31) ? { t: 'opened', id: m.id, pid: m.pid } : null;
    case 'refused':
      return str(m.id, 32) && SESSION_ID.test(m.id) && str(m.code, 40) && /^[a-z_]+$/.test(m.code) ? { t: 'refused', id: m.id, code: m.code } : null;
    case 'out':
      return str(m.id, 32) && SESSION_ID.test(m.id) && str(m.d, 1024 * 1024) ? { t: 'out', id: m.id, d: m.d } : null;
    case 'exit':
      return str(m.id, 32) && SESSION_ID.test(m.id) && (m.code === null || int(m.code, -(2 ** 31), 2 ** 31)) ? { t: 'exit', id: m.id, code: m.code } : null;
    case 'file':
      if (!str(m.req, 16) || !REQ_ID.test(m.req)) return null;
      if (str(m.path, 1000)) return { t: 'file', req: m.req, path: m.path };
      return { t: 'file', req: m.req, error: str(m.error, 40) ? m.error : 'failed' };
    case 'logs':
      if (!str(m.req, 16) || !REQ_ID.test(m.req) || !Array.isArray(m.files) || m.files.length > 50) return null;
      if (!m.files.every((f) => isObj(f) && typeof f.uuid === 'string' && LOG_UUID.test(f.uuid) && int(f.size, 0, 2 ** 40) && int(f.mtime, 0, 2 ** 50))) return null;
      return { t: 'logs', req: m.req, files: (m.files as Obj[]).map((f) => ({ uuid: f.uuid as string, size: f.size as number, mtime: f.mtime as number })) };
    case 'log':
      if (!str(m.req, 16) || !REQ_ID.test(m.req)) return null;
      if (str(m.text, 5 * 1024 * 1024)) return { t: 'log', req: m.req, text: m.text };
      return { t: 'log', req: m.req, error: str(m.error, 40) ? m.error : 'failed' };
    case 'projects':
      if (!str(m.req, 16) || !REQ_ID.test(m.req) || !Array.isArray(m.names) || m.names.length > 500) return null;
      return { t: 'projects', req: m.req, names: (m.names as unknown[]).filter(projectNameOk).slice(0, 500) };
    default:
      return null;
  }
}

/** Parses a frame the server sent (on the agent); null when it is not one of the known messages. */
export function parseToAgent(text: string): ToAgent | null {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(m)) return null;
  const id = str(m.id, 32) && SESSION_ID.test(m.id) ? m.id : null;
  const req = str(m.req, 16) && REQ_ID.test(m.req) ? m.req : null;
  switch (m.t) {
    case 'open':
      if (!id || !int(m.cols, 1, 1000) || !int(m.rows, 1, 1000) || !str(m.token, 200) || !/^[A-Za-z0-9_.-]{20,200}$/.test(m.token)) return null;
      if (m.agent !== null && !(str(m.agent, 80) && AGENT_NAME.test(m.agent))) return null;
      // 7.6.0: no project (missing or null) is the work folder itself; a bad name drops the whole frame.
      if (m.project !== undefined && m.project !== null && !projectNameOk(m.project)) return null;
      // 7.7.0: Remote Control (the session also in the Claude app); a bad name drops the whole frame.
      if (m.remote !== undefined && m.remote !== null && !remoteNameOk(m.remote)) return null;
      // 8.0.0: further MCP servers of the person (web addresses only; checked again, bad entries dropped).
      return { t: 'open', id, cols: Math.min(400, Math.max(20, m.cols)), rows: Math.min(200, Math.max(5, m.rows)), token: m.token, agent: m.agent, project: projectNameOk(m.project) ? m.project : null, remote: remoteNameOk(m.remote) ? m.remote : null, mcp: cleanMcpServers(m.mcp) };
    case 'in':
      return id && str(m.d, MAX_TERM_INPUT) ? { t: 'in', id, d: m.d } : null;
    case 'resize':
      return id && int(m.c, 1, 1000) && int(m.r, 1, 1000) ? { t: 'resize', id, c: Math.min(400, Math.max(20, m.c)), r: Math.min(200, Math.max(5, m.r)) } : null;
    case 'kill':
      return id ? { t: 'kill', id } : null;
    case 'file':
      return req && id && str(m.name, 100) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(m.name) && !m.name.includes('..') && str(m.b64, 14 * 1024 * 1024) ? { t: 'file', req, id, name: m.name, b64: m.b64 } : null;
    case 'logs':
      return req ? { t: 'logs', req } : null;
    case 'log':
      return req && str(m.uuid, 36) && LOG_UUID.test(m.uuid) ? { t: 'log', req, uuid: m.uuid } : null;
    case 'projects':
      return req ? { t: 'projects', req } : null;
    case 'bye':
      return { t: 'bye', why: str(m.why, 200) ? m.why : '' };
    default:
      return null;
  }
}
