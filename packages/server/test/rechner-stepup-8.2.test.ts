import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { WebSocket } from 'ws';
import { hotp } from '../src/mfa.js';
import { openPty } from '../src/ext/term/pty.js';
import { blockedTools, DEFAULT_BLOCKED, loadConfig, pairRechner, RechnerAgent, rechnerCommand } from '../src/rechner/agent.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 8.2 (security review 8.2, finding D3): whoever controls the cockpit page must not be able to start Claude Code with
 * command rights on the person's computer alone. With two-factor sign-in on, every session there needs a fresh code of
 * the authenticator app; and the computer itself blocks tools (default Bash) chosen at pairing, never by the server.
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

const FAKE = `process.stdout.write('PC-READY ' + process.argv.slice(1).join(' ') + '\\n'); process.stdin.on('data', () => {});`;

async function until(f: () => boolean | Promise<boolean>, what: string, tries = 200): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout: ${what}`);
}

describe('block list on the computer', () => {
  test('commands (Bash, PowerShell, Monitor) are blocked unless allowed at pairing; only plain tool names', () => {
    assert.deepEqual(DEFAULT_BLOCKED, ['Bash', 'PowerShell', 'Monitor']);
    assert.deepEqual(blockedTools(undefined, undefined), ['Bash', 'PowerShell', 'Monitor']);
    assert.deepEqual(blockedTools('Bash', undefined), []);
    assert.deepEqual(blockedTools('bash', 'WebFetch,Write'), ['WebFetch', 'Write']);
    assert.deepEqual(blockedTools(undefined, 'Bash,Edit'), ['Bash', 'PowerShell', 'Monitor', 'Edit']);
    for (const bad of ['Bash(rm:*)', '--dangerously-skip-permissions', 'a b', '../x']) assert.throws(() => blockedTools(undefined, bad), bad);
  });

  test('a pairing from before 8.2 (no list) blocks commands; a damaged list keeps only plain names', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'bsa-blocked-'));
    const base = { url: 'https://x.example', pin: null, ausweis: null, name: 'PC', device: 'd'.repeat(32), workdir: dir, max: 1, secrets: `plain:${Buffer.from(JSON.stringify({ token: 't', deviceSecret: null })).toString('base64')}` };
    await writeFile(join(dir, 'rechner.json'), JSON.stringify(base));
    assert.deepEqual((await loadConfig(dir))?.cfg.blocked, ['Bash', 'PowerShell', 'Monitor']);
    await writeFile(join(dir, 'rechner.json'), JSON.stringify({ ...base, blocked: ['Edit', '--x', 7] }));
    // 8.6.0 review: a damaged entry keeps commands blocked (fail closed); only plain names reach Claude's arguments
    assert.deepEqual((await loadConfig(dir))?.cfg.blocked, ['Bash', 'PowerShell', 'Monitor', 'Edit']);
  });
});

describe('fresh authenticator code for sessions on the computer (once per browser sign-in since 9.1.13)', () => {
  let b: ExtBooted;
  let person: Who;
  let web: Who;
  let vault: string;
  let agent: RechnerAgent;
  let out = '';
  let dir = '';

  before(async () => {
    b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 5000 }, rechnerExtensions: ['cockpit-test'] } });
    const admin = await b.browser(b.owner);
    assert.equal((await b.call(admin, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: process.execPath } })).status, 200);
    person = await b.member('Anna');
    assert.equal((await b.call(admin, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [person.userId] })).status, 200);
    web = await b.browser(person);
    vault = b.vaultOf(person.userId);
    assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
    dir = await mkdtemp(join(tmpdir(), 'bsa-stepup-'));
    // 8.2.1 (audit A1): the pairing code itself needs a fresh authenticator code.
    b.clock.t += 30_000;
    const code = await b.call(web, 'POST', '/v2/pairings', { code: hotp(person.mfa as Buffer, Math.floor(b.clock.t / 30000)) });
    assert.equal(code.status, 201, JSON.stringify(code.body));
    await pairRechner({ url: b.base, code: code.body.code as string, name: 'Anna-PC', workdir: join(dir, 'arbeit'), dir, max: 3 });
    const loaded = await loadConfig(dir);
    assert.ok(loaded);
    assert.match(await readFile(join(dir, 'rechner.json'), 'utf8'), /"blocked":\s*\[\s*"Bash",\s*"PowerShell",\s*"Monitor"\s*\]/);
    agent = new RechnerAgent(loaded.cfg, loaded.secrets, dir, {
      spawn: (_cmd, args, o) => {
        const p = openPty(process.execPath, ['-e', FAKE, '--', ...args], { ...o, backend: 'pipe' });
        p.onData((d) => (out += d));
        return p;
      },
      claudePath: 'claude-test',
      claudeHome: join(dir, 'claude-home'),
      retryMs: () => 100,
    });
    void agent.start();
    await until(async () => (await b.call(web, 'GET', '/v3/me/rechner')).body.claudeStarts === 'pc', 'agent connected');
  });

  after(async () => {
    agent?.stop();
    await b.close();
  });

  test('without, with a wrong and with an emergency-like code: refused; with a fresh code: Claude starts, Bash blocked', async () => {
    const path = `/v3/vaults/${vault}/ext/cockpit-test/terminal`;
    const none = await b.call(web, 'POST', path, { program: 'claude' });
    assert.equal(none.status, 403);
    assert.equal(none.body.error, 'code_required');
    const wrong = await b.call(web, 'POST', path, { program: 'claude', code: '000000' });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body.error, 'code_invalid');
    const backupLike = await b.call(web, 'POST', path, { program: 'claude', code: 'ABCD-EFGH' });
    assert.equal(backupLike.body.error, 'code_invalid');
    b.clock.t += 30_000;
    const fresh = hotp(person.mfa as Buffer, Math.floor(b.clock.t / 30000));
    const ok = await b.call(web, 'POST', path, { program: 'claude', code: fresh });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.backend, 'rechner');
    const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: web.cookie ?? '', origin: b.base } });
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ session: ok.body.id }));
    await until(() => out.includes('PC-READY'), 'started on the computer');
    assert.match(out, /--disallowedTools Bash,PowerShell,Monitor/);
    ws.close();
    // 8.6.0: the cockpit learns from the computer that commands are blocked there (to say so and where to change it).
    const proj = await b.call(web, 'GET', `/v3/vaults/${vault}/ext/cockpit-test/projects`);
    assert.equal(proj.status, 200, JSON.stringify(proj.body));
    assert.equal(proj.body.place, 'pc');
    assert.equal(proj.body.commands, 'blocked');
    // 9.1.13 (owner: "einmal reicht"): the same browser sign-in opens more sessions without a new code ...
    const again = await b.call(web, 'POST', path, { program: 'claude' });
    assert.equal(again.status, 201, JSON.stringify(again.body));
    // ... another sign-in of the same person (a new browser session) must give its own fresh code ...
    const other = await b.browser(person);
    const otherNone = await b.call(other, 'POST', path, { program: 'claude' });
    assert.equal(otherNone.status, 403);
    assert.equal(otherNone.body.error, 'code_required');
    for (const id of [ok.body.id, again.body.id]) assert.equal((await b.call(web, 'DELETE', `/v3/ext/terminal/${String(id)}`)).status, 200);
  });

  test('8.2.1: Bash allowed on the computer counts from the next session, without restarting the agent', async () => {
    assert.equal(await rechnerCommand(['werkzeuge', '--erlauben', 'Bash'], { ...process.env, BSA_RECHNER_DIR: dir }), 0);
    out = '';
    b.clock.t += 30_000;
    const ok = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', code: hotp(person.mfa as Buffer, Math.floor(b.clock.t / 30000)) });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const ws = new WebSocket(`${b.base.replace('http', 'ws')}/v3/ext/terminal`, { headers: { cookie: web.cookie ?? '', origin: b.base } });
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ session: ok.body.id }));
    await until(() => out.includes('PC-READY'), 'second session started');
    assert.doesNotMatch(out, /--disallowedTools/);
    ws.close();
    assert.equal((await b.call(web, 'GET', `/v3/vaults/${vault}/ext/cockpit-test/projects`)).body.commands, 'allowed');
  });
});
