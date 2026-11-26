import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';
import { mcpHandler } from '../src/mcp.js';
import { importVault } from '../src/importvault.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-ivt-')) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { service, env: { BACKSAIDE_URL: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, BACKSAIDE_TOKEN: first.token } as NodeJS.ProcessEnv };
}

test('import-vault never replaces a note in the trash, and the read-back checks the path that was really written', async () => {
  const { service, env } = await boot();
  const dir = await mkdtemp(join(tmpdir(), 'bsa-src-'));
  await mkdir(join(dir, 'a'));
  await writeFile(join(dir, 'x.md'), 'neu\n');
  await writeFile(join(dir, 'a', 'y.md'), 'y\n');
  await service.vault.put('x.md', 'alt\n', null);
  await service.vault.delete('x.md', service.vault.get('x.md')?.rev ?? 0);
  assert.equal((await service.vault.trash()).some((t) => t.path === 'x.md'), true);
  const log: string[] = [];
  assert.equal(await importVault([dir], env, (s) => log.push(s)), 0, log.join('\n'));
  assert.equal((await service.vault.trash()).some((t) => t.path === 'x.md'), true);
  assert.equal(service.vault.get('x.md'), null);
  assert.equal(service.vault.get('x (Import).md')?.content, 'neu\n');
  assert.match(log.join('\n'), /1 unter neuem Namen/);
});

test('a note that exists with another content and whose (Import) name is also taken goes to the next free name without a false error', async () => {
  const { service, env } = await boot();
  const dir = await mkdtemp(join(tmpdir(), 'bsa-src-'));
  await writeFile(join(dir, 'x.md'), 'neu\n');
  await writeFile(join(dir, 'z.md'), 'z\n');
  await service.vault.put('x.md', 'eins\n', null);
  await service.vault.put('x (Import).md', 'zwei\n', null);
  const log: string[] = [];
  assert.equal(await importVault([dir], env, (s) => log.push(s)), 0, log.join('\n'));
  assert.equal(service.vault.get('x (Import 2).md')?.content, 'neu\n');
});
