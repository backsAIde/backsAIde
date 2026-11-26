import { open } from 'node:fs/promises';

/**
 * Writes that survive a power cut (review 6.1, IR-8): the data is flushed to the disk (fsync) before the caller goes on,
 * and the folder entry too, so a later rename or a recorded key change never points at a file the disk does not hold
 * yet. Used for the change of a vault key and for keyrings.
 */
export async function writeDurable(path: string, data: Buffer | Uint8Array, mode = 0o600): Promise<void> {
  const fh = await open(path, 'w', mode);
  try {
    await fh.writeFile(data);
    await fh.sync();
  } finally {
    await fh.close();
  }
}

/** Flushes a folder's entries (new and renamed files). Not possible on every system (Windows): then it is skipped. */
export async function syncDir(dir: string): Promise<void> {
  let fh;
  try {
    fh = await open(dir, 'r');
    await fh.sync();
  } catch {
    // Folders cannot be opened for syncing on Windows; NTFS journals the entries itself.
  } finally {
    await fh?.close().catch(() => undefined);
  }
}
