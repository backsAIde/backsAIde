import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { boot } from './support/collab-boot.js';

/**
 * Independent review of 6.2: a WebSocket upgrade with a request target that `new URL` cannot parse must not take the
 * server down. Kept in its own file: when it fails, the uncaught exception ends this test process.
 */

test('R6.2-7: a malformed upgrade URL from anybody (no sign-in) does not crash the server', async () => {
  const b = await boot();
  try {
    await new Promise<void>((resolve) => {
      const c = net.connect(b.port, '127.0.0.1', () => {
        c.write('GET http://[ HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n');
      });
      c.on('error', () => resolve());
      c.on('close', () => resolve());
      setTimeout(() => {
        c.destroy();
        resolve();
      }, 500);
    });
    const r = await fetch(`${b.base}/v2/health`);
    assert.ok(r.status > 0, 'server still answers');
  } finally {
    await b.close();
  }
});
