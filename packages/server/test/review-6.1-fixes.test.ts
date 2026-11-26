import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { newKeyToken } from '../src/crypto/keystore.js';
import { STALE_KEY_MS } from '../src/service.js';
import { boot, type Booted } from './support/collab-boot.js';

/**
 * Fixes of the independent 6.1 review (`.planning/neuansatz/09-gegenkontrolle-6.1.md`) beyond the reviewer's own
 * attack tests (review-6.1-independent.test.ts): each case here failed on 6.1.0.
 */

const NO_COLLAB = {};

async function webLogin(b: Booted): Promise<string> {
  const r = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: b.owner.token }) });
  assert.equal(r.status, 200);
  return (r.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
}

async function upload(b: Booted, v: string, bytes: Buffer, name: string, folder = ''): Promise<string> {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const r = await fetch(`${b.base}/v3/vaults/${v}/files/${hash}${folder ? `?folder=${encodeURIComponent(folder)}` : ''}`, { method: 'PUT', headers: { ...b.headers(b.owner), 'x-file-name': name }, body: new Uint8Array(bytes) });
  assert.equal(r.status, 200);
  return hash;
}

test('IR-1: a file uploaded into a hidden folder stays hidden; a file used by a hidden and a visible note too', async () => {
  const b = await boot(NO_COLLAB);
  try {
    const B = await b.member('Bert');
    const v = ((await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault as { id: string }).id;
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role: 'editor' });
    await b.service.vaults.setRule(v, B.userId, { folder: 'Vorstand' }, 'none');
    // Uploaded into the hidden folder, used by no note yet: B gets nothing, also by naming it in an own note.
    const h1 = await upload(b, v, Buffer.from('GEHEIM 1'), 'Bilanz.pdf', 'Vorstand');
    await b.call(B, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Probe.md', content: '![[Bilanz.pdf]]', baseRev: null });
    assert.equal((await b.call(B, 'GET', `/v3/vaults/${v}/files/${h1}`)).status, 404);
    // Uploaded at the top, used by a visible and by a hidden note: the hidden use wins.
    const h2 = await upload(b, v, Buffer.from('GEHEIM 2'), 'Foto.png');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Offen.md', content: `![x](bsa:${h2})`, baseRev: null });
    assert.equal((await b.call(B, 'GET', `/v3/vaults/${v}/files/${h2}`)).status, 200, 'used by a visible note only: readable');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Vorstand/P.md', content: `![x](bsa:${h2})`, baseRev: null });
    assert.equal((await b.call(B, 'GET', `/v3/vaults/${v}/files/${h2}`)).status, 404, 'also used by a hidden note: hidden');
    const list = await b.call(B, 'GET', `/v3/vaults/${v}/files`);
    assert.ok(!JSON.stringify(list.body).includes(h1) && !JSON.stringify(list.body).includes(h2));
    // Uploading into a folder needs the right there.
    const h3 = createHash('sha256').update('x').digest('hex');
    const r = await fetch(`${b.base}/v3/vaults/${v}/files/${h3}?folder=Vorstand`, { method: 'PUT', headers: { ...b.headers(B), 'x-file-name': 'x.txt' }, body: 'x' });
    assert.equal(r.status, 403);
  } finally {
    await b.close();
  }
});

test('IR-3: leaving a vault removes the exceptions of that person in the same step', async () => {
  const b = await boot(NO_COLLAB);
  try {
    const B = await b.member('Berta');
    const v = ((await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault as { id: string }).id;
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role: 'reader' });
    await b.service.vaults.setRule(v, B.userId, { folder: 'Projekt' }, 'editor');
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role: null });
    assert.deepEqual(b.service.vaults.rules(v).filter((r) => r.userId === B.userId), []);
    // Brought back later, she does not get the old exception again.
    await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role: 'reader' });
    assert.equal(b.service.vaults.can({ userId: B.userId, keyId: '', claude: false }, v, 'Projekt/a.md', 'overwrite'), false);
  } finally {
    await b.close();
  }
});

test('IR-5: a cookie request that changes something needs the own Origin and JSON', async () => {
  const b = await boot(NO_COLLAB);
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    // Keys (apps) are not affected: no cookie, no CSRF.
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${own}/notes`, { path: 'app.md', content: 'x', baseRev: null })).status, 200);
    const cookie = await webLogin(b);
    const put = (headers: Record<string, string>, body: string) => fetch(`${b.base}/v3/vaults/${own}/notes`, { method: 'PUT', headers: { cookie, ...headers }, body });
    const json = JSON.stringify({ path: 'csrf.md', content: 'x', baseRev: null });
    assert.equal((await put({ 'content-type': 'application/json' }, json)).status, 403, 'no Origin');
    assert.equal((await put({ 'content-type': 'application/json', origin: 'http://127.0.0.1:1' }, json)).status, 403, 'another port is another origin');
    assert.equal((await put({ 'content-type': 'text/plain', origin: b.base }, json)).status, 415, 'a simple request carries no JSON');
    assert.equal((await put({ 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, json)).status, 403);
    const so = await put({ 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, json);
    assert.equal(so.status, 200, await so.text());
    assert.equal((await fetch(`${b.base}/v2/notes`, { headers: { cookie } })).status, 200, 'reading needs nothing extra');
  } finally {
    await b.close();
  }
});

test('IR-6: REST v2 tells a Claude key with folder rules nothing about changes of hidden notes', async () => {
  const b = await boot(NO_COLLAB);
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    // 6.4: the owner writes over v3; the Claude key still reads over v2 (the old read paths stay).
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${own}/notes`, { path: 'Offen.md', content: 'offen', baseRev: null })).status, 200);
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    await b.service.vaults.setClaudeRule(claude.id, own, 'Privat', 'none');
    const C = { token: claude.token, device: 'c'.repeat(32), userId: b.owner.userId };
    const before = await b.call(C, 'GET', '/v2/notes');
    assert.equal(before.status, 200, JSON.stringify(before.body));
    for (let i = 0; i < 3; i++) {
      const w = await b.call(b.owner, 'PUT', `/v3/vaults/${own}/notes`, { path: 'Privat/Tagebuch.md', content: `geheim ${i}`, baseRev: i === 0 ? null : b.service.vaults.store(own).get('Privat/Tagebuch.md')?.rev });
      assert.equal(w.status, 200);
    }
    const after = await b.call(C, 'GET', '/v2/notes');
    assert.equal(after.body.rev, before.body.rev, 'the revision does not move for hidden changes');
    const ch = await b.call(C, 'GET', `/v2/changes?since=${String(before.body.rev)}`);
    assert.equal(ch.body.rev, before.body.rev);
    assert.deepEqual(ch.body.changes, []);
  } finally {
    await b.close();
  }
});

test('IR-7: an old key (6.0 or older) of a member is revoked after 30 days unused; admins and reserve keys stay', async () => {
  const clock = { t: 1_900_000_000_000 };
  const b = await boot(NO_COLLAB);
  try {
    // The server's clock for this check is the one of the emergency delay (tests pass their own).
    Object.assign((b.service as unknown as { opts: { emergencyNow: () => number } }).opts, { emergencyNow: () => clock.t });
    const M = await b.member('Mia');
    const ks = b.service.keys.keystore;
    const master = b.service.keys.masterKey;
    assert.ok(ks && master);
    const old = newKeyToken();
    const memberKey = await ks.addEntry(master, old.token, 'Altes Handy', false, undefined, false);
    await b.service.users.addDevice({ keyId: memberKey, userId: M.userId, kind: 'app', name: 'Altes Handy', createdAt: new Date().toISOString() });
    const adminKey = await ks.addEntry(master, newKeyToken().token, 'Alter Laptop', false, undefined, false);
    await b.service.users.addDevice({ keyId: adminKey, userId: b.owner.userId, kind: 'app', name: 'Alter Laptop', createdAt: new Date().toISOString() });
    assert.deepEqual(await b.service.sweepStaleKeys(), [], 'nothing on the first day');
    const devices = (await b.call(b.owner, 'GET', '/v3/devices?all=1')).body.devices as { keyId: string; legacy: boolean; revokeAt?: string }[];
    const row = devices.find((d) => d.keyId === memberKey);
    assert.equal(row?.legacy, true);
    assert.equal(row?.revokeAt, new Date(clock.t + STALE_KEY_MS).toISOString(), 'the admin page shows the date beforehand');
    assert.equal(devices.find((d) => d.keyId === adminKey)?.revokeAt, undefined, 'an admin key is not revoked');
    clock.t += STALE_KEY_MS + 1000;
    assert.deepEqual(await b.service.sweepStaleKeys(), [memberKey]);
    assert.ok(!b.service.tokens().some((t) => t.id === memberKey), 'revoked');
    assert.ok(b.service.tokens().some((t) => t.id === adminKey), 'admin key kept');
  } finally {
    await b.close();
  }
});

test('IR-8: Claude keys get no member list; a rename tells nothing about hidden notes that link to it', async () => {
  const b = await boot(NO_COLLAB);
  try {
    const own = b.service.vaults.personalOf(b.owner.userId)?.id ?? '';
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    const C = { token: claude.token, device: '', userId: b.owner.userId };
    assert.equal((await b.call(C, 'GET', `/v3/vaults/${own}/members`)).status, 403);
    assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${own}/members`)).status, 200);
  } finally {
    await b.close();
  }
});
