// Bundles the server into ONE JavaScript file that runs with plain "node": dist/backsaide-server.cjs. The server itself needs
// Node 22.13 or newer (node:sqlite, 7.5.0); the bundle still targets node20 so that an older Node gets the clear message of
// the start check (cli.ts) instead of a syntax error, and the MCP bridge keeps running on the Node of Claude Desktop.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { editionOf } from './edition.mjs';
import { legalFileFor } from './public-edition.mjs';

mkdirSync('dist', { recursive: true });
// The sandbox worker of extensions (6.9, review 6.9c) as its own small script, put into the bundle as text: a worker
// that had to parse the whole server file needed more heap than a sandbox may use.
const worker = await build({
  entryPoints: ['packages/server/src/ext/sandbox/worker.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  minify: true,
  legalComments: 'inline',
  write: false,
  logOverride: { 'empty-import-meta': 'silent' },
});
const workerCode = worker.outputFiles[0]?.text ?? '';
if (!workerCode.includes('bsaExtWorker')) throw new Error('sandbox worker bundle looks wrong');
// 8.3.0: the cockpit system parts (deploy/linux) inside the signed program, for the admin command backsaide-systemteile.
const cockpitFiles = Object.fromEntries(readdirSync('deploy/linux').filter((n) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n)).map((n) => [n, readFileSync('deploy/linux/' + n, 'utf8').replace(/\r\n/g, '\n')]));
if (!cockpitFiles['install-agenten-cockpit.sh'] || !cockpitFiles['backsaide-term']) throw new Error('deploy/linux looks wrong');
await build({
  define: { __BSA_EXT_WORKER__: JSON.stringify(workerCode), __BSA_COCKPIT_FILES__: JSON.stringify(cockpitFiles) },
  entryPoints: ['packages/server/src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  minify: true,
  legalComments: 'inline',
  outfile: 'dist/backsaide-server.cjs',
  // query.ts names its worker by import.meta.url only outside the bundle (in the bundle the file itself is the worker).
  logOverride: { 'empty-import-meta': 'silent' },
});
for (const f of ['LICENSE.txt', 'NOTICE', 'LIZENZEN.md', 'DATENSCHUTZ.md', 'IMPRESSUM.md']) writeFileSync('dist/' + f, legalFileFor(f, editionOf()));
// Security review 7.4.5: which version this bundle is (the one compiled into it) and its hash, so the installer script
// signs only exactly this build under exactly this version.
const generated = readFileSync('packages/server/src/version.generated.ts', 'utf8');
const built = /export const VERSION = "([^"]+)";/.exec(generated)?.[1];
// 8.4.0: the edition compiled into it (build-ui.mjs from BACKSAIDE_EDITION), so packages and signature name the same one.
const edition = /export const EDITION: [^=]+= "(standard|ja)";/.exec(generated)?.[1] ?? 'standard';
if (!built) throw new Error('packages/server/src/version.generated.ts names no version (npm run build:ui)');
const sha256 = createHash('sha256').update(readFileSync('dist/backsaide-server.cjs')).digest('hex');
writeFileSync('dist/build-info.json', `${JSON.stringify({ version: built, edition, sha256 }, null, 1)}\n`);
console.log(`Server bundle: dist/backsaide-server.cjs (edition ${edition})`);
