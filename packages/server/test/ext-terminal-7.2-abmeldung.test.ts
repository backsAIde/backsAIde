import assert from 'node:assert/strict';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { connect as netConnect } from 'node:net';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { MAX_IMAGE_FILES, imageKind, imageName } from '../src/ext/term/files.js';
import { ChildFailed, execWithInput } from '../src/ext/term/launch.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';
import { WERKBANK_TEST } from './support/ext-fixtures.js';

/**
 * 7.2 (Pi test 21.11.2026): an idle sign-out ended Claude Code in the Agenten-Cockpit. Now a browser session that goes
 * idle (the server's own limit or the page's `?grund=leerlauf`) leaves its terminals running; only the same person with
 * the same key gets them back, and only after a new sign-in. An explicit sign-out and a revoked key still end them. A
 * connected Claude Code terminal gives its browser session the longer idle limit. Images go into ~/arbeit/bilder.
 */

const SHELL = `process.stdout.write('READY\\n'); process.stdin.on('data', (d) => process.stdout.write('ECHO:' + d));`;
// Long enough for a busy test machine (sign-ins there take seconds), short enough to wait for.
const IDLE = 10_000;
const IDLE_TERM = 20_000;

/** Like the cockpit: a terminal right and Claude Code. */
const COCKPIT_TEST: TestExtension = {
  manifest: { ...WERKBANK_TEST.manifest, id: 'cockpit-test', name: 'Cockpit-Test', permissions: ['process:terminal', 'process:run:claude', 'ui:view'], contributes: { views: [{ id: 'cockpit', title: 'Cockpit' }] } },
  ...(WERKBANK_TEST.server ? { server: WERKBANK_TEST.server } : {}),
};

let b: ExtBooted;
let vault: string;

const wsUrl = (): string => `${b.base.replace('http', 'ws')}/v3/ext/terminal`;
const sidOf = (who: Who): string => /bsa_session=([^;]+)/.exec(who.cookie ?? '')?.[1] ?? '';

interface Conn {
  ws: WebSocket;
  text: () => string;
  closed: Promise<number>;
}

async function attach(who: Who, id: string): Promise<Conn> {
  const ws = new WebSocket(wsUrl(), { headers: { cookie: who.cookie ?? '', origin: b.base } });
  const got: string[] = [];
  ws.on('message', (d) => {
    const m = JSON.parse(String(d)) as { t: string; d?: string };
    if (m.t === 'out' && m.d) got.push(m.d);
  });
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
  ws.on('error', () => undefined);
  await new Promise<void>((r, j) => {
    ws.on('open', () => r());
    ws.on('unexpected-response', () => j(new Error('refused')));
  });
  ws.send(JSON.stringify({ session: id }));
  return { ws, text: () => got.join(''), closed };
}

async function until(f: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const list = async (who: Who, ext = 'werkbank-test') => b.call(who, 'GET', `/v3/vaults/${vault}/ext/${ext}/terminal`);
const ids = async (who: Who, ext = 'werkbank-test'): Promise<string[]> => ((await list(who, ext)).body.sessions as { id: string }[] | undefined ?? []).map((s) => s.id);
const audit = async (who: Who): Promise<{ what: string; detail?: string }[]> => (await b.call(who, 'GET', '/v3/admin/extensions/audit')).body.entries as { what: string; detail?: string }[];

async function openShell(who: Who): Promise<{ id: string; conn: Conn }> {
  const r = await b.call(who, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.id as string;
  const conn = await attach(who, id);
  await until(() => conn.text().includes('READY'), 'ready');
  return { id, conn };
}

async function upload(who: Who, id: string, bytes: Uint8Array, name = 'Bild.png', ext = 'werkbank-test'): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${b.base}/v3/vaults/${vault}/ext/${ext}/terminal/${id}/datei?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...(who.cookie ? { cookie: who.cookie, origin: b.base } : { authorization: `Bearer ${who.token}`, 'x-device': who.device }) },
    body: new Uint8Array(bytes),
  });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3]);

before(async () => {
  b = await extBoot([WERKBANK_TEST, COCKPIT_TEST], { term: { shell: { cmd: process.execPath, args: ['-e', SHELL] }, backend: 'pipe', sweepMs: 50, detachMs: 60_000 } }, { webIdleMs: IDLE, webIdleTermMs: IDLE_TERM });
  vault = b.vaultOf(b.owner.userId);
  const web = await b.browser(b.owner);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [b.owner.userId] })).status, 200);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, maxPerUser: 8, programs: { claude: process.execPath } })).status, 200);
  assert.equal((await b.enable(web, vault, 'werkbank-test')).status, 200);
  assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
});

after(async () => {
  await b.close();
});

test('the server idle limit leaves the terminal running; only a new sign-in with the same key takes it back', async () => {
  const web = await b.browser(b.owner);
  const { id, conn } = await openShell(web);
  conn.ws.send(JSON.stringify({ t: 'in', d: 'vorher\n' }));
  await until(() => conn.text().includes('ECHO:vorher'), 'echo');
  // No input for longer than the idle limit (a plain shell does not lengthen it): the connection goes, the program stays.
  assert.equal(await conn.closed, 4401);
  assert.equal((await list(web)).status, 401, 'the old browser session is idle');
  const old = await attach(web, id).then((c) => c.closed).catch(() => 401);
  assert.equal(old, 401, 'the idle browser session cannot attach');
  // Another key of the same person, signed in afresh, does not get it.
  const other = await b.service.addToken('Zweitgerät', { preapproved: true, userId: b.owner.userId });
  const otherWeb = await b.browser({ ...b.owner, token: other.token });
  assert.ok(!(await ids(otherWeb)).includes(id));
  assert.equal(await (await attach(otherWeb, id)).closed, 4403);
  // Another person does not either.
  const m = await b.member('Mara');
  const mWeb = await b.browser(m);
  assert.equal(await (await attach(mWeb, id)).closed, 4403);
  // The same person with the same key, after a full new sign-in: listed, attached, output so far, input works.
  const again = await b.browser(b.owner);
  assert.ok((await ids(again)).includes(id), 'listed for the new browser session');
  const back = await attach(again, id);
  await until(() => back.text().includes('ECHO:vorher'), 'replay');
  back.ws.send(JSON.stringify({ t: 'in', d: 'nachher\n' }));
  await until(() => back.text().includes('ECHO:nachher'), 'echo after re-attach');
  const log = await audit(again);
  assert.ok(log.some((e) => e.what === 'terminal.orphan'));
  assert.ok(log.some((e) => e.what === 'terminal.reattach' && e.detail === 'after a new sign-in'));
  assert.ok(!JSON.stringify(log).includes('vorher'), 'no content in the log');
  assert.equal((await b.call(again, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
  await back.closed;
});

test('the page idle sign-out (grund=leerlauf) keeps the terminal; an explicit sign-out ends it', async () => {
  const web = await b.browser(b.owner);
  const kept = await openShell(web);
  assert.equal((await b.call(web, 'DELETE', '/v2/session?grund=leerlauf')).status, 200);
  assert.equal(await kept.conn.closed, 4401);
  const web2 = await b.browser(b.owner);
  assert.ok((await ids(web2)).includes(kept.id), 'kept for the next sign-in');
  // The new browser session takes it, then signs out explicitly: now the terminal ends.
  const conn2 = await attach(web2, kept.id);
  await until(() => conn2.text().includes('READY'), 'replay');
  assert.equal((await b.call(web2, 'DELETE', '/v2/session')).status, 200);
  assert.equal(await conn2.closed, 4403);
  const web3 = await b.browser(b.owner);
  assert.ok(!(await ids(web3)).includes(kept.id), 'ended by the explicit sign-out');
  assert.ok((await audit(web3)).some((e) => e.what === 'terminal.end' && e.detail === 'signed out'));
});

test('a revoked key ends a left terminal at once', async () => {
  const key = await b.service.addToken('Tablet', { preapproved: true, userId: b.owner.userId });
  const web = await b.browser({ ...b.owner, token: key.token });
  const { id, conn } = await openShell(web);
  assert.equal((await b.call(web, 'DELETE', '/v2/session?grund=leerlauf')).status, 200);
  assert.equal(await conn.closed, 4401);
  const before = b.service.ext.terminal.count();
  await b.service.revokeToken(key.id);
  await until(() => b.service.ext.terminal.count() === before - 1, 'ended after the revoke');
  const web2 = await b.browser(b.owner);
  assert.ok(!(await ids(web2)).includes(id));
});

test('a connected Claude Code terminal lengthens the idle limit of its own browser session only', async () => {
  const web = await b.browser(b.owner);
  const r = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.id as string;
  const conn = await attach(web, id);
  await sleep(IDLE + 1000);
  const w = b.service.webSession(sidOf(web), false);
  assert.ok(w !== null && w !== 'idle', 'still signed in past the normal limit');
  assert.equal(b.service.ext.terminal.holdsLive(sidOf(web)), true);
  // Another browser session of the same person does not profit.
  const plain = await b.browser(b.owner);
  assert.equal(b.service.ext.terminal.holdsLive(sidOf(plain)), false);
  // Connection gone: the normal limit counts again (and is long over).
  conn.ws.close();
  await conn.closed;
  await until(() => b.service.webSession(sidOf(web), false) === 'idle', 'idle once the terminal is gone');
  const again = await b.browser(b.owner);
  assert.ok((await ids(again, 'cockpit-test')).includes(id), 'Claude still runs for the next sign-in');
  assert.equal((await b.call(again, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
});

test('images: only the owner, only real images up to 10 MiB, fresh clean names, nothing overwritten', async () => {
  // The other sessions first: signing in takes a while on a busy machine, longer than the short idle limit of this file.
  const other = await b.browser(b.owner);
  const mWeb = await b.browser(await b.member('Nele'));
  const web = await b.browser(b.owner);
  const { id, conn } = await openShell(web);
  const one = await upload(web, id, PNG, '../../Böse Datei.png');
  assert.equal(one.status, 201, JSON.stringify(one.body));
  const path = one.body.path as string;
  assert.match(basename(path), /^Bose-Datei-\d{8}-\d{6}-[0-9a-f]{6}\.png$/);
  assert.ok(path.replace(/\\/g, '/').includes(`/ext/homes/${b.owner.userId}/arbeit/bilder/`), path);
  assert.deepEqual(new Uint8Array(await readFile(path)), PNG);
  const two = await upload(web, id, PNG, '../../Böse Datei.png');
  assert.equal(two.status, 201);
  assert.notEqual(two.body.path, path, 'never the same file');
  // The content decides, not the name or the type.
  assert.equal((await upload(web, id, new TextEncoder().encode('<svg onload=alert(1)>'), 'x.png')).status, 415);
  // Too large: refused with 413 before the body is read (the client may see the connection cut instead); nothing written.
  const big = await upload(web, id, Uint8Array.from([0xff, 0xd8, 0xff, ...new Uint8Array(10 * 1024 * 1024)]), 'gross.jpg').catch(() => ({ status: 413, body: {} }));
  assert.equal(big.status, 413);
  assert.equal((await readdir(dirname(path))).length, 2, 'only the two images');
  // Nobody else: another browser session of the same person, another person, a wrong extension.
  assert.equal((await upload(other, id, PNG)).status, 404);
  assert.equal((await upload(mWeb, id, PNG)).status, 404);
  assert.equal((await upload(web, id, PNG, 'a.png', 'cockpit-test')).status, 404);
  const log = await audit(web);
  const files = log.filter((e) => e.what === 'terminal.file');
  assert.ok(files.some((e) => e.detail === `png ${PNG.length} bytes`));
  assert.ok(!JSON.stringify(log).includes('Bose'), 'no file name in the log');
  assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
  await conn.closed;
});

test('review 7.2 (7): an explicit sign-out also ends the terminals an idle browser session left', async () => {
  const web = await b.browser(b.owner);
  const left = await openShell(web);
  assert.equal((await b.call(web, 'DELETE', '/v2/session?grund=leerlauf')).status, 200);
  assert.equal(await left.conn.closed, 4401);
  // A terminal of another key of the same person stays.
  const key = await b.service.addToken('Anderes Gerät', { preapproved: true, userId: b.owner.userId });
  const otherWeb = await b.browser({ ...b.owner, token: key.token });
  const otherShell = await openShell(otherWeb);
  assert.equal((await b.call(otherWeb, 'DELETE', '/v2/session?grund=leerlauf')).status, 200);
  assert.equal(await otherShell.conn.closed, 4401);
  // A new sign-in with the same key, which does not take the terminal, signs out explicitly.
  const web2 = await b.browser(b.owner);
  assert.ok((await ids(web2)).includes(left.id));
  assert.equal((await b.call(web2, 'DELETE', '/v2/session')).status, 200);
  const web3 = await b.browser(b.owner);
  assert.ok(!(await ids(web3)).includes(left.id), 'the left terminal ended with the explicit sign-out');
  const other2 = await b.browser({ ...b.owner, token: key.token });
  assert.ok((await ids(other2)).includes(otherShell.id), 'the other key keeps its own');
  assert.equal((await b.call(other2, 'DELETE', `/v3/ext/terminal/${otherShell.id}`)).status, 200);
  // The page's idle sign-out alone ends nothing.
  const kept = await openShell(web3);
  assert.equal((await b.call(web3, 'DELETE', '/v2/session?grund=leerlauf')).status, 200);
  await kept.conn.closed;
  const web4 = await b.browser(b.owner);
  assert.ok((await ids(web4)).includes(kept.id));
  assert.equal((await b.call(web4, 'DELETE', `/v3/ext/terminal/${kept.id}`)).status, 200);
});

test('review 7.2 (6): uploads are checked before the body, one at a time per person, and the folder has a limit', async () => {
  // The other person signs in first (slow on a busy machine, longer than the short idle limit of this file).
  const mWeb = await b.browser(await b.member('Fremd'));
  const web = await b.browser(b.owner);
  const { id, conn } = await openShell(web);
  // Not the owner: refused before the body is read (the server does not wait for it).
  assert.equal((await upload(mWeb, id, PNG)).status, 404);
  // One at a time: while one runs, another is refused with 429.
  assert.equal(b.service.ext.terminal.uploadStart(b.owner.userId), true);
  try {
    const busy = await upload(web, id, PNG);
    assert.equal(busy.status, 429, JSON.stringify(busy.body));
  } finally {
    b.service.ext.terminal.uploadDone(b.owner.userId);
  }
  // H2: an upload cut off in the middle frees the person's one upload at once.
  const sock = netConnect(Number(new URL(b.base).port), '127.0.0.1');
  await new Promise<void>((r) => sock.once('connect', () => r()));
  sock.on('error', () => undefined);
  let got = '';
  sock.on('data', (d) => { got += String(d); });
  sock.write(`POST /v3/vaults/${vault}/ext/werkbank-test/terminal/${id}/datei HTTP/1.1\r\nhost: ${new URL(b.base).host}\r\ncookie: ${web.cookie ?? ''}\r\norigin: ${b.base}\r\ncontent-type: application/octet-stream\r\ncontent-length: 1000000\r\n\r\n`);
  sock.write(Buffer.from(PNG));
  await sleep(300);
  assert.equal(b.service.ext.terminal.uploadStart(b.owner.userId), false, `the cut upload held the slot while it ran: ${got}`);
  sock.destroy();
  await until(() => {
    const free = b.service.ext.terminal.uploadStart(b.owner.userId);
    if (free) b.service.ext.terminal.uploadDone(b.owner.userId);
    return free;
  }, 'slot freed after the cut');
  const ok = await upload(web, id, PNG);
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  // The folder is full at 200 files: 507 with a clear message, nothing written.
  const dir = dirname(ok.body.path as string);
  const have = (await readdir(dir)).length;
  for (let i = have; i < MAX_IMAGE_FILES; i++) await writeFile(join(dir, `alt-${i}.png`), PNG);
  const full = await upload(web, id, PNG);
  assert.equal(full.status, 507, JSON.stringify(full.body));
  assert.match(String(full.body.message), /voll/);
  assert.equal((await readdir(dir)).length, MAX_IMAGE_FILES);
  assert.ok((await audit(web)).some((e) => e.what === 'terminal.file' && e.detail === 'refused: folder full'));
  for (const f of await readdir(dir)) await rm(join(dir, f));
  assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
  await conn.closed;
});

test('review 7.2 (3): a program that ends before reading its input is an error of the call, not a crash', async () => {
  const big = Buffer.alloc(16 * 1024 * 1024, 0x41);
  const o = { env: { PATH: process.env.PATH ?? '' }, maxBuffer: 64 * 1024, timeout: 20_000 };
  await assert.rejects(execWithInput(process.execPath, ['-e', 'process.exit(73)'], o, big), (e: unknown) => e instanceof ChildFailed && e.exitCode === 73);
  // Ending well while not reading all of it counts as a failure too.
  await assert.rejects(execWithInput(process.execPath, ['-e', 'process.stdin.destroy(); setTimeout(() => process.exit(0), 300)'], o, big), ChildFailed);
  // Reading all of it works.
  assert.equal(await execWithInput(process.execPath, ['-e', "let n = 0; process.stdin.on('data', (d) => { n += d.length; }); process.stdin.on('end', () => process.stdout.write(String(n)))"], o, big), String(big.length));
});

test('imageKind and imageName', () => {
  assert.equal(imageKind(PNG), 'png');
  assert.equal(imageKind(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(imageKind(new TextEncoder().encode('GIF89a....')), 'gif');
  assert.equal(imageKind(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')), 'webp');
  assert.equal(imageKind(new TextEncoder().encode('RIFF\0\0\0\0WAVE')), null);
  assert.equal(imageKind(new TextEncoder().encode('%PDF-1.7')), null);
  const d = new Date(2026, 10, 21, 9, 5, 7);
  assert.match(imageName(null, 'png', d), /^bild-20261121-090507-[0-9a-f]{6}\.png$/);
  assert.match(imageName('.hidden', 'gif', d), /^hidden-20261121-090507-[0-9a-f]{6}\.gif$/);
  assert.match(imageName('a/b\\c..d e.jpeg', 'jpg', d), /^a-b-c-d-e-20261121-090507-[0-9a-f]{6}\.jpg$/);
  assert.match(imageName('x'.repeat(300), 'webp', d), /^x{40}-20261121/);
  assert.match(imageName('---', 'png', d), /^bild-/);
});
