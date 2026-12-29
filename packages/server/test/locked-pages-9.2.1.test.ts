import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * 9.2.1: a restarted server is locked until an admin signs in. In 9.2.0 it answered every page with 500 then, the
 * sign-in page too, so nobody could unlock it in the browser. The real program is started twice here, because the
 * fault sat in the wiring of cli.ts and no test of the single parts could see it.
 */

const root = fileURLToPath(new URL('../../../', import.meta.url));
const register = pathToFileURL(join(root, 'scripts', 'test-register.mjs')).href;
const program = join(root, 'packages', 'server', 'src', 'main.ts');

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const a = s.address();
  await new Promise((r) => s.close(r));
  if (a === null || typeof a === 'string') throw new Error('no port');
  return a.port;
}

interface Running {
  base: string;
  log: () => string;
  stop: () => Promise<void>;
}

async function start(dir: string, extra: Record<string, string> = {}): Promise<Running> {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let log = '';
  const proc: ChildProcess = spawn(process.execPath, ['--import', register, program, 'serve'], {
    cwd: root,
    env: { ...process.env, BSA_DATA: dir, BSA_PORT: String(port), BSA_HOST: '127.0.0.1', BSA_UPDATE_CHECK: '0', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout?.on('data', (d: Buffer) => (log += d.toString()));
  proc.stderr?.on('data', (d: Buffer) => (log += d.toString()));
  const stop = async (): Promise<void> => {
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    const gone = new Promise((r) => proc.once('exit', r));
    proc.kill();
    await gone;
  };
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${base}/v2/health`)).ok) break;
    } catch {
      /* not yet */
    }
    if (i > 600 || proc.exitCode !== null) {
      await stop();
      throw new Error(`server did not start:\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, log: () => log, stop };
}

const locked = async (base: string): Promise<unknown> => ((await (await fetch(`${base}/v2/health`)).json()) as { locked?: unknown }).locked;

test('a restarted, locked server serves the sign-in page and is unlocked through it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-locked-'));
  const key = randomBytes(32).toString('base64url');
  const keyFile = join(dir, 'preset.txt');
  const data = join(dir, 'data');
  let s: Running | undefined;
  try {
    await writeFile(keyFile, key);
    s = await start(data, { BSA_PRESET_TOKEN_FILE: keyFile });
    assert.equal(await locked(s.base), false, 'the first start is open');
    const open = await (await fetch(`${s.base}/`)).text();
    await s.stop();
    // A video an admin uploaded: what lies in the data folder is not handed out while the server is locked.
    await mkdir(join(data, 'hilfe'), { recursive: true });
    await writeFile(join(data, 'hilfe', 'notizen.mp4'), 'uploaded by the admin');

    s = await start(data);
    assert.equal(await locked(s.base), true, 'locked after the restart');
    const { base } = s;
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') ?? '', /^text\/html/);
    assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.equal(await page.text(), open, 'the same static page as on an open server');
    for (const path of ['/manifest.webmanifest', '/bewerben', '/einladung']) assert.equal((await fetch(base + path)).status, 200, path);
    assert.equal((await fetch(`${base}/nope.txt`)).status, 404);
    assert.notEqual(await (await fetch(`${base}/hilfe/notizen.mp4`)).text(), 'uploaded by the admin');
    assert.equal((await fetch(`${base}/v3/me`)).status, 401, 'no data without a key');
    // The list of help videos (asked for by /bewerben) says "locked"; no public address fails with an internal error.
    const list = await fetch(`${base}/v3/hilfe`);
    assert.equal(list.status, 503);
    assert.deepEqual(await list.json(), { error: 'server_locked' });
    for (const path of ['/v2/health', '/v2/operator', '/v2/ausweis', '/v2/legal/impressum', '/v2/tls/cert.pem', '/v3/apply', '/v3/status', '/v3/status/x', `/v2/link/${'x'.repeat(43)}`]) {
      assert.notEqual((await fetch(base + path)).status, 500, path);
    }

    const login = (token: string): Promise<Response> => fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ token }) });
    assert.equal((await login(randomBytes(32).toString('base64url'))).status, 401);
    assert.equal(await locked(base), true, 'a wrong key does not unlock');
    assert.equal((await login(key)).status, 200);
    assert.equal(await locked(base), false, 'the sign-in of the page unlocks');
    assert.equal((await fetch(`${base}/`)).status, 200);
    assert.equal(await (await fetch(`${base}/hilfe/notizen.mp4`)).text(), 'uploaded by the admin', 'the same video is served once unlocked');
    assert.equal((await fetch(`${base}/v3/hilfe`)).status, 200);
    assert.doesNotMatch(s.log(), /internal error/);
  } finally {
    await s?.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
