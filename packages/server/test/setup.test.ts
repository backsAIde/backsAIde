import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeSetupCode } from '../src/cli.js';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot(dataDir?: string) {
  const dir = dataDir ?? (await mkdtemp(join(tmpdir(), 'bsa-su-')));
  const service = new Service({ dataDir: dir });
  const setup = await service.initializeForSetup();
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const r = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}`, 'x-device': 'a'.repeat(32) } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, body: (await r.json()) as Record<string, any>, headers: r.headers };
  };
  return { service, setup, call, dir };
}

/** Every file below the data folder, as text (to show that the key is written nowhere in plain form). */
async function allText(dir: string): Promise<string> {
  let out = '';
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out += await readFile(join(e.parentPath, e.name), 'latin1');
  }
  return out;
}

test('a new server waits with a setup code and creates nothing before it is used', async () => {
  const { service, setup, call, dir } = await boot();
  assert.ok(setup);
  assert.match(setup.setupCode, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
  assert.equal(service.awaitingSetup, true);
  assert.equal((await call('GET', '/v2/health')).body.setup, true);
  assert.equal((await call('GET', '/v2/operator')).body.setup, true);
  assert.ok(!(await readdir(dir)).includes('keys.json'));
  // The code itself is never written to the data folder.
  assert.ok(!(await allText(dir)).includes(setup.setupCode.replace(/-/g, '')));
});

test('the right code (any spelling) gives the key once; it opens the server and is stored only wrapped', async () => {
  const { service, setup, call, dir } = await boot();
  assert.ok(setup);
  const r = await call('POST', '/v2/setup', { code: setup.setupCode.toLowerCase().replace(/-/g, ' ') });
  assert.equal(r.status, 201);
  assert.match(r.body.token, /^[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/, '6.0 format: key id in front, so every check is one scrypt run');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  // No browser session is opened: the owner signs in with the key next.
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(service.awaitingSetup, false);
  assert.equal((await call('GET', '/v2/health')).body.setup, false);
  assert.ok((await readdir(dir)).includes('keys.json'));
  assert.ok(!(await allText(dir)).includes(r.body.token));
  // The code works only once.
  const again = await call('POST', '/v2/setup', { code: setup.setupCode });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'already_set_up');
  // The key works for sign-in and for the API.
  assert.equal((await call('POST', '/v2/session', { token: r.body.token })).status, 200);
  assert.equal((await call('GET', '/v2/notes', undefined, r.body.token)).status, 200);
  await service.setUp;
});

test('wrong codes are refused and limited per address', async () => {
  const { setup, call } = await boot();
  assert.ok(setup);
  for (let i = 0; i < 10; i++) assert.equal((await call('POST', '/v2/setup', { code: 'AAAA-AAAA-AAAA' })).status, 401);
  // Now even the right code waits: the address is blocked for a while.
  assert.equal((await call('POST', '/v2/setup', { code: setup.setupCode })).status, 429);
});

test('after a restart before setup there is a new code; after setup none', async () => {
  const first = await boot();
  assert.ok(first.setup);
  const second = await boot(first.dir);
  assert.ok(second.setup);
  assert.notEqual(second.setup.setupCode, first.setup.setupCode);
  assert.equal((await second.call('POST', '/v2/setup', { code: second.setup.setupCode })).status, 201);
  const third = await boot(first.dir);
  assert.equal(third.setup, null);
  assert.equal(third.service.awaitingSetup, false);
});

test('two browsers with the right code at once: only one gets a key', async () => {
  const { setup, call } = await boot();
  assert.ok(setup);
  const [a, b] = await Promise.all([call('POST', '/v2/setup', { code: setup.setupCode }), call('POST', '/v2/setup', { code: setup.setupCode })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
});

test('the code file for the installer is private and replaced on a new start', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'bsa-sf-')), 'einrichtungscode.txt');
  await writeSetupCode(file, 'AAAA-BBBB-CCCC');
  assert.equal(await readFile(file, 'utf8'), 'AAAA-BBBB-CCCC\n');
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  await writeSetupCode(file, 'DDDD-EEEE-FFFF');
  assert.equal(await readFile(file, 'utf8'), 'DDDD-EEEE-FFFF\n');
});

test('before setup, sign-in and pairing say clearly that the server is not set up yet', async () => {
  const { call } = await boot();
  const s = await call('POST', '/v2/session', { token: 'A'.repeat(43) });
  assert.equal(s.status, 409);
  assert.equal(s.body.error, 'setup_pending');
  const p = await call('POST', '/v2/pair', { code: 'ABCDEFGH' });
  assert.equal(p.status, 409);
  assert.equal(p.body.error, 'setup_pending');
});
