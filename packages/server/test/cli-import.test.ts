import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/cli.js';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';

/** `import <oldUrl> <newUrl>` (from a 3.x/4.x server) writes over REST v3 since 6.4: new notes arrive, existing ones are skipped. */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

const listen = async (srv: ReturnType<typeof createServer>): Promise<string> => {
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
};

test('cli import: notes of the old server go into the personal vault over v3, an existing note is skipped and kept', async () => {
  const old: Record<string, string> = { 'a.md': 'neu von alt', 'Ordner/c.md': 'tief', 'b.md': 'anders', 'bild.png': 'kein md' };
  const oldUrl = await listen(
    createServer((req, res) => {
      if (req.headers.authorization !== 'Bearer alt') return void res.writeHead(401).end();
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname === '/api/list') return void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ files: Object.keys(old).map((path) => ({ path })) }));
      const body = url.pathname === '/api/file' ? old[url.searchParams.get('path') ?? ''] : undefined;
      if (body === undefined) return void res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/plain' }).end(body);
    }),
  );
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-cli-')) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const newUrl = await listen(createHttpServer(service));
  const v = service.personalVault(service.users.owner().id);
  await service.vaults.store(v).put('b.md', 'schon da', null);

  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.join(' '));
  try {
    await main(['import', oldUrl, newUrl], { BSA_OLD_TOKEN: 'alt', BACKSAIDE_TOKEN: first.token });
  } finally {
    console.log = log;
  }
  assert.deepEqual(lines, ['Imported 2 notes, 1 already present, 3 found.']);
  const store = service.vaults.store(v);
  assert.equal(store.get('a.md')?.content, 'neu von alt');
  assert.equal(store.get('Ordner/c.md')?.content, 'tief');
  assert.equal(store.get('b.md')?.content, 'schon da', 'an existing note is never replaced');
  assert.equal(store.get('bild.png'), null);
});
