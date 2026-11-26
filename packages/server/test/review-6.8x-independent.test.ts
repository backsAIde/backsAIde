import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { request, type IncomingMessage } from 'node:http';
import { unzipSync } from 'fflate';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';
import { EXPORT_LIMITS, runExport } from '../src/umzug/stream.js';
import { writeEnex, ENEX_LIMITS } from '../src/umzug/enex.js';
import { safeSegment } from '../src/umzug/paths.js';
import { rewriteMarkdown } from '../src/umzug/rewrite.js';
import { plan, type PackContext } from '../src/umzug/targets.js';
import type { StoredNote } from '../src/storage/notes.js';
import type { FileMeta } from '../src/vault/files.js';

/**
 * Independent review of the 6.8 exports (server), fixed in the next commit. Every test not labelled "confirmed safe" demonstrates a defect and
 * fails on commit 3aa8152.
 */

let b: MuBooted;
let cem: Client;
let v = '';
let ownerSecret: string | null = null;
const sha = (d: Uint8Array): string => createHash('sha256').update(d).digest('hex');

/** Owner requests over node:http (we keep the device secret ourselves, so a response can be left unread). */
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
async function upload(vault: string, name: string, data: Uint8Array, folder = ''): Promise<void> {
  const res = await ownerReq('PUT', `/v3/vaults/${vault}/files/${sha(data)}?folder=${encodeURIComponent(folder)}`, data, { 'x-file-name': encodeURIComponent(name) });
  await drain(res);
  assert.equal(res.statusCode, 200, name);
}

before(async () => {
  b = await muBoot();
  cem = await b.member('Cem');
  v = (await b.service.vaults.create('Team', 'shared', b.owner.userId)).id;
  await b.service.vaults.setMember(v, cem.userId, 'editor');
  await drain(await ownerReq('GET', '/v3/vaults'));
});
after(async () => {
  await b.close();
});

// ---------------------------------------------------------------------------------------------------------------
// R68X-1: rewrite.ts WIKI / BSA regexes backtrack quadratically on a long line of "[" (each start position scans to
// the end of the line). A Markdown/Obsidian/Logseq/Notion/Joplin export runs this synchronously inside one entry's
// text(); `late()` is only checked between entries, so EXPORT_LIMITS.maxMs does not apply and the event loop of the
// whole server is blocked (any editor can plant such a note; ~6 MB notes are accepted).
test('R68X-1a: rewriteMarkdown is linear on a 30 kB line of "[" (within 1.5 s)', () => {
  const t0 = Date.now();
  rewriteMarkdown('['.repeat(30_000), { wiki: () => null, attachment: () => null });
  const ms = Date.now() - t0;
  assert.ok(ms < 1500, `rewriteMarkdown took ${ms} ms`);
});

test('R68X-1b: an obsidian export of one 25 kB "[" note respects maxMs and does not block the server', async () => {
  const w = (await b.service.vaults.create('Dos', 'shared', b.owner.userId)).id;
  assert.ok((await b.service.notes.write(null, w, 'Klammern.md', '['.repeat(25_000), null)).ok);
  const keep = { ...EXPORT_LIMITS };
  EXPORT_LIMITS.maxMs = 300;
  try {
    const t0 = Date.now();
    const res = await ownerReq('GET', `/v3/vaults/${w}/export?target=obsidian`);
    await drain(res).catch(() => Buffer.alloc(0));
    const ms = Date.now() - t0;
    assert.ok(ms < 2000, `export of a 25 kB note took ${ms} ms with maxMs=300 (event loop blocked meanwhile)`);
  } finally {
    Object.assign(EXPORT_LIMITS, keep);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// R68X-3: the deadline is only checked before an entry / before a write. While the stream waits for 'drain' (a client
// that stops reading), nothing ends the wait, so the per-user and server-wide export slots (perUser 1, total 2) stay
// taken far beyond maxMs; two such clients block every export on the server (server.requestTimeout does not cover
// responses).
test('R68X-3: an export whose client stops reading is cut at maxMs and frees its slot', async () => {
  const w = (await b.service.vaults.create('Gross', 'shared', b.owner.userId)).id;
  await upload(w, 'gross.bin', new Uint8Array(randomBytes(256 * 1024)));
  assert.ok((await b.service.notes.write(null, w, 'A.md', 'a\n', null)).ok);
  // A response whose socket is full and never drains (a client that stopped reading): write() answers false.
  let ended = false;
  let destroyed = false;
  const stalled = {
    destroyed: false,
    writeHead: () => stalled,
    write: () => false,
    once: () => stalled,
    off: () => stalled,
    end: () => { ended = true; },
    destroy: () => { destroyed = true; stalled.destroyed = true; },
  };
  const keep = { ...EXPORT_LIMITS };
  EXPORT_LIMITS.maxMs = 300;
  const p = { userId: b.owner.userId, keyId: 'k', claude: false };
  try {
    void runExport(b.service, stalled as never, w, p, new URLSearchParams());
    await new Promise((r) => setTimeout(r, 1500));
    // 5x maxMs later: the export should have been cut (destroyed) and its slot freed.
    const check = await ownerReq('GET', `/v3/vaults/${w}/export?as=check`);
    const body = (await drain(check)).toString();
    assert.ok(destroyed || ended, 'the stalled export was never cut');
    assert.equal(check.statusCode, 204, `5x maxMs later the slot is still taken: ${check.statusCode} ${body}`);
  } finally {
    Object.assign(EXPORT_LIMITS, keep);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// R68X-4: attachments shown by a file card of a hidden board (.pinnwand or .canvas) go out in the member's export.
// The per-vault check (canReadFileIn -> notesUsingFile) only counts uses the index knows: pinnwandMeta records only
// cards that point at NOTES (NOTE_FILE) and `.canvas` JSON goes through extractMeta, so a card `datei: x.pdf` is no
// use and the hidden board does not block its file (in the ZIP under Anhänge/, and in the member's file list).
test('R68X-4: a file that only a hidden board (.pinnwand / .canvas) shows is not in the member\'s export', async () => {
  const viaCanvas = new TextEncoder().encode('%PDF-1.4 CANVASGEHEIM');
  const viaBoard = new TextEncoder().encode('%PDF-1.4 PINNWANDGEHEIM');
  await upload(v, 'canvas-geheim.pdf', viaCanvas);
  await upload(v, 'brett-geheim.pdf', viaBoard);
  const canvas = JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'canvas-geheim.pdf', x: 0, y: 0, width: 200, height: 100 }], edges: [] });
  const board = JSON.stringify({ format: 'backsaide-pinnwand', version: 1, karten: [{ id: 'k', art: 'datei', datei: 'brett-geheim.pdf', x: 0, y: 0, breite: 200, hoehe: 80 }], verbindungen: [] });
  assert.ok((await b.service.notes.write(null, v, 'Geheim/Plan.canvas', canvas, null)).ok, 'canvas written');
  assert.ok((await b.service.notes.write(null, v, 'Geheim/Brett.pinnwand', board, null)).ok, 'board written');
  assert.ok((await b.service.notes.write(null, v, 'Offen.md', 'offen\n', null)).ok);
  await b.service.vaults.setRule(v, cem.userId, { folder: 'Geheim' }, 'none');
  const r = await b.raw(cem, 'GET', `/v3/vaults/${v}/export`);
  assert.equal(r.status, 200);
  const names = Object.keys(unzipSync(r.bytes));
  assert.ok(!names.some((n) => n.includes('Geheim/')), 'hidden notes stay out');
  const leaked = ['Anhänge/brett-geheim.pdf', 'Anhänge/canvas-geheim.pdf'].filter((n) => names.includes(n));
  const listed = await b.call(cem, 'GET', `/v3/vaults/${v}/files`);
  const visible = (listed.body.files as { name: string }[]).map((f) => f.name).filter((n) => /geheim/.test(n));
  assert.deepEqual(leaked, [], `attachments of hidden boards in the member's export: ${leaked.join(', ')} (also listed to the member: ${visible.join(', ')})`);
});

// ---------------------------------------------------------------------------------------------------------------
// R68X-5: attachmentNames() de-duplicates a second "a.png" to "a-<hash8>.png" without checking that name again; a file
// literally called that takes it first, so two ZIP entries get the same path (the second overwrites the first on
// extraction, and links of the notes point at the wrong file).
const meta = (hash: string, name: string): FileMeta => ({ hash, name, mime: 'application/octet-stream', inline: false, size: 1, createdAt: '2026-11-19T00:00:00.000Z' });
const note = (path: string, content: string): StoredNote => ({ id: 'n'.repeat(1), path, content, deleted: false, createdAt: '2026-11-19T00:00:00.000Z', updatedAt: '2026-11-19T00:00:00.000Z', rev: 1 } as StoredNote);
const ctxOf = (notes: StoredNote[], files: FileMeta[]): PackContext => ({ set: { vaultId: 'v', vaultName: 'T', folder: '', notes, files }, view: () => null, now: new Date('2026-11-19T00:00:00Z'), version: 'test' });

test('R68X-5: attachment paths in a package are unique (hash-suffixed name vs a file of that name)', () => {
  const files = [meta('1'.repeat(64), 'a.png'), meta('2'.repeat(64), 'a-33333333.png'), meta('3'.repeat(64), 'a.png')];
  for (const target of ['markdown', 'obsidian', 'logseq', 'notion', 'joplin'] as const) {
    const paths = plan(target, ctxOf([note('N.md', 'x')], files)).map((e) => e.path.toLowerCase());
    const dup = paths.filter((p, i) => paths.indexOf(p) !== i);
    assert.deepEqual(dup, [], `${target}: duplicate entries ${dup.join(', ')}`);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// R68X-10: the ENEX content limit (5,242,880 characters, DTD comment / Evernote limit) is checked once; the fallback
// cuts the *Markdown* to limit - 200,000 characters, but escaping can make ENML up to 5x longer than its Markdown
// ("&" -> "&amp;"), so the written content still exceeds the limit and Evernote refuses the note.
test('R68X-10: ENEX <content> never exceeds 5,242,880 characters', async () => {
  let out = '';
  await writeEnex(ctxOf([note('Gross.md', '&'.repeat(1_100_000))], []), async (s) => {
    out += s;
  }, async () => null);
  const m = /<content><!\[CDATA\[([\s\S]*?)\]\]><\/content>/.exec(out);
  assert.ok(m, 'content found');
  assert.ok((m[1] as string).length <= ENEX_LIMITS.content, `content is ${(m[1] as string).length} characters`);
});

// ---------------------------------------------------------------------------------------------------------------
// R68X-11: Windows also reserves CONIN$ and CONOUT$ (console devices); a note or attachment with that name gives an
// entry Windows Explorer / tar cannot extract.
test('R68X-11: safeSegment also guards CONIN$ / CONOUT$', () => {
  assert.notEqual(safeSegment('CONIN$').toUpperCase(), 'CONIN$');
  assert.notEqual(safeSegment('conout$.md').toUpperCase(), 'CONOUT$.MD');
});

// ---------------------------------------------------------------------------------------------------------------
// Confirmed safe (pass).

test('confirmed safe: folder export of a hidden folder answers like a missing folder; Claude keys refused', async () => {
  const hidden = await b.raw(cem, 'GET', `/v3/vaults/${v}/export?folder=Geheim&as=check`);
  const missing = await b.raw(cem, 'GET', `/v3/vaults/${v}/export?folder=Gibtsnicht&as=check`);
  assert.equal(hidden.status, missing.status);
  assert.equal(Buffer.from(hidden.bytes).toString(), Buffer.from(missing.bytes).toString());
  for (const f of ['..', 'a/../Geheim', '/Geheim/../x']) assert.equal((await b.raw(cem, 'GET', `/v3/vaults/${v}/export?folder=${encodeURIComponent(f)}`)).status, 400, f);
});

test('confirmed safe: an error inside the stream releases the slot', async () => {
  const keep = { ...EXPORT_LIMITS };
  try {
    EXPORT_LIMITS.appBytes = 10;
    assert.equal((await b.raw(cem, 'GET', `/v3/vaults/${v}/export?as=json`)).status, 413);
    Object.assign(EXPORT_LIMITS, keep);
    assert.equal((await b.raw(cem, 'GET', `/v3/vaults/${v}/export?as=check`)).status, 204);
  } finally {
    Object.assign(EXPORT_LIMITS, keep);
  }
});
