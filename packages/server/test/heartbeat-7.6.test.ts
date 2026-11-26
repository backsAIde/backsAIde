import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { openPty } from '../src/ext/term/pty.js';
import { loadConfig, pairRechner, RechnerAgent } from '../src/rechner/agent.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 7.6.0 (found 24.11.2026): after a change in the router the connection between the Pi and the Rechner-Agent died on
 * the way, both sides took it for alive, and "+ Claude" ran into "Dein Rechner hat nicht rechtzeitig geantwortet".
 * Now both ping; a connection that does not answer is ended and the agent connects again by itself.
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

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 300): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

let b: ExtBooted;
let web: Who;
let agent: RechnerAgent;
const lines: string[] = [];

before(async () => {
  b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 3000, heartbeatMs: 400 }, rechnerExtensions: ['cockpit-test'] } });
  web = await b.browser(b.owner);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
  assert.equal((await b.enable(web, b.vaultOf(b.owner.userId), 'cockpit-test')).status, 200);
  const dir = await mkdtemp(join(tmpdir(), 'bsa-beat-'));
  const code = await b.call(web, 'POST', '/v2/pairings');
  const cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir });
  agent = new RechnerAgent(cfg, (await loadConfig(dir))!.secrets, dir, {
    spawn: (_cmd, args, o) => openPty(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', ...args], { ...o, backend: 'pipe' }),
    claudePath: 'claude-test',
    claudeHome: join(dir, 'claude-home'),
    log: (l) => lines.push(l),
    retryMs: () => 100,
    heartbeatMs: 400,
  });
  void agent.start();
  await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
});

after(async () => {
  agent?.stop();
  await b.close();
});

test('a connection that stops answering is noticed and the agent connects again by itself', async () => {
  const connects = (): number => lines.filter((l) => l.startsWith('Verbunden mit')).length;
  assert.equal(connects(), 1);
  // The line dies on the way: the agent's socket reads nothing any more (no pings, no pongs, no messages).
  const socket = (agent as unknown as { ws: { _socket: { pause(): void } } }).ws._socket;
  socket.pause();
  await until(() => lines.some((l) => l.includes('antwortet nicht mehr')), 'the agent notices the dead line');
  await until(() => connects() === 2, 'connected again');
  await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'the server sees the computer again');
});

test('a healthy connection stays (pings are answered)', async () => {
  const before = lines.filter((l) => l.startsWith('Verbunden mit')).length;
  await new Promise((r) => setTimeout(r, 2000));
  assert.equal(lines.filter((l) => l.startsWith('Verbunden mit')).length, before);
  assert.ok(agent.connected);
});
