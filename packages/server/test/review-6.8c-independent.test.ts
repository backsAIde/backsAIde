import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request, type IncomingMessage } from 'node:http';
import { unzipSync } from 'fflate';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';
import { attachmentNames, safeNotePath } from '../src/export.js';
import { safeSegment } from '../src/umzug/paths.js';

/**
 * Independent review 6.8c (package 6.8: Pinnwand, Ansicht, exports, Umzug). Tests labelled "R68C-n" demonstrate a
 * defect and fail on 49f00ac; tests labelled "control" pass and pin down behaviour that is already correct.
 */

let b: MuBooted;
let cem: Client;
let ownerSecret: string | null = null;
const sha = (d: Uint8Array): string => createHash('sha256').update(d).digest('hex');

function ownerReq(method: string, path: string, body?: Uint8Array, extra: Record<string, string> = {}): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const r = request(b.base + path, {
      method,
      headers: { authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device, ...(ownerSecret ? { 'x-device-secret': ownerSecret } : {}), ...extra },
    }, (res) => {
      const s = res.headers['x-device-secret'];
      if (typeof s === 'string') ownerSecret = s;
      resolve(res);
    });
    r.on('error', reject);
    r.end(body ? Buffer.from(body) : undefined);
  });
}
const drain = async (res: IncomingMessage): Promise<Buffer> => {
  const parts: Buffer[] = [];
  for await (const c of res) parts.push(c as Buffer);
  return Buffer.concat(parts);
};
async function upload(vault: string, name: string, data: Uint8Array, folder = ''): Promise<string> {
  const res = await ownerReq('PUT', `/v3/vaults/${vault}/files/${sha(data)}?folder=${encodeURIComponent(folder)}`, data, { 'x-file-name': encodeURIComponent(name) });
  await drain(res);
  assert.equal(res.statusCode, 200, name);
  return sha(data);
}
const board = (karten: Record<string, unknown>[]): string => JSON.stringify({ format: 'backsaide-pinnwand', version: 1, karten, verbindungen: [] });

before(async () => {
  b = await muBoot();
  cem = await b.member('Cem');
  await drain(await ownerReq('GET', '/v3/vaults'));
});
after(async () => {
  await b.close();
});

/** A fresh shared vault where Cem is an editor without access to the folder "Geheim". */
async function vaultWithHiddenFolder(name: string): Promise<string> {
  const v = (await b.service.vaults.create(name, 'shared', b.owner.userId)).id;
  await b.service.vaults.setMember(v, cem.userId, 'editor');
  assert.ok((await b.service.notes.write(null, v, 'Offen.md', 'offen\n', null)).ok);
  await b.service.vaults.setRule(v, cem.userId, { folder: 'Geheim' }, 'none');
  return v;
}

async function memberSees(v: string, fileName: string): Promise<{ inExport: boolean; listed: boolean }> {
  const r = await b.raw(cem, 'GET', `/v3/vaults/${v}/export`);
  assert.equal(r.status, 200);
  const names = Object.keys(unzipSync(r.bytes));
  assert.ok(!names.some((n) => n.includes('Geheim/')), 'hidden notes stay out');
  const listed = await b.call(cem, 'GET', `/v3/vaults/${v}/files`);
  return { inExport: names.includes(`Anhänge/${fileName}`), listed: (listed.body.files as { name: string }[]).some((f) => f.name === fileName) };
}

// ---------------------------------------------------------------------------------------------------------------
// Control: a hidden Markdown note that embeds a picture keeps it out of the member's export and file list (IR-1 rule).
test('control: a picture that only a hidden NOTE embeds is not exported or listed to the member', async () => {
  const v = await vaultWithHiddenFolder('Ctl');
  await upload(v, 'notiz-geheim.png', new TextEncoder().encode('\x89PNG notiz-geheim'));
  assert.ok((await b.service.notes.write(null, v, 'Geheim/Notiz.md', '![[notiz-geheim.png]]\n', null)).ok);
  assert.deepEqual(await memberSees(v, 'notiz-geheim.png'), { inExport: false, listed: false });
});

// Control: R68X-4 (file cards of a hidden board) stays fixed.
test('control: a picture that a hidden board shows in a FILE card is not exported or listed', async () => {
  const v = await vaultWithHiddenFolder('Ctl2');
  await upload(v, 'datei-geheim.png', new TextEncoder().encode('\x89PNG datei-geheim'));
  assert.ok((await b.service.notes.write(null, v, 'Geheim/Brett.pinnwand', board([{ id: 'k', art: 'datei', datei: 'datei-geheim.png', x: 0, y: 0, breite: 200, hoehe: 80 }]), null)).ok);
  assert.deepEqual(await memberSees(v, 'datei-geheim.png'), { inExport: false, listed: false });
});

// ---------------------------------------------------------------------------------------------------------------
// R68C-1: a TEXT card of a board is rendered with the reading view's renderer (Cards.tsx `Markdown`, renderContext with
// the attachment list), so `![[x.png]]` or `![](bsa:HASH)` in a text card shows the picture exactly like a note does.
// pinnwandMeta (core/pinnwand/meta.ts) counts only `art: datei` cards ("Text cards do not count"), so a hidden board
// that embeds a picture in a text card does NOT keep it hidden: it goes into the member's export, file list and file
// download, and an editor locked out of the board may delete the picture (DELETE /files checks notesUsingFile too).
test('R68C-1a: a picture that only a hidden board embeds in a TEXT card (wiki embed) stays hidden', async () => {
  const v = await vaultWithHiddenFolder('Text1');
  await upload(v, 'text-geheim.png', new TextEncoder().encode('\x89PNG text-geheim'));
  assert.ok((await b.service.notes.write(null, v, 'Geheim/Brett.pinnwand', board([{ id: 't', art: 'text', text: 'Plan\n\n![[text-geheim.png]]', x: 0, y: 0, breite: 200, hoehe: 80 }]), null)).ok);
  assert.deepEqual(await memberSees(v, 'text-geheim.png'), { inExport: false, listed: false }, 'text-card embed of a hidden board leaks');
});

test('R68C-1b: a picture that only a hidden board embeds in a TEXT card (bsa: link) stays hidden', async () => {
  const v = await vaultWithHiddenFolder('Text2');
  const hash = await upload(v, 'bsa-geheim.png', new TextEncoder().encode('\x89PNG bsa-geheim'));
  assert.ok((await b.service.notes.write(null, v, 'Geheim/Brett.pinnwand', board([{ id: 't', art: 'text', text: `![](bsa:${hash})`, x: 0, y: 0, breite: 200, hoehe: 80 }]), null)).ok);
  const got = await b.raw(cem, 'GET', `/v3/vaults/${v}/files/${hash}`);
  assert.notEqual(got.status, 200, 'member downloads the picture of a hidden board');
  assert.deepEqual(await memberSees(v, 'bsa-geheim.png'), { inExport: false, listed: false });
});

// Same gap for the background picture of a GROUP card (`hintergrund`, shown by Cards.tsx and exported by boardSvg).
test('R68C-1c: the background picture of a group card of a hidden board stays hidden', async () => {
  const v = await vaultWithHiddenFolder('Gruppe');
  await upload(v, 'hg-geheim.png', new TextEncoder().encode('\x89PNG hg-geheim'));
  assert.ok((await b.service.notes.write(null, v, 'Geheim/Brett.pinnwand', board([{ id: 'g', art: 'gruppe', titel: 'G', hintergrund: 'hg-geheim.png', x: 0, y: 0, breite: 400, hoehe: 300 }]), null)).ok);
  assert.deepEqual(await memberSees(v, 'hg-geheim.png'), { inExport: false, listed: false });
});

test('R68C-1d: an editor locked out of a board cannot delete the picture its text card shows', async () => {
  const v = await vaultWithHiddenFolder('Loeschen');
  const hash = await upload(v, 'loesch-geheim.png', new TextEncoder().encode('\x89PNG loesch-geheim'));
  assert.ok((await b.service.notes.write(null, v, 'Geheim/Brett.pinnwand', board([{ id: 't', art: 'text', text: '![[loesch-geheim.png]]', x: 0, y: 0, breite: 200, hoehe: 80 }]), null)).ok);
  const del = await b.raw(cem, 'DELETE', `/v3/vaults/${v}/files/${hash}`);
  assert.equal(del.status, 403, `member deleted the picture of a hidden board (${del.status})`);
});

// ---------------------------------------------------------------------------------------------------------------
// R68C-2: the old hand-over route (/v2/export, export.ts) still names entries with its own cleaners, which miss what
// the 6.8 cleaner (umzug/paths.ts safeSegment) was hardened against in R68B-7 / R68X-11: Windows device names and bidi
// format controls. A note "CON.md" or an attachment "rechnung‮fdp.exe" keeps that name in the ZIP.
test('R68C-2a: /v2/export note paths avoid Windows device names (as safeSegment does)', () => {
  assert.equal(safeSegment('CON.md'), '_CON.md', 'control: the 6.8 cleaner');
  const p = safeNotePath('Ordner/CON.md', new Set());
  assert.notEqual(p.split('/').pop()?.toLowerCase(), 'con.md', `old route writes ${p}`);
});

test('R68C-2b: /v2/export attachment names drop bidi controls (as safeSegment does)', () => {
  const evil = 'rechnung‮fdp.exe';
  assert.ok(!/\p{Cf}/u.test(safeSegment(evil)), 'control: the 6.8 cleaner');
  const name = attachmentNames([{ hash: 'a'.repeat(64), name: evil }]).get('a'.repeat(64)) ?? '';
  assert.ok(!/\p{Cf}/u.test(name), `old route keeps a bidi override: ${JSON.stringify(name)}`);
});
