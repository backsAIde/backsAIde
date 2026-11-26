import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { Service } from '../src/service.js';

/**
 * Independent review of 6.1 (second reviewer): attack tests. Each test asserts the SECURE behaviour, so a failing test
 * documents an open finding. See REVIEW-6.1.md at the repository root.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

interface Client { token: string; device: string; userId: string }

async function boot() {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-irv61-'));
  const clock = { t: 1_800_000_000_000 };
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t });
  const first = await service.initialize('Laptop');
  if (!first) throw new Error('no key');
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const secrets = new Map<string, string>();
  const call = async (c: Client, method: string, path: string, body?: unknown, raw?: Buffer, name?: string) => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${c.token}`, 'x-device': c.device, ...(secrets.has(c.device) ? { 'x-device-secret': secrets.get(c.device) as string } : {}), ...(raw ? { 'x-file-name': name ?? 'f' } : { 'content-type': 'application/json' }) },
      ...(raw ? { body: new Uint8Array(raw) } : body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const s = res.headers.get('x-device-secret');
    if (s) secrets.set(c.device, s);
    const text = await res.text();
    let json: Record<string, any> = {};
    try {
      json = JSON.parse(text) as Record<string, any>;
    } catch {
      /* not json */
    }
    return { status: res.status, body: json, text };
  };
  const owner: Client = { token: first.token, device: 'a'.repeat(32), userId: service.users.owner().id };
  let n = 0;
  const member = async (name: string): Promise<Client> => {
    const made = await service.createUser(name, 'member');
    const paired = await fetch(`${base}/v2/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: made.pairing.code, label: name }) });
    const c: Client = { token: ((await paired.json()) as { token: string }).token, device: (++n).toString(16).padStart(32, '7'), userId: made.id };
    const begin = await call(c, 'POST', '/v2/mfa/begin');
    await call(c, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(clock.t / 30000)) });
    clock.t += 30_000;
    return c;
  };
  return { dir, service, call, owner, member };
}

async function team(b: Awaited<ReturnType<typeof boot>>, B: Client, role = 'editor'): Promise<string> {
  const v = (await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault.id as string;
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role })).status, 200);
  return v;
}

test('IR-1: an editor cannot read a picture of a hidden folder by embedding its file name in an own note', async () => {
  const b = await boot();
  const B = await b.member('Bert');
  const v = await team(b, B);
  const bytes = Buffer.from('GEHEIMES BILD VOM VORSTAND');
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/files/${hash}`, undefined, bytes, 'Scan.png')).status, 200);
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Vorstand/Protokoll.md', content: '![[Scan.png]]', baseRev: null });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, folder: 'Vorstand', role: 'none' });
  // Precondition (the fix of H1 holds): hidden at first.
  assert.equal((await b.call(B, 'GET', `/v3/vaults/${v}/files/${hash}`)).status, 404);
  // Attack: B guesses a common file name and embeds it in a note B may write.
  assert.equal((await b.call(B, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Probe.md', content: '![[scan.png]]', baseRev: null })).status, 200);
  const got = await b.call(B, 'GET', `/v3/vaults/${v}/files/${hash}`);
  assert.notEqual(got.text, bytes.toString(), 'the hidden picture must not be readable');
  assert.equal(got.status, 404);
  const list = await b.call(B, 'GET', `/v3/vaults/${v}/files`);
  assert.ok(!list.text.includes(hash), 'the hidden picture must not appear in the file list');
});

test('IR-2: the links of a readable note do not reveal whether a hidden note with that name exists', async () => {
  const b = await boot();
  const B = await b.member('Berta');
  const v = await team(b, B);
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'HR/Kuendigung.md', content: 'vertraulich', baseRev: null });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, folder: 'HR', role: 'none' });
  // B builds the oracle: decoys deep in the tree (lose against a hidden note with fewer folders), and one probe note.
  for (const name of ['Kuendigung', 'Nichtvorhanden']) {
    assert.equal((await b.call(B, 'PUT', `/v3/vaults/${v}/notes`, { path: `x/y/z/${name}.md`, content: 'decoy', baseRev: null })).status, 200);
  }
  const probe = (await b.call(B, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Probe.md', content: '[[Kuendigung]] [[Nichtvorhanden]]', baseRev: null })).body.note.id as string;
  const links = (await b.call(B, 'GET', `/v3/vaults/${v}/notes/${probe}/links`)).body.links as { link: string; status: string }[];
  const status = Object.fromEntries(links.map((l) => [l.link, l.status]));
  // Both targets resolve to B's own decoys for B (as /resolve says); a difference shows the hidden note.
  const r = await b.call(B, 'GET', `/v3/vaults/${v}/resolve?link=Kuendigung&from=Probe.md`);
  assert.equal(r.body.status, 'resolved', '/resolve resolves among readable notes');
  assert.equal(status.Nichtvorhanden, 'resolved');
  assert.equal(status.Kuendigung, status.Nichtvorhanden, 'outgoing links must not differ because of a hidden note');
  const un = (await b.call(B, 'GET', `/v3/vaults/${v}/unresolved`)).body.unresolved as { target: string }[];
  assert.ok(!un.some((u) => u.target === 'Kuendigung'), 'the unresolved list must not differ because of a hidden note');
});

test('IR-3: removing a member also ends what their folder exceptions gave them', async () => {
  const b = await boot();
  const B = await b.member('Bernd');
  const v = await team(b, B, 'reader');
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Projekt/Plan.md', content: 'Plan', baseRev: null });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, folder: 'Projekt', role: 'editor' });
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role: null })).status, 200);
  assert.ok(!b.service.vaults.members(v).some((m) => m.userId === B.userId), 'B is no member any more');
  const list = await b.call(B, 'GET', `/v3/vaults/${v}/notes`);
  assert.equal(list.status, 404, 'a removed member must not see the vault');
  const w = await b.call(B, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Projekt/Plan.md', content: 'von Bernd ueberschrieben', baseRev: null, merge: false });
  assert.notEqual(w.status, 200, 'a removed member must not write');
});

test('IR-4: no debug output left in the index code', async () => {
  const src = await readFile(join(import.meta.dirname, '..', 'src', 'index', 'vault-index.ts'), 'utf8');
  assert.ok(!src.includes('ATTACH-DBG'), 'console.log(ATTACH-DBG) prints the data folder for every vault opened');
});
