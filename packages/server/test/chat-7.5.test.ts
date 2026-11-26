import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { copyFile, mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Service } from '../src/service.js';
import { ChatLog } from '../src/storage/chat.js';
import { loadSqlite, snapshotSqlite } from '../src/storage/sqlite.js';
import { encrypt } from '../src/crypto/envelope.js';
import { automaticBackup, readArchive, writeBackupFile } from '../src/backup.js';
import { cleanChatText, CHAT_RATE } from '../src/app/chat.js';
import { TestPeer, boot, destroyPeers, until, type Booted, type Client } from './support/collab-boot.js';

/**
 * 7.5 "Tresor-Chat": the rights matrix (owner, editor, reader, outsider, removed member, personal vault, Claude and
 * reserve keys), encryption at rest with the vault key and its own AAD, retention (hourly, at the start, setting it),
 * limits (length, rate), presence without leaking paths, the change of the vault key (also after a crash), deleting
 * the vault, and the event stream that ends when the vault is lost.
 */

after(() => destroyPeers());

const DAY = 86_400_000;

/** The vault's current data key (test only: to open the chat file the way the server does). */
const keyOf = (b: Booted, v: string): Buffer => (b.service.vaults as unknown as { open: Map<string, { key: Buffer }> }).open.get(v)!.key;

async function team(b: Booted) {
  const made = await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' });
  const v = (made.body.vault as { id: string }).id;
  const editor = await b.member('Erika');
  const reader = await b.member('Rudi');
  const outsider = await b.member('Otto');
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${editor.userId}`, { role: 'editor' })).status, 200);
  assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${reader.userId}`, { role: 'reader' })).status, 200);
  return { v, editor, reader, outsider };
}

const chat = (b: Booted, c: Client, v: string, text: string) => b.call(c, 'POST', `/v3/vaults/${v}/chat`, { text });
const texts = async (b: Booted, c: Client, v: string): Promise<string[]> => {
  const r = await b.call(c, 'GET', `/v3/vaults/${v}/chat`);
  assert.equal(r.status, 200);
  return (r.body.messages as { text: string }[]).map((m) => m.text);
};

async function allFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) out.push(...(await allFiles(p)));
    else out.push(p);
  }
  return out;
}

const sqlite = loadSqlite()!;

/** Columns, rows and marks of a chat file, read with a connection of its own. */
function sqliteRows(file: string): { columns: string[]; rows: { seq: number; id: string; body: Uint8Array }[]; marks: { app: number; version: number } } {
  const db = new sqlite.DatabaseSync(file);
  try {
    const columns = (db.prepare('PRAGMA table_info(messages)').all() as { name: string }[]).map((c) => c.name);
    const rows = db.prepare('SELECT seq, id, body FROM messages ORDER BY seq').all() as { seq: number; id: string; body: Uint8Array }[];
    const app = Number((db.prepare('PRAGMA application_id').get() as { application_id: number }).application_id);
    const version = Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
    return { columns, rows, marks: { app, version } };
  } finally {
    db.close();
  }
}

function sqliteExec(file: string, sql: string): void {
  const db = new sqlite.DatabaseSync(file);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

/** A chat.bin as the first 7.5 builds wrote it (one JSON file). */
function legacyChat(vaultId: string, key: Buffer, msgs: { id: string; seq: number; at: number; from: string; name: string; text: string }[], reads: Record<string, number>): string {
  const state = { next: msgs.length + 1, reads };
  return JSON.stringify({
    v: 1,
    s: encrypt(key, Buffer.from(JSON.stringify(state)), Buffer.from(`backsaide:chat:state:${vaultId}`)).toString('base64'),
    m: msgs.map((m) => ({ i: m.id, b: encrypt(key, Buffer.from(JSON.stringify(m)), Buffer.from(`backsaide:chat:msg:${vaultId}:${m.id}`)).toString('base64') })),
  });
}

/** The bytes of the chat file and its -wal/-shm (whatever exists). */
async function chatBytes(file: string): Promise<Buffer> {
  const parts: Buffer[] = [];
  for (const f of [file, `${file}-wal`, `${file}-shm`]) parts.push(await readFile(f).catch(() => Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/** An open event stream of the vault; collects what comes. */
async function stream(b: Booted, c: Client, v: string) {
  const ctl = new AbortController();
  const res = await fetch(`${b.base}/v3/vaults/${v}/events`, { headers: b.headers(c), signal: ctl.signal });
  const got = { text: '', ended: false, status: res.status };
  const reader = res.body?.getReader();
  void (async () => {
    try {
      for (;;) {
        const r = await reader!.read();
        if (r.done) break;
        got.text += Buffer.from(r.value).toString('utf8');
      }
    } catch {
      /* aborted */
    }
    got.ended = true;
  })();
  return { got, stop: () => ctl.abort() };
}

test('7.5 chat: rights matrix (members read and write, readers too; outsiders, personal vaults, Claude and reserve keys never)', async () => {
  const b = await boot();
  try {
    const { v, editor, reader, outsider } = await team(b);
    assert.equal((await chat(b, b.owner, v, 'Hallo vom Besitzer')).status, 201);
    assert.equal((await chat(b, editor, v, 'Hallo von Erika')).status, 201);
    assert.equal((await chat(b, reader, v, 'Leser darf schreiben')).status, 201);
    for (const c of [b.owner, editor, reader]) assert.deepEqual(await texts(b, c, v), ['Hallo vom Besitzer', 'Hallo von Erika', 'Leser darf schreiben']);
    // Outsider: the vault does not exist for them.
    for (const [m, p, body] of [['GET', '/chat', undefined], ['POST', '/chat', { text: 'x' }], ['GET', '/presence', undefined], ['PUT', '/chat/settings', { days: 5 }], ['POST', '/chat/read', { seq: 1 }]] as const) {
      const r = await b.call(outsider, m, `/v3/vaults/${v}${p}`, body);
      assert.equal(r.status, 404, `${m} ${p}`);
      assert.equal(JSON.stringify(r.body).includes('Hallo'), false);
    }
    // A personal vault has no chat.
    const own = ((await b.call(b.owner, 'GET', '/v3/vaults')).body.vaults as { id: string; kind: string }[]).find((x) => x.kind === 'personal')!.id;
    assert.equal((await chat(b, b.owner, own, 'privat')).status, 404);
    assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${own}/chat`)).status, 404);
    // Claude key of the owner, with write rights on the vault for Claude: refused all the same.
    const claude = await b.service.addToken('Claude', { mcp: true, userId: b.owner.userId });
    await b.service.vaults.setClaudeRule(claude.id, v, '', 'write');
    const cc: Client = { token: claude.token, device: '', userId: b.owner.userId };
    for (const [m, p] of [['GET', '/chat'], ['POST', '/chat'], ['GET', '/presence']] as const) {
      const r = await b.call(cc, m, `/v3/vaults/${v}${p}`, m === 'POST' ? { text: 'von Claude' } : undefined);
      assert.equal(r.status, 403, `claude ${m} ${p} ${JSON.stringify(r.body)}`);
      assert.equal(r.body.error, 'mcp_key');
    }
    // MCP has no chat tool.
    const tools = await fetch(`${b.base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${claude.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal(/chat/i.test(await tools.text()), false);
    // A Claude principal is refused by the service itself too.
    assert.equal(b.service.chat.allowed({ userId: b.owner.userId, keyId: claude.id, claude: true }, v), false);
    assert.throws(() => b.service.chat.presence({ userId: b.owner.userId, keyId: claude.id, claude: true }, v));
    // Reserve key: refused before any vault route.
    const reserve = (await b.call(b.owner, 'POST', '/v2/reserve')).body.token as string;
    const rc: Client = { token: reserve, device: 'd'.repeat(32), userId: b.owner.userId };
    assert.equal((await b.call(rc, 'GET', `/v3/vaults/${v}/chat`)).status, 403);
    assert.equal((await chat(b, rc, v, 'reserve')).status, 403);
    // Removed member: gone at once.
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${editor.userId}`, { role: null })).status, 200);
    assert.equal((await b.call(editor, 'GET', `/v3/vaults/${v}/chat`)).status, 404);
    assert.equal((await chat(b, editor, v, 'noch da?')).status, 404);
    // The others still read Erika's message (it stays until the retention removes it).
    assert.ok((await texts(b, b.owner, v)).includes('Hallo von Erika'));
  } finally {
    await b.close();
  }
});

test('7.5 chat: only the sender deletes a message; sender and time on every message; read markers and unread count', async () => {
  const b = await boot();
  try {
    const { v, editor, reader } = await team(b);
    const m = (await chat(b, editor, v, 'meine Nachricht')).body.message as { id: string; seq: number; name: string; at: string; mine: boolean };
    assert.equal(m.name, 'Erika');
    assert.equal(m.mine, true);
    assert.ok(Date.parse(m.at) > 0);
    const seen = (await b.call(b.owner, 'GET', `/v3/vaults/${v}/chat`)).body;
    assert.equal(seen.unread, 1);
    assert.equal((seen.messages as { mine: boolean }[])[0]?.mine, false);
    assert.equal((await b.call(b.owner, 'POST', `/v3/vaults/${v}/chat/read`, { seq: m.seq })).body.unread, 0);
    assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${v}/chat`)).body.unread, 0);
    assert.equal((await b.call(reader, 'GET', `/v3/vaults/${v}/chat`)).body.unread, 1);
    // A reader may not delete Erika's message (the owner moderates instead since 7.5.1, see review-7.5.1.test.ts).
    assert.equal((await b.call(reader, 'DELETE', `/v3/vaults/${v}/chat/${m.id}`)).status, 403);
    assert.equal((await b.call(editor, 'DELETE', `/v3/vaults/${v}/chat/${m.id}`)).status, 200);
    assert.deepEqual(await texts(b, b.owner, v), []);
    assert.equal((await b.call(editor, 'DELETE', `/v3/vaults/${v}/chat/${m.id}`)).status, 404);
    // `after` gives only newer messages.
    await chat(b, editor, v, 'eins');
    const two = (await chat(b, editor, v, 'zwei')).body.message as { seq: number };
    await chat(b, editor, v, 'drei');
    assert.deepEqual(((await b.call(b.owner, 'GET', `/v3/vaults/${v}/chat?after=${two.seq}`)).body.messages as { text: string }[]).map((x) => x.text), ['drei']);
    // Art. 15: the person's own messages are in their data file; an admin's copy names only how many.
    const mine = (await b.service.personalData(editor.userId)).chatNachrichten as { tresor: string; text: string }[];
    assert.deepEqual(mine.map((x) => [x.tresor, x.text]), [['Team', 'eins'], ['Team', 'zwei'], ['Team', 'drei']]);
    assert.deepEqual((await b.service.personalData(editor.userId, true)).chatNachrichten, { anzahl: 3 });
    assert.deepEqual((await b.service.personalData(reader.userId)).chatNachrichten, []);
  } finally {
    await b.close();
  }
});

test('7.5 chat: length, empty, control characters, rate limit per person', async () => {
  assert.equal(cleanChatText('  a\r\nb‮c\u0007 '), 'a\nbc');
  assert.equal(cleanChatText('x\n\n\n\n\n\ny'), 'x\n\n\ny');
  const b = await boot();
  try {
    const { v, editor, reader } = await team(b);
    assert.equal((await chat(b, editor, v, 'ä'.repeat(2000))).status, 201);
    const long = await chat(b, editor, v, 'ä'.repeat(2001));
    assert.equal(long.status, 413);
    assert.equal(long.body.maxChars, 2000);
    assert.equal((await chat(b, editor, v, '   \n ')).status, 400);
    assert.equal((await b.call(editor, 'POST', `/v3/vaults/${v}/chat`, { text: 42 })).status, 400);
    assert.equal((await b.call(editor, 'POST', `/v3/vaults/${v}/chat`, { text: 'x'.repeat(100_000) })).status, 413);
    // The burst: then 429 for this person, not for others.
    let ok = 0;
    let refused = 0;
    for (let i = 0; i < CHAT_RATE.burst + 3; i++) {
      const r = await chat(b, reader, v, `Nachricht ${i}`);
      if (r.status === 201) ok++;
      else if (r.status === 429) refused++;
    }
    assert.equal(ok, CHAT_RATE.burst);
    assert.equal(refused, 3);
    assert.equal((await chat(b, b.owner, v, 'ich darf noch')).status, 201);
    // Plain text is kept as text (no HTML, links stay text; rendering is the page's business, as text nodes).
    const html = (await chat(b, b.owner, v, '<img src=x onerror=alert(1)> https://example.org [[Plan]]')).body.message as { text: string };
    assert.equal(html.text, '<img src=x onerror=alert(1)> https://example.org [[Plan]]');
  } finally {
    await b.close();
  }
});

test('7.5 chat: messages are encrypted at rest with the vault key and bound to vault and message id', async () => {
  const b = await boot();
  try {
    const { v, editor } = await team(b);
    const secret = `Streng-Geheim-${randomBytes(6).toString('hex')}`;
    assert.equal((await chat(b, editor, v, secret)).status, 201);
    const file = join(b.dir, 'vaults', v, 'chat.sqlite');
    // The -wal holds the newest message until the next checkpoint: it is searched as well as the file.
    const names = await allFiles(join(b.dir, 'vaults', v));
    assert.ok(names.some((f) => f.endsWith('chat.sqlite-wal')), names.join(', '));
    for (const f of await allFiles(b.dir)) {
      const body = await readFile(f);
      assert.equal(body.includes(secret), false, f);
      assert.equal(body.includes(Buffer.from(secret, 'utf16le')), false, f);
      assert.equal(/chat\.sqlite/.test(f) && (body.includes('Erika') || body.includes(editor.userId)), false, `sender not in plain: ${f}`);
    }
    // Only the random ids and the running numbers are plain; the file is marked as ours with its schema.
    const raw = sqliteRows(file);
    assert.deepEqual(raw.columns, ['seq', 'id', 'body']);
    assert.equal(raw.rows.length, 1);
    assert.deepEqual(raw.marks, { app: 0x62736169, version: 1 });
    // A message moved under another id (or another vault) is not accepted.
    const key = randomBytes(32);
    const tmp = await mkdtemp(join(tmpdir(), 'bsa-chat-'));
    const tf = join(tmp, 'chat.sqlite');
    const log = await ChatLog.open(tf, v, key);
    await log.add({ at: Date.now(), from: 'u', name: 'U', text: 'hallo' });
    await log.add({ at: Date.now(), from: 'u', name: 'U', text: 'zwei' });
    log.close();
    sqliteExec(tf, `UPDATE messages SET id = '${'f'.repeat(16)}' WHERE seq = 1`);
    const swapped = await ChatLog.open(tf, v, key);
    assert.deepEqual(swapped.all.map((m) => m.text), ['zwei'], 'id swapped: dropped');
    swapped.close();
    assert.equal(sqliteRows(tf).rows.length, 1, 'the row that can never be shown is deleted');
    const other = await ChatLog.open(tf, 'a'.repeat(16), key);
    assert.equal(other.all.length, 0, 'other vault: refused');
    other.close();
    // A file that cannot be opened is put aside, never read as an empty chat over it.
    assert.equal(sqliteRows(`${tf}.bad`).rows.length, 1);
    await writeFile(join(tmp, 'kaputt.sqlite'), 'das ist keine Datenbank, sondern Text, und er ist länger als der Kopf einer SQLite-Datei es wäre');
    const broken = await ChatLog.open(join(tmp, 'kaputt.sqlite'), v, key);
    assert.equal(broken.all.length, 0);
    broken.close();
    assert.match(await readFile(join(tmp, 'kaputt.sqlite.bad'), 'utf8'), /keine Datenbank/);
  } finally {
    await b.close();
  }
});

test('7.5 chat: retention, default 30 days, set by owners only, expired messages removed (read, hourly round, start)', async () => {
  const b = await boot();
  try {
    const { v, editor, reader } = await team(b);
    const r0 = await b.call(editor, 'GET', `/v3/vaults/${v}/chat`);
    assert.equal(r0.body.retentionDays, 30);
    assert.equal(r0.body.maySetRetention, false);
    assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${v}/chat`)).body.maySetRetention, true);
    assert.equal((await b.call(editor, 'PUT', `/v3/vaults/${v}/chat/settings`, { days: 7 })).status, 403);
    assert.equal((await b.call(reader, 'PUT', `/v3/vaults/${v}/chat/settings`, { days: 7 })).status, 403);
    for (const days of [0, 366, 1.5, '7']) assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/chat/settings`, { days })).status, 400, String(days));
    await chat(b, editor, v, 'alt');
    // 31 days later: not shown any more, and the hourly round deletes it from the disk.
    const t0 = Date.now();
    b.service.chat.now = () => t0 + 31 * DAY;
    assert.deepEqual(await texts(b, b.owner, v), []);
    assert.equal(await b.service.chat.purgeAll(), 1);
    assert.equal(b.service.vaults.chat(v)?.all.length, 0);
    b.service.chat.now = Date.now;
    // A shorter retention: a notice of the server, then older messages go.
    await chat(b, editor, v, 'vor drei Tagen');
    const log = b.service.vaults.chat(v)!;
    (log.all[log.all.length - 1] as { at: number }).at = Date.now() - 3 * DAY;
    const set = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/chat/settings`, { days: 2 });
    assert.equal(set.status, 200);
    assert.equal(set.body.retentionDays, 2);
    const after = (await b.call(reader, 'GET', `/v3/vaults/${v}/chat`)).body;
    assert.equal(after.retentionDays, 2);
    const msgs = after.messages as { text: string; sys?: { kind: string; days: number }; name: string }[];
    assert.deepEqual(msgs.map((m) => m.sys), [{ kind: 'retention', days: 2 }]);
    assert.equal(msgs[0]?.name.length ? true : false, true);
    // System notices cannot be deleted, not even by who caused them.
    const sysId = (after.messages as { id: string }[])[0]!.id;
    assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/chat/${sysId}`)).status, 403);
    // At the start: a message that expired while the server was off is gone after opening.
    const stale = b.service.vaults.chat(v)!;
    await stale.add({ at: Date.now() - 10 * DAY, from: editor.userId, name: 'Erika', text: 'überfällig beim Start' }); // written with the old time
    const reopened = await ChatLog.open(join(b.dir, 'vaults', v, 'chat.sqlite'), v, keyOf(b, v));
    assert.ok(reopened.all.some((m) => m.text === 'überfällig beim Start'));
    assert.equal(await reopened.purge(Date.now(), 2), 1);
    reopened.close();
  } finally {
    await b.close();
  }
});

test('7.5 chat: the server deletes expired messages when it starts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-chat-start-'));
  const s1 = new Service({ dataDir: dir });
  const first = await s1.initialize('Laptop');
  assert.ok(first);
  const owner = s1.users.owner().id;
  const vault = await s1.vaults.create('Team', 'shared', owner);
  const p = { userId: owner, keyId: '', claude: false };
  await s1.chat.post(p, vault.id, 'bleibt');
  const log = s1.vaults.chat(vault.id)!;
  await log.add({ at: Date.now() - 40 * DAY, from: owner, name: 'x', text: 'zu alt' });
  await log.add({ at: Date.now(), from: owner, name: 'x', text: 'schreibt die Datei' });
  await s1.close();
  const s2 = new Service({ dataDir: dir });
  await s2.initialize('Laptop');
  const auth = await s2.authenticate(first.token, 'test');
  assert.ok(auth);
  assert.deepEqual(s2.vaults.chat(vault.id)?.all.map((m) => m.text), ['bleibt', 'schreibt die Datei']);
  await s2.close();
});

test('7.5 chat: a change of the vault key re-encrypts the chat; a change cut short by a crash is finished at the start', async () => {
  const b = await boot();
  try {
    const { v, editor } = await team(b);
    await chat(b, b.owner, v, 'vor dem Schlüsselwechsel');
    // Deleted before the change: its rows must not survive in a free page either.
    const gone = (await chat(b, b.owner, v, 'gelöscht vor dem Wechsel')).body.message as { id: string };
    const file = join(b.dir, 'vaults', v, 'chat.sqlite');
    const oldBodies = sqliteRows(file).rows.map((r) => Buffer.from(r.body));
    assert.equal((await b.call(b.owner, 'DELETE', `/v3/vaults/${v}/chat/${gone.id}`)).status, 200);
    // The deleted message is gone from the file and its -wal at once (zeroed, -wal emptied), not only after the change.
    assert.equal((await chatBytes(file)).includes(oldBodies[1]!.subarray(0, 28)), false, 'deleted message left on disk');
    const oldKey = Buffer.from(keyOf(b, v));
    // Erika leaves: the vault gets a new key.
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${editor.userId}`, { role: null })).status, 200);
    const newKey = keyOf(b, v);
    assert.equal(oldKey.equals(newKey), false);
    // No row of the old key is left anywhere: file, its free pages, -wal, -shm (the ciphertext and its 28-byte head).
    const disk = await chatBytes(file);
    assert.equal(oldBodies.length, 2);
    for (const body of oldBodies) {
      assert.equal(disk.includes(body), false, 'old ciphertext left');
      assert.equal(disk.includes(body.subarray(0, 28)), false, 'old iv and tag left');
    }
    const probe = await mkdtemp(join(tmpdir(), 'bsa-chat-probe-'));
    for (const n of ['a.sqlite', 'b.sqlite']) await snapshotSqlite(file, join(probe, n));
    const a = await ChatLog.open(join(probe, 'a.sqlite'), v, oldKey);
    assert.equal(a.all.length, 0, 'the old key opens nothing');
    a.close();
    const bb = await ChatLog.open(join(probe, 'b.sqlite'), v, newKey);
    assert.deepEqual(bb.all.map((m) => m.text), ['vor dem Schlüsselwechsel']);
    bb.close();
    assert.deepEqual(await texts(b, b.owner, v), ['vor dem Schlüsselwechsel']);
  } finally {
    await b.close();
  }
  // Crash between recording the new key and writing the chat: the file is still under the old key.
  const tmp = await mkdtemp(join(tmpdir(), 'bsa-chat-crash-'));
  const k1 = randomBytes(32);
  const k2 = randomBytes(32);
  const vid = 'b'.repeat(16);
  const tf = join(tmp, 'chat.sqlite');
  const l1 = await ChatLog.open(tf, vid, k1);
  await l1.add({ at: Date.now(), from: 'u', name: 'U', text: 'unter altem Schlüssel' });
  l1.close();
  const k1Bodies = sqliteRows(tf).rows.map((r) => Buffer.from(r.body));
  const l2 = await ChatLog.open(tf, vid, k2, k1);
  assert.deepEqual(l2.all.map((m) => m.text), ['unter altem Schlüssel']);
  for (const body of k1Bodies) assert.equal((await chatBytes(tf)).includes(body.subarray(0, 28)), false, 'finished change: no old row left');
  l2.close();
  const l3 = await ChatLog.open(tf, vid, k2);
  assert.deepEqual(l3.all.map((m) => m.text), ['unter altem Schlüssel'], 'written anew with the new key');
  l3.close();
});

test('7.5.0 chat: a chat.bin of the first 7.5 builds is taken over once into chat.sqlite and removed (also after a crash)', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'bsa-chat-migrate-'));
  const vid = 'c'.repeat(16);
  const k1 = randomBytes(32);
  const k2 = randomBytes(32);
  const now = Date.now();
  const msgs = [
    { id: '1'.repeat(16), seq: 1, at: now - 2000, from: 'u1', name: 'Anna', text: 'erste' },
    { id: '2'.repeat(16), seq: 2, at: now - 1000, from: 'u2', name: 'Ben', text: 'zweite' },
  ];
  // Written under the old key (a change of key was under way): taken over all the same, then under the new key.
  await writeFile(join(tmp, 'chat.bin'), legacyChat(vid, k1, msgs, { u1: 2 }));
  const file = join(tmp, 'chat.sqlite');
  const log = await ChatLog.open(file, vid, k2, k1);
  assert.deepEqual(log.all.map((m) => [m.seq, m.text, m.name, m.at]), msgs.map((m) => [m.seq, m.text, m.name, m.at]));
  assert.equal(log.readOf('u1'), 2);
  assert.equal(log.lastSeq, 2);
  await assert.rejects(stat(join(tmp, 'chat.bin')), 'chat.bin removed');
  assert.equal((await log.add({ at: now, from: 'u1', name: 'Anna', text: 'dritte' })).seq, 3, 'the running number goes on');
  log.close();
  const again = await ChatLog.open(file, vid, k2);
  assert.deepEqual(again.all.map((m) => m.text), ['erste', 'zweite', 'dritte']);
  again.close();
  // A crash after the import but before chat.bin was removed: the file in SQLite wins, chat.bin goes, nothing doubles.
  await writeFile(join(tmp, 'chat.bin'), legacyChat(vid, k2, msgs, {}));
  const after = await ChatLog.open(file, vid, k2);
  assert.deepEqual(after.all.map((m) => m.text), ['erste', 'zweite', 'dritte']);
  after.close();
  await assert.rejects(stat(join(tmp, 'chat.bin')));
  // A chat.bin that cannot be read is put aside, the chat starts empty.
  const t2 = await mkdtemp(join(tmpdir(), 'bsa-chat-migrate-'));
  await writeFile(join(t2, 'chat.bin'), legacyChat('d'.repeat(16), k1, msgs, {}));
  const fresh = await ChatLog.open(join(t2, 'chat.sqlite'), vid, k1);
  assert.equal(fresh.all.length, 0);
  fresh.close();
  await stat(join(t2, 'chat.bin.bad'));
});

test('7.5.0 chat: a backup holds a consistent copy of chat.sqlite (never its -wal), with the newest message', async () => {
  const b = await boot();
  try {
    const { v, editor } = await team(b);
    for (let i = 1; i <= 5; i++) assert.equal((await chat(b, editor, v, `Nachricht ${i}`)).status, 201);
    // The newest messages are still only in the -wal (no checkpoint since): a plain copy of chat.sqlite would miss them.
    const out = await mkdtemp(join(tmpdir(), 'bsa-chat-backup-'));
    await copyFile(join(b.dir, 'vaults', v, 'chat.sqlite'), join(out, 'plain.sqlite'));
    const plainRows = (): number => {
      try {
        return sqliteRows(join(out, 'plain.sqlite')).rows.length;
      } catch {
        return 0; // not even the table has reached the file yet
      }
    };
    assert.ok(plainRows() < 5, 'the file alone lacks what is in the -wal');
    const target = join(out, 'sicherung.bsa');
    await writeBackupFile(b.dir, b.service.withWritesPaused, target);
    // Writing goes on while and after the backup is made; the copy stays as it was.
    await chat(b, editor, v, 'nach der Sicherung');
    const restored = join(out, 'restored');
    const { createReadStream } = await import('node:fs');
    const paths = await readArchive(createReadStream(target), restored);
    const mine = paths.filter((p) => p.startsWith(`vaults/${v}/chat`));
    assert.deepEqual(mine, [`vaults/${v}/chat.sqlite`]);
    const copy = await ChatLog.open(join(restored, 'vaults', v, 'chat.sqlite'), v, keyOf(b, v));
    assert.deepEqual(copy.all.map((m) => m.text), [1, 2, 3, 4, 5].map((i) => `Nachricht ${i}`));
    copy.close();
    // The automatic backup: nothing new, no new backup; a new chat message (only in the -wal) is something new.
    const auto = join(out, 'auto');
    const t0 = new Date('2026-11-20T10:00:00Z');
    assert.equal(await automaticBackup(b.dir, auto, b.service.withWritesPaused, t0), 'made');
    assert.equal(await automaticBackup(b.dir, auto, b.service.withWritesPaused, new Date(t0.getTime() + 60_000)), 'unchanged');
    await new Promise((r) => setTimeout(r, 20));
    await chat(b, editor, v, 'noch eine');
    assert.equal(await automaticBackup(b.dir, auto, b.service.withWritesPaused, new Date(t0.getTime() + 120_000)), 'made');
  } finally {
    await b.close();
  }
});

test('7.5 chat: deleting the vault deletes its chat', async () => {
  const b = await boot();
  try {
    const { v, editor } = await team(b);
    await chat(b, editor, v, 'weg damit');
    const file = join(b.dir, 'vaults', v, 'chat.sqlite');
    await stat(file);
    await b.service.vaults.remove(v);
    await assert.rejects(stat(file));
    await assert.rejects(stat(`${file}-wal`));
    assert.equal((await b.call(editor, 'GET', `/v3/vaults/${v}/chat`)).status, 404);
    assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${v}/chat`)).status, 404);
  } finally {
    await b.close();
  }
});

test('7.5 presence: who is in the vault and which note is open, paths only when readable, presence switch respected', async () => {
  const b = await boot();
  try {
    const { v, editor, reader } = await team(b);
    const plan = (await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: 'Plan', baseRev: null })).body.note as { id: string };
    const geheim = (await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Geheim/Gehalt.md', content: 'Gehalt', baseRev: null })).body.note as { id: string };
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: reader.userId, folder: 'Geheim', role: 'none' })).status, 200);
    const people = async (c: Client) => (await b.call(c, 'GET', `/v3/vaults/${v}/presence`)).body.people as { name: string; notes: string[]; elsewhere: boolean }[];
    assert.deepEqual(await people(reader), []);
    // The owner has the vault open (event stream) and the secret note (live connection).
    const s = await stream(b, b.owner, v);
    await until(() => b.service.chat.streamsOf(v) === 1);
    assert.deepEqual(await people(reader), [{ userId: b.owner.userId, name: b.service.users.user(b.owner.userId)!.name, notes: [], elsewhere: false }]);
    const peer = new TestPeer(b, b.owner, v, geheim.id);
    assert.equal(await peer.connect(), 101);
    const forReader = await people(reader);
    assert.equal(forReader.length, 1);
    assert.deepEqual(forReader[0]!.notes, []);
    assert.equal(forReader[0]!.elsewhere, true);
    const raw = await b.call(reader, 'GET', `/v3/vaults/${v}/presence`);
    assert.equal(JSON.stringify(raw.body).includes('Geheim'), false);
    assert.equal(JSON.stringify(raw.body).includes(geheim.id), false);
    assert.deepEqual((await people(editor))[0]!.notes, ['Geheim/Gehalt.md']);
    // Opening a readable note shows its path to the reader too.
    const peer2 = new TestPeer(b, b.owner, v, plan.id);
    assert.equal(await peer2.connect(), 101);
    assert.deepEqual((await people(reader))[0]!.notes, ['Plan.md']);
    assert.equal((await people(reader))[0]!.elsewhere, true);
    // The stream got a presence signal (content-free).
    await until(() => s.got.text.includes('event: presence'));
    assert.equal(s.got.text.includes('Plan.md'), false);
    // Presence switched off: the owner disappears for everyone.
    assert.equal((await b.call(b.owner, 'PUT', '/v3/me/presence', { on: false })).status, 200);
    assert.deepEqual(await people(reader), []);
    assert.deepEqual(await people(editor), []);
    assert.equal((await b.call(b.owner, 'PUT', '/v3/me/presence', { on: true })).status, 200);
    // Leaving: gone from the list.
    peer.destroy();
    peer2.destroy();
    s.stop();
    await until(() => b.service.chat.streamsOf(v) === 0 && b.service.collab.peopleIn(v).length === 0);
    assert.deepEqual(await people(reader), []);
  } finally {
    await b.close();
  }
});

test('7.5 chat: the event stream signals new messages and ends at once when the person loses the vault', async () => {
  const b = await boot();
  try {
    const { v, editor, reader } = await team(b);
    const se = await stream(b, editor, v);
    const sr = await stream(b, reader, v);
    await until(() => b.service.chat.streamsOf(v) === 2);
    await chat(b, b.owner, v, 'Neuigkeit');
    await until(() => se.got.text.includes('event: chat') && sr.got.text.includes('event: chat'));
    assert.equal(se.got.text.includes('Neuigkeit'), false, 'only a signal, no content');
    // Rudi is removed: his stream ends right away, Erika's stays.
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${reader.userId}`, { role: null })).status, 200);
    await until(() => sr.got.ended, 3000, 'stream of the removed member ends');
    assert.equal(se.got.ended, false);
    const before = sr.got.text.length;
    await chat(b, b.owner, v, 'nach dem Entfernen');
    await until(() => se.got.text.split('event: chat').length >= 3);
    assert.equal(sr.got.text.length, before);
    se.stop();
  } finally {
    await b.close();
  }
});
