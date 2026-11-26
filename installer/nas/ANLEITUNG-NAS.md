# backsAIde auf dem NAS einrichten
<!-- PROXY -->
**Paket NAS-Proxy** für Synology, QNAP, UGREEN, Asustor und TerraMaster: backsAIde läuft hinter dem Reverse-Proxy deines NAS, der das HTTPS-Zertifikat liefert.

Hast du Unraid, TrueNAS oder OpenMediaVault? Dann nimm das Paket **NAS-Direkt**.
<!-- /PROXY -->
<!-- DIREKT -->
**Paket NAS-Direkt** für Unraid, TrueNAS SCALE und OpenMediaVault (OMV): Diese Systeme haben keinen eingebauten Reverse-Proxy, deshalb holt backsAIde sein HTTPS-Zertifikat selbst bei Let's Encrypt.

Hast du Synology, QNAP, UGREEN, Asustor oder TerraMaster? Dann nimm das Paket **NAS-Proxy**.
<!-- /DIREKT -->

Hat dein NAS kein Docker, nimm einen Raspberry Pi 4 (Paket PI) oder einen kleinen Linux-Server zu Hause oder in der Cloud (Paket Lx).

Vorabversion: Diese Anleitung ist auf Testservern mit Docker geprüft, noch nicht auf jedem NAS-Modell. Bitte melde Abweichungen an info@backsaide.de.

## Bevor du anfängst
Für Claude und die Handy-App von unterwegs muss dein NAS aus dem Internet erreichbar sein. Prüfe drei Dinge:

1. **Eigene IPv4-Adresse:** Viele Glasfaser- und Kabelanschlüsse haben „DS-Lite“ und teilen sich eine IPv4-Adresse mit anderen Kunden. Dann ist eine Portfreigabe über IPv4 nicht möglich. Bei manchen Anbietern bekommst du auf Anfrage eine eigene (öffentliche) IPv4-Adresse. In der FRITZ!Box siehst du es unter „Internet, Online-Monitor“: steht dort „DS-Lite“, fehlt sie. Auch ohne DS-Lite kann sie fehlen (z. B. bei LTE/5G-Routern oder Starlink): Beginnt die IPv4-Adresse, die dein Router für das Internet anzeigt, mit 100.64 bis 100.127, 10., 172.16 bis 172.31 oder 192.168, oder weicht sie von der Adresse auf einer Seite wie „Wie ist meine IP“ ab, ist sie nicht öffentlich.
2. **Domain:** Du brauchst eine Adresse, die auf deinen Anschluss zeigt, zum Beispiel über den DDNS-Dienst deines NAS, deines Routers (MyFRITZ!) oder einen Anbieter wie ipv64.net.
<!-- PROXY -->
3. **Port 443 im Router:** Außen Port 443 (und 80 für das Zertifikat) muss auf dein NAS zeigen. Läuft an deinem Anschluss schon ein anderer Dienst auf 443, teilen sich beide den Reverse-Proxy des NAS. Läuft dein Proxy als Container (zum Beispiel Nginx Proxy Manager), siehe „Variante: vorhandener Proxy im Container“ unten.
<!-- /PROXY -->
<!-- DIREKT -->
3. **Ports im Router:** Außen Port 443 auf NAS-Port 8443 und außen Port 80 auf NAS-Port 8080 weiterleiten. Die NAS-Oberfläche auf 80/443 bleibt dabei unberührt. Läuft an deinem Anschluss schon ein anderer Dienst auf 443, zum Beispiel ein Nginx Proxy Manager, stellst du backsAIde mit dahinter: siehe „Variante: vorhandener Proxy im Container“ unten.
<!-- /DIREKT -->

Bei Servern im Rechenzentrum statt zu Hause gilt dasselbe für die Firewall des Anbieters: Port 80 und 443 müssen eingehend offen sein.

## Was im Paket ist
- `compose.yaml`: die Einrichtung für Docker.
- `compose-mit-proxy-container.yaml`: dieselbe Einrichtung hinter einem vorhandenen Proxy im Container (siehe „Variante“ unten).
- `system/`: Startdateien (werden nur gelesen).
- `programm/backsaide-server.cjs`: backsAIde selbst. Updates landen hier.
- `daten/`: deine Notizen, Schlüssel und Einstellungen. **Diesen Ordner sichern.**

Dein NAS lädt dazu das offizielle Node.js-Abbild `node:22-bookworm-slim` von Docker Hub. Es läuft auf Intel/AMD- und ARM-Geräten.

## Schritt 1: Ordner anlegen
1. Lege auf dem NAS einen Ordner an, zum Beispiel `docker/backsaide`.
2. Entpacke das ZIP und kopiere den **Inhalt** des enthaltenen Ordners hinein. Danach liegen `compose.yaml`, `system`, `programm` und `daten` direkt in `docker/backsaide`.

Beim ersten Start übergibt backsAIde die Ordner `programm` und `daten` an einen eigenen Benutzer (Nummer 61000) und sperrt beide für alle anderen. Das ist Absicht: Andere NAS-Konten sollen deine Notizen nicht lesen und das Programm nicht austauschen können. Auf Freigaben mit Windows-Rechten (ACL, z. B. bei Synology) können diese Rechte anders wirken; gib den Ordner `docker/backsaide` deshalb nur Administratoren frei. Ist die Nummer 61000 auf deinem NAS schon vergeben, setze in der `compose.yaml` bei `environment` zusätzlich `BSA_UID` und `BSA_GID` auf eine freie Nummer.

## Schritt 2: Adresse eintragen
<!-- PROXY -->
Trage in der `compose.yaml` bei `BSA_PUBLIC_URL` deine Adresse ein, zum Beispiel `"https://notizen.example.de"`.
<!-- /PROXY -->
<!-- DIREKT -->
Trage in der `compose.yaml` bei `BSA_ACME_DOMAIN` deine Domain ein (zum Beispiel `notizen.example.de`) und bei `BSA_PUBLIC_URL` dieselbe Adresse mit `https://` davor. Damit holt backsAIde ein Zertifikat bei Let's Encrypt; mit dem Eintragen stimmst du deren Bedingungen zu (https://letsencrypt.org/repository/). Deine Domain steht danach in öffentlichen Zertifikatsprotokollen.
<!-- /DIREKT -->

## Schritt 3: Container starten
<!-- PROXY -->
Lege in der Docker-Oberfläche deines NAS ein **Projekt** (bei Portainer: **Stack**) an, wähle den Ordner `docker/backsaide` und die vorhandene `compose.yaml`.

- **Synology:** Container Manager, Projekt, Erstellen, Pfad `docker/backsaide`, „Vorhandene docker-compose.yml verwenden“.
- **QNAP:** Container Station, Anwendungen, Erstellen, Inhalt der `compose.yaml` einfügen. Pfade bei `volumes` dann vollständig angeben, zum Beispiel `/share/Container/backsaide/daten:/data`.
- **UGREEN:** Docker, Projekt, Erstellen, Ordner wählen, `compose.yaml` übernehmen.
- **Asustor:** Portainer (aus dem App Central), Stacks, Add stack, Inhalt einfügen, Pfade vollständig angeben (zum Beispiel `/share/Docker/backsaide/daten:/data`).
- **TerraMaster:** Docker Manager, Projekt, Erstellen, Ordner und `compose.yaml` wählen.
<!-- /PROXY -->
<!-- DIREKT -->
Füge den Inhalt der `compose.yaml` in der Docker-Oberfläche ein und gib alle drei Pfade unter `volumes` vollständig an, zum Beispiel:

```
      - /mnt/user/appdata/backsaide/system:/opt/backsaide:ro
      - /mnt/user/appdata/backsaide/programm:/app
      - /mnt/user/appdata/backsaide/daten:/data
      - /mnt/user/appdata/backsaide/sicherung:/backup
```

- **TrueNAS SCALE (ab 24.10):** Apps, Discover Apps, Install via YAML, Inhalt einfügen, Pfade vollständig angeben (zum Beispiel `/mnt/tank/apps/backsaide/daten:/data`).
- **Unraid:** Plugin „Compose Manager“ installieren, neuen Stack anlegen, Inhalt einfügen, Pfade vollständig angeben (zum Beispiel `/mnt/user/appdata/backsaide/daten:/data`).
- **OpenMediaVault:** Plugin „openmediavault-compose“, Files, Hinzufügen, Inhalt einfügen, Pfade vollständig angeben.
<!-- /DIREKT -->

Wo du den Inhalt einfügst statt den Ordner zu wählen, müssen die vier Pfade unter `volumes` vollständig sein, sonst findet Docker die Ordner nicht. Prüfe sie genau: Zeigt `daten` auf einen Ordner, der nicht leer ist und nicht zu backsAIde gehört, bricht backsAIde ab, ohne etwas zu ändern. Die Meldung steht im Protokoll des Containers.

Docker auf dem NAS muss mindestens Version 20.10 sein (bei aktuellen NAS-Systemen der Fall).
<!-- PROXY -->

## Schritt 4: Reverse-Proxy einrichten
Lege eine Regel an: Quelle `HTTPS`, dein Name (zum Beispiel `notizen.example.de`), Port 443. Ziel `HTTP`, `127.0.0.1`, Port `8484` (nicht `localhost`, manche Proxys versuchen damit zuerst IPv6).

Wichtig in der Regel:
- WebSocket- bzw. Live-Verbindungen erlauben und Antworten nicht puffern.
- Zeitlimit mindestens 1 Stunde, Uploads bis 310 MB.
- Die Kopfzeile `X-Forwarded-For` mit der Adresse des Besuchers setzen (Wert z. B. `$proxy_add_x_forwarded_for` oder `$remote_addr`) und `X-Forwarded-Proto` auf `https` (bzw. `$scheme`) (bei Synology: „Benutzerdefinierte Kopfzeile“, „WebSocket“ und „Erstellen“). Eine vom Besucher mitgeschickte `X-Forwarded-For` darf der Proxy nicht unverändert durchreichen, sonst greift der Schutz gegen falsche Schlüssel nicht richtig.

Das kostenlose Let's-Encrypt-Zertifikat für deinen Namen holst du in den Sicherheits- bzw. Zertifikat-Einstellungen des NAS. Fehlt `X-Forwarded-Proto`, entstehen falsche `http://`-Adressen und die Anmeldung von Claude kann scheitern.

Geprüft ist dieser Schritt mit einem Standard-Reverse-Proxy; die Menüs und Möglichkeiten der Proxys von QNAP, UGREEN, Asustor und TerraMaster sind noch nicht auf echten Geräten geprüft. Bietet dein NAS keine eigenen Kopfzeilen oder keine WebSockets, nimm das Paket NAS-Direkt.
<!-- /PROXY -->
<!-- DIREKT -->

## Schritt 4: Zertifikat prüfen
Nach dem Start holt backsAIde das Zertifikat selbst. Im Protokoll des Containers steht dann `certificate for <deine Domain> stored` und `listening on 0.0.0.0:443 (HTTPS)`. Ohne Domain startet backsAIde in diesem Paket absichtlich nicht (Meldung `BSA_ACME_DOMAIN is empty`), damit nichts unverschlüsselt ins Internet geht. Klappt das Zertifikat nicht: Weiterleitung von außen Port 80 auf NAS-Port 8080 prüfen. backsAIde versucht es dann in Abständen von mindestens 10 Minuten erneut; bitte nicht ständig neu starten, denn Let's Encrypt sperrt nach wenigen Fehlversuchen pro Stunde und gibt für dieselbe Adresse höchstens 5 Zertifikate pro Woche aus. Das Zertifikat liegt im Ordner `daten`; behältst du ihn bei einer Neuinstallation, wird kein neues gebraucht.

Im Heimnetz erreichst du backsAIde über deine Domain nur, wenn dein Router das unterstützt (NAT-Loopback, bei der FRITZ!Box üblich). Über die NAS-IP und Port 8443 meldet der Browser einen Zertifikatsfehler.
<!-- /DIREKT -->

## Variante: vorhandener Proxy im Container
Läuft auf deinem NAS schon ein Reverse-Proxy als Container (Nginx Proxy Manager, SWAG, Traefik, Caddy) und belegt er 80 und 443, stellst du backsAIde mit dahinter; alle Dienste teilen sich Port 443. Geprüft mit Nginx Proxy Manager 2.17 und einer zweiten Webseite auf demselben Port.

1. `compose.yaml` umbenennen (z. B. in `compose-ohne-proxy.yaml`), dann `compose-mit-proxy-container.yaml` in `compose.yaml` umbenennen. Bei `BSA_PUBLIC_URL` deine Adresse eintragen.
2. Projekt starten. Es entsteht das Docker-Netz `backsaide-proxy`; backsAIde öffnet keinen Port nach außen.
3. Proxy-Container an dieses Netz hängen, **mit der festen Adresse `172.29.85.2`** (seit 8.2: backsAIde glaubt nur genau dieser Adresse die Besucheradresse): in seiner Compose-Datei beim Dienst
   ```yaml
   networks:
     default: {}
     backsaide-proxy:
       ipv4_address: 172.29.85.2
   ```
   und unten `networks: backsaide-proxy: external: true`, dann neu starten. Portainer: Container, „Connected networks“, `backsaide-proxy`, bei „IPv4 address“ `172.29.85.2`, „Join network“. Unraid: `docker network connect --ip 172.29.85.2 backsaide-proxy NAME-DES-PROXY-CONTAINERS` und unter „Settings, Docker“ (erweitert) „Preserve user defined networks“ auf „Yes“, damit es Updates übersteht. Nie ein großes gemeinsames Netz (z. B. „proxynet“) bei backsAIde eintragen. Wer schon eine ältere Fassung nutzt: in der `compose.yaml` von backsAIde `BSA_TRUSTED_PROXIES: 172.29.85.2` setzen, Proxy wie oben mit fester Adresse verbinden, beide neu starten.
4. Nginx Proxy Manager: „Proxy Hosts, Add Proxy Host“: deine Domain, Scheme `http`, Forward Hostname `backsaide`, Port `8484`, „Block Common Exploits“ und „Websockets Support“ an. SSL: „Request a new SSL Certificate“, „Force SSL“, „HTTP/2 Support“. Advanced:
   ```
   proxy_buffering off;
   proxy_read_timeout 3600s;
   client_max_body_size 310m;
   ```
5. Andere Proxys: Ziel `http://backsaide:8484`; Caddy `reverse_proxy backsaide:8484 { flush_interval -1 }`, SWAG `set $upstream_app backsaide; set $upstream_port 8484;`, Traefik Router auf Port 8484 des Containers `backsaide`.
6. Keine anderen Container in das Netz `backsaide-proxy` legen und die Adresse `172.29.85.2` nur dem Proxy geben: backsAIde glaubt ihr die Besucheradresse. Den Proxy nicht so einstellen, dass er Besucheradressen von beliebigen Absendern übernimmt (Traefik „insecure“, Caddy weite „trusted_proxies“). Steht Cloudflare davor, muss der Proxy die echte Besucheradresse von Cloudflare übernehmen.

## Schritt 5: Einrichten und Zugangsschlüssel holen
Beim ersten Start schreibt backsAIde einen **Einrichtungscode** in das Protokoll des Containers (Docker-Oberfläche, Container `backsaide`, Protokoll bzw. Log), zum Beispiel:

```
FIRST START. Setup code: ABCD-EFGH-JKMN
```

Öffne deine Adresse im Browser auf deinem Rechner und gib den Code ein. Dort bekommst du deinen Zugangsschlüssel: **aufschreiben oder als Datei speichern**, dann gleich damit anmelden und die Zwei-Faktor-Anmeldung einrichten. Der Schlüssel wird nur an deinen Browser übertragen und nirgends auf dem NAS gespeichert. Der Code gilt einmal; startet der Container vor der Einrichtung neu, steht ein neuer Code im Protokoll.

Kein Gerät mehr angemeldet? Im Terminal des Containers erzeugt dieser Befehl einen Koppelcode (er läuft als backsAIde-Benutzer, nie als Administrator):

```
node /opt/backsaide/nas-start.cjs pair
```

## Updates
backsAIde sucht nur auf Knopfdruck nach Updates (im Browser unter Menü, Einstellungen, Reiter „Update“, „Nach Update suchen“). Von sich aus fragt der Server nie nach. Das Update ist signiert, wird im Ordner `programm` gespeichert und bleibt auch nach einem Neustart erhalten. Startet eine neue Version dreimal nicht, kehrt backsAIde von selbst zur vorherigen zurück.

Das Node.js-Abbild aktualisierst du in der Docker-Oberfläche („Abbild aktualisieren“ bzw. „Pull“ und Projekt neu erstellen). Deine Daten bleiben dabei im Ordner `daten`.

## Sicherung
backsAIde schreibt jeden Tag selbst eine geprüfte Sicherung in den Ordner `sicherung` (das vierte Volume, `./sicherung:/backup`). Ab Werk bleiben die neuesten 14; einstellbar im Browser unter Menü, Über backsAIde und Export (dort auch das Angebot, ältere zu löschen). Sichere zusätzlich den Ordner `sicherung` mit der Sicherungsfunktion deines NAS auf ein anderes Gerät; diese Dateien sind immer vollständig, das Projekt muss dafür nicht gestoppt werden. Im Browser lädst du unter Menü, Über backsAIde und Export, Sicherung jederzeit dieselbe Sicherung als Datei herunter. Alle Notizen darin sind verschlüsselt.

## Lizenz
backsAIde ist freie Software unter der GNU Affero General Public License, Version 3 oder später (AGPL-3.0-or-later), kostenlos für alle, auch für Firmen. Ohne Gewährleistung, soweit gesetzlich zulässig; die gesetzliche Haftung für Vorsatz und grobe Fahrlässigkeit, für Schäden an Leben, Körper oder Gesundheit und nach dem Produkthaftungsgesetz bleibt unberührt. Kein Support-Versprechen, Updates freiwillig, ohne Zusage. Keine Telemetrie. Die Server-ID liegt im Ordner `daten`. Löschst du ihn, sind auch alle Notizen weg.

## Deinstallieren
Projekt in der Docker-Oberfläche stoppen und löschen. Der Ordner `docker/backsaide` mit deinen Daten bleibt erhalten, bis du ihn selbst löschst. Weil `daten` dem Benutzer 61000 gehört, löschst du ihn am einfachsten als Administrator.

---
Synology, QNAP, UGREEN, Asustor, TerraMaster, TrueNAS, Unraid, OpenMediaVault, Portainer, Docker, Node.js, FRITZ!Box, MyFRITZ!, ipv64.net und Let's Encrypt sind Marken ihrer jeweiligen Inhaber. Sie werden nur beschreibend genannt; backsAIde steht in keiner Verbindung zu diesen Anbietern.
