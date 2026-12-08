import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { WebSocket } from 'ws';
import { openPipe, openPty } from '../src/ext/term/pty.js';
import { loadConfig, pairRechner, RechnerAgent } from '../src/rechner/agent.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 8.4.1 (found on Linux test server, 29.11.2026: "Eine Claude-Sitzung ist zu Ende" on the PC, the cockpit still listed a session and
 * a chat surface took it after a reload): a session whose program really ends on the person's computer leaves the server's
 * list, for a terminal and for a chat, while the agent is connected and when it ended while the connection was down.
 * The program here ends itself (process.exit), as Claude Code does, not through the cockpit.
 */

const COCKPIT: TestExtension = {
  manifest: {
    id: 'cockpit-test', name: 'Cockpit-Test', version: '1.0.0', author: 'Test', minAppVersion: '6.0.0', entries: { ui: 'ui.js' },
    permissions: ['process:terminal', 'process:run:claude', 'agent:config', 'ui:view'], contributes: { views: [{ id: 'cockpit', title: 'Cockpit' }] },
  },
};
// Ends by itself on the line "ende" (exit code 3), like a Claude Code that is done.
const FAKE = `process.stdout.write('PC-READY\\n'); process.stdin.on('data', (d) => { if (String(d).includes('ende')) process.exit(3); });`;

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

let b: ExtBooted;
let web: Who;
let vault: string;
let agent: RechnerAgent;
const agentLog: string[] = [];

before(async () => {
  b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 20_000, replyMs: 5000 }, rechnerExtensions: ['cockpit-test'] } });
  vault = b.vaultOf(b.owner.userId);
  web = await b.browser(b.owner);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } })).status, 200);
  assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
  const dir = await mkdtemp(join(tmpdir(), 'bsa-rechner-ende-'));
  const code = await b.call(web, 'POST', '/v2/pairings');
  const cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir, max: 3 });
  const loaded = await loadConfig(dir);
  assert.ok(loaded);
  agent = new RechnerAgent(cfg, loaded.secrets, dir, {
    spawn: (_cmd, _args, o) => openPty(process.execPath, ['-e', FAKE], { ...o, backend: 'pipe' }),
    spawnPipe: (_cmd, _args, o) => openPipe(process.execPath, ['-e', FAKE], o),
    claudePath: 'claude-test',
    claudeHome: join(dir, 'claude-home'),
    log: (l) => agentLog.push(l),
    retryMs: () => 100,
  });
  void agent.start();
  await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
});

after(async () => {
  agent?.stop();
  await b.close();
});

const listed = async (): Promise<string[]> => ((await b.call(web, 'GET', `/v3/vaults/${vault}/ext/cockpit-test/terminal`)).body.sessions as { id: string }[]).map((s) => s.id);
const open = async (chat: boolean): Promise<string> => {
  const r = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', ...(chat ? { chat: true } : {}) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id as string;
};
// Input straight to the program on the computer (as the page's input would reach it).
const endOnPc = (id: string): void => {
  const p = (agent as unknown as { sessions: Map<string, { pty: { write(d: string): void } }> }).sessions.get(id);
  assert.ok(p, 'runs on the computer');
  p.pty.write('ende\n');
};

for (const chat of [false, true]) {
  test(`${chat ? 'a chat' : 'a terminal'} whose program ends on the computer leaves the list at once`, async () => {
    const id = await open(chat);
    await until(() => agent.running() >= 1, 'started on the computer');
    assert.ok((await listed()).includes(id));
    endOnPc(id);
    await until(async () => !(await listed()).includes(id), 'gone from the server list');
    assert.equal(agent.running(), 0);
  });

  test(`${chat ? 'a chat' : 'a terminal'} that ended while the connection was down leaves the list after the reconnect`, async () => {
    const id = await open(chat);
    await until(() => agent.running() >= 1, 'started on the computer');
    const before = agentLog.length;
    (agent as unknown as { ws: WebSocket }).ws.terminate();
    endOnPc(id);
    await until(() => agentLog.slice(before).some((l) => l.includes('zu Ende')), 'ended on the computer');
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.rechner !== null && agentLog.slice(before).some((l) => l.startsWith('Verbunden')), 'back again');
    await until(async () => !(await listed()).includes(id), 'gone from the server list after the reconnect');
  });
}
