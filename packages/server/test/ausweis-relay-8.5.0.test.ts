import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createHttpServer } from '../src/http.js';
import { agentTrust, checkAusweis, pairRechner, peekTls } from '../src/rechner/agent.js';
import { ensureSelfTls } from '../src/selftls.js';
import { Service } from '../src/service.js';
import { loadTls } from '../src/tls.js';

/**
 * 8.5.0, security review 8.5.0 finding 1: somebody who redirects the name and has a certificate of their own passes the
 * identity question on to the real server. Bound to the TLS key the client sees, the real server refuses to sign for the
 * other key, and a rewritten question gives an answer that fits no connection of the client. Neither the pairing code
 * nor a key reaches the relaying server. Real HTTPS on both sides.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

let real = '';
let realFp = '';
let realTls = '';

before(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-relay-'));
  const service = new Service({ dataDir: dir, log: () => undefined });
  assert.ok(await service.initialize('Besitzer'));
  const tls = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-relay-tls-')));
  service.tlsPins.configure([tls.cert]);
  realTls = tls.pin;
  // Stands in for a certificate authority that vouches for the real server.
  agentTrust.pins.push(tls.pin);
  const srv = createHttpServer(service, undefined, loadTls({ cert: tls.cert, key: tls.key }));
  servers.push(srv, { close: () => void service.close() });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  real = `https://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  realFp = service.ausweis.fingerprint!;
});

/**
 * A server with a TLS key of its own that passes every request on to the real one (optionally rewriting the request or
 * the answer). `trusted`: an authority vouches for its certificate (the worst case: a wrongly issued certificate).
 */
async function relay(rewrite?: (path: string) => string, o: { trusted?: boolean; answer?: (body: string) => string; to?: string } = {}): Promise<{ url: string; seen: string[] }> {
  const t = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-relay-mitm-')));
  if (o.trusted !== false) agentTrust.pins.push(t.pin);
  const target = o.to ?? real;
  const seen: string[] = [];
  const srv: Server = createServer({ cert: await readFile(t.cert), key: await readFile(t.key) }, (q, s) => {
    let body = '';
    q.on('data', (c: Buffer) => (body += c.toString()));
    q.on('end', () => {
      seen.push(`${q.method} ${q.url} ${q.headers.authorization ?? ''} ${body}`);
      const path = rewrite ? rewrite(q.url ?? '/') : (q.url ?? '/');
      const up = request(`${target}${path}`, { method: q.method, headers: { ...q.headers, host: new URL(target).host }, rejectUnauthorized: false }, (r) => {
        if (!o.answer) {
          s.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(s);
          return;
        }
        let got = '';
        r.on('data', (c: Buffer) => (got += c.toString()));
        r.on('end', () => {
          const out = o.answer!(got);
          s.writeHead(r.statusCode ?? 502, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(out) });
          s.end(out);
        });
      });
      up.on('error', () => s.end());
      up.end(body);
    });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `https://127.0.0.1:${(srv.address() as AddressInfo).port}`, seen };
}

test('the real server: the identity is bound to its TLS key', async () => {
  assert.equal((await peekTls(real)).pin, realTls);
  const id = await checkAusweis(real, null, realFp);
  assert.equal(id.verdict, 'ok');
  assert.ok(id.verdict === 'ok' && id.bound && id.pin === realTls, JSON.stringify(id));
});

test('a server that passes the question on: the real server refuses, nothing secret goes to the relay', async () => {
  const r = await relay();
  assert.equal((await checkAusweis(r.url, null, realFp)).verdict, 'not_my_tls');
  const dir = await mkdtemp(join(tmpdir(), 'bsa-relay-p-'));
  await assert.rejects(pairRechner({ url: r.url, code: 'GEHEIM-1234', ausweis: realFp, name: 'x', workdir: join(dir, 'a'), dir }));
  const all = r.seen.join('\n');
  assert.ok(!all.includes('GEHEIM-1234') && !all.includes('Bearer'), all);
  assert.ok(r.seen.every((l) => l.startsWith('GET /v2/ausweis?')), all);
});

test('a relay that rewrites the question to the real TLS key gets a signature that fits no connection of the client', async () => {
  const r = await relay((p) => p.replace(/tls=[^&]+/, `tls=${realTls}`));
  assert.equal((await checkAusweis(r.url, null, realFp)).verdict, 'bad_answer');
  const dir = await mkdtemp(join(tmpdir(), 'bsa-relay-q-'));
  await assert.rejects(pairRechner({ url: r.url, code: 'GEHEIM-5678', ausweis: realFp, name: 'x', workdir: join(dir, 'a'), dir }));
  assert.ok(!r.seen.join('\n').includes('GEHEIM-5678'));
});

/** A real server that does not know its TLS keys (behind a proxy it cannot see): it signs unbound. */
async function unboundServer(): Promise<{ url: string; fp: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-relay-unb-'));
  const service = new Service({ dataDir: dir, log: () => undefined });
  assert.ok(await service.initialize('Besitzer'));
  const tls = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-relay-unb-tls-')));
  agentTrust.pins.push(tls.pin);
  const srv = createHttpServer(service, undefined, loadTls({ cert: tls.cert, key: tls.key }));
  servers.push(srv, { close: () => void service.close() });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `https://127.0.0.1:${(srv.address() as AddressInfo).port}`, fp: service.ausweis.fingerprint! };
}

test('second review 8.5.0 (finding 1): a relay with a self-made certificate in front of an unbound server gets nothing, even when it claims "bound"', async () => {
  const u = await unboundServer();
  const r = await relay(undefined, { trusted: false, to: u.url, answer: (b) => b.replace('"bound":false', '"bound":true') });
  assert.equal((await checkAusweis(r.url, null, u.fp)).verdict, 'untrusted_cert');
  const dir = await mkdtemp(join(tmpdir(), 'bsa-relay-h1-'));
  await assert.rejects(pairRechner({ url: r.url, code: 'GEHEIM-1234', ausweis: u.fp, name: 'x', workdir: join(dir, 'a'), dir }), /Zertifizierungsstelle/);
  assert.ok(!r.seen.join(String.fromCharCode(10)).includes('GEHEIM-1234'));
});

test('second review 8.5.0 (finding 2): at first contact a stranger with a self-made certificate gets no pairing code', async () => {
  const t = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-relay-fake-')));
  const fakeDir = await mkdtemp(join(tmpdir(), 'bsa-relay-fake-data-'));
  const fake = new Service({ dataDir: fakeDir, log: () => undefined });
  assert.ok(await fake.initialize('Fremder'));
  const seen: string[] = [];
  const inner = createHttpServer(fake, undefined, loadTls({ cert: t.cert, key: t.key }));
  inner.prependListener('request', (q) => seen.push(`${q.method} ${q.url}`));
  servers.push(inner, { close: () => void fake.close() });
  await new Promise<void>((r) => inner.listen(0, '127.0.0.1', r));
  const url = `https://127.0.0.1:${(inner.address() as AddressInfo).port}`;
  assert.equal((await checkAusweis(url, null, null)).verdict, 'untrusted_cert');
  const dir = await mkdtemp(join(tmpdir(), 'bsa-relay-h2-'));
  await assert.rejects(pairRechner({ url, code: 'GEHEIM-9999', name: 'x', workdir: join(dir, 'a'), dir }));
  assert.ok(!seen.some((l) => l.startsWith('POST')), seen.join(String.fromCharCode(10)));
  // With the home pin from the pairing text (own certificate in the home network) the check runs as before.
  assert.equal((await checkAusweis(url, t.pin, null)).verdict, 'ok');
});

test('second review 8.5.0 (finding 3): once bound, an unbound answer is not taken', async () => {
  const u = await unboundServer();
  assert.equal((await checkAusweis(u.url, null, u.fp, false)).verdict, 'ok');
  assert.equal((await checkAusweis(u.url, null, u.fp, true)).verdict, 'unbound_now');
});

test('second review 8.5.0 (finding 3): a certificate file named by the owner but unreadable gives no identity, not an unbound one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-relay-expl-'));
  const service = new Service({ dataDir: dir, log: () => undefined });
  assert.ok(await service.initialize('Besitzer'));
  const t = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-relay-expl-tls-')));
  agentTrust.pins.push(t.pin);
  service.tlsPins.configure([join(dir, 'fehlt.pem')]);
  const srv = createHttpServer(service, undefined, loadTls({ cert: t.cert, key: t.key }));
  servers.push(srv, { close: () => void service.close() });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  assert.equal((await checkAusweis(`https://127.0.0.1:${(srv.address() as AddressInfo).port}`, null, service.ausweis.fingerprint)).verdict, 'unreachable');
});
