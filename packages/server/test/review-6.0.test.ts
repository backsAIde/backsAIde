import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';
import { NoteStore } from '../src/storage/notes.js';

/**
 * Findings of the independent review of 6.0 (.planning/neuansatz/08-gegenkontrolle-6.0.md), each reproduced against
 * the 6.0 code first; these tests fail on 6.0 and pass with the fixes of 6.1.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

interface Client {
  token: string;
  device: string;
  userId: string;
}

async function boot() {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-rv-'));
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
        ...(c ? { authorization: `Bearer ${c.token}`, ...(c.device ? { 'x-device': c.device } : {}) } : {}),
        ...(c && secrets.has(c.device) ? { 'x-device-secret': secrets.get(c.device) as string } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const issued = res.headers.get('x-device-secret');
    if (c && issued) secrets.set(c.device, issued);
    const text = await res.text();
    let parsed: Record<string, any> = {};
    try {
      parsed = JSON.parse(text) as Record<string, any>;
    } catch {
      /* not json */
    }
    return { status: res.status, body: parsed, text };
  };
  if (!first) throw new Error('no first key');
  const owner: Client = { token: first.token, device: 'a'.repeat(32), userId: service.users.owner().id };
  let n = 0;
  const member = async (name: string): Promise<Client> => {
    const made = await service.createUser(name, 'member');
    const device = (++n).toString(16).padStart(32, '1');
    const paired = await call(null, 'POST', '/v2/pair', { code: made.pairing.code, label: `Handy ${name}` });
    const c: Client = { token: paired.body.token as string, device, userId: made.id };
    const begin = await call(c, 'POST', '/v2/mfa/begin');
    await call(c, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(clock.t / 30000)) });
    clock.t += 30_000;
    return c;
  };
  return { dir, base, service, call, owner, member, secrets };
}

/** A shared vault "Team" of the owner with B as editor; returns its id. */
async function team(b: Awaited<ReturnType<typeof boot>>, B: Client, role: 'editor' | 'reader' = 'editor'): Promise<string> {
  const v = (await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault.id as string;
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role })).status, 200);
  return v;
}

const put = (b: Awaited<ReturnType<typeof boot>>, c: Client, v: string, path: string, content: string, baseRev: number | null = null) => b.call(c, 'PUT', `/v3/vaults/${v}/notes`, { path, content, baseRev });

test('finding 1: a note made anew on the path of a deleted note gets a new id, so a grant on the old note does not pass over', async () => {
  const b = await boot();
  const B = await b.member('Bea');
  const v = await team(b, B, 'reader');
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, folder: 'Privat', role: 'none' });
  const old = (await put(b, b.owner, v, 'Privat/a.md', 'freigegeben')).body.note;
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, noteId: old.id, role: 'reader' });
  assert.equal((await b.call(B, 'GET', `/v3/vaults/${v}/notes/${old.id}`)).status, 200, 'the grant works');
  assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/notes/${old.id}`)).status, 200);
  const fresh = (await put(b, b.owner, v, 'Privat/a.md', 'geheimer neuer Inhalt')).body.note;
  assert.notEqual(fresh.id, old.id, 'new content, new id');
  assert.equal((await b.call(B, 'GET', `/v3/vaults/${v}/note?path=${encodeURIComponent('Privat/a.md')}`)).status, 404, 'the old grant does not open the new note');
  assert.equal((await b.call(B, 'GET', `/v3/vaults/${v}/versions?path=${encodeURIComponent('Privat/a.md')}`)).body.versions?.length ?? 0, 0);
  // Restoring the deleted note keeps its id (and its grant).
  const st = new Set((await b.call(b.owner, 'GET', `/v3/vaults/${v}/trash`)).body.trash.map((t: { id: string }) => t.id));
  assert.ok(!st.has(fresh.id));
});

test('finding 1 (store): only restore keeps the id of a deleted note', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-rv-st-'));
  const s = await NoteStore.open(dir, Buffer.alloc(32, 7));
  const a = await s.put('x.md', 'eins', null);
  assert.ok(a.ok);
  await s.delete('x.md', a.note.rev);
  const restored = await s.restore('x.md', a.note.rev);
  assert.ok(restored.ok);
  assert.equal(restored.note.id, a.note.id, 'restore brings the note back with its id');
  await s.delete('x.md', restored.note.rev);
  const again = await s.put('x.md', 'neu', null);
  assert.ok(again.ok);
  assert.notEqual(again.note.id, a.note.id, 'a new note gets a new id');
});

test('finding 2: the change feed does not show paths of hidden notes after a move or a purge', async () => {
  const b = await boot();
  const B = await b.member('Ben');
  const v = await team(b, B);
  const n = (await put(b, b.owner, v, 'Gehalt.md', 'vertraulich')).body.note;
  await put(b, b.owner, v, 'Offen.md', 'für alle');
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, noteId: n.id, role: 'none' });
  assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${v}/notes/${n.id}/move`, { to: 'Archiv/Gehalt-alt.md' })).status, 200);
  const feed = JSON.stringify((await b.call(B, 'GET', `/v3/vaults/${v}/changes?since=0`)).body);
  assert.ok(!feed.includes('Gehalt'), 'no tombstone of the hidden note after a move');
  assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/notes/${n.id}`)).status, 200);
  assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/trash?path=${encodeURIComponent('Archiv/Gehalt-alt.md')}`)).status, 200);
  const feed2 = JSON.stringify((await b.call(B, 'GET', `/v3/vaults/${v}/changes?since=0`)).body);
  assert.ok(!feed2.includes('Gehalt'), 'nor after a purge');
  assert.ok(feed2.includes('Offen.md'));
  const own = JSON.stringify((await b.call(b.owner, 'GET', `/v3/vaults/${v}/changes?since=0`)).body);
  assert.ok(own.includes('Gehalt.md'), 'the owner still sees all tombstones');
});

test('finding 3: a Claude key reaches no key, device or admin route over REST, also without a second factor', async () => {
  const b = await boot();
  const made = await b.call(b.owner, 'POST', '/v2/tokens', { label: 'Mein Claude', mcp: true });
  assert.equal(made.status, 201);
  const claude: Client = { token: made.body.token as string, device: '', userId: b.owner.userId };
  const tries: [string, string, unknown][] = [
    ['POST', '/v2/tokens', { label: 'voll', mcp: false }],
    ['POST', '/v2/pairings', {}],
    ['GET', '/v2/tokens', undefined],
    ['PUT', '/v2/settings', { x: 1 }],
    ['POST', '/v2/license/redeem', { code: 'x' }],
    ['POST', '/v2/import?name=a.md', undefined],
    ['POST', '/v2/mfa/begin', undefined],
    ['GET', '/v3/users', undefined],
    ['POST', '/v3/vaults', { name: 'x' }],
    ['GET', '/v3/devices', undefined],
  ];
  for (const [m, p, body] of tries) {
    const r = await b.call(claude, m, p, body);
    assert.equal(r.status, 403, `${m} ${p}`);
    assert.equal(r.body.error, 'mcp_key', `${m} ${p}`);
  }
});

test('finding 7: resolving a link tells nothing about a hidden note with the same name', async () => {
  const b = await boot();
  const B = await b.member('Bo');
  const v = await team(b, B);
  const hidden = (await put(b, b.owner, v, 'Name.md', 'versteckt')).body.note;
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, noteId: hidden.id, role: 'none' });
  await put(b, B, v, 'Probe/Name.md', 'meine');
  const r = await b.call(B, 'GET', `/v3/vaults/${v}/resolve?link=Name&from=Start.md`);
  assert.equal(r.body.status, 'resolved', 'the own note is found as if the hidden one did not exist');
  assert.equal(r.body.path, 'Probe/Name.md');
});

test('finding 8: the event stream and the cursors do not count changes of hidden notes', async () => {
  const b = await boot();
  const B = await b.member('Bia');
  const v = await team(b, B);
  const hidden = (await put(b, b.owner, v, 'Geheim.md', 'eins')).body.note;
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, noteId: hidden.id, role: 'none' });
  const seen = (await put(b, b.owner, v, 'Offen.md', 'sichtbar')).body.note;
  let rev = hidden.rev as number;
  for (let i = 0; i < 5; i++) rev = (await put(b, b.owner, v, 'Geheim.md', `fassung ${i}`, rev)).body.note.rev as number;
  const list = await b.call(B, 'GET', `/v3/vaults/${v}/notes`);
  assert.equal(list.body.rev, seen.rev, 'the list cursor stops at the last visible change');
  const feed = await b.call(B, 'GET', `/v3/vaults/${v}/changes?since=0`);
  assert.equal(feed.body.rev, seen.rev);
  // The stream: the first event is the visible revision; changes of the hidden note send nothing.
  const ctrl = new AbortController();
  const res = await fetch(`${b.base}/v3/vaults/${v}/events`, { headers: { authorization: `Bearer ${B.token}`, 'x-device': B.device, 'x-device-secret': b.secrets.get(B.device) ?? '' }, signal: ctrl.signal });
  const reader = res.body?.getReader();
  assert.ok(reader);
  // Only events that carry a revision count (presence events may come in between under load); the stream is
  // always closed, also when an assertion fails, so the test run cannot hang on it.
  let buffered = '';
  const nextRev = async (): Promise<number> => {
    for (;;) {
      const m = /"rev":(\d+)/.exec(buffered);
      if (m) {
        buffered = buffered.slice((m.index ?? 0) + m[0].length);
        return Number(m[1]);
      }
      const chunk = await reader.read();
      if (chunk.done) throw new Error('event stream ended');
      buffered += new TextDecoder().decode(chunk.value);
    }
  };
  try {
    assert.equal(await nextRev(), seen.rev);
    await put(b, b.owner, v, 'Geheim.md', 'noch eine', rev);
    const next = await put(b, b.owner, v, 'Offen.md', 'zwei', seen.rev as number);
    assert.equal(await nextRev(), next.body.note.rev, 'the next event is the visible change, the hidden one was left out');
  } finally {
    ctrl.abort();
  }
});

test('finding 9: deleting an attachment needs the right on every note that uses it', async () => {
  const b = await boot();
  const B = await b.member('Bert');
  const v = await team(b, B);
  const bytes = Buffer.from('Bild im Geheimordner');
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const up = await fetch(`${b.base}/v3/vaults/${v}/files/${hash}`, { method: 'PUT', headers: { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device, 'x-file-name': 'bild.png' }, body: bytes });
  assert.equal(up.status, 200);
  await put(b, b.owner, v, 'Geheim/Plan.md', `![bild](bsa:${hash})`);
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, folder: 'Geheim', role: 'none' });
  assert.equal((await b.call(B, 'DELETE', `/v3/vaults/${v}/files/${hash}`)).status, 403, 'the editor cannot delete what a hidden note uses');
  assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/files/${hash}`)).status, 200, 'the owner can');
});

// ---- finding 4: key separation per person ----

async function keyOf(dir: string, token: string) {
  const { Keystore } = await import('../src/crypto/keystore.js');
  const ks = await Keystore.load(join(dir, 'keys.json'));
  const u = await ks.unlock(token, false);
  assert.ok(u);
  return { ks, u };
}

test('finding 4: a member key and a copy of the data folder open that member\'s vaults and nothing else', async () => {
  const b = await boot();
  const B = await b.member('Berta');
  const v = await team(b, B, 'reader');
  await put(b, b.owner, v, 'Team.md', 'für das Team');
  await b.service.save('Privat.md', 'nur für den Besitzer', null, false);
  const own = b.service.personalVault(B.userId);
  await put(b, B, own, 'Mein.md', 'meins');
  const { openKeyring } = await import('../src/app/keyrings.js');
  const { Directory } = await import('../src/users/directory.js');
  const m = await keyOf(b.dir, B.token);
  assert.equal(m.u.user, true, 'a member key seals the user key');
  assert.equal(m.ks.masterFor(m.u.dataKey), null, 'a member key does not reach the master key');
  await assert.rejects(Directory.open(b.dir, m.u.dataKey), 'the directory stays closed');
  const ring = await openKeyring(b.dir, B.userId, m.u.dataKey);
  assert.deepEqual([...ring.keys()].sort(), [own, v].sort(), 'exactly the own vaults');
  const teamStore = await NoteStore.open(join(b.dir, 'vaults', v, 'notes'), ring.get(v) as Buffer);
  assert.deepEqual(teamStore.list().map((n) => n.path), ['Team.md']);
  await assert.rejects(NoteStore.open(join(b.dir, 'vaults', b.service.ownerVault, 'notes'), ring.get(v) as Buffer), 'the owner\'s personal vault stays closed');
  const a = await keyOf(b.dir, b.owner.token);
  assert.ok(a.ks.masterFor(a.u.dataKey), 'an admin key reaches the master key');
});

test('finding 4: removing a member gives the vault a new key; a promoted member gets the master key, a demoted one loses it', async () => {
  const b = await boot();
  const B = await b.member('Bernd');
  const C = await b.member('Carla');
  const v = await team(b, B, 'editor');
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${C.userId}`, { role: 'reader' });
  await put(b, b.owner, v, 'Plan.md', 'erste Fassung');
  const { openKeyring } = await import('../src/app/keyrings.js');
  const bk = await keyOf(b.dir, B.token);
  const oldKey = (await openKeyring(b.dir, B.userId, bk.u.dataKey)).get(v) as Buffer;
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role: null })).status, 200);
  await assert.rejects(NoteStore.open(join(b.dir, 'vaults', v, 'notes'), oldKey), 'the old key no longer opens the vault');
  assert.equal((await openKeyring(b.dir, B.userId, bk.u.dataKey)).has(v), false);
  const ck = await keyOf(b.dir, C.token);
  const fresh = (await openKeyring(b.dir, C.userId, ck.u.dataKey)).get(v) as Buffer;
  assert.deepEqual((await NoteStore.open(join(b.dir, 'vaults', v, 'notes'), fresh)).list().map((n) => n.content), ['erste Fassung'], 'the remaining member has the new key');
  assert.equal((await b.call(C, 'GET', `/v3/vaults/${v}/note?path=Plan.md`)).body.content, 'erste Fassung', 'the server reads on');
  assert.ok((await put(b, b.owner, v, 'Plan.md', 'zweite Fassung', (await b.call(b.owner, 'GET', `/v3/vaults/${v}/note?path=Plan.md`)).body.rev as number)).status === 200, 'and writes on');
  // Roles: an admin's user key reaches the master key, a member's does not.
  await b.service.updateUser(C.userId, { role: 'admin' });
  assert.ok((await keyOf(b.dir, C.token)).ks.masterFor(ck.u.dataKey));
  await b.service.updateUser(C.userId, { role: 'member' });
  assert.equal((await keyOf(b.dir, C.token)).ks.masterFor(ck.u.dataKey), null);
});

test('finding 4 and 11: after a restart a member cannot open the server, and retrying costs no scrypt run', async () => {
  const b = await boot();
  const B = await b.member('Bodo');
  await b.service.close();
  const { kdfStats } = await import('../src/crypto/envelope.js');
  const again = new Service({ dataDir: b.dir });
  assert.equal(await again.initialize('x'), null);
  assert.equal(await again.authenticate(B.token, '10.0.0.1'), 'admin_only');
  const runs = kdfStats.runs;
  for (let i = 0; i < 5; i++) assert.equal(await again.authenticate(B.token, '10.0.0.1'), 'admin_only');
  assert.equal(kdfStats.runs, runs, 'remembered: no scrypt run for the retries');
  assert.ok(typeof (await again.authenticate(b.owner.token, '10.0.0.2')) === 'object', 'the owner opens it');
  assert.ok(typeof (await again.authenticate(B.token, '10.0.0.1')) === 'object', 'then the member gets in');
  await again.close();
});

test('finding 4: only an admin key takes over a backup', async () => {
  const b = await boot();
  const B = await b.member('Bianca');
  const bk = await fetch(`${b.base}/v2/backup`, { headers: { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device, ...(b.secrets.has(b.owner.device) ? { 'x-device-secret': b.secrets.get(b.owner.device) as string } : {}) } });
  assert.equal(bk.status, 200);
  const archive = Buffer.from(await bk.arrayBuffer());
  const fresh = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-rv-rs-')) });
  const setup = await fresh.initializeForSetup();
  assert.ok(setup);
  const srv = createHttpServer(fresh);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v2/setup/restore`;
  const send = (key: string) => fetch(url, { method: 'POST', headers: { 'x-setup-code': setup.setupCode, 'x-restore-key': key, 'content-type': 'application/octet-stream' }, body: new Uint8Array(archive) });
  const asMember = await send(B.token);
  assert.notEqual(asMember.status, 201, 'a member key is refused');
  assert.equal(((await asMember.json()) as { error?: string }).error, 'wrong_key');
  assert.equal((await send(b.owner.token)).status, 201, 'the owner key restores');
});

test('finding 4: a member key of 6.0 (it sealed the master key) is converted on its next use', async () => {
  const b = await boot();
  const B = await b.member('Bea');
  const { newKeyToken } = await import('../src/crypto/keystore.js');
  const ks = b.service.keys.keystore;
  const master = b.service.keys.masterKey;
  assert.ok(ks && master);
  const { token } = newKeyToken();
  const id = await ks.addEntry(master, token, 'altes Handy', false, undefined, false);
  await b.service.users.addDevice({ keyId: id, userId: B.userId, kind: 'app', name: 'altes Handy', createdAt: new Date().toISOString() });
  const before = await keyOf(b.dir, token);
  assert.equal(before.u.user, false, 'the 6.0 form');
  assert.ok(typeof (await b.service.authenticate(token, '10.0.0.3')) === 'object');
  const after6 = await keyOf(b.dir, token);
  assert.equal(after6.u.user, true, 'converted');
  assert.equal(after6.ks.masterFor(after6.u.dataKey), null, 'and no longer reaches the master key');
});

test('finding 4: a change of key that a crash interrupts is finished on the next start', async () => {
  const b = await boot();
  const B = await b.member('Bruno');
  const v = await team(b, B);
  await put(b, b.owner, v, 'A.md', 'bleibt lesbar');
  const { randomBytes } = await import('node:crypto');
  const { VaultService } = await import('../src/app/vaults.js');
  const newKey = randomBytes(32);
  await assert.rejects(b.service.vaults.store(v).rekey(newKey, async () => {
    await b.service.vaults.directory.update((s) => {
      const rec = s.vaults.find((x) => x.id === v);
      if (!rec) return;
      rec.prevKey = rec.sealedKey;
      rec.sealedKey = VaultService.sealKey(b.service.keys.masterKey as Buffer, v, newKey);
    });
    throw new Error('power cut');
  }), /power cut/);
  await b.service.close();
  const again = new Service({ dataDir: b.dir });
  await again.initialize('x');
  assert.ok(typeof (await again.authenticate(b.owner.token, '10.0.0.4')) === 'object');
  assert.equal(again.vaults.store(v).get('A.md')?.content, 'bleibt lesbar');
  assert.equal(again.vaults.vault(v)?.prevKey, undefined, 'the marker is gone');
  await again.close();
});

test('legal check 6.0: every person gets a file with the data kept about them, without secrets', async () => {
  const b = await boot();
  const B = await b.member('Bettina');
  const v = await team(b, B, 'reader');
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, folder: 'Intern', role: 'none' });
  const r = await fetch(`${b.base}/v3/me/export`, { headers: { authorization: `Bearer ${B.token}`, 'x-device': B.device, 'x-device-secret': b.secrets.get(B.device) ?? '' } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition') ?? '', /attachment; filename="backsAIde-Auskunft-/);
  const text = await r.text();
  const d = JSON.parse(text) as { konto: { name: string }; tresore: { name: string; rolle: string }[]; ausnahmen: { ordner?: string; rolle: string }[]; zweiFaktor: { eingeschaltet: boolean } };
  assert.equal(d.konto.name, 'Bettina');
  assert.ok(d.tresore.some((t) => t.name === 'Team' && t.rolle === 'reader'));
  // Since 6.1 (review 6.1, H2) the place of a 'none' exception is not named in the person's own file.
  assert.ok(d.ausnahmen.some((a) => a.ordner === undefined && a.rolle === 'none'));
  assert.ok(!text.includes('Intern'));
  assert.equal(d.zweiFaktor.eingeschaltet, true);
  const mfa = (await b.service.users.mfaFor(B.userId)) as unknown as { state: { secret: string } };
  assert.ok(!text.includes(mfa.state.secret), 'no second-factor secret in the file');
  assert.ok(!text.includes(B.token.split('.')[1] ?? 'x'), 'no key in the file');
  // Admins can make it for another person (in the browser only); others cannot.
  assert.equal((await b.call(b.owner, 'GET', `/v3/users/${B.userId}/export`)).status, 403, 'browser only');
  assert.equal((await b.call(B, 'GET', `/v3/users/${b.owner.userId}/export`)).status, 403);
});

test('finding 10: a server without a 5.x archive says so; only the owner may ask', async () => {
  const b = await boot();
  const B = await b.member('Bernhard');
  assert.equal((await b.call(b.owner, 'GET', '/v3/admin/archive')).body.exists, false);
  assert.equal((await b.call(B, 'GET', '/v3/admin/archive')).status, 403);
});
