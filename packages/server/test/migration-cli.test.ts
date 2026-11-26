import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The move of a running Pi from 5.6.x to 6.3, the way the owner does it (6.3, Teil E of the roadmap): the shipped
 * single-file program (dist/backsaide-server.cjs) on a copy of a real 5.6.2 data folder: `migrate --check` changes
 * nothing, `migrate` moves it, `serve` starts on the moved folder and the owner's old phone key (approved in 5.x) works
 * after one code, the notes are there and open live over the app's sync route, and `migrate --rollback` gives 5.6.x
 * its files back byte for byte. Skipped when the program is not built (npm run build:server).
 */

const root = fileURLToPath(new URL('../../../', import.meta.url));
const program = join(root, 'dist', 'backsaide-server.cjs');
const FIXTURE = fileURLToPath(new URL('./fixtures/v5.6.2/', import.meta.url));

async function tree(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    const full = join(e.parentPath, e.name);
    out.set(relative(dir, full).replace(/\\/g, '/'), createHash('sha256').update(await readFile(full)).digest('hex'));
  }
  return out;
}

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => (typeof a === 'object' && a ? res(a.port) : rej(new Error('no port'))));
    });
  });
}

const cli = (args: string[], env: Record<string, string>): { code: number; out: string } => {
  const r = spawnSync(process.execPath, [program, ...args], { env: { ...process.env, BSA_UPDATE_CHECK: '0', ...env }, encoding: 'utf8', timeout: 120_000 });
  return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}` };
};

test('the shipped program moves a 5.6.2 folder: check, migrate, serve with the old phone key, rollback byte for byte', { skip: existsSync(program) ? false : 'dist/backsaide-server.cjs not built', timeout: 240_000 }, async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'bsa-pi-')), 'data');
  await cp(join(FIXTURE, 'data'), dir, { recursive: true });
  const fx = JSON.parse(await readFile(join(FIXTURE, 'fixture.json'), 'utf8')) as { tokens: { owner: string; phone: string }; devices: { phone: string }; mfaBackup: string[]; liveNotes: string[] };
  const keyFile = join(dir, '..', 'owner-key.txt');
  await writeFile(keyFile, fx.tokens.owner);
  const original = await tree(dir);

  // 1. Dry run: reads everything, changes nothing.
  const check = cli(['migrate', '--check'], { BSA_DATA: dir, BSA_MIGRATE_KEY_FILE: keyFile });
  assert.equal(check.code, 0, check.out);
  assert.match(check.out, /"problems": \[\]/);
  assert.deepEqual(await tree(dir), original, 'the dry run changed nothing');

  // 2. The move.
  const moved = cli(['migrate'], { BSA_DATA: dir, BSA_MIGRATE_KEY_FILE: keyFile });
  assert.equal(moved.code, 0, moved.out);
  assert.ok(existsSync(join(dir, 'v6.json')));
  assert.ok(existsSync(join(dir, 'v5-archiv', 'sicherung-vor-6.0.bsa')), 'checked backup before the move');
  assert.equal(cli(['migrate', '--check'], { BSA_DATA: dir, BSA_MIGRATE_KEY_FILE: keyFile }).out.includes('schon das Format 6.0'), true);

  // 3. The 6.3 server on the moved folder; the phone (a 5.x app device) signs in with its old key.
  const port = await freePort();
  const proc = spawn(process.execPath, [program, 'serve'], { env: { ...process.env, BSA_DATA: dir, BSA_PORT: String(port), BSA_HOST: '127.0.0.1', BSA_UPDATE_CHECK: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout?.on('data', (d: Buffer) => (log += d.toString()));
  proc.stderr?.on('data', (d: Buffer) => (log += d.toString()));
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(`${base}/v2/health`)).ok) break;
      } catch {
        /* not yet */
      }
      if (i > 150) throw new Error(`server did not start:\n${log}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    let secret = '';
    const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
      const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${fx.tokens.phone}`, 'x-device': fx.devices.phone, 'x-device-label': 'Android-App', ...(secret ? { 'x-device-secret': secret } : {}), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const s = res.headers.get('x-device-secret');
      if (s) secret = s;
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
    };
    // The first key after the start unlocks the server only when it belongs to an admin: the owner's key unlocks it.
    const unlock = await fetch(`${base}/v3/me`, { headers: { authorization: `Bearer ${fx.tokens.owner}`, 'x-device': 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } });
    assert.ok([200, 401].includes(unlock.status), `unlock: ${unlock.status}`);
    // A device approved in 5.x needs one code since 6.0 (device secret); then it works as before.
    const before = await call('GET', '/v3/me');
    assert.equal(before.status, 401);
    assert.equal(before.body.error, 'totp_required');
    const verify = await call('POST', '/v2/mfa/verify', { code: fx.mfaBackup[0] });
    assert.equal(verify.status, 200, JSON.stringify(verify.body));
    assert.ok(secret, 'the device secret came with the approval');
    const me = await call('GET', '/v3/me');
    assert.equal(me.status, 200, JSON.stringify(me.body));
    const vault = (me.body.vaults as { id: string; kind: string; name: string }[]).find((v) => v.kind === 'personal');
    assert.equal(vault?.name, 'Notizen');
    const notes = await call('GET', `/v3/vaults/${vault?.id}/notes`);
    const list = notes.body.notes as { id: string; path: string }[];
    assert.deepEqual(list.map((n) => n.path).sort(), [...fx.liveNotes].sort());
    // A migrated note opens live over the app's sync route (sync step 1 of an empty document).
    const sync = await call('POST', `/v3/vaults/${vault?.id}/notes/${list[0]?.id}/sync`, { m: ['AAABAA=='] });
    assert.equal(sync.status, 200, JSON.stringify(sync.body));
    assert.ok((sync.body.m as string[]).length >= 3);
  } finally {
    proc.kill();
    await new Promise((r) => proc.once('exit', r));
  }

  // 4. The way back: the 5.x files exactly as they were (the 6.x files are parked beside them).
  const back = cli(['migrate', '--rollback'], { BSA_DATA: dir });
  assert.equal(back.code, 0, back.out);
  const after = await tree(dir);
  for (const [f, hash] of original) assert.equal(after.get(f), hash, `${f} is back byte for byte`);
  assert.equal(existsSync(join(dir, 'v6.json')), false);
});
