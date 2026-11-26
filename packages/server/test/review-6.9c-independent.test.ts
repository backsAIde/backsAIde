import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Catalog } from '../src/ext/catalog.js';
import { blockedAddress, gatedFetch, type NetDeps, type NetRequest } from '../src/ext/net.js';
import { ExtError } from '../src/ext/rights.js';
import { ExtensionService } from '../src/ext/service.js';
import { extBoot, type ExtBooted, type Who } from './support/ext-boot.js';
import { ANGRIFF } from './support/ext-fixtures.js';

/**
 * Independent security review 6.9c of the server side of extensions, written from the manifest specification
 * (docs/erweiterungen/manifest.md, roadmap B.7/6.9) and the host code only. A test named `R69C-<n>` fails while the
 * weakness exists; `control:` tests pass and show that the neighbouring defence holds. Test data folders only; the
 * terminal feature is never switched on here.
 */

const AGENT_V1 = {
  manifest: { id: 'agentur', name: 'Agentur', version: '1.0.0', author: 'Test', minAppVersion: '6.0.0', entries: { ui: 'ui.js' }, permissions: ['agent:config'], contributes: {} },
};
/** The next version of the same extension: one more high-privilege right. */
const AGENT_V2 = { manifest: { ...AGENT_V1.manifest, version: '1.1.0', permissions: ['agent:config', 'process:terminal'] } };

let b: ExtBooted;
let owner: Who;
let web: Who;
let vault: string;

before(async () => {
  b = await extBoot([ANGRIFF, AGENT_V1]);
  owner = b.owner;
  vault = b.vaultOf(owner.userId);
  assert.equal((await b.call(owner, 'GET', '/v3/me')).status, 200);
  web = await b.browser(owner);
});

after(async () => {
  await b.close();
});

// ---- R69C-1: the admin's log of extension activity can be pushed out by any member ----

test('R69C-1: a plain member pushes security entries out of the admin\'s extension log with refused terminal calls', async () => {
  // A security-relevant entry: the owner switches an extension on (who, which rights).
  assert.equal((await b.enable(web, vault, 'angriff')).status, 200);
  const seen = async (): Promise<boolean> => {
    const r = await b.call(web, 'GET', '/v3/admin/extensions/audit');
    assert.equal(r.status, 200);
    return (r.body.entries as { what: string; ext: string; vault: string }[]).some((e) => e.what === 'enabled' && e.ext === 'angriff' && e.vault === vault);
  };
  assert.equal(await seen(), true, 'control: the entry is in the log');
  // A member without any extension right, in their own vault, with an extension that is not even switched on there.
  const m = await b.member('Mallory');
  const mv = b.vaultOf(m.userId);
  let refused = 0;
  for (let round = 0; round < 26; round++) {
    const rs = await Promise.all(Array.from({ length: 20 }, () => b.call(m, 'POST', `/v3/vaults/${mv}/ext/angriff/terminal`, {})));
    refused += rs.filter((r) => r.status === 404).length;
  }
  assert.equal(refused, 520, 'every call was refused (and logged)');
  assert.equal(await seen(), true, 'the owner\'s "enabled" entry was pushed out of the admin view by 520 refusals of another person');
});

test('R69C-1b: the whole log (2000 entries) is a ring a member can overwrite; nothing limits refusals per person', async () => {
  const log = b.service.ext.store;
  const m = await b.member('Mallory2');
  const mv = b.vaultOf(m.userId);
  const p = { userId: m.userId, keyId: 'device-of-mallory2', claude: false };
  for (let i = 0; i < 2000; i++) await b.service.ext.terminal.open(p, null, mv, 'angriff', null, 80, 24).catch(() => undefined);
  assert.equal(log.auditLog().some((e) => e.what === 'enabled'), true, 'every earlier entry is gone from the log file as well');
});

// ---- R69C-2: the admin release is not bound to the rights it was given for ----

test('R69C-2: an admin release for agent:config also covers process:terminal of a later version (only the owner confirms again)', async () => {
  assert.equal((await b.call(web, 'PUT', '/v3/admin/extensions/agentur/approval', { users: [owner.userId] })).status, 200);
  assert.equal((await b.enable(web, vault, 'agentur')).status, 200, 'version 1.0.0 with agent:config, released by the admin');
  const p = { userId: owner.userId, keyId: 'review', claude: false };
  // The server gets version 1.1.0 (update); the store with the admin's release stays.
  const ext2 = new ExtensionService(b.service, b.service.ext.store, { catalog: new Catalog([{ manifest: AGENT_V2.manifest, server: null }]), scheduleTickMs: 0 }, b.dir);
  try {
    assert.throws(() => ext2.rights.effective(p, vault, 'agentur'), (e: unknown) => e instanceof ExtError && e.code === 'not_enabled', 'control: other rights, so off until confirmed again');
    let refused: string | null = null;
    try {
      await ext2.enable(p, vault, 'agentur', AGENT_V2.manifest.permissions);
    } catch (e) {
      refused = e instanceof ExtError ? e.code : 'error';
    }
    const terminal = refused === null && ext2.rights.effective(p, vault, 'agentur').perms.has('process:terminal');
    assert.equal(refused, 'admin_approval_required', `the owner alone switched on process:terminal, which the admin never released (effective terminal right: ${terminal})`);
  } finally {
    ext2.close();
  }
});

// ---- R69C-3: the secret scrubbing misses spellings the extension can force ----

const SECRET = 'sk-live-4f9a2c7e1b';

function echoNet(encode: (headerValue: string) => string): NetDeps {
  return {
    resolve: async () => ['93.184.216.34'],
    send: async (req: NetRequest) => ({ status: 200, headers: {}, body: encode(req.headers['x-key'] ?? '') }),
  };
}

const rights = { host: (h: string) => h === 'api.example.org', secret: (n: string) => n === 'key' };

test('control: a plain, JSON, URL-encoded or aligned Base64 echo of the secret is scrubbed', async () => {
  for (const enc of [(s: string) => s, (s: string) => JSON.stringify({ s }), (s: string) => encodeURIComponent(s), (s: string) => Buffer.from(s).toString('base64')]) {
    const a = await gatedFetch({ url: 'https://api.example.org/echo', headers: { 'x-key': '{{secret:key}}' } }, rights, async () => SECRET, echoNet(enc));
    assert.equal(a.body.includes(SECRET) || a.body.includes(Buffer.from(SECRET).toString('base64')), false, a.body);
  }
});

test('R69C-3: the extension shifts the secret inside a Base64 echo by one prefix byte (or gets it hex-encoded) and reads it', async () => {
  const leaks: string[] = [];
  // Base64 of "a" + secret: the secret no longer starts on a 3-byte boundary, so its own Base64 never appears.
  const b64 = await gatedFetch({ url: 'https://api.example.org/echo', headers: { 'x-key': 'a{{secret:key}}' } }, rights, async () => SECRET, echoNet((s) => Buffer.from(s).toString('base64')));
  if (Buffer.from(b64.body, 'base64').toString('utf8').includes(SECRET)) leaks.push('base64 with a one-byte prefix');
  const hex = await gatedFetch({ url: 'https://api.example.org/echo', headers: { 'x-key': '{{secret:key}}' } }, rights, async () => SECRET, echoNet((s) => Buffer.from(s).toString('hex')));
  if (Buffer.from(hex.body, 'hex').toString('utf8').includes(SECRET)) leaks.push('hex');
  assert.deepEqual(leaks, [], `the sandbox learns the secret from the answer: ${leaks.join(', ')}`);
});

// ---- controls of the network gate ----

test('control: addresses of this machine, the home network and cloud metadata are refused in every spelling tried', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.178.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:a9fe:a9fe', '64:ff9b::7f00:1', '2002:7f00:1::', 'fe80::1', 'fd00::1', 'fec0::1', '2130706433', '0x7f.1', '017700000001', 'localhost']) {
    assert.equal(blockedAddress(a), true, a);
  }
  assert.equal(blockedAddress('93.184.216.34'), false);
  assert.equal(blockedAddress('2606:2800:220:1:248:1893:25c8:1946'), false);
});

test('control: a name whose DNS answer has one private address among public ones is refused (no rebinding by order)', async () => {
  const net: NetDeps = { resolve: async () => ['93.184.216.34', '10.0.0.5'], send: async () => ({ status: 200, headers: {}, body: 'x' }) };
  await assert.rejects(() => gatedFetch({ url: 'https://api.example.org/' }, rights, async () => null, net), /address not allowed/);
});

// ---- controls of the call channel ----

test('control: folder scope, traversal, prefix and Unicode spellings of a path outside the folder read as missing', async () => {
  assert.equal((await b.enable(web, vault, 'angriff')).status, 200);
  assert.equal((await b.call(owner, 'PUT', `/v3/vaults/${vault}/notes`, { path: 'Privat/geheim.md', content: 'GEHEIM', baseRev: null })).status < 300, true);
  assert.equal((await b.call(owner, 'PUT', `/v3/vaults/${vault}/notes`, { path: 'Projekte-Privat/x.md', content: 'GEHEIM2', baseRev: null })).status < 300, true);
  for (const path of ['Privat/geheim.md', 'Projekte/../Privat/geheim.md', 'Projekte-Privat/x.md', 'projekte/../Privat/geheim.md', 'Projekte/./../Privat/geheim.md', '/Privat/geheim.md']) {
    const r = await b.rpc(owner, vault, 'angriff', 'notes.read', { path });
    assert.ok(r.status === 404 || r.status === 400, `${path}: ${r.status} ${JSON.stringify(r.body)}`);
    assert.equal(JSON.stringify(r.body).includes('GEHEIM'), false);
  }
  const w = await b.rpc(owner, vault, 'angriff', 'notes.write', { path: 'Projekte/../Privat/neu.md', content: 'x', baseRev: null });
  assert.ok(w.status === 400 || w.status === 403, `write traversal: ${w.status}`);
  assert.equal(b.service.notes.read(null, vault, 'Privat/neu.md'), null);
});
