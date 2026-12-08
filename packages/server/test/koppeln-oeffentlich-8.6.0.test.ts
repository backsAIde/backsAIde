import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer, setPublicOrigin } from '../src/http.js';
import { Service } from '../src/service.js';
import { publicOrigin, type DomainProbe } from '../src/zustand/probes.js';

/**
 * 8.6.0 (owner, 02.12.2026): pairing links and QR codes always carry the server's public address when it has one, however
 * the PC's browser reached the server. The server tells the page in /v2/health (`publicUrl`); it comes from the
 * configuration or the certificate, never from the request.
 */

const quiet = (): void => undefined;
const servers: { close(): void }[] = [];
after(() => {
  servers.forEach((s) => s.close());
  setPublicOrigin(null);
});

test('8.6.0: publicOrigin: BSA_PUBLIC_URL as given, home-network names and plain http give none', async () => {
  assert.equal(await publicOrigin({ BSA_PUBLIC_URL: 'https://notizen.example.org' }, null), 'https://notizen.example.org');
  assert.equal(await publicOrigin({ BSA_PUBLIC_URL: 'https://notizen.example.org:8443/' }, null), 'https://notizen.example.org:8443');
  // A port of the own TLS listener is not added to an address the operator wrote down himself.
  assert.equal(await publicOrigin({ BSA_PUBLIC_URL: 'https://notizen.example.org' }, null, 8443), 'https://notizen.example.org');
  assert.equal(await publicOrigin({ BSA_PUBLIC_URL: 'http://notizen.example.org' }, null), null);
  assert.equal(await publicOrigin({ BSA_PUBLIC_URL: 'https://raspberrypi.local' }, null), null);
  assert.equal(await publicOrigin({}, null), null);
  assert.equal(await publicOrigin({}, join(tmpdir(), 'gibt-es-nicht.pem'), 443), null);
});

test('8.6.0 (review LOW 3): a certificate name counts only once the self-test confirmed it reaches this server', async () => {
  // Signed by a test CA; names: *.example.net, andere.example.com (first), notizen.example.org.
  const cert = join(import.meta.dirname, 'fixtures', 'multi-san-cert.pem');
  const asked: string[] = [];
  const only = (self: string) => async (d: string): Promise<DomainProbe> => {
    asked.push(d);
    return d === self ? { kind: 'self' } : { kind: 'other' };
  };
  // The first name is another host behind the same proxy: not taken, the one that answers as this server is.
  assert.equal(await publicOrigin({}, cert, null, only('notizen.example.org')), 'https://notizen.example.org');
  assert.deepEqual(asked, ['andere.example.com', 'notizen.example.org'], 'wildcards are never asked');
  // Own TLS on another port: asked and given with that port.
  assert.equal(await publicOrigin({}, cert, 8443, only('notizen.example.org:8443')), 'https://notizen.example.org:8443');
  // Nothing confirmed (unreachable, another server, a failing probe): no public address, the links stay as before.
  assert.equal(await publicOrigin({}, cert, null, async () => ({ kind: 'none', why: 'timeout' })), null);
  assert.equal(await publicOrigin({}, cert, null, async () => { throw new Error('x'); }), null);
  // BSA_PUBLIC_URL is the operator's own word: no probe needed.
  assert.equal(await publicOrigin({ BSA_PUBLIC_URL: 'https://notizen.example.org' }, cert, null, async () => ({ kind: 'other' })), 'https://notizen.example.org');
});

test('8.6.0: /v2/health names the public address the server knows, not the one the request used', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-pubaddr-'));
  const service = new Service({ dataDir: dir, log: quiet });
  assert.ok(await service.initialize('Besitzer'));
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const health = async (headers: Record<string, string> = {}): Promise<{ publicUrl?: string | null }> => (await fetch(`${base}/v2/health`, { headers })).json() as Promise<{ publicUrl?: string | null }>;

  setPublicOrigin(null);
  assert.equal((await health()).publicUrl, null, 'home network or unknown: none');
  setPublicOrigin('https://notizen.example.org');
  assert.equal((await health()).publicUrl, 'https://notizen.example.org');
  // Request headers change nothing (an attacker in the network cannot steer the QR code to his host).
  assert.equal((await health({ 'x-forwarded-host': 'evil.example.net', host: 'evil.example.net' })).publicUrl, 'https://notizen.example.org');
  await service.close();
});
