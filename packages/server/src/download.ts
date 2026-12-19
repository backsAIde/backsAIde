import { createHash } from 'node:crypto';
import { LICENSE_ID, sourceUrlFor } from '@backsaide/core';
import type { Handler } from './http.js';
import { APK } from './apk.generated.js';
import { SERVER_SHAPE, stampServer } from './apk-address.js';
import { operatorFooter } from './legal.js';
import { clientAddress, publicBase } from './netinfo.js';
import type { OperatorView } from './operator.js';
import { VERSION } from './version.generated.js';
import { EDITION, VERSION_LABEL, versionLabel } from './edition.js';
import { ROUTER_NAME, routerZip } from './skills/router.js';

/**
 * Public download page for the client apps (`/download`). It shows and serves only the app files that are
 * built into the server, never any note or account data. Requests are rate limited per address.
 */

type ApkAsset = { version: string; data: string } | null;

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 60;

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-cache',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

export function downloadHandler(apk: ApkAsset = APK, now: () => number = Date.now, operator: () => OperatorView | null = () => null): Handler {
  const bytes = apk ? Buffer.from(apk.data, 'base64') : null;
  // 9.1.15: each address gets the app with that address written in (and its own checksum on the page).
  const stamped = new Map<string, { bytes: Buffer; sha256: string }>();
  const served = (base: string | null): { bytes: Buffer; sha256: string } | null => {
    if (!bytes) return null;
    const key = base && SERVER_SHAPE.test(base) ? base : '';
    let s = stamped.get(key);
    if (!s) {
      const b = key ? stampServer(bytes, key) : bytes;
      s = { bytes: b, sha256: createHash('sha256').update(b).digest('hex') };
      // Odd Host headers push out only the oldest entry, never the whole cache (review 9.1.15).
      if (stamped.size >= 8) stamped.delete(stamped.keys().next().value as string);
      stamped.set(key, s);
    }
    return s;
  };
  const hits = new Map<string, { count: number; reset: number }>();

  const limited = (addr: string): boolean => {
    const t = now();
    for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
    const h = hits.get(addr) ?? { count: 0, reset: t + WINDOW_MS };
    h.count += 1;
    hits.set(addr, h);
    return h.count > MAX_PER_WINDOW;
  };

  return async (req, res, _session, url) => {
    const p = url.pathname;
    if (p !== '/download' && p !== '/download/' && p !== '/download/backsaide.apk' && p !== `/download/${ROUTER_NAME}.zip`) return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' }).end();
      return true;
    }
    if (limited(clientAddress(req))) {
      res.writeHead(429, { 'retry-after': '60', 'content-type': 'text/plain; charset=utf-8' }).end('Zu viele Anfragen. Bitte eine Minute warten.');
      return true;
    }
    if (p === '/download/backsaide.apk') {
      const app = served(publicBase(req));
      if (!app || !apk) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Keine App in diesem Server enthalten.');
        return true;
      }
      res.writeHead(200, {
        ...HEADERS,
        'content-type': 'application/vnd.android.package-archive',
        // The file carries the address it was fetched from: never shared between hosts by a cache in between.
        'cache-control': 'private, no-store',
        vary: 'host',
        'content-length': app.bytes.length,
        'content-disposition': `attachment; filename="backsAIde-${apk.version}${EDITION === 'ja' ? '-JA' : ''}.apk"`,
      });
      res.end(req.method === 'HEAD' ? undefined : app.bytes);
      return true;
    }
    if (p === `/download/${ROUTER_NAME}.zip`) {
      const zip = routerZip();
      res.writeHead(200, { ...HEADERS, 'content-type': 'application/zip', 'content-length': zip.length, 'content-disposition': `attachment; filename="${ROUTER_NAME}.zip"` });
      res.end(req.method === 'HEAD' ? undefined : zip);
      return true;
    }
    const base = publicBase(req);
    const app = served(base);
    const body = Buffer.from(page(apk, app?.bytes.length ?? 0, app?.sha256 ?? '', operator(), base));
    res.writeHead(200, { ...HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}

function page(apk: ApkAsset, size: number, sha256: string, operator: OperatorView | null, base: string | null): string {
  const android = apk
    ? `<p><a class="btn" href="/download/backsaide.apk" download>Android-App laden (Version ${versionLabel(apk.version, EDITION)}, ${Math.round(size / 1024)} KB)</a></p>
<p class="small">SHA-256: <code>${sha256}</code></p>
<ol>
<li>Datei laden und öffnen. Android fragt einmalig, ob dieser Browser Apps installieren darf. Das bestätigst du.</li>
<li>Eventuell warnt Play Protect vor einer unbekannten App. Die App stammt von deinem eigenen Server. Tippe auf „Trotzdem installieren“.</li>
<li>In der App die Adresse dieses Servers und deinen Zugangsschlüssel eingeben.</li>
</ol>`
    : '<p>In diesem Server ist keine Android-App enthalten.</p>';
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>backsAIde laden</title>
<style>
body{font:17px/1.5 system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:1rem;color:#211f26;background:#fdfcfd}
h1{margin-bottom:.2rem}.btn{display:inline-block;padding:.8rem 1.2rem;background:linear-gradient(135deg,#6e56cf,#3e63dd);color:#fff;border-radius:.5rem;text-decoration:none;font-weight:600}
a{color:#6550b9}code{word-break:break-all;font-size:.8rem}.small{font-size:.85rem;color:#65636d}h2{margin-top:1.8rem}
@media (prefers-color-scheme:dark){body{background:#121113;color:#eeeef0}a{color:#a594f9}.small{color:#b5b2bc}}
</style></head><body>
<h1>backsAIde</h1>
<p class="small">Server-Version ${VERSION_LABEL}. Diese Seite zeigt nur die Apps, keine Notizen.</p>
<h2>Android</h2>
${android}
<h2>Claude (Web, Desktop, Android)</h2>
<p>In Claude: Einstellungen, Connectoren, „Eigenen Connector hinzufügen“. Name <code>backsAIde</code>, Adresse:</p>
<p><code>${base ? `${base}/mcp` : 'https://&lt;dein-server&gt;/mcp'}</code></p>
<p class="small">Danach öffnet sich eine Seite dieses Servers. Dort meldest du dich an und erlaubst Claude den Zugriff. Es gibt keine Erweiterung und keinen Schlüssel zum Abtippen. Claude erscheint in deiner Geräteliste. Den Zugang löschst du jederzeit im Menü unter Schlüssel.</p>
<h2>Skill-Bibliothek für Claude</h2>
<p>Ein einziger Skill holt deine in backsAIde gespeicherten Skills bei Bedarf: <a class="btn" href="/download/${ROUTER_NAME}.zip" download>Skill „${ROUTER_NAME}“ laden</a></p>
<p class="small">claude.ai und Claude Desktop: Einstellungen, Skills, ZIP hochladen. Claude Code: ZIP nach <code>~/.claude/skills/</code> entpacken. Der backsAIde-Connector muss verbunden sein.</p>
<h2>Windows, Mac, Linux, iPhone</h2>
<p>Dafür gibt es die Web-App: <a href="/">Server öffnen</a>, anmelden und dann im Browser „Als App installieren“ (Edge, Chrome) oder „Zum Home-Bildschirm“ (Safari am iPhone) wählen.</p>
<h2>Noch keinen Schlüssel?</h2>
<p>Zugangsschlüssel erzeugst du in der App oder im Browser im Menü unter Schlüssel, auf einem Gerät, das schon angemeldet ist.</p>
<h2>Quellcode</h2>
<p>backsAIde (Server und Android-App) ist freie Software unter der GNU ${LICENSE_ID} (<a href="/legal/bedingungen">Lizenz</a>, <a href="/legal/lizenzen">Fremdlizenzen</a>). Den vollständigen Quellcode dieser Version gibt es kostenlos unter <a href="${sourceUrlFor(VERSION)}">${sourceUrlFor(VERSION)}</a>.</p>
${operatorFooter(operator)}
</body></html>
`;
}
