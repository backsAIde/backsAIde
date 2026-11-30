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
const APP_PATHS = /^\/(?:koppeln|bewerben|bewerben-status|(?:open|new|daily|unique)\/?)$/;

/** Serves the embedded web UI: its files, the start page and the app's own page addresses. */
export function uiHandler(): Handler {
  return async (req, res, _session, url) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const asset = UI_ASSETS[url.pathname === '/' ? '/index.html' : url.pathname] ?? (APP_PATHS.test(url.pathname) ? UI_ASSETS['/index.html'] : undefined);
    if (!asset) return false;
    const body = Buffer.from(asset.data, 'base64');
    res.writeHead(200, {
      'content-type': asset.type,
      'content-length': body.length,
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      // Scripts only from this server. Styles may be inline: CodeMirror writes its own <style> element (style-mod); a
      // nonce per answer would need a server-rendered page. No plugins, no foreign frames, no base tag, forms only here.
      'content-security-policy': `${UI_CSP}; frame-ancestors 'none'`,
      'referrer-policy': 'no-referrer',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}
