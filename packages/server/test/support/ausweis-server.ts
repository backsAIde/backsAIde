/**
 * Test helper for the Android Server-Ausweis check (8.5.0): two HTTPS servers with home network certificates. REAL signs
 * with identity A, FAKE (another computer under the same name, with a TLS key of its own) with identity B. Both record
 * the Authorization headers they receive (GET /seen answers them, without a key). Prints
 * "REAL <port> <tls pin> FAKE <port> <tls pin> FP <fingerprint of A> CERT <path of FAKE's certificate>".
 * Not part of the shipped bundle.
 */
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AusweisStore } from '../../src/ausweis.js';
import { ensureSelfTls } from '../../src/selftls.js';

async function serve(id: AusweisStore): Promise<{ port: number; pin: string; cert: string }> {
  const t = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-aw-')));
  const seen: string[] = [];
  const server = createServer({ cert: await readFile(t.cert), key: await readFile(t.key) }, (q, s) => {
    const url = new URL(q.url ?? '/', 'https://x');
    if (url.pathname === '/seen') {
      s.end(JSON.stringify(seen));
      return;
    }
    seen.push(q.headers.authorization ?? '');
    if (url.pathname === '/v2/ausweis') {
      // Bound to this server's own TLS key, as a real server does (8.5.0, review finding 1).
      const a = id.answer(url.searchParams.get('nonce') ?? '', url.searchParams.get('tls') ?? '', [t.pin]);
      s.writeHead(a === 'not_mine' ? 409 : a ? 200 : 400, { 'content-type': 'application/json' });
      s.end(JSON.stringify(a && a !== 'not_mine' ? a : { error: a === 'not_mine' ? 'not_my_tls' : 'bad_nonce' }));
      return;
    }
    s.writeHead(200, { 'content-type': 'application/json' });
    s.end('{"ok":true}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { port: (server.address() as AddressInfo).port, pin: t.pin, cert: t.cert };
}

const a = new AusweisStore(await mkdtemp(join(tmpdir(), 'bsa-aw-a-')));
await a.open(Buffer.alloc(32, 1));
const b = new AusweisStore(await mkdtemp(join(tmpdir(), 'bsa-aw-b-')));
await b.open(Buffer.alloc(32, 2));
const real = await serve(a);
const fake = await serve(b);
console.log(`REAL ${real.port} ${real.pin} FAKE ${fake.port} ${fake.pin} FP ${a.fingerprint} CERT ${fake.cert}`);
