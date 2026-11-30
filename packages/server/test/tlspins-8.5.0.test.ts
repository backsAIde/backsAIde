import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ensureSelfTls } from '../src/selftls.js';
import { TlsPins, proxyProbe } from '../src/tlspins.js';

/**
 * 8.5.0 (security review 8.5.0, findings 1 and 2): the TLS keys a server answers with, from its own certificate files and,
 * behind a proxy, from the proxy asked directly (not through the name, which a redirect could change).
 */

test('own certificate files give their key and serial; a missing file gives nothing', async () => {
  const t = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-pins-')));
  const p = new TlsPins();
  p.configure([t.cert, join(tmpdir(), 'gibt-es-nicht.pem')]);
  assert.deepEqual(await p.pins(), [t.pin]);
  assert.match((await p.certs())[0]!.serial, /^[0-9a-f]+$/);
});

test('behind a proxy the proxy is asked directly for its certificate', async () => {
  const t = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-pins-proxy-')));
  const srv = createServer({ cert: await readFile(t.cert), key: await readFile(t.key) }, (_q, s) => s.end('nginx'));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const p = new TlsPins();
    p.configure([], [], { host: '127.0.0.1', port: (srv.address() as AddressInfo).port, servername: 'notizen.example.de' });
    assert.deepEqual(await p.pins(), [t.pin]);
  } finally {
    srv.close();
  }
  const none = new TlsPins();
  none.configure([], [], { host: '127.0.0.1', port: 1, servername: 'x.example.de' });
  assert.deepEqual(await none.pins(), [], 'nobody answers: no key (the identity stays unbound)');
});

test('where the proxy is asked: BSA_TLS_PROBE, else the trusted proxy, else this machine; only behind a proxy with https', () => {
  assert.deepEqual(proxyProbe({ BSA_TRUST_PROXY: '1', BSA_PUBLIC_URL: 'https://notizen.example.de' }), { host: '127.0.0.1', port: 443, servername: 'notizen.example.de' });
  assert.deepEqual(proxyProbe({ BSA_TRUST_PROXY: '1', BSA_PUBLIC_URL: 'https://n.example.de', BSA_TRUSTED_PROXIES: '172.29.84.1' }), { host: '172.29.84.1', port: 443, servername: 'n.example.de' });
  assert.deepEqual(proxyProbe({ BSA_TRUST_PROXY: '1', BSA_PUBLIC_URL: 'https://n.example.de', BSA_TLS_PROBE: '10.0.0.5:8443' }), { host: '10.0.0.5', port: 8443, servername: 'n.example.de', explicit: true });
  assert.equal(proxyProbe({ BSA_PUBLIC_URL: 'https://n.example.de' }), null, 'no proxy');
  assert.equal(proxyProbe({ BSA_TRUST_PROXY: '1', BSA_PUBLIC_URL: 'http://n.example.de' }), null, 'no https');
});

test('second review 8.5.0 (finding 3): keys named by the owner count as explicit, a derived proxy probe does not', () => {
  const p = new TlsPins();
  p.configure([], [], proxyProbe({ BSA_TRUST_PROXY: '1', BSA_PUBLIC_URL: 'https://n.example.de' }));
  assert.equal(p.explicit, false, 'derived: unbound with a warning, the setup keeps working');
  p.configure([], [], proxyProbe({ BSA_TRUST_PROXY: '1', BSA_PUBLIC_URL: 'https://n.example.de', BSA_TLS_PROBE: '127.0.0.1:1' }));
  assert.equal(p.explicit, true);
  p.configure(['/gibt/es/nicht.pem']);
  assert.equal(p.explicit, true, 'a named file that cannot be read: no identity rather than an unbound one');
});

test('a public address that is an IP: the proxy is asked without a server name (no warning, RFC 6066)', async () => {
  const t = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-pins-ip-')));
  const srv = createServer({ cert: await readFile(t.cert), key: await readFile(t.key) }, (_q, s) => s.end('nginx'));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const warned: string[] = [];
  const onWarn = (w: Error): void => void warned.push(w.message);
  process.on('warning', onWarn);
  try {
    const p = new TlsPins();
    p.configure([], [], proxyProbe({ BSA_TRUST_PROXY: '1', BSA_PUBLIC_URL: 'https://192.168.1.62', BSA_TLS_PROBE: `127.0.0.1:${(srv.address() as AddressInfo).port}` }));
    assert.deepEqual(await p.pins(), [t.pin]);
    await new Promise((r) => setImmediate(r));
    assert.ok(!warned.some((m) => /ServerName/.test(m)), warned.join('; '));
  } finally {
    process.off('warning', onWarn);
    srv.close();
  }
});
