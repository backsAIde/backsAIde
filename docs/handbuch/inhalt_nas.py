# -*- coding: utf-8 -*-
"""Inhalt der NAS-Handbücher (Docker): NASP = Paket NAS-Proxy, NASD = Paket NAS-Direkt, Deutsch und Englisch.
Gemeinsame Kapitel kommen aus inhalt.py / inhalt_en.py (Fassung Linux-Server); deren Linux-eigene Stellen werden
gezielt ersetzt (jede Ersetzung muss genau einmal greifen, sonst bricht der Bau ab). NAS-eigene Kapitel stehen hier.
Stand 8.2.2: Hat die Sprachdatei den neuen Aufbau (Funktion benutzer_kapitel, Deutsch seit 8.2.2), kommen die Kapitel
zur Benutzung aus kap_arbeiten.py und kap_team_claude.py, dazu Entfernen, Notausgang und die allgemeinen Hilfe-Fragen
aus inhalt.py. Eine Sprachdatei im alten Aufbau baut wie bisher (Englisch hat seit 8.2.2 ebenfalls den neuen Aufbau).
Keine Bildschirmfotos von Hersteller-Oberflächen (siehe docs/RECHTSPRUEFUNG-NAS-HANDBUCH-BILDER.md)."""
import importlib


def lade(sprache):
    M = importlib.import_module('inhalt_en' if sprache == 'en' else 'inhalt')
    en = sprache == 'en'

    def t(de, eng):
        return eng if en else de

    p, h2, ul, k, term, schritte, tipp, achtung, wichtig, merke, checkliste = M.p, M.h2, M.ul, M.k, M.term, M.schritte, M.tipp, M.achtung, M.wichtig, M.merke, M.checkliste
    kasten, pfeil, DEFS, svg = M.kasten, M.pfeil, M.DEFS, M.svg

    def ersetze(text, paare):
        for a, b in paare:
            if text.count(a) != 1:
                raise SystemExit(f'NAS-Handbuch: Textstelle nicht genau einmal gefunden: {a[:70]!r}')
            text = text.replace(a, b)
        return text

    # 8.2.2: new layout of the language file (benutzer_kapitel, kap_entfernen, hilfe_fragen, notausgang)?
    NEU = hasattr(M, 'benutzer_kapitel')

    def ersetze_wenn(text, paare):
        """Like ersetze, but a passage that is missing is skipped (wording that only the new layout has)."""
        for a, b in paare:
            text = text.replace(a, b, 1)
        return text

    PROXY_SYS = 'Synology, QNAP, UGREEN, Asustor, TerraMaster'
    DIREKT_SYS = 'Unraid, TrueNAS SCALE, OpenMediaVault'
    PLATTFORMEN = {
        'NASP': {'titel': t('NAS mit Reverse-Proxy', 'NAS with reverse proxy'), 'paket': f'backsAIde-{M.VERSION}-NAS-Proxy',
                 'unter': t(f'Dein eigener Notizserver im Docker-Container auf deinem NAS ({PROXY_SYS}), HTTPS über den Reverse-Proxy des NAS',
                            f'Your own notes server in a Docker container on your NAS ({PROXY_SYS}), HTTPS through the reverse proxy of the NAS')},
        'NASD': {'titel': t('NAS mit eigenem Zertifikat', 'NAS with own certificate'), 'paket': f'backsAIde-{M.VERSION}-NAS-Direkt',
                 'unter': t(f'Dein eigener Notizserver im Docker-Container auf deinem NAS ({DIREKT_SYS}), backsAIde holt sein HTTPS-Zertifikat selbst',
                            f'Your own notes server in a Docker container on your NAS ({DIREKT_SYS}), backsAIde gets its HTTPS certificate itself')},
    }

    # ------------------------------------------------------------ eigene Schaubilder
    def grafik_weg(pf):
        s = DEFS
        s += kasten(10, 110, 120, 70, t('Internet|Handy, Claude', 'Internet|phone, Claude'), '#fff7e0', '#d9a400')
        s += kasten(170, 110, 130, 70, t('Router|Portfreigabe', 'Router|port forwarding'))
        if pf == 'NASP':
            s += '<rect x="340" y="40" width="440" height="220" rx="14" fill="#f4f6f9" stroke="#999"/>'
            s += f'<text x="560" y="65" text-anchor="middle" font-size="15" font-weight="700">{t("dein NAS", "your NAS")}</text>'
            s += kasten(360, 110, 170, 70, t('Reverse-Proxy|HTTPS, Zertifikat', 'Reverse proxy|HTTPS, certificate'), '#e8f0fe', '#3b6fd8', 14)
            s += kasten(590, 110, 170, 70, t('backsAIde|Container, Port 8484', 'backsAIde|container, port 8484'), '#e6f6ea', '#2e8b57', 14)
            s += pfeil(130, 145, 170, 145) + pfeil(300, 145, 360, 145, '443')
            s += pfeil(530, 145, 590, 145, '127.0.0.1')
            s += f'<text x="675" y="215" text-anchor="middle" font-size="12" fill="#2e8b57">{t("nur innerhalb des NAS erreichbar","reachable inside the NAS only")}</text>'
            unter = t('Paket NAS-Proxy: Der Reverse-Proxy deines NAS nimmt HTTPS auf Port 443 an und reicht es an backsAIde weiter. Der Container selbst ist von außen nicht erreichbar.',
                      'Package NAS-Proxy: the reverse proxy of your NAS accepts HTTPS on port 443 and passes it to backsAIde. The container itself cannot be reached from outside.')
        else:
            s += '<rect x="340" y="40" width="440" height="220" rx="14" fill="#f4f6f9" stroke="#999"/>'
            s += f'<text x="560" y="65" text-anchor="middle" font-size="15" font-weight="700">{t("dein NAS", "your NAS")}</text>'
            s += kasten(360, 90, 170, 60, t('NAS-Oberfläche|bleibt auf 80/443', 'NAS interface|stays on 80/443'), '#eeeeee', '#888', 13)
            s += kasten(560, 140, 200, 80, t('backsAIde|Container, HTTPS|eigenes Zertifikat', 'backsAIde|container, HTTPS|own certificate'), '#e6f6ea', '#2e8b57', 14)
            s += pfeil(130, 145, 170, 145) + pfeil(300, 175, 560, 200)
            s += '<text x="430" y="235" text-anchor="middle" font-size="13" fill="#333">443 → 8443, 80 → 8080</text>'
            unter = t('Paket NAS-Direkt: Der Router leitet Port 443 von außen an NAS-Port 8443 weiter und Port 80 an 8080. backsAIde holt sein Zertifikat selbst; die NAS-Oberfläche bleibt unberührt.',
                      'Package NAS-Direkt: the router forwards outside port 443 to NAS port 8443 and port 80 to 8080. backsAIde gets its certificate itself; the NAS interface stays untouched.')
        return svg(s, unter)

    def grafik_ipv4():
        s = DEFS
        s += kasten(20, 30, 360, 110, t('Eigene IPv4-Adresse|Portfreigabe möglich|z. B. 203.0.113.12', 'Own IPv4 address|port forwarding possible|e.g. 203.0.113.12'), '#e6f6ea', '#2e8b57', 15)
        s += kasten(420, 30, 360, 110, t('DS-Lite / Carrier-NAT|keine Portfreigabe über IPv4|100.64… oder 10.… im Router', 'DS-Lite / carrier NAT|no port forwarding over IPv4|100.64… or 10.… in the router'), '#fde8e8', '#d33', 15)
        s += f'<text x="200" y="180" text-anchor="middle" font-size="14">{t("Weiter mit Kapitel 3", "Continue with chapter 3")}</text>'
        s += f'<text x="600" y="172" text-anchor="middle" font-size="14">{t("Anbieter nach eigener IPv4 fragen", "Ask provider for own IPv4")}</text>'
        s += f'<text x="600" y="192" text-anchor="middle" font-size="14">{t("oder Server im Rechenzentrum mieten", "or rent a server in a data centre")}</text>'
        return svg(s, t('Ohne eigene IPv4-Adresse ist dein NAS aus dem Internet nicht über IPv4 erreichbar. Prüfe das vor der Einrichtung.',
                        'Without its own IPv4 address your NAS cannot be reached from the internet over IPv4. Check this before you start.'), '0 0 800 210')

    def grafik_ordner():
        z = [('docker/backsaide/', 0, '#1f3d8a'), ('compose.yaml', 1, '#1d2433'), ('system/', 1, '#555'), ('programm/backsaide-server.cjs', 1, '#555'), ('daten/', 1, '#2e8b57')]
        s = '<rect x="10" y="10" width="780" height="200" rx="12" fill="#f4f6f9" stroke="#999"/>'
        erkl = [t('dein Ordner auf dem NAS', 'your folder on the NAS'), t('Einrichtung für Docker (hier Adresse eintragen)', 'Docker setup (enter your address here)'),
                t('Startdateien, schreibgeschützt','start files, read only'), t('backsAIde selbst, Updates landen hier', 'backsAIde itself, updates go here'),
                t('deine Notizen und Schlüssel: sichern!', 'your notes and keys: back up!')]
        for i, (name, ebene, farbe) in enumerate(z):
            y = 48 + i * 36
            s += f'<text x="{40 + ebene * 30}" y="{y}" font-size="16" font-family="Consolas, monospace" fill="{farbe}">{name}</text>'
            s += f'<text x="420" y="{y}" font-size="14" fill="#444">{erkl[i]}</text>'
        return svg(s, t('So sieht der Ordner nach dem Entpacken aus.', 'This is how the folder looks after unpacking.'), '0 0 800 220')

    # ------------------------------------------------------------ übernommene Kapitel, Linux-Stellen ersetzt
    def kap_einleitung(pf):
        s = M.kap_einleitung('LX')
        s = ersetze_wenn(s, [(t(', dazu der Betrieb hinter einem vorhandenen Webserver und der Betrieb nur im Heimnetz', ', plus running behind an existing web server and running in the home network only'),
                              t(', dazu HTTPS über den Reverse-Proxy oder ein eigenes Zertifikat (Kapitel 4)', ', plus HTTPS through the reverse proxy or the own certificate (chapter 4)'))])
        return ersetze(s, [
            (t('>Linux-Server<', '>Linux server<'), '>NAS<'),
            (t('>zu Hause oder Cloud<', '>home or cloud<'), t('>Docker-Container<', '>Docker container<')),
            (M.PLATTFORMEN['LX']['titel'] + ' (', PLATTFORMEN[pf]['titel'] + ' ('),
        ])

    def kap_begriffe(pf):
        s = M.kap_begriffe('LX')
        s = ersetze(s, [
            (t('ein Linux-Computer, zu Hause oder gemietet in einem Rechenzentrum (Cloud).', 'a Linux computer, at home or rented in a data centre (cloud).'),
             t('dein NAS, auf dem backsAIde in einem Docker-Container läuft.', 'your NAS, where backsAIde runs in a Docker container.')),
            (t('Ein Fenster, in das man Befehle tippt. Mit dem Server verbindest du dich über SSH (siehe Kapitel 3).', 'A window for typing commands. You connect to the server with SSH (see chapter 3).'),
             t('Ein Fenster, in das man Befehle tippt. Für backsAIde nutzt du das Terminal (die Konsole) des Containers in der Docker-Oberfläche deines NAS.',
               'A window for typing commands. For backsAIde you use the terminal (console) of the container in the Docker interface of your NAS.')),
        ] + ([(t("backsAIde holt es kostenlos bei Let's Encrypt und erneuert es selbst.", "backsAIde gets one free of charge from Let's Encrypt and renews it by itself."),
               t('Bei diesem Paket holt und erneuert es dein NAS (Kapitel 4).', 'In this package your NAS gets and renews it (chapter 4).'))] if pf == 'NASP' else []))
        extra = [
            ('Docker', t('Eine Technik, mit der Programme abgeschottet in einem „Container“ laufen. Fast alle aktuellen NAS haben dafür eine eigene Oberfläche.',
                         'A way to run programs isolated in a “container”. Almost all current NAS have their own interface for it.')),
            ('Container', t('Ein abgeschotteter Bereich auf dem NAS, in dem backsAIde läuft. Er sieht nur die vier Ordner, die du ihm zuweist.',
                            'An isolated area on the NAS where backsAIde runs. It sees only the four folders you give it.')),
            ('compose.yaml', t('Eine kleine Textdatei, die Docker sagt, wie der Container eingerichtet wird. In der Docker-Oberfläche heißt das „Projekt“ oder „Stack“.',
                               'A small text file that tells Docker how to set up the container. In the Docker interface it is called “project” or “stack”.')),
            ('Reverse-Proxy' if not en else 'Reverse proxy', t('Ein Dienst auf dem NAS, der HTTPS-Anfragen auf Port 443 annimmt und je nach aufgerufener Adresse an den passenden Dienst weiterreicht, zum Beispiel an backsAIde.',
                                                                'A service in the NAS that accepts HTTPS on port 443 and passes it on by name to the right service, for example backsAIde.')),
            ('DS-Lite / Carrier-NAT', t('Viele Anschlüsse teilen sich eine IPv4-Adresse mit anderen Kunden. Dann ist keine Portfreigabe über IPv4 möglich (siehe Kapitel 2).',
                                       'Many connections share one IPv4 address with other customers. Port forwarding over IPv4 is then impossible (see chapter 2).')),
        ]
        if NEU:
            # The new layout explains "Webserver / Reverse-Proxy" itself (for Linux); the NAS wording replaces it.
            nas_proxy = extra.pop(3)
            s = ersetze_wenn(s, [
                (t('Ein Programm, das schon auf deinem Server läuft und Webseiten ausliefert, zum Beispiel nginx, Apache oder IIS. backsAIde kann sich dahinter stellen (Kapitel 4). Hast du keinen, brauchst du auch keinen.',
                   'A program that already runs on your server and delivers websites, for example nginx, Apache or IIS. backsAIde can sit behind it (chapter 4). If you have none, you need none.'), nas_proxy[1]),
                (t('den die Installation am Ende anzeigt', 'that the installation shows at the end'), t('den backsAIde beim ersten Start in das Protokoll des Containers schreibt', 'that backsAIde writes into the container log on its first start')),
            ])
        return s.replace('</dl>', ''.join(f'<dt>{a}</dt><dd>{b}</dd>' for a, b in extra) + '</dl>', 1)

    def kap_schluessel(pf):
        s = M.kap_schluessel('LX')
        return ersetze(s, [
            (M.esc('sudo -u backsaide BSA_DATA=/var/lib/backsaide2 node /opt/backsaide2/backsaide-server.cjs pair'), M.esc('node /opt/backsaide/nas-start.cjs pair')),
            (t('>Auf dem Server<', '>On the server<'), t('>Im Terminal des Containers<', '>In the container terminal<')),
            (M.p(t('Hat der Installer Node.js 22 nach /opt/nodejs gelegt, schreibst du ', 'If the installer put Node.js 22 into /opt/nodejs, write ') + k('/usr/local/bin/node') + t(' statt ', ' instead of ') + k('node') + '.'),
             M.p(t('Der Befehl läuft als backsAIde-Benutzer, nie als Administrator. Das Terminal des Containers findest du in der Docker-Oberfläche deines NAS beim Container „backsaide“.',
                   'The command runs as the backsAIde user, never as administrator. You find the container terminal in the Docker interface of your NAS at the container “backsaide”.'))),
        ])

    def kap_update(pf):
        s = M.kap_update('LX')
        neu = {
            'NASP': t('Das Zertifikat erneuert dein NAS selbst (in den Zertifikatseinstellungen des NAS). Die Ports 80 und 443 müssen dafür im Router auf das NAS zeigen.',
                      'Your NAS renews the certificate itself (in the certificate settings of the NAS). Ports 80 and 443 must point to the NAS in the router.'),
            'NASD': t('backsAIde prüft das Zertifikat zweimal am Tag und erneuert es 30 Tage vor Ablauf selbst. Die Weiterleitung von Port 80 (außen) auf NAS-Port 8080 muss dafür bestehen bleiben.',
                      'backsAIde checks twice a day and renews the certificate itself 30 days before it expires. The forwarding of outside port 80 to NAS port 8080 must stay in place.'),
        }[pf]
        alt = t('Ohne eigenen Webserver erneuert der Server das Zertifikat selbst (Port 80 muss erreichbar bleiben). Mit eigenem Webserver kümmert sich dessen Zertifikats-Programm (zum Beispiel certbot) darum.',
                'Without your own web server the server renews the certificate itself (port 80 must stay reachable). With your own web server its certificate program (for example certbot) takes care of it.')
        s = ersetze(s, [(alt, neu)])
        s += h2(t('Node.js-Image', 'Node.js image'))
        s += p(t('Der Container nutzt das offizielle Image ' + k('node:22-bookworm-slim') + '. Sicherheitsupdates dafür holst du in der Docker-Oberfläche: Image aktualisieren („Pull“) und das Projekt neu erstellen. Deine Daten bleiben im Ordner ' + k('daten') + ', das backsAIde-Update im Ordner ' + k('programm') + '.',
                 'The container uses the official image ' + k('node:22-bookworm-slim') + '. You get its security updates in the Docker interface: update the image (“pull”) and recreate the project. Your data stays in the folder ' + k('daten') + ', the backsAIde update in the folder ' + k('programm') + '.'))
        return s

    def kap_hilfe(pf):
        s = M.kap_hilfe('LX')
        alt = t('Prüfe, ob Port 80 erreichbar ist, und sieh mit ', 'Check that port 80 is reachable and look at ') + k('sudo journalctl -u backsaide2 -n 50') + t(' nach.', '.')
        neu = {'NASP': t('Prüfe das Zertifikat in den Einstellungen deines NAS und ob es zur Adresse im Reverse-Proxy passt.', 'Check the certificate in the settings of your NAS and that it matches the address in the reverse proxy.'),
               'NASD': t('Prüfe die Weiterleitung von Port 80 (außen) auf NAS-Port 8080 und sieh im Protokoll des Containers nach.',
                         'Check the forwarding of outside port 80 to NAS port 8080 and look at the container log.')}[pf]
        paare = [(alt, neu), ('(' + M.PLATTFORMEN['LX']['titel'] + ')', '(' + PLATTFORMEN[pf]['titel'] + ')')]
        if pf == 'NASD':
            paare.append((t('Stimmt die Portfreigabe im Router (443, 80)?', 'Is the port forwarding in the router right (443, 80)?'),
                          t('Stimmen die Weiterleitungen im Router (443 → 8443, 80 → 8080)? Steht im Protokoll ' + k('certificate for … not obtained') + ', fehlt noch das Zertifikat; ohne Zertifikat ist backsAIde in diesem Paket noch nicht erreichbar.',
                            'Is the forwarding in the router right (443 → 8443, 80 → 8080)? If the log shows ' + k('certificate for … not obtained') + ', the certificate is still missing; without it backsAIde is not reachable yet in this package.')))
        s = ersetze(s, paare)
        fragen = [
            (t('Der Container startet nicht oder startet immer neu.', 'The container does not start or keeps restarting.'),
             t('Öffne in der Docker-Oberfläche das Protokoll (Log) des Containers „backsaide“. Dort findest du eine Meldung, die meist mit ' + k('backsAIde:') + ' beginnt und sagt, was fehlt, zum Beispiel ein falscher Pfad unter ' + k('volumes') + '.',
               'Open the log of the container “backsaide” in the Docker interface. There is a message, usually starting with ' + k('backsAIde:') + ', that says what is missing, for example a wrong path under ' + k('volumes') + '.')),
            (t('Fehlermeldung „Pool overlaps“ beim Anlegen des Projekts.', 'Error “pool overlaps” when creating the project.'),
             t('Das interne Netz ' + k('172.29.84.0/24') + ' der ' + k('compose.yaml') + ' überschneidet sich mit deinem Heimnetz oder VPN. Ändere unter ' + k('networks') + ' Subnetz und Gateway' + (' und setze gleichzeitig unter ' + k('environment') + ' ' + k('BSA_TRUSTED_PROXIES') + ' auf dieselbe neue Gateway-Adresse.' if pf == 'NASP' else '.'),
               'The internal network ' + k('172.29.84.0/24') + ' of ' + k('compose.yaml') + ' overlaps with your home network or VPN. Change subnet and gateway under ' + k('networks') + (' and ' + k('BSA_TRUSTED_PROXIES') + ' under ' + k('environment') + ' always together to the same new gateway address.' if pf == 'NASP' else '.'))),
            (t('Meldung „not empty and is not a backsAIde data folder“.', 'Message “not empty and is not a backsAIde data folder”.'),
             t('Der Pfad für ' + k('daten') + ' zeigt auf einen fremden Ordner. backsAIde hat nichts verändert. Korrigiere den Pfad in der ' + k('compose.yaml') + '.',
               'The path for ' + k('daten') + ' points to a foreign folder. backsAIde changed nothing. Correct the path in ' + k('compose.yaml') + '.')),
            (t('Ich komme mit der NAS-Dateiverwaltung nicht in den Ordner „daten“.', 'I cannot open the folder “daten” with the NAS file manager.'),
             t('Das ist Absicht: Er gehört dem backsAIde-Benutzer 61000 und ist für andere gesperrt. Zum Sichern nutzt du die Sicherungsfunktion des NAS als Administrator.',
               'This is on purpose: it belongs to the backsAIde user 61000 and is locked for others. For backups use the backup function of the NAS as administrator.')),
        ]
        if pf == 'NASP':
            fragen.append((t('Ein Fremder sperrt mit falschen Schlüsseln alle aus.', 'A stranger locks everybody out with wrong keys.'),
                           t('Dann kommen die Adressen der Besucher nicht bei backsAIde an: Der Reverse-Proxy muss ' + k('X-Forwarded-For') + ' setzen und backsAIde über ' + k('127.0.0.1:8484') + ' erreichen (Kapitel 4). Läuft dein Reverse-Proxy selbst als Container, folge dem Abschnitt „Du hast schon einen Proxy im Container“ in Kapitel 4.',
                             'Then the visitor addresses do not arrive: the reverse proxy must set ' + k('X-Forwarded-For') + ' and reach backsAIde through ' + k('127.0.0.1:8484') + ' (chapter 4). If your reverse proxy itself runs as a container, take the way “You already run a proxy in a container” in chapter 4.')))
        if pf == 'NASD':
            fragen.append((t('Meldung „not a valid domain name“.', 'Message “not a valid domain name”.'),
                           t('Bei ' + k('BSA_ACME_DOMAIN') + ' nur den Namen eintragen, ohne ' + k('https://') + ' und ohne Schrägstrich.', 'Enter only the name at ' + k('BSA_ACME_DOMAIN') + ', without ' + k('https://') + ' and without a slash.')))
            fragen.append((t('Meldung „BSA_ACME_DOMAIN is empty“.', 'Message “BSA_ACME_DOMAIN is empty”.'),
                           t('Du hast die Domain in der ' + k('compose.yaml') + ' noch nicht eingetragen. Ohne sie startet backsAIde absichtlich nicht, damit nichts unverschlüsselt ins Internet geht.',
                             'You have not entered the domain in ' + k('compose.yaml') + ' yet. Without it backsAIde deliberately does not start, so nothing goes to the internet unencrypted.')))
        return s.replace('</dl>', ''.join(f'<dt>{a}</dt><dd>{b}</dd>' for a, b in fragen) + '</dl>', 1)

    def kap_recht(pf):
        s = M.kap_recht('LX')
        s = ersetze(s, [(t('(zum Beispiel GitHub, nodejs.org, Let\'s Encrypt)', '(for example GitHub, nodejs.org, Let\'s Encrypt)'),
                         t('(zum Beispiel das Node.js-Image von Docker Hub' + (', das Zertifikat von Let\'s Encrypt' if pf == 'NASD' else '') + ')',
                           '(for example the Node.js image from Docker Hub' + (', the certificate from Let\'s Encrypt' if pf == 'NASD' else '') + ')')),
                        (t('(zum Beispiel ipv64.net, Hoster, Router, Authenticator-Apps, Webserver, win-acme, Homebrew, certbot)', '(for example ipv64.net, hosting providers, routers, authenticator apps, web servers, win-acme, Homebrew, certbot)'),
                         t('(zum Beispiel NAS-Hersteller, Docker, ipv64.net, MyFRITZ!, Router, Authenticator-Apps)', '(for example NAS manufacturers, Docker, ipv64.net, MyFRITZ!, routers, authenticator apps)'))])
        s += M.p(t('Weitere Marken in diesem Handbuch: Synology, QNAP, UGREEN, Asustor, TerraMaster, TrueNAS, Unraid, OpenMediaVault, Portainer, Docker, Nginx Proxy Manager, SWAG (LinuxServer.io), Cloudflare und MyFRITZ! gehören ihren jeweiligen Inhabern und werden nur beschreibend genannt. Bilder von Hersteller-Oberflächen enthält dieses Handbuch bewusst nicht; die Menüs deines NAS können anders aussehen als beschrieben.',
                   'Further trademarks in this handbook: Synology, QNAP, UGREEN, Asustor, TerraMaster, TrueNAS, Unraid, OpenMediaVault, Portainer, Docker, Nginx Proxy Manager, SWAG (LinuxServer.io), Cloudflare and MyFRITZ! belong to their respective owners and are named for description only. This handbook deliberately contains no pictures of manufacturer interfaces; the menus of your NAS may look different from the description.'))
        return s

    # ------------------------------------------------------------ NAS-eigene Kapitel
    def kap_vorbereitung(pf):
        s = p(t('Lege dir diese Dinge bereit und prüfe die drei Punkte unten, bevor du anfängst. Hake ab, was erledigt ist.', 'Get these things ready and check the three points below before you start. Tick off what is done.'))
        s += h2(t('Welches Paket passt?', 'Which package fits?'))
        if pf == 'NASP':
            s += p(t(f'Dieses Handbuch gehört zum Paket <b>NAS-Proxy</b> für {PROXY_SYS}. Hast du Unraid, TrueNAS oder OpenMediaVault, nimm das Paket <b>NAS-Direkt</b> mit eigenem Handbuch.',
                     f'This handbook belongs to the package <b>NAS-Proxy</b> for {PROXY_SYS}. If you have Unraid, TrueNAS or OpenMediaVault, take the package <b>NAS-Direkt</b> with its own handbook.'))
        else:
            s += p(t(f'Dieses Handbuch gehört zum Paket <b>NAS-Direkt</b> für {DIREKT_SYS}. Hast du Synology, QNAP, UGREEN, Asustor oder TerraMaster, nimm das Paket <b>NAS-Proxy</b> mit eigenem Handbuch.',
                     f'This handbook belongs to the package <b>NAS-Direkt</b> for {DIREKT_SYS}. If you have Synology, QNAP, UGREEN, Asustor or TerraMaster, take the package <b>NAS-Proxy</b> with its own handbook.'))
        s += h2(t('Das brauchst du', 'What you need'))
        s += checkliste(
            t('Ein <b>NAS mit Docker</b> (Docker 20.10 oder neuer) und Administratorzugang. Hat dein NAS kein Docker, nimm einen Raspberry Pi 4 (Paket PI) oder einen kleinen Linux-Server zu Hause oder in der Cloud (Paket Lx); deine Notizen liegen dann dort.', 'A <b>NAS with Docker</b> (Docker 20.10 or newer) and administrator access. If your NAS has no Docker, use a Raspberry Pi 4 (package PI) or a small Linux server at home or in the cloud (package Lx); your notes then live there.'),
            t('Zugang zu deinem <b>Router</b> für die Portfreigaben.', 'Access to your <b>router</b> for port forwarding.'),
            t('Eine <b>Domain</b>, die auf deinen Anschluss zeigt (DynDNS deines NAS oder Routers, zum Beispiel MyFRITZ!, oder ein Anbieter wie ipv64.net).', 'A <b>domain</b> that points to your connection (DynDNS of your NAS or router, for example MyFRITZ!, or a provider such as ipv64.net).'),
            t('Ein Handy mit einer <b>Authenticator-App</b>.', 'A phone with an <b>authenticator app</b>.'),
            t('Das Paket ' + k(PLATTFORMEN[pf]['paket'] + '-….zip') + '.', 'The package ' + k(PLATTFORMEN[pf]['paket'] + '-….zip') + '.'))
        s += h2(t('Prüfung 1: Hat dein Anschluss eine eigene IPv4-Adresse?', 'Check 1: does your connection have its own IPv4 address?'))
        s += p(t('Viele Glasfaser- und Kabelanschlüsse haben „DS-Lite“, und auch LTE/5G-Router oder Starlink teilen sich oft eine Adresse mit anderen Kunden. Dann ist dein NAS aus dem Internet nicht über IPv4 erreichbar, egal was du im Router einstellst.',
                 'Many fibre and cable connections use “DS-Lite”, and LTE/5G routers or Starlink often share one address with other customers too. Then your NAS cannot be reached from the internet over IPv4, whatever you set in the router.'))
        s += schritte(
            t('FRITZ!Box: <b>Internet, Online-Monitor</b>. Steht dort „DS-Lite“, fehlt die eigene IPv4-Adresse.', 'FRITZ!Box: <b>Internet, Online Monitor</b>. If it says “DS-Lite”, you do not have your own IPv4 address.'),
            t('Andere Router: Sieh nach, welche IPv4-Adresse der Router für die Internetverbindung anzeigt. Beginnt sie mit ' + k('100.64') + ' bis ' + k('100.127') + ', ' + k('10.') + ', ' + k('172.16') + ' bis ' + k('172.31') + ' oder ' + k('192.168') + ', ist sie nicht öffentlich.',
              'Other routers: look up the IPv4 address for the internet. If it starts with ' + k('100.64') + ' to ' + k('100.127') + ', ' + k('10.') + ', ' + k('172.16') + ' to ' + k('172.31') + ' or ' + k('192.168') + ', it is not public.'),
            t('Gegenprobe: Öffne am PC eine Seite wie „Wie ist meine IP“. Weicht die Adresse dort von der im Router ab, ist die Adresse im Router ebenfalls nicht öffentlich.', 'Cross-check: open a page such as “what is my IP” on the PC. If the address there differs from the one in the router, it is not public either.'))
        s += grafik_ipv4()
        s += tipp(t('Fehlt die eigene IPv4-Adresse, frag deinen Anbieter danach (manche vergeben sie auf Anfrage) oder miete einen kleinen Server im Rechenzentrum und nimm dort das Paket für Linux-Server.',
                    'If you have no own IPv4 address: ask your provider for one (some offer it on request), or rent a small server in a data centre and use the package for Linux servers there.'))
        s += h2(t('Prüfung 2: Domain', 'Check 2: domain'))
        s += p(t('Claude, die Handy-App und das HTTPS-Zertifikat brauchen einen Namen wie ' + k('notizen.meine-firma.de') + ', keine reine IP-Adresse. Richte im NAS, im Router (MyFRITZ!) oder bei einem DynDNS-Anbieter einen Namen ein, der auf deinen Anschluss zeigt. Prüfe am PC mit ' + k('nslookup notizen.meine-firma.de') + ', ob deine öffentliche Adresse erscheint.',
                 'Claude, the phone app and the HTTPS certificate need a name such as ' + k('notes.my-company.com') + ', not a bare number. Set up a name in the NAS, the router (MyFRITZ!) or with a DynDNS provider that points to your connection. Check on the PC with ' + k('nslookup notes.my-company.com') + ' that your public address appears.'))
        s += h2(t('Prüfung 3: Ports im Router', 'Check 3: ports in the router'))
        if pf == 'NASP':
            s += p(t('Die Ports <b>443</b> und <b>80</b> müssen von außen auf dein NAS zeigen. Die Portfreigabe richtest du im Router ein (FRITZ!Box: Internet, Freigaben, Portfreigaben, beim NAS „Freigabe hinzufügen“). Läuft an deinem Anschluss schon ein anderer Dienst auf 443, teilen sich beide den Reverse-Proxy des NAS; läuft dein Proxy als Container (zum Beispiel Nginx Proxy Manager), siehe Kapitel 4, „Du hast schon einen Proxy im Container“.',
                     'Outside ports <b>443</b> and <b>80</b> must point to your NAS. You set up port forwarding in the router (FRITZ!Box: Internet, Permit Access, Port Sharing, at the NAS “New Sharing”). If another service already uses 443 at your connection, both share the NAS reverse proxy; if your proxy runs as a container (for example Nginx Proxy Manager), see chapter 4, “You already run a proxy in a container”.'))
        else:
            s += p(t('Im Router leitest du Port <b>443</b> von außen auf NAS-Port <b>8443</b> und Port <b>80</b> von außen auf NAS-Port <b>8080</b> weiter. Die Oberfläche deines NAS auf 80/443 bleibt dabei unberührt. Läuft an deinem Anschluss schon ein anderer Dienst auf 443, zum Beispiel ein Nginx Proxy Manager, stellst du backsAIde mit hinter diesen Proxy; beide teilen sich dann Port 443 (Kapitel 4, „Du hast schon einen Proxy im Container“).',
                     'In the router, forward outside port <b>443</b> to NAS port <b>8443</b> and outside port <b>80</b> to NAS port <b>8080</b>. The interface of your NAS on 80/443 stays untouched. If another service already uses 443 at your connection, for example a Nginx Proxy Manager, you put backsAIde behind that proxy as well; then both share port 443 (chapter 4, “You already run a proxy in a container”).'))
        s += grafik_weg(pf)
        s += h2(t('Zeit einplanen', 'Plan the time'))
        s += p(t('Etwa 30 Minuten, dazu die Zeit für Portfreigabe und Domain.', 'About 30 minutes, plus the time for port forwarding and domain.'))
        if NEU:
            s += M.skill_installieren('NAS')
        return s

    def kap_installation(pf):
        s = h2(t('Schritt 1: Ordner anlegen und Paket entpacken', 'Step 1: create the folder and unpack the package'))
        s += schritte(
            t('Lege auf dem NAS einen Ordner an, zum Beispiel ' + k('docker/backsaide') + '. Gib ihn nur für Administratoren frei.', 'Create a folder on the NAS, for example ' + k('docker/backsaide') + '. Share it with administrators only.'),
            t('Entpacke das ZIP am PC und kopiere den <b>Inhalt</b> des enthaltenen Ordners in ' + k('docker/backsaide') + '.', 'Unpack the ZIP on the PC and copy the <b>contents</b> of the folder inside into ' + k('docker/backsaide') + '.'))
        s += grafik_ordner()
        s += p(t('Beim ersten Start übergibt backsAIde die Ordner ' + k('programm') + ' und ' + k('daten') + ' an einen eigenen Benutzer (Nummer 61000) und sperrt sie für alle anderen. Andere NAS-Konten können deine Notizen dann nicht lesen und das Programm nicht austauschen. Ist die Nummer 61000 auf deinem NAS schon vergeben, setze in der ' + k('compose.yaml') + ' bei ' + k('environment') + ' zusätzlich ' + k('BSA_UID') + ' und ' + k('BSA_GID') + ' auf eine freie Nummer.',
                 'On the first start backsAIde hands the folders ' + k('programm') + ' and ' + k('daten') + ' to its own user (number 61000) and locks them for everybody else. Other NAS accounts then cannot read your notes or replace the program. If the number 61000 is already taken on your NAS, add ' + k('BSA_UID') + ' and ' + k('BSA_GID') + ' with a free number under ' + k('environment') + ' in ' + k('compose.yaml') + '.'))
        s += achtung(t('Auf Freigaben mit Windows-Rechten (ACL, zum Beispiel bei Synology) können diese Rechte anders wirken als beschrieben. Prüfe nach dem ersten Start mit einem normalen NAS-Konto, ob du den Ordner ' + k('daten') + ' wirklich nicht öffnen kannst.',
                       'On shares with Windows permissions (ACL, for example on Synology) these rights may act differently than described. After the first start, check with a normal NAS account that you cannot open the folder ' + k('daten') + '.'))
        s += h2(t('Schritt 2: Adresse eintragen', 'Step 2: enter your address'))
        s += p(t('Öffne ' + k('compose.yaml') + ' mit einem einfachen Texteditor (zum Beispiel dem Texteditor deines NAS oder dem Windows-Editor, nicht Word).', 'Open ' + k('compose.yaml') + ' with a plain text editor (for example the text editor of your NAS or Notepad, not Word).'))
        if pf == 'NASP':
            s += p(t('Trage bei ' + k('BSA_PUBLIC_URL') + ' deine Adresse ein:', 'Enter your address at ' + k('BSA_PUBLIC_URL') + ':'))
            s += M.code('      BSA_PUBLIC_URL: "https://notizen.meine-firma.de"')
        else:
            s += p(t('Trage bei ' + k('BSA_ACME_DOMAIN') + ' deine Domain ein und bei ' + k('BSA_PUBLIC_URL') + ' dieselbe Adresse mit ' + k('https://') + ' davor:', 'Enter your domain at ' + k('BSA_ACME_DOMAIN') + ' and the same address with ' + k('https://') + ' in front at ' + k('BSA_PUBLIC_URL') + ':'))
            s += M.code('      BSA_ACME_DOMAIN: "notizen.meine-firma.de"\n      BSA_PUBLIC_URL: "https://notizen.meine-firma.de"')
            s += wichtig(t('Sobald du die Domain einträgst, holt backsAIde ein Zertifikat bei Let\'s Encrypt, und du stimmst den Nutzungsbedingungen von Let\'s Encrypt zu (' + k('https://letsencrypt.org/repository/') + '). Deine Domain steht danach in öffentlichen Zertifikatsprotokollen. Ohne Domain startet backsAIde in diesem Paket absichtlich nicht.',
                           'By entering the domain backsAIde gets a certificate from Let\'s Encrypt and you accept their terms (' + k('https://letsencrypt.org/repository/') + '). Your domain then appears in public certificate logs. Without a domain backsAIde deliberately does not start in this package.'))
        s += h2(t('Schritt 3: Projekt in der Docker-Oberfläche anlegen', 'Step 3: create the project in the Docker interface'))
        if pf == 'NASP':
            s += p(t('Lege ein <b>Projekt</b> (bei Portainer: <b>Stack</b>) an, wähle den Ordner ' + k('docker/backsaide') + ' und die vorhandene ' + k('compose.yaml') + '. Musst du den Inhalt der Datei einfügen, gib die vier Pfade unter ' + k('volumes') + ' vollständig an (Beispiel unten).',
                     'Create a <b>project</b> (Portainer: <b>stack</b>), choose the folder ' + k('docker/backsaide') + ' and the existing ' + k('compose.yaml') + '. Where you have to paste the contents, give the four paths under ' + k('volumes') + ' in full (example below).'))
            s += ul(t('<b>Synology:</b> Container Manager, Projekt, Erstellen, Pfad ' + k('docker/backsaide') + ', „Vorhandene docker-compose.yml verwenden“.', '<b>Synology:</b> Container Manager, Project, Create, path ' + k('docker/backsaide') + ', “Use existing docker-compose.yml”.'),
                    t('<b>QNAP:</b> Container Station, Anwendungen, Erstellen, Inhalt einfügen, Pfade vollständig (zum Beispiel ' + k('/share/Container/backsaide/daten:/data') + ').', '<b>QNAP:</b> Container Station, Applications, Create, paste the contents, full paths (e.g. ' + k('/share/Container/backsaide/daten:/data') + ').'),
                    t('<b>UGREEN:</b> Docker, Projekt, Erstellen, Ordner wählen, ' + k('compose.yaml') + ' übernehmen.', '<b>UGREEN:</b> Docker, Project, Create, choose the folder, take over ' + k('compose.yaml') + '.'),
                    t('<b>Asustor:</b> Portainer (aus dem App Central), Stacks, Add stack, Inhalt einfügen, Pfade vollständig.', '<b>Asustor:</b> Portainer (from App Central), Stacks, Add stack, paste the contents, full paths.'),
                    t('<b>TerraMaster:</b> Docker Manager, Projekt, Erstellen, Ordner und ' + k('compose.yaml') + ' wählen.', '<b>TerraMaster:</b> Docker Manager, Project, Create, choose folder and ' + k('compose.yaml') + '.'))
            beispiel = '      - /share/Container/backsaide/system:/opt/backsaide:ro\n      - /share/Container/backsaide/programm:/app\n      - /share/Container/backsaide/daten:/data\n      - /share/Container/backsaide/sicherung:/backup'
        else:
            s += p(t('Füge den Inhalt der ' + k('compose.yaml') + ' in der Docker-Oberfläche ein und gib die vier Pfade unter ' + k('volumes') + ' vollständig an.', 'Paste the contents of ' + k('compose.yaml') + ' into the Docker interface and give the four paths under ' + k('volumes') + ' in full.'))
            s += ul(t('<b>TrueNAS SCALE (ab 24.10):</b> Apps, Discover Apps, Install via YAML, Inhalt einfügen (Pfade zum Beispiel ' + k('/mnt/tank/apps/backsaide/…') + ').', '<b>TrueNAS SCALE (24.10 or newer):</b> Apps, Discover Apps, Install via YAML, paste the contents (paths e.g. ' + k('/mnt/tank/apps/backsaide/…') + ').'),
                    t('<b>Unraid:</b> Plugin „Compose Manager“ installieren, neuen Stack anlegen, Inhalt einfügen.', '<b>Unraid:</b> install the plugin “Compose Manager”, add a new stack, paste the contents.'),
                    t('<b>OpenMediaVault:</b> Plugin „openmediavault-compose“, Files, Hinzufügen, Inhalt einfügen.', '<b>OpenMediaVault:</b> plugin “openmediavault-compose”, Files, Add, paste the contents.'))
            beispiel = '      - /mnt/user/appdata/backsaide/system:/opt/backsaide:ro\n      - /mnt/user/appdata/backsaide/programm:/app\n      - /mnt/user/appdata/backsaide/daten:/data\n      - /mnt/user/appdata/backsaide/sicherung:/backup'
        s += p(t('Beispiel für vollständige Pfade (der Anfang ist immer dein Ordner aus Schritt 1):', 'Example of full paths (the beginning is always your folder from step 1):'))
        s += M.code(beispiel)
        if pf == 'NASP':
            s += tipp(t('Erkennt die Oberfläche deines NAS die Datei ' + k('compose.yaml') + ' nicht, benenne sie in ' + k('docker-compose.yml') + ' um.', 'If the interface of your NAS does not recognise the file ' + k('compose.yaml') + ', rename it to ' + k('docker-compose.yml') + '.'))
        else:
            s += wichtig(t('Richte die Weiterleitungen im Router (außen 443 → NAS 8443, außen 80 → NAS 8080, Kapitel 2 und 4) <b>vor</b> dem ersten Start ein. Sonst bekommt backsAIde kein Zertifikat und wartet bis zum nächsten Versuch.',
                           'Set up the forwarding in the router (outside 443 → NAS 8443, outside 80 → NAS 8080, chapters 2 and 4) <b>before</b> the first start. Otherwise backsAIde gets no certificate and waits for the next attempt.'))
        s += tipp(t('Zeigt der Pfad für ' + k('daten') + ' versehentlich auf einen fremden Ordner mit Dateien, bricht backsAIde ab, ohne etwas zu ändern. Die Meldung steht im Protokoll des Containers.', 'If ' + k('daten') + ' points to a foreign folder with files by mistake, backsAIde stops without changing anything. The message is in the container log.'))
        s += p(t('Starte das Projekt. Dein NAS lädt beim ersten Mal das offizielle Node.js-Image ' + k('node:22-bookworm-slim') + ' von Docker Hub; das dauert je nach Internetverbindung ein bis drei Minuten.', 'Start the project. The first time, your NAS loads the official Node.js image ' + k('node:22-bookworm-slim') + ' from Docker Hub; depending on the line this takes one to three minutes.'))
        s += h2(t('Schritt 4: Start im Protokoll prüfen', 'Step 4: check the start in the log'))
        s += p(t('Öffne in der Docker-Oberfläche das Protokoll (Log) des Containers ' + k('backsaide') + '. Nach dem ersten Start steht dort:', 'Open the log of the container ' + k('backsaide') + ' in the Docker interface. After the first start it shows:'))
        if pf == 'NASP':
            s += term('FIRST START. Setup code: ABCD-EFGH-JKMN\nbacksAIde listening on 0.0.0.0:8484 (HTTP, not encrypted), data in /data', t('Protokoll des Containers', 'Container log'))
            s += p(t('„HTTP, not encrypted“ ist hier richtig: Der Container ist nur innerhalb des NAS erreichbar, die Verschlüsselung übernimmt der Reverse-Proxy (Kapitel 4).', '“HTTP, not encrypted” is correct here: the container is reachable inside the NAS only, the reverse proxy does the encryption (chapter 4).'))
        else:
            s += term('FIRST START. Setup code: ABCD-EFGH-JKMN\ncertificate for notizen.meine-firma.de stored\nbacksAIde listening on 0.0.0.0:443 (HTTPS), data in /data', t('Protokoll des Containers', 'Container log'))
        s += h2(t('Schritt 5: Einrichten und Zugangsschlüssel holen', 'Step 5: set up and get your access key'))
        s += p(t('Der <b>Einrichtungscode</b> steht im Protokoll (siehe Schritt 4). Dein Zugangsschlüssel wird nur an deinen Browser übertragen und nirgends auf dem NAS gespeichert. Der Code ist nur einmal gültig. Startet der Container vor der Einrichtung neu, steht ein neuer Code im Protokoll.', 'The <b>setup code</b> is in the log (see step 4). The key is sent only to your browser and is stored nowhere on the NAS. The code works once. If the container restarts before setup, a new code is in the log.'))
        s += schritte(
            t('Öffne deine Adresse im Browser auf <b>deinem eigenen Rechner</b> und gib den Einrichtungscode ein.', 'Open your address in the browser on <b>your own computer</b> and enter the setup code.'),
            t('Du bekommst deinen Zugangsschlüssel. <b>Schreib ihn auf oder speichere ihn als Datei</b> (Knopf „Als Datei speichern“).', 'You get your access key. <b>Write it down or save it as a file</b> (button “Als Datei speichern”).'),
            t('Klicke auf „Weiter zur Anmeldung“ und melde dich gleich mit dem Schlüssel an.', 'Click “Weiter zur Anmeldung” (continue to sign-in) and sign in with the key right away.'))
        s += achtung(t('Der Zugangsschlüssel ist zugleich der Schlüssel zu deinen Notizen. Geht er verloren und hast du keinen Reserveschlüssel, sind die Notizen nicht wiederherstellbar.', 'The access key is also the key to your notes. If it is lost and you have no reserve key, the notes cannot be recovered.'))
        return s


    # ------------------------------------------------------------ vorhandener Proxy im Container (beide Pakete)
    def weg_proxy_container():
        s = h2(t('Du hast schon einen Proxy im Container (zum Beispiel Nginx Proxy Manager)', 'You already run a proxy in a container (for example Nginx Proxy Manager)'))
        s += p(t('Läuft auf deinem NAS schon ein Reverse-Proxy als Container, etwa <b>Nginx Proxy Manager</b>, SWAG, Traefik oder Caddy, und belegt er die Ports 80 und 443 für andere Dienste, stellst du backsAIde einfach mit dahinter. Die Weiterleitungen im Router bleiben, wie sie sind; alle Dienste teilen sich Port 443. Geprüft am 12.11.2026 mit Nginx Proxy Manager 2.17 und einer zweiten Webseite auf demselben Port.',
                 'If a reverse proxy already runs as a container on your NAS, such as <b>Nginx Proxy Manager</b>, SWAG, Traefik or Caddy, and holds ports 80 and 443 for other services, you simply put backsAIde behind it as well. The forwarding in the router stays as it is; all services share port 443. Checked on 12 November 2026 with Nginx Proxy Manager 2.17 and a second website on the same port.'))
        s += schritte(
            t('Im Paket liegt die Datei ' + k('compose-mit-proxy-container.yaml') + '. Benenne zuerst ' + k('compose.yaml') + ' um (zum Beispiel in ' + k('compose-ohne-proxy.yaml') + '), dann ' + k('compose-mit-proxy-container.yaml') + ' in ' + k('compose.yaml') + '. Trage bei ' + k('BSA_PUBLIC_URL') + ' deine Adresse ein, zum Beispiel ' + k('https://notizen.meine-firma.de') + '.',
              'The package contains the file ' + k('compose-mit-proxy-container.yaml') + '. Rename ' + k('compose.yaml') + ' (for example to ' + k('compose-ohne-proxy.yaml') + ') and then ' + k('compose-mit-proxy-container.yaml') + ' to ' + k('compose.yaml') + '. Enter your address at ' + k('BSA_PUBLIC_URL') + ', for example ' + k('https://notes.my-company.com') + '.'),
            t('Starte das Projekt wie in Kapitel 3. Dabei entsteht das Docker-Netz ' + k('backsaide-proxy') + '. backsAIde selbst öffnet keinen einzigen Port nach außen.',
              'Start the project as in chapter 3. This creates the Docker network ' + k('backsaide-proxy') + '. backsAIde opens no port to the outside at all.'),
            t('Verbinde deinen Proxy-Container mit diesem Netz und gib ihm die feste Adresse ' + k('172.29.85.2') + ' (nur von dieser Adresse übernimmt backsAIde die Besucheradresse). <b>Mit Compose</b> (Proxy als Projekt): beim Dienst des Proxys das Netz ' + k('backsaide-proxy') + ' mit ' + k('ipv4_address: 172.29.85.2') + ' ergänzen und unten in der Datei das Netz als ' + k('external: true') + ' eintragen (Beispiel unten), dann das Proxy-Projekt neu starten. <b>Portainer:</b> Container des Proxys öffnen, unter „Connected networks“ ' + k('backsaide-proxy') + ' wählen, bei „IPv4 address“ ' + k('172.29.85.2') + ' eintragen, „Join network“. <b>Unraid:</b> im Terminal ' + k('docker network connect --ip 172.29.85.2 backsaide-proxy NAME-DES-PROXY-CONTAINERS') + '. Damit die Verbindung ein Update des Proxys übersteht, stelle unter „Settings, Docker“ (erweiterte Ansicht) „Preserve user defined networks“ auf „Yes“. Trage niemals ein großes gemeinsames Netz (zum Beispiel „proxynet“) bei backsAIde ein.',
              'Connect your proxy container to this network, with the fixed address ' + k('172.29.85.2') + ' (backsAIde believes the visitor address only from this address). <b>With Compose</b> (proxy as a project): add the network ' + k('backsaide-proxy') + ' with ' + k('ipv4_address: 172.29.85.2') + ' to the proxy service and declare the network as ' + k('external: true') + ' at the bottom of the file (example below), then restart the proxy project. <b>Portainer:</b> open the proxy container, choose ' + k('backsaide-proxy') + ' under “Connected networks”, enter ' + k('172.29.85.2') + ' as “IPv4 address”, “Join network”. <b>Unraid:</b> in the terminal ' + k('docker network connect --ip 172.29.85.2 backsaide-proxy NAME-OF-THE-PROXY-CONTAINER') + '. So that the connection survives an update of the proxy, set “Preserve user defined networks” to “Yes” under “Settings, Docker” (advanced view). Never enter a big shared network (for example “proxynet”) for backsAIde.'),
            t('<b>Nginx Proxy Manager:</b> „Hosts, Proxy Hosts, Add Proxy Host“. Domain Names: deine Domain. Scheme ' + k('http') + ', Forward Hostname ' + k('backsaide') + ', Forward Port ' + k('8484') + '. Setze Haken bei „Block Common Exploits“ und „Websockets Support“. Reiter SSL: „Request a new SSL Certificate“, „Force SSL“ und „HTTP/2 Support“. Reiter Advanced: die drei Zeilen unten einfügen. Speichern.',
              '<b>Nginx Proxy Manager:</b> “Hosts, Proxy Hosts, Add Proxy Host”. Domain Names: your domain. Scheme ' + k('http') + ', Forward Hostname ' + k('backsaide') + ', Forward Port ' + k('8484') + '. Tick “Block Common Exploits” and “Websockets Support”. Tab SSL: “Request a new SSL Certificate”, “Force SSL” and “HTTP/2 Support”. Tab Advanced: paste the three lines below. Save.'),
            t('Den Einrichtungscode findest du im Protokoll des Containers (' + k('docker logs backsaide') + '). Öffne deine Adresse im Browser und richte backsAIde wie in Kapitel 5 ein.',
              'The container log shows the setup code (' + k('docker logs backsaide') + '). Open your address in the browser and set up backsAIde as in chapter 5.'))
        s += M.code('proxy_buffering off;\nproxy_read_timeout 3600s;\nclient_max_body_size 310m;')
        s += p(t('Beispiel für die Compose-Datei des Proxys (nur die Zeilen mit ' + k('networks') + ' sind neu):', 'Example for the compose file of the proxy (only the lines with ' + k('networks') + ' are new):'))
        s += M.code('services:\n  npm:\n    image: jc21/nginx-proxy-manager:2\n    ports: ["80:80", "443:443", "81:81"]\n    networks:\n      default: {}\n      backsaide-proxy:\n        ipv4_address: 172.29.85.2\nnetworks:\n  backsaide-proxy:\n    external: true')
        s += p(t('<b>Andere Proxys</b> brauchen dasselbe Ziel ' + k('http://backsaide:8484') + '. Caddy: ' + k('reverse_proxy backsaide:8484 { flush_interval -1 }') + '. SWAG: in der Proxy-Konfiguration ' + k('set $upstream_app backsaide;') + ' und ' + k('set $upstream_port 8484;') + '. Traefik: ein Router für deine Domain mit dem Ziel Port 8484 des Containers ' + k('backsaide') + '. Alle vier geben die Besucheradresse und „https“ von sich aus weiter. Für alle gilt: Antworten nicht puffern, Zeitlimit 1 Stunde, Uploads bis 310 MB.',
                 '<b>Other proxies</b> need the same target ' + k('http://backsaide:8484') + '. Caddy: ' + k('reverse_proxy backsaide:8484 { flush_interval -1 }') + '. SWAG: in the proxy configuration ' + k('set $upstream_app backsaide;') + ' and ' + k('set $upstream_port 8484;') + '. Traefik: a router for your domain with target port 8484 of the container ' + k('backsaide') + '. All four pass on the visitor address and “https” by themselves; do not buffer responses, timeout 1 hour, uploads up to 310 MB.'))
        s += achtung(t('Gib die Adresse ' + k('172.29.85.2') + ' nur deinem Proxy und hänge keine weiteren Container an das Netz ' + k('backsaide-proxy') + '. Seit 8.2 übernimmt backsAIde die Besucheradresse nur von dieser einen Adresse; bekäme ein anderer Container sie, könnte er Adressen vortäuschen und den Schutz gegen falsche Schlüssel aushebeln. Nutzt du schon eine ältere Version, setze in der ' + k('compose.yaml') + ' von backsAIde ' + k('BSA_TRUSTED_PROXIES: 172.29.85.2') + ', verbinde den Proxy wie oben mit fester Adresse und starte beide neu. Stelle deinen Proxy auch nicht so ein, dass er Besucheradressen und „https“ von beliebigen Absendern weiterreicht (Traefik ohne „insecure“, Caddy ohne zu weit gefasste „trusted_proxies“; Nginx Proxy Manager und SWAG machen es von sich aus richtig). Steht vor deinem Proxy noch Cloudflare, sieht backsAIde alle Besucher mit derselben Adresse; dann muss der Proxy die echte Besucheradresse von Cloudflare übernehmen.',
                       'Give the address ' + k('172.29.85.2') + ' to your proxy only and put no other containers on the network ' + k('backsaide-proxy') + '. Since 8.2 backsAIde believes the visitor address from this one address only; if another container got it, it could fake addresses and get around the protection against wrong keys. If you already use an older version: set ' + k('BSA_TRUSTED_PROXIES: 172.29.85.2') + ' in the ' + k('compose.yaml') + ' of backsAIde, connect the proxy with the fixed address as above and restart both. Also do not configure your proxy to pass on visitor addresses and “https” from any sender (Traefik without “insecure”, Caddy without wide “trusted_proxies”; Nginx Proxy Manager and SWAG do it right by themselves). If Cloudflare sits in front of your proxy, backsAIde sees all visitors with the same address; then the proxy has to take the real visitor address from Cloudflare.'))
        return s

    def kap_zugang(pf):
        if pf == 'NASP':
            s = p(t('Jetzt richtest du auf dem NAS den Reverse-Proxy ein. Er nimmt HTTPS-Anfragen von außen an und reicht es an backsAIde weiter.', 'Now you set up the reverse proxy in the NAS. It accepts HTTPS from outside and passes it to backsAIde.'))
            s += h2(t('Zertifikat besorgen', 'Get the certificate'))
            s += p(t('Hole in den Sicherheits- bzw. Zertifikatseinstellungen deines NAS ein kostenloses Let\'s-Encrypt-Zertifikat für deine Domain. Findest du die Stelle nicht, suche in der Hilfe deines Herstellers nach „Zertifikat“ oder „Let\'s Encrypt“.',
                     'Get a free Let\'s Encrypt certificate for your domain in the security or certificate settings of your NAS. Search the help of your manufacturer for “certificate” or “Let\'s Encrypt” if you cannot find the place.'))
            s += h2(t('Regel im Reverse-Proxy anlegen', 'Create the rule in the reverse proxy'))
            s += schritte(
                t('<b>Quelle:</b> Protokoll ' + k('HTTPS') + ', Name ' + k('notizen.meine-firma.de') + ', Port ' + k('443') + '.', '<b>Source:</b> protocol ' + k('HTTPS') + ', name ' + k('notes.my-company.com') + ', port ' + k('443') + '.'),
                t('<b>Ziel:</b> Protokoll ' + k('HTTP') + ', Name ' + k('127.0.0.1') + ', Port ' + k('8484') + '. Nicht ' + k('localhost') + ' eintragen: Manche Proxys versuchen damit zuerst IPv6, backsAIde ist aber nur über IPv4 erreichbar. Läuft dein Reverse-Proxy selbst als Container (zum Beispiel Nginx Proxy Manager), erreicht er backsAIde so nicht; folge dann unten dem Abschnitt „Du hast schon einen Proxy im Container“.', '<b>Destination:</b> protocol ' + k('HTTP') + ', name ' + k('127.0.0.1') + ', port ' + k('8484') + '. Do not enter ' + k('localhost') + ': some proxies try IPv6 first with it, but backsAIde listens on IPv4 only. If your reverse proxy itself runs as a container (for example Nginx Proxy Manager), it cannot reach backsAIde this way; then follow the section “You already run a proxy in a container” below.'),
                t('<b>WebSocket</b> bzw. Live-Verbindungen erlauben und Antworten nicht puffern.', 'Allow <b>WebSocket</b> or live connections and do not buffer responses.'),
                t('<b>Zeitlimit</b> mindestens 1 Stunde (3600 Sekunden), <b>Uploads</b> bis 310 MB.', '<b>Timeout</b> at least 1 hour (3600 seconds), <b>uploads</b> up to 310 MB.'),
                t('<b>Header (Kopfzeilen):</b> ' + k('X-Forwarded-For') + ' mit der Adresse des Besuchers (Wert zum Beispiel ' + k('$proxy_add_x_forwarded_for') + ' oder ' + k('$remote_addr') + ') und ' + k('X-Forwarded-Proto') + ' mit ' + k('https') + ' (oder ' + k('$scheme') + '). Bei Synology unter „Benutzerdefinierte Kopfzeile“, dort gibt es auch „Erstellen, WebSocket“.',
                  '<b>Headers:</b> ' + k('X-Forwarded-For') + ' with the visitor address (value for example ' + k('$proxy_add_x_forwarded_for') + ' or ' + k('$remote_addr') + ') and ' + k('X-Forwarded-Proto') + ' with ' + k('https') + ' (or ' + k('$scheme') + '). On Synology under “Custom Header”, which also offers “Create, WebSocket”.'),
                t('Regel speichern und das Zertifikat dem Namen zuordnen.', 'Save the rule and assign the certificate to the name.'))
            s += achtung(t('Einen vom Besucher mitgeschickten ' + k('X-Forwarded-For') + '-Header darf der Proxy nicht unverändert durchreichen. Sonst kann ein Angreifer den Schutz gegen falsche Schlüssel umgehen.', 'The proxy must not pass on an ' + k('X-Forwarded-For') + ' sent by the visitor unchanged. Otherwise an attacker can get around the protection against wrong keys.'))
            s += merke(t('In diesem Paket übernimmt backsAIde die Besucheradresse nur vom Gateway ' + k('172.29.84.1') + ' des eigenen Docker-Netzes (' + k('BSA_TRUSTED_PROXIES') + ' in der ' + k('compose.yaml') + '), über das der Reverse-Proxy des NAS den Container erreicht. Ein Geheimnis wie bei den Installern für Linux, Mac und Windows brauchst du hier nicht einzutragen.',
                         'In this package backsAIde believes the visitor address only from the gateway ' + k('172.29.84.1') + ' of its own Docker network (' + k('BSA_TRUSTED_PROXIES') + ' in ' + k('compose.yaml') + '), through which the reverse proxy of the NAS reaches the container. You do not need to enter a secret as with the installers for Linux, Mac and Windows.'))
            s += wichtig(t('Geprüft ist dieser Ablauf mit einem Standard-Reverse-Proxy. Die Menüs von QNAP, UGREEN, Asustor und TerraMaster sind noch nicht auf echten Geräten geprüft. Bietet dein NAS keine eigenen Header oder keine WebSockets, nimm das Paket NAS-Direkt.',
                           'This procedure is checked with a standard reverse proxy. The menus of QNAP, UGREEN, Asustor and TerraMaster are not yet checked on real devices. If your NAS offers no custom headers or no WebSockets, take the package NAS-Direkt.'))
        else:
            s = p(t('In diesem Paket holt backsAIde das Zertifikat selbst. Du richtest nur die Weiterleitungen im Router ein.', 'In this package backsAIde gets the certificate itself. You only set up the forwarding in the router.'))
            s += h2(t('Weiterleitungen im Router', 'Forwarding in the router'))
            s += schritte(
                t('Von außen <b>TCP 443</b> auf NAS-Port <b>8443</b>.', 'Outside <b>TCP 443</b> to NAS port <b>8443</b>.'),
                t('Von außen <b>TCP 80</b> auf NAS-Port <b>8080</b> (für die Zertifikatsprüfung und jede Erneuerung).', 'Outside <b>TCP 80</b> to NAS port <b>8080</b> (for the certificate check and every renewal).'),
                t('Hast du die Weiterleitungen erst jetzt eingerichtet, starte das Projekt <b>einmal</b> neu.', 'If you set up the forwarding only now, restart the project <b>once</b>.'))
            s += p(t('Im Protokoll erscheint ' + k('certificate for … stored') + '. Klappt es nicht, versucht backsAIde es zuerst nach 10 Minuten erneut, dann in immer größeren Abständen bis zu 6 Stunden. Jeder Neustart des Projekts löst sofort einen neuen Versuch aus, deshalb bitte nicht ständig neu starten: Let\'s Encrypt sperrt nach wenigen Fehlversuchen pro Stunde und gibt für dieselbe Adresse höchstens 5 Zertifikate pro Woche aus. Das Zertifikat liegt im Ordner ' + k('daten') + '; behältst du ihn bei einer Neuinstallation, brauchst du kein neues.',
                     'The log shows ' + k('certificate for … stored') + '. If it fails, backsAIde retries first after 10 minutes, then at growing intervals up to 6 hours. Every restart of the project starts a new attempt at once, so please do not keep restarting: Let\'s Encrypt blocks after a few failed attempts per hour and issues at most 5 certificates per week for the same address. The certificate is stored in the folder ' + k('daten') + '; if you keep it when reinstalling, no new one is needed.'))
            s += tipp(t('Im Heimnetz erreichst du backsAIde über deine Domain nur, wenn dein Router das unterstützt (NAT-Loopback, bei der FRITZ!Box üblich). Über die NAS-IP und Port 8443 meldet der Browser einen Zertifikatsfehler.',
                        'At home you reach backsAIde through your domain only if your router supports it (NAT loopback, usual on a FRITZ!Box). Through the NAS IP and port 8443 the browser reports a certificate error.'))
        s += weg_proxy_container()
        s += h2(t('Von außen prüfen', 'Check from outside'))
        s += schritte(t('Schalte am Handy das <b>WLAN aus</b>.', 'Switch <b>Wi-Fi off</b> on the phone.'),
                      t('Öffne im Handy-Browser ' + k('https://notizen.meine-firma.de') + '.', 'Open ' + k('https://notes.my-company.com') + ' in the phone browser.'),
                      t('Erscheint die Anmeldeseite mit dem Schloss in der Adresszeile, ist alles richtig.', 'If the sign-in page with the lock in the address bar appears, everything is right.'))
        return s

    def kap_sicherung(pf):
        s = p(t('Deine Notizen liegen verschlüsselt im Ordner ' + k('daten') + '. backsAIde sichert sie selbst, und zusätzlich legst du eine Kopie außerhalb des NAS an.', 'Your notes are stored encrypted in the folder ' + k('daten') + '. backsAIde backs them up itself, and you add a copy outside.'))
        s += h2(t('Automatische Sicherung von backsAIde', 'Automatic backup by backsAIde'))
        s += p(t('backsAIde schreibt jeden Tag eine Sicherung in den Ordner ' + k('sicherung') + ' neben ' + k('compose.yaml') + '. Sie startet erst, wenn kein Schreibvorgang mehr läuft, und wird nach dem Schreiben vollständig geprüft. Ab Werk werden die 14 neuesten aufbewahrt (einstellbar unter Menü, Über backsAIde und Export; dort kannst du ältere auch nach 7 Tagen löschen lassen). Hat sich nichts geändert, entsteht keine neue Datei.',
                 'Every day backsAIde writes a backup into the folder ' + k('sicherung') + ' next to ' + k('compose.yaml') + '. It starts only when no write is running and is checked completely after writing. By default the newest 14 are kept (set it under Menu, About backsAIde and export, together with the offer to delete older ones after 7 days); without a change no new file is made.'))
        s += h2(t('Mit der Sicherungsfunktion des NAS', 'With the backup function of the NAS'))
        s += schritte(t('Richte in der Sicherungsfunktion deines NAS eine tägliche Sicherung des Ordners ' + k('docker/backsaide/sicherung') + ' ein (als Administrator, weil der Ordner gesperrt ist). Diese Dateien sind immer vollständig, das Projekt muss dafür nicht gestoppt werden.', 'Set up a daily backup of the folder ' + k('docker/backsaide/sicherung') + ' in the backup function of your NAS (as administrator, because the folder is locked). These files are always complete, the project does not need to be stopped.'),
                      t('Ziel: ein USB-Laufwerk, ein zweites NAS oder ein Speicher außer Haus.', 'Target: a USB drive, a second NAS or storage outside the house.'))
        s += h2(t('Sicherung herunterladen', 'Download a backup'))
        s += p(t('Im Browser unter <b>Menü, Über backsAIde und Export, Sicherung</b> lädst du jederzeit dieselbe Sicherung als Datei auf deinen PC herunter. backsAIde erinnert dich, wenn die letzte älter als 30 Tage ist.', 'In the browser under <b>Menu, About backsAIde and export, Backup</b> you download the same backup as a file to your PC at any time. backsAIde reminds you when the last one is older than 30 days.'))
        s += h2(t('Auf einem neuen NAS oder Server wiederherstellen', 'Restore on a new NAS or server'))
        s += schritte(t('backsAIde wie in diesem Handbuch beschrieben neu einrichten, bis zum Einrichtungscode.', 'Set up backsAIde anew as in this manual, up to the setup code.'),
                      t('Auf der Einrichtungsseite „Stattdessen aus einer Sicherung wiederherstellen“ wählen, Einrichtungscode, Sicherungsdatei (.bsa) und einen bisherigen Zugangsschlüssel eingeben.', 'On the setup page choose “Stattdessen aus einer Sicherung wiederherstellen” (restore from a backup instead), enter the setup code, the backup file (.bsa) and one of your previous access keys.'),
                      t('Mit dem bisherigen Schlüssel und dem bisherigen Authenticator-Code anmelden.', 'Sign in with the previous key and the previous authenticator code.'))
        s += h2(t('Den ganzen Datenordner zurückspielen', 'Put back the whole data folder'))
        s += schritte(t('Projekt in der Docker-Oberfläche stoppen.', 'Stop the project in the Docker interface.'),
                      t('Den Ordner ' + k('daten') + ' durch die Sicherung ersetzen.', 'Replace the folder ' + k('daten') + ' with the backup.'),
                      t('Projekt starten. backsAIde setzt die Rechte beim Start selbst.', 'Start the project. backsAIde takes over the rights itself on start.'))
        s += merke(t('Server-ID und Geräteliste liegen ebenfalls in ' + k('daten') + '. Ohne Sicherung sind bei einem Plattendefekt Notizen, Geräte-Schlüssel und Server-ID weg.', 'Server ID and device list are stored in ' + k('daten') + ' as well. Without a backup, notes, device keys and server ID are gone after a disk failure.'))
        s += h2(t('Alle Notizen als ZIP', 'All notes as ZIP'))
        if NEU:
            s += p(t('Zusätzlich kannst du jederzeit unter <b>Menü, Über backsAIde und Export</b> alle Notizen als ZIP exportieren (Kapitel „Import und Export“).', 'In addition you can export all notes as ZIP at any time under <b>Menu, About backsAIde and export</b> (chapter “Import and export”).'))
            s += h2(t('Sicherungs-Zentrale und Zustand', 'Backup centre and health'))
            s += p(t('Als Admin siehst du unter <b>Menü, Verwaltung, Reiter „Sicherung“</b>, wann die letzte Sicherung geschrieben und geprüft wurde. Dort kannst du mit <b>„Jetzt sichern“</b> sofort sichern, mit <b>„Rücksicherung testen“</b> die Wiederherstellung prüfen und einen <b>zweiten Ort</b> eintragen (einen Ordner, den du dem Container als weiteres Volume zuweist). Der Reiter <b>„Zustand“</b> zeigt alle Selbstprüfungen; was deine Aufmerksamkeit braucht, steht ganz oben. Mehr dazu im Handbuch für Linux-Server, Kapitel „Datensicherung“; auf dem NAS ist der Sicherungsordner fest eingestellt.',
                     'As admin you see under <b>Menu, Administration, tab “Backup”</b> when the last backup was written and checked, you can use <b>“Back up now”</b> and <b>“Test restore”</b> and enter a <b>second place</b> (a folder you give the container as a further volume). The tab <b>“Health”</b> shows all self-checks, with what needs you at the very top. More in the handbook for Linux servers, chapter “Backup”; on the NAS the backup folder is fixed.'))
            s += M.lebenszeichen()
        else:
            s += p(t('Zusätzlich kannst du jederzeit unter <b>Menü, Über backsAIde und Export</b> alle Notizen als ZIP exportieren (Kapitel 8, „Alles exportieren“).', 'In addition you can export all notes as ZIP at any time under <b>Menu, About backsAIde and export</b> (chapter 8, “export everything”).'))
        return s

    # ------------------------------------------------------------ 8.2.2: Updates, Entfernen, Hilfe (neuer Aufbau)
    def kap_update_neu(pf):
        s = h2(t('Programm-Update', 'Program update'))
        s += p(t('Unter <b>Menü, Einstellungen, Reiter „Update“</b> klickst du auf <b>„Nach Update suchen“</b>. Nur dann fragt dein NAS bei GitHub nach einer neueren Version. Gibt es eine, klickst du auf <b>„Jetzt installieren“</b> und bestätigst.',
                 'Under <b>Menu, Settings, tab “Update”</b> click <b>“Check for updates”</b>. Only then does your NAS ask GitHub for a newer version. If there is one, click <b>“Install now”</b> and confirm.'))
        s += ul(t('Installiert wird nur eine Datei mit gültiger <b>digitaler Signatur</b>. Sie landet im Ordner ' + k('programm') + ' und bleibt auch nach einem Neustart des Containers erhalten.', 'Only a file with a valid <b>digital signature</b> is installed. It goes into the folder ' + k('programm') + ' and stays after a restart of the container.'),
                t('Vor jedem Start prüft die Startdatei im schreibgeschützten Ordner ' + k('system') + ' die Signatur. Ein verändertes Programm startet nie.', 'Before every start the start file in the read-only folder ' + k('system') + ' checks the signature. A changed program never starts.'),
                t('Startet eine neue Version dreimal nicht, kehrt backsAIde von selbst zur vorherigen zurück.', 'If a new version fails to start three times, backsAIde goes back to the previous one by itself.'),
                t('Nach dem Update ist der Server gesperrt, bis sich ein Admin anmeldet (wie nach jedem Neustart).', 'After the update the server is locked until an admin signs in (as after every restart).'))
        s += M.was_ist_neu()
        s += M.auto_update('NAS')
        s += h2(t('Node.js-Image', 'Node.js image'))
        s += p(t('Der Container nutzt das offizielle Image ' + k('node:22-bookworm-slim') + '. Sicherheitsupdates dafür holst du in der Docker-Oberfläche: Image aktualisieren („Pull“) und das Projekt neu erstellen. Deine Daten bleiben im Ordner ' + k('daten') + ', das backsAIde-Update im Ordner ' + k('programm') + '.',
                 'The container uses the official image ' + k('node:22-bookworm-slim') + '. You get its security updates in the Docker interface: update the image (“pull”) and recreate the project. Your data stays in the folder ' + k('daten') + ', the backsAIde update in the folder ' + k('programm') + '.'))
        s += h2(t('Zertifikat', 'Certificate'))
        s += p({'NASP': t('Das Zertifikat erneuert dein NAS selbst (in den Zertifikatseinstellungen des NAS). Die Ports 80 und 443 müssen dafür im Router auf das NAS zeigen.',
                          'Your NAS renews the certificate itself (in the certificate settings of the NAS). Ports 80 and 443 must point to the NAS in the router.'),
                'NASD': t('backsAIde prüft das Zertifikat zweimal am Tag und erneuert es 30 Tage vor Ablauf selbst. Die Weiterleitung von Port 80 (außen) auf NAS-Port 8080 muss dafür bestehen bleiben.',
                          'backsAIde checks twice a day and renews the certificate itself 30 days before it expires. The forwarding of outside port 80 to NAS port 8080 must stay in place.')}[pf])
        return s

    def kap_entfernen_neu(pf):
        s = p(t('So entfernst du backsAIde wieder von deinem NAS. Deine Notizen bleiben erhalten, bis du den Ordner selbst löschst.', 'This is how you remove backsAIde from your NAS. Your notes stay until you delete the folder yourself.'))
        s += M.entfernen_verbindungen()
        s += h2(t('backsAIde vom NAS entfernen', 'Remove backsAIde from the NAS'))
        s += schritte(t('Projekt (bei Portainer: Stack) ' + k('backsaide') + ' in der Docker-Oberfläche <b>stoppen</b> und dann <b>löschen</b>. Das entfernt den Container und sein Netz; deine Ordner bleiben erhalten.', 'In the Docker interface <b>stop</b> the project (Portainer: stack) ' + k('backsaide') + ' and then <b>delete</b> it. This removes the container and its network; your folders stay.'),
                      t('Hast du einen Proxy-Container mit dem Netz ' + k('backsaide-proxy') + ' verbunden, entferne dort das Netz und den Proxy-Host für backsAIde und starte den Proxy dann neu.', 'If you connected a proxy container to the network ' + k('backsaide-proxy') + ': remove that network and the proxy host for backsAIde there, then restart the proxy.'),
                      t('Willst du auch die Notizen löschen, lösche den Ordner ' + k('docker/backsaide') + ' (mit ' + k('daten') + ', ' + k('programm') + ' und ' + k('sicherung') + ') als <b>Administrator</b>. Weil ' + k('daten') + ' dem Benutzer 61000 gehört, geht das mit einem normalen NAS-Konto nicht. Das lässt sich nicht rückgängig machen.', 'If you also want to delete the notes: delete the folder ' + k('docker/backsaide') + ' (with ' + k('daten') + ', ' + k('programm') + ' and ' + k('sicherung') + ') as <b>administrator</b>. Because ' + k('daten') + ' belongs to user 61000, a normal NAS account cannot do it. This cannot be undone.'),
                      t('Das Image ' + k('node:22-bookworm-slim') + ' kannst du in der Docker-Oberfläche löschen, wenn kein anderer Container es nutzt.', 'You can delete the image ' + k('node:22-bookworm-slim') + ' in the Docker interface if no other container uses it.'))
        s += M.entfernen_aufraeumen('NAS')
        return s

    def kap_hilfe_neu(pf):
        fragen = M.hilfe_fragen('NAS')
        # 8.2.2: this book has no home network chapter (chapter 4 is the access chapter: reverse proxy or certificate and
        # router), and NAS-Direkt has no reverse proxy in front of backsAIde.
        ws_frage = t('Notizen öffnen sehr langsam, das Agenten-Cockpit öffnet gar nicht.', 'Notes open very slowly, the agent cockpit does not open at all.')
        ws_nasd = t('Bei diesem Paket ist kein Reverse-Proxy vorgeschaltet, backsAIde antwortet selbst. Öffne backsAIde über die Domain, nicht über die NAS-IP, und prüfe die Weiterleitung im Router (443 → 8443). '
                    'Hast du doch einen Proxy-Container vorgeschaltet (Kapitel 4, „Du hast schon einen Proxy im Container“), schalte dort „WebSocket“ ein und starte ihn neu. Hilft das nicht, sieh im Protokoll des Containers nach.',
                    'In this package there is no reverse proxy in front, backsAIde answers itself. Open backsAIde through the domain, not through the NAS IP, and check the forwarding in the router (443 → 8443). '
                    'If you do run a proxy container in front (chapter 4, “You already run a proxy in a container”), switch on “WebSocket” there and restart it. If that does not help, look into the log of the container.')
        fragen = [(a, ws_nasd if (a == ws_frage and pf == 'NASD') else ersetze_wenn(b, [
            (t('(im reinen Heimnetz geht der Konnektor nicht, Kapitel 5)', '(in a pure home network the connector does not work, chapter 5)'),
             t('(in einem reinen Heimnetz funktioniert der Konnektor nicht; er braucht die Domain und den Zugang aus Kapitel 4)', '(in a pure home network the connector does not work; it needs the domain and the access from chapter 4)'))]))
                  for a, b in fragen]
        if pf == 'NASD':
            fragen = [(a, ersetze_wenn(b, [(t('Stimmt die Portfreigabe im Router (443, 80)?', 'Is the port forwarding in the router right (443, 80)?'),
                                            t('Stimmen die Weiterleitungen im Router (443 → 8443, 80 → 8080)?', 'Is the forwarding in the router right (443 → 8443, 80 → 8080)?'))])) for a, b in fragen]
        fragen.insert(1, (t('Der Browser warnt „Verbindung nicht sicher“.', 'The browser warns “connection not secure”.'),
                          {'NASP': t('Prüfe das Zertifikat in den Einstellungen deines NAS und ob es zur Adresse im Reverse-Proxy passt.', 'Check the certificate in the settings of your NAS and that it matches the address in the reverse proxy.'),
                           'NASD': t('Steht im Protokoll des Containers ' + k('certificate for … not obtained') + ', fehlt noch das Zertifikat; ohne Zertifikat ist backsAIde in diesem Paket noch nicht erreichbar. Prüfe die Weiterleitung von Port 80 (außen) auf NAS-Port 8080. Über die NAS-IP und Port 8443 meldet der Browser immer einen Zertifikatsfehler; nimm die Domain.',
                                     'If the container log shows ' + k('certificate for … not obtained') + ', the certificate is still missing; without it backsAIde is not reachable yet in this package. Check the forwarding of outside port 80 to NAS port 8080. Through the NAS IP and port 8443 the browser always reports a certificate error; use the domain.')}[pf]))
        fragen += [
            (t('Der Container startet nicht oder startet immer neu.', 'The container does not start or keeps restarting.'),
             t('Öffne in der Docker-Oberfläche das Protokoll (Log) des Containers „backsaide“. Dort findest du eine Meldung, die meist mit ' + k('backsAIde:') + ' beginnt und sagt, was fehlt, zum Beispiel ein falscher Pfad unter ' + k('volumes') + '.',
               'Open the log of the container “backsaide” in the Docker interface. There is a message, usually starting with ' + k('backsAIde:') + ', that says what is missing, for example a wrong path under ' + k('volumes') + '.')),
            (t('Fehlermeldung „Pool overlaps“ beim Anlegen des Projekts.', 'Error “pool overlaps” when creating the project.'),
             t('Das interne Docker-Netz der ' + k('compose.yaml') + ' überschneidet sich mit deinem Heimnetz oder VPN. Ändere unter ' + k('networks') + ' Subnetz und Gateway' + (' und setze gleichzeitig unter ' + k('environment') + ' ' + k('BSA_TRUSTED_PROXIES') + ' auf die neue Gateway-Adresse' if pf == 'NASP' else '') + '. Nutzt du die Variante mit Proxy-Container, änderst du Subnetz, Adressbereich, Gateway, ' + k('BSA_TRUSTED_PROXIES') + ' und die feste Adresse des Proxys zusammen.',
               'The internal Docker network of ' + k('compose.yaml') + ' overlaps with your home network or VPN. Change subnet and gateway under ' + k('networks') + (' and ' + k('BSA_TRUSTED_PROXIES') + ' under ' + k('environment') + ' always together to the new gateway address' if pf == 'NASP' else '') + '. In the version with a proxy container change subnet, address range, gateway, ' + k('BSA_TRUSTED_PROXIES') + ' and the fixed address of the proxy together.')),
            (t('Meldung „not empty and is not a backsAIde data folder“.', 'Message “not empty and is not a backsAIde data folder”.'),
             t('Der Pfad für ' + k('daten') + ' zeigt auf einen fremden Ordner. backsAIde hat nichts verändert. Korrigiere den Pfad in der ' + k('compose.yaml') + '.',
               'The path for ' + k('daten') + ' points to a foreign folder. backsAIde changed nothing. Correct the path in ' + k('compose.yaml') + '.')),
            (t('Ich komme mit der NAS-Dateiverwaltung nicht in den Ordner „daten“.', 'I cannot open the folder “daten” with the NAS file manager.'),
             t('Das ist Absicht: Er gehört dem backsAIde-Benutzer 61000 und ist für andere gesperrt. Zum Sichern nutzt du die Sicherungsfunktion des NAS als Administrator.',
               'This is on purpose: it belongs to the backsAIde user 61000 and is locked for others. For backups use the backup function of the NAS as administrator.')),
        ]
        if pf == 'NASP':
            fragen.append((t('Ein Fremder sperrt mit falschen Schlüsseln alle aus.', 'A stranger locks everybody out with wrong keys.'),
                           t('Dann kommen die Adressen der Besucher nicht bei backsAIde an: Der Reverse-Proxy muss ' + k('X-Forwarded-For') + ' setzen und backsAIde über ' + k('127.0.0.1:8484') + ' erreichen (Kapitel 4). Läuft dein Reverse-Proxy selbst als Container, folge dem Abschnitt „Du hast schon einen Proxy im Container“ in Kapitel 4 und gib ihm die feste Adresse ' + k('172.29.85.2') + '.',
                             'Then the visitor addresses do not arrive: the reverse proxy must set ' + k('X-Forwarded-For') + ' and reach backsAIde through ' + k('127.0.0.1:8484') + ' (chapter 4). If your reverse proxy itself runs as a container, take the way “You already run a proxy in a container” in chapter 4 and give it the fixed address ' + k('172.29.85.2') + '.')))
        else:
            fragen.append((t('Meldung „not a valid domain name“.', 'Message “not a valid domain name”.'),
                           t('Bei ' + k('BSA_ACME_DOMAIN') + ' nur den Namen eintragen, ohne ' + k('https://') + ' und ohne Schrägstrich.', 'Enter only the name at ' + k('BSA_ACME_DOMAIN') + ', without ' + k('https://') + ' and without a slash.')))
            fragen.append((t('Meldung „BSA_ACME_DOMAIN is empty“.', 'Message “BSA_ACME_DOMAIN is empty”.'),
                           t('Du hast die Domain in der ' + k('compose.yaml') + ' noch nicht eingetragen. Ohne sie startet backsAIde absichtlich nicht, damit nichts unverschlüsselt ins Internet geht.',
                             'You have not entered the domain in ' + k('compose.yaml') + ' yet. Without it backsAIde deliberately does not start, so nothing goes to the internet unencrypted.')))
        s = p(t('Die häufigsten Probleme und was du tun kannst.', 'The most common problems and what you can do.'))
        s += M.faq(fragen)
        s += M.notausgang('NAS')
        s += h2(t('Hilfe bekommen', 'Getting help'))
        s += p(t('Schreibe an ' + k('info@backsaide.de') + '. Nenne deine Server-ID (Menü, Über backsAIde und Export), deine Plattform (' + PLATTFORMEN[pf]['titel'] + ', Hersteller und Modell des NAS), die Version und was du gemacht hast. Hilfreich sind die letzten Zeilen aus dem Protokoll des Containers. <b>Schicke niemals deinen Zugangsschlüssel, Reserveschlüssel oder Notfall-Codes</b>, auch nicht auf Nachfrage.',
                 'Write to ' + k('info@backsaide.de') + '. Give your server ID (menu, About backsAIde and export), your platform (' + PLATTFORMEN[pf]['titel'] + ', maker and model of the NAS), the version and what you did. The last lines of the container log help. <b>Never send your access key, reserve key or emergency codes</b>, not even when asked.'))
        return s

    def kapitel(pf):
        if NEU:
            return [
                (t('Einleitung', 'Introduction'), kap_einleitung(pf) + M.neu_830('NAS')),
                (t('Begriffe einfach erklärt', 'Terms explained simply'), kap_begriffe(pf)),
                (t('Vorbereitung', 'Preparation'), kap_vorbereitung(pf)),
                (t('Installation: ', 'Installation: ') + PLATTFORMEN[pf]['titel'], kap_installation(pf)),
                (t('HTTPS über den Reverse-Proxy', 'HTTPS through the reverse proxy') if pf == 'NASP' else t('Zertifikat und Router', 'Certificate and router'), kap_zugang(pf)),
                (t('Erste Anmeldung', 'First sign-in'), M.kap_erste_anmeldung('LX')),
            ] + M.benutzer_kapitel('NAS') + [
                (t('Datensicherung', 'Backup'), kap_sicherung(pf)),
                (t('Updates', 'Updates'), kap_update_neu(pf)),
                (t('backsAIde entfernen', 'Removing backsAIde'), kap_entfernen_neu(pf)),
                (t('Hilfe bei Problemen', 'Troubleshooting'), kap_hilfe_neu(pf)),
                (t('Rechtliches und Kontakt', 'Legal and contact'), kap_recht(pf)),
            ]
        return [
            (t('Einleitung', 'Introduction'), kap_einleitung(pf)),
            (t('Begriffe einfach erklärt', 'Terms explained simply'), kap_begriffe(pf)),
            (t('Vorbereitung', 'Preparation'), kap_vorbereitung(pf)),
            (t('Installation: ', 'Installation: ') + PLATTFORMEN[pf]['titel'], kap_installation(pf)),
            (t('HTTPS über den Reverse-Proxy', 'HTTPS through the reverse proxy') if pf == 'NASP' else t('Zertifikat und Router', 'Certificate and router'), kap_zugang(pf)),
            (t('Erste Anmeldung', 'First sign-in'), M.kap_erste_anmeldung('LX')),
            (t('Handy-App und iPhone', 'Phone app and iPhone'), M.kap_app('LX')),
            (t('Claude verbinden', 'Connecting Claude'), M.kap_claude('LX')),
            (t('Alle Funktionen', 'All features'), M.kap_funktionen('LX')),
            (t('Schlüssel, Geräte und Notfälle', 'Keys, devices and emergencies'), kap_schluessel(pf)),
            (t('Freie Software und Mitglieder', 'Free software and members'), M.kap_lizenz('LX')),
            (t('Datensicherung', 'Backup'), kap_sicherung(pf)),
            (t('Updates', 'Updates'), kap_update(pf)),
            (t('Hilfe bei Problemen', 'Troubleshooting'), kap_hilfe(pf)),
            (t('Rechtliches und Kontakt', 'Legal and contact'), kap_recht(pf)),
        ]

    class Modul:
        pass
    m = Modul()
    m.VERSION, m.STAND, m.COPYRIGHT = M.VERSION, M.STAND, M.COPYRIGHT
    m.PLATTFORMEN = PLATTFORMEN
    m.kapitel = kapitel
    return m
