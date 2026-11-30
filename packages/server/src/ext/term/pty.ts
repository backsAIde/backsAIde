import { execFile, spawn } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

/**
 * A terminal process for one session (6.9). Three ways, best first:
 *  1. `node-pty`, if the admin installed it next to the server (native module, not part of the package): only from
 *     `<install dir>/node_modules/node-pty` or `BSA_NODE_PTY_DIR` inside the install dir, never from the working folder
 *     (review 6.9c: in the mode without isolation a session could write a native module there);
 *  2. on Linux `script` from util-linux (always there on Debian) gives the process a real terminal;
 *  3. plain pipes (no terminal: programs that need one behave differently). Used by the tests and as last resort.
 */

export interface Pty {
  readonly pid: number;
  /** 7.3: 'rechner' runs on the person's own computer (rechner-hub.ts). 8.2: 'launcher' through the root launcher (launcher.ts). */
  readonly backend: 'node-pty' | 'script' | 'pipe' | 'rechner' | 'launcher';
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(cb: (data: string) => void): void;
  /** 8.4.0: error output on its own (chat sessions: never mixed into the JSON lines). Without it, onData has both. */
  onErr?(cb: (data: string) => void): void;
  onExit(cb: (code: number | null) => void): void;
}

export interface PtyOptions {
  env: Record<string, string>;
  cwd: string;
  cols: number;
  rows: number;
  /** Force a backend (tests). */
  backend?: 'node-pty' | 'script' | 'pipe';
}

interface NodePtyProcess {
  pid: number;
  write(d: string): void;
  resize(c: number, r: number): void;
  kill(): void;
  onData(cb: (d: string) => void): unknown;
  onExit(cb: (e: { exitCode: number }) => void): unknown;
}
interface NodePtyModule {
  spawn(file: string, args: string[], opts: { name: string; cols: number; rows: number; cwd: string; env: Record<string, string> }): NodePtyProcess;
}

let nodePty: NodePtyModule | null | undefined;

/** The folder of the running server program (the single-file bundle, or this source file in development). */
export function serverInstallDir(): string {
  return typeof __filename === 'string' ? dirname(__filename) : dirname(fileURLToPath(import.meta.url));
}

/**
 * The absolute path node-pty may be loaded from, or null. `BSA_NODE_PTY_DIR` (a folder holding
 * `node_modules/node-pty`) counts only when it is absolute and inside the install dir; the working folder never counts.
 */
export function nodePtyPath(installDir: string, envDir: string | undefined): string | null {
  const base = resolve(installDir);
  if (envDir !== undefined && envDir !== '' && !isAbsolute(envDir)) return null;
  const dir = envDir !== undefined && envDir !== '' ? resolve(envDir) : base;
  const target = join(dir, 'node_modules', 'node-pty');
  const rel = relative(base, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
  return target;
}

function loadNodePty(): NodePtyModule | null {
  if (nodePty !== undefined) return nodePty;
  nodePty = null;
  const path = nodePtyPath(serverInstallDir(), process.env.BSA_NODE_PTY_DIR);
  if (path === null) return nodePty;
  try {
    // An absolute path: no search through parent folders or the working folder.
    nodePty = createRequire(join(serverInstallDir(), 'noop.js'))(path) as NodePtyModule;
  } catch {
    /* not installed there */
  }
  return nodePty;
}

/**
 * 7.1: resizes the terminal `script` made for its child: finds the child (`/proc/<pid>/task/<pid>/children`), the
 * terminal on its standard input (`/proc/<child>/fd/0`, a /dev/pts entry) and sets the size there with stty. Silently
 * nothing when any step fails (no /proc).
 *
 * Pi test 21.11.2026 (evening): a fresh Claude Code stayed at 100 x 30. The size came while the child was not there
 * yet and was dropped, and a program behind sudo and systemd-run reads the size once at its start and then follows
 * changes only. So the last wanted size is kept and set as soon as the child is there (retries), and during the
 * first seconds it is set twice (one column less, then right: always a change) and once more after 2 and 5 s.
 */
export function scriptResizer(scriptPid: number, o: { retryMs?: number; tries?: number; settleMs?: number[] } = {}): (cols: number, rows: number) => void {
  let tty: string | null = null;
  let want: { c: number; r: number } | null = null;
  let waiting: NodeJS.Timeout | null = null;
  let left = o.tries ?? 40;
  const born = Date.now();
  const find = (): string | null => {
    if (tty) return tty;
    try {
      const kids = readFileSync(`/proc/${scriptPid}/task/${scriptPid}/children`, 'utf8').trim().split(/\s+/).filter((x) => /^\d+$/.test(x));
      for (const k of kids) {
        // The child is sudo (set-user-id root) under Linux isolation: its fd folder is closed to the server, its stat
        // line is not (Pi test 21.11.2026: the size never reached Claude Code).
        let t: string | null = null;
        try {
          t = readlinkSync(`/proc/${k}/fd/0`);
        } catch {
          t = ptsOfStat(readFileSync(`/proc/${k}/stat`, 'utf8'));
        }
        if (t && /^\/dev\/pts\/\d+$/.test(t)) return (tty = t);
      }
    } catch {
      // not there (yet)
    }
    return null;
  };
  const stty = (t: string, c: number, r: number, then?: () => void): void => {
    execFile('/usr/bin/stty', ['-F', t, 'cols', String(c), 'rows', String(r)], { timeout: 3000 }, () => then?.());
  };
  const apply = (): void => {
    if (!want) return;
    const t = find();
    if (!t) {
      if (!waiting && left > 0) {
        left--;
        waiting = setTimeout(() => {
          waiting = null;
          apply();
        }, o.retryMs ?? 300);
        waiting.unref();
      }
      return;
    }
    const { c, r } = want;
    if (Date.now() - born < 10_000) stty(t, Math.max(20, c - 1), r, () => stty(t, c, r));
    else stty(t, c, r);
  };
  for (const ms of o.settleMs ?? [2000, 5000]) setTimeout(apply, ms).unref();
  return (cols, rows) => {
    want = { c: Math.max(20, Math.min(400, Math.round(cols))), r: Math.max(5, Math.min(200, Math.round(rows))) };
    apply();
  };
}

/**
 * 7.1: the pseudo terminal of a process from its `/proc/<pid>/stat` line (field 7, tty_nr), or null. Pseudo terminal
 * slaves have the majors 136 to 143.
 */
export function ptsOfStat(stat: string): string | null {
  const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  const nr = Number(rest[4]);
  if (!Number.isInteger(nr) || nr <= 0) return null;
  const major = (nr >> 8) & 0xfff;
  const minor = (nr & 0xff) | ((nr >> 12) & 0xfff00);
  return major >= 136 && major <= 143 ? `/dev/pts/${(major - 136) * 256 + minor}` : null;
}

/** Quotes one argument for /bin/sh (single quotes, nothing expands). */
export function shQuote(a: string): string {
  return `'${a.replace(/'/g, `'\\''`)}'`;
}

/**
 * 7.1 (Pi test 21.11.2026): the shell line `script` runs. It sets the terminal size before the program starts: the
 * first size change after the start came before sudo listened for it and was lost, so Claude Code saw 0x0 and drew the
 * login link cut off. Programs started later in the chain (sudo, systemd-run) copy the size at their start.
 */
export function scriptLine(cmd: string, args: string[], cols: number, rows: number): string {
  const c = Math.max(20, Math.min(400, Math.round(cols) || 80));
  const r = Math.max(5, Math.min(200, Math.round(rows) || 24));
  return `/usr/bin/stty cols ${c} rows ${r} 2>/dev/null; exec ${[cmd, ...args].map(shQuote).join(' ')}`;
}

/**
 * 8.4.0: a program with plain pipes and no terminal (chat sessions: Claude Code with stream-json): standard output and
 * error output apart, decoded as UTF-8 across chunk borders. Ending it closes its input first (Claude Code then ends a
 * waiting question cleanly), SIGTERM after 2 s, SIGKILL 2 s later. The exit is reported after all output was read.
 */
export function openPipe(cmd: string, args: string[], o: { env: Record<string, string>; cwd: string }): Pty {
  const child = spawn(cmd, args, { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
  child.stdin.on('error', () => undefined);
  const out = new StringDecoder('utf8');
  const err = new StringDecoder('utf8');
  let ended = false;
  return {
    pid: child.pid ?? -1,
    backend: 'pipe',
    write: (d) => {
      if (child.stdin.writable) child.stdin.write(d);
    },
    resize: () => undefined,
    kill: () => {
      if (ended) return;
      ended = true;
      child.stdin.end();
      setTimeout(() => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 2000).unref();
      }, 2000).unref();
    },
    onData: (cb) => void child.stdout.on('data', (b: Buffer) => cb(out.write(b))),
    onErr: (cb) => void child.stderr.on('data', (b: Buffer) => cb(err.write(b))),
    onExit: (cb) => {
      let done = false;
      const once = (code: number | null): void => {
        if (done) return;
        done = true;
        cb(code);
      };
      child.on('close', (code) => once(code));
      child.on('error', () => once(null));
    },
  };
}

export function openPty(cmd: string, args: string[], o: PtyOptions): Pty {
  const want = o.backend ?? (loadNodePty() ? 'node-pty' : process.platform === 'linux' ? 'script' : 'pipe');
  if (want === 'node-pty') {
    const m = loadNodePty();
    if (m) {
      const p = m.spawn(cmd, args, { name: 'xterm-256color', cols: o.cols, rows: o.rows, cwd: o.cwd, env: o.env });
      // 7.4.1 (crash on Windows, 22.11.2026): node-pty's ConPTY input socket has no error listener, so input
      // arriving after the program ended threw "write EAGAIN" and took the whole Rechner-Agent down. The listener on
      // the terminal itself makes node-pty's own output-socket handler stop re-throwing (it checks for < 2 listeners).
      const raw = p as unknown as { on?: (e: string, cb: () => void) => void; _agent?: { inSocket?: { on?: (e: string, cb: () => void) => void } } };
      raw.on?.('error', () => undefined);
      raw._agent?.inSocket?.on?.('error', () => undefined);
      // Synchronous throws after the end ("Cannot resize a pty that has already exited"): nothing left to deliver.
      const quiet = (f: () => void): void => {
        try {
          f();
        } catch {
          // the program is gone
        }
      };
      return {
        pid: p.pid,
        backend: 'node-pty',
        write: (d) => quiet(() => p.write(d)),
        resize: (c, r) => quiet(() => p.resize(c, r)),
        kill: () => quiet(() => p.kill()),
        onData: (cb) => void p.onData(cb),
        onExit: (cb) => void p.onExit((e) => cb(e.exitCode)),
      };
    }
  }
  const viaScript = want === 'script' && process.platform === 'linux';
  const child = viaScript
    ? spawn('/usr/bin/script', ['-qfec', scriptLine(cmd, args, o.cols, o.rows), '/dev/null'], { cwd: o.cwd, env: { ...o.env, COLUMNS: String(o.cols), LINES: String(o.rows) }, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn(cmd, args, { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  child.stdin.on('error', () => undefined);
  // 7.1 (Pi test 21.11.2026): `script` keeps its terminal at the size it started with, so Claude Code drew for the wrong
  // width. The size is set on the terminal of script's child with stty; the program there gets SIGWINCH and draws
  // again (sudo and systemd-run pass the size on to the person's sandbox).
  const resize = viaScript && child.pid ? scriptResizer(child.pid) : () => undefined;
  if (viaScript) setTimeout(() => resize(o.cols, o.rows), 150).unref();
  return {
    pid: child.pid ?? -1,
    backend: viaScript ? 'script' : 'pipe',
    write: (d) => {
      if (child.stdin.writable) child.stdin.write(d);
    },
    resize,
    kill: () => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 2000).unref();
    },
    onData: (cb) => {
      child.stdout.on('data', (b: Buffer) => cb(b.toString('utf8')));
      child.stderr.on('data', (b: Buffer) => cb(b.toString('utf8')));
    },
    onExit: (cb) => {
      child.on('exit', (code) => cb(code));
      child.on('error', () => cb(null));
    },
  };
}
