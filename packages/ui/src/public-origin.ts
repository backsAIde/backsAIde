import { useEffect, useState } from 'preact/hooks';
import { api } from './api.js';

/**
 * 8.6.0 (owner): links that leave this browser (pairing QR codes and links, the Rechner-Agent's pairing text, the Claude
 * connector address, the application link) always use the server's public address when it has one, however this
 * browser reached the server (a LAN address or host name would not work from mobile data or from Claude's cloud). The
 * server names it in /v2/health (`publicUrl`, from its configuration or certificate, never from the request). A
 * home-network server (with its own certificate, `pin`) has none: there the links stay as before.
 */

/** The public address from a /v2/health answer, only in its expected form ("https://host" or "https://host:port"). */
export function publicUrlOf(h: unknown): string | null {
  const v = typeof h === 'object' && h !== null ? (h as { publicUrl?: unknown }).publicUrl : null;
  return typeof v === 'string' && /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(v) ? v : null;
}

/** The origin for links that leave this browser: the public address, unless this is a home-network server. */
export function shareOrigin(publicUrl: string | null, homeNetwork: boolean, here: string): string {
  return publicUrl && !homeNetwork ? publicUrl : here;
}

/** The fields of /v2/health the page reads for links that leave this browser. */
export type Health = { pin?: unknown; lan?: unknown; ausweis?: unknown; publicUrl?: unknown };

let asked: Promise<Health | null> | null = null;

/** /v2/health, asked once per page load (again after a failure); null when the server did not answer. */
export function healthOnce(): Promise<Health | null> {
  asked ??= api<Health>('GET', '/v2/health').catch(() => {
    asked = null;
    return null;
  });
  return asked;
}

/** Forgets the cached /v2/health answer (tests). */
export function forgetHealth(): void {
  asked = null;
}

/** The server's public address and whether it is a home-network server (own certificate); null until known. */
export function useShareInfo(): { publicUrl: string | null; home: boolean } | null {
  const [info, setInfo] = useState<{ publicUrl: string | null; home: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    void healthOnce().then((h) => {
      if (live && h) setInfo({ publicUrl: publicUrlOf(h), home: typeof h.pin === 'string' });
    });
    return () => {
      live = false;
    };
  }, []);
  return info;
}

/** The origin to share, for components that do not read /v2/health themselves. */
export function useShareOrigin(): string {
  const here = typeof location === 'undefined' ? '' : location.origin;
  const info = useShareInfo();
  return info ? shareOrigin(info.publicUrl, info.home, here) : here;
}
