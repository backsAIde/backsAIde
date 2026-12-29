import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';

/**
 * 9.2.1: the Windows package of the Rechner-Agent holds the agent's own program, not the whole server (35 MB with the
 * embedded app and web page). The bundle is made as in scripts/build-rechner.mjs and run with plain Node.
 */

const root = join(import.meta.dirname, '../../..');

const run = (file: string, args: string[], env: Record<string, string>, input = ''): Promise<{ code: number | null; out: string; err: string }> =>
  new Promise((resolve) => {
    const p = spawn(process.execPath, [file, ...args], { env: { ...process.env, ...env } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('exit', (code) => resolve({ code, out, err }));
    p.stdin.end(input);
  });

test('the agent is a small program of its own with the commands the symbol and Claude Code call', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-rechner-'));
  const seen: { auth?: string; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ ...(req.headers.authorization ? { auth: req.headers.authorization } : {}), body });
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":7,"result":{}}');
    });
  });
  try {
    const file = join(dir, 'backsaide-rechner.cjs');
    const r = await build({ entryPoints: [join(root, 'packages/server/src/rechner/main.ts')], bundle: true, platform: 'node', format: 'cjs', target: 'node20', minify: true, metafile: true, outfile: file, logLevel: 'error', logOverride: { 'empty-import-meta': 'silent' } });
    const parts = Object.keys(r.metafile.inputs);
    assert.deepEqual(parts.filter((p) => /packages\/server\/src\/(service|cli|http|ui|legal|mail|api|storage)\b|apk\.generated|ui-assets|imapflow/.test(p)), [], 'no server parts');
    assert.ok((await readFile(file)).length < 800_000);

    // The configuration of an unpaired computer lies in the temporary folder, never in the one of this person.
    const home = { APPDATA: dir, LOCALAPPDATA: dir, HOME: dir, USERPROFILE: dir, XDG_CONFIG_HOME: dir };
    const status = await run(file, ['rechner', 'status'], home);
    assert.doesNotMatch(status.out + status.err, /Cannot find module|is not a function|unknown error/);
    assert.match(status.out + status.err, /gekoppelt|koppeln/i);
    assert.equal((await run(file, ['serve'], home)).code, 2, 'no server in it');

    // The bridge Claude Code starts on this computer (agent.ts writeMcp).
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const mcp = await run(file, ['mcp'], { ...home, BACKSAIDE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, BACKSAIDE_TOKEN: 'key' }, '{"jsonrpc":"2.0","id":7,"method":"ping"}\n');
    assert.equal(mcp.code, 0, mcp.err);
    assert.deepEqual(JSON.parse(mcp.out), { jsonrpc: '2.0', id: 7, result: {} });
    assert.deepEqual(seen, [{ auth: 'Bearer key', body: '{"jsonrpc":"2.0","id":7,"method":"ping"}' }]);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
