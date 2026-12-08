import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { claudeOnServer } from '../src/ext/term/launch.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 8.4.2 (Linux test server, 29.11.2026): Rechner-Agent away, no Claude Code on the server. The server tried anyway and the
 * cockpit said "Die Verbindung von Claude zu deinen Notizen ließ sich nicht einrichten" (wrong). Now: 409
 * `claude_nowhere`, and the projects list says Claude cannot start anywhere.
 */

const COCKPIT: TestExtension = {
  manifest: {
    id: 'cockpit-test', name: 'Cockpit-Test', version: '1.0.0', author: 'Test', minAppVersion: '6.0.0', entries: { ui: 'ui.js' },
    permissions: ['process:terminal', 'process:run:claude', 'agent:config', 'ui:view'], contributes: { views: [{ id: 'cockpit', title: 'Cockpit' }] },
  },
};

let b: ExtBooted;
let web: Who;
let vault: string;

before(async () => {
  b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechnerExtensions: ['cockpit-test'] } });
  vault = b.vaultOf(b.owner.userId);
  web = await b.browser(b.owner);
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/cockpit-test/approval', { users: [b.owner.userId] })).status, 200);
  // Claude Code "installed" at a path that does not exist on this server.
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/settings', { unisolated: true, programs: { claude: join(process.cwd(), 'gibt-es-nicht', 'claude') } })).status, 200);
  assert.equal((await b.enable(web, vault, 'cockpit-test')).status, 200);
});

after(async () => {
  await b.close();
});

test('no agent and no Claude Code on the server: a clear answer, no attempt on the server', async () => {
  for (const chat of [false, true]) {
    const r = await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, { program: 'claude', ...(chat ? { chat: true } : {}) });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.error, 'claude_nowhere');
  }
  const p = await b.call(web, 'GET', `/v3/vaults/${vault}/ext/cockpit-test/projects`);
  assert.equal(p.body.place, 'none');
  // A shell (no program) is not Claude and still opens.
  assert.equal((await b.call(web, 'POST', `/v3/vaults/${vault}/ext/cockpit-test/terminal`, {})).status, 201);
});

test('claudeOnServer: off never, Linux by the system path, unisolated by the admin list', () => {
  const admin = (claude?: string) => ({ programs: claude ? { claude } : {} }) as never;
  assert.equal(claudeOnServer({ kind: 'off', reason: 'x' } as never, admin('/x/claude'), () => true), false);
  assert.equal(claudeOnServer({ kind: 'linux' } as never, admin(), (p) => p === '/usr/local/bin/claude'), true);
  assert.equal(claudeOnServer({ kind: 'linux' } as never, admin(), () => false), false);
  assert.equal(claudeOnServer({ kind: 'unisolated' } as never, admin('/opt/claude'), (p) => p === '/opt/claude'), true);
  assert.equal(claudeOnServer({ kind: 'unisolated' } as never, admin('relativ/claude'), () => true), false);
  assert.equal(claudeOnServer({ kind: 'unisolated' } as never, admin(), () => true), false);
});
