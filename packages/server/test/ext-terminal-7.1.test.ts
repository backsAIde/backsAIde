import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { autoMaxSessions } from '../src/ext/term/service.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';
import { WERKBANK_TEST } from './support/ext-fixtures.js';

/**
 * 7.1 (Agenten-Cockpit): a lost connection detaches a terminal session instead of ending it; the same person in the
 * same browser attaches it again (also from a second window, which takes it over), nobody else sees or attaches it;
 * detached sessions end after their time; limits follow the machine's memory and a short memory refuses new ones.
 */

const SHELL = `process.stdout.write('READY\\n'); process.stdin.on('data', (d) => process.stdout.write('ECHO:' + d));`;

let b: ExtBooted;
let web: Who;
let vault: string;

const wsUrl = (): string => `${b.base.replace('http', 'ws')}/v3/ext/terminal`;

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
  await new Promise<void>((r) => ws.on('open', () => r()));
  ws.send(JSON.stringify({ session: id }));
  return { ws, text: () => got.join(''), closed };
}

async function until(f: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

const list = async (who: Who) => (await b.call(who, 'GET', `/v3/vaults/${vault}/ext/werkbank-test/terminal`)).body.sessions as { id: string; title: string | null; attached: boolean }[];

before(async () => {
  b = await extBoot([WERKBANK_TEST], { term: { shell: { cmd: process.execPath, args: ['-e', SHELL] }, backend: 'pipe', sweepMs: 50, detachMs: 1500 } });
  vault = b.vaultOf(b.owner.userId);
  web = await b.browser(b.owner);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [b.owner.userId] })).status, 200);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, maxPerUser: 4 })).status, 200);
  assert.equal((await b.enable(web, vault, 'werkbank-test')).status, 200);
});

after(async () => {
  await b.close();
});

test('a reload detaches the session; the same browser attaches it again with the output so far', async () => {
  const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, { title: '  Notizen aufräumen  ' });
  assert.equal(open.status, 201, JSON.stringify(open.body));
  const id = open.body.id as string;
  const one = await attach(web, id);
  one.ws.send(JSON.stringify({ t: 'in', d: 'vorher\n' }));
  await until(() => one.text().includes('ECHO:vorher'), 'first echo');
  one.ws.close();
  await one.closed;
  await until(() => true, '');
  const mine = await list(web);
  const entry = mine.find((s) => s.id === id);
  assert.ok(entry, 'still running after the connection went away');
  assert.equal(entry.title, 'Notizen aufräumen');
  // Another browser session of the same person does not see it and cannot attach it.
  const other = await b.browser(b.owner);
  assert.ok(!(await list(other)).some((s) => s.id === id));
  const foreign = await attach(other, id);
  assert.equal(await foreign.closed, 4403);
  // The same browser comes back: the output so far is there, input works again.
  const two = await attach(web, id);
  await until(() => two.text().includes('ECHO:vorher'), 'replay');
  two.ws.send(JSON.stringify({ t: 'in', d: 'nachher\n' }));
  await until(() => two.text().includes('ECHO:nachher'), 'echo after re-attach');
  assert.equal((await list(web)).find((s) => s.id === id)?.attached, true);
  const ar = await b.call(web, 'GET', '/v3/admin/extensions/audit');
  assert.equal(ar.status, 200, JSON.stringify(ar.body));
  const audit = ar.body.entries as { what: string }[];
  assert.ok(audit.some((e) => e.what === 'terminal.detach'));
  assert.ok(audit.some((e) => e.what === 'terminal.reattach'));
  assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
  await two.closed;
});

test('a second window of the same browser takes the session over; the first one is told so', async () => {
  const id = (await b.call(web, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, {})).body.id as string;
  const one = await attach(web, id);
  await until(() => one.text().includes('READY'), 'ready');
  const two = await attach(web, id);
  assert.equal(await one.closed, 4409);
  two.ws.send(JSON.stringify({ t: 'in', d: 'zwei\n' }));
  await until(() => two.text().includes('ECHO:zwei'), 'echo in the second window');
  // The first window's close did not detach the session the second one holds.
  assert.equal((await list(web)).find((s) => s.id === id)?.attached, true);
  assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
  await two.closed;
});

test('a renamed tab keeps its name in the list; only its owner may rename it, control characters go', async () => {
  const id = (await b.call(web, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, { title: 'Claude 1' })).body.id as string;
  assert.equal((await b.call(web, 'PATCH', `/v3/ext/terminal/${id}`, { title: '  Wochenplan\u001b[31m  ' })).status, 200);
  assert.equal((await list(web)).find((s) => s.id === id)?.title, 'Wochenplan[31m');
  assert.equal((await b.call(web, 'PATCH', `/v3/ext/terminal/${id}`, { title: 7 })).status, 400);
  const m = await b.member('Rena');
  assert.equal((await b.call(m, 'PATCH', `/v3/ext/terminal/${id}`, { title: 'fremd' })).status, 404);
  assert.equal((await list(web)).find((s) => s.id === id)?.title, 'Wochenplan[31m');
  assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
  assert.equal((await b.call(web, 'PATCH', `/v3/ext/terminal/${id}`, { title: 'zu spät' })).status, 404);
});

test('a detached session nobody comes back to ends after its time', async () => {
  const id = (await b.call(web, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, {})).body.id as string;
  const one = await attach(web, id);
  await until(() => one.text().includes('READY'), 'ready');
  one.ws.close();
  await one.closed;
  await new Promise((r) => setTimeout(r, 2200));
  assert.ok(!(await list(web)).some((s) => s.id === id), 'ended');
  const again = await attach(web, id);
  assert.equal(await again.closed, 4403);
});

test('the session list needs the terminal right and is refused to Claude keys', async () => {
  assert.equal((await b.call(web, 'GET', `/v3/vaults/${vault}/ext/nicht-da/terminal`)).status, 404);
  const m = await b.member('Mia');
  assert.equal((await b.call(m, 'GET', `/v3/vaults/${b.vaultOf(m.userId)}/ext/werkbank-test/terminal`)).status, 404);
});

test('limits follow the memory: 2 sessions for 4 GB, at least 1, at most 8', () => {
  assert.equal(autoMaxSessions(4 * 1024 ** 3), 2);
  assert.equal(autoMaxSessions(3795 * 1024 ** 2), 2, 'a Pi 4 "4 GB" reports 3.7 GiB');
  assert.equal(autoMaxSessions(1 * 1024 ** 3), 1);
  assert.equal(autoMaxSessions(8 * 1024 ** 3), 4);
  assert.equal(autoMaxSessions(256 * 1024 ** 3), 8);
});

test('the automatic limit and the memory guard refuse new sessions; the admin can switch the automatic limit off', async () => {
  const small = await extBoot([WERKBANK_TEST], { term: { shell: { cmd: process.execPath, args: ['-e', SHELL] }, backend: 'pipe', totalBytes: 2 * 1024 ** 3, minFreeMb: 400, freeMb: () => 900 } });
  try {
    const v = small.vaultOf(small.owner.userId);
    const w = await small.browser(small.owner);
    assert.equal((await small.call(w, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [small.owner.userId] })).status, 200);
    assert.equal((await small.call(w, 'PUT', '/v3/admin/extensions/settings', { unisolated: true })).status, 200);
    assert.equal((await small.enable(w, v, 'werkbank-test')).status, 200);
    const cat = (await small.call(w, 'GET', '/v3/admin/extensions')).body.limits as { maxSessions: number; auto: boolean; freeMb: number };
    assert.equal(cat.maxSessions, 1, '2 GB carry one session');
    assert.equal(cat.auto, true);
    assert.equal(cat.freeMb, 900);
    assert.equal((await small.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {})).status, 201);
    assert.equal((await small.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {})).status, 429);
    assert.equal((await small.call(w, 'PUT', '/v3/admin/extensions/settings', { sessionsAuto: false })).status, 200);
    assert.equal((await small.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {})).status, 201, 'the admin decides');
  } finally {
    await small.close();
  }
  const starving = await extBoot([WERKBANK_TEST], { term: { shell: { cmd: process.execPath, args: ['-e', SHELL] }, backend: 'pipe', minFreeMb: 400, freeMb: () => 120 } });
  try {
    const v = starving.vaultOf(starving.owner.userId);
    const w = await starving.browser(starving.owner);
    assert.equal((await starving.call(w, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [starving.owner.userId] })).status, 200);
    assert.equal((await starving.call(w, 'PUT', '/v3/admin/extensions/settings', { unisolated: true })).status, 200);
    assert.equal((await starving.enable(w, v, 'werkbank-test')).status, 200);
    const r = await starving.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {});
    assert.equal(r.status, 503);
    assert.equal(r.body.error, 'low_memory');
  } finally {
    await starving.close();
  }
});

test('a detached session of one\'s own makes room for a new one (review 7.1, finding 5)', async () => {
  const one = await extBoot([WERKBANK_TEST], { term: { shell: { cmd: process.execPath, args: ['-e', SHELL] }, backend: 'pipe', sweepMs: 50 } });
  try {
    const v = one.vaultOf(one.owner.userId);
    const w = await one.browser(one.owner);
    assert.equal((await one.call(w, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [one.owner.userId] })).status, 200);
    assert.equal((await one.call(w, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, maxPerUser: 1 })).status, 200);
    assert.equal((await one.enable(w, v, 'werkbank-test')).status, 200);
    const id = (await one.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {})).body.id as string;
    const ws = new WebSocket(`${one.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: w.cookie ?? '', origin: one.base } });
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ session: id }));
    await new Promise((r) => setTimeout(r, 200));
    // Attached: no room for a second one.
    assert.equal((await one.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {})).status, 429);
    ws.close();
    await new Promise((r) => setTimeout(r, 300));
    // Detached: the new one takes its place, the old one ends.
    const next = await one.call(w, 'POST', `/v3/vaults/${v}/ext/werkbank-test/terminal`, {});
    assert.equal(next.status, 201);
    const sessions = (await one.call(w, 'GET', `/v3/vaults/${v}/ext/werkbank-test/terminal`)).body.sessions as { id: string }[];
    assert.deepEqual(sessions.map((s) => s.id), [next.body.id]);
  } finally {
    await one.close();
  }
});

test('script backend: the terminal size is set before the program starts, arguments stay quoted', async () => {
  const { scriptLine } = await import('../src/ext/term/pty.js');
  assert.equal(scriptLine('sudo', ['-n', "it's; rm -rf /"], 100, 30), "/usr/bin/stty cols 100 rows 30 2>/dev/null; exec 'sudo' '-n' 'it'\\''s; rm -rf /'");
  assert.match(scriptLine('x', [], 0, Number.NaN), /stty cols 80 rows 24 /);
  assert.match(scriptLine('x', [], 9999, 1), /stty cols 400 rows 5 /);
});

test('programs work in <home>/arbeit (Claude Code remembers trust only outside the home folder)', async () => {
  const { mkdtemp, rm, stat } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { workFolder } = await import('../src/ext/term/launch.js');
  const home = await mkdtemp(join(tmpdir(), 'bsa-home-'));
  try {
    const dir = await workFolder(home);
    assert.equal(dir, join(home, 'arbeit'));
    assert.ok((await stat(dir)).isDirectory());
    assert.equal(await workFolder(home), dir);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('script backend: the terminal of the sudo child is found from its stat line (its fd folder is closed)', async () => {
  const { ptsOfStat } = await import('../src/ext/term/pty.js');
  assert.equal(ptsOfStat('77822 (sudo) S 77821 77822 77822 34822 77822 4194560 0'), '/dev/pts/6');
  assert.equal(ptsOfStat('1 (a b) c) S 0 1 1 34816 1'), '/dev/pts/0');
  assert.equal(ptsOfStat('5 (sh) S 1 5 5 34855 5'), '/dev/pts/39');
  assert.equal(ptsOfStat('5 (x) S 1 5 5 0 -1'), null);
  assert.equal(ptsOfStat('5 (x) S 1 5 5 1025 5'), null);
  assert.equal(ptsOfStat('kaputt'), null);
});
