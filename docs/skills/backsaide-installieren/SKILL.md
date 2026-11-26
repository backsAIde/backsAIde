---
name: backsaide-installieren
description: 'Guides a person through installing, updating, moving or uninstalling backsAIde 8.2.x on their own machine (Raspberry Pi 4 image, Linux server/cloud, Mac, Windows Server or Windows 10/11, NAS with Docker), including putting nginx, Apache, Caddy, Traefik, IIS or a NAS reverse proxy in front, and checking afterwards that it really works through the web server. Use when someone says "backsAIde installieren", "backsAIde einrichten", "Update", "auf neuen Server umziehen", "deinstallieren", "nginx/Apache/IIS für backsAIde", "502", "Live-Aktualisierung geht nicht", or asks which backsAIde package to take.'
---

# Install backsAIde (8.2.x)

You help a person install backsAIde on a machine they own. The installers are interactive, ask in German and print
German text; quote that text exactly when you explain it. Talk to the person in their language.

Details live in two references; read them when the step comes up:
- `references/webserver.md`: the blocks for nginx, Apache, Caddy, Traefik, IIS, Docker proxies, NAS proxies.
- `references/plattformen.md`: paths, logs, service commands, update and uninstall per platform.

The handbook PDF next to the packages (`backsAIde-<Version>-<PI|Lx|Mac|MS|NAS-Proxy|NAS-Direkt>-<Handbuch>.pdf`,
German and English) and `docs/ANLEITUNG.md` in the
source are the full reference. When this skill and the installer disagree, the installer's own output wins.

## Hard rules (never break them)

1. **The person runs the installer, in their own terminal.** You show the command; they type it. Do not start
   `install.sh`, `install.ps1`, the `.cmd` files or `uninstall*` through your own shell tool: they ask for passwords and
   API keys, and they print the setup code, which would then sit in your transcript. You may run read-only checks
   (`systemctl is-active`, `curl .../v2/health`, `nginx -t`, reading logs) when the person agrees.
2. **Setup code (Einrichtungscode) and access key (Zugangsschlüssel) are the person's alone.** They type the code in
   their own browser and get the key there. You say *where* the code is (installer output, or the file, see
   `references/plattformen.md`), never repeat it, never ask for it, never store it, never type it into a page, never
   put it in a note, a file or a command. The same for: the reserve key (Reserveschlüssel), emergency codes
   (Notfall-Codes), two-factor codes, the Pi maintenance password, DNS API keys, the ipv64 update token, mail
   passwords and the proxy secret value. If the person pastes one into the chat, tell them it is now in this chat log
   and that they should renew it (new key under Menü, Schlüssel; installer rerun for the proxy secret).
3. **Never invent answers to the installer's questions.** Domain, Linux user, web server, certificate method, e-mail:
   explain each question and the consequences, then the person decides. Never make up a domain or an IP; if they have
   none, say what "nur Heimnetz" means and let them choose.
4. **Never weaken security to make a step work.** Do not remove the proxy secret line or `BSA_PROXY_SECRET_FILE`, do
   not set `BSA_TRUST_PROXY` without the secret, do not trust a whole Docker network or `0.0.0.0/0`, do not switch off
   TLS/HTTPS, two-factor (Zwei-Faktor-Anmeldung), the signature check, the firewall rules the installer set, or the
   automatic sign-out. Find the real cause instead (troubleshooting table below).
5. **Destructive steps only on explicit request.** Uninstall, deleting data folders, wiping an SD card or disk,
   `rm -rf`, `docker compose down -v`: only when the person asked for exactly that. Notes and backups stay unless the
   person confirms twice that they want them deleted (the uninstallers ask twice on Linux/Mac; on Windows the person
   types `LÖSCHEN`). Before any deletion, recommend a backup download (Menü, Über backsAIde und Export, Sicherung).
6. **Do not edit a web server config the person runs for other sites without showing the change first.** Show the
   block, they paste it or allow you to write exactly that file. Always `nginx -t` / `apache2ctl configtest` before a
   reload.
7. Only official downloads: the release page `https://github.com/backsAIde/backsAIde/releases` (or the copy the
   operator gave them). No packages from mirrors, chats or e-mail attachments.

## 1. Find the right way (ask, do not assume)

Ask these questions, one at a time, and write the answers down for yourself:

1. **Which machine?** Raspberry Pi 4 / Linux server or cloud VM (Debian, Ubuntu) / Mac (macOS 12+) / Windows Server
   2016+ or Windows 10/11 / NAS with Docker (which brand?).
2. **Reach from outside?** "Auch unterwegs" (phone on mobile data, the Claude connector in claude.ai) needs an own
   (sub)domain that points to the machine, a public IPv4 (no DS-Lite / CGNAT) or working IPv6, and port 443 (plus 80
   for Let's Encrypt over HTTP) open in the router or the hoster's firewall. "Nur Heimnetz": no domain, own
   certificate, the browser warns once, phone pairs by QR code, the claude.ai connector does not work (Claude Code and
   Claude Desktop on a PC in the same network do).
3. **Is a web server already running on that machine** (port 80/443 for another website)? Which one? The installer
   detects it too, but the person must confirm.
4. **New install, update, move to another machine, or uninstall?**

Then pick the package (`<V>` = version, e.g. 8.2.3):

| Situation | Package | Start |
|---|---|---|
| Raspberry Pi 4, prepared from a Windows PC | `backsAIde-<V>-PI` | `BacksAIde-Installer.cmd` on the PC (writes the SD card) |
| Linux server / cloud VM / Pi already running Raspberry Pi OS | `backsAIde-<V>-Lx.tar.gz` | `sudo bash install.sh` |
| Mac | `backsAIde-<V>-Mac.tar.gz` | `sudo bash install.sh` |
| Windows Server, Windows 10/11 | `backsAIde-<V>-MS.zip` | double-click `BacksAIde-Server-Installer.cmd` |
| Synology, QNAP, UGREEN, Asustor, TerraMaster | `backsAIde-<V>-NAS-Proxy-...zip` | Docker project with `compose.yaml` |
| Unraid, TrueNAS SCALE 24.10+, OpenMediaVault | `backsAIde-<V>-NAS-Direkt-...zip` | Docker project with `compose.yaml` |
| NAS, home network only | either NAS package | `compose-heimnetz.yaml` |
| NAS with an existing proxy container (Nginx Proxy Manager, SWAG, Traefik, Caddy) | either NAS package | `compose-mit-proxy-container.yaml` |

Only the Pi 4 is supported by the Pi package (not Pi 3, 5, Zero, 400). A NAS without Docker: use a Pi or Lx instead.
Linux installer: Debian/Ubuntu with apt only. Node.js 22.13+ is set up by every installer itself.

## 2. Download and verify

1. Download the package and, if present, the handbook PDF for that platform from the release page.
2. Show the SHA-256 of the downloaded file and compare it with the digest the release page lists for that asset (GitHub
   shows one per asset). If it differs or the page shows none and the file came from elsewhere: stop.
   - Linux: `sha256sum backsAIde-<V>-Lx.tar.gz` · Mac: `shasum -a 256 <file>` · Windows:
     `Get-FileHash -Algorithm SHA256 <file>`.
3. The installers check the program itself: `files/manifest.json` + `files/backsaide-server.cjs` against the Ed25519
   release key `files/update-public-key.pem` (`verify-release.cjs`). If the package has no program inside, they
   download it from the release and check it the same way. "Signatur oder Prüfsumme des Programms stimmt nicht" means
   stop, do not work around it. NAS: the package has `programm/SHA256.txt`; with Node available you can check
   `node system/verify-release.cjs programm/backsaide-server.cjs.manifest.json programm/backsaide-server.cjs system/update-public-key.pem`.
4. Unpack the whole package (the installers stop with "Datei files/... fehlt. Bitte das ganze Paket entpacken.").
   Linux/Mac: `tar -xzf backsAIde-<V>-Lx.tar.gz && cd backsAIde-<V>-Lx`.

## 3. Run the installer and explain its questions

The person starts it (rule 1). Stay with them and explain each question when it appears:

- **"Domain für backsAIde (Enter = nur Heimnetz)"**: the (sub)domain that already points to this machine, e.g. what
  they set up at their DNS or DynDNS provider. Check beforehand with them: `nslookup <domain>` shows their public IP.
  Enter alone = home network only (own certificate, port 443, or 8443 if 443 is busy).
- **"Linux-Benutzer / macOS-Benutzer, der backsAIde verwaltet (nicht root)"**: only asked when started as root
  without sudo; their normal login name.
- **"Soll backsAIde trotzdem hinter einem Webserver laufen, den du selbst betreibst?"**: only `j` if they really run
  one they want to keep. No web server = simplest: backsAIde answers on 443 itself with its own Let's Encrypt
  certificate.
- **"Läuft auf diesem Server ein Webserver?" / "Welcher Webserver?"** (1 nginx, 2 Apache, 3 Caddy, 4 Traefik,
  5 anderer, 6 weiß nicht; Windows: 1 IIS ...). The installer suggests what it detected. On Linux, if the chosen one is
  not installed: option 1 (backsAIde alone, recommended) or, for nginx, option 2 (installer sets up nginx + certbot
  itself, files listed in `/etc/backsaide/nginx-auto`).
- **Linux, no web server: "Wie soll Let's Encrypt prüfen ...?"** 1 = port 80 (must be reachable from the internet, also
  at every renewal) or 2 = DNS record (port 80 stays closed; provider ipv64.net, DuckDNS, Cloudflare, deSEC). The
  person types the provider's API key; it is not shown and not logged. Never ask them to tell it to you.
- **Mac/Windows, no web server: Let's Encrypt terms ("Einverstanden?")** and an optional e-mail. The person decides.
- **"Achtung: Unter https://<domain> antwortet schon ein anderer backsAIde-Server."**: another server (often their Pi)
  owns that domain. Recommend a separate subdomain instead of taking it over.
- **"Enter drücken, wenn der Webserver eingerichtet ist"**: now the web server part (section 4). Then the installer
  checks `https://<domain>/v2/health` and that `/.well-known/oauth-protected-resource` names `https://<domain>/mcp`.
- **"Hast du die Zeile mit X-Backsaide-Proxy in deinen Webserver eingetragen (und ihn neu geladen)?"**: only `j` when
  the line is really in and the web server was reloaded; then backsAIde requires the secret. With `n` it keeps working
  but logs a warning; fix it later by adding the line and running the installer again.
- **Pi installer (Windows PC)**: confirms Pi 4, "nur zu Hause" (1) or "auch unterwegs" (2, needs an ipv64.net domain,
  its update token and API key, typed by the person), optional extras (Claude Desktop, debmatic, WireGuard: default
  `n`), a maintenance password for the Pi (the person picks it), the SD card number. Before writing it shows the
  access key once: the person writes it down and types its last 3 characters. Warn: choose the SD card, never the PC's
  own disk; if Windows offers to format a drive, click "Abbrechen". The Pi then needs 30 to 60 minutes; do not switch
  it off.
- **NAS**: no installer. Help fill in `BSA_PUBLIC_URL` (and on NAS-Direkt `BSA_ACME_DOMAIN`) in `compose.yaml` with
  the domain the person names, absolute volume paths where the UI needs them, start the project, then the setup code
  is in the container log ("FIRST START. Setup code: ..."). Details in `references/plattformen.md`.

At the end the installer prints "Einrichtungscode: ..." (Lx, Mac, MS, NAS log) and the address. Tell the person to
open the address in the browser on their own computer, type the code, save the access key (paper or password manager;
a downloaded key file belongs on a USB stick or in the password manager, not in a cloud-synced Downloads folder), sign
in right away and set up two-factor (mandatory on new servers). Do it promptly: until then anyone with the code could
claim the server. If the server restarts before that, a new code is valid (file path in `references/plattformen.md`).

## 4. Web server in front (only if the person runs one)

backsAIde then listens on `127.0.0.1:8484` (HTTP) and the web server does HTTPS. Use the block the installer printed;
it is filled in with the domain and, since 8.2, the proxy secret. `references/webserver.md` has every block for
comparison. Every web server needs all of these, check them one by one:

- `Host` passed through unchanged (the real domain), `X-Forwarded-Proto: https`.
- `X-Forwarded-For`: the last entry must be the visitor address the web server saw itself (nginx: `$remote_addr`,
  overwriting whatever the visitor sent). Never pass a visitor-supplied header through unchanged.
- WebSocket upgrade (`Upgrade`/`Connection`), no response buffering, timeouts of at least 1 hour, uploads up to 310 MB.
- The proxy secret header `X-Backsaide-Proxy`: Linux nginx via `include /etc/backsaide/nginx-proxy-secret.conf;`
  (root-only file made by the installer); Apache, Caddy, Traefik, Mac nginx, Windows (IIS server variable
  `HTTP_X_BACKSAIDE_PROXY`) with the value inline. Do not copy the value into chat or notes; the person pastes it from
  the installer output. Keep those config files readable by admins only.
- Web server in Docker: `127.0.0.1` is the container itself. Give the proxy container a fixed address in its own
  network and trust exactly that one address (`BSA_TRUSTED_PROXIES`), never the default bridge or a whole subnet.
- IIS: URL Rewrite + ARR, server-level `allowedServerVariables` and the ARR proxy timeout. **Say clearly: the IIS part
  has not been tested on a real IIS.** Steps in `references/webserver.md`.

## 5. Verify like a customer (not only localhost)

The owner's rule: test every way a customer uses, through the real web server. Do all of these with the person:

1. From the machine: `curl -fsS https://<domain>/v2/health` contains `"ok":true`; home network:
   `curl -ks https://127.0.0.1:<port>/v2/health`. Then from a **different device** (phone on mobile data for "auch
   unterwegs"), open `https://<domain>`: valid certificate, sign-in page.
2. The person signs in in their browser (key + two-factor code). You do not see or handle either.
3. Open a note, edit a line, and watch it update in a second window or on the phone without reloading: that is the live
   connection (WebSocket, `/v2/events`). Slow opening notes or no live update = WebSocket or buffering problem.
4. Upload an attachment (a few MB image or PDF) to a note and open it again: proves body size and timeouts.
5. `https://<domain>/.well-known/oauth-protected-resource` names `https://<domain>/mcp` (Claude connector address).
   The connector itself is added by the person in Claude (Einstellungen, Konnektoren, eigenen Konnektor).
6. Read the log (path in `references/plattformen.md`) for `Warnung: BSA_TRUST_PROXY=1 ohne BSA_PROXY_SECRET_FILE`,
   `BSA_PROXY_SECRET_FILE ist nicht lesbar oder zu kurz`, or `das Proxy-Geheimnis (Kopfzeile X-Backsaide-Proxy)
   fehlt / ist falsch`. Any of them after the secret was switched on = the line is missing or wrong, fix it.
7. Agenten-Cockpit (server) or Rechner-Agent (PC): point to the handbook chapter "Agenten-Cockpit und Rechner-Agent";
   on Linux/Pi the skill `cockpit-einrichten` in the Lx package (`agenten-cockpit/skills/`) guides the server side.
8. Daily backup: Menü, Über backsAIde und Export shows the backup state; recommend one downloaded backup right away.

Report honestly what was checked and what was not (for example "Upload nicht getestet").

## 6. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| After a restart, reboot or update nobody gets in / everything says locked | Intended: the data key is never on disk. An **admin** signs in once with a valid key (browser or app), then all others can. Koppelcode and Notfallcode do not unlock it. Never restart a server whose key you do not have. |
| 502 Bad Gateway | backsAIde not running or wrong upstream: service status, log, upstream must be `http://127.0.0.1:8484` (not https, not `localhost` on some proxies: IPv6 first). In Docker: the container cannot reach 127.0.0.1 of the host (fixed-IP setup). |
| Notes open very slowly, live updates missing, Agenten-Cockpit does not open | WebSocket not passed or buffering on: nginx `map` block + `Upgrade`/`Connection` lines + `proxy_buffering off`; Apache 2.4.47+ `upgrade=websocket` + `proxy_wstunnel`; IIS "WebSocket-Protokoll" feature and response buffer threshold 0; NAS proxy "WebSocket" switch. |
| One wrong key locks everyone out, Claude confirmation shows the server's address instead of the visitor's | backsAIde sees every visitor as the same address: `X-Forwarded-For` missing/not overwritten, or the secret does not arrive (line missing, wrong value, web server not reloaded, secret file unreadable). Check the line, reload, rerun the installer. Never "fix" this by trusting more addresses. |
| Log: "Warnung: BSA_TRUST_PROXY=1 ohne BSA_PROXY_SECRET_FILE" | Secret not switched on yet: add the `X-Backsaide-Proxy` line, reload the web server, rerun the installer, answer `j`. |
| Claude login / links show `http://` or a wrong host | `X-Forwarded-Proto https` or `Host` missing (IIS: `preserveHostHeader`). |
| Certificate error / "Verbindung nicht sicher" | Home network: normal the first time (compare fingerprint, then Erweitert, Weiter). Otherwise: domain does not point here, port 80 not reachable for Let's Encrypt (router/hoster firewall), or DNS API key wrong. Let's Encrypt limits failed tries per hour and 5 certificates per domain per week: do not restart in a loop. NAS-Direkt: router 80 -> 8080, 443 -> 8443. |
| "Port 80/443 ist belegt, aber nicht von einem Webserver" / "Port 443 und 8443 sind belegt" | Find the program: Linux `sudo ss -ltnp`, Mac `sudo lsof -nP -iTCP -sTCP:LISTEN`, Windows `netstat -abno` (PID 4 / http.sys = IIS or another Windows web service). The person decides whether to stop it or run backsAIde behind it. |
| "Node.js 22.13+ fehlt" / update page shows a Node hint | Rerun the installer of the current version (data stays); it installs Node 22 itself (Linux `/opt/nodejs` for x64/arm64 only). Other CPUs: install Node 22.13+ manually. |
| Service does not start after the installer | Read the log (journal, `backsaide2.log`, `logs\backsaide2.log.err`). "no valid signature": reinstall with the official package, data stays. |
| Mail account: "Anmeldung abgelehnt" | Many providers need an **app password** instead of the normal one (always with two-factor on the mail account; AOL); GMX/WEB.DE: enable "POP3- und IMAP-Zugriff erlauben" in webmail. The person creates and types it in backsAIde themselves. |
| Domain unreachable from outside, works at home | Port forwarding 443 (and 80) missing, DS-Lite/CGNAT, or testing inside the own Wi-Fi without NAT loopback. Test with the phone on mobile data. |
| Mac server unreachable at times | Mac went to sleep: Systemeinstellungen, Energie, "Ruhezustand verhindern". |

## 7. Update, move, uninstall

- **Update (all platforms):** in the browser Menü, Einstellungen, Reiter "Update", "Nach Update suchen", "Jetzt
  installieren". Signed, rolls back after three failed starts; afterwards the server is locked until an admin signs in.
  Rerunning the installer of the new package also updates and keeps data and keys ("backsAIde war schon eingerichtet:
  der bisherige Schlüssel gilt weiter"). Use that when Node.js is too old or the web server mode changes. Per-platform
  details (8.2 proxy secret on rerun, NAS image pull) in `references/plattformen.md`.
- **Move to another machine:** download a backup (Menü, Über backsAIde und Export, Sicherung, `.bsa` file), install the
  new server normally, on the setup page choose "Stattdessen aus einer Sicherung wiederherstellen" (setup code, backup
  file, an existing access key: all typed by the person). Same domain: change DNS/router only after the new server
  works; the old one stays until the person has seen the new one work.
- **Uninstall:** only on explicit request (rule 5). Linux/Pi `sudo bash uninstall.sh` from the Lx package, Mac
  `sudo bash uninstall.sh` from the Mac package, Windows `BacksAIde-Server-Deinstallieren.cmd`, NAS: stop and delete
  the project, the folder stays. Notes stay by default. Since 8.2.2 the Linux uninstaller leaves
  `/etc/backsaide/nginx-proxy-secret.conf` as an empty placeholder if the person's own nginx still includes it, and
  names the file: remove the `include` line there, `sudo nginx -t && sudo systemctl reload nginx`, then
  `sudo rm -rf /etc/backsaide`. Details in `references/plattformen.md`.

## 8. Close

Summarise: package and version, mode (direct / behind which web server / home network / NAS), address, what was
verified (section 5, item by item), what the person still has to do themselves (save the key, two-factor, backup
download, router, connector). Privacy: what Claude reads through the connector goes to Anthropic (USA); notes with
other people's personal data only with a business plan and the persons' consent.
