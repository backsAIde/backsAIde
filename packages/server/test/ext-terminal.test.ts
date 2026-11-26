import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';
import { ANGRIFF, WERKBANK_TEST } from './support/ext-fixtures.js';

/**
 * Terminal sessions, program runs and the agent folder of extensions (6.9) in the mode without per-person isolation
 * (the only mode on Windows, switched on here by the admin for the test). The shell is a small Node script that
 * echoes what it gets and tells whether the server's environment reached it. Per-person isolation itself (Linux) is
 * tested in ext-term-linux.test.ts.
 */

const SHELL = `process.stdout.write('READY HOME=' + process.env.HOME + ' SECRET=' + process.env.BSA_TEST_SECRET + '\\n'); process.stdin.on('data', (d) => process.stdout.write('ECHO:' + d));`;

let b: ExtBooted;
let owner: Who;
let web: Who;
let vault: string;

async function poll(who: Who, id: string, until: RegExp, since = 0): Promise<string> {
  let out = '';
  for (let i = 0; i < 100; i++) {
    const r = await b.call(who, 'POST', `/v3/ext/terminal/${id}/io`, { since });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    out += r.body.out as string;
    since = r.body.seq as number;
    if (until.test(out)) return out;
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error(`no ${until} in ${out}`);
}

before(async () => {
  process.env.BSA_TEST_SECRET = 'server-env-secret';
  b = await extBoot([ANGRIFF, WERKBANK_TEST], { term: { shell: { cmd: process.execPath, args: ['-e', SHELL] }, backend: 'pipe', sweepMs: 100 } });
  owner = b.owner;
  vault = b.vaultOf(owner.userId);
  assert.equal((await b.call(owner, 'GET', '/v3/me')).status, 200);
  web = await b.browser(owner);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [owner.userId] })).status, 200);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { fake: process.execPath } })).status, 200);
  assert.equal((await b.enable(web, vault, 'werkbank-test')).status, 200);
});

after(async () => {
  delete process.env.BSA_TEST_SECRET;
  await b.close();
});

test('a terminal session runs over HTTP rounds with a minimal environment and its own HOME', async () => {
  const open = await b.call(owner, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, { cols: 100, rows: 30 });
  assert.equal(open.status, 201, JSON.stringify(open.body));
  const id = open.body.id as string;
  const first = await poll(owner, id, /READY/);
  assert.match(first, /SECRET=undefined/, 'nothing of the server environment');
  assert.match(first, /HOME=.*homes/);
  assert.equal((await b.call(owner, 'POST', `/v3/ext/terminal/${id}/io`, { input: 'hallo\n' })).status, 200);
  assert.match(await poll(owner, id, /ECHO:hallo/), /ECHO:hallo/);
  // Another person, or the same person with an unknown session, gets nothing.
  const m = await b.member('Max');
  assert.equal((await b.call(m, 'POST', `/v3/ext/terminal/${id}/io`, { input: 'x' })).status, 404);
  assert.equal((await b.call(owner, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
  assert.equal((await b.call(owner, 'POST', `/v3/ext/terminal/${id}/io`, {})).status, 404);
});

test('a terminal session over the WebSocket: own origin only, attached once, ended when the extension goes off', async () => {
  const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, {});
  assert.equal(open.status, 201);
  const id = open.body.id as string;
  const url = `${b.base.replace('http', 'ws')}/v3/ext/terminal`;
  // A foreign page with the person's cookie.
  const foreign = await new Promise<number>((resolve) => {
    const ws = new WebSocket(url, { headers: { cookie: web.cookie ?? '', origin: 'https://evil.example.net' } });
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.on('open', () => resolve(101));
  });
  assert.equal(foreign, 403);
  const ws = new WebSocket(url, { headers: { cookie: web.cookie ?? '', origin: b.base } });
  const got: string[] = [];
  let closed = 0;
  ws.on('message', (d) => got.push(String(d)));
  const closedP = new Promise<void>((r) => ws.on('close', (code) => { closed = code; r(); }));
  await new Promise<void>((r) => ws.on('open', () => r()));
  ws.send(JSON.stringify({ session: id }));
  ws.send(JSON.stringify({ t: 'in', d: 'über ws\n' }));
  for (let i = 0; i < 100 && !got.join('').includes('ECHO:über ws'); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(got.join(''), /ECHO:über ws/);
  // The session cannot be attached a second time (over HTTP neither).
  assert.equal((await b.call(web, 'POST', `/v3/ext/terminal/${id}/io`, {})).status, 404);
  // Switching the extension off ends the session at once.
  assert.equal((await b.call(web, 'PUT', `/v3/vaults/${vault}/extensions/werkbank-test`, { enabled: false })).status, 200);
  await closedP;
  assert.equal(closed, 4403);
  assert.equal((await b.enable(web, vault, 'werkbank-test')).status, 200);
  const audit = (await b.call(owner, 'GET', '/v3/admin/extensions/audit')).body.entries as { what: string; detail: string }[];
  assert.ok(audit.some((e) => e.what === 'terminal.start'));
  assert.ok(audit.some((e) => e.what === 'terminal.end'));
});

test('withdrawing the admin release ends sessions and refuses new ones', async () => {
  const open = await b.call(owner, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, {});
  assert.equal(open.status, 201);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [] })).status, 200);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await b.call(owner, 'POST', `/v3/ext/terminal/${open.body.id as string}/io`, {})).status, 404);
  assert.equal((await b.call(owner, 'POST', `/v3/vaults/${vault}/ext/werkbank-test/terminal`, {})).status, 403);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/werkbank-test/approval', { users: [owner.userId] })).status, 200);
});

test('a scheduled run starts only the declared program with fixed arguments, the server part writes the result', async () => {
  const set = await b.rpc(owner, vault, 'werkbank-test', 'schedule.set', { id: 'lauf', on: true, every: 60, params: { msg: 'hallo; rm -rf /' } });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const run = await b.rpc(owner, vault, 'werkbank-test', 'schedule.runNow', { id: 'lauf' });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  const note = await b.call(owner, 'GET', `/v3/vaults/${vault}/note?path=${encodeURIComponent('Agenten/Protokoll.md')}`);
  assert.equal(note.status, 200);
  assert.match(note.body.content as string, /lauf:hallo; rm -rf \/ secret:undefined/, 'the parameter is one argument, no shell, no server environment');
  // Without the program in the admin's list nothing starts.
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { programs: {} })).status, 200);
  assert.notEqual((await b.rpc(owner, vault, 'werkbank-test', 'schedule.runNow', { id: 'lauf' })).status, 200);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { programs: { fake: process.execPath } })).status, 200);
  // An extension without the right cannot plan.
  assert.equal((await b.enable(web, vault, 'angriff')).status, 200);
  assert.equal((await b.rpc(owner, vault, 'angriff', 'schedule.list', {})).status, 403);
});

test('agent folder: list, write and read inside ~/.claude only; names cannot climb out', async () => {
  assert.equal((await b.rpc(owner, vault, 'werkbank-test', 'agent.write', { kind: 'commands', name: 'hallo.md', content: '# Hallo' })).status, 200);
  assert.deepEqual((await b.rpc(owner, vault, 'werkbank-test', 'agent.list', { kind: 'commands' })).body.result, ['hallo.md']);
  assert.equal((await b.rpc(owner, vault, 'werkbank-test', 'agent.read', { kind: 'commands', name: 'hallo.md' })).body.result, '# Hallo');
  for (const name of ['../x', '..', '.credentials.json', 'a/b', 'a\\b']) assert.equal((await b.rpc(owner, vault, 'werkbank-test', 'agent.read', { kind: 'commands', name })).status, 400, name);
  assert.equal((await b.rpc(owner, vault, 'werkbank-test', 'agent.list', { kind: '..' })).status, 400);
  assert.equal((await b.rpc(owner, vault, 'angriff', 'agent.list', { kind: 'skills' })).status, 403);
});

test('agent folder (7.1 review): create never writes over what is there; a plain write still replaces', async () => {
  const put = (content: string, create: boolean) => b.rpc(owner, vault, 'werkbank-test', 'agent.write', { kind: 'skills', name: 'eigen', content, ...(create ? { create: true } : {}) });
  assert.equal((await put('meins', true)).status, 200);
  assert.equal((await put('vom Paket', true)).status, 409);
  assert.equal((await b.rpc(owner, vault, 'werkbank-test', 'agent.read', { kind: 'skills', name: 'eigen' })).body.result, 'meins');
  assert.equal((await put('bewusst neu', false)).status, 200);
  assert.equal((await b.rpc(owner, vault, 'werkbank-test', 'agent.read', { kind: 'skills', name: 'eigen' })).body.result, 'bewusst neu');
});
