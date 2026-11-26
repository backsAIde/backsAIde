import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startServer } from './harness.js';

/** Starts the built server once for all tests and removes it afterwards. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const { state, proc } = await startServer();
  await writeFile(join(import.meta.dirname, '.state.json'), JSON.stringify(state));
  return async () => {
    proc.kill();
  };
}
