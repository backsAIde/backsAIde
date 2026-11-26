import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backgroundRequest } from '../src/api/rest/router.js';
import { openKeyring } from '../src/app/keyrings.js';
import { Keystore } from '../src/crypto/keystore.js';
import { createHttpServer } from '../src/http.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { Service } from '../src/service.js';
import { NoteStore } from '../src/storage/notes.js';
import { UI_CSP } from '../src/ui.js';
import { UI_ASSETS } from '../src/ui-assets.generated.js';

/**
 * Findings of the independent review of 6.1 (attack tests of the reviewer, turned into tests that must hold). Each one
 * failed on the code before its fix.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

interface Client { token: string; device: string; userId: string }

async function boot() {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-rv61-'));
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
    const c: Client = { token: ((await paired.json()) as { token: string }).token, device: (++n).toString(16).padStart(32, '1'), userId: made.id };
    const begin = await call(c, 'POST', '/v2/mfa/begin');
    await call(c, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(clock.t / 30000)) });
    clock.t += 30_000;
    return c;
  };
  return { dir, service, call, owner, member };
}

async function team(b: Awaited<ReturnType<typeof boot>>, B: Client, role = 'editor'): Promise<string> {
  const v = (await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault.id as string;
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role });
  return v;
}

test('H1: a picture embedded by name (![[name]]) in a hidden folder is neither readable nor deletable for the locked-out person', async () => {
  const b = await boot();
  const B = await b.member('Bert');
  const v = await team(b, B);
  const bytes = Buffer.from('GEHEIMES BILD');
  const hash = createHash('sha256').update(bytes).digest('hex');
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/files/${hash}`, undefined, bytes, 'geheim.png')).status, 200);
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Geheim/Plan.md', content: '![[Geheim.PNG]]', baseRev: null });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, folder: 'Geheim', role: 'none' });
  const list = await b.call(B, 'GET', `/v3/vaults/${v}/files`);
  assert.ok(!list.text.includes(hash), 'not listed');
  assert.equal((await b.call(B, 'GET', `/v3/vaults/${v}/files/${hash}`)).status, 404, 'not readable');
  assert.equal((await b.call(B, 'DELETE', `/v3/vaults/${v}/files/${hash}`)).status, 403, 'not deletable');
  assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${v}/files/${hash}`)).status, 200);
});

test('H2: the information file of a person does not name what is hidden from them; the admin file does', async () => {
  const b = await boot();
  const B = await b.member('Berta');
  const v = await team(b, B, 'reader');
  const n = (await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'HR/Kuendigung-Bert.md', content: 'x', baseRev: null })).body.note;
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, noteId: n.id, role: 'none' });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, folder: 'Vorstand-Geheim', role: 'none' });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, folder: 'Offen', role: 'editor' });
  const own = await b.call(B, 'GET', '/v3/me/export');
  assert.equal(own.status, 200);
  assert.ok(!own.text.includes('Kuendigung'), 'no hidden note path');
  assert.ok(!own.text.includes('Vorstand-Geheim'), 'no hidden folder name');
  assert.ok(own.text.includes('Offen'), 'what may be read is named');
  assert.equal((own.body.ausnahmen as unknown[]).length, 3, 'every exception is listed');
  const admin = await b.service.personalData(B.userId, true);
  assert.ok(JSON.stringify(admin).includes('HR/Kuendigung-Bert.md'), 'the admin sees the full picture');
});

test('M1: a change of key that failed after a member left is done at the next start', async () => {
  const b = await boot();
  const B = await b.member('Bernd');
  const v = await team(b, B);
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: 'Text', baseRev: null });
  const ks = await Keystore.load(join(b.dir, 'keys.json'));
  const u = await ks.unlock(B.token, false);
  const oldKey = (await openKeyring(b.dir, B.userId, u?.dataKey ?? Buffer.alloc(32))).get(v) as Buffer;
  const vs = b.service.vaults as unknown as { rotate(id: string): Promise<void> };
  const orig = vs.rotate.bind(vs);
  vs.rotate = () => Promise.reject(new Error('disk full'));
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role: null })).status, 500);
  vs.rotate = orig;
  assert.equal(b.service.vaults.vault(v)?.rotatePending, true, 'the due change is recorded');
  await b.service.close();
  const again = new Service({ dataDir: b.dir });
  await again.initialize('x');
  assert.ok(typeof (await again.authenticate(b.owner.token, '10.0.0.2')) === 'object');
  await assert.rejects(NoteStore.open(join(b.dir, 'vaults', v, 'notes'), oldKey), 'the leaver\'s key no longer opens the vault');
  assert.equal(again.vaults.vault(v)?.rotatePending, undefined);
  assert.equal(again.vaults.store(v).get('Plan.md')?.content, 'Text');
  await again.close();
});

test('M1: two members leaving at once give two complete changes of key (one at a time)', async () => {
  const b = await boot();
  const B = await b.member('Bea');
  const C = await b.member('Cleo');
  const D = await b.member('Dora');
  const v = await team(b, B);
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${C.userId}`, { role: 'editor' });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${D.userId}`, { role: 'reader' });
  await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'A.md', content: 'bleibt', baseRev: null });
  await Promise.all([b.service.vaults.setMember(v, B.userId, null), b.service.vaults.setMember(v, C.userId, null)]);
  const ks = await Keystore.load(join(b.dir, 'keys.json'));
  const d = await ks.unlock(D.token, false);
  const key = (await openKeyring(b.dir, D.userId, d?.dataKey ?? Buffer.alloc(32))).get(v) as Buffer;
  assert.deepEqual((await NoteStore.open(join(b.dir, 'vaults', v, 'notes'), key)).list().map((n) => n.content), ['bleibt']);
  assert.equal(b.service.vaults.store(v).get('A.md')?.content, 'bleibt');
});

test('L3: the event stream of a vault does not keep a browser session alive', () => {
  assert.equal(backgroundRequest('GET', '/v3/vaults/0123456789abcdef/events'), true);
  assert.equal(backgroundRequest('GET', '/v3/vaults/0123456789abcdef/notes'), false);
});

test('L6: header and page use the same CSP; scripts only from this server', () => {
  const html = Buffer.from(UI_ASSETS['/index.html']?.data ?? '', 'base64').toString('utf8');
  assert.ok(html.includes(`content="${UI_CSP}"`));
  assert.match(UI_CSP, /script-src 'self';/);
  // Review 6.9c (R69C-4): blob: only for workers (extension page parts run in a Worker started from a Blob inside their
  // srcdoc frame, which inherits this policy); never for scripts, styles, images or connections.
  const directives = UI_CSP.split(';').map((d) => d.trim());
  assert.ok(directives.includes("worker-src 'self' blob:"));
  assert.ok(!/unsafe-eval|blob:|https?:/.test(directives.filter((d) => !d.startsWith('worker-src ')).join('; ')));
  assert.ok(!/https?:|data:|unsafe/.test(directives.find((d) => d.startsWith('worker-src ')) ?? ''));
});
