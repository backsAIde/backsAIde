import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocketServer } from 'ws';
import { AusweisStore } from '../src/ausweis.js';
import { wakeInfo } from '../src/wake.js';
import { AUSWEIS_FAIL, loadConfig, pairRechner, RechnerAgent, type AgentConfig } from '../src/rechner/agent.js';
import { openPty } from '../src/ext/term/pty.js';
import { extBoot, type ExtBooted, type TestExtension, type Who } from './support/ext-boot.js';

/**
 * 8.5.0 (owner, 30.11.2026): entries must never land unnoticed on another server. A server reached under the same name
 * (redirected DNS, a foreign Wi-Fi) has no access to the real server's identity key. The agent asks for a signed
 * nonce first and sends neither the pairing code nor its key to a server that cannot show the stored identity.
 */

const COCKPIT: TestExtension = {
  manifest: {
    id: 'cockpit-test', name: 'Cockpit-Test', version: '1.0.0', author: 'Test', minAppVersion: '6.0.0', entries: { ui: 'ui.js' },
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
let realFp: string;

/** A server under "the same name" with its own valid identity key; it records everything it receives. */
async function impostor(): Promise<{ url: string; seen: string[]; close(): void }> {
  const own = new AusweisStore(await mkdtemp(join(tmpdir(), 'bsa-falsch-')));
  await own.open(Buffer.alloc(32, 7));
  const seen: string[] = [];
  const note = (req: IncomingMessage, body = ''): void => void seen.push(`${req.method} ${req.url} ${JSON.stringify(req.headers)} ${body}`);
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      note(req, body);
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname === '/v2/ausweis') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(own.answer(url.searchParams.get('nonce') ?? '', url.searchParams.get('tls') ?? '', [])));
        return;
      }
      // It would gladly take a pairing code or a key.
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ token: 'gestohlen' }));
    });
  });
  const wss = new WebSocketServer({ server: srv });
  wss.on('connection', (_ws, req) => note(req));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, seen, close: () => { wss.close(); srv.close(); } };
}

before(async () => {
  b = await extBoot([COCKPIT], { term: { backend: 'pipe', sweepMs: 100, rechner: { sweepMs: 100, graceMs: 5000, replyMs: 3000, heartbeatMs: 400 }, rechnerExtensions: ['cockpit-test'] } });
  web = await b.browser(b.owner);
  realFp = ((await b.call(web, 'GET', '/v2/health')).body as { ausweis: string }).ausweis;
  assert.match(realFp, /^[A-Za-z0-9_-]{43}$/);
});
after(() => b?.close());

test('pairing with the identity from the pairing text works and stores it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ausweis-p-'));
  const code = await b.call(web, 'POST', '/v2/pairings');
  const cfg = await pairRechner({ url: b.base, code: code.body.code as string, ausweis: realFp, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir });
  assert.equal(cfg.ausweis, realFp);
  assert.equal((JSON.parse(await readFile(join(dir, 'rechner.json'), 'utf8')) as { ausweis: string }).ausweis, realFp);
  assert.equal((await loadConfig(dir))!.cfg.ausweis, realFp);
});

test('pairing without the identity (older pairing text) takes it from the signed answer', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ausweis-p2-'));
  const code = await b.call(web, 'POST', '/v2/pairings');
  const cfg = await pairRechner({ url: b.base, code: code.body.code as string, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir });
  assert.equal(cfg.ausweis, realFp);
});

test('another server under the address gets neither the pairing code nor a key', async () => {
  const fake = await impostor();
  try {
    const dir = await mkdtemp(join(tmpdir(), 'bsa-ausweis-f-'));
    await assert.rejects(pairRechner({ url: fake.url, code: 'GEHEIM-1234', ausweis: realFp, name: 'Test-PC', workdir: join(dir, 'arbeit'), dir }), (e: Error) => e.message === AUSWEIS_FAIL);
    assert.equal(fake.seen.length, 1, fake.seen.join('\n'));
    assert.match(fake.seen[0]!, /^GET \/v2\/ausweis\?nonce=/);
    assert.ok(!fake.seen.join('\n').includes('GEHEIM-1234'));

    // A paired agent whose server address now leads elsewhere stops and sends its key nowhere.
    const cfg: AgentConfig = { url: fake.url, pin: null, ausweis: realFp, name: 'Test-PC', device: 'd'.repeat(32), workdir: join(dir, 'arbeit'), max: 1, blocked: ['Bash'] };
    const agent = new RechnerAgent(cfg, { token: 'schluessel-des-rechners', deviceSecret: 'geraete-geheimnis' }, dir, { log: () => undefined, retryMs: () => 100 });
    void agent.start();
    assert.equal(await agent.done, AUSWEIS_FAIL);
    const all = fake.seen.join('\n');
    assert.ok(!all.includes('schluessel-des-rechners') && !all.includes('geraete-geheimnis'), all);
    assert.ok(fake.seen.every((l) => l.startsWith('GET /v2/ausweis?nonce=')), all);
  } finally {
    fake.close();
  }
});

test('an agent paired before 8.5.0 takes the identity over at its first connection and keeps it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-ausweis-alt-'));
  const code = await b.call(web, 'POST', '/v2/pairings');
  await pairRechner({ url: b.base, code: code.body.code as string, name: 'Alt-PC', workdir: join(dir, 'arbeit'), dir });
  // As written by 8.4: no identity in the file.
  const file = join(dir, 'rechner.json');
  const j = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  delete j.ausweis;
  await (await import('node:fs/promises')).writeFile(file, JSON.stringify(j));
  const loaded = (await loadConfig(dir))!;
  assert.equal(loaded.cfg.ausweis, null);
  const lines: string[] = [];
  const agent = new RechnerAgent(loaded.cfg, loaded.secrets, dir, {
    spawn: (_c, args, o) => openPty(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', ...args], { ...o, backend: 'pipe' }),
    claudePath: 'claude-test', claudeHome: join(dir, 'claude-home'), log: (l) => lines.push(l), retryMs: () => 100,
  });
  void agent.start();
  try {
    await until(() => agent.connected, 'agent connected', 200).catch((e: Error) => {
      throw new Error(`${e.message}\n${lines.join('\n')}`);
    });
    assert.equal((await loadConfig(dir))!.cfg.ausweis, realFp);
    assert.ok(lines.some((l) => l.startsWith('Server-Ausweis übernommen')), lines.join('\n'));
    // 8.5.0 (wake): while the server is awake the agent learns how to wake it later, and keeps it with the pairing.
    const expected = wakeInfo();
    await until(async () => JSON.stringify((await loadConfig(dir))!.cfg.wake) === JSON.stringify(expected.standby === false ? [] : expected.macs), 'wake addresses kept');
  } finally {
    agent.stop();
  }
});
