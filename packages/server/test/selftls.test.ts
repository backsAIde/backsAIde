import { test } from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:https';
import { ensureSelfTls, localNames, makeSelfCert, spkiPin } from '../src/selftls.js';

test('self-made certificate is valid X.509 for the own names and IPs, signed by its own key', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-self-'));
  const t = await ensureSelfTls(dir, '192.168.178.20,nas.fritz.box');
  const x = new X509Certificate(t.certPem);
  assert.ok(x.verify(x.publicKey), 'self-signed');
  assert.equal(x.checkIP('192.168.178.20'), '192.168.178.20');
  assert.equal(x.checkIP('127.0.0.1'), '127.0.0.1');
  assert.equal(x.checkHost('nas.fritz.box'), 'nas.fritz.box');
  assert.equal(x.checkHost('localhost'), 'localhost');
  assert.equal(x.checkHost('evil.example'), undefined);
  assert.equal(x.ca, false);
  const days = (new Date(x.validTo).getTime() - Date.now()) / 86_400_000;
  assert.ok(days > 820 && days <= 826, `validity ${days}`);
  assert.equal(t.pin, spkiPin(x));
  assert.match(t.pin, /^[A-Za-z0-9_-]{43}$/);
  if (process.platform !== 'win32') assert.equal((await stat(t.key)).mode & 0o777, 0o600);
});

test('the key and the pin stay; the certificate is only made again when needed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-self-'));
  const a = await ensureSelfTls(dir);
  const b = await ensureSelfTls(dir);
  assert.equal(b.certPem, a.certPem, 'nothing changed: same certificate');
  // A new address: new certificate, same key and pin.
  const c = await ensureSelfTls(dir, '10.0.0.7');
  assert.notEqual(c.certPem, a.certPem);
  assert.equal(c.pin, a.pin);
  // Close to the end: renewed, pin unchanged.
  const later = new Date(Date.now() + 800 * 86_400_000);
  const d = await ensureSelfTls(dir, '10.0.0.7', later);
  assert.notEqual(d.certPem, c.certPem);
  assert.equal(d.pin, a.pin);
  // A broken certificate file is replaced, the key is kept.
  await writeFile(d.cert, 'kaputt');
  const e = await ensureSelfTls(dir, '10.0.0.7');
  assert.equal(e.pin, a.pin);
  assert.ok(new X509Certificate(e.certPem));
});

test('IPv6 addresses are written correctly', () => {
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const x = new X509Certificate(makeSelfCert(key, { dns: ['a'], ips: ['fe80::1', '2001:db8::abcd:1'] }));
  assert.equal(x.checkIP('fe80::1'), 'fe80::1');
  assert.equal(x.checkIP('2001:db8::abcd:1'), '2001:db8::abcd:1');
});

test('localNames ignores junk in the extra list', () => {
  const n = localNames('ok.example, ,<script>, 300.1.1.1, 10.1.2.3');
  assert.ok(n.dns.includes('ok.example'));
  assert.ok(n.ips.includes('10.1.2.3'));
  assert.ok(!n.dns.some((d) => d.includes('<')));
  assert.ok(!n.ips.includes('300.1.1.1'));
});

test('a real TLS client that trusts only this certificate connects; the pin matches what it sees', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-self-'));
  const t = await ensureSelfTls(dir);
  const server = createServer({ cert: await readFile(t.cert), key: await readFile(t.key) }, (_q, s) => s.end('ok'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = (server.address() as AddressInfo).port;
    const seen = await new Promise<string>((resolve, reject) => {
      const req = httpsRequest({ host: '127.0.0.1', port, path: '/', ca: t.certPem, agent: false }, (res) => {
        const raw = (res.socket as unknown as { getPeerX509Certificate(): X509Certificate }).getPeerX509Certificate();
        res.resume();
        res.on('end', () => resolve(spkiPin(raw)));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(seen, t.pin);
  } finally {
    server.close();
  }
});

test('pinned request: right pin gets through, a wrong pin sends nothing (not even the key)', async () => {
  const { pinnedRequest } = await import('../src/pinfetch.js');
  const dir = await mkdtemp(join(tmpdir(), 'bsa-self-'));
  const t = await ensureSelfTls(dir);
  let seen = 0;
  const server = createServer({ cert: await readFile(t.cert), key: await readFile(t.key) }, (q, s) => {
    seen++;
    s.end(`auth=${q.headers.authorization ?? ''}`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    const ok = await pinnedRequest(url, t.pin, 'POST', { authorization: 'Bearer geheim' }, '{}');
    assert.equal(ok.status, 200);
    assert.equal(ok.text, 'auth=Bearer geheim');
    assert.equal(seen, 1);
    const other = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-self-')));
    await assert.rejects(pinnedRequest(url, other.pin, 'POST', { authorization: 'Bearer geheim' }, '{}'), /fingerprint/);
    assert.equal(seen, 1, 'the wrong server must not get any request');
    // Certificate made again with the same key (new address): still accepted.
    const renewed = await ensureSelfTls(dir, '10.9.8.7');
    server.setSecureContext({ cert: await readFile(renewed.cert), key: await readFile(renewed.key) });
    const again = await pinnedRequest(url, t.pin, 'POST', {}, '{}');
    assert.equal(again.status, 200);
  } finally {
    server.close();
  }
});

test('every made certificate can be read (no invalid serial number)', () => {
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  for (let i = 0; i < 1000; i++) assert.ok(new X509Certificate(makeSelfCert(key, { dns: ['a'], ips: ['10.0.0.1'] })).serialNumber);
});
