import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { openPty } from '../src/ext/term/pty.js';
import { RECHNER_GRACE_MS } from '../src/ext/term/rechner-hub.js';
import { loadConfig, pairRechner, RechnerAgent, type AgentConfig, type AgentSecrets } from '../src/rechner/agent.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 8.5.0 (owner, 30.11.2026: "die Sitzung im Browser ist schon wieder tot … das darf nicht passieren"): a Claude session on
 * the computer survives a network loss of several minutes; the server waits RECHNER_GRACE_MS (10 minutes, before 2) for
 * the agent, which keeps the session running meanwhile. The wait's clock jumps here; the connection itself is real.
 */

const COCKPIT: TestExtension = {
  manifest: {
    id: 'cockpit-test', name: 'Cockpit-Test', version: '1.0.0', author: 'Test', minAppVersion: '6.0.0', entries: { ui: 'ui.js' },
    permissions: ['process:terminal', 'process:run:claude', 'agent:config', 'ui:view'],
    contributes: { views: [{ id: 'cockpit', title: 'Cockpit' }] },
  },
};
const FAKE = `process.stdout.write('PC-READY\\n'); process.stdin.on('data', (d) => process.stdout.write('PC-ECHO:' + d));`;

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
let cfg: AgentConfig;
let secrets: AgentSecrets;
let dir: string;
let clock = Date.now();
const log: string[] = [];

before(async () => {
  b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, replyMs: 5000, graceNow: () => clock }, rechnerExtensions: ['cockpit-test'] } });
  vault = b.vaultOf(b.owner.userId);
  web = await b.browser(b.owner);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } })).status, 200);
  assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
  dir = await mkdtemp(join(tmpdir(), 'bsa-abriss-'));
  const code = await b.call(web, 'POST', '/v2/pairings');
  cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir, max: 2 });
  secrets = (await loadConfig(dir))!.secrets;
  agent = new RechnerAgent(cfg, secrets, dir, {
    spawn: (_cmd, args, o) => openPty(process.execPath, ['-e', FAKE, '--', ...args], { ...o, backend: 'pipe' }),
    claudePath: 'claude-test', claudeHome: join(dir, 'claude-home'), log: (l) => log.push(l), retryMs: () => 1500,
  });
  void agent.start();
  await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
});
after(async () => {
  agent?.stop();
  await b?.close();
});

const attach = async (id: string) => {
  const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: web.cookie ?? '', origin: b.base } });
  const got: string[] = [];
  ws.on('message', (d) => {
    const m = JSON.parse(String(d)) as { t: string; d?: string };
    if (m.t === 'out' && m.d) got.push(m.d);
  });
  const closed = new Promise<void>((r) => ws.on('close', () => r()));
  await new Promise<void>((r) => ws.on('open', () => r()));
  ws.send(JSON.stringify({ session: id }));
  return { ws, text: () => got.join(''), closed };
};

test('the server waits 10 minutes for the agent (was 2)', () => {
  assert.equal(RECHNER_GRACE_MS, 10 * 60_000);
});

test('a session survives a network loss of 5 minutes and goes on; after more than 10 minutes it ends', async () => {
  const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
  assert.equal(open.status, 201, JSON.stringify(open.body));
  const id = open.body.id as string;
  const t = await attach(id);
  await until(() => t.text().includes('PC-READY'), 'ready');

  // The connection breaks; while it is away, 5 minutes pass.
  (agent as unknown as { ws: WebSocket }).ws.terminate();
  await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.rechner === null, 'server noticed');
  clock += 5 * 60_000;
  await new Promise((r) => setTimeout(r, 400));
  await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.rechner !== null, 'agent back');
  t.ws.send(JSON.stringify({ t: 'in', d: 'noch da\n' }));
  await until(() => t.text().includes('PC-ECHO:noch da'), 'the same session goes on after 5 minutes away');

  // Away for longer than the wait: the server ends it, and the agent ends it on the computer when it is back.
  (agent as unknown as { ws: WebSocket }).ws.terminate();
  await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.rechner === null, 'server noticed again');
  clock += RECHNER_GRACE_MS + 60_000;
  await t.closed;
});
