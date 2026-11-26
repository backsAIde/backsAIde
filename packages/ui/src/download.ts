import { inApp, nativeCall } from './native.js';

/**
 * Hands a file to the person (6.8 exports): in the browser as a download, in the Android app through the bridge
 * (`saveFile`: the system's "save as" dialog; a blob download inside the WebView would go nowhere). The data never goes
 * to the server for this.
 */

/** Largest file the app's bridge takes (base64 grows it by a third). */
export const MAX_APP_FILE = 20 * 1024 * 1024;

/** A file name without path parts, control or reserved characters, at most 120 characters. */
export function cleanFileName(name: string): string {
  // Only the last part of a path; then no control or reserved characters and no leading dots.
  const last = name.split(/[\\/]/).filter((x) => x.trim() !== '').pop() ?? '';
  // Format controls (bidi overrides like U+202E) could show another extension than the real one (review 6.8, R68-9).
  const cleaned = last.replace(/\p{Cf}+/gu, '').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  return (cleaned || 'Export').slice(0, 120);
}

async function base64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Saves `data` as `name`; resolves false when the app refused it (too large, cancelled). */
export async function saveFile(name: string, mime: string, data: Blob | string): Promise<boolean> {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  const file = cleanFileName(name);
  if (inApp()) {
    if (blob.size > MAX_APP_FILE) return false;
    const r = await nativeCall('saveFile', { name: file, mime, data: await base64(blob) }).catch(() => ({ status: 500 }));
    return r.status === undefined || r.status === 200;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
