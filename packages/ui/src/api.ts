import { inApp, native, nativeRequest, type Native } from './native.js';

/**
 * Thin client for the REST API. The browser only holds an HttpOnly cookie, never the token itself; in the Android app
 * the native side sends the requests with the device key (native.ts).
 */

export interface Note {
  path: string;
  content: string;
  rev: number;
  updatedAt: string;
  deleted: boolean;
}

/** 8.5.0: status of the app when the server cannot show its Server-Ausweis (Ausweis.java), and the event for the warning. */
export const OTHER_SERVER = 498;
export const OTHER_SERVER_EVENT = 'bsa-other-server';
/** 8.5.0: the app woke the server and it stayed away / it answers again. */
export const SERVER_OFF_EVENT = 'bsa-server-off';
export const SERVER_BACK_EVENT = 'bsa-server-back';

/**
 * 9.1.0: a tester of a probe server used a feature that exists only on one's own server (403 probe_locked). The page
 * shows its notice (App.tsx) with a link to the installation guide.
 */
export const PROBE_LOCKED_EVENT = 'bsa-probe-locked';
function probeLocked(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PROBE_LOCKED_EVENT));
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: Record<string, unknown>,
  ) {
    super(code);
  }
}

declare global {
  interface Window {
    /** Called by the Android back key: returns true when the UI went one step back itself. */
    __bsaBack?: (() => boolean) | undefined;
    /** Called by the Android app when a QR link arrives while it is open (set only while the sign-in page shows). */
    __bsaLinked?: (() => void) | undefined;
  }
}

/** The native side of the Android app, or undefined in a normal browser. */
export const nativeBridge = (): Native | undefined => (inApp() ? native : undefined);

/**
 * Native login: the HTTP status (200 ok, 402 device locked by a server before 7.0, 401 wrong key, 599 server not reachable, 460 the server
 * wants a code from the authenticator app, 461 that code was wrong, 463 the server refused the new key for another reason).
 */
export async function nativeLogin(server: string, token: string, code = '', discard = false): Promise<number> {
  return inApp() ? native.login(server, token, code, discard) : 0;
}

/** Native pairing: trades a pairing code for a key and signs in. Returns the HTTP status like nativeLogin. */
export async function nativePair(server: string, code: string, discard = false): Promise<number> {
  return inApp() ? native.pair(server, code, discard) : 0;
}

/** 9.1.14: the code of the authenticator app for a pairing that answered 460 (the new key waits in the app). */
export async function nativePairCode(code: string, discard = false): Promise<number> {
  return inApp() ? native.pairCode(code, discard) : 0;
}

/** Called when the server signed the browser out because nobody worked for a while. */
let idleHandler: (() => void) | null = null;
export function onSessionIdle(f: (() => void) | null): void {
  idleHandler = f;
}

/** Called when a request answers 401 while the work area is open (the session ended in another way than idleness). */
let lostHandler: (() => void) | null = null;
export function onSessionLost(f: (() => void) | null): void {
  lostHandler = f;
}

export async function api<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<T> {
  if (inApp()) {
    const r = await nativeRequest(method, path, body === undefined ? '' : JSON.stringify(body));
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(r.body) as Record<string, unknown>;
    } catch {
      /* empty body */
    }
    // 8.5.0: the app refused the server (it could not show the stored Server-Ausweis); nothing was sent.
    if (r.status === OTHER_SERVER) window.dispatchEvent(new Event(OTHER_SERVER_EVENT));
    // 8.5.0: the app woke the server and it still does not answer (probably off); answered again once it is back.
    if (r.status === 599 && data.off === true) window.dispatchEvent(new Event(SERVER_OFF_EVENT));
    const ok = r.status >= 200 && r.status < 300;
    if (ok) window.dispatchEvent(new Event(SERVER_BACK_EVENT));
    else {
      if (r.status === 403 && data.error === 'probe_locked') probeLocked();
      throw new ApiError(r.status, typeof data.error === 'string' ? data.error : 'error', data);
    }
    return data as T;
  }
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    /* empty body */
  }
  if (res.status === 403 && data.error === 'probe_locked') probeLocked();
  if (res.status === 401 && data.error === 'session_idle') idleHandler?.();
  // Any other loss of the browser session while the work area is open (signed out elsewhere, key revoked): the page
  // starts anew, so nothing of the person stays in it (review 6.4c, F5).
  else if (res.status === 401 && data.error === 'unauthorized' && !path.startsWith('/v2/session')) lostHandler?.();
  if (!res.ok) throw new ApiError(res.status, typeof data.error === 'string' ? data.error : 'error', data);
  return data as T;
}

export interface FileInfo {
  hash: string;
  name: string;
  mime: string;
  inline: boolean;
  size: number;
}

const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** 9.2.0: a help video or its still for a place (admins, browser only). */
export async function uploadHelp(slot: string, kind: 'video' | 'bild', file: File): Promise<void> {
  await answerOf(await fetch(`/v3/admin/hilfe/${encodeURIComponent(slot)}/${kind}`, { method: 'PUT', credentials: 'same-origin', body: await file.arrayBuffer() }));
}

/** The JSON answer of a raw upload; an ApiError when the server refused it. */
async function answerOf(res: Response): Promise<Record<string, unknown>> {
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    /* empty body */
  }
  if (!res.ok) throw new ApiError(res.status, typeof data.error === 'string' ? data.error : 'error', data);
  return data;
}

/**
 * Stores a file as an attachment in a vault (browser only); `folder` is the folder of the note it belongs to. The server
 * checks the hash, nothing is kept in the page. REST v3 since 6.4 (the v2 upload answers 410 for old apps).
 */
export async function uploadFile(vaultId: string, file: File, folder = ''): Promise<FileInfo> {
  const bytes = await file.arrayBuffer();
  const hash = hex(await crypto.subtle.digest('SHA-256', bytes));
  const query = folder ? `?folder=${encodeURIComponent(folder)}` : '';
  const data = await answerOf(await fetch(`/v3/vaults/${encodeURIComponent(vaultId)}/files/${hash}${query}`, { method: 'PUT', credentials: 'same-origin', headers: { 'x-file-name': encodeURIComponent(file.name || 'Datei') }, body: bytes }));
  return data.file as FileInfo;
}

/** Size limit of one attachment, as the server states it. */
export async function maxFileBytes(): Promise<number> {
  return (await api<{ maxFileBytes: number }>('GET', '/v2/files')).maxFileBytes;
}

export const encodePath =(p: string): string => p.split('/').map(encodeURIComponent).join('/');
