import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * 8.4.0: the edition of the server under test: the one dist/backsaide-server.cjs was built as (dist/build-info.json,
 * written by build-server.mjs from the edition build-ui.mjs compiled in). The surfaces, the face widget and the agent
 * mark exist only in J/A.
 */
const info = JSON.parse(readFileSync(fileURLToPath(new URL('../../../dist/build-info.json', import.meta.url)), 'utf8')) as { edition?: string };
export const EDITION: 'standard' | 'ja' = info.edition === 'ja' ? 'ja' : 'standard';
export const JA = EDITION === 'ja';
