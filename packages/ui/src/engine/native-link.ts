import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { deletedNotes, inApp, nativeStore, nativeSync } from '../native.js';
import { CollabSession, collabUrl, frame, webSocketConnect, type CollabHooks, type Connect, type DocStore, type SavedDoc } from './collab.js';

/**
 * The live document in the Android app (6.3). The page holds no key, so it cannot open the WebSocket; instead it syncs
 * in short HTTP rounds that the native side sends (`nativeSync`, route POST /v3/vaults/<v>/notes/<id>/sync): every
 * round carries the document's state vector (sync step 1), the answers to the server's step 1, and the outbox of own
 * changes the native side keeps; the answer brings the hello, the missing changes and the presence of the others. The
 * app's own presence is not sent (the others do not see the app's cursor; it can be switched off anyway).
 *
 * The document is kept in the app's encrypted store (`y:<vault>:<note>`), with the state vector for the background sync
 * (`s1:`) and the epoch (`ep:`); own changes wait in the list `out:` until a round took them, changes the background
 * sync brought wait in `in:`.
 */

/** Pause between rounds while a note is open (a change goes after `SOON_MS`). */
export const POLL_MS = 2000;
const SOON_MS = 300;

const b64 = (u: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
};
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** HTTP status of a round to the close code the session understands. */
function closeCode(status: number, body: string): number {
  try {
    const b = JSON.parse(body) as { close?: unknown };
    if (typeof b.close === 'number') return b.close;
  } catch {
    /* not JSON */
  }
  if (status === 401) return 4401;
  if (status === 402) return 4402;
  if (status === 403) return 4403;
  if (status === 404) return 4404;
  if (status === 413) return 4413;
  if (status === 429) return 4429;
  return 1006;
}

export function pollConnect(vault: string, note: string): Connect {
  return (hooks, session) => {
    let stopped = false;
    let busy = false;
    let opened = false;
    let timer: number | null = null;
    const queued: Uint8Array[] = [];
    const schedule = (ms: number): void => {
      if (stopped) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => void round(), ms);
    };
    const round = async (): Promise<void> => {
      if (stopped) return;
      if (busy) return schedule(SOON_MS);
      busy = true;
      timer = null;
      const sent = queued.splice(0);
      const frames = [frame(0, (e) => syncProtocol.writeSyncStep1(e, session.doc)), ...sent].map(b64);
      const r = await nativeSync(vault, note, session.epoch, frames);
      busy = false;
      if (stopped) return;
      if (r.status === 200 || r.status === 409) {
        if (!opened) {
          opened = true;
          hooks.open();
        }
        let m: unknown = [];
        try {
          m = (JSON.parse(r.body) as { m?: unknown }).m;
        } catch {
          m = [];
        }
        // Changes first, presence last: a cursor of someone else may point at a change that comes in the same round.
        const got = Array.isArray(m) ? m.filter((f): f is string => typeof f === 'string').map(unb64) : [];
        for (const f of got) if (f[0] !== 1) hooks.message(f);
        for (const f of got) if (f[0] === 1) hooks.message(f);
        schedule(r.status === 200 && queued.length > 0 ? SOON_MS : document.visibilityState === 'hidden' ? POLL_MS * 5 : POLL_MS);
        return;
      }
      stopped = true;
      hooks.close(closeCode(r.status, r.body));
    };
    schedule(0);
    return {
      // The app sends no presence of its own.
      send: (m) => {
        if (m[0] === 1) return;
        queued.push(m);
        schedule(SOON_MS);
      },
      close: () => {
        stopped = true;
        if (timer !== null) window.clearTimeout(timer);
      },
      poke: () => schedule(SOON_MS),
    };
  };
}

/** Notes whose document an open session of this page uses now (a client id is never used by two documents at once). */
const open = new Set<string>();

export function appDocStore(vault: string, note: string, path = ''): DocStore | undefined {
  const k = `${vault}:${note}`;
  if (open.has(k)) return undefined;
  open.add(k);
  let cleared = false;
  // The person deleted the note in this run: nothing of it is written again (6.4, offline delete).
  const gone = (): boolean => deletedNotes.has(k);
  return {
    async load(): Promise<SavedDoc | null> {
      const raw = await nativeStore.get(`y:${k}`);
      const inbox: Uint8Array[] = [];
      for (const entry of await nativeStore.list(`in:${k}`)) {
        try {
          const m = (JSON.parse(entry) as { m?: unknown }).m;
          if (Array.isArray(m)) for (const f of m) if (typeof f === 'string') inbox.push(unb64(f));
        } catch {
          /* skip a damaged entry */
        }
      }
      const outbox = (await nativeStore.list(`out:${k}`)).map(unb64);
      if (!raw) {
        // Without a state the outbox and inbox cannot be placed (never happens: both are written after a state).
        return null;
      }
      const o = JSON.parse(raw) as { v?: unknown; cid?: unknown; epoch?: unknown; role?: unknown; state?: unknown };
      if (typeof o.cid !== 'number' || typeof o.state !== 'string') return null;
      await nativeStore.clear(`in:${k}`);
      return { cid: o.cid, reuse: o.v === 2, epoch: typeof o.epoch === 'string' ? o.epoch : null, role: o.role === 'editor' || o.role === 'reader' ? o.role : null, state: unb64(o.state), inbox, outbox };
    },
    save(d): void {
      if ((cleared && d.epoch === null) || gone()) return;
      cleared = false;
      // v 2 (6.4): stored before its changes enter the outbox, so the client id may be used again. The path lets the
      // page save the text as a copy when the note is no longer visible.
      void nativeStore.put(`y:${k}`, JSON.stringify({ v: 2, cid: d.cid, epoch: d.epoch, role: d.role, state: b64(d.state), ...(path ? { path } : {}) }));
      void nativeStore.put(`s1:${k}`, b64(d.step1));
      if (d.epoch) void nativeStore.put(`ep:${k}`, d.epoch);
    },
    queue(f): void {
      if (gone()) return;
      void nativeStore.append(`out:${k}`, b64(f));
    },
    compact(f): void {
      if (gone()) return;
      // Clearing takes the native sync lock, so no round sends the old items in between; the new one holds all of them.
      void nativeStore.clear(`out:${k}`);
      void nativeStore.append(`out:${k}`, b64(f));
    },
    async pending(): Promise<boolean> {
      return (await nativeStore.list(`out:${k}`)).length > 0;
    },
    unpark(): void {
      void nativeStore.del(`park:${k}`);
    },
    clear(): void {
      cleared = true;
      // The outbox first (in this order on the native side): never old changes without their epoch.
      for (const list of [`out:${k}`, `in:${k}`]) void nativeStore.clear(list);
      for (const key of [`y:${k}`, `s1:${k}`, `ep:${k}`, `park:${k}`]) void nativeStore.del(key);
    },
  };
}

/**
 * The text of a note as the app keeps it (state, then inbox and outbox), with the path it was last opened under, or
 * null without a stored document. For saving kept changes of a note that is no longer visible as a copy (6.4).
 */
export async function storedDoc(vault: string, note: string): Promise<{ text: string; path: string | null } | null> {
  const raw = await nativeStore.get(`y:${vault}:${note}`);
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { state?: unknown; path?: unknown };
    if (typeof o.state !== 'string') return null;
    const doc = new Y.Doc();
    Y.applyUpdate(doc, unb64(o.state));
    const frames = [...(await nativeStore.list(`out:${vault}:${note}`)).map(unb64)];
    for (const f of frames) {
      const dec = decoding.createDecoder(f);
      if (decoding.readVarUint(dec) === 0) syncProtocol.readSyncMessage(dec, encoding.createEncoder(), doc, null);
    }
    const text = doc.getText('body').toString();
    doc.destroy();
    return { text, path: typeof o.path === 'string' && o.path.endsWith('.md') ? o.path : null };
  } catch {
    return null;
  }
}

/** Releases the note for another session (called when its session ends). */
export function releaseDoc(vault: string, note: string): void {
  open.delete(`${vault}:${note}`);
}

/** The live session of a note: WebSocket in the browser, HTTP rounds with the encrypted store in the app. */
export function liveSession(vault: string, note: string, hooks: CollabHooks, path = '', textOf?: (doc: Y.Doc) => string): CollabSession {
  if (!inApp()) return new CollabSession(webSocketConnect(collabUrl(vault, note)), hooks, undefined, textOf);
  const store = appDocStore(vault, note, path);
  const s = new CollabSession(pollConnect(vault, note), hooks, store, textOf);
  if (store) {
    const destroy = s.destroy.bind(s);
    s.destroy = () => {
      destroy();
      releaseDoc(vault, note);
    };
  }
  return s;
}
