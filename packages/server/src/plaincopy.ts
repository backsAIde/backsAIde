import { readFile, rm, writeFile } from 'node:fs/promises';

/**
 * 8.3.1: copies a file by reading and writing. fs.copyFile hands the owner over (fchown), which the hardened service on
 * Pi and Linux forbids (SystemCallFilter=~@privileged): the process was killed on the spot (SIGSYS). The copy belongs to
 * the server's own user with `mode`.
 */
export async function plainCopy(from: string, to: string, mode = 0o600): Promise<void> {
  await rm(to, { force: true });
  await writeFile(to, await readFile(from), { mode });
}
