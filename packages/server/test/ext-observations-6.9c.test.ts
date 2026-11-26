import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { DEFAULT_SANDBOX, Sandbox, SandboxError, roundOverdue } from '../src/ext/sandbox/sandbox.js';
import { nodePtyPath } from '../src/ext/term/pty.js';
import type { NetDeps } from '../src/ext/net.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * Review 6.9c, observations fixed: Claude and secrets (1), the sandbox pool (2), cool-down after repeated limits (3),
 * one event queue per vault (4), the Linux helper (5), node-pty only from the install dir (6), the watchdog clock (9).
 */

/** A network whose answers take `delayMs` (`/very-slow`: four times as long; the slow extension waits on it). */
const slowNet = (delayMs: number, seen: string[]): NetDeps => ({
  resolve: async () => ['93.184.216.34'],
  send: async (req) => {
    seen.push(req.headers.authorization ?? '');
    await new Promise((r) => setTimeout(r, req.url.endsWith('/very-slow') ? 4 * delayMs : delayMs));
    return { status: 200, headers: {}, body: 'ok' };
  },
});

const LANGSAM: TestExtension = {
  manifest: {
    id: 'langsam', name: 'Langsam', version: '1.0.0', author: 'Test', minAppVersion: '6.0.0', entries: { server: 'server.js' },
    permissions: ['notes:read:/', 'net:api.example.org', 'secret:key@api.example.org'],
    contributes: { events: ['note.changed', 'note.created'], mcp: [{ name: 'holen', description: 'Holt etwas' }] },
  },
  server: String.raw`
    bsa.on('note.created', async () => { await bsa.net.fetch('https://api.example.org/very-slow'); });
    bsa.handle('slow', async () => { await bsa.net.fetch('https://api.example.org/slow'); return 'slow done'; });
    bsa.handle('quick', async () => 'quick done');
    bsa.handle('mcp.holen', async () => { const r = await bsa.net.fetch('https://api.example.org/x', { headers: { authorization: 'Bearer {{secret:key}}' } }); return r.status; });
  `,
};

const FLINK: TestExtension = {
  manifest: {
    id: 'flink', name: 'Flink', version: '1.0.0', author: 'Test', minAppVersion: '6.0.0', entries: { server: 'server.js' },
    permissions: ['notes:read:/'],
    contributes: { events: ['note.created'] },
  },
  server: String.raw`bsa.on('note.created', async (p) => { await bsa.storage.set('seen', p.path); });`,
};

let b: ExtBooted;
let owner: Who;
let web: Who;
let vault: string;
const seen: string[] = [];

before(async () => {
  b = await extBoot([LANGSAM, FLINK], { net: slowNet(2500, seen), maxSandboxes: 2, sandbox: { idleMs: 20_000 } });
  owner = b.owner;
  vault = b.vaultOf(owner.userId);
  assert.equal((await b.call(owner, 'GET', '/v3/me')).status, 200);
  web = await b.browser(owner);
  assert.equal((await b.enable(web, vault, 'langsam')).status, 200);
});

after(async () => {
  await b.close();
});

test('observation 4: a slow extension in one vault does not hold up the events of another vault', async () => {
  const other = (await b.service.vaults.create('Zweiter', 'shared', owner.userId)).id;
  assert.equal((await b.call(web, 'PUT', `/v3/vaults/${other}/extensions/restricted`, { on: false })).status, 200);
  assert.equal((await b.enable(web, other, 'flink')).status, 200);
  assert.ok((await b.service.notes.write(null, vault, 'Langsam.md', 'x', null)).ok);
  await new Promise((r) => setTimeout(r, 300));
  const t = Date.now();
  assert.ok((await b.service.notes.write(null, other, 'Flink.md', 'x', null)).ok);
  let got: unknown = null;
  while (Date.now() - t < 5000 && got === null) {
    got = ((await b.service.ext.store.data(other, 'flink')).data[owner.userId] as { seen?: string } | undefined)?.seen ?? null;
    if (got === null) await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(got, 'Flink.md');
  assert.ok(Date.now() - t < 6000, `the other vault waited ${Date.now() - t} ms for the slow extension`);
  await b.service.ext.settled();
});

test('observation 2: a full pool never evicts a sandbox with a running call; the next call waits', async () => {
  // Pool of 2: two people's slow calls fill it; a third person's call must wait, not end the running ones.
  const m1 = await b.member('Mia');
  const m2 = await b.member('Max');
  const v1 = b.vaultOf(m1.userId);
  const v2 = b.vaultOf(m2.userId);
  for (const [m, v] of [[m1, v1], [m2, v2]] as const) {
    const w = await b.browser(m);
    assert.equal((await b.call(w, 'PUT', `/v3/vaults/${v}/extensions/restricted`, { on: false })).status, 200);
    assert.equal((await b.enable(w, v, 'langsam')).status, 200);
  }
  await b.service.ext.settled();
  const before = seen.length;
  const slow1 = b.rpc(m1, v1, 'langsam', 'server.call', { name: 'slow' });
  const slow2 = b.rpc(m2, v2, 'langsam', 'server.call', { name: 'slow' });
  // Both calls are inside their request (the workers started), then the third call comes.
  for (let i = 0; i < 200 && seen.length < before + 2; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(seen.length, before + 2, 'both slow calls run');
  const quick = await b.rpc(owner, vault, 'langsam', 'server.call', { name: 'quick' });
  const [a, c] = await Promise.all([slow1, slow2]);
  assert.equal(a.status, 200, `running call of Mia ended: ${JSON.stringify(a.body)}`);
  assert.equal(c.status, 200, `running call of Max ended: ${JSON.stringify(c.body)}`);
  assert.equal(quick.status, 200, JSON.stringify(quick.body));
  assert.equal(quick.body.result, 'quick done');
});

test('observation 1: Claude runs a command with the person\'s secret only after the person allowed it', async () => {
  assert.equal((await b.call(web, 'PUT', '/v3/me/secrets/key', { value: 'sk-claude-test-123' })).status, 200);
  const claude = { userId: owner.userId, keyId: 'c'.repeat(16), claude: true };
  seen.length = 0;
  await assert.rejects(b.service.ext.command(claude, vault, 'langsam', 'mcp', 'holen', {}), (e: unknown) => e instanceof Error && /secret/i.test(e.message));
  assert.deepEqual(seen, [], 'no request with the secret went out');
  // The person's own call is not affected; the switch is browser-only and never for a Claude key.
  assert.equal(await b.service.ext.command({ ...claude, claude: false, keyId: 'own' }, vault, 'langsam', 'mcp', 'holen', {}), 200);
  assert.equal((await b.call(owner, 'PUT', '/v3/me/extensions/langsam/claude-secrets', { allow: true })).status, 403);
  assert.equal((await b.call(web, 'PUT', '/v3/me/extensions/langsam/claude-secrets', { allow: true })).status, 200);
  assert.equal(await b.service.ext.command(claude, vault, 'langsam', 'mcp', 'holen', {}), 200);
  assert.equal((await b.call(web, 'PUT', '/v3/me/extensions/langsam/claude-secrets', { allow: false })).status, 200);
  await assert.rejects(b.service.ext.command(claude, vault, 'langsam', 'mcp', 'holen', {}));
});

test('observation 3: a server part that hits a limit again and again cools down instead of restarting each time', async () => {
  const s = new Sandbox(`bsa.handle('loop', () => { for (;;) {} });`, async () => null, { ...DEFAULT_SANDBOX, cpuMs: 300, wallMs: 4000, idleMs: 5000, cooldownMs: 60_000 });
  try {
    const codes: string[] = [];
    for (let i = 0; i < 5; i++) {
      try {
        await s.invoke('calls', 'loop', null);
        codes.push('resolved');
      } catch (e) {
        codes.push(e instanceof SandboxError ? e.code : 'other');
      }
    }
    assert.deepEqual(codes, ['limit', 'limit', 'limit', 'busy', 'busy']);
    assert.equal(s.restarts, 3, 'no worker started during the cool-down');
  } finally {
    s.close();
  }
});

test('observation 2: a sandbox closed while its worker starts never serves the waiting call (no worker outside the pool)', async () => {
  const s = new Sandbox(`bsa.handle('x', () => 1);`, async () => null, { ...DEFAULT_SANDBOX, idleMs: 5000 });
  const call = s.invoke('calls', 'x', null);
  s.close();
  await assert.rejects(call, (e: unknown) => e instanceof SandboxError && e.code === 'closed');
});

test('observation 9: the watchdog clock is monotonic bigint and has no wrap', () => {
  const big = 10n ** 18n;
  assert.equal(roundOverdue(0n, big, 350), false, 'no round');
  assert.equal(roundOverdue(big, big + 349_000_000n, 350), false);
  assert.equal(roundOverdue(big, big + 351_000_000n, 350), true);
  // Where `Date.now() % 2e9` wrapped (start just before, now just after), the old check never fired.
  const start = 1_999_999_900n * 1_000_000n;
  assert.equal(roundOverdue(start, start + 400_000_000n, 350), true);
});

test('observation 6: node-pty only from the install dir, never from the working folder', () => {
  const install = resolve('/opt/backsaide');
  assert.equal(nodePtyPath(install, undefined), join(install, 'node_modules', 'node-pty'));
  assert.equal(nodePtyPath(install, join(install, 'extra')), join(install, 'extra', 'node_modules', 'node-pty'));
  assert.equal(nodePtyPath(install, resolve('/var/lib/backsaide')), null, 'outside the install dir');
  assert.equal(nodePtyPath(install, 'relative/dir'), null, 'not absolute');
  assert.equal(nodePtyPath(install, join(install, '..', 'evil')), null, 'climbs out');
  const src = readFileSync(resolve(import.meta.dirname, '../src/ext/term/pty.ts'), 'utf8');
  assert.equal(/process\.cwd\(\)/.test(src), false, 'the working folder is never used');
});

test('observation 5: the Linux helper allows no AF_UNIX sockets and denies the machine\'s own addresses', () => {
  const sh = readFileSync(resolve(import.meta.dirname, '../../../deploy/linux/backsaide-term'), 'utf8');
  const families = /RestrictAddressFamilies=([^"\n]*)/.exec(sh)?.[1] ?? '';
  assert.equal(families.trim(), 'AF_INET AF_INET6');
  assert.match(sh, /addr show scope global/);
  assert.match(sh, /IPAddressDeny=\$own/);
});
