import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RechnerAgent, SERVER_LOCKED_MARK, SERVER_OFF_MARK, loadConfig, oneLine, type AgentConfig } from '../src/rechner/agent.js';
import { magicPacket, sendWake, wakeInfo } from '../src/wake.js';

/**
 * 8.5.0 (owner, 30.11.2026): a server in standby is woken by the devices that write to it; when it still does not
 * answer, a warning says it is probably off. Wake-on-LAN only reaches the home network; a Pi cannot sleep.
 */

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });

test('the magic packet: 6 × FF, then 16 × the MAC address', () => {
  const p = magicPacket('AA:bb:cc:dd:ee:01');
  assert.equal(p.length, 102);
  assert.ok(p.subarray(0, 6).equals(Buffer.alloc(6, 0xff)));
  for (let i = 0; i < 16; i++) assert.deepEqual([...p.subarray(6 + i * 6, 12 + i * 6)], [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0x01]);
  assert.throws(() => magicPacket('aa:bb:cc'), /bad MAC/);
});

test('what the server says: its home network cards; a Pi cannot sleep', () => {
  const nets = {
    eth0: [{ address: '192.168.1.5', family: 'IPv4', internal: false, mac: '11:22:33:44:55:66', netmask: '255.255.255.0', cidr: null }],
    lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true, mac: '00:00:00:00:00:00', netmask: '255.0.0.0', cidr: null }],
  } as unknown as Parameters<typeof wakeInfo>[0];
  // 9.0.0: `container` given explicitly, so the test does not depend on where it runs (server-9.0.0.test.ts covers it).
  assert.deepEqual(wakeInfo(nets, 'win32', false, false), { macs: ['11:22:33:44:55:66'], standby: true, container: false });
  assert.deepEqual(wakeInfo(nets, 'linux', true, false), { macs: ['11:22:33:44:55:66'], standby: false, container: false });
  assert.equal(wakeInfo(nets, 'linux', false, false).standby, null);
});

test('the packet really goes out over UDP', async () => {
  const rx = createSocket('udp4');
  await new Promise<void>((r) => rx.bind(0, '127.0.0.1', r));
  const got = new Promise<Buffer>((r) => rx.once('message', (m) => r(m)));
  assert.equal(await sendWake(['aa:bb:cc:dd:ee:02', 'kaputt'], '127.0.0.1', rx.address().port), 1);
  assert.ok((await got).equals(magicPacket('aa:bb:cc:dd:ee:02')));
  rx.close();
});

async function agentFor(wake: string[], here = ['10.0.0']): Promise<{ agent: RechnerAgent; lines: string[]; sent: string[][] }> {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-wake-'));
  const cfg: AgentConfig = { url: `http://127.0.0.1:${await freePort()}`, pin: null, ausweis: null, wake, wakeNets: ['10.0.0'], name: 'Test', device: 'w'.repeat(32), workdir: join(dir, 'arbeit'), max: 1, blocked: ['Bash'] };
  await writeFile(join(dir, 'rechner.json'), JSON.stringify({ ...cfg, secrets: `plain:${Buffer.from(JSON.stringify({ token: 'x', deviceSecret: null })).toString('base64')}` }));
  assert.deepEqual((await loadConfig(dir))?.cfg.wake, wake, 'the wake addresses are kept with the pairing');
  const lines: string[] = [];
  const sent: string[][] = [];
  const agent = new RechnerAgent(cfg, { token: 'x', deviceSecret: null }, dir, { log: (l) => lines.push(l), retryMs: () => 40, wakeGiveUpMs: 300, wakeSend: async (m) => (sent.push(m), m.length), localNets: () => here });
  return { agent, lines, sent };
}

test('the agent wakes a sleeping server and, when it stays away, says it is probably off (once)', async () => {
  const { agent, lines, sent } = await agentFor(['aa:bb:cc:dd:ee:03']);
  void agent.start();
  await new Promise((r) => setTimeout(r, 900));
  agent.stop();
  assert.ok(sent.length >= 1, 'a magic packet went out');
  assert.deepEqual(sent[0], ['aa:bb:cc:dd:ee:03']);
  assert.ok(sent.length <= 2, `not more than one packet per 30 s (${sent.length})`);
  assert.ok(lines.some((l) => l.startsWith('Server nicht erreichbar, ich versuche ihn aufzuwecken')), lines.join('\n'));
  assert.equal(lines.filter((l) => l.includes('auch nicht nach dem Aufwecken')).length, 1, lines.join('\n'));
});

test('the tray watches for exactly the words the agent writes when the server stays off', async () => {
  // 9.1.2: the symbol is the C# program RechnerApp.cs (was rechner-tray.ps1).
  const tray = await readFile(join(import.meta.dirname, '../rechner-windows/RechnerApp.cs'), 'utf8');
  assert.ok(tray.includes(`ServerOffMark = "${SERVER_OFF_MARK}";`), 'RechnerApp.cs knows SERVER_OFF_MARK');
  assert.ok(tray.includes('st.Contains(Program.ServerOffMark)'), 'and watches for it');
});

/** 9.1.2: the agent against a server that answers the connection with `upgrade` and /v2/health with `locked`. */
async function againstServer(upgrade: string, locked: boolean | null): Promise<{ lines: string[]; sent: string[][]; health: number }> {
  const { agent, lines, sent } = await agentFor(['aa:bb:cc:dd:ee:05']);
  const port = Number(new URL((agent as unknown as { cfg: AgentConfig }).cfg.url).port);
  let health = 0;
  const srv = createHttpServer((req, res) => {
    if (req.url === '/v2/health' && locked !== null) {
      health++;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, locked }));
    } else res.writeHead(404).end();
  });
  // 9.1.17: the agent hangs up after the start of a huge answer (that is what the test proves); on Windows the
  // fake server may then see ECONNRESET, which must not crash the test.
  srv.on('upgrade', (_req, socket) => {
    socket.on('error', () => undefined);
    socket.end(upgrade);
  });
  await new Promise<void>((r) => srv.listen(port, '127.0.0.1', r));
  void agent.start();
  await new Promise((r) => setTimeout(r, 900));
  agent.stop();
  await new Promise((r) => srv.close(() => r(undefined)));
  return { lines, sent, health };
}

const LOCKED_503 = 'HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\ncontent-type: application/json\r\ncontent-length: 26\r\n\r\n{"error":"server_locked"}\n';
const BARE_503 = 'HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\ncontent-length: 0\r\n\r\n';

const saysLocked = ({ lines, sent }: { lines: string[]; sent: string[][] }): void => {
  assert.equal(sent.length, 0, 'no wake packet to a server that is awake');
  assert.equal(lines.filter((l) => l.includes(SERVER_LOCKED_MARK)).length, 1, lines.join('\n'));
  assert.ok(lines.some((l) => l.includes('in backsAIde anmelden')), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('nicht erreichbar') || l.includes(SERVER_OFF_MARK)), lines.join('\n'));
};

test('9.1.2: a locked server says so on connecting; the agent wakes nothing and says once to sign in', async () => {
  // Exactly what http.ts answers every upgrade while locked; no second question needed.
  const http = await readFile(join(import.meta.dirname, '../src/http.ts'), 'utf8');
  assert.ok(http.includes(LOCKED_503.replace(/\r/g, '\\r').replace(/\n/g, '\\n')), 'the test sends what the server sends');
  const r = await againstServer(LOCKED_503, null);
  saysLocked(r);
  assert.equal(r.health, 0);
  const tray = await readFile(join(import.meta.dirname, '../rechner-windows/RechnerApp.cs'), 'utf8');
  assert.ok(tray.includes(`ServerLockedMark = "${SERVER_LOCKED_MARK}";`) && tray.includes('Program.ServerLockedMark'), 'the symbol watches for it');
  assert.ok(tray.includes('Regex.Escape(Program.ServerLockedMark)'), 'and shows the line as status');
});

test('9.1.2: a server before 9.1.2 (503 without a reason) is asked through /v2/health', async () => {
  const r = await againstServer(BARE_503, true);
  saysLocked(r);
  assert.ok(r.health >= 2, `the agent asked the health answer (${r.health})`);
});

test('9.1.2: a 503 of a proxy whose backend is gone is "not reachable", not "locked"', async () => {
  const { lines } = await againstServer('HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\ncontent-length: 11\r\n\r\nBad Gateway', true);
  assert.ok(!lines.some((l) => l.includes(SERVER_LOCKED_MARK)), lines.join('\n'));
  assert.ok(lines.some((l) => l.includes('nicht erreichbar')), lines.join('\n'));
});

test('9.1.2 security review: a huge refusal is read only at its start; server text reaches the log as one line', async () => {
  const junk = 'x'.repeat(8 * 1024 * 1024);
  const body = `{"error":"server_locked"}${junk}`;
  const r = await againstServer(`HTTP/1.1 503 Service Unavailable\r\nconnection: close\r\ncontent-length: ${body.length}\r\n\r\n${body}`, null);
  saysLocked(r);
  const bel = String.fromCharCode(7), ls = String.fromCharCode(0x2028), crlf = String.fromCharCode(13, 10);
  assert.equal(oneLine(`weg${crlf}12:00 Server ist gesperrt${ls}x${bel}`), 'weg 12:00 Server ist gesperrt x ');
});

test('in a foreign network (hotel Wi-Fi) no wake packet goes out (security review 8.5.0, finding 11)', async () => {
  const { agent, sent } = await agentFor(['aa:bb:cc:dd:ee:04'], ['172.20.5']);
  void agent.start();
  await new Promise((r) => setTimeout(r, 500));
  agent.stop();
  assert.equal(sent.length, 0);
});

test('a server that cannot sleep (Pi) or did not say how is not woken', async () => {
  const { agent, lines, sent } = await agentFor([]);
  void agent.start();
  await new Promise((r) => setTimeout(r, 500));
  agent.stop();
  assert.equal(sent.length, 0);
  assert.ok(!lines.some((l) => l.includes('Aufwecken')), lines.join('\n'));
});
