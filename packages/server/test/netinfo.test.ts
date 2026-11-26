import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { clientAddress, fromTrustedProxy, isSecure } from '../src/netinfo.js';

const req = (remote: string, headers: Record<string, string> = {}): IncomingMessage =>
  ({ socket: { remoteAddress: remote }, headers }) as unknown as IncomingMessage;

test('trusted proxies: exact addresses and a small network for a proxy container', () => {
  const env = { BSA_TRUST_PROXY: '1', BSA_TRUSTED_PROXIES: '172.29.85.0/24, 10.0.0.5' };
  assert.equal(fromTrustedProxy(req('172.29.85.7'), env), true);
  assert.equal(fromTrustedProxy(req('::ffff:172.29.85.200'), env), true);
  assert.equal(fromTrustedProxy(req('10.0.0.5'), env), true);
  assert.equal(fromTrustedProxy(req('127.0.0.1'), env), true);
  // Outside the network, or a neighbouring one: not trusted.
  for (const a of ['172.29.86.7', '172.29.84.1', '10.0.0.6', '8.8.8.8', 'unknown']) assert.equal(fromTrustedProxy(req(a), env), false, a);
  // Without BSA_TRUST_PROXY=1 nothing is trusted.
  assert.equal(fromTrustedProxy(req('172.29.85.7'), { BSA_TRUSTED_PROXIES: '172.29.85.0/24' }), false);
});

test('a network wider than /16 or a broken entry is ignored, so nobody trusts the whole internet by a typo', () => {
  for (const entry of ['0.0.0.0/0', '172.0.0.0/8', '172.29.85.0/33', '999.1.1.1/24', '172.29.85.0/', 'abc/24']) {
    assert.equal(fromTrustedProxy(req('172.29.85.7'), { BSA_TRUST_PROXY: '1', BSA_TRUSTED_PROXIES: entry }), false, entry);
  }
  assert.equal(fromTrustedProxy(req('172.29.200.1'), { BSA_TRUST_PROXY: '1', BSA_TRUSTED_PROXIES: '172.29.0.0/16' }), true);
});

test('behind a trusted proxy container the visitor address and https come from its headers, otherwise not', () => {
  const env = { BSA_TRUST_PROXY: '1', BSA_TRUSTED_PROXIES: '172.29.85.0/24' };
  const viaProxy = req('172.29.85.3', { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' });
  assert.equal(clientAddress(viaProxy, env), '203.0.113.9');
  assert.equal(isSecure(viaProxy, env), true);
  const direct = req('198.51.100.2', { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' });
  assert.equal(clientAddress(direct, env), '198.51.100.2');
  assert.equal(isSecure(direct, env), false);
});

test('8.2 (D5): with a proxy secret, loopback and declared proxies count only when the web server sent the secret', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { proxySecret, proxyTrustWarning } = await import('../src/netinfo.js');
  const secret = 'a'.repeat(20) + 'b'.repeat(44);
  const file = join(mkdtempSync(join(tmpdir(), 'bsa-proxy-')), 'proxy-secret');
  writeFileSync(file, `${secret}\n`);
  const env = { BSA_TRUST_PROXY: '1', BSA_PROXY_SECRET_FILE: file, BSA_TRUSTED_PROXIES: '172.30.0.2' };
  // A local program without the secret: its X-Forwarded-For is ignored.
  const local = req('127.0.0.1', { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' });
  assert.equal(fromTrustedProxy(local, env), false);
  assert.equal(clientAddress(local, env), '127.0.0.1');
  assert.equal(isSecure(local, env), false);
  assert.equal(fromTrustedProxy(req('127.0.0.1', { 'x-backsaide-proxy': 'falsch' }), env), false);
  // nginx with the secret.
  const nginx = req('127.0.0.1', { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https', 'x-backsaide-proxy': secret });
  assert.equal(clientAddress(nginx, env), '203.0.113.9');
  assert.equal(isSecure(nginx, env), true);
  assert.equal(fromTrustedProxy(req('172.30.0.2', { 'x-backsaide-proxy': secret }), env), true);
  // The secret alone does not make another address a proxy.
  assert.equal(fromTrustedProxy(req('198.51.100.2', { 'x-backsaide-proxy': secret }), env), false);
  // Configured but unusable: nothing is trusted (fail closed), and the start says so.
  const broken = { BSA_TRUST_PROXY: '1', BSA_PROXY_SECRET_FILE: join(tmpdir(), 'does-not-exist-bsa') };
  assert.equal(proxySecret(broken), '');
  assert.equal(fromTrustedProxy(req('127.0.0.1', { 'x-backsaide-proxy': '' }), broken), false);
  assert.match(proxyTrustWarning(broken) ?? '', /nicht lesbar/);
  assert.equal(fromTrustedProxy(req('127.0.0.1', { 'x-backsaide-proxy': 'kurz' }), { BSA_TRUST_PROXY: '1', BSA_PROXY_SECRET: 'kurz' }), false);
  // Without a secret: as before, with a warning.
  assert.equal(fromTrustedProxy(req('127.0.0.1'), { BSA_TRUST_PROXY: '1' }), true);
  assert.match(proxyTrustWarning({ BSA_TRUST_PROXY: '1' }) ?? '', /ohne BSA_PROXY_SECRET_FILE/);
  assert.equal(proxyTrustWarning(env), null);
  assert.equal(proxyTrustWarning({}), null);
});
