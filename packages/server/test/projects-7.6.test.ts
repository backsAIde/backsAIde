import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import { openPty } from '../src/ext/term/pty.js';
import { projectFolder, projectList } from '../src/ext/term/projects.js';
import { loadConfig, pairRechner, RechnerAgent, type AgentConfig, type AgentSecrets } from '../src/rechner/agent.js';
import { agentKnowsProjects, parseFromAgent, parseToAgent, projectNameOk } from '../src/rechner/protocol.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 7.6.0 (Meister): every person has their own folder, each project is a folder in it, and Claude works in the project
 * folder from its first second. Names are checked by the server, the Linux helper and the Rechner-Agent each on their
 * own; links, `..` and other people's folders stay out.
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

// The "Claude Code" of the tests: says in which folder it was started.
const FAKE = `process.stdout.write('CWD=' + process.cwd() + '\\n'); setInterval(() => {}, 1000);`;

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

describe('names', () => {
  test('project names: letters, digits, . _ -, no dot start, no .., not "bilder", no Windows device names', () => {
    for (const ok of ['Kalender', 'kalender-app', 'v1.2', 'A_b', '7']) assert.ok(projectNameOk(ok), ok);
    for (const bad of ['', '.git', '..', 'a..b', 'a/b', 'a\\b', 'bilder', 'Bilder', 'con', 'COM1', 'lpt9.txt', 'ende.', '-x', 'ä', 'a b', 'x'.repeat(61), 42, null]) assert.ok(!projectNameOk(bad), String(bad));
  });

  test('agents from 7.6 on know projects; older ones are asked to update', () => {
    assert.ok(agentKnowsProjects('7.6.0'));
    assert.ok(agentKnowsProjects('8.0.1'));
    assert.ok(!agentKnowsProjects('7.5.1'));
    assert.ok(!agentKnowsProjects('kaputt'));
  });

  test('protocol: open carries a checked project; a bad one drops the frame; projects lists only good names', () => {
    const id = 'a'.repeat(32);
    const base = { t: 'open', id, cols: 80, rows: 24, token: 'abc.def_ghi-jklmnopqrstu', agent: null };
    assert.equal((parseToAgent(JSON.stringify({ ...base, project: 'Kalender' })) as { project: string }).project, 'Kalender');
    assert.equal((parseToAgent(JSON.stringify(base)) as { project: unknown }).project, null, 'old servers send none');
    assert.equal(parseToAgent(JSON.stringify({ ...base, project: '../../etc' })), null);
    assert.equal(parseToAgent(JSON.stringify({ ...base, project: 'C:\\Windows' })), null);
    assert.ok(parseToAgent(JSON.stringify({ t: 'projects', req: 'b'.repeat(16) })));
    const r = parseFromAgent(JSON.stringify({ t: 'projects', req: 'b'.repeat(16), names: ['ok', '../x', 'bilder', 'auch-ok'] })) as { names: string[] };
    assert.deepEqual(r.names, ['ok', 'auch-ok']);
  });

  test('the Linux helper checks project names the same way', () => {
    const helper = fileURLToPath(new URL('../../../deploy/linux/backsaide-term', import.meta.url));
    const fn = /project_name\(\) \{[\s\S]*?\n\}/.exec(readFileSyncText(helper))?.[0];
    assert.ok(fn, 'project_name in the helper');
    const check = (name: string): boolean => spawnSync('sh', ['-c', `die() { exit 1; }\n${fn}\nproject_name "$1"`, 'sh', name]).status === 0;
    for (const ok of ['Kalender', 'kalender-app', 'v1.2', 'A_b']) assert.ok(check(ok), ok);
    for (const bad of ['', '.git', '..', 'a..b', 'a/b', 'bilder', 'BILDER', 'ende.', '-x', 'a b', 'x'.repeat(61)]) assert.ok(!check(bad), bad);
  });
});

function readFileSyncText(p: string): string {
  return spawnSync(process.execPath, ['-e', `process.stdout.write(require('fs').readFileSync(${JSON.stringify(p)}, 'utf8'))`], { encoding: 'utf8' }).stdout;
}

describe('folders', () => {
  test('a project folder is made inside the work folder; links and files in its place are refused', async () => {
    const work = join(await mkdtemp(join(tmpdir(), 'bsa-proj-')), 'arbeit');
    const dir = await projectFolder(work, 'Kalender');
    assert.equal(await realpath(dir), join(await realpath(work), 'Kalender'));
    assert.equal(await projectFolder(work, 'Kalender'), dir, 'again: the same folder');
    await writeFile(join(work, 'datei'), 'x');
    await assert.rejects(projectFolder(work, 'datei'));
    await assert.rejects(projectFolder(work, '../draussen'));
    const outside = await mkdtemp(join(tmpdir(), 'bsa-fremd-'));
    const linked = await symlink(outside, join(work, 'Link'), 'junction').then(() => true, () => false);
    if (linked) await assert.rejects(projectFolder(work, 'Link'), 'a link to another folder');
    await mkdir(join(work, '.versteckt'));
    assert.deepEqual(await projectList(work), ['Kalender'], 'only real project folders with good names');
  });
});

describe('Claude starts in the project folder on the person\'s computer', () => {
  let b: ExtBooted;
  let web: Who;
  let vault: string;
  let dir: string;
  let cfg: AgentConfig;
  let secrets: AgentSecrets;
  let agent: RechnerAgent;

  before(async () => {
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 5000 }, rechnerExtensions: ['cockpit-test'] } });
    vault = b.vaultOf(b.owner.userId);
    web = await b.browser(b.owner);
    assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
    dir = await mkdtemp(join(tmpdir(), 'bsa-rechner-proj-'));
    const code = await b.call(web, 'POST', '/v2/pairings');
    cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir, max: 3 });
    secrets = (await loadConfig(dir))!.secrets;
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

  const cwdOf = async (id: string): Promise<string> => {
    const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: web.cookie ?? '', origin: b.base } });
    let text = '';
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as { t: string; d?: string };
      if (m.t === 'out' && m.d) text += m.d;
    });
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ session: id }));
    await until(() => /CWD=.*\n/.test(text), 'started');
    ws.close();
    return /CWD=(.*)\r?\n/.exec(text)?.[1] ?? '';
  };

  test('with a project: started in <work folder>/<project>, made if missing; listed afterwards', async () => {
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', project: 'Kalender-App' });
    assert.equal(open.status, 201, JSON.stringify(open.body));
    assert.equal(await realpath(await cwdOf(open.body.id as string)), await realpath(join(cfg.workdir, 'Kalender-App')));
    const list = await b.call(web, 'GET', `/v3/vaults/${vault}/ext/cockpit-test/projects`);
    assert.equal(list.status, 200);
    assert.deepEqual(list.body, { place: 'pc', names: ['Kalender-App'] });
  });

  test('without a project: started in the work folder itself', async () => {
    const open = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude' });
    assert.equal(open.status, 201);
    assert.equal(await realpath(await cwdOf(open.body.id as string)), await realpath(cfg.workdir));
  });

  test('bad project names and a project for a plain terminal are refused by the server', async () => {
    for (const project of ['../draussen', 'bilder', 'a/b', '.ssh']) {
      const r = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', project });
      assert.equal(r.status, 400, project);
      assert.equal(r.body.error, 'bad_project');
    }
    const shell = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { project: 'Kalender-App' });
    assert.equal(shell.status, 400);
  });

  test('a link in place of a project folder on the computer is refused by the agent', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'bsa-fremd-'));
    const linked = await symlink(outside, join(cfg.workdir, 'Umweg'), 'junction').then(() => true, () => false);
    if (!linked) return;
    const r = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', project: 'Umweg' });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.error, 'bad_project');
    assert.equal(await readFile(join(outside, 'x'), 'utf8').catch(() => 'nichts'), 'nichts');
  });
});
