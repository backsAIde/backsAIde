import { inApp, nativeRequest } from '../native.js';
import { saveFile } from '../download.js';

/**
 * Aggregate exports made by the server (6.8): folder and vault ZIPs and the "Umzug" packages. In the browser the file is
 * a plain GET download (streamed by the server, signed in by the session cookie, nothing kept in the page). In the
 * Android app the bridge carries text only: the page asks for `as=json` (the server builds the file up to 20 MB) and
 * hands it to the system's "save as" dialog (bridge `saveFile`).
 */

export type ServerTarget = 'markdown' | 'obsidian' | 'logseq' | 'notion' | 'joplin' | 'enex';

export type ExportOutcome = 'started' | 'saved' | 'cancelled' | { error: string };

export function exportPath(vaultId: string, target: ServerTarget, folder = '', json = false): string {
  const q = new URLSearchParams();
  if (target !== 'markdown') q.set('target', target);
  if (folder) q.set('folder', folder);
  if (json) q.set('as', 'json');
  const s = q.toString();
  return `/v3/vaults/${vaultId}/export${s ? `?${s}` : ''}`;
}

function bytesOf(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Runs one server export; the browser download starts, the app saves through its dialog. */
export async function serverExport(vaultId: string, target: ServerTarget, folder = ''): Promise<ExportOutcome> {
  if (!inApp()) {
    // Ask first (same checks, nothing built), so a refusal can be shown instead of a broken download.
    const check = await fetch(`${exportPath(vaultId, target, folder)}${folder || target !== 'markdown' ? '&' : '?'}as=check`, { credentials: 'same-origin' });
    if (check.status !== 204) {
      const body = (await check.json().catch(() => ({}))) as { error?: string };
      return { error: body.error ?? `http_${check.status}` };
    }
    const a = document.createElement('a');
    a.href = exportPath(vaultId, target, folder);
    a.download = '';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return 'started';
  }
  const r = await nativeRequest('GET', exportPath(vaultId, target, folder, true), '');
  if (r.status !== 200) {
    let code = `http_${r.status}`;
    try {
      code = (JSON.parse(r.body) as { error?: string }).error ?? code;
    } catch {
      /* not JSON */
    }
    return { error: code };
  }
  const body = JSON.parse(r.body) as { name?: unknown; mime?: unknown; data?: unknown };
  if (typeof body.name !== 'string' || typeof body.mime !== 'string' || typeof body.data !== 'string') return { error: 'bad_answer' };
  const bytes = bytesOf(body.data);
  return (await saveFile(body.name, body.mime, new Blob([bytes.buffer as ArrayBuffer], { type: body.mime }))) ? 'saved' : 'cancelled';
}
