import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server as HttpsServer } from 'node:https';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';
import { loadTls, watchTls } from '../src/tls.js';


const closers: (() => void)[] = [];
after(() => closers.forEach((c) => c()));

function makeCert(dir: string, name: string): { cert: string; key: string } {
  const cert = join(dir, `${name}.crt`);
  const key = join(dir, `${name}.key`);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', `/CN=${name}`, '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
  return { cert, key };
}

/** Opens one fresh TLS connection and returns the fingerprint of the certificate the server presented. */
function presented(port: number, ca: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest({ host: '127.0.0.1', port, path: '/v2/health', ca: ca, agent: false }, (res) => {
      const fp = (res.socket as unknown as { getPeerCertificate(): { fingerprint256: string } }).getPeerCertificate().fingerprint256;
      res.resume();
      res.on('end', () => resolve(fp));
    });
    req.on('error', reject);
    req.end();
  });
}

async function boot() {
  const dir = mkdtempSync(join(tmpdir(), 'bsa-tls-'));
  const files = makeCert(dir, 'one');
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-t-')) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const server = createHttpServer(service, undefined, loadTls(files)) as HttpsServer;
  closers.push(() => server.close());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { dir, files, server, port, token: first.token };
}

test('HTTPS server answers, plain HTTP on the same port does not', async () => {
  const { files, port } = await boot();
  const fp = await presented(port, (await import('node:fs')).readFileSync(files.cert, 'utf8'));
  assert.match(fp, /^[0-9A-F:]{95}$/);
  const status = await new Promise<string>((resolve) => {
    const req = httpRequest({ host: '127.0.0.1', port, path: '/v2/health', agent: false }, (res) => resolve(`answered ${res.statusCode}`));
    req.on('error', () => resolve('refused'));
    req.setTimeout(2000, () => { req.destroy(); resolve('refused'); });
    req.end();
  });
  assert.equal(status, 'refused');
});

test('login cookies are Secure over HTTPS', async () => {
  const { files, port, token } = await boot();
  const ca = (await import('node:fs')).readFileSync(files.cert, 'utf8');
  const cookies = await new Promise<string[]>((resolve, reject) => {
    const body = JSON.stringify({ token });
    const req = httpsRequest({ host: '127.0.0.1', port, path: '/v2/session', method: 'POST', ca, agent: false, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, (res) => {
      res.resume();
      assert.equal(res.statusCode, 200);
      resolve((res.headers['set-cookie'] ?? []) as string[]);
    });
    req.on('error', reject);
    req.end(body);
  });
  assert.equal(cookies.length, 2);
  for (const c of cookies) assert.match(c, /; HttpOnly; SameSite=Strict; Path=\/; Max-Age=\d+; Secure/);
});

test('a renewed certificate is used without restart, a broken pair is ignored', async () => {
  const { dir, files, server, port } = await boot();
  const errors: string[] = [];
  const stop = watchTls(server, files, (m) => errors.push(m), 300);
  closers.push(stop);
  const fs = await import('node:fs');
  const first = await presented(port, fs.readFileSync(files.cert, 'utf8'));

  const next = makeCert(dir, 'two');
  copyFileSync(next.key, files.key);
  copyFileSync(next.cert, files.cert);
  await new Promise((r) => setTimeout(r, 2500));
  const second = await presented(port, fs.readFileSync(next.cert, 'utf8'));
  assert.notEqual(second, first);

  writeFileSync(files.cert, 'not a certificate');
  await new Promise((r) => setTimeout(r, 2500));
  assert.ok(errors.length > 0, 'broken pair is reported');
  const third = await presented(port, fs.readFileSync(next.cert, 'utf8'));
  assert.equal(third, second);
});

test('certificate and key that do not belong together are refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bsa-tls-'));
  const a = makeCert(dir, 'a');
  const b = makeCert(dir, 'b');
  assert.throws(() => loadTls({ cert: a.cert, key: b.key }));
  assert.throws(() => loadTls({ cert: join(dir, 'missing.crt'), key: a.key }));
});
