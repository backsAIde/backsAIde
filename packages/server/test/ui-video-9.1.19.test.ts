import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { UI_ASSETS } from '../src/ui-assets.generated.js';
import { byteRange, uiHandler } from '../src/ui.js';

/** 9.1.19: help videos are served with byte ranges (Safari plays a video only then). */

test('byte ranges', () => {
  assert.deepEqual(byteRange('0', '1', 10), [0, 1]);
  assert.deepEqual(byteRange('5', '', 10), [5, 9]);
  assert.deepEqual(byteRange('', '3', 10), [7, 9]);
  assert.deepEqual(byteRange('8', '99', 10), [8, 9]);
  assert.equal(byteRange('10', '', 10), null);
  assert.equal(byteRange('4', '2', 10), null);
  assert.equal(byteRange('', '', 10), null);
});

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

test('a video answers 206 with the asked part, 416 outside, 200 with accept-ranges without a range', async () => {
  UI_ASSETS['/hilfe/test.mp4'] = { type: 'video/mp4', data: Buffer.from('0123456789').toString('base64') };
  const handle = uiHandler();
  const srv = createServer((req, res) => {
    void handle(req, res, null as never, new URL(req.url ?? '/', 'http://x')).then((done) => { if (!done) { res.writeHead(404); res.end(); } });
  });
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/hilfe/test.mp4`;
  const part = await fetch(base, { headers: { range: 'bytes=2-4' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(await part.text(), '234');
  assert.equal((await fetch(base, { headers: { range: 'bytes=20-' } })).status, 416);
  const all = await fetch(base);
  assert.equal(all.status, 200);
  assert.equal(all.headers.get('accept-ranges'), 'bytes');
  assert.equal(await all.text(), '0123456789');
  delete UI_ASSETS['/hilfe/test.mp4'];
});
