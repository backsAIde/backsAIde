import { main } from './cli.js';
import { isQueryWorker } from './app/query-worker.js';
import { isExtWorker } from './ext/sandbox/worker.js';

// The single-file server also is the code of its regex-search worker thread (6.5) and of the extension sandboxes (6.9):
// those threads only answer searches or run one extension.
if (!isQueryWorker() && !isExtWorker()) {
  main(process.argv.slice(2), process.env).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : 'unknown error');
    process.exitCode = 1;
  });
}
