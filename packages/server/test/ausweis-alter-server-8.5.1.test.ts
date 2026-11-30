import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { agentTrust, checkAusweis, pairRechner, rechnerCommand, saveConfig, type AgentConfig } from '../src/rechner/agent.js';
import { ensureSelfTls } from '../src/selftls.js';

/**
 * 8.5.1 (Surface, 30.11.2026): the Rechner-Agent 8.5.0 never connected to the Pi on 8.3.0. A server before 8.5.0 answers
 * the unknown path /v2/ausweis with 401 (its /v2 routes need a key), not 404, and the agent took 401 for "not reachable".
 * Now 401 counts as a server without an identity, like 404; with a known identity it is still refused.
 */

const servers: Server[] = [];
after(() => servers.forEach((s) => s.close()));

async function oldServer(status: number): Promise<{ url: string; seen: string[] }> {
  const t = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-alt-')));
  agentTrust.pins.push(t.pin);
  const seen: string[] = [];
  const srv = createServer({ cert: await readFile(t.cert), key: await readFile(t.key) }, (q, s) => {
    let body = '';
    q.on('data', (c: Buffer) => (body += c.toString()));
    q.on('end', () => {
      seen.push(`${q.method} ${q.url} ${q.headers.authorization ?? ''} ${body}`);
      s.writeHead(status, { 'content-type': 'application/json' });
      s.end(status === 401 ? '{"error":"unauthorized"}' : '{"error":"not_found"}');
    });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `https://127.0.0.1:${(srv.address() as AddressInfo).port}`, seen };
}

test('a server before 8.5.0 that answers 401 is an old server, not an unreachable one', async () => {
  const s = await oldServer(401);
  assert.equal((await checkAusweis(s.url, null, null)).verdict, 'old_server');
});

test('404 stays an old server too', async () => {
  const s = await oldServer(404);
  assert.equal((await checkAusweis(s.url, null, null)).verdict, 'old_server');
});

test('with a known identity a 401 server gets no pairing code', async () => {
  const s = await oldServer(401);
  const dir = await mkdtemp(join(tmpdir(), 'bsa-alt-p-'));
  await assert.rejects(pairRechner({ url: s.url, code: 'GEHEIM-4011', ausweis: 'A'.repeat(43), name: 'x', workdir: join(dir, 'a'), dir }));
  const all = s.seen.join('\n');
  assert.ok(!all.includes('GEHEIM-4011'), all);
});

test('other errors stay "not reachable" (a proxy error page is no verdict)', async () => {
  const s = await oldServer(502);
  assert.equal((await checkAusweis(s.url, null, null)).verdict, 'unreachable');
});

test('review 8.5.1: "rechner status" with a stored identity sends no key to a server that answers 503', async () => {
  const s = await oldServer(503);
  const dir = await mkdtemp(join(tmpdir(), 'bsa-alt-s-'));
  const cfg: AgentConfig = { url: s.url, pin: null, ausweis: 'A'.repeat(43), bound: true, name: 'PC', device: 'd'.repeat(32), workdir: tmpdir(), max: 3, blocked: [] };
  await saveConfig(dir, cfg, { token: 'GEHEIM-TOKEN-503', deviceSecret: 'GEHEIM-GERAET-503' });
  assert.equal(await rechnerCommand(['status'], { ...process.env, BSA_RECHNER_DIR: dir }), 0);
  const all = s.seen.join('\n');
  assert.ok(s.seen.every((l) => l.startsWith('GET /v2/ausweis?')), all);
});
