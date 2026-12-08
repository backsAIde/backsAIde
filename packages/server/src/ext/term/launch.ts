import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { AGENT_MCP_FILE } from '../agentgate.js';
import { ExtError } from '../rights.js';
import type { AdminExtState } from '../store.js';
import { projectNameOk } from '../../rechner/protocol.js';
import { projectFolder, projectList } from './projects.js';
import { LAUNCHER_SOCKET, LauncherFailed, launcherExec, launcherSpawn, type LauncherChild } from './launcher.js';

/**
 * How terminal sessions, program runs and the agent folder reach the operating system (6.9).
 *
 * - `linux`: the server (system user `backsaide`) has the root-owned helper `backsaide-term` started; the helper checks
 *   everything again and starts the session as the person's own system user `bsu-<id>` in a sandboxed systemd unit.
 *   The server itself never reads the persons' homes. This is the only mode with real separation. 8.2 (security
 *   review 8.2, D1): through the root launcher's socket (`socket`, launcher.ts), so the server's service keeps
 *   NoNewPrivileges; `socket` null (a server whose cockpit was set up before 8.2 and not updated yet): `sudo -n` as
 *   before.
 * - `unisolated`: everything runs as the server's own OS user, each person with an own HOME folder under the data
 *   folder. NO separation between persons or from the server's data. Only when the admin switched it on explicitly
 *   (Windows, containers, single-person servers).
 * - `off`: everything is refused with the reason (the default on Windows and wherever the helper is missing).
 */

export type LaunchMode = { kind: 'linux'; helper: string; socket: string | null } | { kind: 'unisolated'; homeRoot: string } | { kind: 'off'; reason: 'no_isolation' | 'helper_missing' };

export interface LaunchOptions {
  /** Path of the helper (default /usr/local/libexec/backsaide-term, or BSA_TERM_HELPER). */
  helper?: string;
  /** 8.2: the root launcher's socket (default /run/backsaide-term/launcher.sock, or BSA_TERM_SOCKET). */
  socket?: string;
  /** Platform as the server sees it (tests). */
  platform?: NodeJS.Platform;
  /** Shell of the unisolated mode (tests use a small script). */
  shell?: { cmd: string; args: string[] };
  /** Tests: arguments before a program's own in the unisolated mode (a fake Claude Code script for Node). */
  programArgs?: string[];
  dataDir: string;
}

export const AGENT_KINDS = ['skills', 'commands', 'agents'] as const;

/** The system user of a backsAIde person: `bsu-` and the first 12 characters of the id. */
export function osUserFor(userId: string): string {
  if (!/^[0-9a-f]{16}$/.test(userId)) throw new ExtError('bad_request', 'bad user');
  return `bsu-${userId.slice(0, 12)}`;
}

export function launchMode(admin: Readonly<AdminExtState>, o: LaunchOptions): LaunchMode {
  const platform = o.platform ?? process.platform;
  const helper = o.helper ?? process.env.BSA_TERM_HELPER ?? '/usr/local/libexec/backsaide-term';
  if (platform === 'linux' && existsSync(helper)) {
    const socket = o.socket ?? process.env.BSA_TERM_SOCKET ?? LAUNCHER_SOCKET;
    return { kind: 'linux', helper, socket: existsSync(socket) ? socket : null };
  }
  if (admin.unisolated) return { kind: 'unisolated', homeRoot: join(o.dataDir, 'ext', 'homes') };
  return { kind: 'off', reason: platform === 'linux' ? 'helper_missing' : 'no_isolation' };
}

/**
 * A minimal environment: nothing of the server's own environment (its secrets) reaches a session. 7.4.4: Claude Code
 * leaves the mouse to the terminal, so marking text and Ctrl+C copy (see rechner/agent.ts childEnv).
 */
export function minimalEnv(home: string, platform: NodeJS.Platform = process.platform): Record<string, string> {
  if (platform === 'win32') {
    const root = process.env.SystemRoot ?? 'C:\\Windows';
    return { HOME: home, USERPROFILE: home, SystemRoot: root, PATH: `${root}\\system32;${root}`, TERM: 'xterm-256color', LANG: 'C.UTF-8', CLAUDE_CODE_DISABLE_MOUSE: '1' };
  }
  return { HOME: home, PATH: '/usr/local/bin:/usr/bin:/bin', TERM: 'xterm-256color', LANG: 'C.UTF-8', CLAUDE_CODE_DISABLE_MOUSE: '1' };
}

/** The HOME folder of a person in the unisolated mode (created on demand). */
export async function unisolatedHome(mode: { homeRoot: string }, userId: string): Promise<string> {
  osUserFor(userId);
  const home = join(mode.homeRoot, userId);
  await mkdir(join(home, '.claude'), { recursive: true });
  return home;
}

/**
 * 7.1: the folder programs work in (`<home>/arbeit`). Claude Code remembers "trust this folder" only for a folder that
 * is not the home folder; in the home folder it would ask at every start, with "No, exit" preselected.
 */
export async function workFolder(home: string): Promise<string> {
  const dir = join(home, 'arbeit');
  await mkdir(dir, { recursive: true });
  return dir;
}

export interface Command {
  cmd: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  /** 8.2: start through the root launcher instead (cmd/args are the sudo way then, unused). */
  launcher?: { socket: string; args: string[] };
}

let sudoFallbackLogged = false;

/**
 * 8.2: how the helper is started: through the launcher when it is there, otherwise sudo. The sudo way is still reached
 * after a self-update of the server before install-agenten-cockpit.sh --update ran (the launcher is not installed yet);
 * that is said once in the log, with how to switch.
 */
function helperCommand(mode: { helper: string; socket: string | null }, args: string[]): Command {
  const sudo: Command = { cmd: 'sudo', args: ['-n', mode.helper, ...args], env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }, cwd: '/' };
  if (mode.socket) return { ...sudo, launcher: { socket: mode.socket, args } };
  if (!sudoFallbackLogged) {
    sudoFallbackLogged = true;
    console.error('backsAIde: Agenten-Cockpit läuft noch über sudo (der Starter-Dienst backsaide-term-launcher fehlt). Umstellen: sudo sh install-agenten-cockpit.sh --update im Ordner agenten-cockpit des Pakets, danach den Dienst backsaide2 neu starten.');
  }
  return sudo;
}

/**
 * The command of a terminal session (a shell, or an allowed program in a terminal). `args` are made by the server
 * itself (7.1: Claude Code's MCP configuration and agent), never taken from an extension. 8.4.0: `pipe` (chat
 * sessions) starts the program without a terminal: under Linux the helper's `run` (in ~/arbeit) or `run-in` (in the
 * project folder; a helper from before 8.4.0 does not know it and refuses).
 */
export async function terminalCommand(mode: LaunchMode, admin: Readonly<AdminExtState>, userId: string, program: string | null, o: LaunchOptions, args: readonly string[] = [], project: string | null = null, pipe = false): Promise<Command> {
  if (mode.kind === 'off') throw new ExtError('unavailable', mode.reason);
  // 7.6.0: a project only for a program (Claude Code); the helper and projectFolder check the name again.
  if (project !== null && (program === null || !projectNameOk(project))) throw new ExtError('bad_request', 'bad project');
  if (pipe && program === null) throw new ExtError('bad_request', 'no program');
  if (mode.kind === 'linux') {
    const user = osUserFor(userId);
    const run = project !== null ? [pipe ? 'run-in' : 'run-pty-in', user, project, program as string, ...args] : [pipe ? 'run' : 'run-pty', user, program as string, ...args];
    return helperCommand(mode, program ? run : ['term', user]);
  }
  const home = await unisolatedHome(mode, userId);
  const env = minimalEnv(home, o.platform);
  if (program) return { cmd: programPath(admin, program), args: [...(o.programArgs ?? []), ...args], env, cwd: project !== null ? await projectFolder(await workFolder(home), project) : await workFolder(home) };
  const sh = o.shell ?? ((o.platform ?? process.platform) === 'win32' ? { cmd: process.env.ComSpec ?? 'cmd.exe', args: [] } : { cmd: existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', args: ['-l'] });
  return { cmd: sh.cmd, args: sh.args, env, cwd: home };
}

/**
 * 8.4.2: can Claude Code start on this server at all? Under Linux the helper runs it from the system path (the
 * cockpit installer asks for /usr/local/bin/claude), unisolated from the admin's program list. Without it the server
 * must not try (Linux test server, 29.11.2026: with the Rechner-Agent away the start failed with a wrong text about the notes).
 */
export function claudeOnServer(mode: LaunchMode, admin: Readonly<AdminExtState>, exists: (p: string) => boolean = existsSync): boolean {
  if (mode.kind === 'off') return false;
  if (mode.kind === 'linux') return ['/usr/local/bin/claude', '/usr/bin/claude'].some(exists);
  const p = Object.hasOwn(admin.programs, 'claude') ? admin.programs.claude : undefined;
  return typeof p === 'string' && isAbsolute(p) && exists(p);
}

/** Where an allowed program lives (unisolated mode; under Linux the helper reads its own list). */
export function programPath(admin: Readonly<AdminExtState>, program: string): string {
  const p = Object.hasOwn(admin.programs, program) ? admin.programs[program] : undefined;
  if (!p || !isAbsolute(p)) throw new ExtError('denied', 'program not allowed');
  return p;
}

/** Runs an allowed program without a terminal and collects its output (scheduled runs). */
/**
 * Runs a released program to its end, at most `timeoutS` seconds. `signal` stops it at once (review 6.9c: a withdrawn or
 * narrowed release ends a running program like a terminal session): first SIGTERM (sudo or the launcher passes it on
 * to the helper's process), after 2 s SIGKILL.
 */
export async function runProgram(mode: LaunchMode, admin: Readonly<AdminExtState>, userId: string, program: string, args: string[], timeoutS: number, o: LaunchOptions, signal?: AbortSignal): Promise<{ exitCode: number | null; output: string; timedOut: boolean; stopped: boolean }> {
  if (mode.kind === 'off') throw new ExtError('unavailable', mode.reason);
  const cmd: Command =
    mode.kind === 'linux'
      ? helperCommand(mode, ['run', osUserFor(userId), program, ...args])
      : await (async () => {
          const home = await unisolatedHome(mode, userId);
          return { cmd: programPath(admin, program), args, env: minimalEnv(home, o.platform), cwd: await workFolder(home) };
        })();
  if (signal?.aborted) return { exitCode: null, output: '', timedOut: false, stopped: true };
  const child = cmd.launcher ? launcherSpawn(cmd.launcher.socket, cmd.launcher.args) : spawnChild(cmd);
  child.end();
  return new Promise((resolve) => {
    let out = '';
    let timedOut = false;
    let stopped = false;
    const stop = (): void => {
      stopped = true;
      child.stop(false);
    };
    signal?.addEventListener('abort', stop, { once: true });
    const take = (b: Buffer): void => {
      if (out.length < 256 * 1024) out += b.toString('utf8');
    };
    child.onOut(take);
    child.onErr(take);
    const timer = setTimeout(() => {
      timedOut = true;
      child.stop(true);
    }, timeoutS * 1000);
    child.onExit((code, refused) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve({ exitCode: code, output: refused === 'unreachable' ? 'could not start' : out.slice(0, 256 * 1024), timedOut, stopped });
    });
  });
}

/**
 * A local child process (sudo or the unisolated program) as a LauncherChild, so `runProgram` has one collect loop:
 * `stop` sends SIGTERM and SIGKILL after 2 s (as the launcher does), or SIGKILL at once; not starting is 'unreachable'.
 */
function spawnChild(cmd: Command): LauncherChild {
  const child = spawn(cmd.cmd, cmd.args, { cwd: cmd.cwd, env: cmd.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
  let hard: NodeJS.Timeout | null = null;
  let result: { code: number | null; refused: string | null } | null = null;
  const exits: ((code: number | null, refused: string | null) => void)[] = [];
  const finish = (code: number | null, refused: string | null): void => {
    if (result) return;
    result = { code, refused };
    if (hard) clearTimeout(hard);
    for (const cb of exits) cb(code, refused);
  };
  child.on('error', () => finish(null, 'unreachable'));
  child.on('exit', (code) => finish(code, null));
  return {
    write: () => undefined,
    end: () => undefined,
    resize: () => undefined,
    stop: (killNow = false) => {
      if (killNow) {
        child.kill('SIGKILL');
        return;
      }
      child.kill('SIGTERM');
      hard ??= setTimeout(() => child.kill('SIGKILL'), 2000);
      hard.unref();
    },
    onOut: (cb) => void child.stdout?.on('data', cb),
    onErr: (cb) => void child.stderr?.on('data', cb),
    onExit: (cb) => {
      if (result) cb(result.code, result.refused);
      else exits.push(cb);
    },
  };
}

/** How a program run with input failed: its exit code (null: killed, not started, or its input was refused). */
export class ChildFailed extends Error {
  constructor(readonly exitCode: number | null) {
    super('child failed');
  }
}

/**
 * Runs a program, writes `input` (if any) to its standard input and answers its output. Review 7.2 (finding 3): a
 * program that ends before it read all of its input makes writing fail (EPIPE); that is an error of this call (a
 * rejected promise), never an uncaught one that would stop the server.
 */
export function execWithInput(file: string, args: string[], o: { env: Record<string, string>; maxBuffer: number; timeout: number }, input?: string | Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    let inputFailed = false;
    const child = execFile(file, args, { env: o.env, maxBuffer: o.maxBuffer, timeout: o.timeout, windowsHide: true }, (err, stdout) => {
      if (err) reject(new ChildFailed(typeof err.code === 'number' ? err.code : null));
      else if (inputFailed) reject(new ChildFailed(null));
      else resolve(stdout);
    });
    child.stdin?.on('error', () => {
      inputFailed = true;
    });
    if (input !== undefined) child.stdin?.end(input);
  });
}

/**
 * 8.2: one call of the helper to its end, with `input` on its standard input: through the root launcher when it is
 * there, otherwise sudo (cockpit set up before 8.2). Fails with ChildFailed and the helper's exit code.
 */
export function helperExec(mode: { helper: string; socket: string | null }, args: string[], o: { maxBuffer: number; timeout: number }, input?: string | Buffer): Promise<string> {
  const cmd = helperCommand(mode, args);
  if (cmd.launcher) {
    return launcherExec(cmd.launcher.socket, cmd.launcher.args, o, input).catch((e: unknown) => {
      throw new ChildFailed(e instanceof LauncherFailed ? e.exitCode : null);
    });
  }
  return execWithInput(cmd.cmd, cmd.args, { env: cmd.env, ...o }, input);
}

export function helperCall(mode: { helper: string; socket: string | null }, args: string[], input?: string, maxBuffer = 512 * 1024): Promise<string> {
  return helperExec(mode, args, { maxBuffer, timeout: 20_000 }, input).catch(() => {
    throw new ExtError('not_found');
  });
}

/**
 * 8.3.0: opens or closes the home network for the person's cockpit sessions on the server (the root helper keeps the
 * wish and the port filter lets it through). Answers whether it is open now, or null where sessions are not isolated
 * (no Linux helper: then the switch has nothing to do). Fails with ChildFailed when the helper refuses or is too old.
 */
export async function setHomeNetwork(mode: LaunchMode, userId: string, on: boolean): Promise<boolean | null> {
  if (mode.kind !== 'linux') return null;
  const out = await helperExec(mode, ['lan-sync', osUserFor(userId), on ? 'an' : 'aus'], { maxBuffer: 4096, timeout: 20_000 });
  return out.trim() === 'an';
}

/** 7.6.0: the person's project folders on the server (`~/arbeit/<Projekt>`). */
export async function serverProjects(mode: LaunchMode, userId: string): Promise<string[]> {
  if (mode.kind === 'off') throw new ExtError('unavailable', mode.reason);
  if (mode.kind === 'linux') {
    const out = await helperCall(mode, ['proj-ls', osUserFor(userId)]).catch(() => '');
    return out.split('\n').filter(projectNameOk).sort((a, b) => a.localeCompare(b, 'de')).slice(0, 500);
  }
  return projectList(await workFolder(await unisolatedHome(mode, userId)));
}

/** The person's agent folder (`~/.claude/{skills,commands,agents}`), for `agent:config`. */
export function agentGate(mode: () => LaunchMode) {
  const kindOk = (k: string): void => {
    if (!(AGENT_KINDS as readonly string[]).includes(k)) throw new ExtError('bad_request');
  };
  return {
    async list(userId: string, kind: string): Promise<string[]> {
      kindOk(kind);
      const m = mode();
      if (m.kind === 'off') throw new ExtError('unavailable', m.reason);
      if (m.kind === 'linux') return (await helperCall(m, ['agent-ls', osUserFor(userId), kind]).catch(() => '')).split('\n').filter((x) => x !== '').sort();
      const dir = join(await unisolatedHome(m, userId), '.claude', kind);
      return (await readdir(dir).catch(() => [] as string[])).sort();
    },
    async read(userId: string, kind: string, name: string): Promise<string> {
      kindOk(kind);
      const m = mode();
      if (m.kind === 'off') throw new ExtError('unavailable', m.reason);
      if (m.kind === 'linux') return helperCall(m, ['agent-get', osUserFor(userId), kind, name]);
      const file = join(await unisolatedHome(m, userId), '.claude', kind, name, ...(kind === 'skills' ? ['SKILL.md'] : []));
      return (await readFile(file, 'utf8').catch(() => {
        throw new ExtError('not_found');
      })).slice(0, 256 * 1024);
    },
    /** `createOnly` (7.1): never over a file that is there, e.g. the person's own skill of the same name ('conflict'). */
    async write(userId: string, kind: string, name: string, content: string, createOnly = false): Promise<void> {
      kindOk(kind);
      const m = mode();
      if (m.kind === 'off') throw new ExtError('unavailable', m.reason);
      if (m.kind === 'linux') {
        await helperCall(m, [createOnly ? 'agent-new' : 'agent-put', osUserFor(userId), kind, name], content).catch((e: unknown) => {
          throw createOnly ? new ExtError('conflict', 'exists') : e;
        });
        return;
      }
      const dir = join(await unisolatedHome(m, userId), '.claude', kind, ...(kind === 'skills' ? [name] : []));
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, kind === 'skills' ? 'SKILL.md' : name), content, { mode: 0o600, flag: createOnly ? 'wx' : 'w' }).catch((e: unknown) => {
        throw (e as { code?: string }).code === 'EEXIST' ? new ExtError('conflict', 'exists') : e;
      });
    },
    /** 7.1: where the person's MCP configuration for Claude Code lies (`~/.claude/backsaide-mcp.json`). */
    async mcpPath(userId: string): Promise<string> {
      const m = mode();
      if (m.kind === 'off') throw new ExtError('unavailable', m.reason);
      if (m.kind === 'linux') return `/home/${osUserFor(userId)}/.claude/${AGENT_MCP_FILE}`;
      return join(await unisolatedHome(m, userId), '.claude', AGENT_MCP_FILE);
    },
    /** 7.1: writes the person's MCP configuration (only the person can read it). */
    async putMcp(userId: string, content: string): Promise<void> {
      const m = mode();
      if (m.kind === 'off') throw new ExtError('unavailable', m.reason);
      if (m.kind === 'linux') {
        await helperCall(m, ['mcp-put', osUserFor(userId)], content);
        return;
      }
      await writeFile(join(await unisolatedHome(m, userId), '.claude', AGENT_MCP_FILE), content, { mode: 0o600 });
    },
  };
}
