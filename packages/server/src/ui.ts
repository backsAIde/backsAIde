import { createHash } from 'node:crypto';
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

/** Serves the embedded web UI: its files, the start page and the app's own page addresses. */
export function uiHandler(): Handler {
  return async (req, res, _session, url) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const asset = UI_ASSETS[url.pathname === '/' ? '/index.html' : url.pathname] ?? (APP_PATHS.test(url.pathname) ? UI_ASSETS['/index.html'] : undefined);
    if (!asset) return false;
    const body = Buffer.from(asset.data, 'base64');
    // 9.0.0 (design check): "no-cache" without a validator made the browser load everything again on every visit
    // (about 600 KB of fonts alone). With an ETag it only asks; same content gives a 304, a new version loads at once.
    const tag = etagOf(asset);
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
    res.writeHead(200, {
      ...common,
      'content-type': asset.type,
      'content-length': body.length,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}
