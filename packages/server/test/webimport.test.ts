import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';
import type { WebImportResult } from '../src/webimport.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot() {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-wi-')) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const headers = { authorization: `Bearer ${first.token}`, 'x-device': 'a'.repeat(32), 'x-device-label': 'Test' };
  const post = async (name: string, body: Uint8Array, q = ''): Promise<{ status: number; json: WebImportResult }> => {
    const r = await fetch(`${base}/v2/import?name=${encodeURIComponent(name)}${q}`, { method: 'POST', headers, body: Buffer.from(body) });
    return { status: r.status, json: (await r.json()) as WebImportResult };
  };
  return { service, base, headers, post };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7]);
const enex = `<?xml version="1.0"?><en-export><note><title>Hallo</title><content><![CDATA[<en-note><div>Text <en-media hash="${createHash('md5').update(PNG).digest('hex')}" type="image/png"/></div></en-note>]]></content><resource><data encoding="base64">${Buffer.from(PNG).toString('base64')}</data><mime>image/png</mime><resource-attributes><file-name>b.png</file-name></resource-attributes></resource></note></en-export>`;

test('web import: needs a key, dry run writes nothing, the real run writes notes and attachments and a repeat changes nothing', async () => {
  const { service, base, post } = await boot();
  assert.equal((await fetch(`${base}/v2/import?name=a.md`, { method: 'POST', body: 'x' })).status, 401);
  const dry = await post('Reise.enex', strToU8(enex), '&dry=1');
  assert.equal(dry.status, 200);
  assert.equal(dry.json.ok, true);
  assert.equal(dry.json.notes, 1);
  assert.equal(service.vault.get('Reise/Hallo.md'), null);
  const real = await post('Reise.enex', strToU8(enex));
  assert.equal(real.json.ok, true, JSON.stringify(real.json));
  const note = service.vault.get('Reise/Hallo.md');
  assert.ok(note?.content.includes('bsa:'));
  assert.equal(service.files.list().length, 1);
  const again = await post('Reise.enex', strToU8(enex));
  assert.equal(again.json.summary?.same, 1);
  assert.equal(again.json.summary?.written, 0);
});

test('web import: a ZIP with notes works, bad types and broken files give a clear error without writing', async () => {
  const { service, post } = await boot();
  const zip = zipSync({ 'Vault/a.md': strToU8('# A'), 'Vault/dir/b.md': strToU8('B') });
  const ok = await post('v.zip', zip);
  assert.equal(ok.json.ok, true);
  assert.equal(service.vault.get('a.md')?.content, '# A');
  const bad = await post('v.exe', strToU8('x'));
  assert.equal(bad.json.ok, false);
  assert.match(bad.json.error ?? '', /Erlaubt sind/);
  const broken = await post('kaputt.zip', strToU8('kein zip'));
  assert.equal(broken.json.ok, false);
  const bear = await post('b.bear2bk', zipSync({ 'Application Data/database.sqlite': strToU8('SQLite format 3') }));
  assert.match(bear.json.error ?? '', /SQLite/);
});
