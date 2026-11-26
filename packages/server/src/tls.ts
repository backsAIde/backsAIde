import { readFileSync, unwatchFile, watchFile } from 'node:fs';
import { createSecureContext } from 'node:tls';
import type { Server as HttpsServer } from 'node:https';

export interface TlsFiles {
  cert: string;
  key: string;
}

export interface TlsMaterial {
  cert: Buffer;
  key: Buffer;
}

/** Reads certificate and key; throws when they are missing or do not belong together. */
export function loadTls(files: TlsFiles): TlsMaterial {
  const material = { cert: readFileSync(files.cert), key: readFileSync(files.key) };
  createSecureContext(material);
  return material;
}

/**
 * Applies a renewed certificate without a restart (a restart would lock the server until a device reconnects).
 * The files are polled, which also works on every file system. A broken or half-written pair is ignored
 * and the previous certificate stays in use; it is tried again at the next change.
 */
export function watchTls(server: HttpsServer, files: TlsFiles, onError: (message: string) => void, intervalMs = 60_000): () => void {
  let timer: NodeJS.Timeout | undefined;
  const reload = (): void => {
    try {
      server.setSecureContext(loadTls(files));
    } catch (e) {
      onError(`certificate not reloaded: ${e instanceof Error ? e.message : 'unknown error'}`);
    }
  };
  const changed = (): void => {
    clearTimeout(timer);
    timer = setTimeout(reload, 1000);
  };
  const paths = [files.cert, files.key];
  for (const p of paths) watchFile(p, { interval: intervalMs, persistent: false }, changed);
  return () => {
    clearTimeout(timer);
    for (const p of paths) unwatchFile(p, changed);
  };
}
