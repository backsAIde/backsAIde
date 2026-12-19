import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import type { ServedFile } from './app/hilfe.js';
import type { Handler } from './http.js';
import { UI_ASSETS } from './ui-assets.generated.js';

/**
 * The one CSP of the web UI; scripts/build-ui.mjs writes the same string into the page's meta tag (test in http.test).
 * 8.4.0: `font-src data:` for the font of the extension frames' face widget (srcdoc frames inherit this policy).
 */
export const UI_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'";

/**
 * The page addresses the app itself handles (main.tsx, parseDirectLink in workspace/flows.ts). Everything else is a 404:
 * before 7.5.1 any address got the app shell with 200, so scanners asking for "/id_rsa" or "/.env" looked successful.
 */
const APP_PATHS = /^\/(?:koppeln|bewerben|bewerben-status|einladung|(?:open|new|daily|unique)\/?)$/;

const etags = new WeakMap<object, string>();
/** A strong validator per embedded file, worked out once. */
function etagOf(asset: { data: string }): string {
  let tag = etags.get(asset);
  if (!tag) {
    tag = `"${createHash('sha256').update(asset.data).digest('base64url').slice(0, 27)}"`;
    etags.set(asset, tag);
  }
  return tag;
}

const decoded = new WeakMap<object, Buffer>();
/**
 * The file's bytes. A video is decoded once and kept (it is asked for in many small ranges); everything else is decoded
 * per answer as before, so the whole UI does not stay in memory twice (security review 9.1.19: a Pi has little RAM).
 */
function bytesOf(asset: { data: string; type: string }): Buffer {
  if (!asset.type.startsWith('video/')) return Buffer.from(asset.data, 'base64');
  let b = decoded.get(asset);
  if (!b) {
    b = Buffer.from(asset.data, 'base64');
    decoded.set(asset, b);
  }
  return b;
}

/** 9.1.19: one byte range "from-to", "from-" or "-last n" within a file of `size` bytes; null when it does not fit. */
export function byteRange(a: string, b: string, size: number): [number, number] | null {
  if (a === '' && b === '') return null;
  if (a === '') {
    const n = Number(b);
    return n > 0 && size > 0 ? [Math.max(0, size - n), size - 1] : null;
  }
  const from = Number(a);
  const to = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from <= to && from < size ? [from, to] : null;
}

/** Sends the bytes from `from` to `to`; a file that vanished meanwhile or a reader that left only ends the answer. */
async function send(head: boolean, src: ServedFile, res: ServerResponse, from: number, to: number): Promise<void> {
  const body = head || to < from ? undefined : src.body(from, to);
  if (body === undefined || Buffer.isBuffer(body)) {
    res.end(body);
    return;
  }
  await pipeline(body, res).catch(() => res.destroy());
}

/** An embedded file of the UI for a path (the app's own page addresses get the start page); null when there is none. */
function embedded(pathname: string): ServedFile | null {
  const asset = UI_ASSETS[pathname === '/' ? '/index.html' : pathname] ?? (APP_PATHS.test(pathname) ? UI_ASSETS['/index.html'] : undefined);
  if (!asset) return null;
  const body = bytesOf(asset);
  return { type: asset.type, tag: etagOf(asset), size: body.length, body: (from, to) => body.subarray(from, to + 1) };
}

/**
 * Serves the embedded web UI: its files, the start page and the app's own page addresses.
 * 9.2.0: `own` gives a file the admin uploaded in place of an embedded one (help videos, app/hilfe.ts); null: the embedded.
 */
export function uiHandler(own?: (pathname: string) => Promise<ServedFile | null>): Handler {
  return async (req, res, _session, url) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const src = (own ? await own(url.pathname).catch(() => null) : null) ?? embedded(url.pathname);
    if (!src) return false;
    const { type, tag, size } = src;
    // Review 9.0.0 (L1): the 304 carries the security headers too, so a release that changes only a header policy reaches
    // browsers that keep the page from an earlier version (index.html itself hardly ever changes).
    const common = {
      'cache-control': 'no-cache',
      etag: tag,
      'x-content-type-options': 'nosniff',
      // Scripts only from this server. Styles may be inline: CodeMirror writes its own <style> element (style-mod); a
      // nonce per answer would need a server-rendered page. No plugins, no foreign frames, no base tag, forms only here.
      'content-security-policy': `${UI_CSP}; frame-ancestors 'none'`,
      'referrer-policy': 'no-referrer',
    };
    // nginx with gzip turns the tag into a weak one (W/"…"); the browser then sends that form back.
    if ((req.headers['if-none-match'] ?? '').split(',').some((x) => x.trim().replace(/^W\//, '') === tag)) {
      res.writeHead(304, common);
      res.end();
      return true;
    }
    // 9.1.19: the help videos: Safari plays a video only from a server that answers byte ranges (one range is enough).
    const video = type.startsWith('video/');
    if (video) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '').trim());
      const range = m ? byteRange(m[1] ?? '', m[2] ?? '', size) : null;
      if (m && !range) {
        res.writeHead(416, { ...common, 'content-range': `bytes */${size}` });
        res.end();
        return true;
      }
      if (range) {
        const [from, to] = range;
        res.writeHead(206, { ...common, 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${from}-${to}/${size}`, 'content-length': to - from + 1 });
        await send(req.method === 'HEAD', src, res, from, to);
        return true;
      }
    }
    res.writeHead(200, {
      ...common,
      'content-type': type,
      'content-length': size,
      ...(video ? { 'accept-ranges': 'bytes' } : {}),
    });
    await send(req.method === 'HEAD', src, res, 0, size - 1);
    return true;
  };
}
