/**
 * Test helper for the Android pin check: an HTTPS server with the home network certificate made by selftls.ts.
 * Prints "PORT <port> PIN <right pin> OTHER <pin of another key>". Not part of the shipped bundle.
 */
import { readFile, mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureSelfTls } from '../../src/selftls.js';

const t = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-pin-')));
const other = await ensureSelfTls(await mkdtemp(join(tmpdir(), 'bsa-pin-')));
const server = createServer({ cert: await readFile(t.cert), key: await readFile(t.key) }, (q, s) => s.end(`ok ${q.headers.authorization ?? ''}`));
server.listen(0, '127.0.0.1', () => console.log(`PORT ${(server.address() as AddressInfo).port} PIN ${t.pin} OTHER ${other.pin}`));
