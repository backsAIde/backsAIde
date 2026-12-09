import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import { tokenKeyId } from '../src/crypto/keystore.js';
import { openPty } from '../src/ext/term/pty.js';
import { loadConfig, pairRechner, projectDirName, RechnerAgent, type AgentConfig, type AgentSecrets } from '../src/rechner/agent.js';
import { parseFromAgent, parseToAgent } from '../src/rechner/protocol.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 7.3 (Rechner-Agent): Claude Code of the cockpit runs on the person's own computer. The computer pairs like a phone,
 * connects itself, gets only its own person's sessions, the bytes go both ways, images and Vorgänge come from its work
 * folder only, a lost connection keeps the sessions, a revoked key ends everything, and the admin decides whether the
 * server may still start Claude itself.
 */

const COCKPIT: TestExtension = {
  manifest: {
    id: 'cockpit-test',
    name: 'Cockpit-Test',
    version: '1.0.0',
    author: 'Test',
    minAppVersion: '6.0.0',
    entries: { ui: 'ui.js' },
    permissions: ['process:terminal', 'process:run:claude', 'agent:config', 'ui:view'],
    contributes: { views: [{ id: 'cockpit', title: 'Cockpit' }] },
  },
};

// The "Claude Code" of the tests: says where it runs and echoes the input.
const FAKE = `process.stdout.write('PC-READY ' + process.argv.slice(1).join(' ') + '\\n'); process.stdin.on('data', (d) => process.stdout.write('PC-ECHO:' + d));`;
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
const UUID = '0b3c5d7e-1111-4222-8333-444455556666';
const OTHER_UUID = '9f8e7d6c-1111-4222-8333-444455556666';

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

describe('protocol', () => {
  test('the agent takes only well-formed requests; no program, path or odd agent name gets through', () => {
    const id = 'a'.repeat(32);
    assert.ok(parseToAgent(JSON.stringify({ t: 'open', id, cols: 80, rows: 24, token: 'abc.def_ghi-jklmnopqrstu', agent: null })));
    assert.equal(parseToAgent(JSON.stringify({ t: 'open', id, cols: 80, rows: 24, token: 'abc def', agent: null })), null);
    assert.equal(parseToAgent(JSON.stringify({ t: 'open', id, cols: 80, rows: 24, token: 'abc.def_ghi-jklmnopqrstu', agent: '../x' })), null);
    assert.equal(parseToAgent(JSON.stringify({ t: 'run', id, program: 'cmd.exe' })), null);
    assert.equal(parseToAgent(JSON.stringify({ t: 'file', req: 'b'.repeat(16), id, name: '..\\evil.png', b64: '' })), null);
    assert.equal(parseToAgent(JSON.stringify({ t: 'log', req: 'b'.repeat(16), uuid: '../../etc/passwd' })), null);
    assert.equal(parseToAgent('kein json'), null);
    // The server takes only known answers of the agent.
    assert.equal(parseFromAgent(JSON.stringify({ t: 'out', id: 'x', d: 'a' })), null);
    assert.equal(parseFromAgent(JSON.stringify({ t: 'hello', protocol: 1, name: 'PC\u001b[31m', version: '7.3.0', max: 3, sessions: [] }))?.t, 'hello');
    assert.equal((parseFromAgent(JSON.stringify({ t: 'hello', protocol: 1, name: 'PC\u001b[31m', version: '7.3.0', max: 3, sessions: [] })) as { name: string }).name, 'PC[31m');
  });

  test('Claude Code project folder of the work folder', () => {
    assert.equal(projectDirName('D:\\ERIKA~1\\backsAIde-Arbeit').endsWith('ERIKA-1-backsAIde-Arbeit'), true);
  });
});

describe('server and agent', () => {
  let b: ExtBooted;
  let web: Who;
  let vault: string;
  let dir: string;
  let claudeHome: string;
  let cfg: AgentConfig;
  let secrets: AgentSecrets;
  let agent: RechnerAgent;
  const agentLog: string[] = [];

  const startAgent = (): RechnerAgent => {
    const a = new RechnerAgent(cfg, secrets, dir, {
      spawn: (_cmd, args, o) => openPty(process.execPath, ['-e', FAKE, '--', ...args], { ...o, backend: 'pipe' }),
      claudePath: 'claude-test',
      claudeHome,
      log: (l) => agentLog.push(l),
      retryMs: () => 100,
    });
    void a.start();
    return a;
  };

  const attach = async (who: Who, id: string) => {
    const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: who.cookie ?? '', origin: b.base } });
    const got: string[] = [];
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as { t: string; d?: string };
      if (m.t === 'out' && m.d) got.push(m.d);
    });
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ session: id }));
    return { ws, text: () => got.join(''), closed };
  };

  before(async () => {
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 5000 }, rechnerExtensions: ['cockpit-test'] } });
    vault = b.vaultOf(b.owner.userId);
    web = await b.browser(b.owner);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } })).status, 200);
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
    dir = await mkdtemp(join(tmpdir(), 'bsa-rechner-'));
    claudeHome = join(dir, 'claude-home');
    // Pairing with a code the person made in the browser, like a phone.
    const code = await b.call(web, 'POST', '/v2/pairings');
    assert.equal(code.status, 201, JSON.stringify(code.body));
    cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir, max: 2 });
    const loaded = await loadConfig(dir);
    assert.ok(loaded);
    secrets = loaded.secrets;
    assert.ok(!(await readFile(join(dir, 'rechner.json'), 'utf8')).includes(secrets.token), 'the key is not in the file as it is');
    agent = startAgent();
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
  });

  after(async () => {
    agent?.stop();
    await b.close();
  });

  test('Claude Code of the cockpit starts on the computer; the bytes go both ways; the list says where it runs', async () => {
    const me = await b.call(web, 'GET', '/v3/me/rechner');
    assert.equal((me.body.rechner as { name: string }).name, 'Test-PC');
    // 9.1.0: the app tells a missing agent from none by `paired`.
    assert.equal(me.body.paired, true);
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', title: 'Am PC' });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    assert.equal(open.body.backend, 'rechner');
    const id = open.body.id as string;
    const t = await attach(web, id);
    await until(() => t.text().includes('PC-READY'), 'started on the computer');
    // Claude Code got the notes: an MCP configuration with the person's "Für Claude" key, written on the computer.
    assert.match(t.text(), /--mcp-config \S+backsaide-mcp\.json/);
    const mcp = JSON.parse(await readFile(join(dir, 'backsaide-mcp.json'), 'utf8')) as { mcpServers: { backsaide: { url: string; headers: { Authorization: string } } } };
    assert.equal(mcp.mcpServers.backsaide.url, `${b.base}/mcp`);
    const key = mcp.mcpServers.backsaide.headers.Authorization.slice(7);
    const tools = await fetch(`${b.base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    assert.equal(tools.status, 200, 'the key works for the notes');
    t.ws.send(JSON.stringify({ t: 'in', d: 'hallo\n' }));
    await until(() => t.text().includes('PC-ECHO:hallo'), 'echo from the computer');
    const list = (await b.call(web, 'GET', `/v3/vaults/${vault}/ext/cockpit-test/terminal`)).body.sessions as { id: string; onPc: boolean }[];
    assert.equal(list.find((s) => s.id === id)?.onPc, true);
    // The server's own limits do not count sessions on computers.
    assert.equal((await b.call(web, 'GET', '/v3/admin/extensions')).body.limits !== undefined, true);
    assert.equal(((await b.call(web, 'GET', '/v3/admin/extensions')).body.limits as { running: number }).running, 0);
    // An image dropped into the session lands in the work folder on the computer.
    const up = await fetch(`${b.base}/v3/vaults/${vault}/ext/cockpit-test/terminal/${id}/datei?name=bild.png`, { method: 'POST', headers: { cookie: web.cookie ?? '', origin: b.base, 'content-type': 'application/octet-stream' }, body: PNG });
    assert.equal(up.status, 201);
    const path = ((await up.json()) as { path: string }).path;
    assert.ok(path.startsWith(join(dir, 'arbeit', 'bilder')), path);
    assert.deepEqual(await readFile(path), PNG);
    assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
    await t.closed;
    await until(() => agent.running() === 0, 'ended on the computer');
  });

  test('Vorgänge come from the work folder of the computer only, never from other Claude sessions there', async () => {
    const proj = join(claudeHome, 'projects', projectDirName(cfg.workdir));
    const elsewhere = join(claudeHome, 'projects', 'C--privat');
    await mkdir(proj, { recursive: true });
    await mkdir(elsewhere, { recursive: true });
    const line = (text: string, who: 'user' | 'assistant') => JSON.stringify({ type: who, timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text }] } });
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
    assert.equal(open.status, 201);
    await writeFile(join(proj, `${UUID}.jsonl`), `${line('Plane die Woche', 'user')}\n${line('Erledigt', 'assistant')}\n`);
    await writeFile(join(elsewhere, `${OTHER_UUID}.jsonl`), `${line('Geheim', 'user')}\n`);
    assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${open.body.id as string}`)).status, 200);
    await until(async () => ((await b.call(web, 'GET', '/v3/vorgaenge')).body.vorgaenge as { id: string }[]).some((v) => v.id === UUID), 'vorgang from the computer');
    const all = (await b.call(web, 'GET', '/v3/vorgaenge')).body.vorgaenge as { id: string }[];
    assert.ok(!all.some((v) => v.id === OTHER_UUID), 'another Claude session of the computer is never read');
  });

  test('a lost connection keeps the session; the agent comes back and it goes on', async () => {
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
    const id = open.body.id as string;
    const t = await attach(web, id);
    await until(() => t.text().includes('PC-READY'), 'ready');
    (agent as unknown as { ws: WebSocket }).ws.terminate();
    await until(() => agentLog.some((l) => l.includes('neuer Versuch')), 'agent noticed');
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.rechner !== null, 'back again');
    t.ws.send(JSON.stringify({ t: 'in', d: 'weiter\n' }));
    await until(() => t.text().includes('PC-ECHO:weiter'), 'echo after the reconnect');
    assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
    await t.closed;
  });

  test('only a device key connects as a computer: no browser, no page, no "Für Claude" key', async () => {
    const tryWs = (headers: Record<string, string>) =>
      new Promise<number>((r) => {
        const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/rechner`, { headers });
        ws.on('unexpected-response', (_q, res) => r(res.statusCode ?? 0));
        ws.on('open', () => {
          ws.close();
          r(101);
        });
        ws.on('error', () => undefined);
      });
    assert.equal(await tryWs({ cookie: web.cookie ?? '', origin: b.base }), 403);
    assert.equal(await tryWs({ authorization: `Bearer ${secrets.token}`, 'x-device': cfg.device, origin: 'https://evil.example' }), 403);
    const mcp = JSON.parse(await readFile(join(dir, 'backsaide-mcp.json'), 'utf8')) as { mcpServers: { backsaide: { headers: { Authorization: string } } } };
    assert.equal(await tryWs({ authorization: mcp.mcpServers.backsaide.headers.Authorization }), 403);
    assert.equal(await tryWs({ authorization: 'Bearer falsch' }), 401);
    // Review 7.3 (finding 2): the person's phone key is no computer's key.
    assert.equal(await tryWs({ authorization: `Bearer ${b.owner.token}`, 'x-device': b.owner.device }), 403);
  });

  test('the computer\'s key opens nothing but its own channel; an old device cannot become a computer', async () => {
    const h = { authorization: `Bearer ${secrets.token}`, 'x-device': cfg.device, ...(secrets.deviceSecret ? { 'x-device-secret': secrets.deviceSecret } : {}) };
    assert.equal((await fetch(`${b.base}/v3/me/rechner`, { headers: h })).status, 200);
    assert.equal((await fetch(`${b.base}/v3/vaults`, { headers: h })).status, 401);
    assert.equal((await fetch(`${b.base}/v3/vorgaenge`, { headers: h })).status, 401);
    assert.equal((await fetch(`${b.base}/mcp`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })).status, 401);
    const gate = b.service.ext.agentGate;
    await assert.rejects(gate.registerRechner('0123456789abcdef', b.owner.userId, Date.now() - 11 * 60_000), /denied|not_fresh/);
    await assert.rejects(gate.registerRechner('0123456789abcdef', b.owner.userId, null));
    assert.equal(gate.isRechner('0123456789abcdef'), false);
  });

  test('another person never gets this computer; with "only on the computer" the server starts no Claude', async () => {
    const m = await b.member('Mia');
    const mweb = await b.browser(m);
    const mv = b.vaultOf(m.userId);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId, m.userId] })).status, 200);
    assert.equal((await b.enable(mweb, mv, 'cockpit-test')).status, 200);
    assert.equal((await b.call(mweb, 'GET', '/v3/me/rechner')).body.rechner, null);
    assert.equal((await b.call(mweb, 'GET', '/v3/me/rechner')).body.paired, false, 'Mia has no computer paired');
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { claudeOn: 'pc-only' })).status, 200);
    const refused = await b.call(mweb, 'POST', `/v3/vaults/${mv}/ext/cockpit-test/terminal`, { program: 'claude' });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error, 'rechner_offline');
    assert.equal(agent.running(), 0, 'nothing went to the owner\'s computer');
    // "Always on the server": the owner's computer is left alone.
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { claudeOn: 'server' })).status, 200);
    const onServer = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
    assert.equal(onServer.status, 201);
    assert.notEqual(onServer.body.backend, 'rechner');
    assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${onServer.body.id as string}`)).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { claudeOn: 'nirgends' })).status, 400);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { claudeOn: 'pc' })).status, 200);
  });

  test('the computer allows at most its own number of sessions', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const r = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
      assert.equal(r.status, 201);
      ids.push(r.body.id as string);
    }
    const third = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
    assert.equal(third.status, 429);
    assert.equal(third.body.error, 'rechner_full');
    for (const id of ids) assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
    await until(() => agent.running() === 0, 'ended');
    // Review 7.3 (finding 4): ended sessions leave the server's map at once.
    assert.equal((b.service.ext.terminal.rechner as unknown as { ptys: Map<string, unknown> }).ptys.size, 0);
  });

  test('a session the server does not know is ended on the computer when it comes back', async () => {
    const r = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
    const id = r.body.id as string;
    await until(() => agent.running() === 1, 'running');
    // The server forgets it while the computer is away (the kill could not be sent).
    const ws = (agent as unknown as { ws: WebSocket }).ws;
    const hub = b.service.ext.terminal.rechner as unknown as { conns: Map<string, { ws: { send: (s: string) => void } }> };
    for (const c of hub.conns.values()) c.ws.send = () => undefined;
    assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
    assert.equal(agent.running(), 1, 'the kill did not reach the computer');
    ws.terminate();
    await until(() => agent.running() === 0, 'ended at hello');
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.rechner !== null, 'back');
  });

  test('other extensions with a terminal never reach the computer', async () => {
    const term = b.service.ext.terminal;
    assert.equal(term.claudePlace(b.owner.userId, 'cockpit-test'), 'pc');
    assert.equal(term.claudePlace(b.owner.userId, 'fremde-erweiterung'), 'server');
  });

  test('revoking the computer\'s key ends its sessions and the agent stops', async () => {
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
    assert.equal(open.status, 201);
    const t = await attach(web, open.body.id as string);
    await until(() => agent.running() === 1, 'running');
    const mcpKeyId = Object.values(b.service.ext.store.state.rechnerDevices)[0]?.mcpKeyId;
    assert.ok(mcpKeyId);
    await b.service.revokeToken(tokenKeyId(secrets.token) as string);
    assert.match(await agent.done, /getrennt|nicht mehr an/);
    await t.closed;
    assert.equal(agent.running(), 0);
    assert.equal((await b.call(web, 'GET', '/v3/me/rechner')).body.rechner, null);
    // Review 7.3 (finding 3): the computer's notes key goes with it.
    await until(() => !b.service.tokens().some((k) => k.id === mcpKeyId), 'notes key revoked');
    assert.equal(Object.keys(b.service.ext.store.state.rechnerDevices).length, 0);
    assert.equal((await b.call(web, 'GET', '/v3/me/rechner')).body.paired, false, 'no computer paired any more');
  });

  test('"rechner trennen" revokes the computer\'s keys on the server', async () => {
    const d2 = await mkdtemp(join(tmpdir(), 'bsa-rechner2-'));
    const code = await b.call(web, 'POST', '/v2/pairings');
    const c2 = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Zweit-PC', workdir: join(d2, 'arbeit'), dir: d2 });
    const l2 = await loadConfig(d2);
    assert.ok(l2);
    const keyId = tokenKeyId(l2.secrets.token) as string;
    assert.ok(b.service.ext.agentGate.isRechner(keyId));
    const { rechnerCommand } = await import('../src/rechner/agent.js');
    assert.equal(await rechnerCommand(['trennen'], { ...process.env, BSA_RECHNER_DIR: d2 }), 0);
    assert.ok(!b.service.tokens().some((k) => k.id === keyId), 'device key revoked');
    assert.equal(b.service.ext.agentGate.isRechner(keyId), false);
    assert.equal(c2.name, 'Zweit-PC');
  });
});
