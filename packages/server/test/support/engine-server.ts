/**
 * Test helper for the Android JVM tests (BlockSyncServerTest, 6.3): a real server.
 * Since 7.0 nothing needs unlocking: any number of devices works.
 * Not part of the shipped bundle.
 */
import { createHttpServer } from '../../src/http.js';
import { Service } from '../../src/service.js';

const service = new Service({ dataDir: process.env.BSA_DATA ?? './data' });
const first = await service.initialize('Erstes Gerät');
const server = createHttpServer(service);
await new Promise<void>((resolve) => server.listen(Number(process.env.BSA_PORT ?? '8484'), process.env.BSA_HOST ?? '127.0.0.1', resolve));
if (first) console.log(`FIRST START\n\n  ${first.token}\n`);
process.on('SIGTERM', () => void server.close(() => process.exit(0)));
