import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PermissionError, PermissionSet, parsePermission } from '@backsaide/core';
import { gatedFetch, type NetDeps, type NetRequest } from '../src/ext/net.js';

/**
 * Review 6.9c (R69C-3): a secret is bound to the hosts it is declared for (`secret:<name>@<host>`); the host puts it
 * only into requests to that host. A declaration without host is refused (it must be declared again with its host).
 * The answer is scrubbed of the value in every spelling an extension can force: Base64 at each of the three offsets,
 * Base64url, hex in both cases.
 */

const SECRET = 'sk-live-4f9a2c7e1b';

function echo(encode: (v: string) => string, seen: string[] = []): NetDeps {
  return {
    resolve: async () => ['93.184.216.34'],
    send: async (req: NetRequest) => {
      seen.push(`${new URL(req.url).hostname} ${req.headers['x-key'] ?? ''}`);
      return { status: 200, headers: {}, body: encode(req.headers['x-key'] ?? '') };
    },
  };
}

test('R69C-3: secrets are declared with their host; a declaration without host is refused', () => {
  assert.deepEqual(parsePermission('secret:key@api.example.org'), { kind: 'secret', name: 'key', host: 'api.example.org' });
  for (const bad of ['secret:key', 'secret:key@', 'secret:key@127.0.0.1', 'secret:key@localhost', 'secret:Key@api.example.org', 'secret:key@api.example.org:443']) {
    assert.throws(() => parsePermission(bad), PermissionError, bad);
  }
  const s = PermissionSet.parse(['net:api.example.org', 'net:other.example.org', 'secret:key@api.example.org']);
  assert.equal(s.secret('key', 'api.example.org'), true);
  assert.equal(s.secret('key', 'other.example.org'), false);
});

test('R69C-3: the host puts a secret only into requests to the host it is bound to', async () => {
  const perms = PermissionSet.parse(['net:api.example.org', 'net:other.example.org', 'secret:key@api.example.org']);
  const rights = { host: (h: string) => perms.net(h), secret: (n: string, h: string) => perms.secret(n, h) };
  const seen: string[] = [];
  const ok = await gatedFetch({ url: 'https://api.example.org/x', headers: { 'x-key': '{{secret:key}}' } }, rights, async () => SECRET, echo((s) => s, seen));
  assert.equal(ok.body, '[secret]');
  await assert.rejects(() => gatedFetch({ url: 'https://other.example.org/x', headers: { 'x-key': '{{secret:key}}' } }, rights, async () => SECRET, echo((s) => s, seen)), /secret not declared/);
  assert.deepEqual(seen, [`api.example.org ${SECRET}`], 'nothing went to the other host');
});

test('R69C-3: Base64 at every offset, Base64url and hex (both cases) are scrubbed from the answer', async () => {
  const rights = { host: () => true, secret: () => true };
  for (const prefix of ['', 'a', 'ab', 'abc', 'abcd']) {
    const encoders: [string, (v: string) => string][] = [
      ['base64', (v) => Buffer.from(v).toString('base64')],
      ['base64url', (v) => Buffer.from(v).toString('base64url')],
      ['hex', (v) => Buffer.from(v).toString('hex')],
      ['HEX', (v) => Buffer.from(v).toString('hex').toUpperCase()],
    ];
    for (const [name, enc] of encoders) {
      const a = await gatedFetch({ url: 'https://api.example.org/echo', headers: { 'x-key': `${prefix}{{secret:key}}zz` } }, rights, async () => SECRET, echo(enc));
      const decoded = name.startsWith('base64') ? Buffer.from(a.body, name === 'base64' ? 'base64' : 'base64url').toString('latin1') : Buffer.from(a.body.replace(/\[secret\]/g, ''), 'hex').toString('latin1');
      assert.equal(decoded.includes(SECRET), false, `${name} with prefix "${prefix}": ${a.body}`);
      assert.ok(a.body.includes('[secret]'), `${name} with prefix "${prefix}" scrubbed: ${a.body}`);
    }
  }
});
