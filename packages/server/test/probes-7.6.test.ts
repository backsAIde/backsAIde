import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Zustand } from '../src/zustand/center.js';
import { isOwnProbe, ownDomain, piPower, probeDomain, probeWritable, type DomainProbe, type PiProbe } from '../src/zustand/probes.js';
import { muBoot } from './support/mu-boot.js';

/**
 * 7.6.0 (Meister, 24.11.2026): new checks of the self-monitoring: does the own domain lead to this server, is the clock
 * kept by a time server, the Pi's temperature and power, can the data folder still be written, does the certificate
 * renewal work.
 */

async function zustand(probes: { domain?: DomainProbe; clock?: boolean | null; pi?: PiProbe; writable?: boolean | 'unknown' }) {
  const data = await mkdtemp(join(tmpdir(), 'bsa-probe-'));
  await writeFile(join(data, 'keys.json'), JSON.stringify({ v: 1, entries: [] }));
  const z = new Zustand({
    dataDir: data,
    envPrimary: null,
    envSecond: null,
    pause: (fn) => fn(),
    masterKey: () => null,
    failedSignIns: () => 0,
    ownerRechner: () => null,
    disk: async () => ({ free: 50, total: 100 }),
    memory: () => ({ free: 50, total: 100 }),
    probes: {
      domain: async () => probes.domain ?? { kind: 'off' },
      clock: async () => probes.clock ?? null,
      pi: async () => probes.pi ?? { temp: null, throttled: null },
      writable: async () => probes.writable ?? true,
    },
  });
  await z.ready();
  return async (name: string) => (await z.checks()).find((c) => c.name === name);
}

test('domain: this server green, another backsAIde red, no answer a warning, no domain off', async () => {
  assert.equal((await (await zustand({ domain: { kind: 'self' } }))('domain'))?.state, 'green');
  const other = await (await zustand({ domain: { kind: 'other' } }))('domain');
  assert.equal(other?.state, 'red');
  assert.equal(other?.why, 'other_server');
  const none = await (await zustand({ domain: { kind: 'none', why: 'timeout' } }))('domain');
  assert.equal(none?.state, 'yellow');
  assert.equal(none?.why, 'timeout');
  assert.equal((await (await zustand({}))('domain'))?.state, 'off');
});

test('clock: synced green, not synced a warning, unknown off', async () => {
  assert.equal((await (await zustand({ clock: true }))('clock'))?.state, 'green');
  assert.equal((await (await zustand({ clock: false }))('clock'))?.why, 'not_synced');
  assert.equal((await (await zustand({ clock: null }))('clock'))?.state, 'off');
});

test('pi: temperature and power flags; not a Pi off', async () => {
  const pi = async (p: PiProbe) => (await zustand({ pi: p }))('pi');
  assert.equal((await pi({ temp: 55, throttled: 0 }))?.state, 'green');
  assert.equal((await pi({ temp: 82, throttled: 0 }))?.why, 'hot');
  assert.equal((await pi({ temp: 82, throttled: 0 }))?.state, 'yellow');
  assert.equal((await pi({ temp: 87, throttled: 0 }))?.state, 'red');
  assert.equal((await pi({ temp: 50, throttled: 0x50000 }))?.why, 'undervoltage_past');
  assert.equal((await pi({ temp: 50, throttled: 0x50005 }))?.state, 'red');
  assert.equal((await pi({ temp: 50, throttled: 0x50005 }))?.why, 'undervoltage');
  assert.equal((await pi({ temp: null, throttled: null }))?.state, 'off');
  assert.equal(piPower(null), null);
  assert.equal(piPower(0), 'ok');
});

test('writable: read-only data folder is critical', async () => {
  assert.equal((await (await zustand({ writable: true }))('writable'))?.state, 'green');
  assert.equal((await (await zustand({ writable: false }))('writable'))?.why, 'read_only');
  assert.equal((await (await zustand({ writable: false }))('writable'))?.state, 'red');
  assert.equal(await probeWritable(await mkdtemp(join(tmpdir(), 'bsa-w-'))), true, 'the real probe on a writable folder');
});

test('health has no public process mark; a token the server is not waiting for gets no "selbsttest"', async () => {
  const b = await muBoot();
  try {
    const { createHttpServer } = await import('../src/http.js');
    const srv = createHttpServer(b.service);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;
    const plain = (await (await fetch(`http://127.0.0.1:${port}/v2/health`)).json()) as Record<string, unknown>;
    assert.equal(plain.boot, undefined);
    assert.equal(plain.selbsttest, undefined);
    const guess = (await (await fetch(`http://127.0.0.1:${port}/v2/health?selbsttest=${'a'.repeat(32)}`)).json()) as Record<string, unknown>;
    assert.equal(guess.selbsttest, undefined);
    srv.close();
  } finally {
    await b.close?.();
  }
  assert.equal(isOwnProbe(null), false);
  assert.equal(isOwnProbe('x'), false);
  assert.equal((await probeDomain(null)).kind, 'off');
});

test('security review 7.6.0 (M1): the domain probe ends within its limit even when the other side never answers', async () => {
  const { createServer } = await import('node:net');
  // Takes the connection and says nothing (the TLS handshake never ends).
  const silent = createServer(() => undefined);
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r));
  const port = (silent.address() as { port: number }).port;
  const t0 = Date.now();
  const r = await probeDomain(`127.0.0.1:${port}`, 600);
  assert.equal(r.kind, 'none');
  assert.ok(Date.now() - t0 < 3000, `ended after ${Date.now() - t0} ms`);
  silent.close();
  assert.equal((await probeDomain('127.0.0.1:1', 2000)).kind, 'none');
});

test('own domain: home-network names and self-made certificates are not checked', async () => {
  assert.equal(await ownDomain({ BSA_PUBLIC_URL: 'https://notizen.example.de' }, null), 'notizen.example.de');
  assert.equal(await ownDomain({ BSA_PUBLIC_URL: 'http://notizen.example.de' }, null), null);
  assert.equal(await ownDomain({ BSA_PUBLIC_URL: 'https://raspberrypi.local' }, null), null);
  assert.equal(await ownDomain({ BSA_PUBLIC_URL: 'https://localhost:8443' }, null), null);
  assert.equal(await ownDomain({}, null), null);
});
