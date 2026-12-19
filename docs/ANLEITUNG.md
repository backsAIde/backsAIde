# backsAIde 2: Anleitung

> **Freie Software (ab 7.0):** backsAIde steht unter der GNU Affero General Public License, Version 3 oder (nach deiner Wahl) jeder späteren Version (AGPL-3.0-or-later, Datei `LICENSE.txt`). Nutzung, Weitergabe und Änderung sind für alle frei, auch für Firmen, ohne Gebühr. Es gibt keine Gewährleistung, soweit gesetzlich zulässig (AGPL Abschnitte 15 und 16); die gesetzliche Haftung für Vorsatz und grobe Fahrlässigkeit, für Schäden an Leben, Körper oder Gesundheit und nach dem Produkthaftungsgesetz bleibt unberührt. Kein Support-Versprechen, Updates freiwillig, ohne Zusage. Die Software sendet keine Telemetrie und keine Nutzungsdaten an den Rechteinhaber oder an Dritte. Quellcode: https://github.com/backsAIde/backsAIde. Sicherheitslücken bitte vertraulich melden (siehe `SECURITY.md`).

Alle Notizen liegen verschlüsselt auf EINEM Server. Handy, Browser, PC und Claude lesen und schreiben denselben Stand.

## 1. Server starten (Pi, PC oder Mac)

Voraussetzung: **Node.js 22.13 oder neuer** (seit 7.5.0; der Server speichert den Tresor-Chat im eingebauten SQLite von Node). Auf älterem Node startet der Server nicht, sondern meldet auf Deutsch und Englisch, welches Node fehlt. Die Installer (Linux, Mac, Windows-Server, Raspberry Pi) richten Node.js 22 selbst ein, das NAS nutzt das Image `node:22-bookworm-slim`. Wer von 7.4 aus per automatischem Update kommt und noch ein älteres Node hat (zum Beispiel ein Pi mit Node 18 oder 20): Der Dienst geht nach drei Fehlstarts von selbst auf das vorige Programm zurück; dann den Installer noch einmal ausführen, die Daten bleiben erhalten.

Zum Ausprobieren von Hand (ohne Installer, nur im eigenen Heimnetz):

```bash
BSA_DATA=$HOME/backsaide-daten BSA_PORT=8484 node backsaide-server.cjs
```

Beim allerersten Start erscheint ein **Einrichtungscode** (zum Beispiel `ABCD-EFGH-JKMN`; mit `BSA_SETUP_CODE_FILE` steht er nur in dieser Datei). Öffne die Adresse im Browser, gib den Code ein und du bekommst dort deinen Zugangsschlüssel: aufschreiben oder als Datei speichern. Auf dem Server wird er nicht gespeichert. Startet der Server vor der Einrichtung neu, gilt ein neuer Code.

**Mit dem Kunden-Installer (seit 2.8.0, nur Raspberry Pi 4):** Der Windows-Installer erzeugt den Erstschlüssel schon vor dem Schreiben der Karte und zeigt ihn einmal an (Adresse und Schlüssel). Außerdem wählst du ein eigenes Passwort für den Pi (Wartung per Remotedesktop; mindestens 12 Zeichen, Groß-/Kleinbuchstaben, Ziffer, Sonderzeichen). Alle Zugangsdaten schreibt der Installer auf Wunsch in eine einzige Datei (Standard: Desktop; Cloud-Ordner lehnt er ab). Er schreibt erst, wenn du die letzten 3 Zeichen zur Kontrolle eingegeben hast. Der Pi übernimmt den Schlüssel beim ersten Start (`BSA_PRESET_TOKEN_FILE`, 43 Zeichen base64url, falsches Format stoppt den Server), überschreibt die Übergabedatei und löscht sie. Bis dahin liegt der Schlüssel auf der Speicherkarte; auf Flash-Speicher bleiben technisch Spuren möglich, nur wer die Karte besitzt, kommt daran. Der Kunde braucht keinen Remotedesktop: nach 30 bis 60 Minuten die Adresse im Browser öffnen, Schlüssel eintragen, Zwei-Faktor einrichten. Weitere Geräte verbindest du ohne Kosten und ohne Code (Abschnitt 6). Der Installer ist **nur für den Raspberry Pi 4** (Pi 3, Pi 5, Zero, Pi 400: nicht unterstützt, nicht getestet).
Nach jedem Neustart bleibt der Server gesperrt, bis sich der erste Client mit einem gültigen Schlüssel meldet (der Datenschlüssel liegt nie auf der Platte).

Dauerbetrieb (Pi, Linux-Server): am besten mit dem Installer (Abschnitt 1a, Raspberry Pi mit dem Kunden-Installer). Wer von Hand einrichtet, nimmt `deploy/backsaide2.service` (eigener Dienstbenutzer `backsaide`, HTTPS, volle Härtung) zusammen mit dem Startprogramm `deploy/backsaide-run.sh` als `/usr/local/lib/backsaide2/backsaide-run`, daneben `verify-release.cjs` und `update-public-key.pem` (alles root-eigen): Das Startprogramm prüft vor jedem Start die Signatur des Programms. Der Installer `installer/linux/install.sh` zeigt die genauen Schritte.

**HTTPS (empfohlen, für Zugriff von außen Pflicht):** Mit `BSA_TLS_CERT` und `BSA_TLS_KEY` (Pfade zu Zertifikat und Schlüssel, beide Dateien müssen lesbar sein) spricht der Server nur noch HTTPS, es gibt keinen Klartext-Port. Ein erneuertes Zertifikat wird innerhalb einer Minute ohne Neustart übernommen; eine kaputte Datei wird ignoriert, das alte Zertifikat bleibt aktiv. Ohne diese Einstellung läuft der Server unverschlüsselt (HTTP), nur für das eigene Heimnetz oder hinter einem eigenen HTTPS-Vorsatz (Proxy). Hinter einem Proxy sieht der Server nur dessen Adresse, die Sperre nach Fehlversuchen greift dann für alle Besucher gemeinsam. Die Android-App akzeptiert nur noch HTTPS mit gültigem Zertifikat. Zertifikat besorgen: z. B. kostenlos bei Let's Encrypt per DNS-Prüfung (`acme.sh`).

Umgebungsvariablen: `BSA_DATA` (Datenordner), `BSA_PORT` (8484), `BSA_HOST` (0.0.0.0), `BSA_TLS_CERT`, `BSA_TLS_KEY`, `BSA_PUBLIC_URL`.

**`BSA_PUBLIC_URL` ist Pflicht für jeden Server, der aus dem Internet erreichbar ist** (zum Beispiel `BSA_PUBLIC_URL=https://notizen.meine-firma.de`, ohne Pfad). Ohne sie baut der Server seine eigene Adresse aus dem `Host`, den der Besucher schickt; Anmeldelinks, die Adresse für Claude (`/mcp`) und die Freigabe-Links könnten dann auf eine fremde Adresse zeigen. Alle Installer setzen sie selbst (Linux hinter einem Webserver, NAS mit Proxy: beim Einrichten eintragen).

## 1a. Cloudserver mit eigener Domain (Linux, seit 3.0)

Für einen Server bei einem Hoster (Debian oder Ubuntu) mit eigener Domain, zum Beispiel `notizen.meine-firma.de`. Die Domain muss schon auf den Server zeigen (DNS-Eintrag A/AAAA).

1. Paket `backsAIde-<Version>-Lx.tar.gz` auf den Server kopieren, entpacken: `tar -xzf backsAIde-*-Lx.tar.gz`
2. Starten: `cd backsAIde-*-Lx && sudo bash install.sh`
3. Der Installer fragt nach der Domain und prüft, ob Port 80/443 schon belegt ist:
   - **Kein Webserver:** backsAIde antwortet selbst auf 443 und holt das Zertifikat bei Let's Encrypt. Der Installer fragt, wie Let's Encrypt prüft (seit 7.5.1): **über Port 80** (Standard; Port 80 muss aus dem Internet erreichbar sein, auch bei jeder Erneuerung alle 60 bis 90 Tage) oder **über einen DNS-Eintrag** (Port 80 bleibt zu). Für den DNS-Weg gibst du den API-Schlüssel deines DNS-Anbieters ein: ipv64.net, DuckDNS, Cloudflare oder deSEC. Er wird beim Tippen nicht angezeigt, steht nicht im Protokoll und liegt danach nur in der Zertifikats-Verwaltung (acme.sh) auf dem Server, lesbar nur für root. Die Erneuerung läuft genauso automatisch.
   - **Webserver vorhanden** (zum Beispiel nginx für deine Webseite): Du wählst den Dienst (nginx, Apache, Caddy, Traefik, anderer, weiß nicht). backsAIde lauscht dann nur intern auf `127.0.0.1:8484`, und der Installer zeigt einen **fertig ausgefüllten Block** für deinen Webserver plus die Befehle für das Zertifikat (certbot). Den Eintrag machst du selbst; der Installer ändert nie etwas an einem Webserver, den du schon betreibst. Danach prüft er, ob backsAIde über die Domain antwortet und ob die Claude-Anmeldung die richtige Adresse zeigt.
   - **Gewählter Webserver fehlt (seit 7.5.1):** Wählst du nginx, Apache oder Caddy, ist er aber nicht installiert, sagt der Installer das sofort und bietet an: backsAIde ohne Webserver einrichten (empfohlen) oder, nur bei nginx, **nginx gleich mit installieren und einrichten**. Dann legt er nur eigene Dateien an (in `/etc/backsaide/nginx-auto` aufgeschrieben), fragt nach deiner Zustimmung zu den Nutzungsbedingungen von Let's Encrypt, holt das Zertifikat mit certbot und prüft am Ende selbst.
   - **Domain gehört schon einem anderen backsAIde (seit 7.5.1):** Antwortet unter der Domain bereits ein anderer backsAIde-Server, warnt der Installer: Zeigst du Domain oder Router um, ist der andere von außen nicht mehr erreichbar. Für einen zweiten Server eine eigene (Sub-)Domain nehmen.
4. Am Ende zeigt der Installer einen **Einrichtungscode** (zum Beispiel `ABCD-EFGH-JKMN`). Öffne die Adresse im Browser auf deinem eigenen Rechner, gib den Code ein und du bekommst deinen Zugangsschlüssel: **aufschreiben oder als Datei speichern**, dann gleich damit anmelden. Der Schlüssel wird nur an deinen Browser übertragen und nirgends auf dem Server gespeichert. Der Code gilt einmal; startet der Server vor der Einrichtung neu, gilt ein neuer Code (`sudo cat /var/lib/backsaide2/einrichtungscode.txt`).

**Wieder entfernen (seit 7.5.1):** Im entpackten Paket `sudo bash uninstall.sh`. Programm, Dienste, Einstellungen, Zertifikat und die gespeicherten Zugangsdaten für Let's Encrypt kommen weg. Deine Notizen und Sicherungen (`/var/lib/backsaide2`, `/var/backups/backsaide2`, verschlüsselt) bleiben, wenn du nicht zweimal ausdrücklich „löschen“ sagst; ein späterer Installer-Lauf übernimmt sie wieder. Einen Webserver, den du selbst eingerichtet hast, fasst der Deinstaller nicht an, nur die nginx-Dateien, die der Installer selbst angelegt hat. Node.js in `/opt/nodejs` bleibt.
**Seit 8.2.2:** Bindet deine eigene nginx-Einstellung noch `include /etc/backsaide/nginx-proxy-secret.conf;` ein, lässt der Deinstaller diese Datei leer stehen (sonst startet nginx beim nächsten Neuladen nicht mehr und mit ihm keine deiner anderen Seiten) und nennt dir die Datei, in der du die Zeile löschst. Danach `sudo nginx -t && sudo systemctl reload nginx` und zum Schluss `sudo rm -rf /etc/backsaide`. Auf einem **Raspberry Pi** aus dem backsAIde-Image nimmst du den Deinstaller aus dem Linux-Paket (`backsAIde-<Version>-Lx.tar.gz`); er entfernt dort auch die tägliche Sicherung und die Pi-Hilfsprogramme.

Wichtig hinter einem Webserver: Er muss `Host` (den echten Namen) und `X-Forwarded-For` (Adresse des Besuchers) weitergeben, `X-Forwarded-Proto` auf `https` setzen, Antworten nicht puffern (Live-Aktualisierung), WebSocket durchreichen (Kopfzeilen `Upgrade` und `Connection`; ohne sie öffnen Notizen nur langsam und das Agenten-Cockpit nicht), Zeitlimit mindestens 1 Stunde, Uploads bis 310 MB. Der Installer setzt dafür in backsAIde `BSA_PUBLIC_URL=https://<domain>` und `BSA_TRUST_PROXY=1`; beides gehört immer zusammen, sonst gelten alle Besucher als dieselbe Adresse und falsche Schlüssel eines Fremden sperren auch dich.

**Geheimnis zwischen Webserver und backsAIde (seit 8.2):** Bisher glaubte backsAIde jeder Verbindung von diesem Rechner selbst (127.0.0.1) die weitergegebene Besucheradresse; jedes Programm auf dem Server hätte sie vortäuschen können. Der Installer legt deshalb ein zufälliges Geheimnis an (`/etc/backsaide/proxy-secret`, nur root und der Dienst lesen es) und für nginx die Datei `/etc/backsaide/nginx-proxy-secret.conf` (nur root). Im nginx-Block steht dafür die Zeile `include /etc/backsaide/nginx-proxy-secret.conf;`, bei Apache, Caddy und Traefik zeigt der Installer die passende Zeile mit `X-Backsaide-Proxy` an. Hat der Installer nginx selbst eingerichtet, trägt er die Zeile beim Update selbst ein. Bei deinem eigenen Webserver fragt er am Ende, ob die Zeile drin ist; erst dann verlangt backsAIde das Geheimnis (`BSA_PROXY_SECRET_FILE`). Fehlt es, läuft alles wie bisher, aber im Protokoll steht eine Warnung. Nachrüsten: Zeile eintragen, Webserver neu laden, Installer noch einmal starten.

**Webserver in Docker (seit 8.2 nur mit fester Adresse):** Läuft der Webserver in einem Container, ist `127.0.0.1` der Container selbst. Gib dem Container dann in einem eigenen Docker-Netz eine feste Adresse (in seiner Compose-Datei `ipv4_address`, zum Beispiel `172.29.86.2` im Netz `172.29.86.0/24` mit Gateway `172.29.86.1`), lass backsAIde auf dem Gateway lauschen (`BSA_HOST=172.29.86.1`) und vertraue genau dieser einen Adresse (`BSA_TRUSTED_PROXIES=172.29.86.2`). Nicht die Standard-Brücke `172.17.0.1` und nie ein ganzes Netz eintragen: Sonst glaubt backsAIde jedem anderen Container darin die Besucheradresse. Das gilt auch für das NAS-Paket (`compose-mit-proxy-container.yaml`, Proxy mit fester Adresse `172.29.85.2`, siehe Anleitung des NAS-Pakets).

Beispiel nginx (der Installer füllt Domain und Port selbst ein):

```nginx
# einmalig, z. B. /etc/nginx/conf.d/backsaide-upgrade.conf
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      '';
}

server {
    listen 80;
    server_name notizen.meine-firma.de;
    client_max_body_size 310m;
    location / {
        proxy_pass http://127.0.0.1:8484;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        # seit 8.2: das Geheimnis für backsAIde (Datei legt der Installer an)
        include /etc/backsaide/nginx-proxy-secret.conf;
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }
}
```

Danach `sudo certbot --nginx -d notizen.meine-firma.de --redirect`, das ergänzt HTTPS. Claude verbindest du wie in Abschnitt 4 mit `https://notizen.meine-firma.de/mcp`.

## 1b. Server auf einem Mac (seit 4.0)

Paket `backsAIde-<Version>-Mac.tar.gz` (macOS 12 oder neuer, Apple-Chip oder Intel). Die Domain muss auf den Mac zeigen; zu Hause heißt das DynDNS und im Router die Ports 443 und 80 zum Mac weiterleiten.

1. Im Terminal entpacken: `tar -xzf backsAIde-*-Mac.tar.gz`
2. Starten: `cd backsAIde-*-Mac && sudo bash install.sh`
3. Wie unter Linux fragt der Installer nach der Domain und prüft, ob Port 80/443 belegt ist:
   - **Kein Webserver:** backsAIde antwortet selbst auf 443 und holt sein Zertifikat **selbst** bei Let's Encrypt (eigener Code im Server, keine Zusatzprogramme). Dafür stimmst du im Installer den Nutzungsbedingungen von Let's Encrypt zu; eine E-Mail-Adresse ist freiwillig. Port 80 muss erreichbar sein, auch für die Erneuerung (der Server prüft zweimal am Tag und erneuert 30 Tage vor Ablauf).
   - **Webserver vorhanden** (nginx, Apache, Caddy, Traefik, z. B. über Homebrew): ausgefüllter Block wie unter Linux; mit Homebrew liegen die Dateien unter `/opt/homebrew/etc` statt `/etc`. Seit 8.2 enthält der Block die Zeile mit `X-Backsaide-Proxy` und dem Geheimnis aus `/usr/local/etc/backsaide/proxy-secret` (lesbar nur für root und den Dienstbenutzer `_backsaide`), bei nginx direkt als `proxy_set_header`. Halte die Konfiguration deines Webservers deshalb nur für dich lesbar. Am Ende fragt der Installer, ob die Zeile eingetragen ist, und schaltet erst dann `BSA_PROXY_SECRET_FILE` im Dienst ein (wie unter Linux, Abschnitt 1a).
4. Fehlt Node.js 22.13 oder neuer, lädt der Installer Node.js 22 von nodejs.org nach `/usr/local/backsaide-node` und prüft die Prüfsumme.
5. backsAIde läuft als versteckter System-Benutzer `_backsaide` und startet über launchd mit dem Mac (auch ohne Anmeldung). Daten: `/usr/local/var/backsaide2`, Protokoll: `/usr/local/var/log/backsaide2.log`. Neu starten: `sudo launchctl kickstart -k system/de.backsaide.server`.
6. Am Ende zeigt der Installer einen **Einrichtungscode** (zum Beispiel `ABCD-EFGH-JKMN`). Öffne die Adresse im Browser auf deinem eigenen Rechner, gib den Code ein und du bekommst deinen Zugangsschlüssel: **aufschreiben oder als Datei speichern**, dann gleich damit anmelden. Der Schlüssel wird nur an deinen Browser übertragen und nirgends auf dem Server gespeichert. Der Code gilt einmal; startet der Server vor der Einrichtung neu, gilt ein neuer Code (`sudo cat /usr/local/var/backsaide2/einrichtungscode.txt`).

**Wieder entfernen (seit 8.2.2):** Im entpackten Paket `sudo bash uninstall.sh`. Dienst, Programm, das eigene Node.js von backsAIde, Einstellungen (mit dem Proxy-Geheimnis) und Protokolle kommen weg. Deine Notizen und Sicherungen (`/usr/local/var/backsaide2`, `/usr/local/var/backsaide2-sicherung`, verschlüsselt) bleiben, wenn du nicht zweimal ausdrücklich „löschen“ sagst; nur dann geht auch der versteckte Benutzer `_backsaide`. Einen Webserver, den du für backsAIde eingerichtet hast, fasst er nicht an: Dort den Eintrag für backsAIde selbst entfernen.

Der Mac darf nicht in den Ruhezustand gehen (Systemeinstellungen, Energie: „Ruhezustand verhindern“), sonst ist backsAIde dann nicht erreichbar.

## 1c. Server auf Windows (Windows Server 2016 oder neuer, auch Windows 10/11; seit 4.0)

Paket `backsAIde-<Version>-MS.zip`.

1. Entpacken und `BacksAIde-Server-Installer.cmd` doppelklicken (fragt nach Administratorrechten).
2. Der Installer fragt nach der Domain und prüft Port 80/443. Belegt **http.sys** den Port, läuft meist IIS:
   - **Kein Webserver:** backsAIde antwortet selbst auf 443 und holt sein Zertifikat selbst bei Let's Encrypt (wie beim Mac). Die Windows-Firewall bekommt Regeln für 443 und 80 („backsAIde HTTPS“, „backsAIde HTTP (Zertifikat)“).
   - **Webserver vorhanden:** Auswahl IIS, nginx, Apache, Caddy, anderer. Für IIS zeigt der Installer die nötige `web.config` (URL Rewrite und Application Request Routing von Microsoft, Proxy einschalten, Puffer 0, `preserveHostHeader`). Seit 8.2 enthalten alle Blöcke das Geheimnis für die Kopfzeile `X-Backsaide-Proxy` (bei IIS als Servervariable `HTTP_X_BACKSAIDE_PROXY`). Es liegt in `C:\ProgramData\backsAIde2\proxy-secret.txt` (nur SYSTEM und Administratoren, der Dienst darf es lesen). Halte `web.config` und die Konfiguration deines Webservers nur für Administratoren lesbar. Am Ende fragt der Installer, ob die Zeile eingetragen ist, und schaltet erst dann `BSA_PROXY_SECRET_FILE` im Dienst ein (wie unter Linux, Abschnitt 1a).
3. Fehlt Node.js 22.13 oder neuer, lädt der Installer Node.js 22 von nodejs.org nach `C:\ProgramData\backsAIde2\node` und prüft die Prüfsumme.
4. backsAIde läuft als **Windows-Dienst „backsAIde“** unter dem virtuellen Konto `NT SERVICE\backsAIde` (kein Passwort, nur für backsAIde; startet mit Windows, auch ohne Anmeldung, und nach einem Absturz neu). Das Dienstprogramm übersetzt der Installer aus `files\backsaide-service.cs` mit dem C#-Übersetzer von Windows (`csc.exe`). Entfernen: `BacksAIde-Server-Deinstallieren.cmd` (Notizen bleiben, außer man tippt LÖSCHEN). Ordner: `C:\ProgramData\backsAIde2` (nur SYSTEM, Administratoren und der Dienst haben Zugriff), Protokolle unter `logs`.
5. Am Ende zeigt der Installer einen **Einrichtungscode** (zum Beispiel `ABCD-EFGH-JKMN`). Öffne die Adresse im Browser auf deinem eigenen Rechner, gib den Code ein und du bekommst deinen Zugangsschlüssel: **aufschreiben oder als Datei speichern**, dann gleich damit anmelden. Der Schlüssel wird nur an deinen Browser übertragen und nirgends auf dem Server gespeichert. Der Code gilt einmal; startet der Server vor der Einrichtung neu, gilt ein neuer Code (Datei `C:\ProgramData\backsAIde2\data\einrichtungscode.txt`, nur für Administratoren lesbar).

**Feste IP-Adresse (alle Fassungen):** Hat der Anschluss eine feste IP, entfällt DynDNS. Beim Domain-Anbieter einmal einen A-Eintrag (und bei fester IPv6 einen AAAA-Eintrag auf den Server) anlegen; Portfreigaben 443 und 80 bleiben nötig. Eine IP ohne Domain reicht nicht (Zertifikat und Claude-Konnektor brauchen einen Namen). Der Pi-Installer arbeitet immer mit ipv64.net; das funktioniert auch mit fester IP.

## 2. Browser

`http://<Server>:8484` öffnen, Zugangsschlüssel eingeben. Der Browser bekommt nur ein gesichertes Cookie, der Schlüssel selbst wird nicht gespeichert. Die anderen Wege (Schlüssel aus Datei einlesen, Koppelcode, Schlüssel verloren) stehen hinter „Weitere Möglichkeiten“. Nach der Anmeldung zeigt die Startseite alle Notizen als Karten, links stehen die Ordner. Oben sind „Neue Notiz“ und die Suche, alles Weitere (Neuer Ordner, Übersicht, Papierkorb, Schlüssel, Einstellungen) im Menü.
Aussehen (hell/dunkel, Akzentfarbe, Schrift, Abstände, Rundung) unter Menü, Einstellungen, Allgemein. Die Wahl liegt auf dem Server.

**Zurück-Taste im Browser (seit 9.1):** Die Zurück-Taste des Browsers geht in backsAIde Schritt für Schritt zurück, wie die Zurück-Taste am Handy: Erst schließt sie ein offenes Menü, einen Dialog oder eine Seitenleiste, dann geht sie zur vorigen Notiz und zuletzt zur Notizenseite. Erst wenn nichts mehr offen ist, verlässt der Browser backsAIde.

**Ohne Verbindung im Browser (seit 9.1):** Bricht die Verbindung ab, kannst du trotzdem neue Notizen anlegen. Sie liegen nur im Arbeitsspeicher der Seite, nicht auf der Festplatte. Oben steht dann „Noch nicht gespeichert – Seite nicht schließen, bis die Verbindung zurück ist“, und der Browser fragt nach, bevor du die Seite schließt. Ist die Verbindung zurück, gehen die Notizen von selbst zum Server; gibt es den Namen dort schon, entsteht eine Kopie. Schließt du die Seite vorher, sind die neuen Notizen weg. Bestehende Notizen kannst du im Browser ohne Verbindung nicht ändern; dafür gibt es die Android-App.

**Erste Schritte und Erklärvideos (seit 9.1.19):** Oben steht der Knopf „Erste Schritte“ mit der Zahl der offenen Schritte: Zwei-Faktor einrichten, die App auf dem Handy, der PC im Browser. „Dorthin“ öffnet die passende Stelle, „Video“ zeigt ein kurzes Erklärvideo ohne Ton. Der Knopf verschwindet, sobald die drei Schritte erledigt sind. Kurze Videos gibt es auch direkt auf den Seiten: „Neues Gerät verbinden“, beim Agenten auf dem Probe-Server und auf der Seite „Einladung anfordern“. Die Videos sind im Server enthalten und zeigen nur Beispieldaten; beim Abspielen geht nichts an fremde Dienste.

## 3. Handy (Android)

`backsAIde-2.0.5.apk` installieren (aktualisiert die alte App, gleicher Signaturschlüssel). Serveradresse und Zugangsschlüssel eingeben.

**Wichtig bei der Serveradresse in der App:** Seit Version 2.9 läuft der Server auf dem Standardport 443, die Adresse braucht dann keinen Port, zum Beispiel `https://dein-name.ipv64.net`. Ältere Einrichtungen laufen noch auf Port 8443; dann gehört `:8443` in die Adresse. Probe: Die Adresse muss im Handy-Browser die Anmeldeseite zeigen.
Die App speichert alles verschlüsselt auf dem Handy, funktioniert offline und gleicht im Hintergrund alle 30 Sekunden ab (Benachrichtigung „Notizen werden im Hintergrund abgeglichen“ ist gewollt).
App-Sperre: nutzt PIN, Muster oder Fingerabdruck des Handys, nach 30 Sekunden im Hintergrund. Einstellbar unter Einstellungen, Reiter „Aussehen“.

### Notizen und Ordner anlegen

Links steht ein Baum wie im Explorer. Alles ist aufgeklappt: Ordner fett, Unterordner fett und eingerückt, Notizen nicht fett und noch weiter eingerückt. Es steht nichts zusätzlich unter den Namen.
- Erst der Ordner: „+ Ordner“ oben, Namen eingeben (Beispiel `Haus`). Der Ordner ist danach markiert.
- Dann der Eintrag: „+ Neu“ legt die Notiz immer im markierten Ordner an (das Eingabefeld nennt ihn). Ordner antippen markiert ihn, nochmal antippen hebt die Markierung auf, dann kommen neue Notizen ohne Ordner an die oberste Stelle. Unterordner mit Schrägstrich möglich (`Küche/Einkauf`).
- Ein neuer, noch leerer Ordner bleibt nur erhalten, wenn eine Notiz hineinkommt. Ordner sind keine eigenen Objekte, sie entstehen aus den Pfaden der Notizen und verschwinden mit der letzten Notiz.
- Falsche Schrägstriche (doppelt, am Anfang, Backslash) repariert die App selbst.
- Die Suche zeigt eine flache Trefferliste mit Ordnerangabe.
- Notizen verknüpfst du mit `[[Notizname]]` im Text. Die Ansicht „Übersicht“ zeigt je Oberordner die Zahl der Notizen und die Verbindungen zwischen den Ordnern, ohne Inhalt.

## 4. Claude anbinden

Für jedes Gerät einen eigenen Schlüssel erzeugen (Menü, Schlüssel, Reiter Geräte). Verlorene Schlüssel dort sperren.

**Claude Code am PC (empfohlen, ohne Node.js):** direkt über HTTPS. Eigener Schlüssel für diesen PC, weil jeder Schlüssel ein Gerät zählt.
```bash
claude mcp add --scope user --transport http backsaide https://<dein-name>/mcp --header "Authorization: Bearer <Schlüssel>"
```

Alternativ über die mitgelieferte Brücke (braucht Node.js 20 und die Datei backsaide-server.cjs auf dem PC):
```bash
claude mcp add --scope user --env BACKSAIDE_URL=https://<dein-name> --env BACKSAIDE_TOKEN=<Schlüssel> backsaide -- node /pfad/backsaide-server.cjs mcp
```

**Claude Desktop, claude.ai und Claude-App (einfachster Weg):** Eine Erweiterungsdatei gibt es nicht mehr. Siehe „Claude-App am Handy“ unten: Du trägst die Adresse deines Servers als eigenen Konnektor ein, Claude führt dich zur Anmeldeseite deines Servers.

**Claude Desktop von Hand (z. B. am Pi)**, in `claude_desktop_config.json`:
```json
{ "mcpServers": { "backsaide": { "command": "node", "args": ["/pfad/backsaide-server.cjs", "mcp"],
  "env": { "BACKSAIDE_URL": "https://<dein-name>", "BACKSAIDE_TOKEN": "<Schlüssel>" } } } }
```

**Lizenzstand für Claude (seit 7.0):** Claude sieht immer alle Werkzeuge, nichts wird gesperrt. Das Werkzeug `license_status` nennt Version, **Server-ID**, die Lizenz (freie Software, GNU AGPL-3.0) und den Link zum Quellcode. Ein Werkzeug zum Einlösen von Codes gibt es nicht mehr.

Werkzeuge für Claude: Notizen auflisten, zuletzt geändert, lesen, durchsuchen, anlegen (überschreibt nichts ohne Ausdruck), anhängen, Rückverweise.
Eine von Claude geschriebene Notiz erscheint sofort im Browser und nach spätestens 30 Sekunden auf dem Handy.

**Claude (claude.ai, Desktop, Android, iPhone) als Konnektor:** Anthropics Cloud verbindet sich mit deinem Server, nicht das Handy. Der Server muss dafür unter einer HTTPS-Adresse auf **Port 443** aus dem Internet erreichbar sein (Claude akzeptiert keinen anderen Port). Einrichten, am besten am PC im Browser, danach gilt es auch in der Claude-App am Handy: Einstellungen, Konnektoren, „Eigenen Konnektor hinzufügen“, Name `backsAIde`, Adresse `https://<dein-name>/mcp`, **keine** Zugangsdaten eintragen (Erweiterte Einstellungen leer lassen). Claude öffnet eine Seite deines Servers. Dort hast du zwei Wege (seit 7.5): **Einfach, ohne Schlüssel:** „Code anzeigen“ tippen. Die Seite zeigt einen kurzen Code (zum Beispiel `ABCD-EFGH`, gilt 5 Minuten und nur einmal). Öffne backsAIde auf einem Gerät, auf dem du schon angemeldet bist (Handy-App oder Browser), dann Menü, Schlüssel, Reiter „Claude“, „Anmeldung bestätigen“, den Code eingeben und „Prüfen“. Das Gerät zeigt, welches Programm anfragt (Name und Zeitpunkt, mit dem es sich bei deinem Server angemeldet hat), in welchem Browser und von welcher Internetadresse die Anmeldeseite geöffnet wurde und wie lange das her ist. Stimmt alles, gib den aktuellen 6-stelligen Code aus deiner Authenticator-App ein und tippe „Claude verbinden“; die Anmeldeseite geht nach wenigen Sekunden von selbst weiter. Der App-Code ist seit 7.5.1 immer nötig (ein Notfallcode gilt hier nicht): So reicht ein gestohlenes, entsperrtes Handy oder eine fremde Browser-Sitzung allein nicht, um Claude mit deinen Notizen zu verbinden. Hast du keine Zwei-Faktor-Anmeldung, geht dieser Weg nicht; melde dich dann mit Schlüssel an. **Wichtig:** Bestätige nur, wenn du selbst gerade an deinem eigenen Computer oder Handy Claude verbindest und genau dieser Code auf deiner Anmeldeseite steht. Niemand, auch kein Admin, fragt dich jemals nach diesem Code. Schickt dir jemand einen Code, liest ihn dir vor oder bittet dich, ihn zu bestätigen, tippe „Ablehnen“: Sonst bekäme dessen Claude Zugriff auf deine Notizen. Läuft dein Server hinter einem Webserver (Proxy) und ist dort `BSA_TRUST_PROXY=1` (bei einem Proxy auf einem anderen Rechner oder in Docker zusätzlich `BSA_TRUSTED_PROXIES`) nicht gesetzt, zeigt das Gerät statt der echten Internetadresse die des Proxys. **Mit Schlüssel anmelden** (wie bisher): Zugangsschlüssel (und Zwei-Faktor-Code, falls eingerichtet) eingeben. Danach in beiden Fällen „Erlauben“. **Danach in Claude noch die Werkzeug-Genehmigungen geben:** Beim Konnektor (Einstellungen, Konnektoren, backsAIde) für die Notiz-Werkzeuge (Notizen auflisten, lesen, suchen, schreiben, anhängen) „Erlauben“ bzw. „Immer erlauben“ wählen. Sonst fragt Claude bei jedem Zugriff nach oder kann die Notizen nicht benutzen. **Am Handy (Android, iPhone):** Den Konnektor am besten am PC einrichten; er erscheint danach von selbst in der Claude-App, sobald du dort mit demselben Konto angemeldet bist (App einmal schließen und neu öffnen). Im Chat unten links auf „+“ tippen, „Konnektoren“, backsAIde einschalten. Das Einschalten gilt je Unterhaltung. Hinzufügen direkt am Handy ist bei Anthropic noch im Test (Beta). Mit dem kostenlosen Claude-Plan ist nur ein eigener Konnektor möglich. Es entsteht ein eigener Schlüssel „Claude …“ im Reiter Geräte; dort sperrst du ihn jederzeit, dann ist Claude sofort draußen. Datenschutz: Was Claude liest, geht an Anthropic.

## 4a. Neues Gerät verbinden (QR-Code oder Koppelcode)

**Handy per QR-Code (seit 5.0):** Am PC im Browser unter **Menü, Schlüssel, Gerät verbinden** „Android-Handy“ oder „iPhone“ wählen. Es erscheint ein QR-Code. Mit der Handy-Kamera scannen und den Link öffnen:
- **Android:** Ist die App installiert, „In der App verbinden“ tippen. Die App zeigt Serveradresse und Code an und verbindet erst nach deinem Tippen auf „Verbinden“. Ist die App noch nicht installiert, lädt das Handy sie zuerst (Knopf „App laden“); danach den QR-Code noch einmal scannen.
- **iPhone:** Eine eigene iPhone-App gibt es nicht. „Jetzt verbinden“ meldet Safari direkt an. Für ein Symbol auf dem Home-Bildschirm danach „Teilen“, „Zum Home-Bildschirm“.

**Welche Adresse im QR-Code steht (seit 8.6):** Hat dein Server eine Internetadresse (eigene Domain mit Zertifikat), enthalten QR-Code und Koppel-Links immer diese Adresse, auch wenn du backsAIde am PC über die Heimnetz-Adresse geöffnet hast. So funktioniert das Handy danach auch unterwegs über mobile Daten. Dasselbe gilt für den Koppel-Text des Rechner-Agenten, den Koppel-Link für neue Benutzer, die Konnektor-Adresse für Claude, den Bewerbungslink und die Statusadresse. Welche Adresse gilt, zeigt **Verwaltung › Zustand** unter „Adresse zum Koppeln“. Steht dort „Keine bestätigte öffentliche Adresse“, nehmen die Links die Adresse, unter der du gerade angemeldet bist; Abhilfe: die Domain-Prüfung auf derselben Seite grün bekommen oder `BSA_PUBLIC_URL` setzen. Bei einem reinen Heimnetz-Server ändert sich nichts. Steht der Rechner-Agent im selben Heimnetz und erreicht er den Server über die Internetadresse nicht, trage im Koppel-Text die Heimnetz-Adresse ein oder schalte im Router „NAT-Loopback“ ein.

Der Code steht im Link hinter dem „#“: Browser schicken diesen Teil nie an den Server, er landet also in keinem Protokoll, und die Seite löscht ihn sofort aus der Adresszeile. Der QR-Code gilt 10 Minuten (auf einem Probe-Server 30 Minuten) und nur einmal; die Uhrzeit steht dabei. Bis er eingelöst ist, ist er ein Zugang: niemandem zeigen und nicht fotografieren lassen.

**Mit Koppelcode (ohne Kamera):** Auf einem schon angemeldeten Gerät unter **Menü, Schlüssel, Gerät verbinden** auf „Anderes Gerät (Code)“ tippen. Es erscheint ein Code wie `ABCD-EFGH` (10 Minuten gültig, auf einem Probe-Server 30 Minuten, nur einmal, höchstens 5 offen). Auf dem neuen Gerät bei der Anmeldung **„Mit Koppelcode anmelden“** wählen und den Code eingeben (Android-App zusätzlich die Serveradresse). Das neue Gerät bekommt dabei seinen **eigenen Schlüssel**, der auf dem Gerät bleibt. Der Server bremst Fehlversuche je Adresse und insgesamt.

**Notausgang auf dem Pi**, wenn kein Gerät mehr angemeldet ist (Handy weg): auf dem Pi
```bash
sudo -u backsaide BSA_DATA=/var/lib/backsaide2 node /opt/backsaide2/backsaide-server.cjs pair
```
Das gibt einen Koppelcode aus. Das geht nur, solange der Server **läuft und offen** ist. Nach einem Neustart des Servers ist er gesperrt, bis sich einmal ein Gerät mit einem gültigen Schlüssel meldet, denn die Notizen sind mit den Schlüsseln verschlüsselt. Ohne einen einzigen gültigen Schlüssel nach einem Neustart sind die Daten nicht zu öffnen.

## 4b. App vom Server laden und Signierschlüssel

Die Android-App gibt es unter `https://<dein-name>/download`. Sie wird mit einem eigenen geheimen Schlüssel signiert, der **nicht im Projektordner** liegt (eigener Ordner mit der Datei `signing.json` samt Passwort und `backsaide-release.p12`; welche Datei das Bauskript nimmt, legt die Umgebungsvariable `BSA_SIGNING` fest). **Diesen Ordner sichern.** Geht der Schlüssel verloren, lässt sich die App nie mehr aktualisieren, nur neu installieren. Fehlt die Datei beim Bauen, warnt das Skript und nimmt den alten öffentlichen Entwicklungsschlüssel: so gebaute Apps nie weitergeben. Eine App, die mit einem anderen Schlüssel signiert ist, lässt sich nicht über die alte installieren; dann die alte App zuerst entfernen und per Koppelcode neu verbinden (die Notizen liegen auf dem Server).

## 5. Alte Notizen übernehmen

```bash
BSA_OLD_TOKEN=<alter Schlüssel> BACKSAIDE_TOKEN=<neuer Schlüssel> node backsaide-server.cjs import http://<alter Server>:8484 http://<neuer Server>:8484
```
Vorhandene Notizen werden nicht überschrieben.

## 5a. Anhänge (seit 2.5.0)

Im Browser gibt es beim Schreiben den Knopf „Anhang“. Du kannst auch ein Bild in das Textfeld ziehen oder einfügen. Die Datei wird verschlüsselt auf dem Server abgelegt, im Text steht ein Verweis `![Name](bsa:…)`. Bilder (PNG, JPEG, GIF, WebP) erscheinen im Lesemodus. Alles andere (PDF, Word, SVG, HTML …) wird nur als Datei zum Herunterladen angeboten, nie im Browser ausgeführt.

- Grenzen: 50 MB je Datei, insgesamt 4 GB (einstellbar mit `BSA_FILES_MAX_MB`). Ist der Platz voll, lehnt der Server neue Dateien ab; Vorhandenes bleibt.
- Anhänge werden nicht gelöscht, auch nicht mit der Notiz (gleiche Datei = nur einmal gespeichert). Das ist Absicht, damit Versionen und Papierkorb nie ins Leere zeigen.
- Die Bilder werden nicht verändert. Fotos können Standortdaten (EXIF) enthalten. Willst du das nicht, entferne sie vor dem Hochladen.
- Claude kann Anhänge auflisten (`list_attachments`) und Bilder ansehen (`read_attachment`). Andere Dateien liest Claude nicht.
- Android: Die App zeigt Bilder an, solange sie online ist. Hochladen geht dort noch nicht, nur im Browser.
- Die Datensicherung (Abschnitt 7) enthält die Anhänge; sie brauchen Platz auf dem Stick.

## 5b. Notizen aus anderen Programmen übernehmen (seit 2.6.0, erweitert 2.7.0)

Das Importprogramm liest Obsidian-Ordner, Logseq-Graphen, Joplin (Markdown-Export und JEX), TextBundle, gewöhnliche Markdown-Ordner oder ZIP-Dateien und seit 2.7.0 auch Evernote (.enex), Notion (HTML- oder Markdown-Export als ZIP), Google Keep (Takeout-ZIP), Roam (JSON), Simplenote (JSON), Standard Notes (entschlüsselter Export) und einzelne HTML-Dateien. Bilder und Dateien werden als Anhänge mitgenommen. Es gibt zwei Wege: die Befehlszeile auf deinem PC (unten) und in den Einstellungen im Browser den Bereich "Notizen übernehmen" (Datei wählen, Trockenlauf, dann Import; bis 300 MB).

```bash
node backsaide-server.cjs import-vault <Ordner oder ZIP> --dry-run --report bericht.txt
```

1. **Immer zuerst mit `--dry-run`:** nichts wird geschrieben, du bekommst nur den Bericht. Dort steht: Quelldateien = übernommen + umgewandelt + übersprungen. Stimmt die Summe nicht, bricht das Programm ab.
2. Bericht lesen: „Übersprungen“ (zum Beispiel Programmdateien, leere Dateien) und „Hinweise“ (Links, die sich nicht auflösen ließen) sind das, was nicht sauber ankam.
3. Echt importieren (Schlüssel wie bei `import`): `BACKSAIDE_URL=https://… BACKSAIDE_TOKEN=<Schlüssel> node backsaide-server.cjs import-vault <Quelle>`. Ist Zwei-Faktor an, beim ersten Mal zusätzlich `BACKSAIDE_CODE=<6-stelliger Code>` setzen.
4. Am Ende liest das Programm jede Notiz vom Server zurück und vergleicht sie mit der Umwandlung („Gegenprobe“).

- Deine Originale werden nie verändert. Behalte sie, bis du alles geprüft hast.
- Eine Notiz, die es schon gibt, wird nie überschrieben: gleicher Inhalt zählt als vorhanden, anderer Inhalt kommt als „Name (Import).md“ daneben. Mehrfach importieren ist also ungefährlich.
- Wird umgewandelt: Bilder und Dateien werden Anhänge, Verweise `[Text](Notiz.md)` werden `[[Link]]`, Einbettungen `![[Notiz]]` werden Links, Logseq-Aufgaben werden Kontrollkästchen, Canvas-Dateien werden lesbare Notizen (Lage und Größe gehen verloren, das Original hängt an).
- Nicht übernommen: Plugin-Einstellungen, Logseq-Whiteboards, Dataview-Abfragen (bleiben als Text). Bear-Sicherungen mit SQLite-Datenbank werden abgelehnt (in Bear als Markdown oder TextBundle exportieren). Word-Dateien und Apple Notes gibt es nicht. Verschlüsselte Standard-Notes-Exporte werden gemeldet, nicht gelesen. Google Keep: archivierte und gelöschte Notizen bleiben standardmäßig draußen und stehen im Bericht. Roam: Anhänge in Roams Firebase-Speicher bleiben als Link (Hinweis im Bericht). Pro Quelldatei (zum Beispiel eine .enex mit vielen Notizen) steht im Bericht eine Sammelzeile mit den Zählern.
- Option `--dates` schreibt das Änderungsdatum der Quelldatei als `updated:` in den Kopf der Notiz.
- Fotos können Standortdaten enthalten; sie werden nicht verändert.

## 5d. Exportieren und Umzug in ein anderes Programm (seit 6.8)

backsAIde speichert in seinen eigenen Formaten (Notizen als Markdown, Pinnwände als `.pinnwand`, Ansichten als
`.ansicht`). Zum Weitergeben oder für einen Umzug exportierst du in die üblichen Formate. Exportiert wird immer nur, was
du lesen darfst: Notizen, Ordner und Anhänge, die für dich verborgen sind, kommen nie in eine Datei, und ein Link auf eine
verborgene Notiz sieht dort aus wie ein Link auf eine Notiz, die es nicht gibt. **Exportdateien sind nicht verschlüsselt.**

- **Eine Notiz:** Menü der Notiz (drei Punkte, „Exportieren …“) oder Befehlspalette „Notiz exportieren …“: Markdown
  (`.md`), reiner Text (`.txt`), Webseite (`.html`, eine Datei mit den Bildern, lädt nichts nach), PDF (über den
  Druckdialog, „Als PDF speichern“) und Word (`.docx`). Eingebettete Notizen stehen in Text, Word und Webseite mit darin.
- **Eine Pinnwand:** Knopf ⇩ der Pinnwand: Bild (PNG), Vektorbild (SVG), PDF, Obsidian-Canvas (`.canvas`) und eine
  Markdown-Gliederung.
- **Eine Ansicht:** Knopf „Exportieren“ über der Tabelle: CSV, Excel (`.xlsx`), Markdown-Tabelle, JSON, HTML-Tabelle,
  PDF und Obsidian-Base (`.base`). Exportiert werden die Zeilen, die du siehst (gleiche Suche und Sortierung), höchstens
  5.000. Zellen, die eine Tabellenkalkulation als Formel ausführen würde (`=`, `+`, `-`, `@` am Anfang), bleiben Text.
- **Ein Ordner:** Umschalt+Rechtsklick auf den Ordner in der Dateiliste oder der Knopf ⇩ oben in der Dateiliste (ohne gewählten
  Ordner: der ganze Tresor). Zur Wahl stehen dieselben Pakete wie beim Umzug.
- **Umzug des ganzen Tresors:** Einstellungen, Tresor, „Umzug in anderes Programm“. Ziel wählen, „Paket erstellen“:
  - *Obsidian:* ZIP entpacken, in Obsidian „Ordner als Tresor öffnen“. Pinnwände werden `.canvas`, Ansichten `.base`,
    Anhänge liegen im Ordner „Anhänge“.
  - *Logseq:* ZIP in einen leeren Ordner entpacken und in Logseq als Graph öffnen („Add a graph“). Tagesnotizen
    (`JJJJ-MM-TT`) kommen nach `journals`, alle anderen Seiten nach `pages`, Bilder nach `assets`, Eigenschaften stehen als
    `name:: wert` oben. Haben zwei Notizen denselben Namen, trägt die Seite ihren Ordner im Namen (`Ordner/Name`).
  - *Notion:* In Notion „Importieren“, dann die ZIP-Datei wählen (Ordner bleiben erhalten). Ansichten liegen als CSV
    bei und werden in Notion Datenbanken. Links zwischen Notizen sind relative Markdown-Links.
  - *Joplin:* ZIP entpacken, in Joplin „Datei, Importieren, MD - Markdown + Front Matter“ und den Ordner wählen. Ordner
    werden Notizbücher; Titel, Erstell- und Änderungsdatum und Tags stehen im Kopf jeder Notiz.
  - *Evernote:* Eine `.enex`-Datei; in Evernote „Datei, Notizen importieren“. Bilder und Anhänge sind in der Datei.
    Links zwischen Notizen bleiben als Text stehen (Evernote verknüpft Notizen über eigene Kennungen).
  - *Markdown mit Anhängen:* die Notizen als Markdown in ihren Ordnern, Pinnwände und Ansichten in den eigenen Formaten.
- In der Android-App öffnet sich zum Speichern der Dialog „Speichern unter“ des Systems. Pakete über 20 MB erstellst du
  im Browser.
- Gleichzeitig läuft je Person ein Export und auf dem Server höchstens zwei. Ein Export bricht nach 10 Minuten ab.
- Claude-Verbindungen können nicht exportieren.
- **Selbst prüfen:** Die Pakete folgen den öffentlichen Beschreibungen der Programme. Den echten Import in Obsidian,
  Logseq, Notion, Joplin und Evernote prüfst du am besten zuerst mit einem kleinen Ordner.

## 5e. Erweiterungen (seit 6.9)

Erweiterungen fügen Funktionen hinzu, ohne die Sicherheit aufzugeben: Im Browser und in der App läuft jede in einem
eigenen, abgeschotteten Rahmen ohne Zugriff auf die Seite, deine Anmeldung oder die App; auf dem Server läuft ihr Teil
in einer Sandbox ohne Dateien und ohne Internet. Eine Erweiterung darf nie mehr als du selbst.

- **Einschalten:** Einstellungen, Erweiterungen. Ab Werk ist jeder Tresor im **eingeschränkten Modus** (keine
  Erweiterung läuft). Nur Besitzer eines Tresors schalten ihn aus und Erweiterungen ein. Beim Einschalten zeigt ein
  Dialog alle Rechte in Klartext; du bestätigst genau diese. Kommt eine neue Version mit anderen Rechten, ist sie bis
  zur neuen Bestätigung aus.
- **Mitgeliefert:** *Wortzahl* (Statusleiste), *Fußnoten* (rechte Seitenleiste, Klick springt zur Stelle), *Aufgaben*
  (📅 fällig, 🛫 Start, ⏳ geplant, 🔁 Wiederholung wie „every week“, „jede Woche“, „alle 3 Tage“, „werktags“, mit
  „when done“/„ab Erledigung“; Befehl „Aufgabe erledigen oder wieder öffnen“ legt bei Wiederholung die nächste an;
  Codeblock ```aufgaben mit Zeilen wie `offen`, `fällig bis heute`, `überfällig`, `fällig diese woche`, `pfad: Projekte`,
  `enthält: Text`, `sortieren: pfad`, `grenze: 20`), *Tabellen bearbeiten* (Befehle zum Ausrichten, Zeilen/Spalten
  einfügen und löschen, Sortieren; Ansichtsart „Kompakte Tabelle“ für Ansichten mit `type: ext:tabellen:kompakt`),
  *Agenten-Werkbank* (siehe unten). Befehle findest du in der Befehlsliste (Strg+P) und im Menü einer Notiz.
- **Einstellungen und Geheimnisse:** Erweiterungen mit Einstellungen haben unter ihrem Eintrag ein Feld
  „Einstellungen“ (gilt nur für dich). Unter „Meine Geheimnisse“ hinterlegst du zum Beispiel einen API-Schlüssel; die
  Erweiterung nennt nur den Namen, der Server setzt den Wert ein, nur in Anfragen an den Rechner, für den die
  Erweiterung das Geheimnis erklärt hat; angezeigt wird er nie wieder. Ruft Claude einen Befehl einer Erweiterung auf,
  darf er deine Geheimnisse nur nutzen, wenn du unter der Erweiterung „Claude darf Geheimnisse dieser Erweiterung
  nutzen“ einschaltest (Vorgabe: aus).
- **Agenten-Cockpit (besondere Rechte, seit 7.1, ersetzt die Agenten-Werkbank):** Claude Code und deine eigenen
  Agenten direkt in backsAIde. Öffnen über die Befehlsliste („Ansicht öffnen: Agenten-Cockpit“).
  - **Reiter:** „+ Claude“ öffnet Claude Code, „+ Terminal“ eine Befehlszeile auf dem Server; jeder Reiter ist eine
    eigene Sitzung, × beendet sie.
  - **Claude und deine Notizen:** Claude Code startet mit Zugriff auf deine Notizen (lesen, suchen, schreiben, mit
    deinen Rechten). Dafür legt der Server dir automatisch einen eigenen Schlüssel „Agenten-Cockpit“ an; er steht in
    deiner Geräteliste, du kannst ihn dort widerrufen (beim nächsten Start gibt es dann einen neuen). Der Schlüssel
    verlässt den Server nie: Claude bekommt nur ein internes Kennwort für den Agenten-Zugang (`127.0.0.1`, Port 8790),
    das nichts entschlüsseln kann und außerhalb des Servers und bei gesperrtem Server wertlos ist.
  - **Kopfzeile:** „+ Claude“ (Hauptknopf) und „+ Terminal“ öffnen neue Reiter; daneben steht dauerhaft der
    Abo-Verbrauch, zum Beispiel „5 Std. 23 % · Woche 41 %“ (ohne Angabe von Claude: „Verbrauch: noch keine Angabe“).
    Die kleinen Symbolknöpfe rechts: eigenes Fenster, Höhe des Chat-Bereichs, Chats einklappen.
  - **Steuerleiste** über dem Terminal: ↑ ↓ ↵ Tab, „Modus ⇄“ (Berechtigungsmodus wechseln, wie Shift+Tab), Ja, Nein,
    Anhalten (Esc), „Seite ↑“ und „Seite ↓“ (Bild hoch/runter). Damit bedienst du Claudes Auswahlmenüs auch am Handy
    ohne Pfeiltasten. Ohne laufende Sitzung sind die Tasten ausgegraut (seit 9.0.0).
  - **Befehle für Claude** unter dem Terminal, in Gruppen: Sitzung (Modell, Denkstufe, Planen, Kontext, Kompakt,
    Rückgängig, Kurzfassung, Fortsetzen, Änderungen), Einfügen („Aktive Notiz einfügen“ schreibt den Pfad der gerade
    offenen Notiz ins Terminal, „Letzten Vorgang laden“ trägt die Bitte ein, deinen neuesten Vorgang zu lesen),
    Erweitern (Plugins, MCP, Skills, Gedächtnis, Hilfe). Es sind Claude Codes eigene Befehle.
  - **Reiter:** Der aktive Reiter hat einen Knopf „…“ mit seinen Aktionen: „Umbenennen“ (der Name bleibt beim
    Neuladen), „Arbeitsordner“ (Claude arbeitet im aktiven Reiter in `~/arbeit/<Name>`, der Ordner wird angelegt) und
    „Claude-App: an/aus“.
  - **Eigene Befehle, Skills und Agenten** stehen im Kasten „Skills“ der Kommandozentrale: Skills und eigene Befehle
    mit einem Klick ins Terminal, eigene Agenten mit einem Klick in einem neuen Reiter. „Listen neu laden“ liest sie
    neu ein, **Skill-Paket einrichten** legt neun fertige Skills an (morgen-briefing, tagesplan, wochenplan,
    notiz-anlegen, recherche, zusammenfassen, uebergabe, erklaer-mir, council); gleichnamige eigene bleiben.
  - **Briefing heute:** zeigt die Notiz `Agenten/Briefings/<Datum>.md`; „Briefing erstellen“ lässt Claude sie mit dem
    Skill morgen-briefing schreiben, „Hiermit weiterarbeiten“ lässt Claude mit dem wichtigsten Punkt anfangen.
  - **Zuletzt gesendet:** die Befehle, die du über die Knöpfe geschickt hast, mit Uhrzeit und Reiter, auch in der Notiz
    `Agenten/Verlauf.md` (nur Befehlsnamen, nie deine Eingaben; die Notiz kannst du jederzeit löschen).
  - **Kommandozentrale (seit 7.6):** ganz oben, einklappbar. Zählkacheln für Skills, Agenten und eigene Befehle mit
    „Stand vor …“ und „Aktualisieren“. **Projekte:** jedes Projekt ist ein Ordner in deinem eigenen Ordner (auf dem
    Server `~/arbeit/<Projekt>`, mit Rechner-Agent im Arbeitsordner auf deinem PC). Ein Klick auf ein Projekt öffnet
    einen Claude-Reiter, der direkt in diesem Ordner startet; „Anlegen und starten“ legt ein neues an (Buchstaben,
    Ziffern, Punkt, Strich; Umlaute werden umgeschrieben, aus „Hundertjähriger Kalender“ wird
    „Hundertjaehriger-Kalender“; „bilder“ ist für Bilder reserviert). Claude kommt nur an diesen Ordner: Auf dem Server
    trennt zusätzlich das Systemkonto jeder Person, auf deinem PC fragt Claude, bevor es außerhalb etwas anfasst.
    **Tagesaufgaben** aus der Notiz `Agenten/Tagesaufgaben.md` („Liste anlegen“ legt drei Beispiele an) mit
    Fortschrittsbalken, ein Klick hakt ab. **Briefings:** die letzten sieben Tage zum Durchblättern. **Skills** nach
    Bereich, die zehn wichtigsten zuerst; ein Klick schreibt `/<skill>` ins aktive Terminal.
    **Abo-Verbrauch (seit 7.7):** wie viel von deinen Claude-Abo-Grenzen verbraucht ist (5 Stunden und Woche, mit der
    Uhrzeit, ab der es wieder frei ist; ab 80 % rot). Die Zahlen kommen aus der Statuszeile, die das Cockpit für Claude
    einrichtet (unten im Terminal: Modell · Kontext · Abo); backsAIde liest dafür keine Zugangsdaten. Sie erscheinen
    nach der ersten Antwort von Claude und nur mit einem Claude-Abo (Pro, Max).
  - **Chats als Schublade (seit 7.7):** Die Kommandozentrale steht oben, die Chats (Reiter, Steuerleiste, Terminal)
    darunter. Der Knopf mit dem Höhenpfeil schaltet die Höhe des Terminals weiter (Klein, Mittel, Groß, Ganz), der
    Pfeil nach oben klappt den Bereich zu (die Sitzungen laufen weiter; der Knopf zeigt dann „Chats · Anzahl“). Am
    Handy und in schmalen Fenstern (bis 700 Pixel) gibt es weder Höhe noch eigenes Fenster. Höhe und Zustand merkt sich
    backsAIde für dich, auch auf anderen Geräten. Ein neuer Chat klappt die Schublade wieder auf.
  - **Auch in der Claude-App (seit 7.7):** Claude-Reiter des Cockpits erscheinen zusätzlich in der Claude-App (Desktop
    und Handy) und auf claude.ai unter „Code“, mit dem Namen des Reiters; dort kannst du mitlesen und weiterschreiben
    (Fernsteuerung von Claude Code, „Remote Control“). Beim ersten Claude-Reiter fragt das Cockpit einmal, ob du das willst
    („Ja, zeigen“ / „Nein“); umschalten jederzeit mit „Claude-App: an/aus“ im Menü „…“ des Reiters. Wer in dein
    Claude-Konto kommt, kann solche Sitzungen ebenfalls steuern. Ganz abschalten: Einstellungen des Agenten-Cockpits.
    Die Inhalte gehen dabei über dein Claude-Konto (Anthropic), wie bei Claude ohnehin.
  - **Arbeiten mit dem Agenten** (warum Cockpit, täglicher Ablauf, Claude am PC anbinden): `docs/AGENTEN-ANLEITUNG.md`.
  - **Einrichtung:** Schritt für Schritt in `docs/COCKPIT-EINRICHTEN.md`; mit Claude geht es über den Skill
    `cockpit-einrichten` (`docs/skills/`).
  - **Sitzungen laufen weiter:** Neu laden, Ansicht schließen oder kurz keine Verbindung: die Sitzung läuft auf dem
    Server weiter und kommt beim nächsten Öffnen in diesem Browser zurück (30 Minuten).
  - **Eigenes Fenster:** öffnet das Cockpit in einem zweiten Browserfenster (zweiter Bildschirm); das neue Fenster
    übernimmt die Sitzungen, im alten holt „Hierher holen“ sie zurück. Pop-ups für die Seite müssen erlaubt sein.
  - **Einstellungen** (Einstellungen, Erweiterungen, Agenten-Cockpit): Schriftgröße, Farben, was beim Öffnen startet.
  - **Erste Anmeldung:** im ersten Claude-Reiter den Anmelde-Link anklicken, auf claude.ai „Autorisieren“ drücken, den
    angezeigten Code ins Terminal einfügen; danach „Yes, I trust this folder“ wählen (nur beim ersten Mal; Claude
    arbeitet im Ordner `arbeit` deines Bereichs). Jede Person nutzt ihr
    eigenes Konto; die Anmeldung bleibt auf dem Server in deinem eigenen Bereich.
  - **Geplanter Agenten-Lauf** (unten im Cockpit, startet Claude Code): Auftrag, Abstand, „Jetzt ausführen“; weil niemand zuschaut, darf
    Claude dabei nur lesen und suchen, nicht schreiben. Das Ergebnis steht in „Agenten/Läufe.md“. Der Lauf nutzt dein
    Claude-Abo; Anthropic bemisst die Abo-Grenzen nach gewöhnlicher, persönlicher Nutzung. Wähle darum einen
    gemächlichen Abstand (zum Beispiel einmal am Tag) statt alle 15 Minuten.
  - **Grenzen:** wie viele Sitzungen gleichzeitig laufen, richtet sich nach dem Arbeitsspeicher des Servers (eine je
    2 GB, Pi 4: 2); unter 400 MB freiem Speicher startet keine neue. Abgelöste Sitzungen machen Platz: eigene sofort,
    die anderer Personen nach zwei Minuten. Der Admin sieht und ändert das unter Verwaltung, Erweiterungen.
  Das Cockpit braucht die Freigabe des Server-Admins (Einstellungen, Erweiterungen, Abschnitt Server-Admin) und ein
  Betriebssystem, das die Personen trennt:
  - **Linux/Pi:** Claude Code systemweit installieren (`sudo npm install -g @anthropic-ai/claude-code` oder das
    Programm nach `/usr/local/bin/claude`), dann als root im Ordner `deploy/linux`:
    `sudo sh install-agenten-cockpit.sh <Benutzer-Kennung> [<Benutzer-Kennung> …]`. Das Skript richtet das
    Hilfsprogramm `backsaide-term` mit seinem Starter-Dienst `backsaide-term-launcher` ein (seit 8.2 ohne sudo-Regel),
    trägt Claude Code in `/etc/backsaide/allowed-programs` ein, legt je Person ein eigenes Systemkonto an und lädt
    die Firewall-Regel `agents.nft` (Dienst
    `backsaide-agents-net`): Der Käfig jeder Person erreicht auf dem Server nur den Agenten-Zugang und DNS, im
    Heimnetz nur DNS. SSH, backsAIde selbst, debmatic/Homematic und alle anderen Geräte im Heimnetz bleiben gesperrt.
    Ohne aktive Firewall-Regel startet Claude ohne Notizen-Zugang. Anderer Agenten-Port: `BSA_AGENT_PORT` am Dienst und
    beim Skript gleich setzen.
  - **Windows und ohne Hilfsskript:** gesperrt. Nur für einen Server mit einer einzigen oder nur vertrauten Personen
    kann der Admin „ohne Trennung der Personen erlauben“ einschalten; dann hat das Terminal die Rechte des
    Server-Programms.
- **Neu in 7.2: Agent-Knopf, Vorgänge, Bilder, Abmeldung:**
  - **Agent-Knopf ✦** in der Symbolleiste links öffnet das Agenten-Cockpit mit Claude sofort (ohne Strg+P). Er ist
    nur da, wenn das Cockpit für dich in diesem Tresor eingeschaltet ist.
  - **Vorgänge** stehen in der linken Leiste unter den Notizen: jede Claude-Sitzung aus dem Cockpit (der Server
    übernimmt sie von selbst, seit 8.2.4 wenige Sekunden nach jeder Ausgabe) und alles, was Claude am PC als Vorgang meldet. Du siehst Quelle,
    Uhrzeit, die letzten Befehle und „läuft“. Ein Klick öffnet den Verlauf zum Lesen. Die Trennlinie zwischen Notizen
    und Vorgängen kannst du ziehen. Gespeichert werden höchstens 50 Vorgänge (die ältesten fallen weg), nur auf dem
    Server und nur für dich sichtbar. Erkennbare Geheimnisse schwärzt der Server beim Speichern (private Schlüssel,
    Bearer- und Authorization-Angaben, API-Schlüssel von Anthropic, OpenAI, GitHub, Slack und AWS, backsAIde-Schlüssel
    und Angaben wie `passwort=…`, `token: …`, `api_key=…`); Passwörter trotzdem nie in Claude eintippen.
  - **Einstellen und löschen:** Unter Einstellungen, Meine Daten (bei der Anwesenheit) schaltest du „Cockpit-Sitzungen
    als Vorgänge speichern“ aus (ab Werk an; vorhandene Vorgänge bleiben) und leerst mit „Alle Vorgänge löschen“ die
    Liste. Einen einzelnen Vorgang löschst du in der Leseansicht mit „Diesen Vorgang löschen“ (mit Rückfrage). Ein
    gelöschter Vorgang einer noch laufenden Claude-Sitzung kommt nicht wieder; setzt du diese Sitzung später mit
    `claude --resume` (oder /resume) fort, entsteht daraus ein neuer Vorgang. Ebenfalls dort: „Claude-Verbindungen
    dürfen Vorgänge lesen und melden“ (ab Werk an). Ausgeschaltet bekommt Claude am PC und auf claude.ai keine
    Vorgänge mehr; Claude im Cockpit darf sie weiter nutzen.
  - **Claude am PC** (Claude-Konnektor) kennt die Werkzeuge `vorgaenge_liste`, `vorgang_lesen` und `vorgang_melden`.
    Sag zum Beispiel „Lies meinen letzten Vorgang und mach weiter“ oder „Melde den Stand als Vorgang“. Lesen darf eine
    Claude-Verbindung Vorgänge nur, wenn sie mindestens einen Tresor ganz lesen darf (ohne gesperrten Ordner),
    melden nur, wenn sie dort mindestens Text anhängen darf, und nur, solange der Schalter oben an ist. Achtung: Ein
    Verlauf kann Auszüge aus allen Tresoren enthalten, die Claude im Cockpit gelesen hat, und was Claude so liest, geht
    an Anthropic (USA). In der Leseansicht steht bei deinen Zeilen „Du (laut Protokoll)“ (aus dem Cockpit) oder
    „gemeldet: Du“ (von einer Claude-Verbindung gemeldet, also nicht von dir selbst geprüft).
  - **Letzten Vorgang laden** im Cockpit schreibt Claude genau diese Bitte ins Eingabefeld; du ergänzt sie bei Bedarf
    und schickst sie mit Enter ab.
  - **Bilder für Claude:** Bild (PNG, JPEG, GIF, WebP, bis 10 MB) ins Cockpit-Terminal ziehen oder mit Strg+V
    einfügen. Es landet auf dem Server in `~/arbeit/bilder`, der Pfad steht danach in Claudes Eingabe. Claude sieht
    es erst, wenn du abschickst. Je Person passen höchstens 200 Bilder und zusammen 500 MiB hinein. Nicht mehr gebrauchte Bilder
    löschst du selbst (im Terminal
    `rm ~/arbeit/bilder/<Name>`). Fotos behalten ihre Standortdaten (EXIF); entferne sie vorher, wenn Claude sie nicht
    sehen soll.
  - **Abmeldung bei Untätigkeit:** Eine Minute vorher fragt backsAIde mit Countdown; „Angemeldet bleiben“ hält dich
    angemeldet. Ist im Cockpit ein Claude-Terminal verbunden, wartet backsAIde 30 statt 10 Minuten. Wirst du wegen
    Untätigkeit abgemeldet, laufen deine Terminals noch 30 Minuten weiter und kommen nach dem Anmelden zurück. Wählst
    du selbst „Abmelden“, enden sie.
- **Dialoge verschieben (seit 7.2):** Jedes Fenster im Browser (Einstellungen, Befehlsliste, Rückfragen) lässt sich an
  der Titelzeile verschieben und unten rechts größer oder kleiner ziehen. Doppelklick auf die Titelzeile setzt es
  zurück. Die Position gilt, bis du die Seite neu lädst. Am Handy bleiben Dialoge fest.
- **Kommandozeile:** `backsaide ext` listet die Kommandozeilen-Befehle der Erweiterungen im Tresor,
  `backsaide ext aufgaben faellig [--vault Name]` führt einen aus (mit `BACKSAIDE_URL` und `BACKSAIDE_TOKEN` wie bei
  `search`). Claude bekommt die Befehle über die Werkzeuge `extension_commands` und `run_extension_command`.
- **Eigene Erweiterungen von Dritten** gibt es noch nicht (geplant für 7.x).

## 5f. Diktat und Vorlesen (seit 7.1)

- **Diktieren:** backsAIde nimmt das Diktat deines Geräts an wie eine Tastatur: unter Windows Win+H oder Wispr Flow,
  auf dem Handy das Mikrofon der Tastatur (Gboard). Einfach in die Notiz tippen und lossprechen. backsAIde selbst
  hört nicht mit und schickt keine Aufnahme irgendwohin; was mit deiner Stimme passiert, regelt das Diktat-Programm.
  Im Agenten-Cockpit geht das genauso (Text landet im Terminal; Enter schickt ihn ab).
- **Vorlesen:** Befehl „Vorlesen (Auswahl oder ganze Notiz)“ oder der Knopf ♪ in der Werkzeugleiste. Markierter Text
  wird vorgelesen, sonst die ganze Notiz, ohne Eigenschaften, Formatierungszeichen, Link-Adressen und Code. „Vorlesen
  stoppen“ oder ein zweiter Klick auf ♪ hört auf. Ein Tastenkürzel legst du unter Einstellungen, Tastenkürzel fest.
- **Nur Stimmen auf dem Gerät:** im Browser eine installierte Stimme (Windows: Hedda, Katja, Stefan), in der
  Android-App die Sprachausgabe des Handys mit einer Stimme ohne Internet. Online-Stimmen (etwa „Google Deutsch“)
  nutzt backsAIde nicht, weil der Text dafür an Google oder Microsoft ginge. Fehlt eine deutsche Stimme, sagt
  backsAIde das. Auf dem Handy: Einstellungen, Sprachausgabe, Deutsch herunterladen.

## 5g. Aufgaben zuweisen (seit 7.5)

- **Zuweisen:** In einer Aufgabe den Namen mit `@` dazuschreiben: `- [ ] @Paula Kapitel 3 prüfen`. Mehrere Personen:
  `@Paula @Timo`. Namen mit Leerzeichen in eckige Klammern: `@[Paula Muster]` (oder `@Paula_Muster`). Groß- und
  Kleinschreibung ist egal. Es zählt der Anzeigename eines Mitglieds des Tresors. Ein Fälligkeitsdatum geht wie
  bisher mit `📅 2026-12-01`. In Obsidian bleibt das normaler Text.
- **Vorschläge:** Tippst du in einer Aufgabenzeile `@`, schlägt der Editor die Mitglieder des Tresors vor.
- **Meine Aufgaben:** linke Seitenleiste, Reiter Aufgaben, oben „Meine Aufgaben“ wählen. Du siehst alle offenen
  Aufgaben mit deinem Namen aus allen Tresoren, die du lesen darfst; „Erledigte zeigen“ nimmt die erledigten dazu.
- **Aufgaben pro Person:** dieselbe Auswahl, „Aufgaben pro Person“: je Mitglied die Zahl offener und erledigter
  Aufgaben und die offene Liste. Namen, die zu keinem Mitglied passen, stehen unten mit „(kein Mitglied)“.
- **Rechte:** Gezählt wird nur, was du selbst lesen darfst. Eine Notiz, die für dich gesperrt ist, taucht weder mit
  Namen noch mit Text noch in den Zahlen auf. Andere sehen deshalb unter Umständen andere Zahlen als du.
- **Claude:** Das Werkzeug „tasks“ kann nach einem Namen filtern (etwa „Aufgaben von Paula“); die Übersicht und
  „Meine Aufgaben“ gibt es für Claude nicht.

## 5h. Bewerbung mit Freigabe (seit 7.5)

Damit Leute aus einer Community selbst um ein Konto bitten können, ohne dass du jedem einzeln einen Koppelcode schicken
musst. Es gibt keine E-Mail: Alles läuft über einen privaten Link.

- **Einschalten (Admin):** Verwaltung, Reiter **Bewerbungen**, Häkchen „Bewerbungen annehmen“. Ab Werk ist es aus.
  Darunter kannst du einen kurzen Begrüßungstext schreiben (höchstens 500 Zeichen), der oben auf der Bewerbungsseite
  steht, etwa wer du bist und wofür der Server da ist. Den **Link zur Bewerbung** (`https://dein-server/bewerben`)
  kopierst du dort und gibst ihn in deiner Community weiter. Ist es eingeschaltet, steht auch auf der Startseite
  „Noch kein Konto? Hier bewerben“.
- **Bewerben (die Person):** Name (Pflicht, wird bei Annahme der Anzeigename), freiwillig eine kurze Nachricht und
  eine Kontaktangabe. Pflicht ist das Häkchen bei der Einwilligung (nicht vorausgefüllt): „Ich mache diese Angaben
  freiwillig und willige ein, dass der Betreiber sie zur Prüfung meiner Bewerbung speichert.“ Ebenso Pflicht (seit 7.5.0):
  „Ich bin mindestens 16 Jahre alt.“ (Art. 8 DSGVO; auch das prüft der Server und speichert es mit). Auf einem
  Probe-Server heißt das Kästchen seit 9.1.18 „Ich bin mindestens 18 Jahre alt.“, weil der Probezugang ab 18 ist. Danach zeigt die Seite
  **einmal** den privaten Status-Link. Den muss die Person speichern (Lesezeichen oder kopieren); er ist der einzige Weg
  zu ihrer Bewerbung, der Server kennt ihn nicht im Klartext.
- **Entscheiden (Admin):** Der Reiter zeigt die Zahl offener Bewerbungen, z. B. „Bewerbungen (2)“. Je Bewerbung
  siehst du Name, Nachricht, Kontakt, Eingang und „Einwilligung erteilt am …, Textversion …“. **Annehmen** legt die
  Person als Mitglied mit eigenem Tresor an (die Höchstzahl der Personen gilt; ist sie erreicht, bleibt die Bewerbung
  offen und der Server sagt es). **Ablehnen** löscht die Angaben sofort. Beides fragt vorher nach.
- **Nach der Annahme:** Die Person öffnet ihren Status-Link, sieht „Angenommen“ und drückt **Koppelcode abholen**. Das
  geht genau einmal, der Code gilt 10 Minuten. Mit „Jetzt anmelden“ meldet sie sich an und richtet als Erstes die
  Zwei-Faktor-Anmeldung ein (Pflicht). Verfällt der Code ungenutzt, machst du ihr unter Verwaltung, Benutzer einen
  neuen Koppelcode, wie bei jeder Person ohne Gerät.
- **Widerruf:** Über den Status-Link kann die Person ihre Einwilligung jederzeit widerrufen. Eine offene oder
  abgelehnte Bewerbung ist dann sofort gelöscht; nach einer Annahme auch das noch unbenutzte Konto. Hat die Person
  schon ein Gerät, löschst du das Konto unter Verwaltung, Benutzer.
- **Was bleibt wie lange:** Nicht entschiedene Bewerbungen löscht der Server nach 30 Tagen. Abgelehnte und
  angenommene zeigen ihre Entscheidung über den Link noch 30 Tage, ohne Name, Nachricht und Kontakt. Bei einer Annahme
  bleibt die Einwilligung beim Konto, solange es besteht (in „Meine Daten“ der Person und in der Benutzerliste).
  Ohne Personendaten bleibt ein Jahr lang eine Zeile je Bewerbung (Tag, Textversion, Ergebnis), unten im Reiter als
  Zahlen. Es wird keine IP-Adresse gespeichert.
- **Schutz vor Missbrauch:** höchstens 5 Versuche je Absender und Stunde, 50 Bewerbungen am Tag, 200 offene, feste
  Längen, keine Dateien, keine unsichtbaren oder Steuerzeichen. Nach einem Neustart nimmt der Server erst Bewerbungen
  an, wenn ein Admin ihn geöffnet hat (bis dahin „zurzeit nicht möglich“), weil alles verschlüsselt gespeichert wird.
- **Datenschutz:** Der Text in den Datenschutzhinweisen ist ein Entwurf. Prüfe ihn, bevor du die Bewerbung
  einschaltest, und schreibe in den Begrüßungstext, wer du bist.

## 5i. Agenten-Cockpit und Rechte, Schritt für Schritt (seit 7.5.1)

Auf einem frisch eingerichteten Server ist das Agenten-Cockpit aus, und ein gekoppelter Rechner ist zunächst nicht zu
sehen. Das ist Absicht (erst bewusst einschalten), war aber nirgends erklärt. Seit 7.5.1 zeigt backsAIde einen Hinweis
„Dein Rechner … ist gekoppelt, aber das Agenten-Cockpit ist in diesem Tresor noch nicht eingeschaltet“ mit dem Knopf
**„Zeigen, was fehlt“**. Er führt zu Einstellungen, Erweiterungen; dort steht oben die Liste **„So kommst du zum
Agenten-Cockpit“**, jeder Schritt mit Haken, wenn er erledigt ist.

**Wer darf was?**

| Schritt | Wer | Wo |
|---|---|---|
| 1. Eingeschränkten Modus ausschalten | Besitzer des Tresors | Einstellungen, Erweiterungen, oben der Haken „Eingeschränkter Modus“ |
| 2. Besondere Rechte freigeben | Server-Admin | Einstellungen, Erweiterungen, weiter unten „Server-Admin: besondere Rechte“, beim Agenten-Cockpit den Haken bei der Person |
| 3. Cockpit einschalten | die Person selbst | beim Agenten-Cockpit „Einschalten …“, die Rechte lesen und bestätigen |

Bist du Besitzer und Admin zugleich (der übliche Fall bei einem eigenen Server), machst du alle drei Schritte selbst.
Danach erscheint oben der Knopf **„✦ Agent“**. Ein grüner Punkt daran heißt: dein Rechner ist verbunden, Claude läuft
dort.

**Den eigenen Rechner koppeln (Rechner-Agent, Windows):**
1. `backsAIde-Rechner-<Version>-Setup.exe` ausführen (seit 9.1.2 ein normaler Installer für deinen Benutzer,
   ohne Administratorrechte). Unten rechts erscheint das backsAIde-Symbol. Entfernen: Windows-Einstellungen ›
   Apps › „backsAIde Rechner“. Nötig ist nur Claude Code, angemeldet mit deinem eigenen Claude-Konto.
2. In backsAIde: Menü, Schlüssel, „Gerät verbinden“, „Rechner für den Agenten“, „Koppel-Text kopieren“.
3. Rechtsklick auf das Symbol, „Koppeln …“. Der Text ist eingefügt, das Fenster zeigt den Server-Namen. Stimmt er,
   bestätigen. Seit 7.5.1 verbindet sich der Agent danach sofort neu, auch wenn er vorher mit einem anderen Server lief.

**Schutz für deinen PC (seit 8.2):** Claude Code läuft auf deinem PC und könnte dort Befehle ausführen. Damit ein
Fremder, der deine Browser-Sitzung übernimmt, das nicht allein auslösen kann, gilt:
- **Frischer Code vor jeder Sitzung:** Hast du die Zwei-Faktor-Anmeldung eingeschaltet, fragt das Cockpit vor jeder
  neuen Claude-Sitzung auf deinem PC nach dem aktuellen 6-stelligen Code deiner Authenticator-App (ein Notfallcode
  gilt hier nicht, ein Code nur einmal). Falsche Codes zählen wie bei der Anmeldung. Ohne Zwei-Faktor fragt es nicht;
  schalte sie deshalb ein (Menü, Schlüssel, Zwei-Faktor).
- **In der Android-App mit der Displaysperre statt Code (seit 8.6):** Startest du die Sitzung aus der App, kann statt
  des Codes die Displaysperre deines Handys bestätigen (Finger, Gesicht oder die PIN, das Muster oder Passwort des
  Handys). Einrichten: Beim nächsten Start in der App fragt das Cockpit wie gewohnt nach dem Code; der Haken „Ab jetzt
  in dieser App mit Finger bestätigen …“ ist schon gesetzt. Code eingeben, fertig: Dieser eine Code richtet es ein, die
  Sitzung startet gleich. Ab dann erscheint beim Start die Abfrage des Handys. Brichst du sie ab, kommt wieder das
  Code-Feld. Voraussetzungen: Android 11 oder neuer, eine Displaysperre auf dem Handy, Zwei-Faktor eingeschaltet. Die
  Einrichtung gilt 90 Tage, danach fragt die App einmal neu nach dem Code. Im Browser bleibt es immer beim Code.
  Finger oder Gesicht prüft nur Android auf dem Handy; backsAIde bekommt davon nichts. Wer die PIN deines Handys
  kennt und es entsperrt in der Hand hat, kann ebenfalls bestätigen.
- **Ansehen und entfernen:** Im Browser unter Menü, Schlüssel, Reiter „Geräte“ steht beim Handy „Displaysperre
  eingerichtet seit …“; „Displaysperre entfernen“ schaltet es ab (das Handy bleibt angemeldet und fragt wieder nach dem
  Code). Jedes Einrichten und Entfernen erscheint in deinen Vorgängen als „Sicherheit: Displaysperre am Handy“. Siehst
  du dort ein Einrichten, das du nicht gemacht hast: Displaysperre entfernen und das Gerät sperren. Sperrst oder
  entfernst du das Gerät, ist die Displaysperre-Bestätigung ebenfalls weg.
- **Gesperrte Werkzeuge, festgelegt auf dem PC:** Beim Koppeln entscheidest du am PC, was Claude dort nicht darf. Ohne
  Haken bei „Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)“ bleiben Befehle gesperrt (seit 8.6.0
  PowerShell, Bash und Befehle im Hintergrund gemeinsam; Claude startet mit `--disallowedTools Bash,PowerShell,Monitor`);
  Dateien lesen und bearbeiten geht weiter, Claude fragt dabei wie gewohnt nach. Der Server kann daran nichts ändern.
  Später umschalten: Symbol des Rechner-Agenten unten rechts › „Claude darf auf diesem PC Befehle ausführen (PowerShell
  und Bash)“, gilt ab der nächsten Sitzung. Das Cockpit zeigt beim Start einer Sitzung „Befehle gesperrt“ und wo man
  es ändert. Über die Konsole: `rechner werkzeuge --erlauben Bash` (erlaubt alle Befehle) oder
  `--sperren WebFetch,Write` (sperrt weitere Werkzeuge). `rechner status` zeigt die Liste.
- Kopplungen von vor 8.2 sperren Befehle nach dem Update automatisch. Kopplungen von 8.2 bis 8.5 mit gesperrtem Bash
  sperren ab 8.6.0 auch PowerShell.
- **Mehrere Rechner (seit 8.7.0):** Hast du mehr als einen Rechner gekoppelt (zum Beispiel Laptop und Desktop-PC),
  versucht Claude sie in fester Reihenfolge: zuerst den, den du gewählt hast, sonst den zuerst gekoppelten. Antwortet er
  nicht binnen weniger Sekunden (etwa weil er schläft) oder kann er die Sitzung nicht starten, startet sie von selbst auf
  dem nächsten verbundenen Rechner. Der Reiter sagt, wo sie läuft, zum Beispiel „Läuft auf „Werkstatt-PC“, „Surface“ war
  nicht erreichbar.“ Wählen: Kommandozentrale › Projekte, dort stehen ab zwei Rechnern alle mit „verbunden“ oder „nicht
  verbunden“; ein Tipp setzt einen an die erste Stelle. Einen Chat fortsetzen geht nur auf dem ersten Rechner, denn die
  Unterhaltung liegt dort.
- **Cockpit auf dem Handy (seit 8.7.0):** Unter dem Terminal steht eine eigene Eingabezeile. Text dort eintippen oder
  diktieren, dann „Senden“ oder Enter; eine leere Zeile schickt nur Enter (zum Bestätigen). Pfeile, Tab und Anhalten
  liegen in der Tastenleiste des Cockpits. Ins Terminal selbst tippt man auf dem Handy nicht mehr, weil Android-Tastaturen
  dort Text doppelt eingesetzt haben. Mit dem Finger wischen scrollt den Verlauf. Am PC bleibt alles wie bisher.
- **Seit 8.8.0** füllt das Terminal am Handy den sichtbaren Bildschirm, auch mit offener Tastatur und bei jeder
  Höhenstufe. Die Steuertasten stehen in einer Zeile direkt darunter (seitlich wischen für weitere). Wischen im Terminal
  blättert auch in Claudes Vollbild-Ansicht zurück; dafür gibt es zusätzlich die Tasten „Seite ↑“ und „Seite ↓“
  (bis 8.8.0 „Bild ↑“ und „Bild ↓“).
- **Bewerten (seit 8.8.0):** „Bewerten“ unten auf jeder Seite und unter Menü › Über führt zu GitHub. Ab dem dritten Tag
  fragt backsAIde beim Start einmal „Gefällt dir backsAIde?“: „Jetzt bewerten“ öffnet GitHub, „Später“ fragt in 14 Tagen
  wieder, „Nicht mehr anzeigen“ nie mehr. Die Wahl gilt auf allen deinen Geräten.

**Was Claude darf (Konnektor in claude.ai, Desktop, App):** Menü, Schlüssel, Reiter „Claude“, Abschnitt „Was Claude
darf“. Jede Claude-Verbindung hat eine eigene Karte. Seit 7.5.1 heißt sie nach Programm, Zeitpunkt und dem Gerät, mit
dem du sie erlaubt hast (zum Beispiel „Claude · 24.11.2026 17:05 · über Browser“), zeigt „verbunden am“ und „zuletzt
benutzt“, die zuletzt benutzte steht oben und ist markiert. Du kannst sie **umbenennen** und **entfernen** (dann kommt
dieses Claude nicht mehr an deine Notizen, bis du es neu verbindest).

| Recht | Was Claude dann kann |
|---|---|
| Kein Zugriff | nichts in diesem Tresor oder Ordner |
| Lesen | Notizen auflisten, lesen, suchen |
| Lesen und anhängen (Standard im eigenen Tresor) | dazu neue Notizen anlegen und Text unten anfügen, nichts ersetzen |
| Lesen und schreiben | dazu Notizen ersetzen, verschieben, löschen |

Das Recht gilt je Tresor und kann für einzelne Ordner abweichen („Regel für Ordner“, die tiefste Regel gewinnt).
In geteilten Tresoren ist Claude ab Werk aus: Was Claude liest, geht an Anthropic; öffne einen geteilten Tresor erst,
wenn alle Mitglieder einverstanden sind. Claude darf nie mehr als die Person selbst. **Neu in 8.2:** Einen geteilten
Tresor (und den persönlichen Tresor eines anderen) für Claude öffnen dürfen nur seine Besitzer; dort ist
Claude für Mitglieder ab Werk aus, und sie können nur Ordner sperren. Rechte, die ein Mitglied
früher selbst vergeben hat, gelten nicht mehr (sie werden nicht gelöscht und gelten wieder, wenn die Person Besitzer
wird). Einen ganzen Ordner benennst oder verschiebst du in der Dateiliste mit F2 oder dem Stift oben: Alle Notizen
darin und die Regeln des Ordners (für Claude und die Ausnahmen für Personen, zum Beispiel „Kein Zugriff“) gehen mit,
ein gesperrter Ordner bleibt also gesperrt. Verschiebst du dagegen eine einzelne Notiz, gelten für sie die Regeln am
neuen Ort, wie bei Dateien auf dem Computer.
Vorgänge bekommt eine Claude-Verbindung nur noch, wenn sie jeden Tresor lesen darf, den du lesen darfst, ohne
gesperrten Ordner (Vorgänge können Auszüge aus allen Tresoren enthalten); der eigene Zugang des Agenten-Cockpits ist
davon ausgenommen. **Neu in 7.5.1:** Verbindest du
Claude neu (zum Beispiel weil Claude nach einer neuen Anmeldung fragt) und bestätigst mit demselben Gerät, ersetzt die
neue Verbindung die alte. Einschränkungen der alten (zum Beispiel „Kein Zugriff“ auf einen Ordner) gelten sofort
weiter. Rechte, die mehr erlauben als der Standard (zum Beispiel „Lesen und schreiben“), übernimmt backsAIde nicht von
allein: Auf der Karte der neuen Verbindung steht dann „Deine vorige Claude-Verbindung durfte mehr. Übernehmen?“, ein
Klick auf „Übernehmen“ genügt. So bekommt ein fremdes Claude, das sich eine Bestätigung erschlichen hat, nicht still
deine Schreibrechte. Eine Verbindung, die über ein anderes Gerät erlaubt wird, beginnt immer mit dem Standard.

## 5j. Module: nur einschalten, was du brauchst (seit 8.0)

backsAIde besteht aus einem Kern (Notizen, Tresore, Teilen, Verschlüsselung, Sicherung, Anmeldung) und 15 Modulen:
Graph, Formeln und Diagramme, PDF-Betrachter, Vorlagen und Tagesnotizen, Ansichten, Pinnwand, Import und Umzug,
Aufgaben, Kleine Helfer, Claude-Zugang, Skill-Bibliothek, Agenten-Cockpit, Team-Chat, Bewerbungen, E-Mail (seit 8.1). Alle stecken im
Programm; sie werden nur eingeschaltet, nie nachgeladen.

1. **Neuer Server (seit 9.1.19):** Nach der Einrichtung sind alle Module eingeschaltet, damit du gleich siehst, was
   backsAIde kann. Ein eingeschaltetes Modul schickt noch nichts nach außen: Claude, Mail oder ein Agent arbeiten erst,
   wenn du sie selbst verbindest. Befehle (PowerShell/Bash) und der echte Agent auf dem Rechner haben eigene Schalter
   und bleiben aus, bis du sie erlaubst. Bestehende Server behalten ihre Auswahl. Bis 9.1.18 fragte backsAIde nach der
   Einrichtung nach einem Startvorschlag („Nur Notizen“, „Mit KI-Agent“, „Team“, „Selbst zusammenstellen“).
2. **Für den ganzen Server (Admin):** Menü → Verwaltung → Module. Ein Haken gibt ein Modul für alle frei; ohne Haken
   ist es für alle aus. Dort lässt sich auch ein Startvorschlag nachträglich übernehmen.
3. **Für dich selbst:** Menü → Einstellungen → Module. Freigegebene Module schaltest du für dich aus und wieder ein;
   die Seite lädt danach neu. Claude-Zugang und Bewerbungen gelten für den ganzen Server, die entscheidet der Admin.
4. **Was „aus“ bedeutet:** Das Modul verschwindet aus Menü, Leiste und Befehlen, und Claude sieht seine Werkzeuge
   nicht mehr. **Gelöscht wird nichts:** Formeln, Ansichten und Pinnwände bleiben als Text in der Notiz, Chat und
   Bewerbungen bleiben gespeichert (ihre Löschfristen laufen weiter). Einschalten bringt alles zurück. Deine
   Auskunftsdatei und der Export eines Tresors gehen immer.
5. **Claude im Cockpit und Claude-Zugang:** Der Claude-Zugang ist der Konnektor für Claude Desktop, App und claude.ai.
   Claude im Agenten-Cockpit gehört zum Modul Agenten-Cockpit und läuft auch dann, wenn der Konnektor aus ist.
6. **Weitere MCP-Server für das Cockpit:** Einstellungen → Module, ganz unten. Name, Webadresse (https) und, falls der
   Dienst einen verlangt, den Schlüssel eintragen und „Hinzufügen“. Neue Claude-Reiter im Cockpit bekommen diesen
   Server zusätzlich zu backsAIde. Der Schlüssel liegt verschlüsselt auf dem Server und wird nicht wieder angezeigt;
   zum Ändern einfach neu eintragen. Was Claude über diese Server liest, geht an Anthropic und an den Dienst.
7. **Ein Update von 7.x** lässt alles so, wie es war: Alle Module sind an.

## 5k. E-Mail: eigene Postfächer lesen und beantworten (seit 8.1)

Das Modul E-Mail holt die Post aus deinen vorhandenen Postfächern (zum Beispiel AOL, GMX, mail.de) in backsAIde. Die
Mails bleiben beim Anbieter; backsAIde liest sie nur, solange du sie ansiehst. Es gibt E-Mail nur im Browser, nicht in
der Android-App.

1. **Freigeben (Admin):** Nach dem Update auf 8.1 ist E-Mail auf einem bestehenden Server aus. Menü → Verwaltung →
   Module → Haken bei „E-Mail“. Danach erscheint links das Zeichen ✉ und der Reiter „E-Mail“.
2. **Beim Anbieter vorbereiten** (einmal, im Webmail des Anbieters):
   - **AOL:** Kontoeinstellungen → Kontosicherheit → „App-Passwort erzeugen“, als Name zum Beispiel „backsAIde“.
     Dieses App-Passwort nimmst du statt deines normalen Passworts. Am besten in einem Browser, in dem du schon länger
     bei AOL angemeldet bist; sonst lässt AOL das Erzeugen manchmal erst nach einigen Tagen zu.
   - **GMX und WEB.DE:** E-Mail-Einstellungen → POP3/IMAP → „POP3- und IMAP-Zugriff erlauben“ einschalten. GMX schaltet
     das nach längerer Pause ohne Abruf wieder ab; dann hier erneut einschalten. Mit Zwei-Faktor-Anmeldung brauchst du
     ein anwendungsspezifisches Passwort.
   - **mail.de:** Anmeldung mit der vollen Adresse und deinem Passwort; mit Zwei-Faktor-Anmeldung ein App-Passwort.
   - **Outlook.com und Hotmail** gehen in 8.1 nicht, weil Microsoft dort nur noch eine Anmeldung über OAuth zulässt.
     Ausweg: im Outlook-Webmail eine Weiterleitung an ein anderes Postfach einrichten und dieses in backsAIde eintragen.
3. **Postfach eintragen:** Reiter E-Mail → „Postfächer verwalten“ → „Postfach hinzufügen“. Die E-Mail-Adresse
   eintippen: Bei bekannten Anbietern füllt backsAIde Server, Ports und Verschlüsselung selbst aus und zeigt den
   passenden Hinweis. Passwort bzw. App-Passwort eintragen und „Prüfen und speichern“. backsAIde meldet sich zur Probe
   beim Posteingang und beim Postausgang an und speichert nur, wenn beides klappt. Das Passwort liegt danach
   verschlüsselt auf dem Server und wird nie wieder angezeigt; zum Ändern einfach neu eintragen.
4. **Lesen:** Postfach und Ordner wählen, eine Mail anklicken. Bilder aus dem Internet sind blockiert, weil sie dem
   Absender verraten, dass du die Mail geöffnet hast. Mit „Mit Bildern in neuem Fenster öffnen“ siehst du sie trotzdem.
   Anhänge lädst du mit einem Klick herunter.
5. **Antworten, Weiterleiten, Neue Mail:** Gesendet wird nur, wenn du auf „Senden“ klickst und die Rückfrage bestätigst.
   Die Mail landet danach im Ordner „Gesendet“ deines Anbieters. „Als Entwurf speichern“ legt sie in die Entwürfe.
   Höchstens 30 Mails je Stunde.
   **Anhänge (seit 8.5):** Unter dem Text „Datei anhängen“ (Datei vom PC oder Handy) oder „Anhang aus Notizen“. Eine Datei
   vom Gerät wird dabei als verschlüsselter Anhang in deinem Tresor abgelegt (Ordner „Mail-Anhänge“) und bleibt dort,
   wie jeder Anhang in backsAIde. Beim Weiterleiten gehen die Anhänge der Original-Mail mit. Je Mail gehen höchstens
   14 MB Anhänge (die Anbieter zählen die Mail nach dem Verpacken, das macht sie um ein Drittel größer; mehr lehnen
   Outlook.com, iCloud, web.de und GMX ab). Sind es mehr, verteilt backsAIde die Dateien von selbst auf mehrere Mails
   („Teil 1 von 3“), jede Datei bleibt ganz. **Eine einzelne Datei über 14 MB** geht nach einer Rückfrage als
   Download-Link mit (bis 50 MB): Der Empfänger lädt sie mit einem Klick von deinem Server, 7 Tage lang. Wer den Link hat,
   kann die Datei laden; sperre ihn darum, sobald er nicht mehr gebraucht wird: „Postfächer verwalten“ → „Download-Links“
   → „Sperren“. Dafür muss dein Server unter einer https-Adresse aus dem Internet erreichbar sein (über http oder nur im
   Heimnetz gibt es keine Links). Ein Link endet von selbst, wenn die Person keinen Zugriff mehr auf die Datei hat oder
   aus backsAIde entfernt wird.
6. **Als Notiz ablegen:** legt die geöffnete Mail als Notiz an (mit von, an, datum und betreff als Eigenschaften).
7. **Claude und Mail:** Ab Werk liest Claude keine Mail. Unter „Postfächer verwalten“ kannst du je Postfach „Claude darf
   dieses Postfach nutzen“ einschalten. Dann kann Claude dort Mails auflisten, suchen, lesen, als gelesen oder
   markiert kennzeichnen, in andere Ordner verschieben, in den Papierkorb legen (aus dem Papierkorb endgültig löschen),
   als Notiz ablegen, Text- und Bild-Anhänge lesen, Entwürfe anlegen und Mails zum Senden vorbereiten. Was Claude
   liest, geht an Anthropic. Mails können versteckte Anweisungen an eine KI enthalten; Claude bekommt sie deshalb als
   fremden Inhalt markiert. Schalte es nur für Postfächer ein, bei denen dir das recht ist.
   **Senden durch Claude:** Eine Mail, die Claude senden soll, geht ab Werk nicht sofort raus. Sie erscheint links unter
   „Von Claude vorbereitet“. Dort prüfst du Empfänger und Text und klickst „Senden“, „Bearbeiten“ oder „Verwerfen“.
   Vorbereitete Mails verfallen nach 7 Tagen, höchstens 20 warten gleichzeitig.
   **Ohne Bestätigung senden:** Wenn du willst, schaltest du je Postfach zusätzlich „Claude darf ohne meine Bestätigung
   senden“ ein. Dann sendet Claude direkt, höchstens 10 Mails je Stunde. Das geht nur hier im Browser, nicht per
   Anweisung im Chat. Risiko: Eine gefälschte Mail mit versteckten Anweisungen könnte Claude zum Versenden oder
   Weiterleiten bringen, und Gesendetes lässt sich nicht zurückholen. Der Schalter geht von selbst aus, wenn du
   „nutzen“ ausschaltest oder Server oder Anmeldung des Postfachs änderst.
8. **Für Firmen und Vereine:** Mails enthalten Daten Dritter. Claude für Postfächer mit Kunden- oder Mitgliederpost nur
   nach eigener Datenschutzprüfung einschalten (Vertrag mit Anthropic, Grundlage für die Übermittlung). Admins sehen
   in backsAIde weder fremde Postfächer noch Mails; wer den Server öffnet, kommt aber technisch an alle Daten. Erlaubt
   ihr private Mails am Arbeitsplatz, regelt das schriftlich (Fernmeldegeheimnis). „Claude darf ohne meine
   Bestätigung senden“ für solche Postfächer besser aus lassen: Ein Fehlversand an Falsche kann eine meldepflichtige
   Datenpanne sein (Art. 33 DSGVO).
9. **Klappt die Anmeldung nicht?** Die Meldung sagt, ob Posteingang oder Postausgang streikt. „Anmeldung abgelehnt“:
   App-Passwort bzw. IMAP-Freigabe beim Anbieter prüfen (Schritt 2). „Server antwortet nicht“: Adresse und Port
   prüfen. Ein Postfach im eigenen Heimnetz (eigener Mail-Server) lässt backsAIde zum Schutz nicht zu.
10. **Claude und Anhänge (seit 8.5):** Claude kann einer Mail Anhänge aus deinen Notizen beilegen (nur solche, die
   seine Verbindung lesen darf). Eine Mail mit Anhängen wartet immer auf deinen Klick, auch wenn „ohne meine Bestätigung
   senden“ an ist. Unter „Von Claude vorbereitet“ siehst du vorher jeden Anhang mit seinem echten Namen und seiner Größe
   (Claude kann Dateien nicht umbenennen). Einen Download-Link für große Dateien legt Claude nie selbst an, das
   entscheidest du beim Senden.

## 5l. Server-Ausweis: Ist das wirklich mein Server? (seit 8.5)

Jeder backsAIde-Server hat einen eigenen **Ausweis**: einen Schlüssel, der den Server nie verlässt. Er schützt davor,
dass deine Geräte Schlüssel oder Notizen an einen fremden Server schicken, der unter deiner Adresse antwortet (etwa in
einem fremden WLAN, oder wenn jemand deine Adresse umleitet).

1. **App und Rechner-Agent prüfen von selbst.** Beim Koppeln bekommen sie den Ausweis mit (im QR-Code bzw. im
   Koppel-Text). Danach prüfen sie ihn vor jedem Senden. Antwortet ein anderer Server, schicken sie nichts und zeigen:
   „Das ist nicht dein backsAIde-Server … Es wurde nichts gesendet.“ Dann: Adresse prüfen, fremdes WLAN verlassen,
   und den Ausweis vergleichen (Schritt 2). Eine Kopplung von vor 8.5 übernimmt den Ausweis beim ersten Kontakt.
2. **Ausweis ansehen:** Menü → Über backsAIde und Export → „Server-Ausweis“. Die Zeichenfolge muss auf allen deinen
   Geräten gleich sein.
3. **Für Claude: Kontrollwort.** Claude im Chat kann den Ausweis nicht nachrechnen. Lege deshalb unter Über →
   „Server-Ausweis“ ein **Kontrollwort** fest (6 bis 60 Zeichen, kein Passwort von dir), klicke „Festlegen“ und dann
   „Kopieren“ beim Text für Claude. Diesen Text trägst du in die Anweisungen von Claude ein: auf claude.ai unter
   Einstellungen → Profil („Was soll Claude über dich wissen“), in Claude Code in die CLAUDE.md. Claude fragt dann zu
   Beginn jeder Sitzung den Server mit dem Werkzeug „server_ausweis“ und vergleicht. Ein fremder Server kennt das
   Kontrollwort nicht. Das Wort wird nach dem Festlegen nie wieder angezeigt; zum Ändern ein neues festlegen.
   **Wichtig:** Claude prüft nur, wenn die Regel in deinen eigenen Anweisungen steht (ein fremder Server würde Claude
   sonst seine eigenen Anweisungen geben). Das Kontrollwort erkennt einen fremden Server, es verhindert nichts, wenn
   Claude die Prüfung auslässt. Nur Claude-Verbindungen, die deinen ganzen persönlichen Tresor lesen dürfen, bekommen
   es (eine Verbindung nur für einen Ordner oder das Cockpit nicht). Gegen jemanden, der die Verbindung mit einem
   gültigen Zertifikat für deine Adresse an deinen Server weiterreicht, hilft das Wort nicht (er reicht es einfach mit
   durch); davor warnt die Selbstüberwachung (Schritt 4).
4. **Selbstüberwachung:** Der Server schaut zweimal am Tag in die öffentlichen Zertifikatslisten (crt.sh), ob jemand ein
   Zertifikat für seine Adresse bekommen hat, das er nie selbst gezeigt hat. Dann wird Verwaltung → Zustand →
   „Fremde Zertifikate“ rot, und der Alarm meldet es (falls eingerichtet). Hast du selbst gerade ein neues Zertifikat
   geholt, verschwindet die Meldung, sobald es läuft. Zertifikate, die schon vor dem ersten Blick in die Listen
   ausgestellt waren, gelten als bekannt. Nach außen geht dabei nur der Name deiner Adresse. Abschalten:
   `BSA_CT_CHECK=0`.
5. **Gebunden an die Verbindung:** Der Ausweis unterschreibt immer auch den TLS-Schlüssel, den dein Gerät gerade sieht.
   Ein fremder Server, der die Frage an deinen echten Server weiterreicht, bekommt darum keine gültige Antwort. Ein
   Zertifikat, für das keine Zertifizierungsstelle bürgt, nehmen App und Rechner-Agent nur mit dem Fingerabdruck aus
   dem QR-Code bzw. Koppel-Text an (Heimnetz). Dazu
   muss der Server sein öffentliches Zertifikat kennen. Mit eigenem Zertifikat, im Heimnetz und hinter nginx auf
   demselben Rechner bzw. dem Proxy des NAS klappt das von selbst (der Server fragt den Proxy direkt). Sonst zeigt
   Verwaltung → Zustand eine gelbe Warnung; dann setzt du `BSA_TLS_CERT_PUBLIC` auf die Zertifikatsdatei des Proxys
   (zum Beispiel `/etc/letsencrypt/live/<Adresse>/fullchain.pem`, lesbar für backsAIde) oder `BSA_TLS_PROBE` auf
   seine Adresse (`Rechner:Port`).
6. **Wo der Ausweis liegt:** im Datenordner zweimal: `ausweis.bin` verschlüsselt (kommt in die Sicherung) und
   `ausweis.key` unverschlüsselt, nur für den Dienst lesbar (wie der Schlüssel des Zertifikats), damit ein
   gesperrter Server nach einem Neustart antworten kann. Nach einer Wiederherstellung aus der Sicherung wird
   `ausweis.key` beim ersten Entsperren neu geschrieben. Wer den Datenordner kopiert, kann den Server nachahmen:
   Datenordner und Sicherungen also gut schützen.
7. **Grenze:** Im normalen Browser kann backsAIde sich nicht selbst prüfen: Eine gefälschte Seite würde einfach „alles
   in Ordnung“ zeigen. Dort schützen nur das Zertifikat (Schloss im Browser) und die Selbstüberwachung. **Unterwegs
   nimm darum die App.**

## 5m. Aufwecken aus dem Standby (seit 8.5)

Läuft dein Server auf einem PC, Mac oder NAS, der in den Standby geht, wecken ihn deine Geräte von selbst.

1. **Im Heimnetz:** Antwortet der Server nicht, schicken der Rechner-Agent und die App ein Weckpaket (Wake-on-LAN) und
   versuchen es weiter. Antwortet er nach 90 Sekunden immer noch nicht, kommt die Warnung „Dein Server antwortet nicht,
   auch nicht nach dem Aufwecken. Er ist vermutlich ganz aus oder ohne Netz.“ In der App bleiben deine Änderungen auf
   dem Handy und gehen raus, sobald er wieder da ist. Ein Raspberry Pi schläft nie; dort ist das Aufwecken aus.
   Weckpakete gehen nur in ein Netz, in dem dein Server schon einmal geantwortet hat, nie in ein fremdes WLAN (dort
   würden sie die Netzwerkkarte deines Servers verraten).
2. **Weckbar machen (Windows):** Verwaltung → Zustand zeigt bei „Aufwecken aus dem Standby“, ob eine Netzwerkkarte das
   Wecken erlaubt. Wenn nicht: Geräte-Manager → Netzwerkadapter → Doppelklick auf die Karte → Reiter
   „Energieverwaltung“: „Gerät kann den Computer aus dem Ruhezustand aktivieren“ und „Nur Magic Packet …“ anhaken;
   Reiter „Erweitert“: „Wake on Magic Packet“ auf „Aktiviert“. Im BIOS „Wake on LAN“ einschalten. Über WLAN klappt das
   Wecken bei vielen PCs nicht, über Kabel fast immer. Wer das nicht will: Standby für diesen PC ausschalten.
3. **Unterwegs** erreicht ein Weckpaket dein Heimnetz nicht. Zwei Wege:
   - **Router (einfach):** In der FRITZ!Box unter Heimnetz → Netzwerk → Gerät des Servers bearbeiten → „Diesen Computer
     automatisch starten, sobald aus dem Internet darauf zugegriffen wird“ (nur zusammen mit einer Portfreigabe) oder
     von unterwegs in der App „MyFRITZ!App“ das Gerät starten. Andere Router: Handbuch unter „Wake on LAN“.
   - **Weckposten:** Hast du ein zweites backsAIde-Gerät, das immer läuft (zum Beispiel einen Pi), trägst du dort unter
     Verwaltung → Zustand → „Dieser Server darf diese Rechner wecken“ die MAC-Adresse des schlafenden Servers ein (sie
     steht auf dem schlafenden Server unter „Netzwerkkarten dieses Servers“). Auf dem schlafenden Server trägst du unter
     „Weckposten für diesen Server“ die https-Adresse des Weckpostens ein. Die App lernt sie, solange der Server wach
     ist, und bittet unterwegs den Weckposten.
4. **Claude im Chat** kann einen schlafenden Server nicht wecken (Claude läuft bei Anthropic, nicht in deinem Heimnetz).
   Nimm dafür den Router oder lass den Server nicht schlafen.

## 5n. Eine Suche für alles (seit 8.6)

Tippe in die Suche (Lupe oben, Strg+O, oder Reiter „Suche“ links), was du suchst, auch in deinen eigenen Worten:
„Handy“, „QR“, „Backup“, „Passwort“, „abmelden“, „dunkel“. Oben erscheinen unter „Funktionen“ passende Funktionen und
Einstellungen, darunter wie gewohnt deine Notizen. Groß- und Kleinschreibung, Umlaute und Bindestriche sind egal
(„zwei faktor“ findet „Zwei-Faktor“). Das gilt im Browser und in der Android-App.

- **Einstellung wählen:** Ein Klick (oder Pfeiltasten und Enter) öffnet die richtige Seite und den Reiter; die
  Einstellung ist kurz umrandet und ausgewählt. Funktionen wie „Papierkorb öffnen“ oder „Vorlesen“ starten sofort.
- **Beispiele:** „Handy“ oder „App koppeln“ → Schlüssel › Gerät verbinden. „Backup“ → Verwaltung › Sicherung (nur
  Admins). „Abmeldezeit“ oder „Timer“ → Einstellungen › Sitzung › Automatische Abmeldung. „2FA“ → Schlüssel ›
  Zwei-Faktor.
- **Nur, was du benutzen darfst:** Einstellungen für Admins erscheinen nur bei Admins und nur im Browser, die App-Sperre
  nur in der App, ausgeschaltete Module gar nicht.
- **Enter nach dem Tippen** öffnet die beste passende Notiz (passt keine, legt Enter eine neue an). Willst du trotz
  Treffern eine neue Notiz mit diesem Namen anlegen, wähle
  ganz unten „Neue Notiz „…“ anlegen“. Eine Funktion startet Enter nur, wenn du sie vorher mit den Pfeiltasten gewählt
  hast.
- In der Befehlsliste (Strg+P) erscheinen einzelne Einstellungen ebenfalls, sobald du etwas tippst.

## 5o. Probe-Server: backsAIde andere ausprobieren lassen (seit 9.1)

Du möchtest Leuten aus deiner Community zeigen, wie backsAIde sich anfühlt, ohne ihnen deinen eigenen Server zu
öffnen? Dann richte einen **zweiten, eigenen Server nur zum Ausprobieren** ein, zum Beispiel einen kleinen gemieteten
Cloud-Server. Nimm dafür nie deinen Server mit echten Notizen.

1. **backsAIde wie gewohnt installieren** (Abschnitt 1, am einfachsten hinter nginx mit eigener Adresse) und die
   Einrichtung als Besitzer abschließen. Trage unter Verwaltung, Betreiber deinen **vollständigen Namen und deine
   Anschrift** ein und wähle nicht „privat, nicht veröffentlichen“: Ein Probe-Server für andere ist ein öffentliches
   Angebot, das Impressum ist Pflicht.
2. **Probe-Modus einschalten:** Umgebungsvariable `BSA_PROBE=1` für den Dienst setzen und den Dienst neu starten
   (Linux: `sudo systemctl edit backsaide2`, Zeile `Environment=BSA_PROBE=1` unter `[Service]`; Docker: `-e BSA_PROBE=1`).
   Im Protokoll steht dann „PROBE SERVER“. Ab dann gelten 5 MB je Datei und 2 GB insgesamt.
3. **Einladen:** Verwaltung, Reiter **Einladungen**. Optional eintragen, für wen der Link ist (sieht nur du), und wie
   viele Tage der Zugang gelten soll (1 bis 30, Standard 14). „Einladung erstellen“ zeigt den Link **ein einziges Mal**.
   Kopiere ihn und schick ihn nur dieser Person. Er gilt einmal und 48 Stunden; offene Einladungen kannst du
   zurückziehen.
4. **Was die Testperson erlebt:** Sie öffnet den Link, gibt einen Namen ein, bestätigt die Regeln und dass sie
   mindestens 18 ist. Danach sieht sie einen **Koppelcode mit QR-Code für die Android-App** und einen Knopf zur
   Anmeldung im Browser (dort richtet sie die Zwei-Faktor-Anmeldung ein). Ihr Tresor enthält gleich Beispielnotizen.
5. **Untätigkeit:** Nach 10 Minuten ohne Bedienung erscheint ein Hinweis mit Countdown und „Ich bin noch da“. Nach
   12 Minuten setzt der Server ihren Tresor auf die Beispielnotizen zurück; alles, was sie angelegt hat, ist dann weg.
   Ihr Zugang bleibt bis zum Ablauf. Danach löscht der Server das Konto ganz.
6. **Gesperrt für Testpersonen:** E-Mail, Claude (MCP), Agenten-Cockpit, Erweiterungen, Rechner-Agent, Sicherung,
   Import, Update, das Teilen des eigenen Tresors und die Verwaltung. Ansehen geht, beim Benutzen erscheint „Diese Funktion gibt es nur auf deinem
   eigenen backsAIde-Server“ mit Link zur Anleitung. Der Server prüft das selbst, nicht nur die Oberfläche.
   Dich als Besitzer und Konten, die du selbst unter „Benutzer“ anlegst, betrifft nichts davon.

**Pflichten, die du selbst erfüllen musst** (Vorschlag aus der Rechtsprüfung, keine Rechtsberatung):
- **Auftragsverarbeitungsvertrag** mit dem Hoster abschließen (bei Hetzner im Konto unter „Datenschutz“ mit einem
  Klick).
- **Sicherungen und Protokolle kurz halten:** höchstens 7 Tage. backsAIde behält im Probe-Modus von selbst höchstens
  7 automatische Sicherungen (eine am Tag). Snapshots beim Hoster und die Protokolle von nginx stellst du selbst auf
  höchstens 7 Tage. So steht es im Datenschutzhinweis des Probe-Servers.
- **Meldeweg:** Deine E-Mail-Adresse im Impressum dient auch für Hinweise auf rechtswidrige Inhalte. Prüfe solche
  Hinweise zügig und entferne Inhalte oder Zugänge, wenn nötig (unter Benutzer, Konto entfernen).
- Den **Quellcode-Link** (AGPL) zeigt backsAIde schon selbst in der Fußzeile.

## 5p. Text aus Foto: Zettel, Briefe und Termine abfotografieren (seit 9.1)

Du fotografierst einen handgeschriebenen Zettel, einen Brief oder einen Terminzettel, und backsAIde schlägt dir daraus
eine Notiz und Termine vor. Den Text liest **Claude Code auf deinem eigenen Rechner** (läuft mit Claude Code), nicht
der Server und kein anderer Dienst.

**Was du brauchst:** das Agenten-Cockpit (Einstellungen › Erweiterungen), einen gekoppelten Rechner mit dem
Rechner-Agenten ab Version 9.1.0 (Abschnitt 5i) und Claude Code auf diesem Rechner, in dem du angemeldet bist.

1. **Einschalten** (ab Werk aus): Einstellungen › Meine Daten › „Text aus Foto“ auf **An**. Lies den Hinweis (was an
   Anthropic geht, wie lange es dort liegt, nur eigene Fotos) und hake „Ich habe den Hinweis gelesen“ an. Der Link im
   Hinweis führt zu den Datenschutz-Einstellungen von Claude, dort kannst du die Einstellung zur Modellverbesserung
   (bei Claude unter Einstellungen › Datenschutz, englisch „Help improve Claude“) ausschalten.
2. **Foto machen:** im Menü „Text aus Foto“ oder in der Leiste das Kamera-Symbol. **Foto aufnehmen** öffnet am Handy
   die Kamera, **Bild wählen** die Galerie oder die Dateiauswahl. Am PC wählst du ein Bild aus.
3. **Warten:** Claude liest das Bild, das dauert meist unter einer Minute.
4. **Prüfen und übernehmen:** Du siehst den erkannten Text (änderbar) und gefundene Termine mit Datum. Hake an, was du
   willst, und drücke **Übernehmen**. Erst dann entsteht eine neue Notiz „Text aus Foto …“ mit dem Vermerk „von Claude
   aus Foto erkannt“, dem Foto als Anhang und den Terminen als Aufgaben (`- [ ] … 📅 JJJJ-MM-TT`). **Verwerfen**
   speichert nichts. Ein Vorschlag bleibt 30 Minuten abrufbar.

**Wenn es nicht klappt:** „Dein Rechner ist nicht verbunden“: Rechner-Agent am PC starten (Symbol unten rechts) und
noch einmal versuchen. „Rechner-Agent ist zu alt“: Agent auf 9.1.0 aktualisieren. „Claude Code meldet …“: am PC einmal
`claude` starten und mit `/login` anmelden. Höchstens 20 Fotos pro Stunde; die Meldung sagt, wann das nächste geht.

**Gut zu wissen:** Ortsangaben und andere Zusatzdaten (Exif) entfernt der Server, bevor das Foto weitergeht. Auf deinem
PC liegt es nur während der Erkennung in einem eigenen Ordner (`backsAIde-Arbeit\.ocr`), danach löscht der
Rechner-Agent ihn; Claude Code legt dafür kein Sitzungsprotokoll an. Für die Erkennung lädt Claude Code deine eigenen
Anweisungen (CLAUDE.md), Erinnerungen und Hooks nicht; es gelten nur die Anmeldung und die Einstellungen deines
Claude-Kontos. Schaltest du die Funktion aus, während eine
Erkennung läuft, bricht sie ab. Fotografiere nur eigene Unterlagen
oder solche, die du weitergeben darfst. Mit einem Claude-Abo nur für dich persönlich. Auf einem Probe-Server ist die
Funktion für Testpersonen gesperrt. Ausschalten: derselbe Schalter auf **Aus**.

## 5c. Programm-Update (seit 2.7.0)

Unter Menü, Einstellungen, Reiter „Update“ kannst du auf "Nach Update suchen" drücken. Der Server fragt dann bei GitHub (Repository backsAIde/backsAIde) nach einer neueren Version. Gefunden: "Jetzt installieren" (mit Bestätigung). Der Server prüft die Signatur, tauscht das Programm und startet neu. Läuft das neue Programm nicht, geht der Dienst nach drei Versuchen von selbst auf die alte Version zurück. Ohne Knopfdruck fragt der Server nie nach. Abschalten: Umgebungsvariable BSA_UPDATE_CHECK=off.

**Tipp: Notizen bei Updates nie anfassen lassen (seit 8.4.2 im Handbuch):** Ein Update von backsAIde tauscht nur das Programm; deine Notizen, Anhänge und Tresore bleiben, wie sie sind. Lässt du Claude oder einen anderen KI-Helfer Software bauen, aktualisieren oder ändern, gib ihm diese Regel fest mit, zum Beispiel in deiner `CLAUDE.md`: „Greife bei Updates oder Änderungen einer Software nie bereits erstellte Notizen oder Dateien mit Einträgen von backsAIde, Obsidian oder anderen Second-Brain-Programmen an. Prüfe vor jedem Update die neue Software, ob sie Notizen, Ordner oder das Speicherformat verändert, damit diese Regel eingehalten wird.“ Das gilt genauso für Obsidian und andere Notiz-Programme. Vor einem Update hilft zusätzlich eine frische Sicherung (Abschnitt 7).

**Signaturprüfung bei jedem Start (seit 5.0):** Neben dem Programm liegt seine signierte Beschreibung (`backsaide-server.cjs.manifest.json`). Vor jedem Start prüft das Startprogramm des Dienstes Prüfsumme und Signatur des Rechteinhabers. Das Startprogramm, die Prüfung und der öffentliche Schlüssel liegen in einem Ordner, den nur der Administrator ändern kann (Linux, Pi, Mac `/usr/local/lib/backsaide2`, Windows der Ordner `bin`, NAS der schreibgeschützte Ordner `system`). Ist das Programm verändert oder fehlt die Signatur, startet es nicht: Gibt es ein signiertes Vorgänger-Programm, nimmt der Dienst dieses, sonst bleibt er aus und meldet im Protokoll „no valid signature“. Abhilfe: backsAIde neu installieren, die Daten bleiben erhalten. Befehlszeile: node backsaide-server.cjs update --check oder update --apply.

**Node.js-Version (seit 7.5):** Ab 7.5.0 braucht backsAIde Node.js 22.13 oder neuer. Die signierte Beschreibung eines Updates nennt jetzt auch die nötige Node.js-Version (eigene Signatur, ältere Server und Startprogramme lesen die Beschreibung weiter wie bisher). Läuft der Server mit einem älteren Node.js, zeigt die Update-Seite statt „Jetzt installieren“ einen Hinweis, und der Server lehnt das Update ab, bevor er etwas verändert. Abhilfe: Node.js 22 (LTS) oder neuer installieren, am einfachsten den Installer von backsAIde noch einmal ausführen (die Daten bleiben erhalten), danach das Update installieren.

## 6. Freie Software, Mitglieder und Übergabe (seit 7.0)

- **Freie Software:** backsAIde steht seit 7.0 unter der GNU AGPL-3.0 (oder einer späteren Version). Es kostet nichts, es gibt keine Testzeit, keine Plätze und keine Lizenzcodes. Nichts wird aus Lizenzgründen gesperrt: Browser, App und Claude laufen ohne Zeitgrenze. Das Programm fragt nirgends nach, es gibt keine Telemetrie. Den Quellcode gibt es unter `https://github.com/backsAIde/backsAIde`; der Link steht auch unter Menü, **Über backsAIde und Export**, in der Verwaltung und in der Fußzeile. backsAIde wird ohne jede Gewährleistung bereitgestellt, soweit gesetzlich zulässig; es gibt kein Support- und kein Update-Versprechen.
- **Mitglieder-Höchstzahl:** Ab Werk dürfen höchstens **10 Personen** auf einem Server ein Benutzerkonto haben, der Besitzer zählt mit. Ein Admin ändert die Zahl in der Verwaltung, Reiter Benutzer (1 bis 200, nur im Browser). Ist die Zahl erreicht, lehnt der Server neue Personen mit einem Hinweis ab. Senkt man die Zahl, wird niemand entfernt, es kommen nur keine neuen Personen dazu. Koppelcodes, neue Schlüssel, Claude-Verbindungen und Importe legen keine Personen an.
- **Schlüssel je Mitglied:** Ein Mitglied (kein Admin) hat höchstens **30 Schlüssel** für Geräte und Claude-Verbindungen zusammen. Der Reserveschlüssel zählt nicht mit. Ist die Grenze erreicht, sperrst du unter Menü, **Schlüssel** ein Gerät, das du nicht mehr brauchst; dort steht bei jedem Schlüssel, wann er **zuletzt benutzt** wurde. Für Admins gilt nur die Grenze des ganzen Servers.
- **Claude neu verbinden:** Verbindest du Claude mit demselben Zugangsschlüssel noch einmal, ersetzt die neue Verbindung die alte.
- **Übergabedatei:** Unter Menü, **Über backsAIde und Export**, „Export herunterladen“ (nur im Browser, nicht für Claude-Schlüssel). Es entsteht eine ZIP-Datei: alle Notizen als Markdown in ihren Ordnern, Anhänge unter `Anhänge/`, Verweise darauf umgeschrieben, dazu `LIES-MICH.txt`. Den entpackten Ordner öffnet Obsidian direkt als Tresor. Die Datei ist nicht verschlüsselt.
- **Update von 6.x:** Die Daten bleiben, wie sie sind. Ein Server, der unter 6.9 nach der Testzeit nur lesen durfte, schreibt nach dem Update wieder. Alte Lizenz- und Notfallcodes (`BSA-…`) werden nicht mehr angenommen und auch nicht gebraucht.

**Eine weitere Person einladen (seit 7.4.5 im Handbuch):** Ein Admin legt die Person im Browser an: Menü, Verwaltung, Reiter Benutzer, Name eingeben, „Anlegen und Koppelcode erzeugen“. Der Koppelcode gilt einmal und kurz (Uhrzeit steht dabei); ist er abgelaufen, gibt der Knopf „Koppelcode“ in der Liste einen neuen, solange die Person noch kein Gerät hat. Den Code nur dieser Person geben, am besten getrennt von der Anleitung (Telefon, SMS). Die Person öffnet die Adresse des Servers, tippt auf „Weiter“, dann „Weitere Möglichkeiten“ und „Mit Koppelcode anmelden“ (oder scannt den QR-Code). Danach richtet sie als Erstes ihre **eigene** Zwei-Faktor-Anmeldung ein (eigene Authenticator-App, eigener Schlüssel; Abschnitt 6b) und hebt ihre Notfall-Codes auf. Jede Person hat ihren persönlichen Tresor „Notizen“, den auch Admins nicht sehen; gemeinsame Notizen liegen in geteilten Tresoren, in die ein Admin sie einträgt. Nach einem Neustart des Servers kann nur ein Admin ihn wieder entsperren. Eine fertige Anleitung zum Weitergeben gibt es als PDF neben den Paketen (`backsAIde-Anleitung-neuer-Benutzer.pdf`).

**Per Link einladen (seit 9.2):** Statt eines Koppelcodes kann ein Admin einen Einladungslink schicken: Menü, Verwaltung, Reiter Einladungen. Optional „Für wen“ eintragen (sieht nur der Admin), Gültigkeit 1 bis 7 Tage wählen, „Beispielnotizen anlegen“ an- oder abhaken, dann „Einladungslink erstellen“. Der Link wird nur dieses eine Mal angezeigt: kopieren und nur der eingeladenen Person schicken. Sie öffnet ihn, gibt ihren Namen ein und tippt „Zugang einrichten“; danach zeigt die Seite den QR-Code für die App und den Koppelcode für den Browser. Als Erstes richtet sie ihre Zwei-Faktor-Anmeldung ein. Der Link gilt nur einmal. Offene Einladungen lassen sich in der Liste zurückziehen; dort steht auch, wer eine Einladung eingelöst hat. Die Höchstzahl der Personen gilt auch hier. Auch beim Anlegen unter „Benutzer“ gibt es das Häkchen „Beispielnotizen anlegen“: Der neue, leere Tresor bekommt dann vier kurze Beispielnotizen zum Ausprobieren, die die Person löschen kann. Vorhandene Tresore werden nie verändert.

**Speicher je Tresor (seit 9.2):** Unter Verwaltung, Speicher steht, wie viel Platz die Anhänge jedes Tresors belegen. Ab Werk gibt es keine Grenze. Wer verhindern will, dass eine Person allen anderen den Platz wegnimmt, setzt den Haken „Grenze je Tresor“, trägt eine Zahl in MB ein und tippt „Speichern“. Ist die Grenze erreicht, nimmt der Tresor keine neuen Anhänge mehr an und sagt das deutlich; vorhandene Anhänge bleiben immer.

**Hilfe-Videos ohne neuen Bau (seit 9.2):** Jeder Reiter hat einen Platz für ein kurzes Erklärvideo. Ein Admin füllt ihn unter Verwaltung, Hilfe-Videos: „Video hinzufügen“ (MP4 mit H.264, höchstens 50 MB) und auf Wunsch „Standbild“ (JPG). Ein eigenes Video ersetzt ein mitgeliefertes; „Eigenes Video löschen“ holt das mitgelieferte zurück. Wo kein Video liegt, sehen die anderen keinen Knopf. Die Videos liegen im Ordner `hilfe` des Servers, kommen nicht in die Sicherung (Originale also selbst aufheben) und sind ohne Anmeldung abrufbar: keine persönlichen Inhalte hineinnehmen. Nur Videos hochladen, an denen du die Rechte hast, auch an Musik und Bildern darin. Wer gar keine Videos möchte, schaltet bei der Einrichtung oder später unter Verwaltung, Module das Modul „Hilfe-Videos“ aus.

**Abmeldung im Browser nach 10 Minuten:** Wer im Browser 10 Minuten nichts tippt, klickt oder scrollt, wird abgemeldet und sieht „Du wurdest nach 10 Minuten ohne Eingabe abgemeldet“. Der Server prüft das selbst; automatische Hintergrund-Abrufe (Live-Aktualisierung) verlängern die Sitzung nicht. Die Android-App und Claude sind davon nicht betroffen.

**Vernetzung (Graph):** Menü, Vernetzung zeigt alle Notizen als Punkte und ihre `[[Links]]` als Linien, farbig nach Ordner, wie die Graph-Ansicht von Obsidian. Titel sind ab Werk ausgeblendet, bis du „Titel anzeigen“ einschaltest (seit 9.1); zeigst du mit der Maus auf einen Punkt, steht nur sein Titel da, und ein angetippter Punkt zeigt immer seinen Namen und „Öffnen“. „Nur Nachbarn“ zeigt den lokalen Graph einer Notiz. Ziehen verschiebt, Mausrad oder zwei Finger zoomen.

Server-ID und Geräteliste liegen in zwei verschlüsselten Kopien (`license.bin` und `meta/license.copy`, Name aus früheren Versionen) mit Speicherzähler. Fehlt eine Kopie oder wird sie zurückgesetzt, gilt die mit dem höheren Zähler, benutzte Notfallcodes bleiben benutzt. Fehlen beide, bekommt der Server eine neue Server-ID.

## 6a. Betreiber, Rechtsseiten, Schlüsselverlust (seit 2.3.0)

**Betreiberdaten:** Beim ersten Öffnen nach dem Update verlangt der Server einmalig Name und Anschrift des Betreibers (Impressumsdaten) und einen Haken, dass er die Lizenz gelesen und die Datenschutzhinweise zur Kenntnis genommen hat. Danach zeigen `/legal/impressum`, `/legal/datenschutz` und `/legal/bedingungen` (seit 7.0 der Lizenztext der GNU AGPL-3.0) sowie die Fußzeile der Download-Seite diese Daten. **Seit 5.3:** Bei einer Privatperson bleiben Name, Anschrift und E-Mail ab Werk verschlüsselt; öffentlich (Seiten, `/v2/operator`, `/v2/health`, Klartextkopie `operator.public.json`) steht nur „Privater Server“. Ein Impressum ist nur nötig, wenn der Server nicht ausschließlich persönlichen oder familiären Zwecken dient oder geschäftsmäßig angeboten wird (§ 5 DDG, § 18 Abs. 1 MStV); dann bei der Einrichtung den Haken setzen oder später unter Menü, Über backsAIde und Export, Betreiber umschalten (nur im Browser). Firma oder Verein: Impressum immer öffentlich. Server, die vor 5.3 eingerichtet wurden, bleiben öffentlich, bis man umschaltet. Der Betreiber ist Verantwortlicher für die Notizen, der Rechteinhaber hat keinen Zugriff. Die Texte sind Entwürfe. Die App holt den Namen beim Anmelden vom Server und speichert ihn verschlüsselt auf dem Handy.

**Sperre nach falschen Schlüsseln:** Pro Absenderadresse. Ab dem dritten Fehlversuch erscheint „Noch N Versuche“, ab dem fünften steigende Wartezeit (1, 5, 15, höchstens 60 Minuten). Gespeichert wird nur ein Prüfwert der Adresse, nach 24 Stunden ohne Versuch oder nach einem richtigen Schlüssel gelöscht. Auch ein richtiger Schlüssel wartet, solange seine Adresse gesperrt ist; bereits angemeldete Geräte sind nicht betroffen. Die Sperrmeldung zeigt die Server-ID und `info@backsaide.de`.

**Reserveschlüssel:** Unter Menü, Schlüssel, Reiter „Reserveschlüssel“ erzeugen, aufschreiben oder ausdrucken, dann „Aufgeschrieben“ bestätigen (erst dann gilt er, ein älterer wird ungültig). Er öffnet nur den Notfall-Zugang im Browser: verlorene Schlüssel sperren, Koppelcode für ein neues Gerät erzeugen, neuen Reserveschlüssel anlegen. Notizen sieht er nicht, `/mcp` ist für ihn gesperrt. Nach jeder Benutzung zeigen alle Geräte einen Hinweis, und er muss erneuert werden. In der Android-App meldet er sich nicht an (Browser benutzen).

**Notfallcode (seit 7.0 am Server selbst):** Wer auch den Reserveschlüssel verloren hat, erzeugt direkt am Server einen Notfallcode, zum Beispiel auf dem Pi mit `sudo -u backsaide BSA_DATA=/var/lib/backsaide2 node /opt/backsaide2/backsaide-server.cjs emergency-code`. Dafür braucht man Zugang zur Konsole des Servers; niemand sonst, auch nicht die Entwickler von backsAIde, kann einen Code erzeugen. Der Code gilt 24 Stunden und nur einmal, höchstens 3 sind gleichzeitig offen. Auf der Anmeldeseite unter „Schlüssel verloren?“ eingeben, daraus entsteht ein Reserveschlüssel, der **erst nach 48 Stunden** funktioniert. Währenddessen zeigen angemeldete Geräte einen Hinweis mit „Abbrechen“. Der Betreiber kann Notfallcodes unter Einstellungen ganz abschalten. Der Notfallcode wirkt nur bei laufendem, geöffnetem Server; nach einem Neustart ohne gültigen Schlüssel hilft auch er nicht. Codes des Herstellers aus 6.9 und älter (`BSA-…`) gelten nicht mehr.

## 6b. Zwei-Faktor-Anmeldung (seit 2.4.0)

**Wofür:** Der Server hängt im Internet. Ein gestohlener Zugangsschlüssel allein soll nicht reichen. Ist Zwei-Faktor an, braucht jedes **neue** Gerät oder jeder neue Browser einmal den 6-stelligen Code aus einer Authenticator-App (Google Authenticator, Microsoft Authenticator, Aegis, 2FAS). Die App und andere Programme (Bearer-Schlüssel mit Geräte-Kennung) gelten danach als freigegeben. Ein **Browser** meldet sich dagegen bei jeder neuen Sitzung mit Code an: Die Sitzung hält höchstens 30 Tage und geht bei einem Server-Neustart (zum Beispiel Stromausfall am Pi) verloren, dann ist wieder ein Code nötig. Das ist Absicht, so reicht auch ein gestohlener Schlüssel nie für den Browser.

**Einrichten:** Auf einem **neuen Server** kommt die Einrichtung gleich nach den Betreiberdaten und ist Pflicht (nicht überspringbar, nicht abschaltbar). Auf einem **bestehenden Server** (zum Beispiel dem Pi) erscheint ein dauerhafter Hinweis; einschalten unter Einstellungen, Zwei-Faktor-Anmeldung: QR-Code scannen, ersten Code eingeben, dann werden **10 Notfall-Codes** einmalig angezeigt (aufschreiben, getrennt vom Handy aufbewahren). Beim Einschalten bleiben alle bisher benutzten Geräte freigegeben.

**Anmelden:** Browser und App fragen nach dem Schlüssel und dann, falls das Gerät neu ist, nach dem Code. Ein Notfall-Code ersetzt den Code aus der App und gilt einmal. Ein Code gilt auch nur einmal. Falsche Codes werden für den ganzen Server gezählt; nach fünf Fehlern wartet der Server zunehmend länger. Koppelcodes (Abschnitt 4a) geben das neue Gerät ohne Code frei, weil du dafür schon angemeldet sein musst.

**Claude-Schlüssel:** Beim Erzeugen eines Schlüssels gibt es den Haken „Für Claude (gilt ohne Code)“. So ein Schlüssel funktioniert ohne Code, aber nur für die Claude-Anbindung (`/mcp`), nicht für Browser und App. Das ist bewusst nur ein Faktor, weil Claude Desktop keinen Code eintippen kann. Wer ihn stiehlt, kommt an die Notizen. Deshalb nur einen eigenen Schlüssel dafür anlegen und bei Verdacht sperren. Bereits vorhandene Schlüssel, deren Bezeichnung „Claude“ enthält, und Schlüssel, die schon von Claude benutzt wurden, bleiben beim Einschalten für Claude gültig. Ein Schlüssel mit anderem Namen, den du in Claude Desktop einträgst, braucht nach dem Einschalten einen neuen Schlüssel mit dem Haken „Für Claude“. Ein Claude-Schlüssel kann keine Codes prüfen und damit auch die Code-Sperre nicht auslösen.

**Verlust des Handys mit der Authenticator-App:** Mit einem Notfall-Code kommst du auf einem neuen Gerät hinein (jeder Code einmal). Eine neue Authenticator-App bekommt aber erst nach einem Zurücksetzen ein neues Geheimnis. Auf Servern ohne Pflicht schaltest du Zwei-Faktor mit einem Notfall-Code aus und richtest ihn neu ein. Sonst, und wenn die Notfall-Codes weg sind: Der Reserveschlüssel (Abschnitt 6a) oder ein Notfallcode des Entwicklers setzt Zwei-Faktor zurück. Alle Geräte zeigen danach einen Warnhinweis, den nur ein normaler Schlüssel wegklicken kann. Das ist der Rettungsweg und zugleich die Schwachstelle: **Der Reserveschlüssel bleibt ein Generalschlüssel.** Wer ihn hat, kann Zwei-Faktor zurücksetzen. Bewahre ihn so sicher auf wie ein Tresorschlüssel.

**Sperre durch Fehlversuche:** Die Code-Sperre gilt für den ganzen Server. Wer einen normalen (gestohlenen) Schlüssel hat, kann sie mit falschen Codes auslösen und so neue Geräte und Browser des Besitzers zeitweise blockieren (bis zu 60 Minuten). Bereits freigegebene Geräte, Claude und der Reserveschlüssel laufen weiter. Das ist der Preis dafür, dass sich ein sechsstelliger Code nicht erraten lässt.

**Dateien:** Löscht jemand mit Zugriff auf den Pi die Datei `mfa.bin`, ist Zwei-Faktor aus. Wer den Pi-Datenordner hat, hat aber ohnehin die verschlüsselten Daten in der Hand. Eine beschädigte `mfa.bin` macht den Server unbenutzbar, bis sie gelöscht oder aus der Sicherung zurückgespielt wird. Programme ohne Geräte-Kennung (ältere Clients) werden bei eingeschaltetem Zwei-Faktor abgewiesen; die Kennung ist Pflicht.

**Pflicht auf neuen Servern:** Solange Zwei-Faktor dort nicht eingerichtet ist, lehnt der Server alles außer Einrichtung, Betreiberdaten und Status ab (Fehler `mfa_setup_required`). Wer nach der Installation als Erster mit dem Erstschlüssel kommt, richtet Zwei-Faktor ein; deshalb den Erstschlüssel sofort benutzen und das Protokoll leeren.

**Schlüssel als Datei (seit 2.4.1):** Überall, wo ein Schlüssel, Reserveschlüssel, Claude-Schlüssel oder die Notfall-Codes einmal angezeigt werden, gibt es „Als Datei speichern“. Die Datei (Textdatei, ohne Server-Adresse) entsteht nur in deinem Browser. **Lege sie sofort auf einen USB-Stick oder in deinen Passwort-Manager und lösche sie aus dem Download-Ordner.** Downloads werden oft automatisch in eine Cloud kopiert (OneDrive, Google), und wer die Datei hat, hat den Schlüssel; beim Reserveschlüssel ist das der Generalschlüssel. Auf der Anmeldeseite im Browser gibt es „Schlüssel aus Datei einlesen“ (zur Rettung, wenn du den Schlüssel nicht abtippen willst). Zwei-Faktor gilt trotzdem: Ein neues Gerät braucht weiter den Code. In der Android-App gibt es den Dateiknopf nicht; dort Schlüssel im Browser speichern und abtippen oder einen Koppelcode nehmen.

**Uhr:** Die Codes hängen an der Uhrzeit. Die Uhr des Pi muss stimmen (automatische Zeit per Netzwerk eingeschaltet). Ein Fenster von ±30 Sekunden wird toleriert.

**Grenzen (ehrlich):** Die Freigabe hängt an einer zufälligen Geräte-Kennung, die das Gerät mitschickt. Wer Schlüssel **und** die Kennung eines freigegebenen Geräts kopiert, ist drin; das ist schwerer als ein gestohlener Schlüssel, aber kein Zwei-Faktor im Sinne einer Bank-App. Der QR-Code wird in deinem Browser aus dem Server-Geheimnis erzeugt und nicht gespeichert; zeige ihn nur dir.

## 6c. Automatische Abmeldung (seit 7.2)

- **Ab Werk an:** Nach 10 Minuten ohne Eingabe meldet der Browser dich ab (30 Minuten mit verbundenem Claude im
  Agenten-Cockpit), eine Minute vorher kommt eine Warnung mit „Angemeldet bleiben“.
- **Ausschalten** unter Einstellungen › Sitzung, „Automatische Abmeldung bei Untätigkeit“. Dafür brauchst du die
  Zwei-Faktor-Anmeldung (oben): Du gibst einen deiner Zugangsschlüssel und einen frischen Code aus der
  Authenticator-App ein. Das gilt dann für alle Browser, in denen du angemeldet bist, nicht für die App.
  **Auf eigene Gefahr:** Ohne Abmeldung bleibt backsAIde offen, bis du dich selbst abmeldest; wer an dein Gerät kommt,
  kann deine Notizen lesen, ändern und löschen. Nur bei einem Gerät, das nur du benutzt und das eine eigene
  Bildschirmsperre hat.
- **Wieder einschalten** geht jederzeit mit einem Klick.
- **Trotzdem endet** eine Anmeldung spätestens nach 30 Tagen, beim Abmelden, wenn der Schlüssel widerrufen wird und
  wenn der Server neu startet.
- **Admins** können das Ausschalten unter Verwaltung › Benutzer für den ganzen Server verbieten; dann gilt die
  Abmeldung sofort wieder für alle. Auf einem Server für mehrere Personen (Verein, Firma) empfiehlt sich das.

## 6d. Logo und Farbe (seit 7.2)

Das Logo (Büste mit Fingerabdruck, „backsAIde · your private Second Brain“, seit 7.6 mit „private“) steht auf Empfang, Anmeldung, Einrichtung und
unter Über backsAIde; ein Klick darauf führt zur Startseite. Die Akzentfarbe ist jetzt Violett; wer lieber Blau mag,
wählt es unter Einstellungen bei „Akzentfarbe“.

## 6b. Skill-Bibliothek

Unter **Menü, Skills** liegen deine Claude-Skills verschlüsselt auf dem Server. Auf jedem Rechner reicht der eine Skill `backsaide-skills` (unter `/download`), er holt die passenden Skills über den Konnektor (Werkzeuge `skills_catalog`, `skill_get`, `skill_file`). Claude liest nur, ändern geht nur im Browser.

**Ordner (seit 5.2):** Skills lassen sich in eigene Ordner und Unterordner ordnen (bis 5 Ebenen, je bis 40 Zeichen: Buchstaben, Ziffern, Leerzeichen und `. _ - & + ( )`). Beim Import wählst du einen Ordner; Unterordner aus der ZIP-Datei werden übernommen, ein gemeinsamer oberster Ordner (zum Beispiel `skills`) fällt weg. Ein Skill, der schon in der Bibliothek ist, bleibt beim erneuten Import in seinem Ordner. „Ordner …“ verschiebt einen Skill, über den Ordnerbaum benennst oder verschiebst du ganze Ordner. Die Ordner sind nur deine Ordnung: Der Katalog für Claude enthält immer alle eingeschalteten Skills aus allen Ordnern, mit Ordnername. Auf der Platte bleibt alles flach und verschlüsselt, auch die Ordnernamen.

## 7. Datensicherung (alle Server, seit 5.0)

Der Zugangsschlüssel liegt nie auf dem Server, sondern nur bei dir (aufgeschrieben oder als Datei). Geht der Server kaputt, fehlen also nicht die Schlüssel, sondern die Daten. Dafür gibt es zwei Wege, die zusammen gehören:

1. **Sicherung herunterladen:** Im Browser unter **Menü, Über backsAIde und Export, Sicherung** auf „Sicherung herunterladen“. Es entsteht eine Datei `backsAIde-Sicherung-JJJJ-MM-TT_HH-MM.bsa` mit allen Notizen, Versionen, Anhängen, Skills, Schlüsseleinträgen, Zwei-Faktor-Daten und Geräteliste, verschlüsselt wie auf dem Server. Ohne einen deiner Schlüssel ist sie für niemanden lesbar. Lege sie auf deinen PC, einen USB-Stick oder in einen Cloud-Speicher, aber nicht nur auf den Server selbst. Hast du noch nie oder vor mehr als 30 Tagen eine Sicherung heruntergeladen, erinnert dich backsAIde oben auf der Startseite.
2. **Automatische Sicherung auf dem Server:** Linux, Mac, Windows-Server, NAS und Pi schreiben jeden Tag selbst eine Sicherung in einen eigenen Ordner (Linux und Pi `/var/backups/backsaide2`, Mac `/usr/local/var/backsaide2-sicherung`, Windows `C:\ProgramData\backsAIde2\sicherung`, NAS der Ordner `sicherung` neben `compose.yaml`). Ab Werk bleiben die neuesten 14; hat sich nichts geändert, entsteht keine neue Datei. Der Stand zeigt sich unter Menü, Über backsAIde und Export. Dort stellst du (seit 5.1) auch ein, wie viele Sicherungen bleiben (1 bis 60) und nach wie vielen Tagen backsAIde anbietet, ältere zu löschen (ab Werk 7, 0 = nie fragen). Gelöscht wird nur nach deinem „Ja, löschen“, und die neueste Sicherung bleibt immer. Jede Sicherung ist eine vollständige Kopie: Auf einem Cloud-Server mit wenig Platz lohnen sich wenige, zum Beispiel 3; die wichtigste Kopie ist ohnehin die heruntergeladene auf einem anderen Gerät.

**Stimmig geschrieben:** Die Sicherung startet erst, wenn kein Schreibvorgang mehr läuft. Neue Schreibvorgänge warten den kurzen Moment, in dem der Server den Stand festhält (Bruchteile einer Sekunde, auch bei großen Datenmengen). Danach wird die Datei geschrieben, auf die Platte gezwungen, vollständig zurückgelesen und gegen ihre Prüfsummen verglichen. Erst dann bekommt sie ihren Namen. Eine halb geschriebene Sicherung gibt es dadurch nicht.

**Wiederherstellen auf einem neuen Server:** Den neuen Server ganz normal installieren. Auf der Einrichtungsseite statt „Einrichten“ unten **„Stattdessen aus einer Sicherung wiederherstellen“** wählen, Einrichtungscode, Sicherungsdatei und einen bisherigen Zugangsschlüssel eingeben (oder die Schlüsseldatei wählen). Der Server prüft jede Datei der Sicherung und übernimmt sie erst, wenn dein Schlüssel sie öffnet. Danach meldest du dich mit dem bisherigen Schlüssel und dem bisherigen Zwei-Faktor-Code an; Notizen und Geräte-Schlüssel sind wieder da. Eine Wiederherstellung geht nur auf einem neuen, noch nicht eingerichteten Server.

**Wichtig:** Die automatische Sicherung liegt auf demselben Gerät wie der Server. Gegen einen Plattenschaden, Diebstahl oder einen gelöschten Cloud-Server hilft nur eine Sicherung an einem anderen Ort, also die heruntergeladene Datei oder eine Kopie des Sicherungsordners. Ohne Sicherung und ohne Schlüssel kann niemand deine Notizen wiederherstellen, auch der Hersteller nicht.

## 7a. Zusätzliche USB-Stick-Sicherung (Pi)

Täglich um 03:30 Uhr kopiert `deploy/backsaide2-backup.sh` den Datenordner als eine Tar-Datei auf den zweiten USB-Stick (Ordner `Sicherungen/backsaide2`). Der Stick wird nur für die Sicherung eingehängt und danach wieder abgehängt. Die Daten sind schon verschlüsselt, der Stick braucht keinen eigenen Schutz, aber ohne Zugangsschlüssel ist auch die Sicherung unlesbar. Jede Sicherung wird nach dem Schreiben vom Stick zurückgelesen und per Prüfsumme verglichen. Die letzten 14 bleiben erhalten. Ergebnis im Protokoll: `journalctl -t backsaide2-backup`.

Installation: `backsaide2-backup.sh` nach `/usr/local/sbin/`, `backsaide2-backup.service` und `.timer` nach `/etc/systemd/system/`, dann `sudo systemctl enable --now backsaide2-backup.timer`. Die Stick-Kennung (UUID) steht oben im Skript.

Sofort sichern: `sudo systemctl start backsaide2-backup.service`.

Wiederherstellen (Server vorher stoppen):

```bash
sudo systemctl stop backsaide2
sudo mv /var/lib/backsaide2 /var/lib/backsaide2.alt
sudo mount -o ro /dev/sdb1 /mnt
sudo tar -C /var/lib -xf /mnt/Sicherungen/backsaide2/backsaide2-JJJJ-MM-TT-HHMM.tar
sudo umount /mnt
sudo chown -R backsaide:backsaide /var/lib/backsaide2
sudo systemctl start backsaide2
```

Grenzen: Die Sicherung liegt am selben Gerät. Brand, Diebstahl oder Überspannung treffen Pi und Stick zugleich. Wer das abdecken will, kopiert den Stick gelegentlich an einen anderen Ort. Fehlschläge (Stick fehlt) meldet das Programm nur im Protokoll, nicht per Nachricht.

## 7b. Sicherungs-Zentrale, zweiter Ort und Zustand (seit 7.5)

Unter **Verwaltung** gibt es für Admins zwei neue Reiter.

**Sicherung:** Hier steht, wann die letzte automatische Sicherung geschrieben und geprüft wurde, ob sie geklappt hat (sonst mit Grund, zum Beispiel `ENOSPC` für eine volle Platte), wie groß sie ist, wie viele Sicherungen aufbewahrt werden und in welchem Ordner. Darunter der Verlauf der letzten 30 Tage.

- **Jetzt sichern** macht sofort eine Sicherung, auf genau demselben Weg wie die tägliche: Schreibvorgänge kurz anhalten, schreiben, zurücklesen und prüfen. Höchstens alle zwei Minuten, nie zwei gleichzeitig. Hat sich seit der letzten nichts geändert, steht „unverändert“ im Verlauf.
- **Rücksicherung testen** entpackt die neueste Sicherung in einen leeren Ordner (`.restore-test-…` im Datenordner), prüft jede Datei gegen ihre Prüfsumme, die Schlüsseldatei, jede Datenbank (SQLite `integrity_check`) und, solange der Server geöffnet ist, ob sich das Benutzerverzeichnis der Sicherung mit dem Schlüssel des Servers öffnen lässt. Danach wird der Ordner gelöscht. Die laufenden Daten fasst der Test nicht an. Er braucht freien Platz in etwa der Größe der Sicherung. Grenze: Notizen und Anhänge selbst werden dabei nicht einzeln entschlüsselt (nur Prüfsumme und Mindestgröße); ein fehlgeschlagener Test färbt den Zustand rot.
- **Aufbewahrung:** wie viele Sicherungen bleiben (1 bis 60, nur der Besitzer des Servers). Dieselbe Zahl gilt am zweiten Ort.
- **Sicherungsordner:** Ist er in der Server-Umgebung festgelegt (`BSA_BACKUP_DIR`, so richten es alle Installer ein), steht er nur zur Ansicht da. Sonst kann der Besitzer hier einen Ordner eintragen.
- **Nur eigene Sicherungen zählen (seit 7.5.1):** Der Server merkt sich jede Sicherung, die er selbst geschrieben oder kopiert hat (Name, Prüfsumme, Größe in `monitor.sqlite`). Nur diese gelten als neueste Sicherung, nur sie werden beim Rücksicherungs-Test geprüft (dabei wird auch die Prüfsumme verglichen) und nur sie werden beim Aufräumen gelöscht. Andere Dateien im Ordner, auch mit dem Namen einer Sicherung, fasst er nie an. Sicherungen von vor 7.5.1 bleiben deshalb liegen, bis du sie selbst löschst. **Die Sicherungsordner dürfen für andere Benutzer des Rechners nicht beschreibbar sein** (nur der Dienst-Benutzer von backsAIde und Admins), sonst könnte jemand dort Dateien unterschieben oder Sicherungen beschädigen.

**Zweiter Ort:** Ein USB-Stick oder ein Netzwerkordner (zum Beispiel `/media/usb/backsaide`, unter Windows `E:\Sicherung` oder `\\nas\sicherung`). Nach jeder geprüften Sicherung legt der Server dort eine Kopie ab, liest sie zurück und vergleicht die Prüfsumme mit dem Original; erst dann bekommt sie ihren Namen. Fehlt der Stick oder klappt die Kopie nicht, gibt es eine Warnung, die Sicherung im ersten Ordner bleibt gültig, und beim nächsten Durchlauf wird die neueste nachgeholt. Steckt der Stick nicht und es bleibt nur der leere Einhängeordner (er liegt dann auf einem anderen Laufwerk als bei der ersten Kopie), erkennt der Server das und meldet „nicht eingehängt“, statt auf die Systemplatte zu schreiben. Der Ordner muss es schon geben, der Server muss hineinschreiben dürfen, und er darf nicht im Datenordner oder im ersten Sicherungsordner liegen (das prüft der Server). Fest einstellen geht auch über die Umgebung: `BSA_BACKUP_DIR2`. Ein Netzwerkordner muss für den Dienst-Benutzer des Servers erreichbar sein (unter Windows läuft der Dienst nicht mit deinen Netzlaufwerken, also den vollständigen `\\server\freigabe`-Pfad nehmen und dem Dienstkonto dort Schreibrecht geben).

**Zustand:** Der Server prüft sich alle 10 Minuten und bei jedem Start selbst: Sicherung (älter als 26 Stunden oder fehlgeschlagen: rot; kein Sicherungsordner: gelb), zweiter Ort, Speicherplatz (über 90 % gelb, über 97 % rot), Arbeitsspeicher, TLS-Zertifikat (weniger als 14 Tage gültig gelb, weniger als 3 rot), Rechner-Agent des Besitzers (länger als einen Tag weg: gelb), Fehlanmeldungen der letzten 24 Stunden, Neustarts der letzten 24 Stunden und der letzte Rücksicherungs-Test. **Seit 7.6 außerdem:** *Eigene Adresse* (der Server ruft seine eigene Domain ab und erkennt sich an einer zufälligen Kennung je Start wieder; antwortet dort ein anderer backsAIde, ist das rot, zum Beispiel wenn der Router auf einen anderen Rechner zeigt; antwortet niemand, gelb, weil das von innen auch am Router liegen kann, von außen prüft es Uptime Kuma), *Uhrzeit* (unter Linux: mit einem Zeitserver abgeglichen? Sonst gelb, denn die Codes der Authenticator-App brauchen die richtige Zeit), *Raspberry Pi* (Temperatur über 80 °C gelb, über 85 °C rot; Unterspannung jetzt rot, seit dem Start gelb), *Datenträger beschreibbar* (nur noch lesbar: rot, sofort sichern) und beim Zertifikat von Let's Encrypt unter 25 Tagen der Hinweis, dass die automatische Erneuerung nicht klappt. Ist etwas rot oder gelb und braucht dein Eingreifen, sehen Admins oben in der App einen Hinweis mit „Zustand ansehen“ (seit 7.5.1 nicht für eine erste Sicherung, die nur noch aussteht). Nach einer Sicherung, einem Rücksicherungs-Test oder dem Ändern eines Ordners prüft der Server sofort neu. Der Reiter zeigt die Prüfungen in Grün, Gelb, Rot und für jede Prüfung einen Streifen der letzten 30 Tage. Gespeichert wird das in `monitor.sqlite` im Datenordner: nur Zahlen und Stufen, keine Inhalte, keine Namen, keine Pfade; nach 30 Tagen wird es gelöscht. Die Datei gehört zu diesem Gerät und kommt nicht in die Sicherung.

**Statusadresse für Uptime Kuma und ähnliche Programme:** Ab Werk aus. Unter Verwaltung, Zustand, „Statusadresse erzeugen“ entsteht eine geheime Adresse `https://dein-server/v3/status/<Token>`. Sie wird nur einmal angezeigt; auf dem Server liegt nur ihr Prüfwert. „Neu erzeugen“ macht die alte sofort ungültig, „Abschalten“ schaltet sie aus. Die Antwort enthält nur den Gesamtzustand (`ok`, `warning`, `critical`) und Name und Stufe jeder Prüfung, keine Pfade, Namen oder Zahlen über Personen. Bei „critical“ antwortet der Server mit HTTP 503. Wer die Adresse nicht kennt, bekommt 404; mehr als 30 Abfragen pro Minute von einer Adresse werden abgewiesen. Besser ist `GET /v3/status` mit dem Kopf `Authorization: Bearer <Token>` (in Uptime Kuma: Kopfzeilen als JSON `{"Authorization": "Bearer <Token>"}`): Ein Token im Pfad landet in den Protokollen eines Webservers oder Proxys davor, ein Kopf nicht. Die Form mit Token im Pfad ist nur für Programme gedacht, die keine Kopfzeilen senden können.

So richtest du es in Uptime Kuma ein:

1. In Uptime Kuma „Neuen Monitor hinzufügen“.
2. Monitor-Typ **HTTP(s) - Schlüsselwort**.
3. Anzeigename zum Beispiel „backsAIde“, URL: die Statusadresse aus der Verwaltung.
4. Schlüsselwort: `ok` (Groß-/Kleinschreibung beachten). Das Wort kommt in der Antwort nur vor, wenn alles in Ordnung ist; bei einer Warnung meldet Uptime Kuma den Server also als gestört.
5. Intervall 5 Minuten (öfter bringt nichts, der Server prüft sich alle 10 Minuten), Benachrichtigung nach Wunsch (E-Mail, Telegram …), speichern.

Wer nur bei echten Störungen benachrichtigt werden will, nimmt stattdessen den Monitor-Typ **HTTP(s)**: Er schlägt nur bei „critical“ (HTTP 503) oder einem nicht erreichbaren Server an. Die Adresse gehört nicht in öffentliche Statusseiten oder Chats: Wer sie kennt, sieht den Zustand deines Servers (keine Inhalte).

## Offen (ehrlich)

- Erweiterungen (6.9): Die Trennung der Personen im Terminal (eigene Systemkonten, systemd-Sandbox) ist nur entworfen und mit Prüfungen ohne root getestet, noch nicht auf einem echten Pi. Terminal und Agenten-Werkbank sind in der Android-App nur mit nachgebildeter Brücke geprüft.

- Claude-Konnektor mit Anmeldung (OAuth): am 10.11.2026 mit claude.ai echt verbunden (Pi des Besitzers). Android-App von Claude noch nicht geprüft.
- Linux-Installer für Cloudserver (Abschnitt 1a): nur auf Syntax und Logik geprüft, noch nicht auf einem echten Server gelaufen.
- Übergabedatei, Abmeldung nach 5 Minuten (seit 8.4.1: 10 Minuten) und Graph: automatisch getestet, im Browser gesichtet. Freie Software 7.0 (keine Sperren, Mitglieder-Höchstzahl, 30 Schlüssel je Mitglied): automatisch getestet, Android-App noch nicht auf einem echten Handy geprüft.
- Der Android-Hintergrunddienst und die App-Sperre sind nur auf dem Rechner geprüft (Sync-Motor gegen echten Server, Oberfläche im Browser mit nachgebildeter Brücke). Ein Test auf einem echten Handy steht aus. Hersteller mit scharfem Energiesparen können den Dienst bremsen.
- Anhänge: Hochladen nur im Browser; die Android-Anzeige der Bilder ist nur auf dem Rechner (Java kompiliert, Browser-Test), nicht auf einem echten Handy geprüft.
- Mac- und Windows-Server-Installer (4.0) und das eingebaute Let's-Encrypt-Modul: automatisch gegen einen nachgebauten ACME-Server getestet und die Skripte auf Syntax geprüft, aber noch nicht auf einem echten Mac, einem echten Windows-Server oder gegen das echte Let's Encrypt gelaufen.
- Linux-/Mac-/Windows-Einzelprogramme (SEA) und CI sind nicht neu aufgesetzt; bis dahin läuft der Server mit Node.
- Rechtstexte (Impressum übernommen, Datenschutz, Lizenztext) müssen vor einer Veröffentlichung neu geprüft werden.
- 5.0: Sicherung, Wiederherstellung und QR-Kopplung sind automatisch getestet und im Browser durchgespielt (zwei lokale Server). Nicht auf einem echten Handy geprüft: das Öffnen der Android-App aus dem QR-Link und die Anmeldung per iPhone-Safari. Die automatische Sicherung ist noch auf keinem echten Linux-, Mac-, Windows- oder NAS-System gelaufen.

Hinweis Proxy: Läuft ein Vorschalt-Dienst (Proxy, z. B. nginx) mit HTTPS vor dem Server, setze `BSA_TRUST_PROXY=1` und `BSA_PUBLIC_URL=https://deine.adresse`, damit die Anmeldung für Claude die richtige Adresse und die echte Absenderadresse benutzt (der Proxy muss `X-Forwarded-For` und `X-Forwarded-Proto` setzen).

Hinweis MCP-Programme im Browser: Seit 5.6.2 erlaubt der Server Zugriffe aus fremden Webseiten (CORS) nur für seine eigene Adresse. Claude, die Weboberfläche und die Android-App brauchen nichts weiter. Willst du ein MCP-Programm benutzen, das selbst als Webseite läuft (zum Beispiel den MCP Inspector unter `http://localhost:6274`), trage seine genaue Adresse in `BSA_CORS_ORIGINS` ein, mehrere durch Komma getrennt, etwa `BSA_CORS_ORIGINS=http://localhost:6274`. Standard ist leer (aus). `*` wird nicht angenommen. Jede eingetragene Seite kann mit einem gültigen Schlüssel auf deine Notizen zugreifen; trage darum nur Programme ein, denen du vertraust, und nimm sie danach wieder heraus.
