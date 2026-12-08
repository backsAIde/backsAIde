import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pinnedRequest } from '../src/pinfetch.js';
import { spkiPin } from '../src/selftls.js';

/**
 * 8.4.1 (Linux test server, 29.11.2026): `rechner koppeln https://<address> --pin <pin>` failed against a server with a
 * certificate from a CA ("unable to get local issuer certificate"): the fetched leaf was the only trust anchor. Now a
 * chain (root, intermediate, leaf, as from a CA) works with the right pin, and a wrong pin still sends nothing.
 */

const openssl = ['C:/Program Files/Git/usr/bin/openssl.exe', '/usr/bin/openssl', '/usr/local/bin/openssl', '/opt/homebrew/bin/openssl'].find((p) => existsSync(p));

test('a certificate signed by a CA is accepted with the right pin; a wrong pin sends nothing', { skip: openssl ? false : 'openssl not found' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-kette-'));
  const o = (...args: string[]): void => void execFileSync(openssl as string, args, { cwd: dir, stdio: 'ignore' });
  await writeFile(join(dir, 'ca.ext'), 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n');
  await writeFile(join(dir, 'leaf.ext'), 'basicConstraints=CA:FALSE\nsubjectAltName=DNS:backsaide.example\nextendedKeyUsage=serverAuth\n');
  o('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', 'root.key', '-out', 'root.pem', '-days', '2', '-subj', '/CN=Test Root', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign');
  o('req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', 'int.key', '-out', 'int.csr', '-subj', '/CN=Test Intermediate');
  o('x509', '-req', '-in', 'int.csr', '-CA', 'root.pem', '-CAkey', 'root.key', '-CAcreateserial', '-out', 'int.pem', '-days', '2', '-extfile', 'ca.ext');
  o('req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=backsaide.example');
  o('x509', '-req', '-in', 'leaf.csr', '-CA', 'int.pem', '-CAkey', 'int.key', '-CAcreateserial', '-out', 'leaf.pem', '-days', '2', '-extfile', 'leaf.ext');
  const leaf = await readFile(join(dir, 'leaf.pem'), 'utf8');
  const chain = leaf + (await readFile(join(dir, 'int.pem'), 'utf8')) + (await readFile(join(dir, 'root.pem'), 'utf8'));
  const pin = spkiPin(new X509Certificate(leaf));
  let seen = 0;
  const server = createServer({ cert: chain, key: await readFile(join(dir, 'leaf.key')) }, (q, s) => {
    seen++;
    s.end(`auth=${q.headers.authorization ?? ''}`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    // By address, as `rechner koppeln https://192.168.x.y --pin …` does: the name in the certificate does not count.
    const url = `https://127.0.0.1:${(server.address() as AddressInfo).port}/v2/health`;
    const ok = await pinnedRequest(url, pin, 'GET', { authorization: 'Bearer geheim' });
    assert.equal(ok.status, 200);
    assert.equal(ok.text, 'auth=Bearer geheim');
    const rootPin = spkiPin(new X509Certificate(await readFile(join(dir, 'root.pem'), 'utf8')));
    await assert.rejects(pinnedRequest(url, rootPin, 'GET', { authorization: 'Bearer geheim' }), /fingerprint/);
    assert.equal(seen, 1, 'a wrong pin (even the CA key) gets no request');
  } finally {
    server.close();
  }
});
