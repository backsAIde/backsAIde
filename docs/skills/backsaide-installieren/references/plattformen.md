# Platforms: paths, logs, update, uninstall (backsAIde 8.2.x)

Commands with `sudo` or administrator rights: show them, the person runs them in their own terminal. Read-only
checks you may run when the person agrees.

## Raspberry Pi 4 (package PI)

- Made on a Windows PC with `BacksAIde-Installer.cmd` (writes the SD card). The access key is created on the PC and
  shown once before writing; there is no setup code. The person writes it down; you never see it.
- First start takes 30 to 60 minutes (Node.js 22, backsAIde, address, certificate, reboot). Log of the first start:
  `/var/log/backsaide-firstboot.log`.
- Address: `https://<name>.ipv64.net` ("auch unterwegs", router forwards TCP 443 to the Pi) or `https://backsaide.local`
  / the Pi's IP ("nur zu Hause").
- Service `backsaide2` (systemd), data `/var/lib/backsaide2`, daily backup `/var/backups/backsaide2`, log
  `sudo journalctl -u backsaide2 -n 50`. Maintenance by Remote Desktop to `backsaide.local`, user `claude` (home network
  only), password chosen by the person.
- Update: in the browser (Menü, Einstellungen, Update). Node.js too old: run `install.sh` from the Lx package on the Pi
  (data stays).
- Uninstall: `sudo bash uninstall.sh` from the Lx package; it also removes the Pi's daily backup timer, the helpers
  (`backsaide2-access`, `backsaide2-backup.sh`, `backsaide2-info`) and `/usr/local/share/backsaide2`.
- Agenten-Cockpit setup files on the Pi: `/usr/local/share/backsaide2/agenten-cockpit/` (skill `cockpit-einrichten`).

## Linux server (package Lx; Debian, Ubuntu)

- Start: `sudo bash install.sh` in the unpacked folder. Install log `/var/log/backsaide-install.log` (root only, holds
  the setup code: do not cat it into your transcript).
- Setup code after a restart before setup: `sudo cat /var/lib/backsaide2/einrichtungscode.txt` (the person runs it).
- Service `backsaide2`, program `/opt/backsaide2`, start wrapper and key `/usr/local/lib/backsaide2` (root),
  settings `/etc/backsaide` (`domain`, `proxy-secret`, `nginx-proxy-secret.conf`, `nginx-auto`), drop-ins
  `/etc/systemd/system/backsaide2.service.d/` (`proxy.conf`, `proxy-secret.conf`, `home.conf`, `cert.conf`,
  `node.conf`), data `/var/lib/backsaide2`, backup `/var/backups/backsaide2`.
- Log: `sudo journalctl -u backsaide2 -n 50`. Status: `systemctl is-active backsaide2`.
- Direct mode certificate: acme.sh in `/opt/backsaide-acme`, `sudo backsaide2-cert` renews by hand, timer
  `backsaide2-cert.timer` every 12 h. Firewall `ufw` is opened by the installer when active; a hoster's firewall in
  the customer panel is the person's job (80 and 443).
- Node: Debian 12 / Ubuntu 24.04 apt has Node 18; the installer puts Node 22 into `/opt/nodejs` (x64, arm64 only).
- Update: browser, or rerun the new package's `install.sh` (same answers). A proxy setup keeps
  `proxy-secret.conf` on rerun; an installer-made nginx gets the include line automatically (8.2).
- Uninstall: `sudo bash uninstall.sh`. Asks "Weiter?", then "Auch alle Notizen und Sicherungen löschen?" and
  "Wirklich ...?" (both `j` needed to delete). Keeps `/opt/nodejs`. Removes only nginx files it made itself
  (`/etc/backsaide/nginx-auto`). 8.2.2: if the person's own nginx still includes
  `/etc/backsaide/nginx-proxy-secret.conf`, that file stays as an empty placeholder and the uninstaller names the
  config file; the person deletes the `include` line, runs `sudo nginx -t && sudo systemctl reload nginx`, then
  `sudo rm -rf /etc/backsaide`. It runs `nginx -t` at the end and says whether nginx is fine.
- Without "löschen", data stays in `/var/lib/backsaide2` and `/var/backups/backsaide2`; a later install takes it over
  with the old key.

## Mac (package Mac; macOS 12+)

- Start: `sudo bash install.sh`. Install log `/usr/local/var/log/backsaide-install.log` (root only, holds the code).
- Setup code after a restart: `sudo cat /usr/local/var/backsaide2/einrichtungscode.txt`.
- launchd service `de.backsaide.server` (`/Library/LaunchDaemons/de.backsaide.server.plist`), user `_backsaide`,
  own Node `/usr/local/backsaide-node`, program `/usr/local/backsaide2`, data `/usr/local/var/backsaide2`, backup
  `/usr/local/var/backsaide2-sicherung`, proxy secret `/usr/local/etc/backsaide/proxy-secret`.
- Log: `sudo tail -n 50 /usr/local/var/log/backsaide2.log`. Restart: `sudo launchctl kickstart -k system/de.backsaide.server`.
- Direct mode: the server gets its Let's Encrypt certificate itself (port 80 needed). macOS application firewall:
  the installer allows Node.
- MacBook in home-network mode: reachable in every Wi-Fi it joins; set up right away and stop the service when away:
  `sudo launchctl bootout system /Library/LaunchDaemons/de.backsaide.server.plist`
  (start: `sudo launchctl bootstrap system ...`). Prevent sleep for a server Mac.
- Update: browser or rerun `install.sh`; the secret setting is kept on rerun.
- Uninstall (since 8.2.2): `sudo bash uninstall.sh`; asks twice before deleting notes; removes service, program, own
  Node, settings with the secret, logs. The web server entry the person made stays: they remove it themselves
  (points to 127.0.0.1:8484, contains the `X-Backsaide-Proxy` line).

## Windows Server 2016+, Windows 10/11 (package MS)

- Start: double-click `BacksAIde-Server-Installer.cmd` (asks for admin rights). Install log
  `C:\ProgramData\backsAIde2\install.log` (admins only).
- Setup code after a restart: `C:\ProgramData\backsAIde2\data\einrichtungscode.txt` (admins only).
- Windows service "backsAIde", account `NT SERVICE\backsAIde`, delayed auto start, restarts after a crash. Folder
  `C:\ProgramData\backsAIde2` (`bin` with `service.conf`, `program`, `data`, `sicherung`, `logs`, `node`,
  `proxy-secret.txt`). The service program is compiled with the built-in `csc.exe` (.NET Framework 4.8 needed).
- Log: `C:\ProgramData\backsAIde2\logs\backsaide2.log` and `backsaide2.log.err`, plus Event Viewer (Application).
- Firewall rules made by the installer: "backsAIde HTTPS", "backsAIde HTTP (Zertifikat)" (direct) or
  "backsAIde Heimnetz" (private/domain profile, local subnet only). Home network with a network profile "Öffentlich":
  the person switches it to "Privates Netzwerk".
- Port check: `netstat -abno`; PID 4 / http.sys on 80/443 means IIS or another Windows web service.
- Update: browser or rerun the installer; the secret setting is kept.
- Uninstall: `BacksAIde-Server-Deinstallieren.cmd`; asks "Fortfahren?", removes service, firewall rules and program
  files; deletes the notes only if the person types `LÖSCHEN` (recommend a backup download first, and confirm with
  the person once more before they type it).

## NAS with Docker (packages NAS-Proxy, NAS-Direkt)

- Copy the **contents** of the package folder into e.g. `docker/backsaide`: `compose.yaml`, `system/`, `programm/`,
  `daten/`, `sicherung/`. Docker 20.10+. Image `node:22-bookworm-slim` from Docker Hub.
- NAS-Proxy: fill `BSA_PUBLIC_URL` (`"https://<domain>"`), port `127.0.0.1:8484` only, then the NAS reverse proxy
  (`webserver.md`). NAS-Direkt: `BSA_ACME_DOMAIN` and `BSA_PUBLIC_URL`, router 443 -> 8443 and 80 -> 8080; the log
  shows `certificate for <domain> stored`; without a domain it stops on purpose (`BSA_ACME_DOMAIN is empty`).
- Home network only: `compose-heimnetz.yaml` (own certificate, port 8443).
- Where the UI takes pasted YAML (QNAP, Asustor, TrueNAS, Unraid, OMV): all four volume paths absolute. If `daten`
  points to a non-empty foreign folder, backsAIde stops without changing anything.
- The folders `programm` and `daten` are handed to UID 61000 at the first start; share `docker/backsaide` with admins
  only. UID taken: set `BSA_UID`/`BSA_GID`.
- Setup code: container log, line `FIRST START. Setup code: ...` (the person reads it in the Docker UI). No device left:
  in the container terminal `node /opt/backsaide/nas-start.cjs pair` gives a pairing code.
- Update: browser (stored in `programm`, survives restarts). Node image: pull and recreate the project; data stays.
- Backup: folder `sicherung` (include it in the NAS backup).
- Uninstall: stop and delete the project; `docker/backsaide` stays until the person deletes it (as admin, because of
  UID 61000). Never `docker compose down -v` or delete the folder without the double confirmation.
- Not checked on every model: QNAP, UGREEN, Asustor, TerraMaster menus untested on real devices.

## Home network mode (all platforms)

Own certificate; the installer prints a fingerprint ("Fingerabdruck"), also shown in backsAIde under Menü, Schlüssel,
Reiter "Gerät verbinden". The browser warns once (Chrome/Edge: Erweitert, Weiter; Safari: Details einblenden, Website
besuchen) after comparing the fingerprint. Phone by QR code. Fixed IP for the server in the router recommended.
The claude.ai connector does not work; Claude Code / Claude Desktop on a PC in the same network do.
