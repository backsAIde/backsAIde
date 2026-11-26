import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as Y from 'yjs';
import { strFromU8, unzipSync } from 'fflate';
import { CANVAS_LIMITS, applyCanvasToY, canonicalPinnwand, emptyPinnwand, parsePinnwand, serializePinnwand } from '@backsaide/core';
import { canvasKind, checkCanvasUpdate } from '../src/collab/kinds.js';
import { streamExport } from '../src/export.js';
import { EXPORT_LIMITS, runExport } from '../src/umzug/stream.js';
import { safeSegment } from '../src/umzug/paths.js';
import { FAST, TestPeer, boot, destroyPeers, until, type Booted, type Client as CollabClient } from './support/collab-boot.js';
import { muBoot, type Client, type MuBooted } from './support/mu-boot.js';

/**
 * Independent review 6.8b (server). Tests named "R68B-n" reproduce a finding and FAIL on the 6.8.0 candidate; tests
 * named "control" check that an attack is blocked and pass.
 */

after(() => destroyPeers());

const sha = (d: Uint8Array): string => createHash('sha256').update(d).digest('hex');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// =============================================================================================== exports (muBoot)

let m: MuBooted;
let cem: Client;
let v = '';

async function upload(c: Client, vault: string, name: string, data: Uint8Array, folder = ''): Promise<void> {
  const r = await m.raw(c, 'PUT', `/v3/vaults/${vault}/files/${sha(data)}?folder=${encodeURIComponent(folder)}`, data, { 'x-file-name': encodeURIComponent(name) });
  assert.equal(r.status, 200, `upload ${name}: ${Buffer.from(r.bytes).toString()}`);
}

const write = async (vault: string, path: string, content: string): Promise<void> => {
  const r = await m.service.notes.write(null, vault, path, content, null);
  assert.ok(r.ok, path);
};

before(async () => {
  m = await muBoot();
  cem = await m.member('Cem');
  await m.call(m.owner, 'GET', '/v3/vaults');
  v = (await m.service.vaults.create('Team', 'shared', m.owner.userId)).id;
  await m.service.vaults.setMember(v, cem.userId, 'editor');
});
after(async () => {
  await m.close();
});

// ---------------------------------------------------------------------------------------------- R68B-1 (ENEX DoS)

test('R68B-1 (server): an ENEX export of a note with one long heading line respects maxMs (no event-loop block)', async () => {
  const w = (await m.service.vaults.create('Enex', 'shared', m.owner.userId)).id;
  // Any editor can write this: "# a", 15,000 spaces, "b" (15 kB). core/export/markdown.ts HEADING backtracks.
  await write(w, 'Titel.md', `# a${' '.repeat(15_000)}b\n`);
  const keep = { ...EXPORT_LIMITS };
  EXPORT_LIMITS.maxMs = 300;
  try {
    const t0 = Date.now();
    await m.raw(m.owner, 'GET', `/v3/vaults/${w}/export?target=enex`).catch(() => undefined);
    const ms = Date.now() - t0;
    assert.ok(ms < 1500, `ENEX export of a 15 kB note took ${ms} ms with maxMs=300 (the whole server was blocked meanwhile)`);
  } finally {
    Object.assign(EXPORT_LIMITS, keep);
  }
});

// ---------------------------------------------------------------------------------------------- R68B-6 (rename)

test('control: a hidden .canvas board that got its name by a rename (.md -> .canvas) keeps its attachment out of exports', async () => {
  const secret = new TextEncoder().encode('%PDF-1.4 UMBENANNTGEHEIM');
  await upload(m.owner, v, 'umbenannt-geheim.pdf', secret);
  await write(v, 'Geheim/Brett.md', JSON.stringify({ nodes: [{ id: 'a', type: 'file', file: 'umbenannt-geheim.pdf', x: 0, y: 0, width: 200, height: 100 }], edges: [] }));
  const n = m.service.notes.read(null, v, 'Geheim/Brett.md');
  assert.ok(n);
  const moved = await m.service.notes.move(null, v, 'Geheim/Brett.md', 'Geheim/Brett.canvas', n.rev);
  assert.ok(moved.ok, 'renamed');
  await write(v, 'Offen.md', 'offen\n');
  await m.service.vaults.setRule(v, cem.userId, { folder: 'Geheim' }, 'none');
  const r = await m.raw(cem, 'GET', `/v3/vaults/${v}/export?target=obsidian`);
  assert.equal(r.status, 200);
  const names = Object.keys(unzipSync(r.bytes));
  assert.ok(!names.some((x) => x.includes('Geheim/')), 'hidden notes stay out');
  const listed = await m.call(cem, 'GET', `/v3/vaults/${v}/files`);
  const visible = (listed.body.files as { name: string }[]).map((f) => f.name).filter((x) => x === 'umbenannt-geheim.pdf');
  assert.ok(!names.includes('Anhänge/umbenannt-geheim.pdf'), `the attachment only a hidden (renamed) board shows is in the member's export (also listed to the member: ${visible.join(', ') || 'no'})`);
});

// ---------------------------------------------------------------------------------------------- R68B-7 (old route)

test('R68B-6: the old /v2/export counts as an export (one per person): a v3 export meanwhile is refused', async () => {
  const pv = m.service.personalVault(m.owner.userId);
  await upload(m.owner, pv, 'gross.bin', new Uint8Array(64 * 1024).fill(7));
  await write(pv, 'Mein.md', 'x\n');
  // A client that stopped reading: the old route waits for "drain" forever (no deadline, no close handler).
  const closers: (() => void)[] = [];
  const stalled = {
    destroyed: false,
    writableNeedDrain: true,
    writeHead: () => stalled,
    write: () => false,
    once: (ev: string, f: () => void) => {
      if (ev === 'close') closers.push(f);
      return stalled;
    },
    on: () => stalled,
    end: () => undefined,
    destroy: () => undefined,
  };
  const p = { userId: m.owner.userId, keyId: 'k', claude: false };
  void streamExport(m.service, stalled as never, pv, p as never);
  await sleep(100);
  const check = await m.raw(m.owner, 'GET', `/v3/vaults/${pv}/export?as=check`);
  assert.equal(check.status, 429, `a stalled /v2/export holds no export slot (got ${check.status}); the old route has no per-person limit and no deadline`);
  // Cleanup (added when fixing): the client goes away, the export ends and frees its slot for the tests after this one.
  for (const f of closers.splice(0)) f();
  await sleep(50);
  assert.equal((await m.raw(m.owner, 'GET', `/v3/vaults/${pv}/export?as=check`)).status, 204, 'a closed client frees the slot');
});

// ---------------------------------------------------------------------------------------------- R68B-7 (bidi in ZIP names)

test('R68B-7: ZIP entry names drop bidi/format controls (U+202E spoofs the extension, as fixed for downloads in R68-9)', async () => {
  assert.ok(!/\p{Cf}/u.test(safeSegment('Rechnung‮fdp.exe')), 'safeSegment keeps U+202E');
  const w = (await m.service.vaults.create('Bidi', 'shared', m.owner.userId)).id;
  await upload(m.owner, w, 'Rechnung‮fdp.exe', new Uint8Array([0x4d, 0x5a, 0, 0]));
  await write(w, 'N.md', '![[Rechnung‮fdp.exe]]\n');
  const r = await m.raw(m.owner, 'GET', `/v3/vaults/${w}/export`);
  const names = Object.keys(unzipSync(r.bytes));
  const bad = names.filter((n) => /\p{Cf}/u.test(n));
  assert.deepEqual(bad, [], `entries with format controls: ${bad.map((n) => JSON.stringify(n)).join(', ')} (shown as "Rechnungexe.pdf")`);
});

// ---------------------------------------------------------------------------------------------- control: ACL in all targets

test('control: a member\'s export in every target carries nothing of a hidden folder (content, tags, properties, views, boards, attachments)', async () => {
  const w = (await m.service.vaults.create('Acl', 'shared', m.owner.userId)).id;
  await m.service.vaults.setMember(w, cem.userId, 'editor');
  const pic = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  await upload(m.owner, w, 'geheimbild.png', pic, 'Geheim');
  await write(w, 'Geheim/Plan.md', '---\nwert: GEHEIMWERT\n---\nGEHEIMTEXT #geheimtag\n![[geheimbild.png]]\n');
  await write(w, 'Offen.md', '---\nwert: offen\n---\nSiehe [[Plan]] und [[Fehlt]] und ![[Plan]]\n');
  await write(w, 'Alle.base', 'views:\n  - type: table\n    name: Alle\n    order:\n      - file.name\n      - wert\n      - file.tags\n');
  await write(w, 'Brett.pinnwand', serializePinnwand({ ...emptyPinnwand(), nodes: [{ id: 'k', fields: [['id', 'k'], ['art', 'datei'], ['datei', 'Geheim/Plan.md'], ['x', 0], ['y', 0], ['breite', 100], ['hoehe', 100]] }] }));
  await m.service.vaults.setRule(w, cem.userId, { folder: 'Geheim' }, 'none');
  for (const target of ['markdown', 'obsidian', 'logseq', 'notion', 'joplin', 'enex']) {
    const r = await m.raw(cem, 'GET', `/v3/vaults/${w}/export?target=${target}`);
    assert.equal(r.status, 200, target);
    const texts = target === 'enex' ? { 'x.enex': strFromU8(r.bytes) } : Object.fromEntries(Object.entries(unzipSync(r.bytes)).map(([k, d]) => [k, strFromU8(d)]));
    for (const [name, text] of Object.entries(texts)) {
      for (const bad of ['GEHEIMTEXT', 'GEHEIMWERT', 'geheimtag']) assert.ok(!text.includes(bad), `${target}: ${name} contains ${bad}`);
      assert.ok(!name.includes('Geheim') && !name.includes('geheimbild'), `${target}: entry ${name}`);
    }
    if (target === 'enex') assert.ok(!texts['x.enex']?.includes('<resource>'), 'no resource of a hidden picture');
  }
});

test('control: ZIP entry names never leave the package (traversal, absolute, drive, device, controls)', async () => {
  const w = (await m.service.vaults.create('Namen', 'shared', m.owner.userId)).id;
  for (const p of ['a/../../b.md', 'CON.md', ' .. /x.md', 'nul.txt.md', 'Anhänge/x.md', 'LIES-MICH.txt', 'aux/b.md', 'x\u0001y.md', 'dot./ende .md']) {
    await m.service.notes.write(null, w, p, `${p}\n`, null).catch(() => undefined);
  }
  await upload(m.owner, w, '..\\..\\evil.exe', new Uint8Array([1, 2, 3]));
  await upload(m.owner, w, '/etc/passwd', new Uint8Array([4, 5, 6]));
  for (const target of ['markdown', 'obsidian', 'logseq', 'notion', 'joplin']) {
    const r = await m.raw(m.owner, 'GET', `/v3/vaults/${w}/export?target=${target}`);
    assert.equal(r.status, 200, target);
    const names = Object.keys(unzipSync(r.bytes));
    const seen = new Set<string>();
    for (const n of names) {
      assert.ok(!n.startsWith('/') && !n.includes('\\') && !/^[a-z]:/i.test(n), `${target}: ${n}`);
      for (const part of n.split('/')) {
        assert.ok(part !== '' && part !== '.' && part !== '..' && !/^[. ]|[. ]$/.test(part), `${target}: part "${part}" of ${n}`);
        assert.ok(!/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(part), `${target}: device name ${n}`);
        assert.ok(!/[\u0000-\u001f<>:"|?*]/.test(part), `${target}: reserved character in ${n}`);
      }
      assert.ok(!seen.has(n.toLowerCase()), `${target}: duplicate ${n}`);
      seen.add(n.toLowerCase());
    }
  }
});

// =============================================================================================== boards (collab boot)

const BOARD = serializePinnwand({
  ...emptyPinnwand(),
  nodes: [
    { id: 'a', fields: [['id', 'a'], ['art', 'text'], ['text', 'Alpha'], ['x', 0], ['y', 0], ['breite', 200], ['hoehe', 60]] },
    { id: 'b', fields: [['id', 'b'], ['art', 'text'], ['text', 'Beta'], ['x', 300], ['y', 0], ['breite', 200], ['hoehe', 60]] },
  ],
  edges: [{ id: 'e', fields: [['id', 'e'], ['von', 'a'], ['nach', 'b']] }],
});

async function team(b: Booted) {
  const bea = await b.member('Bea');
  const id0 = (await b.service.vaults.create('Team', 'shared', b.owner.userId)).id;
  await b.service.vaults.setMember(id0, bea.userId, 'editor');
  const put = async (path: string, content: string): Promise<string> => {
    const r = await b.service.notes.write(null, id0, path, content, null);
    assert.ok(r.ok);
    return r.note.id;
  };
  return { v: id0, bea, put };
}

const stored = (b: Booted, vault: string, id: string) => b.service.vaults.store(vault).getById(id);

/** A live edit by `who`; waits until the room wrote (or 1.5 s), then disconnects. */
async function liveEdit(b: Booted, who: CollabClient, vault: string, id: string, edit: (d: Y.Doc) => void): Promise<void> {
  const rev = stored(b, vault, id)?.rev;
  const P = new TestPeer(b, who, vault, id);
  assert.equal(await P.connect(), 101);
  edit(P.doc);
  await until(() => stored(b, vault, id)?.rev !== rev, 1500, 'written back').catch(() => undefined);
  await sleep(200);
  P.destroy();
  await sleep(250);
}

/** Room and client documents of a board, as the room holds it and as an editor got it. */
function pair(text = BOARD): { room: Y.Doc; client: Y.Doc; sv: Uint8Array } {
  const room = new Y.Doc();
  applyCanvasToY(room, parsePinnwand(text), Y);
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(room));
  return { room, client, sv: Y.encodeStateVector(client) };
}

// ---------------------------------------------------------------------------------------------- R68B-2 (delete format)

test('R68B-2a: the live check refuses deleting "format" (a delete set is not checked); the board would stop being a board', () => {
  const { room, client, sv } = pair();
  client.getMap('canvas').delete('f:format');
  const u = Y.encodeStateAsUpdate(client, sv);
  const check = checkCanvasUpdate(u, room);
  Y.applyUpdate(room, u);
  assert.ok(!check.ok || canonicalPinnwand(canvasKind.serialize(room)) !== null, 'accepted a deletion whose result is no valid Pinnwand');
});

test('R68B-2b: after a writer deleted "format" live, the board can still be edited live by everybody', async () => {
  const b = await boot(FAST);
  try {
    const { v: vault, bea, put } = await team(b);
    const id = await put('Plan.pinnwand', BOARD);
    await liveEdit(b, bea, vault, id, (d) => d.getMap('canvas').delete('f:format'));
    // The owner opens the board later (three tries, a second apart) and edits a card: that should be written.
    const codes: number[] = [];
    let text = '';
    for (let attempt = 0; attempt < 3 && !/"Neu"/.test(text); attempt++) {
      await sleep(1000);
      const rev = stored(b, vault, id)?.rev;
      const P = new TestPeer(b, b.owner, vault, id);
      const code = await P.connect();
      await sleep(400);
      codes.push(P.closeCode || code);
      if (code === 101 && P.closeCode === 0) {
        (P.doc.getMap('nodes').get('a') as Y.Map<unknown>).set('f:text', 'Neu');
        await until(() => stored(b, vault, id)?.rev !== rev, 1500, 'written').catch(() => undefined);
      }
      P.destroy();
      text = stored(b, vault, id)?.content ?? '';
    }
    assert.match(text, /"Neu"/, `the owner's edit was never stored in 3 opens (close codes ${codes.join(', ')}): live editing of the board is dead`);
    assert.notEqual(canonicalPinnwand(text), null, 'stored board is valid');
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------- R68B-3 (depth 21)

test('R68B-3: a j: field nested 21 deep (the format allows 20) is refused live', () => {
  const { room, client, sv } = pair();
  let deep: unknown = 1;
  for (let i = 0; i < CANVAS_LIMITS.depth + 1; i++) deep = { a: deep };
  (client.getMap('nodes').get('a') as Y.Map<unknown>).set('j:tief', JSON.stringify(deep));
  const u = Y.encodeStateAsUpdate(client, sv);
  const check = checkCanvasUpdate(u, room);
  Y.applyUpdate(room, u);
  assert.ok(!check.ok || canonicalPinnwand(canvasKind.serialize(room)) !== null, 'accepted a value nested deeper than the format allows: the room\'s board is no valid Pinnwand');
});

// ---------------------------------------------------------------------------------------------- R68B-4 (size estimate)

test('R68B-4: the live size limit holds for text that JSON escapes (control characters count 6x in the file)', () => {
  const { room, client } = pair();
  const realNow = Date.now;
  let t = realNow();
  Date.now = () => t;
  try {
    for (let round = 0; round < 3; round++) {
      const sv = Y.encodeStateVector(client);
      (client.getMap('nodes').get('a') as Y.Map<unknown>).set(`f:t${round}`, '\u0001'.repeat(200_000));
      const u = Y.encodeStateAsUpdate(client, sv);
      // What Room.handle does per writer update (room.ts: check, then size + inserted against maxChars 1.5 M).
      const check = checkCanvasUpdate(u, room);
      if (check.ok && canvasKind.size(room) + check.inserted <= CANVAS_LIMITS.chars) Y.applyUpdate(room, u);
      t += 2000;
    }
  } finally {
    Date.now = realNow;
  }
  const text = canvasKind.serialize(room);
  assert.ok(text.length <= CANVAS_LIMITS.chars, `the room accepted a board of ${text.length} characters (limit ${CANVAS_LIMITS.chars}); canon() is null, it can never be stored`);
});

// ---------------------------------------------------------------------------------------------- R68B-5 (escape in j:)

test('R68B-5: a lone-surrogate escape inside a j: field makes every later open rewrite the file (no rewrite without change)', async () => {
  const b = await boot(FAST);
  try {
    const { v: vault, bea, put } = await team(b);
    const id = await put('Halb.pinnwand', BOARD);
    await liveEdit(b, bea, vault, id, (d) => (d.getMap('nodes').get('a') as Y.Map<unknown>).set('j:zusatz', '{"x":"\\ud83d"}'));
    const rev = stored(b, vault, id)?.rev;
    for (let round = 0; round < 2; round++) {
      const P = new TestPeer(b, b.owner, vault, id);
      assert.equal(await P.connect(), 101);
      await sleep(300);
      P.destroy();
      await sleep(400);
    }
    assert.equal(stored(b, vault, id)?.rev, rev, 'merely opening the board wrote a new revision');
  } finally {
    await b.close();
  }
});

// ---------------------------------------------------------------------------------------------- controls (boards)

test('control: the live check refuses the R68-3 attacks (f:karten, f:format, more than 64 fields)', () => {
  for (const edit of [
    (d: Y.Doc) => d.getMap('canvas').set('f:karten', 'x'),
    (d: Y.Doc) => d.getMap('canvas').set('f:format', 'kaputt'),
    (d: Y.Doc) => d.getMap('canvas').set('j:verbindungen', '[]'),
    (d: Y.Doc) => {
      const n = d.getMap('nodes').get('a') as Y.Map<unknown>;
      for (let i = 0; i < CANVAS_LIMITS.fields + 2; i++) n.set(`f:f${i}`, i);
    },
  ]) {
    const { room, client, sv } = pair();
    client.transact(() => edit(client));
    assert.equal(checkCanvasUpdate(Y.encodeStateAsUpdate(client, sv), room).ok, false);
  }
});

test('control: a reader cannot delete a card live (4403, file unchanged)', async () => {
  const b = await boot(FAST);
  try {
    const { v: vault, put } = await team(b);
    const cleo = await b.member('Cleo');
    await b.service.vaults.setMember(vault, cleo.userId, 'reader');
    const id = await put('Lesen.pinnwand', BOARD);
    const P = new TestPeer(b, cleo, vault, id);
    assert.equal(await P.connect(), 101);
    P.doc.getMap('nodes').delete('a');
    const code = await Promise.race([P.closed(), sleep(1500).then(() => 0)]);
    assert.equal(code, 4403);
    await sleep(300);
    assert.equal(stored(b, vault, id)?.content, BOARD);
  } finally {
    await b.close();
  }
});

void runExport;
