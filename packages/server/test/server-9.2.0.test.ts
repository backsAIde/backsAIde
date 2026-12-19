import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { HELP_SLOTS, MODULES, PRESETS } from '@backsaide/core';
import { BACKUP_INCLUDE } from '../src/backup.js';
import { createHttpServer } from '../src/http.js';
import { uiHandler } from '../src/ui.js';
import { INVITE_MAX_OPEN } from '../src/app/invites.js';
import { ImportError } from '@backsaide/importer';
import { serviceSink } from '../src/webimport.js';
import { boot, destroyPeers, type Booted } from './support/collab-boot.js';

/**
 * 9.2.0 (owner, 19.12.2026), taken over from the probe server: invitation links on an ordinary server, a limit for
 * attachments per vault (none unless an admin sets one), example notes for new people (only in the new, empty vault),
 * and help videos an admin uploads without a new build (not in the backup).
 */

after(() => destroyPeers());
const open: Booted[] = [];
after(async () => {
  for (const b of open) await b.close();
});

async function start(probe = false): Promise<Booted> {
  const b = await boot(undefined, (clock) => ({ probe, probeNow: () => clock.t }));
  open.push(b);
  return b;
}

/** A browser session of the owner (the admin routes are browser only). */
async function browser(b: Booted): Promise<Record<string, string>> {
  const r = await fetch(`${b.base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: b.owner.token }) });
  assert.equal(r.status, 200);
  const sid = /bsa_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1];
  assert.ok(sid);
  return { cookie: `bsa_session=${sid}`, origin: b.base };
}

async function req(b: Booted, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const raw = body instanceof Uint8Array;
  const r = await fetch(b.base + path, { method, headers: { ...(raw ? {} : { 'content-type': 'application/json' }), ...headers }, ...(body === undefined ? {} : { body: raw ? (body as unknown as BodyInit) : JSON.stringify(body) }) });
  const text = await r.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  return { status: r.status, body: parsed };
}

const notePaths = (b: Booted, userId: string): string[] => b.service.notes.list(null, b.service.personalVault(userId)).filter((n) => !n.deleted).map((n) => n.path).sort();

describe('9.2.0 invitation links on an ordinary server', () => {
  it('admin makes a link; the page checks and redeems it once; pairing codes for browser and app', async () => {
    const b = await start();
    const admin = await browser(b);
    const made = await req(b, 'POST', '/v3/admin/invites', { label: 'für Paula', linkDays: 3, examples: true }, admin);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const token = made.body.token as string;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    // Only the hash is stored, never the link.
    assert.ok(!JSON.stringify(b.service.users.directory.data.invites).includes(token));
    const ok = await req(b, 'POST', '/v3/invite/check', { token });
    assert.equal(ok.status, 200);
    const r = await req(b, 'POST', '/v3/invite/redeem', { token, name: 'Paula' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok((r.body.pairing as { code: string }).code);
    assert.ok((r.body.app as { code: string }).code);
    const paula = b.service.users.users().find((u) => u.name === 'Paula');
    assert.ok(paula && paula.role === 'member');
    assert.deepEqual(notePaths(b, paula.id), ['Ideen.md', 'Projekte/Gartenfest.md', 'Rundgang.md', 'Willkommen.md']);
    // Once only.
    assert.equal((await req(b, 'POST', '/v3/invite/redeem', { token, name: 'Paula 2' })).body.error, 'invite_used');
    const list = await req(b, 'GET', '/v3/admin/invites', undefined, admin);
    const row = (list.body.invites as { state: string; name?: string; label?: string }[])[0];
    assert.equal(row?.state, 'eingelöst');
    assert.equal(row?.name, 'Paula');
  });

  it('without example notes the vault stays empty; expired, revoked and wrong links fail', async () => {
    const b = await start();
    const admin = await browser(b);
    const plain = await req(b, 'POST', '/v3/admin/invites', { linkDays: 1, examples: false }, admin);
    const r = await req(b, 'POST', '/v3/invite/redeem', { token: plain.body.token, name: 'Leer' });
    assert.equal(r.status, 201);
    const leer = b.service.users.users().find((u) => u.name === 'Leer');
    assert.ok(leer);
    assert.deepEqual(notePaths(b, leer.id), []);

    const old = await req(b, 'POST', '/v3/admin/invites', { linkDays: 1 }, admin);
    b.clock.t += 2 * 86_400_000;
    assert.equal((await req(b, 'POST', '/v3/invite/check', { token: old.body.token })).body.error, 'invite_expired');

    const gone = await req(b, 'POST', '/v3/admin/invites', { linkDays: 2 }, admin);
    assert.equal((await req(b, 'DELETE', `/v3/admin/invites/${gone.body.id as string}`, undefined, admin)).status, 200);
    assert.equal((await req(b, 'POST', '/v3/invite/check', { token: gone.body.token })).body.error, 'invite_invalid');
    assert.equal((await req(b, 'POST', '/v3/invite/check', { token: 'x'.repeat(43) })).body.error, 'invite_invalid');
    assert.equal((await req(b, 'POST', '/v3/admin/invites', { linkDays: 8 }, admin)).status, 400);
  });

  it('only admins in the browser; never an app key; at most the open limit', async () => {
    const b = await start();
    assert.equal((await b.call(b.owner, 'POST', '/v3/admin/invites', {})).status, 403);
    const m = await b.member('Mia');
    assert.equal((await b.call(m, 'GET', '/v3/admin/invites')).status, 403);
    const admin = await browser(b);
    for (let i = 0; i < INVITE_MAX_OPEN; i++) assert.equal((await req(b, 'POST', '/v3/admin/invites', {}, admin)).status, 201);
    assert.equal((await req(b, 'POST', '/v3/admin/invites', {}, admin)).status, 409);
  });

  it('wrong tries are limited per sender', async () => {
    const b = await start();
    let last = 0;
    for (let i = 0; i < 25; i++) last = (await req(b, 'POST', '/v3/invite/check', { token: 'y'.repeat(43) })).status;
    assert.equal(last, 429);
  });

  it('the member limit holds and leaves the link usable', async () => {
    const b = await start();
    const admin = await browser(b);
    const made = await req(b, 'POST', '/v3/admin/invites', {}, admin);
    await b.service.users.setMaxMembers(b.service.users.users().length);
    const r = await req(b, 'POST', '/v3/invite/redeem', { token: made.body.token, name: 'Zuviel' });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.error, 'member_limit');
    assert.equal((await req(b, 'POST', '/v3/invite/check', { token: made.body.token })).status, 200);
  });

  it('a probe server keeps its own invitations: the ordinary routes answer invites_off', async () => {
    const b = await start(true);
    assert.equal((await req(b, 'POST', '/v3/invite/check', { token: 'x'.repeat(43) })).body.error, 'invites_off');
  });
});

describe('9.2.0 attachment limit per vault', () => {
  it('none by default; with a limit new files over it get 507, files already there stay', async () => {
    const b = await start();
    assert.equal(b.service.users.vaultFilesMax(), null);
    const admin = await browser(b);
    const v = b.service.personalVault(b.owner.userId);
    const up = async (bytes: Buffer): Promise<number> => (await fetch(`${b.base}/v3/vaults/${v}/files/${createHash('sha256').update(bytes).digest('hex')}`, { method: 'PUT', headers: { ...admin, 'x-file-name': 'a.bin' }, body: new Uint8Array(bytes) })).status;
    const big = Buffer.alloc(700_000, 1);
    assert.equal(await up(big), 200);
    const shown = await req(b, 'GET', '/v3/admin/speicher', undefined, admin);
    assert.equal(shown.status, 200, JSON.stringify(shown.body));
    assert.equal(shown.body.vaultMaxMb, null);
    assert.equal((await req(b, 'PUT', '/v3/admin/speicher', { vaultMaxMb: 1 }, admin)).status, 200);
    assert.equal(await up(Buffer.alloc(500_000, 2)), 507);
    // The same file again counts nothing.
    assert.equal(await up(big), 200);
    assert.equal(await up(Buffer.alloc(100_000, 3)), 200);
    assert.equal((await req(b, 'PUT', '/v3/admin/speicher', { vaultMaxMb: 0 }, admin)).status, 400);
    assert.equal((await req(b, 'PUT', '/v3/admin/speicher', { vaultMaxMb: null }, admin)).status, 200);
    assert.equal(await up(Buffer.alloc(500_000, 2)), 200);
    assert.equal((await b.call(b.owner, 'PUT', '/v3/admin/speicher', { vaultMaxMb: 5 })).status, 403);
  });

  it('the limit holds for the web import too (security review 9.2.0)', async () => {
    const b = await start();
    const admin = await browser(b);
    assert.equal((await req(b, 'PUT', '/v3/admin/speicher', { vaultMaxMb: 1 }, admin)).status, 200);
    const sink = serviceSink(b.service);
    const data = Buffer.alloc(1_200_000, 7);
    const hash = createHash('sha256').update(data).digest('hex');
    await assert.rejects(sink.putFile(hash, data, 'gross.bin', ''), (e) => e instanceof ImportError && /voll/.test(e.message));
    assert.equal(b.service.vaults.hasFile(hash, b.service.ownerVault), false);
    const small = Buffer.alloc(1000, 8);
    await sink.putFile(createHash('sha256').update(small).digest('hex'), small, 'klein.bin', '');
  });
});

describe('9.2.0 example notes', () => {
  it('a failing step leaves no half account behind (security review 9.2.0)', async () => {
    const b = await start();
    const before = b.service.users.users().length;
    const pairings = b.service.pairings as unknown as { create: (...a: unknown[]) => Promise<unknown> };
    const real = pairings.create.bind(pairings);
    pairings.create = () => Promise.reject(new Error('disk full'));
    try {
      await assert.rejects(b.service.createUser('Halb', 'member', true), /disk full/);
    } finally {
      pairings.create = real;
    }
    assert.equal(b.service.users.users().length, before);
    assert.ok(!b.service.users.users().some((u) => u.name === 'Halb'));
  });

  it('only when asked, only in the new vault', async () => {
    const b = await start();
    const before = notePaths(b, b.owner.userId);
    const admin = await browser(b);
    const a = await req(b, 'POST', '/v3/users', { name: 'Anna', role: 'member', examples: true }, admin);
    assert.equal(a.status, 201, JSON.stringify(a.body));
    const c = await req(b, 'POST', '/v3/users', { name: 'Carl', role: 'member' }, admin);
    assert.equal(c.status, 201);
    assert.equal(notePaths(b, a.body.id as string).length, 4);
    assert.deepEqual(notePaths(b, c.body.id as string), []);
    assert.deepEqual(notePaths(b, b.owner.userId), before);
  });
});

describe('9.2.0 help videos', () => {
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(200, 7)]);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 5)]);

  it('a place for every tab; upload checks format and size; delete; served by the page and in front of the built-in', async () => {
    const b = await start();
    const admin = await browser(b);
    // The owner's browser here; an app key of the same owner would bind the device (tested at the end).
    const list = await req(b, 'GET', '/v3/hilfe', undefined, admin);
    assert.equal(list.status, 200);
    const slots = list.body.slots as { id: string; video: boolean; builtin: boolean }[];
    assert.equal(slots.length, HELP_SLOTS.length);
    assert.equal(slots.find((s) => s.id === 'notizen')?.video, false);
    assert.equal(slots.find((s) => s.id === 'erste-anmeldung')?.builtin, true);

    assert.equal((await req(b, 'PUT', '/v3/admin/hilfe/notizen/video', new Uint8Array(jpg), admin)).body.error, 'help_format');
    assert.equal((await req(b, 'PUT', '/v3/admin/hilfe/gibtsnicht/video', new Uint8Array(mp4), admin)).body.error, 'help_slot');
    assert.equal((await req(b, 'PUT', '/v3/admin/hilfe/notizen/video', new Uint8Array(mp4), admin)).status, 200);
    assert.equal((await req(b, 'PUT', '/v3/admin/hilfe/notizen/bild', new Uint8Array(jpg), admin)).status, 200);
    assert.equal((await req(b, 'PUT', '/v3/admin/hilfe/erste-anmeldung/video', new Uint8Array(mp4), admin)).status, 200);
    const after1 = (await req(b, 'GET', '/v3/hilfe', undefined, admin)).body.slots as { id: string; video: boolean; still: boolean; uploaded: boolean }[];
    assert.deepEqual(after1.find((s) => s.id === 'notizen'), { ...after1.find((s) => s.id === 'notizen'), video: true, still: true, uploaded: true });

    // The page serves the upload, also with a byte range, and before the built-in video.
    const srv = createHttpServer(b.service, uiHandler((p) => b.service.hilfe.file(p)));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    try {
      const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
      const got = await fetch(`${base}/hilfe/notizen.mp4`);
      assert.equal(got.status, 200);
      assert.deepEqual(Buffer.from(await got.arrayBuffer()), mp4);
      const part = await fetch(`${base}/hilfe/notizen.mp4`, { headers: { range: 'bytes=4-7' } });
      assert.equal(part.status, 206);
      assert.equal(part.headers.get('content-range'), `bytes 4-7/${mp4.length}`);
      assert.equal(Buffer.from(await part.arrayBuffer()).toString('latin1'), 'ftyp');
      const tag = got.headers.get('etag') ?? '';
      assert.equal((await fetch(`${base}/hilfe/notizen.mp4`, { headers: { 'if-none-match': tag } })).status, 304);
      assert.deepEqual(Buffer.from(await (await fetch(`${base}/hilfe/erste-anmeldung.mp4`)).arrayBuffer()), mp4);
      assert.equal((await fetch(`${base}/hilfe/..%2Fkeys.json`)).status === 200, false);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }

    assert.equal((await req(b, 'DELETE', '/v3/admin/hilfe/notizen/video', undefined, admin)).status, 200);
    const after2 = (await req(b, 'GET', '/v3/hilfe', undefined, admin)).body.slots as { id: string; video: boolean }[];
    assert.equal(after2.find((s) => s.id === 'notizen')?.video, false);
    // Not with an app key, not for a member; a member reads the list.
    assert.equal((await b.call(b.owner, 'DELETE', '/v3/admin/hilfe/notizen/bild')).status, 403);
    const m = await b.member('Mia');
    assert.equal((await b.call(m, 'DELETE', '/v3/admin/hilfe/notizen/bild')).status, 403);
    assert.equal((await b.call(m, 'GET', '/v3/hilfe')).status, 200);
    // Public like the videos (the application page has a place); an admin taking the module back empties every place.
    const pub = await req(b, 'GET', '/v3/hilfe');
    assert.equal(pub.status, 200);
    assert.equal((pub.body.slots as { id: string; video: boolean }[]).find((s) => s.id === 'erste-anmeldung')?.video, true);
    assert.equal((await req(b, 'PUT', '/v3/admin/modules', { modules: { hilfe: false } }, admin)).status, 200);
    assert.ok(((await req(b, 'GET', '/v3/hilfe')).body.slots as { video: boolean }[]).every((s) => !s.video));
  });

  it('the videos stay out of the backup; the module is in every preset and needs no release', async () => {
    const b = await start();
    const admin = await browser(b);
    await req(b, 'PUT', '/v3/admin/hilfe/notizen/video', new Uint8Array(mp4), admin);
    assert.ok((await readdir(join(b.dir, 'hilfe'))).includes('notizen.mp4'));
    assert.ok(!(BACKUP_INCLUDE as readonly string[]).some((e) => e === 'hilfe' || e.startsWith('hilfe/')));
    const mod = MODULES.find((m) => m.id === 'hilfe');
    assert.ok(mod && !('newSince' in mod && mod.newSince));
    for (const p of Object.values(PRESETS)) assert.ok((p as readonly string[]).includes('hilfe'));
  });
});
