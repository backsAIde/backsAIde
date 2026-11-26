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

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('bild')]);

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-iv-')) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const env = { BACKSAIDE_URL: url, BACKSAIDE_TOKEN: first.token } as NodeJS.ProcessEnv;
  return { service, env };
}

async function vault(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-src-'));
  await mkdir(join(dir, '.obsidian'));
  await mkdir(join(dir, 'Ordner'));
  await writeFile(join(dir, '.obsidian', 'app.json'), '{}');
  await writeFile(join(dir, 'Start.md'), '# Start\n\nBild ![[foto.png]] und [[Ordner/Zwei]]\n');
  await writeFile(join(dir, 'Ordner', 'Zwei.md'), 'Zwei\n');
  await writeFile(join(dir, 'foto.png'), PNG);
  return dir;
}

test('import-vault: dry run writes nothing', async () => {
  const { service, env } = await boot();
  const lines: string[] = [];
  const code = await importVault([await vault(), '--dry-run'], env, (s) => lines.push(s));
  assert.equal(code, 0);
  assert.match(lines.join('\n'), /Quelldateien: 4 = übernommen 2 \+ umgewandelt 1 \+ übersprungen 1/);
  assert.equal(service.vault.list().length, 0);
});

test('import-vault: notes and pictures arrive, second run is harmless, a different note is never overwritten', async () => {
  const { service, env } = await boot();
  const src = await vault();
  const log: string[] = [];
  assert.equal(await importVault([src], env, (s) => log.push(s)), 0);
  assert.equal(service.vault.get('Ordner/Zwei.md')?.content, 'Zwei\n');
  const start = service.vault.get('Start.md')?.content ?? '';
  assert.match(start, /^# Start\n\nBild !\[foto\.png\]\(bsa:[0-9a-f]{64}\) und \[\[Ordner\/Zwei\]\]\n$/);
  const hash = /bsa:([0-9a-f]{64})/.exec(start)?.[1] ?? '';
  assert.deepEqual((await service.files.get(hash))?.data, PNG);
  assert.match(log.join('\n'), /Gegenprobe: alle Notizen/);

  const again: string[] = [];
  assert.equal(await importVault([src], env, (s) => again.push(s)), 0);
  assert.match(again.join('\n'), /2 schon gleich vorhanden/);
  assert.equal(service.vault.list().length, 2);

  await writeFile(join(src, 'Ordner', 'Zwei.md'), 'Zwei, geändert\n');
  const third: string[] = [];
  assert.equal(await importVault([src], env, (s) => third.push(s)), 0);
  assert.equal(service.vault.get('Ordner/Zwei.md')?.content, 'Zwei\n');
  assert.equal(service.vault.get('Ordner/Zwei (Import).md')?.content, 'Zwei, geändert\n');
});

test('import-vault: wrong key and missing settings stop before anything is written', async () => {
  const { service, env } = await boot();
  const src = await vault();
  assert.equal(await importVault([src], { ...env, BACKSAIDE_TOKEN: 'falsch' }, () => undefined), 1);
  assert.equal(await importVault([src], {}, () => undefined), 2);
  assert.equal(service.vault.list().length, 0);
});
