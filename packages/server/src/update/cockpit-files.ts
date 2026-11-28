import { lstat, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * 8.3.0: the system parts of the Agenten-Cockpit (deploy/linux: root helper, launcher, port filter, its services and
 * install-agenten-cockpit.sh) travel inside the signed program. The admin's command `sudo backsaide-systemteile` checks
 * the program's signature on a root-owned copy, lets that copy write these files into an empty root-owned folder and
 * runs `install-agenten-cockpit.sh --update` from there. The server never does this itself (a stolen signing key alone
 * must not give root); it only shows the command when new parts are ready (check "systemteile").
 */

declare const __BSA_COCKPIT_FILES__: Record<string, string> | undefined;
const EMBEDDED: Record<string, string> | null = typeof __BSA_COCKPIT_FILES__ === 'object' && __BSA_COCKPIT_FILES__ ? __BSA_COCKPIT_FILES__ : null;

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

/** `export-cockpit <empty folder>`: writes the embedded files. Exit 0 on success, 2 on bad use, 1 when it fails. */
export async function exportCockpit(argv: string[]): Promise<number> {
  const dir = argv[0];
  if (!dir || argv.length !== 1) {
    console.error('usage: export-cockpit <empty folder>');
    return 2;
  }
  if (!EMBEDDED) {
    console.error('export-cockpit: only in the built program (dist/backsaide-server.cjs)');
    return 1;
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const st = await lstat(dir);
  if (!st.isDirectory() || st.isSymbolicLink() || (await readdir(dir)).length > 0) {
    console.error('export-cockpit: the folder must be new and empty');
    return 1;
  }
  for (const [name, text] of Object.entries(EMBEDDED)) {
    if (!NAME.test(name)) continue;
    await writeFile(join(dir, name), text, { flag: 'wx', mode: 0o600 });
  }
  return 0;
}
