# Web server blocks for backsAIde 8.2.x

backsAIde behind a web server listens on `http://127.0.0.1:8484` and has `BSA_PUBLIC_URL=https://<domain>` and
`BSA_TRUST_PROXY=1`. The installer prints the filled-in block (source: `files/proxy-guide.sh` on Linux and Mac,
`install.ps1` on Windows). Prefer the block the installer printed; use these to compare and to spot what is missing.
`<domain>` is the person's domain, `<SECRET>` the proxy secret the installer printed. Never type the secret into chat,
notes or tickets; the person pastes it.

Required in every variant: Host unchanged, `X-Forwarded-Proto https`, `X-Forwarded-For` whose last entry is the
address the web server itself saw, WebSocket, no buffering, timeouts >= 1 h, uploads up to 310 MB (325058560 bytes),
`X-Backsaide-Proxy: <SECRET>`.

After adding the line with the secret: reload the web server, rerun the installer (or answer the installer's last
question with `j`). Only then does backsAIde require it (`BSA_PROXY_SECRET_FILE`). Before that the log warns; that is
expected, not a reason to remove anything.

## nginx (Linux)

Once, `/etc/nginx/conf.d/backsaide-upgrade.conf`:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      '';
}
```

`/etc/nginx/sites-available/backsaide-<domain>.conf`:

```nginx
server {
    listen 80;
    server_name <domain>;
    client_max_body_size 310m;
    location / {
        proxy_pass http://127.0.0.1:8484;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        include /etc/backsaide/nginx-proxy-secret.conf;
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }
}
```

Then:

```
sudo ln -s /etc/nginx/sites-available/backsaide-<domain>.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install certbot python3-certbot-nginx     # if not there yet
sudo certbot --nginx -d <domain> --redirect
```

- The include file `/etc/backsaide/nginx-proxy-secret.conf` (root only, 0600) is written by the installer. Do not
  replace the include by the literal value on Linux.
- Since 8.2: if the installer set up nginx itself (7.5.1 option, listed in `/etc/backsaide/nginx-auto`), a rerun adds
  the include line on its own and tests nginx; on error it restores the old file.
- `X-Forwarded-Proto $scheme` is right because certbot turns the server block into HTTPS with a redirect. If the person
  keeps a separate `listen 443 ssl` block, the same `location /` belongs there.

## nginx (Mac with Homebrew, Windows)

Same block, but the secret inline instead of the include, and on Windows/own TLS a `listen 443 ssl` server with the
person's certificate paths:

```nginx
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Backsaide-Proxy "<SECRET>";
```

Homebrew paths: `/opt/homebrew/etc/nginx` (Apple chip) or `/usr/local/etc/nginx` (Intel). Windows: in `nginx.conf`,
section `http`; reload with `nginx -s reload`. Keep the config readable only by the person/admins.

## Apache 2.4.47 or newer

`/etc/apache2/sites-available/backsaide-<domain>.conf`:

```apache
<VirtualHost *:80>
    ServerName <domain>
    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:8484/ flushpackets=on timeout=3600 upgrade=websocket
    ProxyPassReverse / http://127.0.0.1:8484/
    RequestHeader set X-Forwarded-Proto "https"
    RequestHeader set X-Backsaide-Proxy "<SECRET>"
    LimitRequestBody 325058560
</VirtualHost>
```

```
sudo a2enmod proxy proxy_http proxy_wstunnel headers
sudo a2ensite backsaide-<domain>
sudo apache2ctl configtest && sudo systemctl reload apache2
sudo apt install certbot python3-certbot-apache    # if not there yet
sudo certbot --apache -d <domain> --redirect
```

mod_proxy appends the visitor address to `X-Forwarded-For` itself (last entry = real visitor), which is what
backsAIde reads. Windows Apache: `<VirtualHost *:443>` with `SSLEngine on` and the certificate files; modules
mod_proxy, mod_proxy_http, mod_proxy_wstunnel, mod_headers, mod_ssl.

## Caddy

In the Caddyfile (usually `/etc/caddy/Caddyfile`):

```caddy
<domain> {
    request_body {
        max_size 310MB
    }
    reverse_proxy 127.0.0.1:8484 {
        flush_interval -1
        header_up X-Backsaide-Proxy "<SECRET>"
    }
}
```

`sudo systemctl reload caddy` (Windows: `caddy reload`). Caddy gets the certificate itself and handles WebSocket and
`X-Forwarded-*` on its own. Do not widen Caddy's `trusted_proxies`.

## Traefik (file provider)

```yaml
http:
  routers:
    backsaide:
      rule: "Host(`<domain>`)"
      entryPoints: [websecure]
      service: backsaide
      tls:
        certResolver: <the person's resolver>
      middlewares: [backsaide-proxy]
  middlewares:
    backsaide-proxy:
      headers:
        customRequestHeaders:
          X-Backsaide-Proxy: "<SECRET>"
  services:
    backsaide:
      loadBalancer:
        servers:
          - url: "http://127.0.0.1:8484"
```

Never `forwardedHeaders.insecure` on the entry point. Traefik usually runs in Docker: see the Docker section.

## Web server in Docker (since 8.2 only with a fixed address)

Inside a container `127.0.0.1` is the container. Setup on a Linux host (Mac the same idea):

1. Own Docker network for the proxy, e.g. `172.29.86.0/24`, gateway `172.29.86.1`; the proxy container gets
   `ipv4_address: 172.29.86.2` in its compose file.
2. backsAIde listens on the gateway: in `/etc/systemd/system/backsaide2.service.d/proxy.conf`
   `Environment=BSA_HOST=172.29.86.1` and `Environment=BSA_TRUSTED_PROXIES=172.29.86.2`.
3. Proxy upstream `http://172.29.86.1:8484`.
4. `sudo systemctl daemon-reload && sudo systemctl restart backsaide2`.

Never the default bridge `172.17.0.1`, never a whole subnet: every container in it could fake visitor addresses.
Choose a subnet that does not clash with the LAN or VPN.

## NAS reverse proxy (package NAS-Proxy)

Rule: source HTTPS, `<domain>`, port 443; target HTTP, `127.0.0.1`, port `8484` (not `localhost`). Switch on
WebSocket, no buffering, timeout >= 1 h, uploads 310 MB, custom headers `X-Forwarded-For` = `$proxy_add_x_forwarded_for`
or `$remote_addr`, `X-Forwarded-Proto` = `https`. Synology: Systemsteuerung, Anmeldeportal, Erweitert, Reverse Proxy, "Benutzerdefinierte
Kopfzeile", "Erstellen", "WebSocket". The compose file trusts only the gateway `172.29.84.1` of its own network
(`BSA_TRUSTED_PROXIES`); if the subnet clashes, change subnet, gateway and `BSA_TRUSTED_PROXIES` together. The menus of
QNAP, UGREEN, Asustor and TerraMaster are not checked on real devices: say so. If the NAS proxy has no custom headers
or no WebSocket, take the NAS-Direkt package. The NAS packages have no proxy secret; they rely on the fixed address.

## Existing proxy container on the NAS (`compose-mit-proxy-container.yaml`)

backsAIde publishes no port, network `backsaide-proxy`, trusts only `172.29.85.2`. The proxy container joins that
network with exactly that address (compose: `networks: backsaide-proxy: ipv4_address: 172.29.85.2`, plus
`external: true`; Portainer: "Connected networks", IPv4 address; Unraid: `docker network connect --ip 172.29.85.2
backsaide-proxy <proxy>` and "Preserve user defined networks: Yes"). Target `http://backsaide:8484`. Nginx Proxy
Manager: Websockets Support on, SSL with Force SSL, Advanced:

```
proxy_buffering off;
proxy_read_timeout 3600s;
client_max_body_size 310m;
```

No other containers in `backsaide-proxy`. With Cloudflare in front, the proxy must take the real visitor address
from Cloudflare.

## IIS (Windows) - not tested on a real IIS

Tell the person plainly: this IIS part follows Microsoft's documentation but has not been tested on a real IIS. Check
each step in IIS Manager and report back what differs.

1. Install Microsoft's "URL Rewrite" and "Application Request Routing" (ARR). Windows feature "WebSocket-Protokoll"
   (Server Manager: Web Server, Application Development, WebSocket Protocol) for the live connections.
2. IIS Manager, server node, Application Request Routing Cache, Server Proxy Settings: "Enable proxy" on, "Response
   buffer threshold" 0, "Time-out (seconds)" 3600.
3. Own website for `<domain>` with an HTTPS binding (certificate, e.g. from win-acme), and in its folder this
   `web.config` (the installer prints it with the secret filled in):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <rule name="backsAIde" stopProcessing="true">
          <match url="(.*)" />
          <serverVariables>
            <set name="HTTP_X_FORWARDED_FOR" value="{REMOTE_ADDR}" />
            <set name="HTTP_X_FORWARDED_PROTO" value="https" />
            <set name="HTTP_X_BACKSAIDE_PROXY" value="<SECRET>" />
          </serverVariables>
          <action type="Rewrite" url="http://127.0.0.1:8484/{R:1}" />
        </rule>
      </rules>
    </rewrite>
    <security>
      <requestFiltering>
        <requestLimits maxAllowedContentLength="325058560" />
      </requestFiltering>
    </security>
  </system.webServer>
</configuration>
```

4. Once for the whole server (a site's web.config may not allow server variables: error 500.19 otherwise), in `cmd`
   as administrator:

```
%windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_FORWARDED_FOR']" /commit:apphost
%windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_FORWARDED_PROTO']" /commit:apphost
%windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/rewrite/allowedServerVariables /+"[name='HTTP_X_BACKSAIDE_PROXY']" /commit:apphost
%windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/proxy /preserveHostHeader:"True" /timeout:"01:00:00" /commit:apphost
```

   (IIS Manager alternative: server, URL Rewrite, "View Server Variables", "Add".) Without `preserveHostHeader`
   backsAIde gets the wrong name and the Claude login shows a wrong address.
5. The `web.config` contains the secret: NTFS rights for administrators (and the IIS worker identity) only.
6. The secret file is `C:\ProgramData\backsAIde2\proxy-secret.txt`; rerun the installer and answer `j` when the
   server variable is set.

## Other / unknown web server

HTTPS site for `<domain>`, everything to `http://127.0.0.1:8484`, headers Host = `<domain>`, X-Forwarded-For =
visitor address, X-Forwarded-Proto = https, X-Backsaide-Proxy = `<SECRET>`, no buffering (live updates over
`/v2/events`), timeout >= 1 h, uploads 310 MB, WebSocket (`Upgrade`, `Connection`). If the person does not know what
runs: ask whoever administers the server, do not guess.
