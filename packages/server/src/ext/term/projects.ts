import { lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { projectNameOk } from '../../rechner/protocol.js';
import { ExtError } from '../rights.js';

/**
 * 7.6.0: projects are folders directly in the person's work folder (`~/arbeit` on the server, the Rechner-Agent's work
 * folder on the person's computer). Claude starts in a project folder from the first second (not by a `cd` sent
 * afterwards), so it works where it belongs. Used by the unisolated server mode and by the Rechner-Agent; the Linux
 * helper checks the same rules in shell.
 */

/** The project folder, made if missing: never through a link, always inside the work folder. */
export async function projectFolder(work: string, name: string): Promise<string> {
  if (!projectNameOk(name)) throw new ExtError('bad_request', 'bad project');
  await mkdir(work, { recursive: true });
  if ((await lstat(work)).isSymbolicLink()) throw new ExtError('denied', 'work folder is a link');
  const dir = join(work, name);
  const st = await lstat(dir).catch(() => null);
  if (st && !st.isDirectory()) throw new ExtError('denied', 'not a folder');
  if (!st) await mkdir(dir, { mode: 0o700 });
  // A link or junction in place of the folder, or a folder that resolves outside the work folder, is refused.
  if ((await lstat(dir)).isSymbolicLink()) throw new ExtError('denied', 'project is a link');
  const [real, base] = await Promise.all([realpath(dir), realpath(work)]);
  if (!real.startsWith(base + sep)) throw new ExtError('denied', 'outside the work folder');
  return dir;
}

/** The project folders in the work folder (real folders only, valid names, sorted); none when it is not there. */
export async function projectList(work: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(work, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory() && !e.isSymbolicLink() && projectNameOk(e.name)) out.push(e.name);
  }
  return out.sort((a, b) => a.localeCompare(b, 'de')).slice(0, 500);
}
