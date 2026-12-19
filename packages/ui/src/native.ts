/**
 * The message channel to the Android app's native side (6.3).
 *
 * The app injects one object, `bsaBridge`, with `WebViewCompat.addWebMessageListener`: only into frames whose origin is
 * the app's own (`https://appassets.androidplatform.net`), and its Java side answers only messages from the main frame.
 * An iframe (an embed now, extensions or a terminal later) gets no such object and is not answered. Before 6.3 the app
 * used `addJavascriptInterface`, which every frame of the page could reach.
 *
 * The page never holds the device key or the device secret: requests to the server go through this channel and the
 * native side adds them. Everything is asynchronous; a message is a JSON text `{ id, op, ... }`, the answer carries the
 * same `id`. Messages without `id` from the native side are events (`changed`: the background sync brought something).
 */

interface BridgeObject {
  postMessage(message: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

declare global {
  interface Window {
    bsaBridge?: BridgeObject;
  }
}

export type NativeReply = Record<string, unknown>;

const waiting = new Map<number, (r: NativeReply) => void>();
const listeners = new Set<(event: string) => void>();
let nextId = 1;
let bound: BridgeObject | null = null;

const bridge = (): BridgeObject | undefined => (typeof window === 'undefined' ? undefined : window.bsaBridge);

/** True inside the Android app. */
export const inApp = (): boolean => bridge() !== undefined;

function bind(b: BridgeObject): void {
  if (bound === b) return;
  bound = b;
  b.onmessage = (event) => {
    let r: NativeReply;
    try {
      r = JSON.parse(String(event.data)) as NativeReply;
    } catch {
      return;
    }
    if (typeof r.id === 'number') {
      waiting.get(r.id)?.(r);
      waiting.delete(r.id);
    } else if (typeof r.event === 'string') for (const l of listeners) l(r.event);
  };
}

/** One call to the native side. Rejects only when there is no bridge (a normal browser). */
export function nativeCall(op: string, args: Record<string, unknown> = {}): Promise<NativeReply> {
  const b = bridge();
  if (!b) return Promise.reject(new Error('no native bridge'));
  bind(b);
  return new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    b.postMessage(JSON.stringify({ ...args, id, op }));
  });
}

/** Events from the native side; returns the unsubscribe function. */
export function onNativeEvent(f: (event: string) => void): () => void {
  const b = bridge();
  if (b) bind(b);
  listeners.add(f);
  return () => listeners.delete(f);
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' ? v : d);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A request to the server, sent by the native side with the device key (only /v2/ and /v3/ paths). */
export async function nativeRequest(method: string, path: string, body: string): Promise<{ status: number; body: string }> {
  const r = await nativeCall('request', { method, path, body });
  return { status: num(r.status, 599), body: text(r.body) };
}

/** Status of the background sync and the lock, for the status line. */
export interface NativeStatus {
  configured?: boolean;
  online?: boolean;
  pending?: number;
  error?: string;
  lock?: boolean;
  lockPossible?: boolean;
  /** The key was refused: the background sync stopped (6.4, review 6.3b L1). */
  revoked?: boolean;
  /** 9.0.0: the phone is in night mode ("Automatisch" follows it, theme.ts). */
  night?: boolean;
}

/** The encrypted store of the app (Android Keystore key): opaque entries and lists, never browser storage. */
export const nativeStore = {
  async get(key: string): Promise<string | null> {
    const r = await nativeCall('get', { key });
    return typeof r.value === 'string' ? r.value : null;
  },
  async put(key: string, value: string): Promise<void> {
    await nativeCall('put', { key, value });
  },
  async del(key: string): Promise<void> {
    await nativeCall('del', { key });
  },
  async append(list: string, value: string): Promise<void> {
    await nativeCall('append', { list, value });
  },
  async list(list: string): Promise<string[]> {
    const r = await nativeCall('list', { list });
    return Array.isArray(r.items) ? r.items.filter((x): x is string => typeof x === 'string') : [];
  },
  async clear(list: string): Promise<void> {
    await nativeCall('clear', { list });
  },
};

/**
 * One live round of a note (POST /v3/vaults/<v>/notes/<id>/sync): the native side adds the note's outbox (changes not
 * yet on the server, see `nativeStore.append('out:…')`), sends, and drops the outbox entries it sent once the server
 * took them. The frames are base64 y-websocket messages; Java never reads them.
 */
export async function nativeSync(vault: string, note: string, epoch: string | null, frames: string[]): Promise<{ status: number; body: string }> {
  const r = await nativeCall('sync', { vault, note, ...(epoch ? { epoch } : {}), frames });
  return { status: num(r.status, 599), body: text(r.body) };
}

/**
 * Status of a sign-in that would delete changes not sent yet (another person or server, review 6.3b L2): the page asks
 * the person and signs in again with `discard`.
 */
export const UNSENT = 470;

/** Notes the page itself deleted in this run: their document is never written again (native-link.ts). */
export const deletedNotes = new Set<string>();

/**
 * 8.6.0: the phone's screen lock instead of the authenticator code when Claude starts on the person's computer. Only the
 * native side holds the key (Android Keystore) and talks to the server about it; the page learns whether it can be used
 * and gets a signed server challenge to send along with the start. `ready`: phone, key and server all agree.
 */
export interface FingerInfo {
  supported: boolean;
  available: boolean;
  ready: boolean;
}

export const nativeFinger = {
  async info(): Promise<FingerInfo> {
    const r = await nativeCall('fingerInfo');
    const b = (k: string): boolean => r[k] === true;
    return { supported: b('supported'), available: b('available'), ready: b('ready') };
  },
  /** Makes the key and registers it with one fresh authenticator code. */
  async enrol(code: string): Promise<{ status: number; error: string }> {
    const r = await nativeCall('fingerEnrol', { code });
    return { status: num(r.status, 599), error: text(r.error) };
  },
  /** Shows the system prompt and signs a fresh challenge of the server. */
  async proof(purpose: 'rechner'): Promise<{ status: number; error: string; challenge: string; signature: string }> {
    const r = await nativeCall('fingerProof', { purpose });
    return { status: num(r.status, 599), error: text(r.error), challenge: text(r.challenge), signature: text(r.signature) };
  },
};

export const native = {
  async login(server: string, token: string, code: string, discard = false): Promise<number> {
    return num((await nativeCall('login', { server, token, code, ...(discard ? { discard: true } : {}) })).status, 599);
  },
  async pair(server: string, code: string, discard = false): Promise<number> {
    return num((await nativeCall('pair', { server, code, ...(discard ? { discard: true } : {}) })).status, 599);
  },
  /** 9.1.14: finishes a pairing that answered 460 with the authenticator code; the key waited in the app. */
  async pairCode(code: string, discard = false): Promise<number> {
    return num((await nativeCall('pairCode', { code, ...(discard ? { discard: true } : {}) })).status, 599);
  },
  async logout(): Promise<void> {
    await nativeCall('logout');
  },
  async status(): Promise<NativeStatus> {
    try {
      return JSON.parse(text((await nativeCall('status')).value) || '{}') as NativeStatus;
    } catch {
      return {};
    }
  },
  async setLock(on: boolean): Promise<void> {
    await nativeCall('setLock', { on });
  },
  /** The operator's public imprint data, kept in the app's encrypted store for offline display. */
  async operator(): Promise<string> {
    return text((await nativeCall('operator')).value);
  },
  async setOperator(json: string): Promise<void> {
    await nativeCall('setOperator', { json });
  },
  /**
   * 6.6: what was shared to the app or a quick capture from the launcher, as JSON `{ kind, text, images: [{ index, name,
   * mime, size }], v }` ('' when none). It stays until `clearShare`, so nothing shared is lost when saving fails.
   */
  async pendingShare(): Promise<string> {
    return text((await nativeCall('pendingShare')).value);
  },
  /** Uploads a shared picture (the app holds the bytes) into a vault: the server's answer `{ file: { hash, name } }`. */
  async shareUpload(index: number, vault: string, folder: string): Promise<{ status: number; body: string }> {
    const r = await nativeCall('shareUpload', { index, vault, folder });
    return { status: num(r.status, 599), body: text(r.body) };
  },
  /** Clears what was shown: `seen` is the `v` of `pendingShare` (review 6.6c, R66C-6), so a newer share stays. */
  async clearShare(seen?: string): Promise<void> {
    await nativeCall('clearShare', seen ? { v: seen } : {});
  },
  /** Server and pairing code of a backsaide://pair link, as JSON, once ('' when none). */
  async pendingPair(): Promise<string> {
    return text((await nativeCall('pendingPair')).value);
  },
  /** 9.1.15: the address of the server the app was downloaded from ('' when none or an older app). */
  async apkServer(): Promise<string> {
    return text((await nativeCall('apkServer')).value);
  },
  /**
   * Deletes the offline data of a vault (keep: null) or of its notes not in keep (6.3). Since 6.4 the native side keeps
   * notes with unsent changes (parked, see `parked`) and the offline queue `ops:<vault>`.
   */
  async prune(vault: string, keep: string[] | null): Promise<void> {
    await nativeCall('prune', { vault, ...(keep ? { keep } : {}) });
  },
  /** Notes whose outbox the server refused (6.4), as "vault:note": their text waits to be saved as a copy. */
  async parked(): Promise<string[]> {
    const r = await nativeCall('parked');
    return Array.isArray(r.items) ? r.items.filter((x): x is string => typeof x === 'string' && /^[0-9a-f]{16}:[0-9a-f]{16}$/.test(x)) : [];
  },
  /** Every entry of one note in the store (the person deleted it, or its text was saved elsewhere). */
  async forgetNote(vault: string, note: string): Promise<void> {
    const k = `${vault}:${note}`;
    // The outbox first, as the native side expects (never old changes without their epoch).
    for (const list of [`out:${k}`, `in:${k}`]) await nativeStore.clear(list);
    for (const key of [`y:${k}`, `s1:${k}`, `ep:${k}`, `park:${k}`]) await nativeStore.del(key);
  },
  /** The vaults the background sync keeps up to date (it reads `cursor:<vault>` entries). */
  async track(vault: string, cursor: number): Promise<void> {
    await nativeStore.put(`cursor:${vault}`, String(cursor));
  },
};

export type Native = typeof native;
