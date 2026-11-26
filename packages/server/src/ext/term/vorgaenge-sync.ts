import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { VorgangEintrag } from '@backsaide/core';
import { cleanText } from '../../app/vorgaenge.js';
import type { VorgangStore } from '../../app/vorgaenge.js';
import { ExtError } from '../rights.js';
import { helperCall, osUserFor, unisolatedHome, type LaunchMode } from './launch.js';

/**
 * 7.2: the agent cockpit as a source of Vorgänge. While a Claude terminal of a person runs (and once when it ends),
 * the server reads Claude Code's session log of that person (`~/.claude/projects/<project>/<uuid>.jsonl`) and keeps it
 * as the person's Vorgang with id = session uuid and source "cockpit".
 *
 * Under Linux the logs are read through the root-owned helper (`backsaide-term agent-log`), which reads as the person's
 * own system user inside the sandbox; the server never reads the persons' homes itself. In the unisolated mode they are
 * read from the person's HOME under the data folder. Only reading, no symlinks, at most 4 MiB (the newest part).
 */

export const LOG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAX_LOG_BYTES = 4 * 1024 * 1024;
export const MAX_LOG_FILES = 20;
export const SYNC_MS = 30_000;
/** 8.2.4: after output of a running Claude terminal the log is read again this soon (at most this often). */
export const ACTIVE_MS = 4_000;
/** 8.2.5: a known log is read again after terminal output only below this size; bigger ones wait for the 30 s pull. */
export const LIGHT_MAX_BYTES = 256 * 1024;

export interface LogFile {
  uuid: string;
  size: number;
  /** Last change, ms since 1970. */
  mtime: number;
}

/** The helper's `agent-log list` answer: one `<mtime seconds> <size> <uuid>.jsonl` per line; anything else is left out. */
export function parseLogList(out: string): LogFile[] {
  const files: LogFile[] = [];
  for (const line of out.split('\n')) {
    const m = /^(\d{1,12})(?:\.\d+)? (\d{1,12}) ([0-9a-f-]{36})\.jsonl$/.exec(line.trim());
    if (!m || !LOG_UUID.test(m[3] ?? '')) continue;
    files.push({ uuid: m[3] as string, size: Number(m[2]), mtime: Number(m[1]) * 1000 });
  }
  return files.sort((a, b) => b.mtime - a.mtime).slice(0, MAX_LOG_FILES);
}

/** The log files of the unisolated mode: regular files only (no symlinks), in the project folders one level down. */
async function localLogs(home: string): Promise<(LogFile & { path: string })[]> {
  const root = join(home, '.claude', 'projects');
  const st = await lstat(root).catch(() => null);
  if (!st || !st.isDirectory()) return [];
  const out: (LogFile & { path: string })[] = [];
  for (const d of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    for (const f of await readdir(join(root, d.name), { withFileTypes: true }).catch(() => [])) {
      const uuid = f.name.endsWith('.jsonl') ? f.name.slice(0, -6) : '';
      if (!f.isFile() || !LOG_UUID.test(uuid)) continue;
      const path = join(root, d.name, f.name);
      const s = await lstat(path).catch(() => null);
      if (s?.isFile()) out.push({ uuid, size: s.size, mtime: Math.floor(s.mtimeMs / 1000) * 1000, path });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}

/** The person's newest Claude session logs (at most 20). */
export async function agentLogList(mode: LaunchMode, userId: string): Promise<LogFile[]> {
  if (mode.kind === 'off') throw new ExtError('unavailable', mode.reason);
  if (mode.kind === 'linux') return parseLogList(await helperCall(mode, ['agent-log', osUserFor(userId), 'list']).catch(() => ''));
  return (await localLogs(await unisolatedHome(mode, userId))).slice(0, MAX_LOG_FILES).map(({ uuid, size, mtime }) => ({ uuid, size, mtime }));
}

/** One log of the person (its newest 4 MiB), as text. */
export async function agentLogGet(mode: LaunchMode, userId: string, uuid: string): Promise<string> {
  if (!LOG_UUID.test(uuid)) throw new ExtError('bad_request', 'uuid');
  if (mode.kind === 'off') throw new ExtError('unavailable', mode.reason);
  if (mode.kind === 'linux') return helperCall(mode, ['agent-log', osUserFor(userId), 'get', uuid], undefined, MAX_LOG_BYTES + 64 * 1024);
  const hit = (await localLogs(await unisolatedHome(mode, userId))).find((f) => f.uuid === uuid);
  if (!hit) throw new ExtError('not_found');
  // O_NOFOLLOW where the system has it: a symlink put in place after the listing is not followed.
  const fh = await open(hit.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const st = await fh.stat();
    if (!st.isFile()) throw new ExtError('not_found');
    const len = Math.min(st.size, MAX_LOG_BYTES);
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, st.size - len);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    await fh.close();
  }
}

export interface ParsedLog {
  titel: string;
  start: string;
  ende: string;
  befehle: string[];
  eintraege: VorgangEintrag[];
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const oneLine = (s: string, max: number): string => s.replace(/\s+/g, ' ').trim().slice(0, max);

const REMINDER_OPEN = '<system-reminder>';
const REMINDER_CLOSE = '</system-reminder>';

/** Removes every `<system-reminder>…</system-reminder>` block in one linear pass; an unclosed opener stays as text. */
export function stripReminders(raw: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const open = raw.indexOf(REMINDER_OPEN, pos);
    if (open < 0) break;
    const close = raw.indexOf(REMINDER_CLOSE, open + REMINDER_OPEN.length);
    if (close < 0) break;
    out += raw.slice(pos, open);
    pos = close + REMINDER_CLOSE.length;
  }
  return out + raw.slice(pos);
}

/** What the person typed, without what Claude Code adds around it; '' for its own notes (command output, reminders). */
function userText(full: string): string {
  // Review 7.2 (M1): cut first and strip without a backtracking regex; a log line full of unclosed openers took
  // quadratic time and blocked the server for everyone.
  const raw = full.slice(0, 64_000);
  const cmd = /<command-name>([^<]{1,200})<\/command-name>/.exec(raw);
  if (cmd) {
    const args = /<command-args>([^<]{0,2000})<\/command-args>/.exec(raw)?.[1]?.trim() ?? '';
    const name = (cmd[1] ?? '').trim();
    return `${name.startsWith('/') ? name : `/${name}`}${args ? ` ${args}` : ''}`;
  }
  const s = stripReminders(raw).trim();
  if (s === '' || /^<(local-command-stdout|local-command-stderr|local-command-caveat|command-message|bash-stdout|bash-stderr)>/.test(s) || s.startsWith('Caveat: The messages below') || /^\[Request interrupted/.test(s)) return '';
  return s;
}

/** A tool call in one line: its name and the most telling argument. */
function toolBrief(b: Obj): string {
  const name = typeof b.name === 'string' ? b.name.slice(0, 80) : 'Werkzeug';
  const input = isObj(b.input) ? b.input : {};
  for (const k of ['command', 'file_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt', 'skill']) {
    const v = input[k];
    if (typeof v === 'string' && v.trim() !== '') return `${name}: ${oneLine(v, 160)}`;
  }
  const rest = JSON.stringify(input);
  return rest === '{}' ? name : `${name}: ${oneLine(rest, 160)}`;
}

/**
 * Claude Code's session log (JSON lines) as a Vorgang: the person's texts ("du"), Claude's texts ("claude") and tool
 * calls in short ("werkzeug"). System entries, tool results, thinking, pictures and side chains (subagents) are left
 * out. `cut`: the text starts in the middle of the file (its first line is incomplete). Null when nothing is in it.
 */
export function parseClaudeLog(text: string, cut = false): ParsedLog | null {
  const lines = text.split('\n');
  if (cut) lines.shift();
  const eintraege: VorgangEintrag[] = [];
  const befehle: string[] = [];
  let summary: string | null = null;
  let custom: string | null = null;
  let firstUser: string | null = null;
  let start: string | null = null;
  let ende: string | null = null;
  for (const line of lines) {
    if (line.trim() === '') continue;
    let o: unknown;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(o)) continue;
    if (o.type === 'summary' && typeof o.summary === 'string') summary = o.summary;
    if (o.type === 'custom-title' && typeof o.customTitle === 'string') custom = o.customTitle;
    if ((o.type !== 'user' && o.type !== 'assistant') || o.isSidechain === true || o.isMeta === true) continue;
    const t = typeof o.timestamp === 'string' && Number.isFinite(Date.parse(o.timestamp)) ? new Date(Date.parse(o.timestamp)).toISOString() : null;
    const zeit = t ?? ende ?? new Date().toISOString();
    const msg = isObj(o.message) ? o.message : {};
    const content = msg.content;
    const blocks: Obj[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content.filter(isObj) : [];
    let added = false;
    for (const b of blocks) {
      if (o.type === 'user') {
        if (b.type !== 'text' || typeof b.text !== 'string') continue;
        const s = userText(b.text);
        if (!s) continue;
        eintraege.push({ zeit, wer: 'du', text: cleanText(s, 32_000) });
        befehle.push(s);
        firstUser ??= s;
        added = true;
      } else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '') {
        eintraege.push({ zeit, wer: 'claude', text: cleanText(b.text.trim(), 32_000) });
        added = true;
      } else if (b.type === 'tool_use') {
        eintraege.push({ zeit, wer: 'werkzeug', text: cleanText(toolBrief(b), 400) });
        added = true;
      }
    }
    if (added && t) {
      start ??= t;
      ende = t;
    }
  }
  if (eintraege.length === 0) return null;
  const now = new Date().toISOString();
  return {
    titel: oneLine(custom ?? summary ?? firstUser ?? '', 80) || 'Cockpit-Sitzung',
    start: start ?? now,
    ende: ende ?? now,
    befehle: befehle.slice(-5).map((b) => oneLine(b, 200)),
    eintraege,
  };
}

interface UserSync {
  running: number;
  /** When the first of the running Claude terminals started (logs changed before are not taken). */
  since: number;
  timer: NodeJS.Timeout | null;
  /** 8.2.4: the pull after the terminal's latest output, already planned. */
  soon: NodeJS.Timeout | null;
  chain: Promise<void>;
  /** A pull is waiting; 'light' (8.2.5): only new and small logs, after terminal output. */
  pending: false | 'light' | 'full';
  /** 8.2.5: how long the last light pull took (ms); the next one waits ten times as long, at least `activeMs`. */
  lastLightMs: number;
  /** uuid → size, time and state last taken, so an unchanged log is not read again. */
  seen: Map<string, string>;
  /** Review 7.2 (H1): sessions whose Vorgang the person deleted; not taken again while this sync runs. */
  blocked: Set<string>;
  /** 7.3: where the person's Claude terminals ran since this sync started (both may be read). */
  places: Set<'server' | 'rechner'>;
}

/** 7.3: the logs of the person's own computer, read through its Rechner-Agent (only its work folder). */
export interface RemoteLogs {
  list(userId: string): Promise<LogFile[]>;
  get(userId: string, uuid: string): Promise<string>;
}

/**
 * Keeps the cockpit's Vorgänge of every person with a running Claude terminal up to date: every 30 s, a few seconds
 * after the terminal printed something (8.2.4: a new session showed only after up to 30 s), and once when a terminal
 * ends. Nothing is read while no Claude terminal of the person runs. The TerminalService calls `started`, `activity`
 * and `ended`; nothing here ever throws into it.
 */
export class CockpitSync {
  private readonly users = new Map<string, UserSync>();
  /** People deleted while this server runs: nothing is pulled for them any more. */
  private readonly dropped = new Set<string>();

  /** `enabled`: the person's setting "keep cockpit sessions as Vorgänge" (default on); asked at every pull. */
  constructor(
    private readonly store: () => VorgangStore,
    private readonly mode: () => LaunchMode,
    private readonly intervalMs = SYNC_MS,
    private readonly now: () => number = Date.now,
    private readonly enabled: (userId: string) => boolean = () => true,
    private readonly remote?: RemoteLogs,
    private readonly activeMs = ACTIVE_MS,
  ) {}

  /** A Claude terminal of the person runs now (the Vorgänge list then asks the server more often). */
  running(userId: string): boolean {
    return (this.users.get(userId)?.running ?? 0) > 0;
  }

  /**
   * 8.2.4: a Claude terminal of the person printed something: read its log soon (once per `activeMs`). 8.2.5: only a
   * light pull (new sessions and small logs), and never more often than ten times the last one took.
   */
  activity(userId: string): void {
    const u = this.users.get(userId);
    if (!u || u.running === 0 || u.soon || this.activeMs <= 0) return;
    u.soon = setTimeout(() => {
      u.soon = null;
      this.queue(userId, 'light');
    }, Math.max(this.activeMs, 10 * u.lastLightMs));
    u.soon.unref();
  }

  started(userId: string, place: 'server' | 'rechner' = 'server'): void {
    if (this.dropped.has(userId)) return;
    let u = this.users.get(userId);
    if (!u) {
      u = { running: 0, since: this.now(), timer: null, soon: null, chain: Promise.resolve(), pending: false, lastLightMs: 0, seen: new Map(), blocked: new Set(), places: new Set() };
      this.users.set(userId, u);
    }
    if (u.running === 0) u.since = Math.min(u.since, this.now());
    u.places.add(place);
    u.running++;
    if (!u.timer && this.intervalMs > 0) {
      u.timer = setInterval(() => this.queue(userId, 'full'), this.intervalMs);
      u.timer.unref();
    }
  }

  ended(userId: string, place: 'server' | 'rechner' = 'server'): void {
    const u = this.users.get(userId);
    if (!u) return;
    u.places.add(place);
    u.running = Math.max(0, u.running - 1);
    if (u.running === 0) this.halt(u);
    this.queue(userId, 'final');
  }

  /** Waits for the pulls under way (tests, shutdown). */
  async idle(): Promise<void> {
    await Promise.all([...this.users.values()].map((u) => u.chain));
  }

  /** Review 7.2 (finding 4): the person is deleted: no more pulls, the one under way is waited for. */
  async drop(userId: string): Promise<void> {
    this.dropped.add(userId);
    const u = this.users.get(userId);
    if (!u) return;
    this.halt(u);
    u.running = 0;
    await u.chain;
    this.users.delete(userId);
  }

  /**
   * Review 7.2 (H1): the person deleted these Vorgänge. While the person's Claude terminals run, their sessions are not
   * taken again; one written by a pull that was under way at that moment is deleted once more after it.
   */
  forbid(userId: string, ids: readonly string[]): void {
    const u = this.users.get(userId);
    if (!u || ids.length === 0) return;
    for (const id of ids) u.blocked.add(id);
    u.chain = u.chain.then(async () => {
      for (const id of ids) await this.store().remove(userId, id).catch(() => false);
    });
  }

  /** Server stops: no more timed pulls. */
  stop(): void {
    for (const u of this.users.values()) this.halt(u);
  }

  private halt(u: UserSync): void {
    if (u.timer) clearInterval(u.timer);
    if (u.soon) clearTimeout(u.soon);
    u.timer = null;
    u.soon = null;
  }

  /**
   * A pull is skipped while one is waiting (a waiting light one becomes a full one if a full one is asked for); the last
   * one after an end always runs, in full.
   */
  private queue(userId: string, kind: 'light' | 'full' | 'final'): void {
    const u = this.users.get(userId);
    if (!u) return;
    if (kind !== 'final' && u.pending) {
      if (kind === 'full') u.pending = 'full';
      return;
    }
    u.pending = kind === 'light' ? 'light' : 'full';
    u.chain = u.chain
      .then(async () => {
        const light = kind !== 'final' && u.pending === 'light';
        u.pending = false;
        const t0 = Date.now();
        await this.pull(userId, u, light);
        if (light) u.lastLightMs = Date.now() - t0;
      })
      .catch(() => undefined)
      .then(() => {
        if (u.running === 0 && !u.pending && this.users.get(userId) === u) this.users.delete(userId);
      });
  }

  /** `light` (8.2.5): only logs not taken yet and known ones below LIGHT_MAX_BYTES; the rest waits for a full pull. */
  private async pull(userId: string, u: UserSync, light = false): Promise<void> {
    if (this.dropped.has(userId) || !this.enabled(userId)) return;
    const laeuft = u.running > 0;
    const mode = this.mode();
    const sources: { list: () => Promise<LogFile[]>; get: (uuid: string) => Promise<string> }[] = [];
    if (u.places.has('server') && mode.kind !== 'off') sources.push({ list: () => agentLogList(mode, userId), get: (uuid) => agentLogGet(mode, userId, uuid) });
    // 7.3: the person's computer; a computer that is gone just gives nothing this time.
    const remote = this.remote;
    if (u.places.has('rechner') && remote) sources.push({ list: () => remote.list(userId).catch(() => []), get: (uuid) => remote.get(userId, uuid) });
    for (const src of sources) {
      // Logs written since the terminals started (a minute of grace for clocks), the newest three.
      const files = (await src.list()).filter((f) => LOG_UUID.test(f.uuid) && f.mtime >= u.since - 60_000).slice(0, 3);
      for (const f of files) {
        const key = `${f.size}:${f.mtime}:${laeuft ? 1 : 0}`;
        if (u.blocked.has(f.uuid) || u.seen.get(f.uuid) === key) continue;
        if (light && u.seen.has(f.uuid) && f.size >= LIGHT_MAX_BYTES) continue;
        // 8.2.5: parsing a big log blocks the event loop; others get their turn between files.
        await new Promise((r) => setImmediate(r));
        const parsed = parseClaudeLog(await src.get(f.uuid), f.size > MAX_LOG_BYTES);
        if (parsed) await this.store().sync(userId, f.uuid, { ...parsed, laeuft });
        u.seen.set(f.uuid, key);
      }
    }
  }
}
