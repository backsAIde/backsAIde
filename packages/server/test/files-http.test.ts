import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../src/http.js';
import { Service } from '../src/service.js';
import { mcpHandler } from '../src/mcp.js';

const D1 = 'a'.repeat(32);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('picture bytes')]);
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function boot(files?: { maxFileBytes?: number; maxTotalBytes?: number }) {
  const dataDir = await mkdtemp(join(tmpdir(), 'bsa-fh-'));
  const service = new Service({ dataDir, ...(files ? { files } : {}) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const srv = createHttpServer(service, mcpHandler(service));
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const call = (method: string, path: string, body?: Buffer, extra: Record<string, string> = {}, auth = true) =>
    fetch(base + path, { method, headers: { ...(auth ? { authorization: `Bearer ${first.token}` } : {}), 'x-device': D1, ...extra }, ...(body ? { body: new Uint8Array(body) } : {}) });
  // 6.4: uploads go over v3 into the personal vault (PUT /v2/files answers 410 for old apps); reading stays on v2.
  const vault = ((await (await call('GET', '/v3/vaults')).json()) as { vaults: { id: string; kind: string }[] }).vaults.find((v) => v.kind === 'personal')!.id;
  const upload = (hash: string, body: Buffer, extra: Record<string, string> = {}, auth = true) => call('PUT', `/v3/vaults/${vault}/files/${hash}`, body, extra, auth);
  return { call, upload, base, token: first.token };
}

test('upload under its own hash, download with safe headers', async () => {
  const { call, upload } = await boot();
  const put = await upload(sha(PNG), PNG, { 'x-file-name': encodeURIComponent('Urlaub Köln.png') });
  assert.equal(put.status, 200);
  const meta = ((await put.json()) as { file: { hash: string; name: string; inline: boolean } }).file;
  assert.equal(meta.hash, sha(PNG));
  assert.equal(meta.name, 'Urlaub Köln.png');
  assert.equal(meta.inline, true);
  // The old app's upload route answers 410 since 6.4.
  const old = await call('PUT', `/v2/files/${sha(PNG)}`, PNG, { 'x-file-name': 'b.png' });
  assert.equal(old.status, 410);
  assert.equal(((await old.json()) as { error: string }).error, 'app_update_required');

  const get = await call('GET', `/v2/files/${sha(PNG)}`);
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('content-type'), 'image/png');
  assert.equal(get.headers.get('content-disposition'), 'inline');
  assert.equal(get.headers.get('x-content-type-options'), 'nosniff');
  assert.match(get.headers.get('content-security-policy') ?? '', /sandbox/);
  assert.equal(get.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await get.arrayBuffer()), PNG);
});

test('anything that is not a real picture is a download, even when named .png', async () => {
  const { call, upload } = await boot();
  const html = Buffer.from('<html><script>alert(1)</script></html>');
  await upload(sha(html), html, { 'x-file-name': encodeURIComponent('Bild "x".png') });
  const get = await call('GET', `/v2/files/${sha(html)}`);
  assert.equal(get.headers.get('content-type'), 'application/octet-stream');
  assert.match(get.headers.get('content-disposition') ?? '', /^attachment; filename="Bild _x_\.png"; filename\*=UTF-8''/);
  assert.equal(get.headers.get('x-content-type-options'), 'nosniff');
});

test('a wrong hash, a malformed hash, too big and unknown files are refused', async () => {
  const { call, upload } = await boot({ maxFileBytes: 200 });
  assert.equal((await upload('0'.repeat(64), PNG)).status, 400);
  // 6.4: v3 routes only 64 hex digits, so a malformed hash finds no upload route at all.
  assert.equal((await upload('nothex', PNG)).status, 404);
  assert.equal((await call('GET', '/v2/files/..%2F..%2Fetc%2Fpasswd')).status, 400);
  const big = Buffer.alloc(500, 7);
  const r = await upload(sha(big), big);
  assert.equal(r.status, 413);
  assert.equal((await call('GET', `/v2/files/${'1'.repeat(64)}`)).status, 404);
});

test('a full store answers 507 and keeps what it has', async () => {
  const { call, upload } = await boot({ maxTotalBytes: PNG.length + 5 });
  assert.equal((await upload(sha(PNG), PNG)).status, 200);
  const other = Buffer.concat([PNG, Buffer.from('more')]);
  assert.equal((await upload(sha(other), other)).status, 507);
  assert.equal((await call('GET', `/v2/files/${sha(PNG)}`)).status, 200);
});

test('without a key nothing can be read or stored, the list shows what is there', async () => {
  const { call, upload } = await boot();
  assert.equal((await upload(sha(PNG), PNG, {}, false)).status, 401);
  await upload(sha(PNG), PNG, { 'x-file-name': 'a.png' });
  assert.equal((await call('GET', `/v2/files/${sha(PNG)}`, undefined, {}, false)).status, 401);
  assert.equal((await call('GET', '/v2/files', undefined, {}, false)).status, 401);
  const list = (await (await call('GET', '/v2/files')).json()) as { files: { hash: string }[]; usedBytes: number; maxFileBytes: number };
  assert.deepEqual(list.files.map((f) => f.hash), [sha(PNG)]);
  assert.equal(list.usedBytes, PNG.length);
  assert.ok(list.maxFileBytes > 0);
});

test('the browser can load a picture with its session cookie alone', async () => {
  const { upload, base, token } = await boot();
  await upload(sha(PNG), PNG, { 'x-file-name': 'a.png' });
  const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
  assert.equal(login.status, 200);
  const cookie = (login.headers.getSetCookie() ?? []).map((c) => c.split(';')[0]).join('; ');
  const img = await fetch(`${base}/v2/files/${sha(PNG)}`, { headers: { cookie } });
  assert.equal(img.status, 200);
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);
  assert.equal((await fetch(`${base}/v2/files/${sha(PNG)}`)).status, 401);
});

test('Claude can list attachments and see a picture, other files stay hidden', async () => {
  const { upload, base, token } = await boot();
  const html = Buffer.from('<html>not a picture</html>');
  await upload(sha(PNG), PNG, { 'x-file-name': 'Skizze.png' });
  await upload(sha(html), html, { 'x-file-name': 'Seite.html' });
  const rpc = async (method: string, params: unknown) =>
    (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()) as { result: { content: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean } };
  const names = ((await rpc('tools/list', {})) as unknown as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
  assert.ok(names.includes('list_attachments') && names.includes('read_attachment'));
  const list = (await rpc('tools/call', { name: 'list_attachments', arguments: {} })).result.content[0]?.text ?? '';
  assert.ok(list.includes(`Skizze.png`) && list.includes(`bsa:${sha(PNG)}`) && list.includes('Seite.html'));
  const img = (await rpc('tools/call', { name: 'read_attachment', arguments: { hash: `bsa:${sha(PNG)}` } })).result.content;
  assert.equal(img[1]?.type, 'image');
  assert.equal(img[1]?.mimeType, 'image/png');
  assert.deepEqual(Buffer.from(img[1]?.data ?? '', 'base64'), PNG);
  const other = (await rpc('tools/call', { name: 'read_attachment', arguments: { hash: sha(html) } })).result.content;
  assert.equal(other.length, 1);
  assert.match(other[0]?.text ?? '', /not a picture/);
  assert.equal((await rpc('tools/call', { name: 'read_attachment', arguments: { hash: '9'.repeat(64) } })).result.isError, true);
});
