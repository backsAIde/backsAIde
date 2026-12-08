import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { RechnerAgent, SERVER_OFF_MARK, loadConfig, type AgentConfig } from '../src/rechner/agent.js';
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
  const tray = await readFile(join(import.meta.dirname, '../rechner-windows/rechner-tray.ps1'), 'utf8');
  assert.ok(tray.includes(`-match '${SERVER_OFF_MARK}'`), 'rechner-tray.ps1 matches SERVER_OFF_MARK');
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
