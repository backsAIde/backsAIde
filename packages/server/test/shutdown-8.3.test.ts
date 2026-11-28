import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 8.3.0: the server ends on SIGTERM although a connection is still busy. On the Pi a live stream (/v2/events) kept
 * server.close() waiting until systemd killed the process after 90 s. Here a connection that sent only half a request
 * (busy, never idle) stands in for it. Needs the built program and POSIX signals (skipped on Windows).
 */

const root = fileURLToPath(new URL('../../../', import.meta.url));
const program = join(root, 'dist', 'backsaide-server.cjs');
const skip = process.platform === 'win32' ? 'POSIX signals' : existsSync(program) ? false : 'dist/backsaide-server.cjs not built';

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => (typeof a === 'object' && a ? res(a.port) : rej(new Error('no port'))));
    });
  });
}

test('SIGTERM ends the server within seconds although a connection is still open', { skip, timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-stop-'));
  const port = await freePort();
  const proc = spawn(process.execPath, [program, 'serve'], { env: { ...process.env, BSA_DATA: dir, BSA_PORT: String(port), BSA_HOST: '127.0.0.1', BSA_UPDATE_CHECK: 'off', BSA_AGENT_PORT: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout.on('data', (d: Buffer) => (log += d.toString()));
  proc.stderr.on('data', (d: Buffer) => (log += d.toString()));
  const ended = new Promise<number | null>((res) => proc.on('exit', (code) => res(code)));
  for (let i = 0; !log.includes('listening on'); i++) {
    if (i > 300) throw new Error(`server did not start:\n${log}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  // Half a request: the server waits for the rest, the connection counts as busy.
  const sock = connect(port, '127.0.0.1');
  await new Promise<void>((r) => sock.on('connect', () => r()));
  sock.on('error', () => undefined);
  sock.write('GET /v2/health HTTP/1.1\r\nHost: x\r\n');
  await new Promise((r) => setTimeout(r, 300));
  const t0 = Date.now();
  proc.kill('SIGTERM');
  const code = await ended;
  const took = Date.now() - t0;
  sock.destroy();
  assert.equal(code, 0, log);
  assert.ok(took < 10_000, `took ${took} ms`);
});
