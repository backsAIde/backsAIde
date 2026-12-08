import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { WebSocket } from 'ws';
import { openPty } from '../src/ext/term/pty.js';
import { loadConfig, pairRechner, RechnerAgent } from '../src/rechner/agent.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 8.7.0 (owner, 06.12.2026): a new cockpit session tries the person's computers in order (the one the person put first,
 * then pairing order) and goes to the next connected one when the first does not answer a ping within a few seconds.
 * The answer and the list say where it runs and which computers before it were not reachable. Up to 8.6 a session
 * always went to the newest connection, and a sleeping laptop whose connection the server still held made the start
 * fail with "Dein Rechner hat nicht rechtzeitig geantwortet".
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

/** 8.7.0 security review, L1: an extension with a terminal that may not use the person's computers (server only). */
const OTHER: TestExtension = { manifest: { ...COCKPIT.manifest, id: 'other-test', name: 'Anderes' } };

const FAKE = `process.stdout.write('PC-READY\\n'); process.stdin.on('data', (d) => process.stdout.write('PC-ECHO:' + d));`;

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

interface Machine {
  id: string;
  name: string;
  connected: boolean;
}

describe('8.7.0: the session goes to the next computer when the first does not answer', () => {
  let b: ExtBooted;
  let web: Who;
  let vault: string;
  const agents: Record<string, RechnerAgent> = {};

  const pair = async (name: string): Promise<RechnerAgent> => {
    const dir = await mkdtemp(join(tmpdir(), `bsa-wechsel-${name}-`));
    const code = await b.call(web, 'POST', '/v2/pairings');
    assert.equal(code.status, 201, JSON.stringify(code.body));
    const cfg = await pairRechner({ url: b.base, code: code.body.code as string, name, workdir: join(dir, 'arbeit'), dir, max: 3 });
    const loaded = await loadConfig(dir);
    assert.ok(loaded);
    const a = new RechnerAgent(cfg, loaded.secrets, dir, {
      spawn: (_cmd, args, o) => openPty(process.execPath, ['-e', FAKE, '--', ...args], { ...o, backend: 'pipe' }),
      claudePath: 'claude-test',
      claudeHome: join(dir, 'claude-home'),
      log: () => undefined,
      retryMs: () => 100,
    });
    void a.start();
    return a;
  };

  const machines = async (): Promise<{ machine?: string; machines: Machine[] }> => {
    const r = await b.call(web, 'GET', `/v3/vaults/${vault}/ext/cockpit-test/projects`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as unknown as { machine?: string; machines: Machine[] };
  };

  const open = async (extra: Record<string, unknown> = {}) => b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', ...extra });

  const listed = async (id: string) => ((await b.call(web, 'GET', `/v3/vaults/${vault}/ext/cockpit-test/terminal`)).body.sessions as { id: string; machine?: string; skipped?: string[] }[]).find((s) => s.id === id);

  const close = async (id: string): Promise<void> => {
    assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${id}`)).status, 200);
  };

  /** Like a laptop that went to sleep: its connection stays open on the server, but nothing comes back (no pong). */
  const sleep = (a: RechnerAgent): void => {
    const ws = (a as unknown as { ws: WebSocket | null }).ws;
    assert.ok(ws);
    (ws as unknown as { _socket: { pause(): void } })._socket.pause();
  };
  const wake = (a: RechnerAgent): void => {
    const ws = (a as unknown as { ws: WebSocket | null }).ws;
    (ws as unknown as { _socket: { resume(): void } } | null)?._socket.resume();
  };

  before(async () => {
    b = await extBoot([COCKPIT, OTHER], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 3000, probeMs: 400, heartbeatMs: 60_000 }, rechnerExtensions: ['cockpit-test'] } });
    vault = b.vaultOf(b.owner.userId);
    web = await b.browser(b.owner);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } })).status, 200);
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/other-test/approval', { users: [b.owner.userId] })).status, 200);
    assert.equal((await b.enable(web, vault, 'other-test')).status, 200);
    // Paired in the owner's order: first the Surface, then the Werkstatt-PC (which connects last: the newest connection).
    agents.surface = await pair('Surface');
    await until(async () => (await machines()).machines.some((m) => m.name === 'Surface' && m.connected), 'Surface connected');
    agents.werkstatt = await pair('Werkstatt-PC');
    await until(async () => (await machines()).machines.every((m) => m.connected) && (await machines()).machines.length === 2, 'both connected');
  });

  after(async () => {
    for (const a of Object.values(agents)) a.stop();
    await b.close();
  });

  test('without a choice the order is the pairing order, not the newest connection', async () => {
    const m = await machines();
    assert.deepEqual(m.machines.map((x) => x.name), ['Surface', 'Werkstatt-PC']);
    assert.equal(m.machine, 'Surface');
    const r = await open();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.machine, 'Surface');
    assert.deepEqual(r.body.skipped, []);
    assert.equal(agents.surface?.running(), 1);
    assert.equal(agents.werkstatt?.running(), 0);
    const s = await listed(r.body.id as string);
    assert.equal(s?.machine, 'Surface');
    await close(r.body.id as string);
    await until(() => agents.surface?.running() === 0, 'ended');
  });

  test('a sleeping first computer: the session starts on the next one within seconds and says so', async () => {
    assert.ok(agents.surface);
    sleep(agents.surface);
    try {
      const t0 = Date.now();
      const r = await open();
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.ok(Date.now() - t0 < 2500, `switched after ${Date.now() - t0} ms, not after the full reply wait`);
      assert.equal(r.body.machine, 'Werkstatt-PC');
      assert.deepEqual(r.body.skipped, ['Surface']);
      assert.equal(agents.werkstatt?.running(), 1);
      const s = await listed(r.body.id as string);
      assert.deepEqual([s?.machine, s?.skipped], ['Werkstatt-PC', ['Surface']]);
      // The cockpit's overview asks the same computer a new session would start on.
      assert.equal((await machines()).machine, 'Werkstatt-PC');
      await close(r.body.id as string);
      // Resuming a chat stays on the first computer: the conversation is stored only there.
      const resumed = await open({ chat: true, resume: '0b3c5d7e-1111-4222-8333-444455556666' });
      assert.equal(resumed.status, 504, JSON.stringify(resumed.body));
      assert.equal(resumed.body.error, 'rechner_timeout');
      assert.equal(agents.werkstatt?.running(), 0);
    } finally {
      wake(agents.surface);
    }
    await until(() => agents.werkstatt?.running() === 0, 'ended');
  });

  test('the person puts another computer first; it is used and listed first, null goes back to pairing order', async () => {
    const before = await machines();
    const werkstatt = before.machines.find((m) => m.name === 'Werkstatt-PC');
    assert.ok(werkstatt);
    assert.equal((await b.call(web, 'PUT', `/v3/vaults/${vault}/ext/cockpit-test/machine`, { id: werkstatt.id })).status, 200);
    assert.deepEqual((await machines()).machines.map((x) => x.name), ['Werkstatt-PC', 'Surface']);
    const r = await open();
    assert.equal(r.status, 201);
    assert.equal(r.body.machine, 'Werkstatt-PC');
    await close(r.body.id as string);
    assert.equal((await b.call(web, 'PUT', `/v3/vaults/${vault}/ext/cockpit-test/machine`, { id: null })).status, 200);
    assert.deepEqual((await machines()).machines.map((x) => x.name), ['Surface', 'Werkstatt-PC']);
    await until(() => agents.werkstatt?.running() === 0, 'ended');
  });

  test('an extension that may not use the computers neither sees nor orders them (security review 8.7.0, L1)', async () => {
    const other = await b.call(web, 'GET', `/v3/vaults/${vault}/ext/other-test/projects`);
    assert.equal(other.status, 200, JSON.stringify(other.body));
    assert.equal(other.body.machines, undefined);
    const werkstatt = (await machines()).machines.find((m) => m.name === 'Werkstatt-PC');
    assert.ok(werkstatt);
    assert.equal((await b.call(web, 'PUT', `/v3/vaults/${vault}/ext/other-test/machine`, { id: werkstatt.id })).status, 404);
    assert.deepEqual((await machines()).machines.map((x) => x.name), ['Surface', 'Werkstatt-PC'], 'order unchanged');
  });

  test('a first computer that is not connected at all is named as not reachable', async () => {
    agents.surface?.stop();
    await until(async () => (await machines()).machines.find((m) => m.name === 'Surface')?.connected === false, 'Surface gone');
    const r = await open();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.machine, 'Werkstatt-PC');
    assert.deepEqual(r.body.skipped, ['Surface']);
    await close(r.body.id as string);
    await until(() => agents.werkstatt?.running() === 0, 'ended');
  });

  test('only the person\'s own computers can be put first; nothing else is taken', async () => {
    assert.equal((await b.call(web, 'PUT', `/v3/vaults/${vault}/ext/cockpit-test/machine`, { id: '0123456789abcdef' })).status, 404);
    assert.equal((await b.call(web, 'PUT', `/v3/vaults/${vault}/ext/cockpit-test/machine`, { id: '../x' })).status, 400);
    assert.equal((await b.call(web, 'PUT', `/v3/vaults/${vault}/ext/cockpit-test/machine`, { id: 7 })).status, 400);
    // Another person cannot put the owner's computer first for themselves.
    const m = await b.member('Mia');
    const mweb = await b.browser(m);
    const mv = b.vaultOf(m.userId);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId, m.userId] })).status, 200);
    assert.equal((await b.enable(mweb, mv, 'cockpit-test')).status, 200);
    const werkstatt = (await machines()).machines.find((x) => x.name === 'Werkstatt-PC');
    assert.ok(werkstatt);
    assert.equal((await b.call(mweb, 'PUT', `/v3/vaults/${mv}/ext/cockpit-test/machine`, { id: werkstatt.id })).status, 404);
    const theirs = await b.call(mweb, 'GET', `/v3/vaults/${mv}/ext/cockpit-test/projects`);
    assert.equal(theirs.body.machines, undefined, 'another person sees none of the owner\'s computers');
  });
});
