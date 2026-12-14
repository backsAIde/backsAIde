import { cleanMcpServers, type McpServerEntry } from '@backsaide/core';
import { randomBytes } from 'node:crypto';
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

/** 8.7.0: the pairing puts this in front of the computer's name in its device key's label (the hub takes it off). */
export const RECHNER_LABEL_PREFIX = 'Rechner ';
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
  return typeof name === 'string' && PROJECT_NAME.test(name) && !name.includes('..') && !name.endsWith('.') && !['bilder', 'dateien'].includes(name.toLowerCase()) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name);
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

/** Whether a version (`a.b.c`, anything after it ignored) is at least `min`. */
export function versionAtLeast(version: string, min: readonly [number, number, number]): boolean {
  const v = version.split('.').slice(0, 3).map((x) => Number.parseInt(x, 10));
  if (v.length < 2 || v.some((x) => !Number.isFinite(x))) return false;
  for (let i = 0; i < 3; i++) {
    const a = v[i] ?? 0;
    const b = min[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/** 8.4.0: agents from this version on know chat sessions (`open.chat`); an older one would start a terminal instead. */
export function agentKnowsChat(version: string): boolean {
  return versionAtLeast(version, [8, 4, 0]);
}

/**
 * 9.1.0: agents from this version on know the text recognition job (`open.ocr`): a chat session with only the Read tool
 * and no MCP server. An older agent would drop the flag and start a normal chat, so it is asked to update instead.
 */
export function agentKnowsOcr(version: string): boolean {
  return versionAtLeast(version, [9, 1, 0]);
}

/**
 * 9.1.0: the arguments of a text recognition job: Claude Code may only read, and no MCP server is passed
 * (`--strict-mcp-config` without `--mcp-config`). It runs in a folder of its own that holds only the photo (Claude Code
 * reads inside its folder without asking, so nothing else may lie there), and it writes no session log (security review
 * 9.1, M1: the recognised text must not stay on the computer or come back as a Vorgang). The agent also swaps the chat
 * arguments' `--setting-sources user` for `local`: the person's own CLAUDE.md, memory and hooks are not loaded (tried with
 * the real CLI 09.12.2026: with `user` the answer carried the person's own instructions). Set by the Rechner-Agent,
 * never by a page.
 */
export const OCR_TOOLS: readonly string[] = Object.freeze(['--tools', 'Read', '--no-session-persistence']);

/** 8.4.0: the flag settings of a chat session: only an environment variable for the person's hooks. */
export const CHAT_SETTINGS = JSON.stringify({ env: { BACKSAIDE_COCKPIT: 'chat' } });

/** 9.1.0 (security re-check): a recognition job runs no hooks at all, whatever settings file lies around it. */
export const OCR_SETTINGS = JSON.stringify({ env: { BACKSAIDE_COCKPIT: 'chat' }, disableAllHooks: true });

/**
 * 8.4.0: the fixed arguments of a chat session (Claude Code in print mode with stream-json both ways). Questions about
 * tool use come as `control_request` lines on stdout and are answered on stdin (`--permission-prompt-tool stdio`),
 * always in the manual permission mode. Print mode has no trust dialog, so only the person's own user settings count
 * and only the MCP servers backsAIde passes with `--mcp-config`. Set by the server and by the Rechner-Agent, never by
 * a page.
 */
export const CLAUDE_CHAT_ARGS: readonly string[] = Object.freeze([
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
  '--permission-prompt-tool', 'stdio', '--permission-mode', 'default', '--setting-sources', 'user', '--strict-mcp-config',
  // The person's own messages come back as `user` lines, so they are in the replay after a reload (output, not input).
  '--replay-user-messages',
  // The person's own hooks (user settings) run in chat sessions too; BACKSAIDE_COCKPIT=chat in their environment lets a
  // hook skip itself there (e.g. text-to-speech, docs/AGENTEN-ANLEITUNG.md). Through Claude's own settings, so the same
  // on the server (where the Linux helper builds the environment from nothing) and on the Rechner-Agent.
  '--settings', CHAT_SETTINGS,
]);

/** 8.4.0: a Claude session id to resume (`--resume`): a lowercase UUID, nothing else reaches the arguments. */
export function resumeIdOk(x: unknown): x is string {
  return typeof x === 'string' && LOG_UUID.test(x);
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const CHAT_REQ_ID = /^[A-Za-z0-9._:-]{1,100}$/;

/** One content block of a person's chat message: text, or an image as base64 (rebuilt, other fields dropped). */
function chatBlock(b: unknown): Obj | null {
  if (!isObj(b)) return null;
  if (b.type === 'text' && typeof b.text === 'string') return { type: 'text', text: b.text };
  const src = b.source;
  if (b.type === 'image' && isObj(src) && src.type === 'base64' && typeof src.media_type === 'string' && IMAGE_TYPES.has(src.media_type) && typeof src.data === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(src.data)) {
    return { type: 'image', source: { type: 'base64', media_type: src.media_type, data: src.data } };
  }
  return null;
}

/** 8.4.0: the permission modes a page may switch a chat to. Never bypassPermissions, auto or dontAsk. */
export const CHAT_MODES: ReadonlySet<string> = new Set(['default', 'acceptEdits', 'plan']);
/** 8.4.0: the effort levels (`EffortLevel` of the Agent SDK). */
export const CHAT_EFFORTS: ReadonlySet<string> = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
/** 8.4.0: model aliases of Claude Code (`--model`, `/model`) a page may switch a chat to. */
export const CHAT_MODEL_ALIASES: ReadonlySet<string> = new Set(['default', 'opus', 'sonnet', 'haiku', 'opusplan', 'opus[1m]', 'sonnet[1m]']);
/** A full Claude model id such as "claude-opus-5-5", "claude-sonnet-4-5-20250929" or "claude-opus-4-8[1m]". */
const CHAT_MODEL_ID = /^claude-(opus|sonnet|haiku)-\d{1,2}(-\d{1,8}){0,3}(\[1m\])?$/;

export function chatModelOk(x: unknown): x is string {
  return typeof x === 'string' && x.length <= 60 && (CHAT_MODEL_ALIASES.has(x) || CHAT_MODEL_ID.test(x));
}

/**
 * 8.4.0: the control requests a page may send to its chat, rebuilt from the allowed fields only. Shapes as the Agent SDK
 * sends them (source: npm @anthropic-ai/claude-agent-sdk 0.3.332, sdk.d.ts `SDKControlInterruptRequest`,
 * `SDKControlSetModelRequest` {subtype:'set_model', model?: string|null}, `SDKControlSetPermissionModeRequest`
 * {subtype:'set_permission_mode', mode: PermissionMode}, `SDKControlApplyFlagSettingsRequest`
 * {subtype:'apply_flag_settings', settings}; sdk.mjs writes `{type:"control_request",request_id,request:{subtype,…}}`;
 * the effort goes as `applyFlagSettings({effortLevel})`, as the original of the chat surfaces does it too):
 * - `interrupt` (stops the running turn);
 * - `set_model` with a known alias or a Claude model id ('default' or null: back to the session's default);
 * - `set_permission_mode` only to default, acceptEdits or plan (never bypassPermissions, auto, dontAsk);
 * - `apply_flag_settings` with nothing but `effortLevel` (one of the levels, or null for the model's default): any other
 *   setting (permission rules, hooks, model, agent …) could widen what Claude may do, so it never passes.
 */
function chatControl(r: Obj): Obj | null {
  if (r.subtype === 'interrupt') return { subtype: 'interrupt' };
  if (r.subtype === 'set_model') {
    if (r.model === undefined || r.model === null) return { subtype: 'set_model', model: 'default' };
    return chatModelOk(r.model) ? { subtype: 'set_model', model: r.model } : null;
  }
  if (r.subtype === 'set_permission_mode') return typeof r.mode === 'string' && CHAT_MODES.has(r.mode) ? { subtype: 'set_permission_mode', mode: r.mode } : null;
  if (r.subtype === 'apply_flag_settings') {
    const s = r.settings;
    if (!isObj(s) || Object.keys(s).length !== 1 || !('effortLevel' in s)) return null;
    const e = s.effortLevel;
    if (e !== null && !(typeof e === 'string' && CHAT_EFFORTS.has(e))) return null;
    return { subtype: 'apply_flag_settings', settings: { effortLevel: e } };
  }
  return null;
}

/** 9.1.3: one permission rule of Claude Code ("Bash" with "git status:*"). */
export interface SessionRule {
  toolName: string;
  ruleContent?: string;
}

/**
 * 8.6.0: Claude Code's tools that run commands on this computer, always blocked or allowed together (one switch
 * "Befehle"). Names as in Claude Code's tools reference (2.1.335): `Bash`, `PowerShell` (Windows; a Bash deny rule turns
 * it off only with Git Bash installed and without CLAUDE_CODE_USE_POWERSHELL_TOOL=1) and `Monitor` (runs a command in
 * the background, "as Bash does"). Here (not in agent.ts, which imports this file) so session rules use the same list.
 */
export const COMMAND_TOOLS = ['Bash', 'PowerShell', 'Monitor'] as const;
/** Whether a tool name is one of the command tools, compared without case. */
export const isCommandTool = (n: string): boolean => COMMAND_TOOLS.some((c) => c.toLowerCase() === n.toLowerCase());

/**
 * A rule for a command tool always needs its content, never the whole tool, and never a content that starts a shell,
 * an interpreter or a program that runs other programs (security review 9.1.3, 1-3; 14.12.: also with path, quotes
 * or file ending, "C:\Windows\System32\cmd.exe", "python.exe:*", and the Windows script hosts).
 */
const SHELLS = new Set(['sudo', 'runas', 'doas', 'env', 'cmd', 'powershell', 'pwsh', 'bash', 'sh', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'busybox', 'wsl', 'node', 'npx', 'deno', 'bun', 'py', 'perl', 'ruby', 'php', 'iex', 'invoke-expression', 'start-process', 'start', 'call', 'cscript', 'wscript', 'mshta', 'rundll32', 'regsvr32', 'xargs', 'eval', 'exec', 'source', 'nohup', 'timeout', 'nice', 'setsid', 'stdbuf']);
/**
 * The parts of the program a rule content starts, as the shell finds it: quotes dropped, split at "/" and "\" (also
 * "cmd/c"), each without ":…" and file ending, lower case. The last part is the program itself.
 */
function firstProgram(c: string): string[] {
  const s = c.trimStart();
  const q = /^["'`]/.test(s) ? s.charAt(0) : '';
  const end = q ? s.indexOf(q, 1) : -1;
  const word = q ? s.slice(1, end < 0 ? undefined : end) : (s.split(/\s/, 1)[0] ?? '');
  return word.split(/[\\/]/).map((w) => (w.split(':', 1)[0] ?? '').replace(/\.(?:exe|cmd|bat|com|ps1)$/i, '').toLowerCase());
}
const startsCode = (p: string): boolean => SHELLS.has(p) || /^python[0-9.]*w?$/.test(p);

/** 9.1.3: whether one rule may be offered or sent for a session (shared by question and answer). */
function ruleOk(toolName: string, c: string | undefined): boolean {
  // Format characters and line separators too (\p{Cf}: right-to-left marks, zero-width spaces; \p{Zl}, \p{Zp}): the
  // person must see exactly what is allowed.
  if (c !== undefined && (c.length === 0 || c.length > 1000 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(c))) return false;
  if (!isCommandTool(toolName)) return true;
  if (c === undefined || /^[\s*:]*$/.test(c)) return false;
  // A plain program name only (no wildcard, no "A=1 prog", no "&"), and not one that starts other code.
  const parts = firstProgram(c);
  return /^[a-z0-9][a-z0-9._+-]*$/.test(parts[parts.length - 1] ?? '') && !parts.some(startsCode);
}

/**
 * 9.1.3: the allow rules in a list of Claude Code permission updates (`permission_suggestions` of a question, or
 * `updatedPermissions` of an answer): only `addRules` with behavior allow; a rule only with a plain tool name and, for
 * command tools, a content; at most 20. `session`: the update must name the session as destination (an answer), else
 * any destination is read (Claude's suggestions name a settings file; backsAIde always applies them to the session).
 * Anything else in the list (other update types, deny rules, directories, modes) is left out.
 */
export function sessionRules(list: unknown, session = false): SessionRule[] {
  if (!Array.isArray(list)) return [];
  const out: SessionRule[] = [];
  for (const u of list.slice(0, 20)) {
    if (!isObj(u) || u.type !== 'addRules' || u.behavior !== 'allow' || !Array.isArray(u.rules)) continue;
    if (session && u.destination !== 'session') continue;
    for (const r of u.rules.slice(0, 20)) {
      if (!isObj(r) || typeof r.toolName !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(r.toolName)) continue;
      const c = r.ruleContent;
      if ((c !== undefined && typeof c !== 'string') || !ruleOk(r.toolName, c)) continue;
      if (out.length < 20) out.push(c === undefined ? { toolName: r.toolName } : { toolName: r.toolName, ruleContent: c });
    }
  }
  return out;
}

const sameRule = (a: SessionRule, b: SessionRule): boolean => a.toolName === b.toolName && a.ruleContent === b.ruleContent;

/**
 * What the check knows about an open question: its tool input, and the rules Claude offered with it (`rules`; the
 * Rechner-Agent cannot know them and passes 'any': it then checks only the form of session rules).
 */
export type OpenAsk = { input: unknown; rules?: SessionRule[] | 'any' };

/** What one input line of a chat session became: the clean line to pass on (and the question it answers), or why not. */
export type ChatLine = { ok: true; line: string; answers?: string } | { ok: false; why: string };

/**
 * 8.4.0: checks one input line of a chat session (one JSON object) and rebuilds it from the allowed fields only:
 * - a message of the person (`type: user`, role user, text or text and image blocks);
 * - the answer to a question about tool use that Claude asked and nobody answered yet (`open(request_id)` gives the
 *   question's tool input, used when an allowing answer leaves `updatedInput` out); `updatedPermissions` passes only as
 *   allow rules for this session that Claude offered with the question (9.1.3, see sessionRules), so a page can never
 *   write lasting permission rules or rules of its own;
 * - an interrupt of the running turn, a model, permission mode or effort change within narrow limits (see chatControl).
 * Everything else (other control requests such as bypassPermissions, other settings, an `initialize` with hooks,
 * unknown types) is refused. Checked by the server and again by the Rechner-Agent (which cannot know the open questions and passes
 * an `open` that knows every id).
 */
export function chatLine(text: string, open: (requestId: string) => OpenAsk | null): ChatLine {
  if (text.length > MAX_TERM_INPUT) return { ok: false, why: 'too_large' };
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return { ok: false, why: 'not_json' };
  }
  if (!isObj(m)) return { ok: false, why: 'not_object' };
  if (m.type === 'user') {
    const msg = m.message;
    if (!isObj(msg) || msg.role !== 'user') return { ok: false, why: 'bad_user' };
    let content: string | Obj[];
    if (typeof msg.content === 'string') content = msg.content;
    else if (Array.isArray(msg.content) && msg.content.length > 0 && msg.content.length <= 100) {
      const blocks = msg.content.map(chatBlock);
      if (blocks.some((x) => x === null)) return { ok: false, why: 'bad_content' };
      content = blocks as Obj[];
    } else return { ok: false, why: 'bad_content' };
    const sid = typeof m.session_id === 'string' && /^[A-Za-z0-9-]{0,100}$/.test(m.session_id) ? m.session_id : '';
    return { ok: true, line: JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: sid }) };
  }
  if (m.type === 'control_response') {
    const r = m.response;
    if (!isObj(r) || r.subtype !== 'success' || typeof r.request_id !== 'string' || !CHAT_REQ_ID.test(r.request_id)) return { ok: false, why: 'bad_response' };
    const asked = open(r.request_id);
    if (!asked) return { ok: false, why: 'unknown_request' };
    const a = r.response;
    if (!isObj(a)) return { ok: false, why: 'bad_response' };
    let answer: Obj;
    if (a.behavior === 'allow') {
      const input = a.updatedInput === undefined ? asked.input : a.updatedInput;
      if (!isObj(input)) return { ok: false, why: 'bad_response' };
      answer = { behavior: 'allow', updatedInput: input };
      // 9.1.3: "für diese Sitzung erlauben": allow rules for this session only, and only rules Claude itself offered
      // with this question (server) or rules of the right form (Rechner-Agent). Never a lasting rule in a settings file.
      // Anything else is left out, as before 9.1.3: the answer then allows this one use only.
      const wanted = sessionRules(a.updatedPermissions, true);
      const offered = asked.rules;
      if (wanted.length && offered && (offered === 'any' || wanted.every((w) => offered.some((o) => sameRule(o, w))))) {
        answer.updatedPermissions = [{ type: 'addRules', rules: wanted, behavior: 'allow', destination: 'session' }];
      }
    } else if (a.behavior === 'deny') {
      answer = { behavior: 'deny', message: typeof a.message === 'string' ? a.message.slice(0, 2000) : 'Abgelehnt.', ...(a.interrupt === true ? { interrupt: true } : {}) };
    } else return { ok: false, why: 'bad_response' };
    return { ok: true, line: JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: r.request_id, response: answer } }), answers: r.request_id };
  }
  if (m.type === 'control_request') {
    const request = isObj(m.request) ? chatControl(m.request) : null;
    if (!request) return { ok: false, why: 'control_not_allowed' };
    const id = typeof m.request_id === 'string' && CHAT_REQ_ID.test(m.request_id) ? m.request_id : `bsa-${randomBytes(8).toString('hex')}`;
    return { ok: true, line: JSON.stringify({ type: 'control_request', request_id: id, request }) };
  }
  return { ok: false, why: 'type_not_allowed' };
}

/** 8.4.0: all lines of one input of a chat session (blank lines skipped): the clean lines, the answered questions, the refusals. */
export function chatInput(text: string, open: (requestId: string) => OpenAsk | null): { lines: string[]; answered: string[]; refused: string[] } {
  const out = { lines: [] as string[], answered: [] as string[], refused: [] as string[] };
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.trim() === '') continue;
    const r = chatLine(line, open);
    if (!r.ok) out.refused.push(r.why);
    else {
      out.lines.push(r.line);
      if (r.answers !== undefined) out.answered.push(r.answers);
    }
  }
  return out;
}

/** Server → agent. */
export type ToAgent =
  | { t: 'open'; id: string; cols: number; rows: number; token: string; agent: string | null; project: string | null; remote?: string | null; mcp?: McpServerEntry[]; chat?: true; resume?: string; /** 9.1.0: a text recognition job (chat, only the Read tool, no MCP). */ ocr?: true }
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
  | { t: 'hello'; protocol: number; name: string; version: string; /** 8.4.0: 'ja' from a J/A agent (older agents send nothing). */ edition?: 'ja'; max: number; sessions: string[] }
  | { t: 'opened'; id: string; pid: number }
  | { t: 'refused'; id: string; code: string }
  | { t: 'out'; id: string; d: string }
  /** 8.4.0: error output of a chat session (kept apart from its JSON lines). */
  | { t: 'err'; id: string; d: string }
  | { t: 'exit'; id: string; code: number | null }
  | { t: 'file'; req: string; path?: string; error?: string }
  | { t: 'logs'; req: string; files: { uuid: string; size: number; mtime: number }[] }
  | { t: 'log'; req: string; text?: string; error?: string }
  /** 8.6.0: `cmds` says whether Claude may run commands on that computer (older agents do not send it). */
  | { t: 'projects'; req: string; names: string[]; cmds?: 'blocked' | 'allowed' };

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
      return { t: 'hello', protocol: m.protocol, name: cleanName(m.name) || 'Rechner', version: m.version.replace(/[^0-9A-Za-z.+-]/g, ''), ...(m.edition === 'ja' ? { edition: 'ja' as const } : {}), max: m.max, sessions: m.sessions as string[] };
    case 'opened':
      return str(m.id, 32) && SESSION_ID.test(m.id) && int(m.pid, 0, 2 ** 31) ? { t: 'opened', id: m.id, pid: m.pid } : null;
    case 'refused':
      return str(m.id, 32) && SESSION_ID.test(m.id) && str(m.code, 40) && /^[a-z_]+$/.test(m.code) ? { t: 'refused', id: m.id, code: m.code } : null;
    case 'out':
      return str(m.id, 32) && SESSION_ID.test(m.id) && str(m.d, 1024 * 1024) ? { t: 'out', id: m.id, d: m.d } : null;
    case 'err':
      return str(m.id, 32) && SESSION_ID.test(m.id) && str(m.d, 1024 * 1024) ? { t: 'err', id: m.id, d: m.d } : null;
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
      return { t: 'projects', req: m.req, names: (m.names as unknown[]).filter(projectNameOk).slice(0, 500), ...(m.cmds === 'blocked' || m.cmds === 'allowed' ? { cmds: m.cmds } : {}) };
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
      // 9.1.0 (security review, L3): a text recognition job gets no notes key at all (empty token).
      const noKey = m.ocr === true && m.token === '';
      if (!id || !int(m.cols, 1, 1000) || !int(m.rows, 1, 1000) || !str(m.token, 200) || (!noKey && !/^[A-Za-z0-9_.-]{20,200}$/.test(m.token))) return null;
      if (m.agent !== null && !(str(m.agent, 80) && AGENT_NAME.test(m.agent))) return null;
      // 7.6.0: no project (missing or null) is the work folder itself; a bad name drops the whole frame.
      if (m.project !== undefined && m.project !== null && !projectNameOk(m.project)) return null;
      // 7.7.0: Remote Control (the session also in the Claude app); a bad name drops the whole frame.
      if (m.remote !== undefined && m.remote !== null && !remoteNameOk(m.remote)) return null;
      // 8.4.0: a chat session, and the Claude session it resumes; anything odd drops the whole frame.
      if (m.chat !== undefined && typeof m.chat !== 'boolean') return null;
      if (m.resume !== undefined && m.resume !== null && (m.chat !== true || !resumeIdOk(m.resume))) return null;
      // 9.1.0: a text recognition job is a fresh chat in the work folder, without agent, project, Remote Control or resume.
      if (m.ocr !== undefined && (m.ocr !== true || m.chat !== true || m.agent !== null || (m.project !== undefined && m.project !== null) || (m.remote !== undefined && m.remote !== null) || (m.resume !== undefined && m.resume !== null))) return null;
      // 8.0.0: further MCP servers of the person (web addresses only; checked again, bad entries dropped).
      return { t: 'open', id, cols: Math.min(400, Math.max(20, m.cols)), rows: Math.min(200, Math.max(5, m.rows)), token: m.token, agent: m.agent, project: projectNameOk(m.project) ? m.project : null, remote: remoteNameOk(m.remote) ? m.remote : null, mcp: cleanMcpServers(m.mcp), ...(m.chat === true ? { chat: true as const } : {}), ...(resumeIdOk(m.resume) ? { resume: m.resume } : {}), ...(m.ocr === true ? { ocr: true as const } : {}) };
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
