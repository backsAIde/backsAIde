'use strict';
// backsAIde 8.2: the terminal launcher (security review 8.2, finding D1). Install as root:root 0644 at
// /usr/local/libexec/backsaide-term-launcher.cjs; started by systemd (backsaide-term-launcher.service) on the first
// connection to /run/backsaide-term/launcher.sock (backsaide-term-launcher.socket: root:backsaide 0660).
//
// Before 8.2 the server ran the checking helper through sudo, so its own service needed NoNewPrivileges=false and the
// capabilities to switch users. Now the server stays fully hardened and asks this root service instead. It does exactly
// what the sudo rule allowed and nothing more: it starts /usr/local/libexec/backsaide-term with the arguments the server
// sends, with a fixed minimal environment; the helper checks every argument itself as before. Only builtin modules,
// nothing is loaded from anywhere else.
//
// Protocol (both ways): frames of [type: 1 byte][length: 4 bytes, big endian][payload].
//   server -> launcher: 0x01 start {"args":[...],"pty":{"cols":n,"rows":n}|null} (exactly once, first)
//                       0x02 input bytes, 0x03 end of input, 0x04 resize {"cols":n,"rows":n}, 0x05 stop {"hard":bool}
//   launcher -> server: 0x11 output, 0x12 error output, 0x13 exit {"code":n|null,"signal":s|null}, 0x14 refused {"error":s}
// A closed connection stops the helper (SIGTERM, after 2 s SIGKILL), like sudo did when the server went away.
//
// Arguments (tests only): --listen <path> instead of the socket from systemd, --helper-json <["cmd","arg",...]>.

const net = require('node:net');
const { spawn, execFile } = require('node:child_process');
const { readFileSync, readlinkSync } = require('node:fs');

const HELPER = '/usr/local/libexec/backsaide-term';
const MODES = new Set(['check', 'term', 'run', 'run-pty', 'run-pty-in', 'run-in', 'proj-ls', 'agent-ls', 'agent-get', 'agent-put', 'agent-new', 'mcp-put', 'file-put', 'check-net', 'agent-log', 'lan-sync']);
const MAX_FRAME = 1024 * 1024;
const MAX_START = 256 * 1024;
const MAX_ARGS = 300;
const MAX_ARG = 8192;
const ENV = { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', LANG: 'C.UTF-8' };

function frame(type, payload) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const head = Buffer.alloc(5);
  head[0] = type;
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
}

/** Checks the start request; answers [args, pty] or throws with a short reason. */
function parseStart(buf) {
  if (buf.length > MAX_START) throw new Error('too_big');
  let req;
  try {
    req = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new Error('bad_json');
  }
  if (!req || typeof req !== 'object' || !Array.isArray(req.args)) throw new Error('bad_args');
  const args = req.args;
  if (args.length < 1 || args.length > MAX_ARGS) throw new Error('bad_args');
  for (const a of args) if (typeof a !== 'string' || a.length > MAX_ARG || a.includes('\0')) throw new Error('bad_args');
  if (!MODES.has(args[0])) throw new Error('bad_mode');
  let pty = null;
  if (req.pty !== null && req.pty !== undefined) {
    const { cols, rows } = req.pty;
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 20 || cols > 400 || rows < 5 || rows > 200) throw new Error('bad_size');
    pty = { cols, rows };
  }
  return [args, pty];
}

/** Quotes one argument for /bin/sh (single quotes, nothing expands). */
function shQuote(a) {
  return `'${a.replace(/'/g, `'\\''`)}'`;
}

/**
 * The terminal `script` made for the helper: found on the child's standard input. The launcher runs as root, so the
 * fd folder is readable. Same way as the server did before 8.2 (pty.ts scriptResizer), including the second setting
 * during the first seconds (a program behind systemd-run reads the size once at its start, then follows changes only).
 */
function resizer(scriptPid) {
  let tty = null;
  let want = null;
  let waiting = null;
  let left = 40;
  const born = Date.now();
  const find = () => {
    if (tty) return tty;
    try {
      const kids = readFileSync(`/proc/${scriptPid}/task/${scriptPid}/children`, 'utf8').trim().split(/\s+/).filter((x) => /^\d+$/.test(x));
      for (const k of kids) {
        let t = null;
        try {
          t = readlinkSync(`/proc/${k}/fd/0`);
        } catch {
          t = null;
        }
        if (t && /^\/dev\/pts\/\d+$/.test(t)) return (tty = t);
      }
    } catch {
      // not there (yet)
    }
    return null;
  };
  const stty = (t, c, r, then) => {
    execFile('/usr/bin/stty', ['-F', t, 'cols', String(c), 'rows', String(r)], { timeout: 3000, env: ENV }, () => then && then());
  };
  const apply = () => {
    if (!want) return;
    const t = find();
    if (!t) {
      if (!waiting && left > 0) {
        left--;
        waiting = setTimeout(() => {
          waiting = null;
          apply();
        }, 300);
        waiting.unref();
      }
      return;
    }
    const { c, r } = want;
    if (Date.now() - born < 10000) stty(t, Math.max(20, c - 1), r, () => stty(t, c, r));
    else stty(t, c, r);
  };
  for (const ms of [2000, 5000]) setTimeout(apply, ms).unref();
  return (cols, rows) => {
    want = { c: cols, r: rows };
    apply();
  };
}

function serve(conn, helper) {
  let buf = Buffer.alloc(0);
  let child = null;
  let resize = () => undefined;
  let ended = false;
  let hard = null;
  const send = (type, payload) => {
    if (!conn.destroyed) conn.write(frame(type, payload));
  };
  const refuse = (error) => {
    send(0x14, { error });
    conn.end();
    ended = true;
  };
  const stop = (force) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.kill(force ? 'SIGKILL' : 'SIGTERM');
    if (!force && !hard) {
      hard = setTimeout(() => child.kill('SIGKILL'), 2000);
      hard.unref();
    }
  };
  const start = (payload) => {
    let args;
    let pty;
    try {
      [args, pty] = parseStart(payload);
    } catch (e) {
      refuse(e.message);
      return;
    }
    const cmd = helper[0];
    const pre = helper.slice(1);
    if (pty) {
      // A real terminal for the helper (systemd-run --pty takes its size from it): script from util-linux, with the
      // size set before the helper starts.
      const line = `/usr/bin/stty cols ${pty.cols} rows ${pty.rows} 2>/dev/null; exec ${[cmd, ...pre, ...args].map(shQuote).join(' ')}`;
      child = spawn('/usr/bin/script', ['-qfec', line, '/dev/null'], { cwd: '/', env: { ...ENV, TERM: 'xterm-256color', COLUMNS: String(pty.cols), LINES: String(pty.rows) }, stdio: ['pipe', 'pipe', 'pipe'] });
      if (child.pid) {
        resize = resizer(child.pid);
        setTimeout(() => resize(pty.cols, pty.rows), 150).unref();
      }
    } else {
      child = spawn(cmd, [...pre, ...args], { cwd: '/', env: ENV, stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true });
    }
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (b) => send(0x11, b));
    child.stderr.on('data', (b) => send(0x12, b));
    let reported = false;
    const exit = (code, signal) => {
      if (reported) return;
      reported = true;
      if (hard) clearTimeout(hard);
      send(0x13, { code, signal });
      conn.end();
    };
    child.on('error', () => exit(null, null));
    // 'close': all output is read before the exit is reported.
    child.on('close', (code, signal) => exit(code, signal));
  };
  conn.on('data', (chunk) => {
    if (ended) return;
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 5) {
      const type = buf[0];
      const len = buf.readUInt32BE(1);
      if (len > MAX_FRAME) return refuse('too_big');
      if (buf.length < 5 + len) break;
      const payload = buf.subarray(5, 5 + len);
      buf = buf.subarray(5 + len);
      if (!child) {
        if (type !== 0x01) return refuse('no_start');
        start(payload);
        if (ended) return;
        continue;
      }
      if (type === 0x02) {
        if (child.stdin.writable) child.stdin.write(payload);
      } else if (type === 0x03) {
        child.stdin.end();
      } else if (type === 0x04) {
        try {
          const { cols, rows } = JSON.parse(payload.toString('utf8'));
          if (Number.isInteger(cols) && Number.isInteger(rows)) resize(Math.max(20, Math.min(400, cols)), Math.max(5, Math.min(200, rows)));
        } catch {
          // ignored
        }
      } else if (type === 0x05) {
        let force = false;
        try {
          force = JSON.parse(payload.toString('utf8')).hard === true;
        } catch {
          // a plain stop
        }
        stop(force);
      } else {
        return refuse('bad_frame');
      }
    }
  });
  conn.on('error', () => undefined);
  conn.on('close', () => stop(false));
}

function main(argv) {
  let listen = null;
  let helper = [HELPER];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--listen') listen = argv[++i];
    else if (argv[i] === '--helper-json') helper = JSON.parse(argv[++i]);
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  const server = net.createServer({ allowHalfOpen: false }, (conn) => serve(conn, helper));
  server.on('error', (e) => {
    process.stderr.write(`backsaide-term-launcher: ${e.message}\n`);
    process.exit(1);
  });
  if (listen) server.listen(listen, () => process.stdout.write('listening\n'));
  else if (process.env.LISTEN_FDS === '1' && process.env.LISTEN_PID === String(process.pid)) server.listen({ fd: 3 });
  else {
    process.stderr.write('backsaide-term-launcher: no socket from systemd (backsaide-term-launcher.socket)\n');
    process.exit(1);
  }
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { parseStart, frame };
