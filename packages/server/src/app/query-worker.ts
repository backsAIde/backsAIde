import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { QueryError, runQuery, type QueryDoc, type QueryOptions } from '@backsaide/core';

/**
 * The worker thread of regular-expression searches (6.5, review 6.4c F2). Since 6.6 (review 6.5c, R65C-11) it keeps a
 * copy of the notes between searches, per vault: every search message brings only what changed since the last one
 * (`put`, `drop`, `evict`) and the ids of the notes the asking person may read; the search runs over exactly those.
 * The main thread decides what is sent and caps the copy's size; it terminates the worker when a search takes too
 * long, and the copy is gone with it. It touches no file.
 */

export interface SearchMessage {
  vault: string;
  /** Notes new or changed since the last message for this vault. */
  put: { id: string; doc: QueryDoc }[];
  /** Notes gone from the vault. */
  drop: string[];
  /** Vaults whose copy is given up (size cap). */
  evict: string[];
  /** The notes the person may read: the search runs over these only. */
  ids: string[];
  q: string;
  opts: QueryOptions;
}

export function startQueryWorker(): void {
  const copies = new Map<string, Map<string, QueryDoc>>();
  parentPort?.on('message', (m: SearchMessage) => {
    try {
      for (const v of m.evict) copies.delete(v);
      let copy = copies.get(m.vault);
      if (!copy) {
        copy = new Map();
        copies.set(m.vault, copy);
      }
      for (const id of m.drop) copy.delete(id);
      for (const x of m.put) copy.set(x.id, x.doc);
      const docs: QueryDoc[] = [];
      for (const id of m.ids) {
        const d = copy.get(id);
        if (d) docs.push(d);
      }
      parentPort?.postMessage({ ok: true, result: runQuery(m.q, docs, m.opts) });
    } catch (e) {
      parentPort?.postMessage({ ok: false, code: e instanceof QueryError ? e.code : 'internal', message: e instanceof Error ? e.message : 'error' });
    }
  });
}

export const isQueryWorker = (): boolean => !isMainThread && (workerData as { bsaQueryWorker?: boolean } | null)?.bsaQueryWorker === true;

if (isQueryWorker()) startQueryWorker();
