import { connect, type Socket } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import type { Pty } from './pty.js';

/**
 * 8.2 (security review 8.2, finding D1): the server's side of the root launcher (deploy/linux/backsaide-term-launcher.cjs,
 * socket /run/backsaide-term/launcher.sock, root:backsaide 0660). The server's service keeps NoNewPrivileges and no
 * capability to switch users; instead of `sudo backsaide-term ...` it sends the helper's arguments to the launcher,
 * which starts exactly the helper with them (the helper checks them as before).
 *
 * Frames both ways: [type: 1 byte][length: 4 bytes, big endian][payload].
 */

export const LAUNCHER_SOCKET = '/run/backsaide-term/launcher.sock';

const T_START = 0x01;
const T_INPUT = 0x02;
const T_END = 0x03;
const T_RESIZE = 0x04;
const T_STOP = 0x05;
const T_OUT = 0x11;
const T_ERR = 0x12;
const T_EXIT = 0x13;
const T_REFUSED = 0x14;
const MAX_FRAME = 1024 * 1024;
const INPUT_CHUNK = 512 * 1024;

export function frame(type: number, payload: Buffer | string | object): Buffer {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const head = Buffer.alloc(5);
  head[0] = type;
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
}

export interface LauncherChild {
  write(data: Buffer | string): void;
  end(): void;
  resize(cols: number, rows: number): void;
  /** SIGTERM (the launcher sends SIGKILL after 2 s), or at once SIGKILL with `hard`. */
  stop(hard?: boolean): void;
  onOut(cb: (b: Buffer) => void): void;
  onErr(cb: (b: Buffer) => void): void;
  /** Exactly once: the helper's exit code (null: killed, refused or the launcher was not reachable). */
  onExit(cb: (code: number | null, refused: string | null) => void): void;
}

/** Starts the helper with `args` through the launcher; `pty` gives it a terminal of that size. */
export function launcherSpawn(socket: string, args: readonly string[], pty: { cols: number; rows: number } | null = null): LauncherChild {
  const conn: Socket = connect(socket);
  const out: ((b: Buffer) => void)[] = [];
  const err: ((b: Buffer) => void)[] = [];
  const exits: ((code: number | null, refused: string | null) => void)[] = [];
  let result: { code: number | null; refused: string | null } | null = null;
  let buf: Buffer = Buffer.alloc(0);
  const finish = (code: number | null, refused: string | null): void => {
    if (result) return;
    result = { code, refused };
    for (const cb of exits) cb(code, refused);
    conn.destroy();
  };
  const send = (b: Buffer): void => {
    if (!conn.destroyed && conn.writable) conn.write(b);
  };
  send(frame(T_START, { args, pty }));
  conn.on('data', (chunk: Buffer) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 5) {
      const type = buf[0];
      const len = buf.readUInt32BE(1);
      if (len > MAX_FRAME) return finish(null, 'bad_frame');
      if (buf.length < 5 + len) break;
      const body = buf.subarray(5, 5 + len);
      buf = buf.subarray(5 + len);
      if (type === T_OUT) for (const cb of out) cb(body);
      else if (type === T_ERR) for (const cb of err) cb(body);
      else if (type === T_EXIT) {
        let code: number | null = null;
        try {
          const v = (JSON.parse(body.toString('utf8')) as { code?: unknown }).code;
          code = typeof v === 'number' ? v : null;
        } catch {
          // no code
        }
        return finish(code, null);
      } else if (type === T_REFUSED) {
        let why = 'refused';
        try {
          const v = (JSON.parse(body.toString('utf8')) as { error?: unknown }).error;
          if (typeof v === 'string') why = v.slice(0, 40);
        } catch {
          // plain refusal
        }
        return finish(null, why);
      }
    }
  });
  conn.on('error', () => finish(null, 'unreachable'));
  conn.on('close', () => finish(null, null));
  return {
    write: (data) => {
      const b = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
      for (let i = 0; i < b.length; i += INPUT_CHUNK) send(frame(T_INPUT, b.subarray(i, i + INPUT_CHUNK)));
    },
    end: () => send(frame(T_END, Buffer.alloc(0))),
    resize: (cols, rows) => send(frame(T_RESIZE, { cols: Math.round(cols), rows: Math.round(rows) })),
    stop: (hard = false) => {
      send(frame(T_STOP, { hard }));
      // Should the launcher not answer, the closed connection makes it stop the helper anyway.
      setTimeout(() => conn.destroy(), 3000).unref();
    },
    onOut: (cb) => void out.push(cb),
    onErr: (cb) => void err.push(cb),
    onExit: (cb) => {
      if (result) cb(result.code, result.refused);
      else exits.push(cb);
    },
  };
}

/** A terminal session through the launcher (the launcher gives the helper a terminal with `script`). */
export function launcherPty(socket: string, args: readonly string[], cols: number, rows: number): Pty {
  const c = launcherSpawn(socket, args, { cols, rows });
  return {
    pid: -1,
    backend: 'launcher',
    write: (d) => c.write(d),
    resize: (cl, r) => c.resize(cl, r),
    kill: () => c.stop(false),
    onData: (cb) => {
      c.onOut((b) => cb(b.toString('utf8')));
      c.onErr((b) => cb(b.toString('utf8')));
    },
    onExit: (cb) => c.onExit((code) => cb(code)),
  };
}

/**
 * 8.4.0: a chat session through the launcher: plain pipes (no terminal), standard output and error output apart, UTF-8
 * decoded across frame borders. Ending it closes the input first, then the launcher stops the helper after 2 s. A
 * launcher that does not know the mode (`bad_mode`: installed before 8.4.0) counts as the helper's usage error (64).
 */
export function launcherPipe(socket: string, args: readonly string[]): Pty {
  const c = launcherSpawn(socket, args, null);
  const out = new StringDecoder('utf8');
  const err = new StringDecoder('utf8');
  let ended = false;
  return {
    pid: -1,
    backend: 'launcher',
    write: (d) => c.write(d),
    resize: () => undefined,
    kill: () => {
      if (ended) return;
      ended = true;
      c.end();
      setTimeout(() => c.stop(false), 2000).unref();
    },
    onData: (cb) => c.onOut((b) => cb(out.write(b))),
    onErr: (cb) => c.onErr((b) => cb(err.write(b))),
    onExit: (cb) => c.onExit((code, refused) => cb(refused === 'bad_mode' ? 64 : code)),
  };
}

/** How a helper call through the launcher failed: its exit code (null: killed, refused or not reachable). */
export class LauncherFailed extends Error {
  constructor(readonly exitCode: number | null) {
    super('launcher call failed');
  }
}

/** Runs the helper to its end with `input` on its standard input and answers its standard output. */
export function launcherExec(socket: string, args: readonly string[], o: { maxBuffer: number; timeout: number }, input?: string | Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const c = launcherSpawn(socket, args);
    const parts: Buffer[] = [];
    let size = 0;
    let over = false;
    const timer = setTimeout(() => {
      over = true;
      c.stop(true);
    }, o.timeout);
    c.onOut((b) => {
      size += b.length;
      if (size > o.maxBuffer) {
        over = true;
        c.stop(true);
        return;
      }
      parts.push(b);
    });
    c.onExit((code) => {
      clearTimeout(timer);
      if (over || code !== 0) reject(new LauncherFailed(over ? null : code));
      else resolve(Buffer.concat(parts).toString('utf8'));
    });
    if (input !== undefined) c.write(input);
    c.end();
  });
}
