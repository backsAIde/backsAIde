import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acmeFiles, challengeServer, daysLeft, keepFresh, makeCsr, needsRenewal, obtain } from '../src/acme.js';

const closers: (() => void)[] = [];
after(() => closers.forEach((c) => c()));

const listen = async (srv: ReturnType<typeof createServer>): Promise<number> => {
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  closers.push(() => srv.close());
  return (srv.address() as AddressInfo).port;
};

const body = async (req: IncomingMessage): Promise<string> => {
  let s = '';
  for await (const c of req) s += String(c);
  return s;
};

/**
 * A small ACME server for the test: checks every signature, single-use nonces, kid after the account, really fetches
 * the challenge answer over HTTP, and signs the request with a test CA through openssl (which also checks the CSR).
 */
async function fakeAcme(challengePort: () => number, opts: { badNonceOnce?: boolean } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'bsa-acme-ca-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', join(work, 'ca.key'), '-out', join(work, 'ca.crt'), '-days', '2', '-subj', '/CN=Test CA'], { stdio: 'ignore' });
  const nonces = new Set<string>();
  let n = 0;
  let accountJwk: Record<string, string> | null = null;
  let badNonceSent = !opts.badNonceOnce;
  const log: string[] = [];
  let token = 'tok_' + Math.random().toString(36).slice(2);
  let authStatus = 'pending';
  let orderStatus = 'pending';
  let certPem = '';
  let base = '';
  const nonce = (): string => {
    const v = `n${++n}`;
    nonces.add(v);
    return v;
  };
  const srv = createServer(async (req, res) => {
    const url = req.url ?? '';
    res.setHeader('replay-nonce', nonce());
    if (url === '/dir') {
      res.end(JSON.stringify({ newNonce: `${base}/nonce`, newAccount: `${base}/acct`, newOrder: `${base}/order` }));
      return;
    }
    if (url === '/nonce') {
      res.end();
      return;
    }
    const jws = JSON.parse(await body(req)) as { protected: string; payload: string; signature: string };
    const prot = JSON.parse(Buffer.from(jws.protected, 'base64url').toString()) as Record<string, any>;
    const fail = (status: number, type: string): void => {
      res.writeHead(status, { 'content-type': 'application/problem+json' });
      res.end(JSON.stringify({ type, detail: type }));
    };
    if (!nonces.delete(prot.nonce)) return fail(400, 'urn:ietf:params:acme:error:badNonce');
    if (!badNonceSent) {
      badNonceSent = true;
      return fail(400, 'urn:ietf:params:acme:error:badNonce');
    }
    assert.equal(prot.url, `${base}${url}`);
    assert.equal(prot.alg, 'ES256');
    const jwk = url === '/acct' ? prot.jwk : accountJwk;
    if (url !== '/acct') assert.equal(prot.kid, `${base}/acct/1`);
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    assert.ok(verify('sha256', Buffer.from(`${jws.protected}.${jws.payload}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(jws.signature, 'base64url')), `signature of ${url}`);
    const payload = jws.payload ? (JSON.parse(Buffer.from(jws.payload, 'base64url').toString()) as Record<string, any>) : null;
    log.push(url);
    const send = (status: number, obj: unknown, headers: Record<string, string> = {}): void => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(obj));
    };
    if (url === '/acct') {
      assert.equal(payload?.termsOfServiceAgreed, true);
      accountJwk = jwk;
      return send(201, { status: 'valid' }, { location: `${base}/acct/1` });
    }
    if (url === '/order') {
      assert.deepEqual(payload?.identifiers, [{ type: 'dns', value: 'localhost' }]);
      return send(201, { status: 'pending', authorizations: [`${base}/authz/1`], finalize: `${base}/finalize/1` }, { location: `${base}/order/1` });
    }
    if (url === '/authz/1') return send(200, { status: authStatus, challenges: [{ type: 'dns-01', url: `${base}/chall/dns`, token: 'x' }, { type: 'http-01', url: `${base}/chall/1`, token }] });
    if (url === '/chall/1') {
      // The real check: fetch the answer from the challenge server and compare with token.thumbprint.
      const got = await (await fetch(`http://127.0.0.1:${challengePort()}/.well-known/acme-challenge/${token}`)).text();
      const thumb = (await import('../src/acme.js')).thumbprint(createPublicKey({ key: jwk, format: 'jwk' }));
      authStatus = got === `${token}.${thumb}` ? 'valid' : 'invalid';
      return send(200, { status: 'processing' });
    }
    if (url === '/finalize/1') {
      const csr = join(work, 'req.csr');
      writeFileSync(csr, `-----BEGIN CERTIFICATE REQUEST-----\n${Buffer.from(payload!.csr as string, 'base64url').toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE REQUEST-----\n`);
      execFileSync('openssl', ['req', '-in', csr, '-verify', '-noout'], { stdio: 'ignore' });
      execFileSync('openssl', ['x509', '-req', '-in', csr, '-CA', join(work, 'ca.crt'), '-CAkey', join(work, 'ca.key'), '-days', '90', '-copy_extensions', 'copy', '-out', join(work, 'leaf.crt')], { stdio: 'ignore' });
      certPem = readFileSync(join(work, 'leaf.crt'), 'utf8') + readFileSync(join(work, 'ca.crt'), 'utf8');
      orderStatus = 'valid';
      return send(200, { status: 'processing' });
    }
    if (url === '/order/1') return send(200, { status: orderStatus, ...(orderStatus === 'valid' ? { certificate: `${base}/cert/1` } : {}) });
    if (url === '/cert/1') {
      res.writeHead(200, { 'content-type': 'application/pem-certificate-chain' });
      res.end(certPem);
      return;
    }
    fail(404, 'notFound');
  });
  base = `http://127.0.0.1:${await listen(srv)}`;
  return { dirUrl: `${base}/dir`, log, ca: join(work, 'ca.crt'), reset: () => { token = 'tok_' + Math.random().toString(36).slice(2); authStatus = 'pending'; orderStatus = 'pending'; } };
}

async function setup(opts: { badNonceOnce?: boolean } = {}) {
  const ch = challengeServer('localhost', 443);
  const chPort = await listen(ch.server);
  const acme = await fakeAcme(() => chPort, opts);
  const dir = mkdtempSync(join(tmpdir(), 'bsa-acme-'));
  return { ch, chPort, acme, dir, o: { domain: 'localhost', dir, directoryUrl: acme.dirUrl, publish: ch.publish, unpublish: ch.unpublish, pollMs: 20 } };
}

test('the certificate request is valid for openssl and names the domain', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const dir = mkdtempSync(join(tmpdir(), 'bsa-csr-'));
  const f = join(dir, 'r.csr');
  writeFileSync(f, makeCsr('notes.example.org', privateKey), { encoding: null });
  const text = execFileSync('openssl', ['req', '-inform', 'DER', '-in', f, '-verify', '-noout', '-text'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  assert.match(text, /CN\s*=\s*notes\.example\.org/);
  assert.match(text, /DNS:notes\.example\.org/);
});

test('full ACME run: account, order, HTTP-01 answer, finalize, certificate with chain and matching key', async () => {
  const { acme, o, dir } = await setup();
  const files = await obtain(o);
  assert.deepEqual(acme.log, ['/acct', '/order', '/authz/1', '/chall/1', '/authz/1', '/finalize/1', '/order/1', '/cert/1']);
  const cert = new X509Certificate(readFileSync(files.cert));
  assert.ok(cert.checkHost('localhost'));
  assert.ok(cert.checkPrivateKey((await import('node:crypto')).createPrivateKey(readFileSync(files.key))));
  assert.match(readFileSync(files.cert, 'utf8'), /(BEGIN CERTIFICATE[\s\S]*){2}/);
  const left = await daysLeft(files.cert, 'localhost');
  assert.ok(left !== null && left > 80);
  assert.equal(needsRenewal(left), false);
  assert.equal(await daysLeft(files.cert, 'other.example'), null);
  assert.deepEqual(files, acmeFiles(dir));
});

test('the account key is kept and reused; a bad nonce is retried once', async () => {
  const { o, dir, acme } = await setup({ badNonceOnce: true });
  await obtain(o);
  const first = readFileSync(join(dir, 'acme-account.pem'), 'utf8');
  acme.reset();
  await obtain(o);
  assert.equal(readFileSync(join(dir, 'acme-account.pem'), 'utf8'), first);
});

test('a wrong answer on port 80 makes the run fail and keeps no certificate', async () => {
  const { o } = await setup();
  await assert.rejects(obtain({ ...o, publish: () => undefined }), /invalid/);
  assert.equal(await daysLeft(acmeFiles(o.dir).cert, 'localhost'), null);
});

test('port 80: answers known tokens only and sends everything else to HTTPS', async () => {
  const { ch, chPort } = await setup();
  ch.publish('abc', 'abc.xyz');
  assert.equal(await (await fetch(`http://127.0.0.1:${chPort}/.well-known/acme-challenge/abc`)).text(), 'abc.xyz');
  assert.equal((await fetch(`http://127.0.0.1:${chPort}/.well-known/acme-challenge/nope`)).status, 404);
  assert.equal((await fetch(`http://127.0.0.1:${chPort}/.well-known/acme-challenge/../x`, { redirect: "manual" })).status, 301);
  const r = await fetch(`http://127.0.0.1:${chPort}/v2/health?x=1`, { redirect: 'manual' });
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), 'https://localhost/v2/health');
  ch.unpublish('abc');
  assert.equal((await fetch(`http://127.0.0.1:${chPort}/.well-known/acme-challenge/abc`)).status, 404);
});

test('keepFresh gets a certificate when there is none and leaves a fresh one alone', async () => {
  const { o, acme } = await setup();
  const k = keepFresh(o);
  await k.first;
  k.stop();
  const n = acme.log.length;
  const again = keepFresh(o);
  await again.first;
  again.stop();
  assert.equal(acme.log.length, n);
});

test('port 80: an absolute-form request target is sent to the start page, never into the address', async () => {
  const { chPort } = await setup();
  const { request } = await import('node:http');
  const loc = await new Promise<string>((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port: chPort, path: 'http://evil.example/x', method: 'GET' }, (res) => {
      res.resume();
      resolve(String(res.headers.location));
    });
    r.on('error', reject);
    r.end();
  });
  assert.equal(loc, 'https://localhost/');
});
