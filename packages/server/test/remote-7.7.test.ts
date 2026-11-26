import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import { openPty } from '../src/ext/term/pty.js';
import { loadConfig, pairRechner, RechnerAgent } from '../src/rechner/agent.js';
import { parseToAgent, remoteName, remoteNameOk } from '../src/rechner/protocol.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 7.7.0 (Meister): a Claude session of the cockpit also shows in the Claude app and on claude.ai (Remote Control of
 * Claude Code). The page sends only a flag; the server makes the name from the tab title, the agent checks it again.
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

// The "Claude Code" of the tests: prints its arguments.
const FAKE = `process.stdout.write('ARGS=' + JSON.stringify(process.argv.slice(2)) + '\\n'); setInterval(() => {}, 1000);`;

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

describe('names for the Claude app', () => {
  test('a tab title becomes a plain name; anything odd falls back to "Claude"', () => {
    assert.equal(remoteName('Claude 1'), 'Claude-1');
    assert.equal(remoteName('Claude · Kalender-App'), 'Claude-Kalender-App');
    assert.equal(remoteName('Bücher & Größe'), 'Buecher-Groesse');
    assert.equal(remoteName('"; rm -rf / #'), 'rm-rf');
    assert.equal(remoteName('%PATH%^&|<>'), 'PATH');
    assert.equal(remoteName(''), 'Claude');
    assert.equal(remoteName(null), 'Claude');
    assert.equal(remoteName('---'), 'Claude');
    assert.ok(remoteName('x'.repeat(200)).length <= 60);
    for (const bad of ['', ' a', '-a', 'a&b', 'a"b', 'a\nb', 'ä', 'a ', 'a b', 'x'.repeat(61), 7, null]) assert.ok(!remoteNameOk(bad), String(bad));
  });

  test('protocol: open carries a checked name; a bad one drops the frame; older servers send none', () => {
    const base = { t: 'open', id: 'a'.repeat(32), cols: 80, rows: 24, token: 'abc.def_ghi-jklmnopqrstu', agent: null, project: null };
    assert.equal((parseToAgent(JSON.stringify({ ...base, remote: 'Claude-1' })) as { remote: string }).remote, 'Claude-1');
    assert.equal((parseToAgent(JSON.stringify(base)) as { remote: unknown }).remote, null);
    assert.equal(parseToAgent(JSON.stringify({ ...base, remote: 'a" & calc' })), null);
    assert.equal(parseToAgent(JSON.stringify({ ...base, remote: '--dangerously-skip-permissions' })), null);
  });
});

describe('Claude with Remote Control on the computer of the person', () => {
  let b: ExtBooted;
  let web: Who;
  let vault: string;
  let agent: RechnerAgent;

  before(async () => {
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 5000 }, rechnerExtensions: ['cockpit-test'] } });
    vault = b.vaultOf(b.owner.userId);
    web = await b.browser(b.owner);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
    const dir = await mkdtemp(join(tmpdir(), 'bsa-rechner-remote-'));
    const code = await b.call(web, 'POST', '/v2/pairings');
    const cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir, max: 3 });
    const secrets = (await loadConfig(dir))!.secrets;
    agent = new RechnerAgent(cfg, secrets, dir, {
      spawn: (_cmd, args, o) => openPty(process.execPath, ['-e', FAKE, '--', ...args], { ...o, backend: 'pipe' }),
      claudePath: 'claude-test',
      claudeHome: join(dir, 'claude-home'),
      log: () => undefined,
      retryMs: () => 100,
    });
    void agent.start();
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
  });

  after(async () => {
    agent?.stop();
    await b.close();
  });

  const argsOf = async (id: string): Promise<string[]> => {
    const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: web.cookie ?? '', origin: b.base } });
    let text = '';
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as { t: string; d?: string };
      if (m.t === 'out' && m.d) text += m.d;
    });
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ session: id }));
    await until(() => /ARGS=.*\n/.test(text), 'started');
    ws.close();
    return JSON.parse(/ARGS=(.*)\r?\n/.exec(text)?.[1] ?? '[]') as string[];
  };

  test('with the flag: --remote-control and the name from the tab title', async () => {
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', title: 'Claude · Kalender', app: true });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    const args = await argsOf(open.body.id as string);
    const i = args.indexOf('--remote-control');
    assert.ok(i >= 0, JSON.stringify(args));
    assert.equal(args[i + 1], 'Claude-Kalender');
    // The cockpit's status line (subscription limits) comes along as a settings file in the agent's folder.
    const s = args.indexOf('--settings');
    assert.ok(s >= 0, JSON.stringify(args));
    const settings = JSON.parse(await readFile(args[s + 1] ?? '', 'utf8')) as { statusLine: { type: string; command: string } };
    assert.equal(settings.statusLine.type, 'command');
    assert.match(settings.statusLine.command, /backsaide-statusline\.js/);
  });

  test('without the flag: no Remote Control', async () => {
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', title: 'Claude 2' });
    assert.equal(open.status, 201);
    assert.ok(!(await argsOf(open.body.id as string)).includes('--remote-control'));
  });

  test('only a real flag is taken', async () => {
    const r = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', app: '--remote-control' });
    assert.equal(r.status, 400);
  });
});
