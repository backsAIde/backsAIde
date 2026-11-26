# Setting up backsAIde on a NAS
<!-- PROXY -->
**Package NAS-Proxy** for Synology, QNAP, UGREEN, Asustor and TerraMaster: backsAIde runs behind the reverse proxy of your NAS, which provides the HTTPS certificate.

Do you have Unraid, TrueNAS or OpenMediaVault? Then take the package **NAS-Direkt**.
<!-- /PROXY -->
<!-- DIREKT -->
**Package NAS-Direkt** for Unraid, TrueNAS SCALE and OpenMediaVault (OMV): these systems have no built-in reverse proxy, so backsAIde gets its HTTPS certificate from Let's Encrypt itself.

Do you have Synology, QNAP, UGREEN, Asustor or TerraMaster? Then take the package **NAS-Proxy**.
<!-- /DIREKT -->

If your NAS has no Docker, use a Raspberry Pi 4 (package PI) or a small Linux server at home or in the cloud (package Lx).

Pre-release: this guide has been checked on test servers with Docker, not yet on every NAS model. Please report differences to info@backsaide.de.

## Before you start
For Claude and the phone app on the go, your NAS must be reachable from the internet. Check three things:

1. **Own IPv4 address:** many fibre and cable connections use "DS-Lite" and share one IPv4 address with other customers. Port forwarding over IPv4 is then impossible. Some providers give you your own (public) IPv4 address on request. On a FRITZ!Box, look under "Internet, Online Monitor": if it says "DS-Lite", you do not have one. It can be missing without DS-Lite as well (e.g. LTE/5G routers or Starlink): if the IPv4 address your router shows for the internet starts with 100.64 to 100.127, 10., 172.16 to 172.31 or 192.168, or differs from the address on a "what is my IP" page, it is not public.
2. **Domain:** you need an address that points to your connection, for example through the DDNS service of your NAS, your router (MyFRITZ!) or a provider such as ipv64.net.
<!-- PROXY -->
3. **Port 443 in the router:** outside port 443 (and 80 for the certificate) must point to your NAS. If another service already uses 443 at your connection, both share the NAS reverse proxy. If your proxy runs as a container (for example Nginx Proxy Manager), see “Variant: existing proxy in a container” below.
<!-- /PROXY -->
<!-- DIREKT -->
3. **Ports in the router:** forward outside port 443 to NAS port 8443 and outside port 80 to NAS port 8080. The NAS interface on 80/443 stays untouched. If another service already uses 443 at your connection, for example a Nginx Proxy Manager, put backsAIde behind it as well: see “Variant: existing proxy in a container” below.
<!-- /DIREKT -->

For servers in a data centre instead of at home, the same applies to the provider's firewall: ports 80 and 443 must be open for incoming traffic.

## What is in the package
- `compose.yaml`: the Docker setup.
- `compose-mit-proxy-container.yaml`: the same setup behind an existing proxy in a container (see “Variant” below).
- `system/`: start files (read only).
- `programm/backsaide-server.cjs`: backsAIde itself. Updates are stored here.
- `daten/`: your notes, keys and settings. **Back this folder up.**

Your NAS loads the official Node.js image `node:22-bookworm-slim` from Docker Hub. It runs on Intel/AMD and ARM devices.

## Step 1: Create the folder
1. Create a folder on the NAS, for example `docker/backsaide`.
2. Unpack the ZIP and copy the **contents** of the folder inside it into it, so that `compose.yaml`, `system`, `programm` and `daten` sit directly in `docker/backsaide`.

On the first start backsAIde hands the folders `programm` and `daten` to its own user (number 61000) and locks both for everybody else. This is on purpose: other NAS accounts shall neither read your notes nor replace the program. On shares with Windows permissions (ACL, e.g. Synology) these rights may act differently, so share the folder `docker/backsaide` with administrators only. If the number 61000 is already taken on your NAS, add `BSA_UID` and `BSA_GID` with a free number under `environment` in `compose.yaml`.

## Step 2: Enter your address
<!-- PROXY -->
In `compose.yaml`, enter your address at `BSA_PUBLIC_URL`, for example `"https://notes.example.com"`.
<!-- /PROXY -->
<!-- DIREKT -->
In `compose.yaml`, enter your domain at `BSA_ACME_DOMAIN` (for example `notes.example.com`) and the same address with `https://` in front at `BSA_PUBLIC_URL`. backsAIde then gets a certificate from Let's Encrypt; by entering the domain you accept their terms (https://letsencrypt.org/repository/). Your domain then appears in public certificate logs.
<!-- /DIREKT -->

## Step 3: Start the container
<!-- PROXY -->
In the Docker interface of your NAS create a **project** (Portainer: **stack**) with the folder `docker/backsaide` and the existing `compose.yaml`.

- **Synology:** Container Manager, Project, Create, path `docker/backsaide`, "Use existing docker-compose.yml".
- **QNAP:** Container Station, Applications, Create, paste the contents of `compose.yaml`, then give full paths in `volumes`, e.g. `/share/Container/backsaide/daten:/data`.
- **UGREEN:** Docker, Project, Create, choose the folder, take over `compose.yaml`.
- **Asustor:** Portainer (from App Central), Stacks, Add stack, paste the contents, full paths (e.g. `/share/Docker/backsaide/daten:/data`).
- **TerraMaster:** Docker Manager, Project, Create, choose folder and `compose.yaml`.
<!-- /PROXY -->
<!-- DIREKT -->
Paste the contents of `compose.yaml` into the Docker interface and give all three paths under `volumes` in full, for example:

```
      - /mnt/user/appdata/backsaide/system:/opt/backsaide:ro
      - /mnt/user/appdata/backsaide/programm:/app
      - /mnt/user/appdata/backsaide/daten:/data
```

- **TrueNAS SCALE (24.10 or newer):** Apps, Discover Apps, Install via YAML, paste the contents, full paths (e.g. `/mnt/tank/apps/backsaide/daten:/data`).
- **Unraid:** install the plugin "Compose Manager", add a new stack, paste the contents, full paths (e.g. `/mnt/user/appdata/backsaide/daten:/data`).
- **OpenMediaVault:** plugin "openmediavault-compose", Files, Add, paste the contents, full paths.
<!-- /DIREKT -->

Wherever you paste the contents instead of choosing the folder, the three paths under `volumes` must be full paths, otherwise Docker cannot find the folders. Check them carefully: if `daten` points to a folder that is not empty and does not belong to backsAIde, backsAIde stops without changing anything. The message is in the container log.

Docker on the NAS must be version 20.10 or newer (true for current NAS systems).
<!-- PROXY -->

## Step 4: Set up the reverse proxy
Create a rule: source `HTTPS`, your name (e.g. `notes.example.com`), port 443. Destination `HTTP`, `127.0.0.1`, port `8484` (not `localhost`, some proxies try IPv6 first with it).

Important in the rule:
- Allow WebSocket/live connections and do not buffer responses.
- Timeout at least 1 hour, uploads up to 310 MB.
- Set the header `X-Forwarded-For` to the visitor address (value e.g. `$proxy_add_x_forwarded_for` or `$remote_addr`) and `X-Forwarded-Proto` to `https` (or `$scheme`) (Synology: "Custom Header", "WebSocket" and "Create"). The proxy must not pass on an `X-Forwarded-For` sent by the visitor unchanged, otherwise the protection against wrong keys does not work properly.

Get the free Let's Encrypt certificate for your name in the security or certificate settings of the NAS. Without `X-Forwarded-Proto`, wrong `http://` addresses appear and the Claude sign-in can fail.

This step is checked with a standard reverse proxy; the menus and options of the QNAP, UGREEN, Asustor and TerraMaster proxies are not yet checked on real devices. If your NAS offers no custom headers or no WebSockets, take the package NAS-Direkt.
<!-- /PROXY -->
<!-- DIREKT -->

## Step 4: Check the certificate
After the start backsAIde gets the certificate itself. The container log then shows `certificate for <your domain> stored` and `listening on 0.0.0.0:443 (HTTPS)`. Without a domain backsAIde deliberately does not start in this package (message `BSA_ACME_DOMAIN is empty`), so nothing goes to the internet unencrypted. If the certificate fails, check the forwarding of outside port 80 to NAS port 8080. backsAIde then retries at intervals of at least 10 minutes; please do not keep restarting, because Let's Encrypt blocks after a few failed attempts per hour and issues at most 5 certificates per week for the same address. The certificate is stored in the folder `daten`; if you keep it when reinstalling, no new one is needed.

At home you reach backsAIde through your domain only if your router supports it (NAT loopback, usual on a FRITZ!Box). Through the NAS IP and port 8443 the browser reports a certificate error.
<!-- /DIREKT -->

## Variant: existing proxy in a container
If a reverse proxy already runs as a container on your NAS (Nginx Proxy Manager, SWAG, Traefik, Caddy) and holds 80 and 443, put backsAIde behind it as well; all services share port 443. Checked with Nginx Proxy Manager 2.17 and a second website on the same port.

1. Rename `compose.yaml` (e.g. to `compose-ohne-proxy.yaml`), then rename `compose-mit-proxy-container.yaml` to `compose.yaml`. Enter your address at `BSA_PUBLIC_URL`.
2. Start the project. It creates the Docker network `backsaide-proxy`; backsAIde opens no port to the outside.
3. Connect the proxy container to this network, **with the fixed address `172.29.85.2`** (since 8.2 backsAIde believes the visitor address only from exactly this address): in its compose file add to the service
   ```yaml
   networks:
     default: {}
     backsaide-proxy:
       ipv4_address: 172.29.85.2
   ```
   and `networks: backsaide-proxy: external: true` at the bottom, then restart it. Portainer: container, “Connected networks”, `backsaide-proxy`, “IPv4 address” `172.29.85.2`, “Join network”. Unraid: `docker network connect --ip 172.29.85.2 backsaide-proxy NAME-OF-THE-PROXY-CONTAINER` and set “Preserve user defined networks” to “Yes” under “Settings, Docker” (advanced) so it survives updates. Never enter a big shared network (e.g. “proxynet”) for backsAIde. Already using an older version: set `BSA_TRUSTED_PROXIES: 172.29.85.2` in backsAIde's `compose.yaml`, connect the proxy with the fixed address as above, restart both.
4. Nginx Proxy Manager: “Proxy Hosts, Add Proxy Host”: your domain, scheme `http`, forward hostname `backsaide`, port `8484`, “Block Common Exploits” and “Websockets Support” on. SSL: “Request a new SSL Certificate”, “Force SSL”, “HTTP/2 Support”. Advanced:
   ```
   proxy_buffering off;
   proxy_read_timeout 3600s;
   client_max_body_size 310m;
   ```
5. Other proxies: target `http://backsaide:8484`; Caddy `reverse_proxy backsaide:8484 { flush_interval -1 }`, SWAG `set $upstream_app backsaide; set $upstream_port 8484;`, Traefik router to port 8484 of the container `backsaide`.
6. Put no other containers on the network `backsaide-proxy` and give the address `172.29.85.2` to the proxy only: backsAIde believes the visitor address from it. Do not configure the proxy to accept visitor addresses from any sender (Traefik “insecure”, Caddy wide “trusted_proxies”). If Cloudflare sits in front, the proxy has to take the real visitor address from Cloudflare.

## Step 5: Set up and get your access key
On the first start backsAIde writes a **setup code** to the log of the container (Docker interface, container `backsaide`, log), for example:

```
FIRST START. Setup code: ABCD-EFGH-JKMN
```

Open your address in the browser on your computer and enter the code. There you get your access key: **write it down or save it as a file**, then sign in with it right away and set up two-factor sign-in. The key is sent only to your browser and is stored nowhere on the NAS. The code works once; if the container restarts before setup, a new code is in the log.

No device signed in any more? In the terminal of the container this command makes a pairing code (it runs as the backsAIde user, never as administrator):

```
node /opt/backsaide/nas-start.cjs pair
```

## Updates
backsAIde announces new versions itself. The update is signed, stored in the folder `programm` and kept across restarts. If a new version fails to start three times, backsAIde goes back to the previous one by itself.

You update the Node.js image in the Docker interface ("update image" or "pull" and recreate the project). Your data stays in the folder `daten`.

## Backup
Back up the folder `daten` regularly with the backup function of your NAS, ideally to another device. The notes in it are encrypted. The safest backup is taken while the project is briefly stopped.

## Licence
backsAIde is free software under the GNU Affero General Public License, version 3 or later (AGPL-3.0-or-later), free of charge for everyone, companies included. No warranty, to the extent permitted by law; statutory liability for intent and gross negligence, for injury to life, body or health and under the German Product Liability Act remains unaffected. No promise of support; updates are voluntary, without commitment. No telemetry. The server ID is stored in the folder `daten`. If you delete it, all notes are gone as well.

## Uninstall
Stop and delete the project in the Docker interface. The folder `docker/backsaide` with your data stays until you delete it yourself. Because `daten` belongs to user 61000, it is easiest to delete it as administrator.

---
Synology, QNAP, UGREEN, Asustor, TerraMaster, TrueNAS, Unraid, OpenMediaVault, Portainer, Docker, Node.js, FRITZ!Box, MyFRITZ!, ipv64.net and Let's Encrypt are trademarks of their respective owners. They are named for description only; backsAIde is not affiliated with these companies.
