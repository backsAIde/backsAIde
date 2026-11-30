import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadHandler } from '../src/download.js';
import { EDITION } from '../src/edition.js';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

const APK_BYTES = Buffer.from('PK-fake-apk-bytes');
const ASSET = { version: '9.9.9', data: APK_BYTES.toString('base64') };

async function boot(apk: typeof ASSET | null = ASSET) {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-d-')) });
  await service.initialize('Test');
  const srv = createHttpServer(service, downloadHandler(apk));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
}

test('the page is public, shows the version and the checksum, and holds no notes', async () => {
  const base = await boot();
  const r = await fetch(`${base}/download`);
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.ok(html.includes('9.9.9'));
  assert.ok(html.includes(createHash('sha256').update(APK_BYTES).digest('hex')));
  assert.ok(!html.includes('<script'));
  // AGPL § 6/§ 13: the page that hands out the app names the licence and the source code of this server version.
  assert.ok(html.includes('AGPL-3.0-or-later') && html.includes('/legal/bedingungen'));
  assert.match(html, /href="https:\/\/github\.com\/backsAIde\/backsAIde\/tree\/v\d+\.\d+\.\d+"/);
  assert.ok((r.headers.get('content-security-policy') ?? '').includes("default-src 'none'"));
});

test('the apk is served byte for byte as a download', async () => {
  const base = await boot();
  const r = await fetch(`${base}/download/backsaide.apk`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/vnd.android.package-archive');
  assert.ok((r.headers.get('content-disposition') ?? '').includes(`backsAIde-9.9.9${EDITION === 'ja' ? '-JA' : ''}.apk`));
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), APK_BYTES);
});

test('without an embedded app the apk is 404 and the page says so', async () => {
  const base = await boot(null);
  assert.equal((await fetch(`${base}/download/backsaide.apk`)).status, 404);
  assert.ok((await (await fetch(`${base}/download`)).text()).includes('keine Android-App'));
});

test('only GET and HEAD, other paths are not taken over', async () => {
  const base = await boot();
  assert.equal((await fetch(`${base}/download`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/download/anderes`)).status, 404);
});

test('too many requests from one address are refused', async () => {
  const base = await boot();
  let last = 200;
  for (let i = 0; i < 70; i++) last = (await fetch(`${base}/download`)).status;
  assert.equal(last, 429);
});
