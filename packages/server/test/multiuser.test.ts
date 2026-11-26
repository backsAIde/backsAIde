import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, stat } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { createHttpServer } from '../src/http.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { mcpHandler } from '../src/mcp.js';
import { Keystore, newKeyToken } from '../src/crypto/keystore.js';
import { kdfStats } from '../src/crypto/envelope.js';
import { Service } from '../src/service.js';
import { accessOf, allowed } from '../src/vaults/acl.js';
import { emptyDirectory, type DirectoryState } from '../src/users/directory.js';

/**
 * Several users on one server (6.0): rights per vault, folder and note through every way in (REST v2 and v3, index,
 * search, change feed, export, attachments, Claude), the device records across users, unlocking after a
 * restart only by an admin's device, renaming with link updates, stale writes, deleting a user with their data.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

interface Client {
  token: string;
  device: string;
  userId: string;
}

async function boot(opts: { dataDir?: string } = {}) {
  const dir = opts.dataDir ?? (await mkdtemp(join(tmpdir(), 'bsa-mu-')));
  const clock = { t: 1_800_000_000_000 };
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t });
  const first = await service.initialize('Laptop');
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const secrets = new Map<string, string>();
  const call = async (c: Client | null, method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(c ? { authorization: `Bearer ${c.token}`, 'x-device': c.device } : {}),
        ...(c && secrets.has(c.device) ? { 'x-device-secret': secrets.get(c.device) as string } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const issued = res.headers.get('x-device-secret');
    if (c && issued) secrets.set(c.device, issued);
    const buf = Buffer.from(await res.arrayBuffer());
    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(buf.toString('utf8')) as Record<string, any>;
    } catch {
      /* binary */
    }
    return { status: res.status, body: parsed, raw: buf };
  };
  const owner: Client | null = first ? { token: first.token, device: 'a'.repeat(32), userId: service.users.owner().id } : null;
  let devices = 0;
  /** A further user: made by the admin, joins by pairing code, sets up the second factor first (as required). */
  const member = async (name: string): Promise<Client> => {
    const made = await service.createUser(name, 'member');
    const device = (++devices).toString(16).padStart(32, '1');
    const paired = await call(null, 'POST', '/v2/pair', { code: made.pairing.code, label: `Handy ${name}` });
    assert.equal(paired.status, 201);
    const c: Client = { token: paired.body.token as string, device, userId: made.id };
    const blocked = await call(c, 'GET', '/v2/notes');
    assert.equal(blocked.body.error, 'mfa_setup_required', 'a new user must set up the second factor first');
    const begin = await call(c, 'POST', '/v2/mfa/begin');
    const act = await call(c, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(clock.t / 30000)) });
    assert.equal(act.status, 200);
    assert.ok(secrets.has(device), 'the device got its secret');
    clock.t += 30_000;
    return c;
  };
  return { dir, base, service, call, owner: owner as Client, member, clock, secrets };
}

test('rights table: roles and exceptions decide, the most specific rule wins', () => {
  const d: DirectoryState = emptyDirectory();
  d.vaults.push({ id: 'v', name: 'S', kind: 'shared', sealedKey: '', createdAt: '' });
  d.memberships.push({ vaultId: 'v', userId: 'o', role: 'owner' }, { vaultId: 'v', userId: 'e', role: 'editor' }, { vaultId: 'v', userId: 'r', role: 'reader' });
  d.rules.push(
    { vaultId: 'v', userId: 'r', folder: 'Team', role: 'editor' },
    { vaultId: 'v', userId: 'r', folder: 'Team/Geheim', role: 'none' },
    { vaultId: 'v', userId: 'r', noteId: 'n1', role: 'editor' },
    { vaultId: 'v', userId: 'e', folder: '', role: 'reader' },
    { vaultId: 'v', userId: 'o', folder: '', role: 'none' },
    { vaultId: 'v', userId: 'x', folder: 'Offen', role: 'reader' },
  );
  const rows: [string, string, string | undefined, string][] = [
    ['o', 'a.md', undefined, 'admin'],
    ['o', 'Team/Geheim/x.md', undefined, 'admin'],
    ['e', 'a.md', undefined, 'read'],
    ['r', 'a.md', undefined, 'read'],
    ['r', 'Team/a.md', undefined, 'write'],
    ['r', 'Team/Geheim/a.md', undefined, 'none'],
    ['r', 'Team/Geheim', undefined, 'none'],
    ['r', 'Team/Geheimer.md', undefined, 'write'],
    ['r', 'Team/Geheim/a.md', 'n1', 'write'],
    ['r', 'Teamwork.md', undefined, 'read'],
    // An exception without membership gives nothing (review 6.1, IR-3).
    ['x', 'Offen/a.md', undefined, 'none'],
    ['x', 'a.md', undefined, 'none'],
    ['nobody', 'a.md', undefined, 'none'],
  ];
  for (const [u, p, n, want] of rows) assert.equal(accessOf(d, u, 'v', p, n), want, `${u} on ${p}${n ? ` (${n})` : ''}`);
  d.claude.push({ keyId: 'k', vaultId: 'v', folder: '', access: 'read' }, { keyId: 'k', vaultId: 'v', folder: 'Team', access: 'write' });
  // Review 8.2 (C4): only owners open a vault to Claude; a member's grants do not count, in either kind of vault.
  assert.equal(allowed(d, { userId: 'r', claudeKey: 'k' }, 'v', 'Team/a.md', 'read'), false, 'a member cannot open a shared vault to Claude');
  const vault = d.vaults.find((x) => x.id === 'v');
  if (vault) vault.kind = 'personal';
  assert.equal(allowed(d, { userId: 'r', claudeKey: 'k' }, 'v', 'Team/a.md', 'read'), false, 'nor in the personal vault of somebody else');
  assert.equal(allowed(d, { userId: 'e', claudeKey: 'k' }, 'v', 'a.md', 'read'), false, 'default for a member there: none');
  if (vault) vault.kind = 'shared';
  // The owner's rules count: the deepest one wins.
  assert.equal(allowed(d, { userId: 'o', claudeKey: 'k' }, 'v', 'a.md', 'append'), false, 'Claude: read only at the top');
  assert.equal(allowed(d, { userId: 'o', claudeKey: 'k' }, 'v', 'Team/a.md', 'overwrite'), true, 'Claude may write where its rule says');
  assert.equal(allowed(d, { userId: 'o', claudeKey: 'k2' }, 'v', 'a.md', 'read'), false, 'default for Claude in a shared vault: none');
  d.vaults.push({ id: 'p', name: 'P', kind: 'personal', ownerId: 'o', sealedKey: '', createdAt: '' });
  d.memberships.push({ vaultId: 'p', userId: 'o', role: 'owner' });
  assert.equal(allowed(d, { userId: 'o', claudeKey: 'k2' }, 'p', 'a.md', 'append'), true, 'default for Claude in a personal vault: append');
  assert.equal(allowed(d, { userId: 'o', claudeKey: 'k2' }, 'p', 'a.md', 'overwrite'), false, 'default for Claude: no replacing');
  assert.equal(allowed(d, { userId: 'o', claudeKey: 'k2' }, 'v', 'a.md', 'admin'), false, 'Claude never administers');
});

test('rights matrix over the REST API, the index, search, change feed, export, attachments and Claude', async () => {
  const b = await boot();
  const { service, call, owner } = b;
  const E = await b.member('Editorin');
  const R = await b.member('Leserin');
  const N = await b.member('Fremd');
  const X = await b.member('Ohne Geheim');
  const W = await b.member('Planerin');
  const made = await call(owner, 'POST', '/v3/vaults', { name: 'Team' });
  assert.equal(made.status, 201);
  const v = made.body.vault.id as string;
  for (const [c, role] of [[E, 'editor'], [R, 'reader'], [X, 'reader'], [W, 'reader']] as const) assert.equal((await call(owner, 'PUT', `/v3/vaults/${v}/members/${c.userId}`, { role })).status, 200);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const hash = createHash('sha256').update(png).digest('hex');
  // The secret note holds the picture; the open note links to the secret note.
  const put = (c: Client, path: string, content: string, baseRev: number | null) => call(c, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev });
  assert.equal((await put(owner, 'Offen.md', 'Siehe [[Plan]] und [[Projekt/Plan]] #team', null)).status, 200);
  assert.equal((await put(owner, 'Geheim/Plan.md', `Streng vertraulich ![b](bsa:${hash}) #intern`, null)).status, 200);
  assert.equal((await put(owner, 'Projekt/Plan.md', 'Projektplan [[Offen]]', null)).status, 200);
  await service.files.put(png, 'bild.png');
  await service.vaults.assignFile(hash, v);
  const secretId = service.vaults.store(v).get('Geheim/Plan.md')?.id ?? '';
  const planId = service.vaults.store(v).get('Projekt/Plan.md')?.id ?? '';
  const openId = service.vaults.store(v).get('Offen.md')?.id ?? '';
  await service.vaults.setRule(v, X.userId, { folder: 'Geheim' }, 'none');
  await service.vaults.setRule(v, W.userId, { noteId: planId }, 'editor');

  const rev = (p: string): number => service.vaults.store(v).get(p)?.rev ?? -1;
  type Row = { who: string; c: Client; see: number; readSecret: number; create: number; overwrite: number; writePlan: number; secretHits: boolean; fileGet: number; manage: number };
  const rows: Row[] = [
    { who: 'owner', c: owner, see: 200, readSecret: 200, create: 200, overwrite: 200, writePlan: 200, secretHits: true, fileGet: 200, manage: 200 },
    { who: 'editor', c: E, see: 200, readSecret: 200, create: 200, overwrite: 200, writePlan: 200, secretHits: true, fileGet: 200, manage: 403 },
    { who: 'reader', c: R, see: 200, readSecret: 200, create: 403, overwrite: 403, writePlan: 403, secretHits: true, fileGet: 200, manage: 403 },
    { who: 'stranger', c: N, see: 404, readSecret: 404, create: 404, overwrite: 404, writePlan: 404, secretHits: false, fileGet: 404, manage: 404 },
    { who: 'reader without Geheim', c: X, see: 200, readSecret: 404, create: 403, overwrite: 403, writePlan: 403, secretHits: false, fileGet: 404, manage: 403 },
    { who: 'reader with one note', c: W, see: 200, readSecret: 200, create: 403, overwrite: 403, writePlan: 200, secretHits: true, fileGet: 200, manage: 403 },
  ];
  for (const r of rows) {
    const label = (what: string): string => `${r.who}: ${what}`;
    assert.equal((await call(r.c, 'GET', `/v3/vaults/${v}/notes`)).status, r.see, label('see the vault'));
    assert.equal((await call(r.c, 'GET', `/v3/vaults/${v}/notes/${secretId}`)).status, r.readSecret, label('read the secret note'));
    assert.equal((await call(r.c, 'GET', `/v3/vaults/${v}/note?path=${encodeURIComponent('Geheim/Plan.md')}`)).status, r.readSecret, label('read it by path'));
    assert.equal((await put(r.c, `Neu ${r.who}.md`, 'x', null)).status, r.create, label('create'));
    assert.equal((await put(r.c, 'Offen.md', `Siehe [[Plan]] und [[Projekt/Plan]] #team ${r.who}`, rev('Offen.md'))).status, r.overwrite, label('overwrite'));
    assert.equal((await put(r.c, 'Projekt/Plan.md', `Projektplan [[Offen]] ${r.who}`, rev('Projekt/Plan.md'))).status, r.writePlan, label('write the one note'));
    const search = await call(r.c, 'GET', `/v3/vaults/${v}/search?q=vertraulich`);
    assert.equal(r.see === 200 ? (search.body.hits as unknown[]).length > 0 : false, r.secretHits, label('search finds the secret text'));
    const tags = await call(r.c, 'GET', `/v3/vaults/${v}/tags`);
    if (r.see === 200) assert.equal((tags.body.tags as { tag: string }[]).some((t) => t.tag === 'intern'), r.secretHits, label('tag of the secret note'));
    const changes = await call(r.c, 'GET', `/v3/vaults/${v}/changes?since=0`);
    if (r.see === 200) assert.equal((changes.body.changes as { path: string }[]).some((n) => n.path === 'Geheim/Plan.md'), r.readSecret === 200, label('change feed'));
    const links = await call(r.c, 'GET', `/v3/vaults/${v}/notes/${openId}/links`);
    if (r.see === 200) {
      const toSecret = (links.body.links as { link: string; status: string; path?: string }[]).find((l) => l.link === 'Plan');
      // For a person who cannot read the secret note it does not exist: [[Plan]] resolves among the notes they can read
      // (review 6.1, IR-2), here to Projekt/Plan.md, exactly as if the hidden note were not there.
      assert.equal(toSecret?.status, 'resolved', label('the link resolves'));
      if (r.readSecret !== 200) assert.equal(toSecret?.path, 'Projekt/Plan.md', label('to a note the person can read'));
      assert.ok(!JSON.stringify(links.body).includes('Geheim') || r.readSecret === 200, label('no path of a note without access'));
    }
    if (r.see === 200) {
      const back = await call(r.c, 'GET', `/v3/vaults/${v}/notes/${openId}/backlinks`);
      assert.equal((back.body.backlinks as { path: string }[]).some((x) => x.path === 'Projekt/Plan.md'), true, label('backlinks'));
    }
    assert.equal((await call(r.c, 'GET', `/v3/vaults/${v}/files/${hash}`)).status, r.fileGet, label('attachment of the secret note'));
    assert.equal((await call(r.c, 'GET', `/v2/files/${hash}`)).status, r.fileGet, label('attachment over v2'));
    assert.equal((await call(r.c, 'GET', `/v3/vaults/${v}/members`)).status, r.see, label('see members'));
    assert.equal((await call(r.c, 'PUT', `/v3/vaults/${v}/members/${N.userId}`, { role: null })).status, r.manage === 200 ? 200 : r.manage, label('manage members'));
    const exp = await call(r.c, 'GET', `/v3/vaults/${v}/export`);
    assert.equal(exp.status, r.see, label('export'));
    if (exp.status === 200) {
      const names = Object.keys(unzipSync(new Uint8Array(exp.raw)));
      assert.equal(names.includes('Geheim/Plan.md'), r.readSecret === 200, label('export holds the secret note'));
    }
    // v2 only ever shows the caller's own personal vault, never the shared one.
    const v2 = await call(r.c, 'GET', '/v2/notes');
    assert.equal(v2.status, 200);
    assert.ok(!(v2.body.notes as { path: string }[]).some((n) => n.path === 'Geheim/Plan.md'), label('v2 is the own vault'));
  }

  // Claude of the reader without Geheim: the same limits through MCP.
  const claude = await service.addToken('Claude', { mcp: true, userId: X.userId });
  const mcp = async (name: string, args: Record<string, unknown>) => {
    const r = await call({ token: claude.token, device: '', userId: X.userId }, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { vault: 'Team', ...args } } });
    return { error: r.body.result?.isError === true, text: (r.body.result?.content?.[0]?.text as string | undefined) ?? '' };
  };
  // A shared vault is closed for Claude until the person opens it (legal check 6.0: default none in shared vaults).
  assert.equal((await mcp('list_notes', {})).error, true, 'shared vault: Claude off by default');
  // Review 8.2 (C4): only owners of a shared vault open it to Claude; a reader's own grant (also one made before 8.2)
  // does not count, so this Claude still sees nothing of the vault.
  await service.vaults.setClaudeRule(claude.id, v, '', 'append');
  assert.equal((await mcp('list_notes', {})).error, true, 'a member cannot open a shared vault to Claude');
  assert.equal((await mcp('read_note', { path: 'Geheim/Plan.md' })).error, true);
  assert.equal((await mcp('read_note', { path: 'Offen.md' })).error, true);
  assert.equal((await mcp('read_attachment', { hash })).error, true);
  assert.equal((await mcp('append_note', { path: 'Offen.md', text: 'x' })).error, true);
  assert.equal((await mcp('list_notes', { vault: 'Gibtsnicht' })).error, true);
  // A stranger's Claude does not even see the vault.
  const strangerClaude = await service.addToken('Claude', { mcp: true, userId: N.userId });
  const r2 = await call({ token: strangerClaude.token, device: '', userId: N.userId }, 'POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_notes', arguments: { vault: v } } });
  assert.equal(r2.body.result?.isError, true);
});

test('personal vaults stay personal; members cannot manage users; admins have no hidden access', async () => {
  const b = await boot();
  const M = await b.member('Mia');
  const mine = await b.call(M, 'GET', '/v3/vaults');
  assert.equal(mine.body.vaults.length, 1);
  const own = mine.body.vaults[0].id as string;
  assert.equal((await b.call(M, 'PUT', `/v3/vaults/${own}/notes`, { path: 'Tagebuch.md', content: 'privat', baseRev: null })).status, 200);
  assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${own}/notes`)).status, 404, 'the admin does not see the personal vault of a member');
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${own}/members/${b.owner.userId}`, { role: 'reader' })).status, 404);
  assert.equal((await b.call(M, 'GET', '/v3/users')).status, 403);
  assert.equal((await b.call(M, 'POST', '/v3/vaults', { name: 'Eigen' })).status, 403);
  assert.equal((await b.call(M, 'POST', '/v2/reserve')).status, 403, 'reserve keys are the owner\'s');
  assert.equal((await b.call(M, 'GET', '/v2/backup')).status, 403, 'the backup holds every user\'s data: admins only');
  const me = await b.call(M, 'GET', '/v3/me');
  assert.equal(me.body.user.role, 'member');
  // v2 works on the member's own vault.
  const v2 = await b.call(M, 'GET', '/v2/notes');
  assert.deepEqual((v2.body.notes as { path: string }[]).map((n) => n.path), ['Tagebuch.md']);
  // A member sees and revokes only their own devices.
  const tokens = await b.call(M, 'GET', '/v2/tokens');
  assert.equal((tokens.body.tokens as unknown[]).length, 1);
  assert.equal((await b.call(M, 'DELETE', `/v2/tokens/${b.service.users.devicesOf(b.owner.userId)[0]?.keyId}`)).status, 404);
});

test('7.0: no seats any more: every device of every user writes; the browser of a further user is one device record of that user', async () => {
  const b = await boot();
  const { call, owner } = b;
  assert.equal((await call(owner, 'GET', '/v2/notes')).status, 200);
  const A = await b.member('A');
  const B = await b.member('B');
  // A second device of A and of B.
  const a2: Client = { token: (await b.service.addToken('A2', { userId: A.userId })).token, device: 'c'.repeat(32), userId: A.userId };
  const b2: Client = { token: (await b.service.addToken('B2', { userId: B.userId })).token, device: 'd'.repeat(32), userId: B.userId };
  // Approve them with a code like a real device (their user's factor is on).
  for (const c of [a2, b2]) {
    const sec = (await b.service.users.mfaFor(c.userId)) as unknown as { state: { secret: string } };
    b.clock.t += 30_000;
    assert.equal((await call(c, 'POST', '/v2/mfa/verify', { code: hotp(unbase32(sec.state.secret), Math.floor(b.clock.t / 30000)) })).status, 200);
  }
  // 6.4: notes are written over v3 into each person's own vault (v2 only reads for old apps).
  const write = (c: Client, path: string) => call(c, 'PUT', `/v3/vaults/${b.service.personalVault(c.userId)}/notes`, { path, content: 'x', baseRev: null });
  const C = await b.member('C');
  for (const c of [owner, A, B, a2, b2, C]) assert.equal((await write(c, `${c.device}.md`)).status, 200, 'every device writes');
  const browserLogin = async (userId: string): Promise<string> => {
    const key = await b.service.addToken('Nur Browser', { userId });
    const code = hotp(unbase32(((await b.service.users.mfaFor(userId)) as unknown as { state: { secret: string } }).state.secret), Math.floor((b.clock.t += 30_000) / 30000));
    const login = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: key.token, code }) });
    assert.equal(login.status, 200);
    return (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  };
  const cookieA = await browserLogin(A.userId);
  assert.equal((await fetch(`${b.base}/v2/notes`, { headers: { cookie: cookieA } })).status, 200);
  const writeA = await fetch(`${b.base}/v3/vaults/${b.service.personalVault(A.userId)}/notes`, { method: 'PUT', headers: { cookie: cookieA, 'content-type': 'application/json', origin: b.base }, body: JSON.stringify({ path: 'browser.md', content: 'x', baseRev: null }) });
  assert.equal(writeA.status, 200, 'the browser of a further user writes');
  const cookieA2 = await browserLogin(A.userId);
  assert.equal((await fetch(`${b.base}/v2/notes`, { headers: { cookie: cookieA2 } })).status, 200);
  assert.equal(b.service.devices.devices().filter((d) => d.owner === `web:${A.userId}`).length, 1, 'all browsers of one person are one device record');
  // Removing the user removes that record as well.
  await b.service.deleteUser(A.userId);
  assert.equal(b.service.devices.devices().filter((d) => d.owner === `web:${A.userId}`).length, 0);
});
test('after a restart only a device of an admin opens the server', async () => {
  const b = await boot();
  const M = await b.member('Mia');
  assert.equal((await b.call(M, 'GET', '/v2/notes')).status, 200);
  await b.service.close();
  const again = await boot({ dataDir: b.dir });
  for (const [k, v] of b.secrets) again.secrets.set(k, v);
  const locked = await again.call(M, 'GET', '/v2/notes');
  assert.equal(locked.status, 503);
  assert.equal(locked.body.error, 'server_locked');
  assert.equal(locked.body.adminOnly, true);
  assert.equal(again.service.isLocked, true, 'the member key did not open the server');
  assert.equal((await again.call(b.owner, 'GET', '/v2/notes')).status, 200);
  assert.equal((await again.call(M, 'GET', '/v2/notes')).status, 200, 'once open, members work again');
});

test('renaming updates the links in the other notes; readers cannot rename; notes the person cannot write are skipped', async () => {
  const b = await boot();
  const v = (await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault.id as string;
  const E = await b.member('E');
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${E.userId}`, { role: 'editor' });
  const put = (path: string, content: string) => b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev: null });
  await put('Alt.md', '# Kapitel\nText');
  await put('Quelle.md', 'Sieh [[Alt]], [[Alt#Kapitel|da]] und ![[Alt]]. [md](Alt.md)');
  await put('Schutz/Q2.md', 'Auch [[Alt]]');
  await put('Fremd.md', 'Kein Link');
  await b.service.vaults.setRule(v, E.userId, { folder: 'Schutz' }, 'reader');
  const id = b.service.vaults.store(v).get('Alt.md')?.id ?? '';
  const R = await b.member('R');
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${R.userId}`, { role: 'reader' });
  assert.equal((await b.call(R, 'POST', `/v3/vaults/${v}/notes/${id}/move`, { to: 'Neu/Name.md' })).status, 403);
  const moved = await b.call(E, 'POST', `/v3/vaults/${v}/notes/${id}/move`, { to: 'Neu/Name.md' });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.note.id, id, 'the id stays');
  assert.deepEqual(moved.body.updated, ['Quelle.md']);
  assert.deepEqual(moved.body.skipped, ['Schutz/Q2.md']);
  assert.equal(b.service.vaults.store(v).get('Quelle.md')?.content, 'Sieh [[Name]], [[Name#Kapitel|da]] und ![[Name]]. [md](Neu/Name.md)');
  const back = await b.call(b.owner, 'GET', `/v3/vaults/${v}/notes/${id}/backlinks`);
  assert.deepEqual((back.body.backlinks as { path: string }[]).map((x) => x.path), ['Quelle.md']);
  assert.equal((await b.service.vaults.store(v).versions('Quelle.md')).length, 1, 'the changed note keeps its old text as a version');
});

test('REST v3: a whole-text write needs its base revision; stale writes are merged or refused', async () => {
  const b = await boot();
  const v = b.service.ownerVault;
  const put = (body: Record<string, unknown>) => b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, body);
  assert.equal((await put({ path: 'a.md', content: 'x' })).body.error, 'base_rev_required');
  const r1 = await put({ path: 'a.md', content: 'eins\nzwei\ndrei', baseRev: null });
  const base = r1.body.note.rev as number;
  assert.equal((await put({ path: 'a.md', content: 'neu', baseRev: null })).status, 409, 'null means "must not exist"');
  assert.equal((await put({ path: 'a.md', content: 'EINS\nzwei\ndrei', baseRev: base })).status, 200);
  const merged = await put({ path: 'a.md', content: 'eins\nzwei\nDREI', baseRev: base });
  assert.equal(merged.status, 200);
  assert.equal(merged.body.merged, true);
  assert.equal(b.service.vault.get('a.md')?.content, 'EINS\nzwei\nDREI');
  const clash = await put({ path: 'a.md', content: 'Eins!\nzwei\ndrei', baseRev: base });
  assert.equal(clash.status, 409);
  assert.equal(clash.body.current.content, 'EINS\nzwei\nDREI');
  assert.equal((await put({ path: 'a.md', content: 'eins\nzwei\nDrei', baseRev: base, merge: false })).status, 409, 'merging can be switched off');
});

test('deleting a user removes their keys, personal vault, notes, versions and attachments only they used', async () => {
  const b = await boot();
  const M = await b.member('Mia');
  const own = b.service.personalVault(M.userId);
  const data = randomBytes(500);
  const hash = createHash('sha256').update(data).digest('hex');
  const upload = await fetch(`${b.base}/v3/vaults/${own}/files/${hash}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${M.token}`, 'x-device': M.device, 'x-device-secret': b.secrets.get(M.device) ?? '', 'x-file-name': 'mia.bin' },
    body: data,
  });
  assert.equal(upload.status, 200);
  await b.call(M, 'PUT', `/v3/vaults/${own}/notes`, { path: 'n.md', content: `bsa:${hash}`, baseRev: null });
  assert.ok(b.service.files.meta(hash));
  await b.service.deleteUser(M.userId);
  assert.equal(b.service.users.user(M.userId), null);
  assert.equal(b.service.files.meta(hash), null, 'the attachment is gone');
  assert.equal(await stat(join(b.dir, 'vaults', own)).then(() => true, () => false), false, 'the vault folder is gone');
  assert.equal((await b.call(M, 'GET', '/v2/notes')).status, 401, 'the key is revoked');
  assert.ok(!(await readdir(join(b.dir, 'mfa')).catch(() => [] as string[])).includes(`${M.userId}.bin`));
  assert.equal(b.service.devices.devices().some((d) => d.owner === M.token.split('.')[0]), false, 'the device record is gone');
});

test('attachments no note mentions any more are cleaned up (dry run first), younger ones are kept', async () => {
  const b = await boot();
  const v = b.service.ownerVault;
  const used = await b.service.files.put(Buffer.from('gebraucht'), 'a.txt');
  const unused = await b.service.files.put(Buffer.from('verwaist'), 'b.txt');
  await b.service.vaults.assignFile(used.hash, v);
  await b.service.vaults.assignFile(unused.hash, v);
  await b.service.save('n.md', `[a](bsa:${used.hash})`, null, false);
  assert.deepEqual((await b.service.vaults.collectGarbage(true)).removed, [], 'nothing younger than a day');
  const later = Date.now() + 2 * 86_400_000;
  const dry = await b.service.vaults.collectGarbage(true, later);
  assert.deepEqual(dry.removed.map((r) => r.hash), [unused.hash]);
  assert.ok(b.service.files.meta(unused.hash), 'the dry run deletes nothing');
  await b.service.vaults.collectGarbage(false, later);
  assert.equal(b.service.files.meta(unused.hash), null);
  assert.ok(b.service.files.meta(used.hash));
});

test('6.0 tokens: exactly one scrypt run per check, none for an unknown key id, old tokens keep working', async () => {
  const p = join(await mkdtemp(join(tmpdir(), 'bsa-kt-')), 'keys.json');
  const old = randomBytes(32).toString('base64url');
  const { store, dataKey } = await Keystore.create(p, old, 'alt');
  const fresh = newKeyToken();
  await store.addEntry(dataKey, fresh.token, 'neu');
  for (let i = 0; i < 4; i++) await store.addEntry(dataKey, newKeyToken().token, 'weitere');
  const ks = await Keystore.load(p);
  const runs = async (fn: () => Promise<unknown>): Promise<number> => {
    const before = kdfStats.runs;
    await fn();
    return kdfStats.runs - before;
  };
  assert.equal(await runs(async () => assert.ok(await ks.unlock(fresh.token))), 1);
  const wrongSecret = `${fresh.id}.${randomBytes(32).toString('base64url')}`;
  assert.equal(await runs(async () => assert.equal(await ks.unlock(wrongSecret), null)), 0, 'a known id with a wrong secret: no run either (fast check first)');
  assert.equal(ks.isLookupHit(wrongSecret), false, 'and no place in the lane for real keys');
  assert.equal(ks.isLookupHit(fresh.token), true);
  assert.equal(await runs(async () => assert.equal(await ks.unlock(newKeyToken().token), null)), 0, 'unknown id: no run at all');
  assert.equal(await runs(async () => assert.ok(await ks.unlock(old))), 1, 'a 5.x token still opens');
});

test('a further user without the second factor gets nothing but its set-up, in the browser and for Claude too', async () => {
  const b = await boot();
  const made = await b.service.createUser('Neu', 'member');
  const paired = await b.call(null, 'POST', '/v2/pair', { code: made.pairing.code, label: 'Laptop' });
  const token = paired.body.token as string;
  const login = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  assert.equal(login.status, 200, 'the browser may sign in to set the factor up');
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const notes = await fetch(`${b.base}/v2/notes`, { headers: { cookie } });
  assert.equal(notes.status, 403);
  assert.equal(((await notes.json()) as { error: string }).error, 'mfa_setup_required');
  assert.equal((await fetch(`${b.base}/v2/mfa`, { headers: { cookie } })).status, 200, 'the set-up itself works');
  assert.equal((await fetch(`${b.base}/v3/vaults`, { headers: { cookie } })).status, 403);
});

test('members see only their own devices in the former licence view; a rename hides paths of notes the person cannot read', async () => {
  const b = await boot();
  assert.equal((await b.call(b.owner, 'GET', '/v2/notes')).status, 200);
  const M = await b.member('Mia');
  const lic = await b.call(M, 'GET', '/v2/license');
  const owners = (lic.body.devices as { owner: string | null }[]).map((d) => d.owner);
  assert.ok(owners.length >= 1 && owners.every((o) => o !== null && b.service.users.device(o)?.userId === M.userId), 'no device of the owner in the member view');
  assert.ok(((await b.call(b.owner, 'GET', '/v2/license')).body.devices as unknown[]).length >= 2, 'the admin sees all');
  const v = (await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault.id as string;
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${M.userId}`, { role: 'editor' });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Ziel.md', content: 'x', baseRev: null });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Chef/Geheim.md', content: '[[Ziel]]', baseRev: null });
  await b.service.vaults.setRule(v, M.userId, { folder: 'Chef' }, 'none');
  const id = b.service.vaults.store(v).get('Ziel.md')?.id ?? '';
  const moved = await b.call(M, 'POST', `/v3/vaults/${v}/notes/${id}/move`, { to: 'Neu.md' });
  assert.equal(moved.status, 200);
  assert.deepEqual(moved.body.skipped, []);
  // Not even a count of the hidden notes with links (review 6.1, IR-8).
  assert.equal(moved.body.hidden, undefined);
  assert.ok(!JSON.stringify(moved.body).includes('Chef'));
});

test('review fixes: no admin takes over another account, reserve and backup only for the owner, no name oracle', async () => {
  const b = await boot();
  const t = await b.call(b.owner, 'GET', '/v2/notes');
  assert.equal(t.status, 200);
  const A2 = await b.member('Zweitadmin');
  await b.service.users.update(A2.userId, { role: 'admin' });
  const M = await b.member('Bob');
  // A pairing code for a user who already has a device: refused, for the owner too.
  assert.equal((await b.call(A2, 'POST', `/v3/users/${M.userId}/pairing`)).status, 403, 'browser only');
  const login = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: A2.token, code: hotp(unbase32(((await b.service.users.mfaFor(A2.userId)) as unknown as { state: { secret: string } }).state.secret), Math.floor((b.clock.t += 30_000) / 30000)) }) });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const asBrowser = (path: string) => fetch(`${b.base}${path}`, { method: 'POST', headers: { cookie, 'content-type': 'application/json', origin: b.base }, body: '{}' });
  assert.equal((await asBrowser(`/v3/users/${M.userId}/pairing`)).status, 403);
  assert.equal((await asBrowser(`/v3/users/${b.owner.userId}/pairing`)).status, 403);
  // A code an admin makes for a new user does not release that user's later devices past the factor.
  const fresh = await b.service.createUser('Neu', 'member');
  const r = await asBrowser(`/v3/users/${fresh.id}/pairing`);
  assert.equal(r.status, 201);
  // Reserve keys and the backup belong to the owner.
  assert.equal((await b.call(A2, 'POST', '/v2/reserve')).status, 403);
  assert.equal((await b.call(A2, 'PUT', '/v2/emergency/enabled', { enabled: false })).status, 403);
  assert.equal((await b.call(A2, 'GET', '/v2/backup')).status, 403);
  assert.equal((await b.call(b.owner, 'POST', '/v2/reserve')).status, 201);
  // No oracle: a hidden note and a missing one look the same when probed.
  const v = (await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault.id as string;
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${M.userId}`, { role: 'editor' });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Chef/Kündigung Bob.md', content: 'x', baseRev: null });
  await b.service.vaults.setRule(v, M.userId, { folder: 'Chef' }, 'none');
  const hidden = await b.call(M, 'GET', `/v3/vaults/${v}/resolve?link=${encodeURIComponent('Kündigung Bob')}&from=a.md`);
  const missing = await b.call(M, 'GET', `/v3/vaults/${v}/resolve?link=Gibtsnicht&from=a.md`);
  assert.deepEqual(hidden.body, missing.body);
  // Writing onto a hidden note answers like a missing one would not: 404, never 403.
  const id = b.service.vaults.store(v).get('Chef/Kündigung Bob.md')?.id ?? '';
  await b.service.vaults.setRule(v, M.userId, { folder: 'Chef' }, null);
  await b.service.vaults.setRule(v, M.userId, { noteId: id }, 'none');
  assert.equal((await b.call(M, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Chef/Kündigung Bob.md', content: 'y', baseRev: 1 })).status, 404);
  // Exceptions never make an owner.
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: M.userId, folder: '', role: 'owner' })).status, 400);
});

test('a directory change that fails half way leaves nothing behind', async () => {
  const b = await boot();
  const before = JSON.stringify(b.service.users.directory.data);
  await assert.rejects(b.service.users.directory.update((s) => {
    s.users.push({ id: 'x'.repeat(16), name: 'Halb', role: 'member', createdAt: '', mfaFile: 'mfa/x.bin' });
    throw new Error('mitten drin');
  }));
  assert.equal(JSON.stringify(b.service.users.directory.data), before);
});

test('review re-check: hidden notes answer 404 to every write, other admins cannot revoke the owner\'s devices', async () => {
  const b = await boot();
  assert.equal((await b.call(b.owner, 'GET', '/v2/notes')).status, 200);
  const A2 = await b.member('Zweitadmin');
  await b.service.users.update(A2.userId, { role: 'admin' });
  const ownerKey = b.service.users.devicesOf(b.owner.userId)[0]?.keyId ?? '';
  assert.equal((await b.call(A2, 'DELETE', `/v2/tokens/${ownerKey}`)).status, 403);
  assert.equal((await b.call(A2, 'DELETE', `/v3/devices/${ownerKey}`)).status, 403);
  const v = (await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault.id as string;
  const M = await b.member('Bob');
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${M.userId}`, { role: 'editor' });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Geheim.md', content: 'x', baseRev: null });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Meins.md', content: 'y', baseRev: null });
  const hiddenId = b.service.vaults.store(v).get('Geheim.md')?.id ?? '';
  await b.service.vaults.setRule(v, M.userId, { noteId: hiddenId }, 'none');
  assert.equal((await b.call(M, 'POST', `/v3/vaults/${v}/append`, { path: 'Geheim.md', text: 'z' })).status, 404);
  const mine = b.service.vaults.store(v).get('Meins.md')?.id ?? '';
  const onto = await b.call(M, 'POST', `/v3/vaults/${v}/notes/${mine}/move`, { to: 'Geheim.md' });
  assert.equal(onto.status, 404);
  assert.ok(!JSON.stringify(onto.body).includes(hiddenId));
});
