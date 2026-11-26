import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { mcpHandler } from '../src/mcp.js';
import { Service } from '../src/service.js';
import { importVault } from '../src/importvault.js';
import { main } from '../src/cli.js';

/**
 * Independent review of 6.4 (search engine, v2 read-only). Each test here is an attack or regression proof that FAILS
 * on the reviewed code (c74577f).
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-r64-')) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return { service, url, token: first.token, env: { BACKSAIDE_URL: url, BACKSAIDE_TOKEN: first.token } as NodeJS.ProcessEnv };
}

test('R64-1: the import-vault CLI still imports a folder (it is built on the removed v2 write routes)', async () => {
  const { service, env } = await boot();
  const dir = await mkdtemp(join(tmpdir(), 'bsa-r64-src-'));
  await writeFile(join(dir, 'Eins.md'), 'Eins\n');
  const log: string[] = [];
  const code = await importVault([dir], env, (s) => log.push(s));
  assert.equal(code, 0, `import-vault failed: ${log.join(' | ')}`);
  assert.equal(service.vault.get('Eins.md')?.content, 'Eins\n');
});

test('R64-2: the `import <oldUrl> <newUrl>` CLI still writes the notes into the new server (PUT /v2/notes now 410)', async () => {
  const { service, url, token } = await boot();
  // A minimal old (4.x) server: /api/list and /api/file.
  const old = createServer((req, res) => {
    if (req.url?.startsWith('/api/list')) return void res.end(JSON.stringify({ files: [{ path: 'Alt.md' }] }));
    if (req.url?.startsWith('/api/file')) return void res.end('alter Inhalt\n');
    res.statusCode = 404;
    res.end();
  });
  servers.push(old);
  await new Promise<void>((r) => old.listen(0, '127.0.0.1', r));
  const oldUrl = `http://127.0.0.1:${(old.address() as AddressInfo).port}`;
  let err: unknown = null;
  try {
    await main(['import', oldUrl, url], { BSA_OLD_TOKEN: 'x', BACKSAIDE_TOKEN: token } as NodeJS.ProcessEnv);
  } catch (e) {
    err = e;
  }
  assert.equal(err, null, `import failed: ${String(err)}`);
  assert.equal(service.vault.get('Alt.md')?.content, 'alter Inhalt\n');
});

// Fix of R64-3: v2 writes stay closed by design (roadmap E.4); App.tsx now sends the hand-over through v3 with
// `merge: 'copy'`. The test checks that route as the app uses it: a new note is written, a clash keeps a copy.
test('R64-3: the 6.3 app\'s one-time hand-over of unsent notes (App.tsx, v3 with merge copy since 6.4) is accepted', async () => {
  const { service, url, token } = await boot();
  const pv = service.ownerVault;
  const send = (content: string) => fetch(`${url}/v3/vaults/${pv}/notes`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'x-device': 'f'.repeat(32), 'content-type': 'application/json' },
    body: JSON.stringify({ path: 'Unterwegs.md', content, baseRev: null, merge: 'copy' }),
  });
  const res = await send('offline geschrieben\n');
  assert.equal(res.status, 200, `legacy hand-over answered ${res.status}`);
  assert.equal(service.vault.get('Unterwegs.md')?.content, 'offline geschrieben\n');
  const clash = await send('andere Fassung\n');
  assert.equal(clash.status, 409);
  const copy = ((await clash.json()) as { copy?: { path?: string } }).copy?.path ?? '';
  assert.ok(copy && copy !== 'Unterwegs.md', 'the clashing text is kept as a conflict copy');
  assert.equal(service.vault.get(copy)?.content, 'andere Fassung\n');
  // The old v2 write stays closed for apps from before 6.3.
  const old = await fetch(`${url}/v2/notes/Unterwegs.md`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'x', baseRev: null }) });
  assert.equal(old.status, 410);
});
