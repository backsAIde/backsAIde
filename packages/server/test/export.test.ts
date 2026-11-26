import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { createHttpServer } from '../src/http.js';
import { attachmentNames, rewriteLinks, safeNotePath } from '../src/export.js';
import { Service } from '../src/service.js';

const D1 = 'a'.repeat(32);
const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

const H1 = '1'.repeat(64);
const H2 = '2'.repeat(64);

test('attachment names are safe and unique', () => {
  const n = attachmentNames([
    { hash: H1, name: 'Bild.png' },
    { hash: H2, name: 'bild.png' },
    { hash: '3'.repeat(64), name: 'a/b:c?.pdf' },
    { hash: '4'.repeat(64), name: '' },
  ]);
  assert.equal(n.get(H1), 'Bild.png');
  assert.equal(n.get(H2), 'bild-22222222.png');
  assert.equal(n.get('3'.repeat(64)), 'a_b_c_.pdf');
  assert.equal(n.get('4'.repeat(64)), 'Datei');
});

test('links to attachments become relative paths, unknown ones stay', () => {
  const names = new Map([[H1, 'Bild 1.png']]);
  assert.equal(rewriteLinks('a.md', `![x](bsa:${H1})`, names), '![x](<Anhänge/Bild 1.png>)');
  assert.equal(rewriteLinks('Ordner/Unter/b.md', `Siehe [Plan](bsa:${H1}).`, names), 'Siehe [Plan](<../../Anhänge/Bild 1.png>).');
  assert.equal(rewriteLinks('a.md', `![x](bsa:${H2})`, names), `![x](bsa:${H2})`);
});

test('the hand-over file holds every note in its folder, the attachments and a read-me', async () => {
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-ex-')) });
  const first = await service.initialize('Test');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const h = { authorization: `Bearer ${first.token}`, 'x-device': D1 };
  const pic = Buffer.from('not really a picture');
  const hash = createHash('sha256').update(pic).digest('hex');
  // 6.4: the file and the notes are written over v3 into the personal vault (v2 writes answer 410); the export stays v2.
  const vaults = ((await (await fetch(`${base}/v3/vaults`, { headers: h })).json()) as { vaults: { id: string; kind: string }[] }).vaults;
  const v = vaults.find((x) => x.kind === 'personal')!.id;
  assert.equal((await fetch(`${base}/v3/vaults/${v}/files/${hash}`, { method: 'PUT', headers: { ...h, 'x-file-name': encodeURIComponent('Foto.jpg') }, body: pic })).status, 200);
  const put = (p: string, content: string) => fetch(`${base}/v3/vaults/${v}/notes`, { method: 'PUT', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ path: p, content, baseRev: null }) });
  assert.equal((await put('Start.md', '# Start\n[[Küche/Rezept]]')).status, 200);
  assert.equal((await put('Küche/Rezept.md', `# Rezept\n![Foto](bsa:${hash})`)).status, 200);
  const r = await fetch(`${base}/v2/export`, { headers: h });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition') ?? '', /backsAIde-Uebergabe-\d{4}-\d{2}-\d{2}\.zip/);
  const files = unzipSync(new Uint8Array(await r.arrayBuffer()));
  assert.deepEqual(Object.keys(files).sort(), ['Anhänge/Foto.jpg', 'Küche/Rezept.md', 'LIES-MICH.txt', 'Start.md']);
  assert.equal(strFromU8(files['Start.md']!), '# Start\n[[Küche/Rezept]]');
  assert.equal(strFromU8(files['Küche/Rezept.md']!), '# Rezept\n![Foto](<../Anhänge/Foto.jpg>)');
  assert.equal(Buffer.from(files['Anhänge/Foto.jpg']!).toString(), 'not really a picture');
  assert.match(strFromU8(files['LIES-MICH.txt']!), /Notizen: 2, Anhänge: 1/);
  // Without a key there is nothing, and a Claude key gets no export either.
  assert.equal((await fetch(`${base}/v2/export`)).status, 401);
  const claude = (await (await fetch(`${base}/v2/tokens`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Claude', mcp: true }) })).json()) as { token: string };
  assert.equal((await fetch(`${base}/v2/export`, { headers: { authorization: `Bearer ${claude.token}` } })).status, 403);
});

test('note paths in the ZIP are safe on Windows and never clash with the names of the export', () => {
  const taken = new Set<string>(['lies-mich.txt']);
  assert.equal(safeNotePath('Ordner/Frage?.md', taken), 'Ordner/Frage_.md');
  assert.equal(safeNotePath('a:b|c.md', taken), 'a_b_c.md');
  assert.equal(safeNotePath('LIES-MICH.txt', taken), 'LIES-MICH.txt.md');
  assert.equal(safeNotePath('Anhänge/x.md', taken), 'Notizen/Anhänge/x.md');
  assert.equal(safeNotePath('ordner/frage?.md', taken), 'ordner/frage_ (2).md');
});
