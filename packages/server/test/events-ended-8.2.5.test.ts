import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { events } from '../src/api/rest/v2.js';
import type { Call } from '../src/api/rest/router.js';
import type { Service } from '../src/service.js';

/**
 * 8.2.5: the event stream of a vault ended (the person lost the chat), and in the same moment the Vorgänge changed and a
 * chat message came. A write after the end used to throw ERR_STREAM_WRITE_AFTER_END unhandled and stop the server.
 */
test('8.2.5: writes to an ended event stream do not stop the server', async () => {
  let vorgaenge: ((userId: string) => void) | null = null;
  let stream: { send: (event: string, data: string) => void; end: () => void } | null = null;
  const service = {
    vaults: { store: () => ({ revision: 0, onCommit: () => () => undefined }) },
    notes: { visibleRevision: () => 0, visible: () => true },
    chat: {
      allowed: () => true,
      attach: (st: typeof stream) => {
        stream = st;
        return () => undefined;
      },
    },
    onVorgaenge: (fn: (userId: string) => void) => {
      vorgaenge = fn;
      return () => undefined;
    },
    webSession: () => null,
    tokens: () => [],
  } as unknown as Service;
  const principal = { userId: 'u1', keyId: 'k1', claude: false };
  const errors: unknown[] = [];
  const onUncaught = (e: unknown): void => void errors.push(e);
  process.on('uncaughtException', onUncaught);
  const srv = createServer((req, res) => {
    events({ req, res, service, principal, session: { tokenId: 'k1' } } as unknown as Call, 'v1', true);
    // The stream ends, and before 'close' arrives the Vorgänge change and a chat message comes.
    stream?.end();
    vorgaenge?.('u1');
    stream?.send('chat', '{}');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/`);
    const text = await res.text();
    assert.match(text, /^data: \{"rev":0\}\n\n$/);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(errors, []);
  } finally {
    process.off('uncaughtException', onUncaught);
    srv.closeAllConnections();
    await new Promise((r) => srv.close(r));
  }
});
