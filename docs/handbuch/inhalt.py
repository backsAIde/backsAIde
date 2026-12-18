# -*- coding: utf-8 -*-
"""Inhalt des backsAIde-Handbuchs (Deutsch), Plattform-Teil.
Plattformen: PI (Raspberry Pi 4 über Windows-PC), LX (Linux-Server / Cloud), MAC (Mac als Server), MS (Windows-Server).
Diese Datei enthält die Kapitel rund um Installation und Betrieb (Einleitung, Begriffe, Vorbereitung, Installation,
Webserver, Heimnetz, Erste Anmeldung, Datensicherung, Updates, Entfernen, Hilfe, Rechtliches). Die Kapitel zur
Benutzung kommen aus kap_arbeiten.py (Arbeiten mit Notizen) und kap_team_claude.py (Team, Claude, E-Mail, Sicherheit);
kapitel(pf) setzt alles zusammen. Grundlage ist docs/ANLEITUNG.md und das, was die Installer wirklich tun.
inhalt_nas.py nutzt einige Kapitel und Bausteine von hier (Fassung LX) mit gezielten Ersetzungen."""

# The version comes from package.json, so the handbook never shows an old one.
import json as _json, os as _os
VERSION = _json.load(open(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', '..', 'package.json'), encoding='utf-8'))['version']
STAND = '08.12.2026'
COPYRIGHT = 'Copyright (C) 2026 Timo Kaepplinger, Hagenbach. Freie Software unter der AGPL-3.0-or-later.'

PLATTFORMEN = {
    'PI': {'titel': 'Raspberry Pi 4', 'paket': f'backsAIde-{VERSION}-PI', 'unter': 'Dein eigener Notizserver auf einem Raspberry Pi 4 zu Hause, eingerichtet mit einem Windows-PC'},
    'LX': {'titel': 'Linux-Server und Cloud', 'paket': f'backsAIde-{VERSION}-Lx', 'unter': 'Dein eigener Notizserver auf einem Linux-Server (Debian, Ubuntu), zu Hause oder bei einem Hoster in der Cloud'},
    'MAC': {'titel': 'Mac als Server', 'paket': f'backsAIde-{VERSION}-Mac', 'unter': 'Dein eigener Notizserver auf einem Mac (macOS 12 oder neuer)'},
    'MS': {'titel': 'Windows-Server', 'paket': f'backsAIde-{VERSION}-MS', 'unter': 'Dein eigener Notizserver auf Windows Server 2016 oder neuer (auch Windows 10 und 11)'},
}

# ---------------------------------------------------------------- kleine Bausteine
def p(t): return f'<p>{t}</p>'
def h2(t): return f'<h2>{t}</h2>'
def h3(t): return f'<h3>{t}</h3>'
def tipp(t): return f'<div class="box tipp"><b>Tipp:</b> {t}</div>'
def achtung(t): return f'<div class="box achtung"><b>Achtung:</b> {t}</div>'
def wichtig(t): return f'<div class="box wichtig"><b>Wichtig:</b> {t}</div>'
def merke(t): return f'<div class="box merke"><b>Merke:</b> {t}</div>'
def ul(*xs): return '<ul>' + ''.join(f'<li>{x}</li>' for x in xs) + '</ul>'
def schritte(*xs): return '<ol class="schritte">' + ''.join(f'<li>{x}</li>' for x in xs) + '</ol>'
def code(t): return f'<pre class="code">{esc(t)}</pre>'
def term(t, titel='Eingabe'): return f'<div class="term"><div class="term-kopf">{titel}</div><pre>{esc(t)}</pre></div>'
def k(t): return f'<code>{esc(t)}</code>'
def bild(datei, unterschrift, breite=100, handy=False):
    cls = 'bild handy' if handy else 'bild'
    return f'<figure class="{cls}" style="width:{breite}%"><img src="bilder/{datei}.png"><figcaption>{unterschrift}</figcaption></figure>'
def svg(inhalt, unterschrift, vb='0 0 800 300'):
    return f'<figure class="bild"><svg viewBox="{vb}" xmlns="http://www.w3.org/2000/svg" class="grafik">{inhalt}</svg><figcaption>{unterschrift}</figcaption></figure>'
def esc(t): return t.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
def checkliste(*xs): return '<ul class="check">' + ''.join(f'<li>{x}</li>' for x in xs) + '</ul>'
def faq(fragen): return '<dl class="faq">' + ''.join(f'<dt>{a}</dt><dd>{b}</dd>' for a, b in fragen) + '</dl>'

def kasten(x, y, w, h, text, farbe='#e8f0fe', rand='#3b6fd8', schrift=15, unter=None):
    s = f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{farbe}" stroke="{rand}" stroke-width="2"/>'
    zeilen = text.split('|')
    y0 = y + h / 2 - (len(zeilen) - 1) * (schrift * 0.6) + schrift * 0.35
    for i, z in enumerate(zeilen):
        s += f'<text x="{x + w / 2}" y="{y0 + i * schrift * 1.2}" text-anchor="middle" font-size="{schrift}" font-weight="{"700" if i == 0 else "400"}">{z}</text>'
    return s
def pfeil(x1, y1, x2, y2, text='', farbe='#555'):
    s = f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{farbe}" stroke-width="2.5" marker-end="url(#spitze)"/>'
    if text:
        s += f'<text x="{(x1 + x2) / 2}" y="{(y1 + y2) / 2 - 8}" text-anchor="middle" font-size="13" fill="#333">{text}</text>'
    return s
DEFS = '<defs><marker id="spitze" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#555"/></marker></defs>'

# Plattform-Angaben, die mehrere Kapitel brauchen (aus den Installern 8.2.2).
# IIS: server variables are locked in a site web.config (500.19), so they are allowed at server level; plus host
# header and a one-hour proxy timeout (the short ARR default breaks long-lived connections). Same text as install.ps1.
_APPCMD = r'%windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/'
IIS_APPCMD = '\n'.join(
    [_APPCMD + 'rewrite/allowedServerVariables /+"[name=\'' + v + '\']" /commit:apphost'
     for v in ('HTTP_X_FORWARDED_FOR', 'HTTP_X_FORWARDED_PROTO', 'HTTP_X_BACKSAIDE_PROXY')]
    + [_APPCMD + 'proxy /preserveHostHeader:"True" /timeout:"01:00:00" /commit:apphost'])
DATEN = {'PI': '/var/lib/backsaide2', 'LX': '/var/lib/backsaide2', 'MAC': '/usr/local/var/backsaide2', 'MS': 'C:\\ProgramData\\backsAIde2\\data'}
SICHERUNG = {'PI': '/var/backups/backsaide2', 'LX': '/var/backups/backsaide2', 'MAC': '/usr/local/var/backsaide2-sicherung', 'MS': 'C:\\ProgramData\\backsAIde2\\sicherung'}
PROTOKOLL = {'PI': 'sudo journalctl -u backsaide2 -n 50', 'LX': 'sudo journalctl -u backsaide2 -n 50',
             'MAC': 'sudo tail -n 50 /usr/local/var/log/backsaide2.log', 'MS': 'C:\\ProgramData\\backsAIde2\\logs\\backsaide2.log'}
SERVERBEFEHL = {
    'PI': 'sudo -u backsaide BSA_DATA=/var/lib/backsaide2 node /opt/backsaide2/backsaide-server.cjs ',
    'LX': 'sudo -u backsaide BSA_DATA=/var/lib/backsaide2 node /opt/backsaide2/backsaide-server.cjs ',
    'MAC': 'sudo -u _backsaide env BSA_DATA=/usr/local/var/backsaide2 /usr/local/backsaide-node/bin/node /usr/local/backsaide2/backsaide-server.cjs ',
    'MS': '$env:BSA_DATA = "C:\\ProgramData\\backsAIde2\\data"\n& "C:\\ProgramData\\backsAIde2\\node\\node.exe" "C:\\ProgramData\\backsAIde2\\program\\backsaide-server.cjs" ',
    'NAS': 'node /opt/backsaide/nas-start.cjs ',
}
WO_BEFEHL = {'PI': 'Am Pi (Terminal in der Remotedesktop-Sitzung)', 'LX': 'Auf dem Server', 'MAC': 'Im Terminal des Mac',
             'MS': 'In einer PowerShell als Administrator', 'NAS': 'Im Terminal des Containers'}

# ---------------------------------------------------------------- Grafiken
def grafik_ueberblick(pf):
    server = {'PI': 'Raspberry Pi 4|bei dir zu Hause', 'LX': 'Linux-Server|zu Hause oder Cloud', 'MAC': 'Mac|bei dir zu Hause', 'MS': 'Windows-Server|im Büro oder Cloud'}[pf]
    s = DEFS
    s += kasten(20, 20, 170, 60, 'Handy-App|Android')
    s += kasten(20, 120, 170, 60, 'Browser|PC, Tablet, iPhone')
    s += kasten(20, 220, 170, 60, 'Claude|Web, Desktop, Handy')
    s += kasten(300, 110, 150, 80, 'Internet|HTTPS, Port 443', '#fff7e0', '#d9a400')
    s += kasten(570, 100, 210, 100, server, '#e6f6ea', '#2e8b57')
    s += pfeil(190, 50, 300, 135) + pfeil(190, 150, 300, 150) + pfeil(190, 250, 300, 165)
    s += pfeil(450, 150, 570, 150, 'verschlüsselt')
    s += '<text x="675" y="230" text-anchor="middle" font-size="13" fill="#2e8b57">Notizen liegen nur hier,</text><text x="675" y="248" text-anchor="middle" font-size="13" fill="#2e8b57">verschlüsselt</text>'
    return svg(s, 'So hängt alles zusammen: Alle Geräte und Claude sprechen mit deinem eigenen Server. Die Notizen liegen nur dort.')

def grafik_router(pf):
    ziel = {'PI': 'Raspberry Pi (backsaide)', 'MAC': 'Mac (dein Mac-Name)', 'MS': 'Windows-Server', 'LX': 'Linux-Server'}[pf]
    ports = '443 und 80' if pf in ('MAC', 'MS', 'LX') else '443'
    s = '<rect x="10" y="10" width="780" height="280" rx="12" fill="#f4f6f9" stroke="#999"/>'
    s += '<text x="30" y="45" font-size="18" font-weight="700">Router: Portfreigaben (Beispiel, sieht je nach Router anders aus)</text>'
    s += '<rect x="30" y="65" width="740" height="44" fill="#dde4ee"/>'
    for i, t in enumerate(['Gerät', 'Anwendung', 'Protokoll', 'Port außen', 'Port am Gerät']):
        s += f'<text x="{45 + i * 148}" y="93" font-size="14" font-weight="700">{t}</text>'
    zeilen = [[ziel, 'backsAIde HTTPS', 'TCP', '443', '443']]
    if pf in ('MAC', 'MS', 'LX'):
        zeilen.append([ziel, 'backsAIde Zertifikat', 'TCP', '80', '80'])
    for r, z in enumerate(zeilen):
        y = 140 + r * 46
        s += f'<rect x="30" y="{y - 26}" width="740" height="40" fill="#fff" stroke="#ddd"/>'
        for i, t in enumerate(z):
            s += f'<text x="{45 + i * 148}" y="{y}" font-size="14">{t}</text>'
    s += f'<text x="30" y="270" font-size="14" fill="#a33">Nur diese {"Ports" if ports != "443" else "Port"} ({ports}) freigeben. Keine weiteren Ports, kein „Exposed Host“/DMZ.</text>'
    return svg(s, 'So sieht eine Portfreigabe aus (schematisch). Bei einer FRITZ!Box: Internet, Freigaben, Portfreigaben, „Gerät für Freigaben hinzufügen“.', '0 0 800 300')

def grafik_dns():
    s = '<rect x="10" y="10" width="780" height="200" rx="12" fill="#f4f6f9" stroke="#999"/>'
    s += '<text x="30" y="45" font-size="18" font-weight="700">DNS-Einstellungen deiner Domain (Beispiel beim Domain-Anbieter)</text>'
    s += '<rect x="30" y="65" width="740" height="40" fill="#dde4ee"/>'
    for i, t in enumerate(['Name / Host', 'Typ', 'Wert / Ziel', 'TTL']):
        s += f'<text x="{[45, 190, 290, 690][i]}" y="91" font-size="14" font-weight="700">{t}</text>'
    for r, z in enumerate([['notizen', 'A', '203.0.113.10 (IPv4 deines Servers)', '3600'], ['notizen', 'AAAA', '2001:db8::10 (IPv6, falls vorhanden)', '3600']]):
        y = 135 + r * 42
        s += f'<rect x="30" y="{y - 25}" width="740" height="38" fill="#fff" stroke="#ddd"/>'
        for i, t in enumerate(z):
            s += f'<text x="{[45, 190, 290, 690][i]}" y="{y}" font-size="14">{t}</text>'
    return svg(s, 'Ein A-Eintrag „notizen“ macht aus notizen.meine-firma.de die Adresse deines Servers. Die Zahlen sind nur Beispiele.', '0 0 800 220')

def grafik_proxy():
    s = DEFS
    s += kasten(20, 90, 160, 80, 'Besucher|Browser, App, Claude')
    s += kasten(270, 70, 220, 120, 'Dein Webserver|nginx, Apache, Caddy,|Traefik oder IIS|Port 443 mit Zertifikat', '#fff7e0', '#d9a400', 14)
    s += kasten(580, 80, 200, 100, 'backsAIde|nur intern|127.0.0.1:8484', '#e6f6ea', '#2e8b57')
    s += pfeil(180, 130, 270, 130, 'https://') + pfeil(490, 130, 580, 130, 'http intern')
    s += '<text x="400" y="225" text-anchor="middle" font-size="13" fill="#333">Der Webserver gibt Host, X-Forwarded-For und X-Forwarded-Proto weiter,</text>'
    s += '<text x="400" y="243" text-anchor="middle" font-size="13" fill="#333">reicht WebSocket durch und schickt das Geheimnis X-Backsaide-Proxy mit.</text>'
    return svg(s, 'Mit vorhandenem Webserver: Er nimmt HTTPS an und reicht an backsAIde weiter. backsAIde ist von außen nicht direkt erreichbar.', '0 0 800 260')

# ---------------------------------------------------------------- Kapitel
def kap_einleitung(pf):
    P = PLATTFORMEN[pf]
    s = merke('<b>backsAIde ist freie Software und kostet nichts.</b> Es gibt keine Testzeit, keine Lizenzcodes und keine Sperren. Browser, Handy-App und Claude laufen ohne Zeitgrenze und mit allen Funktionen. Das Programm sendet keine Telemetrie und keine Nutzungsdaten.')
    s += p('Dieses Handbuch führt dich Schritt für Schritt von der leeren Packung bis zum fertigen Notizserver, mit Handy-App, Browser und Claude. Du brauchst keine Vorkenntnisse. Lies jeden Schritt ganz, bevor du ihn ausführst, und hake ihn dann ab.')
    s += h2('Was ist backsAIde?')
    s += p('backsAIde ist dein eigener Notizspeicher. Alle Notizen liegen <b>verschlüsselt auf deinem eigenen Server</b>, nicht bei einer fremden Firma. Handy, Browser, PC und Claude (die KI von Anthropic) lesen und schreiben denselben Stand. Was du am Handy notierst, sieht Claude sofort, und was Claude für dich aufschreibt, steht sofort auf dem Handy. Dazu kommen auf Wunsch geteilte Tresore für Familie, Verein oder Firma, ein Chat, Aufgaben, deine eigenen E-Mail-Postfächer und das Agenten-Cockpit für Claude.')
    s += grafik_ueberblick(pf)
    s += h2('Was in diesem Handbuch steht')
    s += ul('Was du kaufen oder vorbereiten musst („Vorbereitung“, Kapitel 2)',
            f'Die Installation: {P["titel"]} (Kapitel 3), dazu der Betrieb hinter einem vorhandenen Webserver und der Betrieb nur im Heimnetz',
            'Die erste Anmeldung mit Zwei-Faktor-Schutz („Erste Anmeldung“)',
            'Die Arbeit mit Notizen: Oberfläche, Schreiben, Suchen, Import und Export, Handy-App',
            'Gemeinsam arbeiten, Claude verbinden, Agenten-Cockpit, E-Mail, Schlüssel und Sicherheit',
            'Datensicherung, Updates, Entfernen und Hilfe bei Problemen')
    s += h2('Freie Software, Personen und Geräte')
    s += ul('Ab Werk dürfen höchstens <b>10 Personen</b> ein Benutzerkonto auf deinem Server haben, du als Besitzer zählst mit. Ein Admin ändert die Zahl im Browser unter <b>Menü, Verwaltung, Reiter „Benutzer“</b> (1 bis 200). Senkst du die Zahl, wird niemand entfernt; es kommen nur keine neuen Personen dazu.',
            'Jedes Mitglied hat höchstens <b>30 Schlüssel</b> für Geräte und Claude-Verbindungen zusammen (der Reserveschlüssel zählt nicht mit, für Admins gilt diese Grenze nicht). Ist sie erreicht, sperrst du unter <b>Menü, Schlüssel</b> ein Gerät, das du nicht mehr brauchst.',
            'Version, Lizenz und den Link zum Quellcode findest du unter <b>Menü, „Über backsAIde und Export“</b>. Was du mit der Software tun darfst, steht im Kapitel „Rechtliches und Kontakt“.')
    s += h2('So liest du dieses Handbuch')
    s += ul('<b>Nummerierte Schritte</b> machst du der Reihe nach.', f'Text in {k("Schreibmaschinenschrift")} tippst du genau so ab (oder kopierst ihn).', 'Dunkle Kästen mit „Eingabe“ sind Befehle für ein Terminal-Fenster.', '<b>Gelbe Kästen</b> sind Tipps, <b>rote Kästen</b> Warnungen, die du ernst nehmen solltest.', 'Wörter wie <i>Domain</i>, <i>Port</i> oder <i>Zugangsschlüssel</i> erklärt das Kapitel 1 „Begriffe einfach erklärt“.', 'Namen wie ' + k('notizen.meine-firma.de') + ' oder ' + k('meinpi.ipv64.net') + ' sind Beispiele. Setze dort deine eigene Adresse ein.')
    return s

def kap_begriffe(pf):
    s = p('Ein paar Wörter tauchen immer wieder auf. Hier stehen sie einfach erklärt.')
    begriffe = [
        ('Server', 'Ein Computer, der rund um die Uhr läuft und deine Notizen bereitstellt. Bei dir: ' + {'PI': 'der Raspberry Pi 4.', 'LX': 'ein Linux-Computer, zu Hause oder gemietet in einem Rechenzentrum (Cloud).', 'MAC': 'ein Mac, der immer an ist.', 'MS': 'ein Windows-Computer, der immer an ist.'}[pf]),
        ('Domain / Adresse', 'Der Name, unter dem dein Server im Internet zu finden ist, zum Beispiel ' + k('notizen.meine-firma.de') + ' oder ' + k('meinpi.ipv64.net') + '. Die Domain zeigt auf die Internet-Adresse (IP) deines Servers.'),
        ('DynDNS', 'Zu Hause ändert sich die Internet-Adresse deines Anschlusses regelmäßig. Ein DynDNS-Dienst (zum Beispiel das kostenlose ipv64.net) sorgt dafür, dass deine Domain immer auf die aktuelle Adresse zeigt.'),
        ('Feste IP-Adresse', 'Manche Anschlüsse (vor allem Geschäftsanschlüsse) haben eine Internet-Adresse, die sich nie ändert. Dann brauchst du kein DynDNS: Ein einmaliger Eintrag bei deinem Domain-Anbieter reicht. Eine Domain brauchst du trotzdem, weil das HTTPS-Zertifikat und Claude einen Namen verlangen, keine nackte Zahl.'),
        ('Port', 'Eine „Tür“ in einem Computer. HTTPS benutzt die Tür 443. Für die Zertifikatsprüfung wird manchmal die Tür 80 gebraucht.'),
        ('Portfreigabe / Portweiterleitung', 'Eine Einstellung im Router zu Hause: Anfragen aus dem Internet an Tür 443 werden an deinen Server weitergeleitet. Ohne sie ist dein Server von außen nicht erreichbar.'),
        ('HTTPS und Zertifikat', 'HTTPS ist die verschlüsselte Verbindung (das Schloss im Browser). Dafür braucht der Server ein Zertifikat. backsAIde holt es kostenlos bei Let\'s Encrypt und erneuert es selbst.'),
        ('Einrichtungscode', 'Ein kurzer Code wie ' + k('ABCD-EFGH-JKMN') + ', den die Installation am Ende anzeigt. Du gibst ihn einmal im Browser ein und bekommst dafür deinen Zugangsschlüssel. Er gilt nur einmal.' + (' Beim Raspberry Pi brauchst du ihn meist nicht, weil der Installer den ersten Zugangsschlüssel schon am PC erzeugt.' if pf == 'PI' else '')),
        ('Zugangsschlüssel', 'Ein langes Passwort aus 43 Zeichen. Er ist zugleich der Schlüssel zu deinen verschlüsselten Notizen. <b>Geht er verloren, sind die Notizen nicht wiederherstellbar.</b> Auf dem Server liegt er nicht. Jedes Gerät bekommt seinen eigenen Schlüssel.'),
        ('Zwei-Faktor-Anmeldung (2FA)', 'Zusätzlich zum Schlüssel fragt backsAIde nach einem 6-stelligen Code aus einer Authenticator-App auf deinem Handy. Ein gestohlener Schlüssel allein reicht dann nicht. Für den Besitzer ist sie Pflicht.'),
        ('Authenticator-App', 'Eine kostenlose Handy-App, die alle 30 Sekunden einen neuen 6-stelligen Code zeigt, zum Beispiel Google Authenticator, Microsoft Authenticator, Aegis oder 2FAS.'),
        ('Koppelcode', 'Ein kurzer Code wie ' + k('ABCD-EFGH') + ', mit dem du ein neues Gerät verbindest, ohne den langen Schlüssel abzutippen. Gilt 10 Minuten und nur einmal.'),
        ('Reserveschlüssel', 'Ein Notfall-Schlüssel für den Fall, dass alle Geräte weg sind. Er zeigt keine Notizen, kann aber neue Geräte verbinden. Wie einen Tresorschlüssel aufbewahren.'),
        ('Konnektor / MCP', 'Die Verbindung zwischen Claude und deinem Server. MCP heißt das technische Verfahren dahinter. Die Adresse für Claude endet immer auf ' + k('/mcp') + '.'),
        ('Webserver / Reverse-Proxy', 'Ein Programm, das schon auf deinem Server läuft und Webseiten ausliefert, zum Beispiel nginx, Apache oder IIS. ' + ('Beim Raspberry Pi brauchst du keinen: backsAIde liefert seine Seiten selbst aus.' if pf == 'PI' else 'backsAIde kann auch dahinter laufen (Kapitel 4). Hast du keinen, brauchst du auch keinen.')),
        ('Mitglied', 'Eine Person mit eigenem Benutzerkonto auf deinem Server. Ab Werk sind höchstens 10 Personen möglich, du als Besitzer zählst mit.'),
        ('Terminal', {'PI': 'Ein Fenster, in das man Befehle tippt. Unter Windows heißt es „PowerShell“ oder „Terminal“. Für die Pi-Installation brauchst du es nicht.', 'LX': 'Ein Fenster, in das man Befehle tippt. Mit dem Server verbindest du dich über SSH (siehe Kapitel 3).', 'MAC': 'Das Programm „Terminal“ (Programme, Dienstprogramme, Terminal). Dort tippst du Befehle.', 'MS': 'Die „PowerShell“. Für die Installation brauchst du sie nur in Sonderfällen.'}[pf]),
    ]
    s += '<dl class="begriffe">' + ''.join(f'<dt>{a}</dt><dd>{b}</dd>' for a, b in begriffe) + '</dl>'
    return s

def feste_ip(pf):
    s = h2('Du hast schon eine feste IP-Adresse?')
    if pf == 'PI':
        s += p('Dann ändert sich die Adresse deines Anschlusses nie. Der Pi-Installer arbeitet für den Zugriff von unterwegs trotzdem mit einer Adresse bei ipv64.net, weil er darüber auch das HTTPS-Zertifikat einrichtet. Das schadet nicht: Der Pi meldet ipv64 einfach immer dieselbe Adresse. Lege die ipv64-Domain also ganz normal an.')
        s += p('Willst du lieber deine eigene Domain (zum Beispiel ' + k('notizen.meine-firma.de') + ') mit der festen IP benutzen, nimmst du statt des Pi-Installers einen Linux-Rechner mit dem Paket „Lx“. Auch ein Raspberry Pi mit normalem Raspberry Pi OS ist so ein Linux-Rechner.')
    else:
        s += p('Dann brauchst du <b>kein DynDNS</b>. So gehst du vor:')
        s += schritte('Frag deinen Anbieter nach deiner festen <b>IPv4-Adresse</b> (zum Beispiel ' + k('203.0.113.10') + '), falls du sie nicht kennst. Sie steht oft im Vertrag oder im Router unter „Internet“.', 'Melde dich bei deinem <b>Domain-Anbieter</b> an und lege einen <b>A-Eintrag</b> an: Name zum Beispiel ' + k('notizen') + ', Wert ist deine feste IP. Hast du auch eine feste IPv6-Adresse, zusätzlich einen <b>AAAA-Eintrag</b> auf den Server (bei IPv6 ist das die Adresse des Servers selbst, nicht die des Routers).', 'Prüfe nach einer Weile am PC mit ' + k('nslookup notizen.meine-firma.de') + ', ob die feste IP erscheint.', 'Die <b>Portfreigaben</b> im Router brauchst du trotzdem (Port 443 und 80 zum Server).')
        s += grafik_dns()
    s += achtung('Eine IP-Adresse ohne Domain reicht nicht: Das HTTPS-Zertifikat von Let\'s Encrypt und der Claude-Konnektor brauchen einen Namen. Eine Domain kostet bei vielen Anbietern nur wenige Euro im Jahr; eine kostenlose Subdomain bei ipv64.net geht auch und kann ebenso auf eine feste IP zeigen. Willst du gar keine Domain, betreibe backsAIde nur im Heimnetz (Kapitel 5).')
    return s


def kap_vorbereitung(pf):
    s = p('Lege dir diese Dinge bereit, bevor du anfängst. Hake ab, was du hast.')
    if pf == 'PI':
        s += h2('Das brauchst du')
        s += checkliste('<b>Raspberry Pi 4</b>, am besten mit 4 GB oder 8 GB Arbeitsspeicher. Der Installer ist <b>nur für den Pi 4</b> gebaut und geprüft, nicht für Pi 3, Pi 5, Zero oder Pi 400.', '<b>Original-Netzteil</b> für den Pi 4 (USB-C, 5,1 V, 3 A). Schwache Handy-Netzteile führen zu Abstürzen.', '<b>microSD-Karte</b> mit mindestens 16 GB, besser 32 bis 128 GB, möglichst schnell (Aufdruck „A1“ oder „A2“). Alternativ ein USB-Stick, der ist aber langsamer.', 'Ein <b>Gehäuse</b> mit Kühlkörper oder Lüfter.', 'Ein <b>Netzwerkkabel</b> vom Router zum Pi (empfohlen; WLAN geht auch).', 'Ein <b>Windows-PC</b> (Windows 10 oder 11) mit Kartenleser und Internet.', 'Ein Handy mit einer <b>Authenticator-App</b> (siehe Kapitel 1).', 'Nur für den Zugriff von unterwegs: Zugang zu deinem <b>Router</b> (zum Beispiel FRITZ!Box) für eine Portfreigabe und ein kostenloses Konto bei <b>ipv64.net</b> (unten).', 'Optional: ein zweiter <b>USB-Stick</b> für die tägliche Datensicherung (Kapitel „Datensicherung“).')
        s += h2('Nur zu Hause oder auch unterwegs?')
        s += p('Der Installer fragt dich als Erstes, wo du backsAIde nutzen willst:')
        s += ul('<b>1. Nur zu Hause</b> im eigenen WLAN (Standard, am einfachsten): kein Konto bei ipv64.net, keine Einstellung am Router. Unterwegs schreibt die Handy-App weiter und gleicht zu Hause ab. Claude geht dann nur am PC (Kapitel 5).', '<b>2. Auch unterwegs</b> und mit Claude auf dem Handy: Dafür brauchst du ein kostenloses ipv64-Konto und eine Portfreigabe im Router.')
        s += h2('Kostenlose Internet-Adresse bei ipv64.net anlegen (nur für „auch unterwegs“)')
        s += p('Damit du deinen Pi auch unterwegs erreichst, braucht er eine Adresse im Internet. Der Installer arbeitet dafür mit dem kostenlosen Dienst ipv64.net.')
        s += schritte('Öffne im Browser ' + k('https://ipv64.net') + ' und lege ein kostenloses Konto an (E-Mail und Passwort).', 'Lege eine <b>Domain</b> an, zum Beispiel ' + k('meinpi.ipv64.net') + '. Den Namen vor dem Punkt darfst du frei wählen, wenn er noch frei ist.', 'Suche in den Angaben zu dieser Domain den <b>Update-Token</b>. Er meldet später die Internet-Adresse deines Pi. Notiere ihn.', 'Suche in deinem Konto den <b>API-Key</b> (Konto-Einstellungen). Er legt nur die Prüfeinträge für das HTTPS-Zertifikat an. Notiere ihn. Achtung: Update-Token und API-Key sind <b>zwei verschiedene</b> Schlüssel.')
        s += achtung('Update-Token und API-Key sind Zugangsdaten. Gib sie nur in den backsAIde-Installer ein, nicht in E-Mails oder Chats.')
        s += feste_ip(pf)
    elif pf == 'LX':
        s += h2('Das brauchst du')
        s += checkliste('Einen <b>Linux-Server</b> mit <b>Debian 12 oder neuer</b> oder <b>Ubuntu 22.04 oder neuer</b>. Bei einem Hoster (zum Beispiel ein kleiner Cloud-Server mit 1 bis 2 GB Arbeitsspeicher) oder ein eigener Rechner zu Hause.', 'Zugang als normaler Benutzer mit <b>sudo</b>-Rechten (Administrator) über <b>SSH</b>. Dieser Benutzer verwaltet backsAIde später.', 'Eine <b>eigene Domain</b> oder Subdomain, zum Beispiel ' + k('notizen.meine-firma.de') + ', bei der du die DNS-Einträge ändern kannst. Ohne Domain läuft backsAIde nur im Heimnetz (Kapitel 5).', 'Bei einem Server zu Hause: Zugang zum <b>Router</b> für Portfreigaben (443 und 80).', 'Ein Handy mit einer <b>Authenticator-App</b>.', 'Das Paket ' + k(f'backsAIde-{VERSION}-Lx.tar.gz') + '.')
        s += h2('Cloud-Server mieten (falls du noch keinen hast)')
        s += p('Bei einem Hoster bestellst du einen „Cloud-Server“ oder „VPS“. Wähle als Betriebssystem <b>Ubuntu 24.04</b> oder <b>Debian 12</b>. Nach der Bestellung bekommst du die <b>IP-Adresse</b> des Servers und ein Passwort oder legst einen SSH-Schlüssel an. Ein Server im Rechenzentrum in Deutschland ist für den Datenschutz die einfachste Wahl.')
        s += h2('Domain auf den Server zeigen lassen')
        s += p('Melde dich beim Anbieter deiner Domain an und öffne die DNS-Einstellungen. Lege einen <b>A-Eintrag</b> für den Namen an, unter dem backsAIde laufen soll, mit der IP-Adresse deines Servers. Hat dein Server auch eine IPv6-Adresse, lege zusätzlich einen <b>AAAA-Eintrag</b> an.')
        s += grafik_dns()
        s += tipp('Es dauert manchmal bis zu einer Stunde, bis ein neuer DNS-Eintrag überall bekannt ist. Prüfen kannst du es am PC in der Eingabeaufforderung mit ' + k('nslookup notizen.meine-firma.de') + '. Es muss die IP deines Servers erscheinen.')
        s += h2('Server zu Hause mit fester IP-Adresse')
        s += p('Steht der Linux-Rechner bei dir zu Hause und hat dein Anschluss eine feste IP, gilt dasselbe wie bei einem Cloudserver: A-Eintrag auf deine feste IP, dazu die Portfreigaben im Router. Ohne feste IP brauchst du DynDNS (siehe Kapitel 1).')
    elif pf == 'MAC':
        s += h2('Das brauchst du')
        s += checkliste('Einen <b>Mac mit macOS 12 (Monterey) oder neuer</b>, Apple-Chip oder Intel, der dauerhaft eingeschaltet bleibt.', 'Ein <b>Benutzerkonto mit Administratorrechten</b> auf dem Mac.', 'Eine <b>Domain</b>, die auf deinen Anschluss zeigt. Zu Hause brauchst du dafür einen DynDNS-Dienst (zum Beispiel kostenlos bei ipv64.net, oder die Funktion „MyFRITZ!“ deiner FRITZ!Box). Hast du eine <b>feste IP-Adresse</b>, reicht ein A-Eintrag bei deinem Domain-Anbieter (siehe unten). Ohne Domain läuft backsAIde nur im Heimnetz (Kapitel 5).', 'Zugang zu deinem <b>Router</b> für die Portfreigaben <b>443 und 80</b>.', 'Ein Handy mit einer <b>Authenticator-App</b>.', 'Das Paket ' + k(f'backsAIde-{VERSION}-Mac.tar.gz') + '.')
        s += h2('Mac wach halten')
        s += p('backsAIde ist nur erreichbar, solange der Mac läuft. Öffne <b>Systemeinstellungen, Energie</b> (bei Notebooks: <b>Batterie, Optionen</b>) und schalte ein: <b>„Automatischen Ruhezustand bei ausgeschaltetem Display verhindern“</b> und <b>„Nach Stromausfall automatisch starten“</b>.')
        s += h2('Feste Adresse im Heimnetz')
        s += p('Damit die Portfreigabe immer den richtigen Rechner trifft, sollte der Mac im Heimnetz immer dieselbe Adresse bekommen. In der FRITZ!Box: Heimnetz, Netzwerk, beim Mac „Diesem Netzwerkgerät immer die gleiche IPv4-Adresse zuweisen“.')
        s += feste_ip(pf)
    else:
        s += h2('Das brauchst du')
        s += checkliste('Einen Rechner mit <b>Windows Server 2016 oder neuer</b> (oder Windows 10/11), der dauerhaft läuft.', 'Ein Konto mit <b>Administratorrechten</b>.', 'Eine <b>Domain</b>, die auf den Server zeigt (bei einem gemieteten Server oder einer festen IP-Adresse: DNS-A-Eintrag; zu Hause ohne feste IP: DynDNS). Ohne Domain läuft backsAIde nur im Heimnetz (Kapitel 5).', 'Ist der Server zu Hause oder im Büro: Zugang zum <b>Router</b> für die Portfreigaben <b>443 und 80</b>.', 'Ein Handy mit einer <b>Authenticator-App</b>.', 'Das Paket ' + k(f'backsAIde-{VERSION}-MS.zip') + '.')
        s += feste_ip(pf)
        s += h2('Energieoptionen')
        s += p('Bei Windows 10 und 11 geht der Rechner sonst in den Energiesparmodus. Stelle unter <b>Einstellungen, System, Energie</b> den Ruhezustand auf <b>„Nie“</b>. Windows Server schläft standardmäßig nicht.')
    if pf in ('LX', 'MAC', 'MS'):
        s += skill_installieren(pf)
    s += h2('Zeit einplanen')
    s += p({'PI': 'Am PC etwa 15 Minuten, danach richtet sich der Pi 30 bis 60 Minuten selbst ein. Plane insgesamt gut eine Stunde ein.', 'LX': 'Etwa 20 bis 30 Minuten, mit eigenem Webserver etwas mehr.', 'MAC': 'Etwa 20 bis 30 Minuten.', 'MS': 'Etwa 20 bis 30 Minuten, mit IIS etwas mehr.'}[pf])
    return s

# ---------------------------------------------------------------- Installation je Plattform
def einrichtungscode(pf, datei):
    """Gemeinsamer Abschluss der Installer für Linux, Mac und Windows: Einrichtungscode statt erstem Schlüssel."""
    s = p('Am Ende zeigt der Installer deinen <b>Einrichtungscode</b>, zum Beispiel ' + k('ABCD-EFGH-JKMN') + '. Damit holst du dir im Browser deinen Zugangsschlüssel (Kapitel „Erste Anmeldung“). Der Schlüssel wird nur an deinen Browser übertragen und nirgends auf dem Server gespeichert. Der Code gilt nur ein einziges Mal.')
    s += p('Startet der Server vor der Einrichtung neu oder meldet der Installer „Der Server ist noch nicht bereit“, gilt ein neuer Code. Du findest ihn hier: ' + datei + '.')
    s += tipp('Richte backsAIde gleich nach der Installation mit dem Code ein. Solange das nicht geschehen ist, könnte jeder, der den Code kennt und die Adresse aufruft, den Server für sich einrichten.')
    return s

def kap_installation_pi():
    s = p('Die Installation läuft fast von allein. Ein Programm auf deinem Windows-PC beschreibt die Speicherkarte und erzeugt dabei deinen ersten Zugangsschlüssel, danach richtet sich der Pi selbst ein.')
    s += h2('Schritt 1: Installer starten')
    s += schritte('Kopiere den Ordner ' + k(f'backsAIde-{VERSION}-PI') + ' auf deinen PC, zum Beispiel auf den Desktop.', 'Doppelklicke auf ' + k('BacksAIde-Installer.cmd') + '.', 'Windows zeigt eventuell „Der Computer wurde durch Windows geschützt“. Klicke auf <b>„Weitere Informationen“</b> und dann auf <b>„Trotzdem ausführen“</b>.', 'Windows fragt nach Administratorrechten („Möchten Sie zulassen, dass…“). Klicke auf <b>„Ja“</b>. Die Rechte braucht der Installer zum Beschreiben der Speicherkarte.')
    s += h2('Schritt 2: Hinweise lesen und zustimmen')
    s += schritte('Lies die Hinweise im Fenster: welche Programme der Pi lädt, welche Daten an wen gehen, und die Lizenz.', 'Tippe ' + k('JA') + ' und drücke Enter, wenn du mit den Datenflüssen einverstanden bist.', 'Bestätige mit ' + k('JA') + ', dass du einen <b>Raspberry Pi 4</b> hast.')
    s += h2('Schritt 3: Nur zu Hause oder auch unterwegs')
    s += schritte('Wähle ' + k('1') + ' für <b>nur zu Hause</b> (Enter genügt) oder ' + k('2') + ' für <b>auch unterwegs</b> (siehe Kapitel 2).', 'Nur bei ' + k('2') + ': Gib deine Adresse ein, zum Beispiel ' + k('meinpi.ipv64.net') + ', dann den <b>Update-Token</b> der Domain und den <b>API-Key</b> deines ipv64-Kontos. Die Eingaben bleiben unsichtbar, das ist Absicht. Der Installer prüft den API-Key sofort und meldet „API-Key ist gültig“.')
    s += h2('Schritt 4: Zusatzprogramme (alle freiwillig)')
    s += ul('<b>„Claude Desktop zusätzlich installieren?“</b> Für backsAIde brauchst du das nicht. Tippe ' + k('n') + ', außer du willst am Pi selbst mit Claude Desktop arbeiten. Claude Code im Terminal ist immer dabei; anmelden musst du dich dort selbst.', '<b>„Homematic-Zentrale (debmatic) mitinstallieren?“</b> Nur sinnvoll, wenn auf dem Pi das Funkmodul HM-MOD-RPI-PCB steckt. Sonst ' + k('n') + '.', '<b>„WireGuard-VPN für den Zugang von unterwegs einrichten?“</b> Nur wenn du von unterwegs ins Heimnetz willst; dann am Router zusätzlich UDP 51820 auf den Pi freigeben. Sonst ' + k('n') + '.')
    s += h2('Schritt 5: Passwort für die Wartung des Pi')
    s += p('Du legst ein eigenes Passwort für den Pi fest. Es ist nur für Wartungsarbeiten per Remotedesktop gedacht (Benutzer ' + k('claude') + '), nicht für backsAIde. Regeln: 12 bis 64 Zeichen, Groß- und Kleinbuchstaben, eine Ziffer und ein Sonderzeichen. Erlaubte Sonderzeichen: ' + k('! @ # $ % & * _ + = . ? -') + '. Keine Umlaute, keine Leerzeichen, kein Zeichen dreimal hintereinander. Du gibst es zweimal ein.')
    s += h2('Schritt 6: Raspberry Pi OS laden und Speicherkarte wählen')
    s += schritte('Fehlt auf deinem PC der <b>Raspberry Pi Imager</b>, lädt und installiert der Installer ihn. Fragt Windows, ob Gerätesoftware von Raspberry Pi Ltd installiert werden soll, klicke auf <b>„Installieren“</b>.', 'Der Installer lädt und prüft die Programmdateien dieser Version (sie kommen mit auf die Karte) und Raspberry Pi OS. Das dauert ein paar Minuten.', 'Stecke die <b>Speicherkarte</b> in den Kartenleser, wenn der Installer dich dazu auffordert, und drücke Enter.', 'Der Installer zeigt eine Liste der Laufwerke mit Nummer, Name und Größe. Tippe die <b>Nummer der Speicherkarte</b> ein.', 'Prüfe Name und Größe noch einmal genau. <b>Alle Daten auf diesem Laufwerk werden gelöscht.</b> Tippe ' + k('JA') + '.', 'Netzwerk: Nimmst du ein Kabel, lass den WLAN-Namen leer und drücke Enter. Sonst WLAN-Name und WLAN-Passwort eingeben.')
    s += achtung('Wähle niemals deine eigene Festplatte. Ist das Ziel größer als 128 GB, fragt der Installer zur Sicherheit ein zweites Mal.')
    s += h2('Schritt 7: Dein Zugangsschlüssel (sehr wichtig)')
    s += p('Jetzt zeigt der Installer <b>einmal</b> deine Adresse und deinen <b>Zugangsschlüssel</b> an. Er wurde gerade auf deinem PC erzeugt und geht an niemanden.')
    s += term('DEIN ZUGANGSSCHLÜSSEL (wird nur jetzt angezeigt)\n\n   Adresse:    https://meinpi.ipv64.net   (nur zu Hause: https://backsaide.local)\n   Schlüssel:  (43 Zeichen)', 'Beispiel')
    s += schritte('<b>Schreibe den Schlüssel sofort auf Papier</b> oder lege ihn in deinen Passwortmanager. Achte auf Groß- und Kleinschreibung.', 'Der Installer bietet an, alle Zugangsdaten in eine Datei zu schreiben (Enter = Desktop, ' + k('-') + ' = keine Datei). Diese Datei <b>nicht</b> in einen Cloud-Ordner (OneDrive, Google Drive, Dropbox) legen.', 'Zur Kontrolle tippst du die <b>letzten 3 Zeichen</b> des Schlüssels ein. Erst dann schreibt der Installer die Karte.')
    s += achtung('Der Zugangsschlüssel ist zugleich der Schlüssel zu deinen Notizen. Ohne ihn kommt niemand an die Notizen, auch nicht der Hersteller. Geht er verloren und hast du keinen Reserveschlüssel, sind die Notizen <b>endgültig weg</b>. Bis zum ersten Start liegt er auf der Speicherkarte; der Pi löscht ihn dann.')
    s += h2('Schritt 8: Speicherkarte beschreiben')
    s += schritte('Das Schreiben dauert 5 bis 10 Minuten, danach prüft der Installer die Karte und legt die Programmdateien dazu.', 'Fragt Windows zwischendurch, ob ein Datenträger <b>formatiert</b> werden soll: <b>immer „Abbrechen“</b> klicken.', 'Am Ende steht „Fertig!“ mit den nächsten Schritten.')
    s += tipp('Bricht der Installer ab, weil er die Karte nach dem Schreiben nicht wiederfindet: Karte kurz herausziehen, wieder einstecken und den Installer neu starten. Er schreibt die Karte dann neu und zeigt einen <b>neuen</b> Schlüssel; der bisher notierte gilt nicht mehr.')
    s += h2('Schritt 9: Pi starten und warten')
    s += schritte('Stecke die Karte in den ausgeschalteten Pi.', 'Netzwerkkabel anstecken (falls kein WLAN), dann den Strom.', '<b>30 bis 60 Minuten warten.</b> Der Pi lädt Programme (darunter Node.js 22), richtet backsAIde, die Adresse und das Zertifikat ein und startet am Ende neu. <b>Nicht ausschalten.</b>')
    s += h2('Schritt 10: Portfreigabe im Router (nur „auch unterwegs“)')
    s += p('Damit du backsAIde von außen erreichst, richtest du im Router eine Freigabe für <b>Port 443 (TCP)</b> zum Pi ein. Der Pi heißt im Heimnetz meist <b>backsaide</b>. Bei „nur zu Hause“ lässt du den Router, wie er ist.')
    s += grafik_router('PI')
    s += schritte('Router-Oberfläche öffnen (FRITZ!Box: ' + k('http://fritz.box') + ').', 'Internet, Freigaben, Portfreigaben, „Gerät für Freigaben hinzufügen“, den Pi wählen.', 'Neue Freigabe: Portfreigabe, Protokoll TCP, Port an Gerät 443 bis 443, Port extern gewünscht 443.', 'Speichern.')
    s += tipp('Bei IPv6-Anschlüssen (zum Beispiel manche Glasfaser- oder Kabelanschlüsse) gibt es keine klassische IPv4-Freigabe. Dann in der FRITZ!Box bei der Freigabe zusätzlich „IPv6“ aktivieren. Nutzt dein Anbieter „DS-Lite“ (das siehst du in der FRITZ!Box unter Internet, Online-Monitor), hast du keine eigene IPv4-Adresse; dann hilft meist nur eine eigene IPv4-Adresse oder „echtes Dual-Stack“ vom Anbieter. Willst du keinen Port öffnen, betreibe backsAIde nur im Heimnetz (Kapitel 5).')
    s += h2('Schritt 11: Öffnen')
    s += p('Öffne am PC im Browser deine Adresse: ' + k('https://meinpi.ipv64.net') + ' oder, bei „nur zu Hause“, ' + k('https://backsaide.local') + '. Bei „nur zu Hause“ warnt der Browser einmal, weil der Pi sein Zertifikat selbst ausstellt (Kapitel 5 zeigt, wie du weiterklickst). Klappt der Name nicht, nimm die IP-Adresse des Pi aus der Geräteliste deines Routers, zum Beispiel ' + k('https://192.168.178.20') + '. Weiter geht es mit dem Kapitel „Erste Anmeldung“.')
    s += h2('Wartung am Pi (nur bei Bedarf)')
    s += p('Für backsAIde brauchst du keinen Zugriff auf den Pi. Willst du trotzdem etwas am Pi tun: Am Windows-PC „Remotedesktopverbindung“ öffnen, Computer ' + k('backsaide.local') + ', Benutzer ' + k('claude') + ' und das Passwort aus Schritt 5. Remotedesktop ist nur aus deinem Heimnetz erreichbar, nicht aus dem Internet. Das Protokoll der Einrichtung steht in ' + k('/var/log/backsaide-firstboot.log') + '.')
    return s

def kap_installation_lx():
    s = p('Der Installer richtet alles ein: Node.js, backsAIde als Dienst mit Signaturprüfung, HTTPS-Zertifikat und Firewall. Er erkennt, ob auf dem Server schon ein Webserver läuft.')
    s += wichtig('Steht der Server zu Hause hinter einem Router: Richte zuerst die Portfreigaben 443 und 80 ein (siehe Abschnitt „Server zu Hause statt in der Cloud“ am Ende dieses Kapitels).')
    s += h2('Schritt 1: Mit dem Server verbinden (SSH)')
    s += p('Am Windows-PC öffnest du die <b>PowerShell</b> (Start, „PowerShell“ eintippen). Am Mac öffnest du das <b>Terminal</b>. Dann verbindest du dich mit deinem Server. Ersetze die Beispielwerte durch deine eigenen:')
    s += term('ssh benutzer@203.0.113.10')
    s += p('Beim ersten Mal fragt SSH, ob du dem Server vertraust. Tippe ' + k('yes') + '. Dann das Passwort eingeben (die Eingabe bleibt unsichtbar).')
    s += h2('Schritt 2: Paket auf den Server kopieren')
    s += p('Öffne ein <b>zweites</b> PowerShell- oder Terminal-Fenster auf deinem PC (nicht auf dem Server!) im Ordner, in dem das Paket liegt, und kopiere es:')
    s += term(f'scp backsAIde-{VERSION}-Lx.tar.gz benutzer@203.0.113.10:~/', 'Eingabe auf deinem PC')
    s += h2('Schritt 3: Entpacken und Installer starten')
    s += p('Zurück im Fenster mit der Server-Verbindung:')
    s += term(f'tar -xzf backsAIde-{VERSION}-Lx.tar.gz\ncd backsAIde-{VERSION}-Lx\nsudo bash install.sh', 'Eingabe auf dem Server')
    s += p(k('sudo') + ' fragt nach dem Passwort deines Benutzers. Bist du direkt als ' + k('root') + ' angemeldet, fragt der Installer nach dem normalen Linux-Benutzer, der backsAIde verwaltet.')
    s += h2('Schritt 4: Fragen des Installers')
    s += schritte('<b>Domain:</b> Gib den Namen ein, den du im DNS eingetragen hast, zum Beispiel ' + k('notizen.meine-firma.de') + '. Drückst du nur Enter, läuft backsAIde nur im Heimnetz (Kapitel 5).',
                  '<b>Webserver:</b> Der Installer prüft, ob Port 80 oder 443 belegt ist. Sind beide frei, fragt er „Soll backsAIde trotzdem hinter einem Webserver laufen, den du selbst betreibst?“. Hast du keinen anderen Webserver, tippe ' + k('n') + '. Dann antwortet backsAIde selbst auf 443, das ist der einfachste Weg. Ist nur Port 80 belegt (etwa von der Homematic-Oberfläche) und 443 frei, bietet er an, backsAIde trotzdem direkt auf 443 einzurichten; tippe ' + k('j') + '. Das Zertifikat kommt dann über einen DNS-Eintrag, und Port 80 bleibt beim anderen Programm.',
                  'Ist ein Webserver da (zum Beispiel für deine Webseite), wählst du ihn aus: 1 nginx, 2 Apache, 3 Caddy, 4 Traefik, 5 anderer, 6 weiß nicht. Dann geht es in Kapitel 4 weiter. Wählst du nginx, Apache oder Caddy und ist er gar nicht installiert, bietet der Installer an, backsAIde ohne Webserver einzurichten (empfohlen) oder, nur bei nginx, nginx gleich mit zu installieren und einzurichten.',
                  '<b>Zertifikat (nur ohne Webserver):</b> Der Installer fragt, wie Let\'s Encrypt prüft, dass die Domain dir gehört. ' + k('1') + ' = über Port 80 (Standard). ' + k('2') + ' = über einen DNS-Eintrag, dann bleibt Port 80 zu; dafür gibst du den API-Schlüssel deines DNS-Anbieters ein (ipv64.net, DuckDNS, Cloudflare oder deSEC). Er wird beim Tippen nicht angezeigt und liegt danach nur für root lesbar auf dem Server.',
                  '<b>Node.js:</b> Fehlt Node.js 22.13 oder neuer (Debian 12 bringt nur Version 18 mit), installiert der Installer Node.js 22 von nodejs.org nach ' + k('/opt/nodejs') + ' und prüft die Prüfsumme. Du musst nichts tun.',
                  'Er prüft die <b>digitale Signatur</b> des Programms (sie liegt dem Paket bei) und richtet den Dienst ' + k('backsaide2') + ' ein. Vor jedem Start prüft ein eigenes Startprogramm die Signatur noch einmal.')
    s += tipp('Antwortet unter deiner Domain schon ein anderer backsAIde-Server (zum Beispiel dein Pi), warnt der Installer: Stellst du Domain oder Router um, ist der andere von außen nicht mehr erreichbar. Für einen zweiten Server nimmst du eine eigene Subdomain.')
    s += h2('Schritt 5: Zertifikat und Firewall (nur ohne eigenen Webserver)')
    s += p('Der Installer holt das HTTPS-Zertifikat bei Let\'s Encrypt. Bei der Prüfung über Port 80 muss <b>Port 80</b> aus dem Internet erreichbar sein, auch später bei jeder Erneuerung (alle 60 bis 90 Tage, automatisch). Ist die Firewall ' + k('ufw') + ' aktiv, öffnet er die nötigen Ports selbst. Bei einem Hoster mit eigener Firewall (im Kundenmenü) musst du dort 80 und 443 freigeben.')
    s += h2('Schritt 6: Prüfung und Einrichtungscode')
    s += p('Am Ende prüft der Installer, ob backsAIde über die Domain antwortet und ob die Anmeldung für Claude die richtige Adresse zeigt. Dann stehen da die Adresse, die Adresse für Claude (' + k('https://notizen.meine-firma.de/mcp') + ') und dein Einrichtungscode.')
    s += einrichtungscode('LX', k('sudo cat /var/lib/backsaide2/einrichtungscode.txt'))
    s += h2('Server zu Hause statt in der Cloud')
    s += p('Steht der Linux-Rechner bei dir zu Hause, brauchst du eine DynDNS-Adresse, weil sich die Adresse deines Anschlusses ändert, und eine Portfreigabe im Router (443 und 80, wenn backsAIde selbst das Zertifikat über Port 80 holt). <b>Richte die Portfreigabe ein, bevor du den Installer startest</b>, sonst bricht er beim Zertifikat ab. Danach startest du ihn einfach noch einmal; er übernimmt alles, was schon da ist.')
    s += grafik_router('LX')
    s += h2('Nützliche Befehle')
    s += term('sudo systemctl status backsaide2      # läuft der Dienst?\nsudo systemctl restart backsaide2     # neu starten\nsudo journalctl -u backsaide2 -n 50   # die letzten 50 Meldungen', 'Für später')
    return s

def kap_installation_mac():
    s = p('Der Installer richtet backsAIde als Hintergrunddienst ein, der mit dem Mac startet, auch ohne dass jemand angemeldet ist.')
    s += h2('Schritt 0: Zuerst die Portfreigaben im Router')
    s += p('Richte <b>vor</b> dem Installer im Router die Freigaben für <b>Port 443 und Port 80</b> (TCP) zum Mac ein (Bild und Anleitung in Schritt 4). Sonst kann backsAIde sein Zertifikat nicht holen und ist erst später erreichbar. Willst du nur im Heimnetz arbeiten, brauchst du keine Freigabe (Kapitel 5).')
    s += h2('Schritt 1: Paket auspacken')
    s += schritte('Lege ' + k(f'backsAIde-{VERSION}-Mac.tar.gz') + ' in deinen Ordner „Downloads“.', 'Öffne das <b>Terminal</b> (Finder, Programme, Dienstprogramme, Terminal).', 'Tippe diese Befehle, jeweils mit Enter:')
    s += term(f'cd ~/Downloads\ntar -xzf backsAIde-{VERSION}-Mac.tar.gz\ncd backsAIde-{VERSION}-Mac')
    s += h2('Schritt 2: Installer starten')
    s += term('sudo bash install.sh')
    s += p(k('sudo') + ' fragt nach dem Passwort deines Mac-Benutzers. Beim Tippen erscheinen keine Zeichen, das ist normal.')
    s += h2('Schritt 3: Fragen des Installers')
    s += schritte('<b>Domain:</b> deine Adresse, zum Beispiel ' + k('notizen.meine-firma.de') + ' oder ' + k('meinmac.ipv64.net') + '. Nur Enter heißt: nur Heimnetz (Kapitel 5).', '<b>Webserver:</b> Sind Port 80 und 443 frei, fragt der Installer, ob backsAIde trotzdem hinter einem eigenen Webserver laufen soll. Tippe ' + k('n') + ', dann antwortet backsAIde selbst auf 443. Läuft auf dem Mac schon ein Webserver (zum Beispiel nginx über Homebrew), wählst du ihn aus und liest Kapitel 4.', '<b>Let\'s Encrypt:</b> backsAIde holt sein Zertifikat selbst. Damit stimmst du den Nutzungsbedingungen von Let\'s Encrypt zu (der Link wird angezeigt).', '<b>E-Mail:</b> freiwillig. Let\'s Encrypt schickt dorthin nur wichtige Hinweise. Leer lassen geht.', '<b>Node.js:</b> Der Installer legt sich ein eigenes Node.js 22 unter ' + k('/usr/local/backsaide-node') + ' an und prüft die Prüfsumme. Ein vorhandenes Node.js (zum Beispiel von Homebrew) bleibt unberührt.', 'Er prüft die digitale Signatur des Programms, legt den versteckten Benutzer ' + k('_backsaide') + ' an und startet den Dienst.')
    s += h2('Schritt 4: So sieht die Portfreigabe aus')
    s += p('Die Freigaben für <b>Port 443 und Port 80</b> (TCP) zum Mac (aus Schritt 0). Port 80 braucht Let\'s Encrypt für die Prüfung, auch bei jeder Erneuerung.')
    s += grafik_router('MAC')
    s += h2('Schritt 5: Firewall des Mac')
    s += p('Ist die macOS-Firewall eingeschaltet (Systemeinstellungen, Netzwerk, Firewall), erlaubt der Installer dem backsAIde-eigenen Node.js selbst, Verbindungen anzunehmen. Fragt macOS trotzdem „Soll node eingehende Netzwerkverbindungen akzeptieren?“, klicke auf <b>„Erlauben“</b>.')
    s += h2('Schritt 6: Prüfung und Einrichtungscode')
    s += p('Der Installer fragt am Ende, ob er über die Domain prüfen soll. Drücke Enter. Er meldet „backsAIde antwortet unter https://…“, sobald alles stimmt. Das erste Zertifikat dauert meist unter einer Minute.')
    s += einrichtungscode('MAC', k('sudo cat /usr/local/var/backsaide2/einrichtungscode.txt'))
    s += h2('Nützliche Befehle')
    s += term('sudo launchctl kickstart -k system/de.backsaide.server   # neu starten\nsudo tail -n 50 /usr/local/var/log/backsaide2.log       # Meldungen ansehen', 'Für später')
    return s

def kap_installation_ms():
    s = p('Der Installer richtet backsAIde als <b>Windows-Dienst</b> „backsAIde“ ein. Er läuft unter einem eigenen, unsichtbaren Dienstkonto ' + k('NT SERVICE\\backsAIde') + ' ohne Passwort, das nur backsAIde benutzt, startet mit Windows (auch ohne Anmeldung) und nach einem Absturz neu.')
    s += h2('Schritt 0: Zuerst die Portfreigaben')
    s += p('Richte <b>vor</b> dem Installer die Freigaben für <b>Port 443 und Port 80</b> (TCP) zum Server ein (im Router oder in der Firewall des Hosters, siehe Schritt 4). Sonst kann backsAIde sein Zertifikat nicht holen und ist erst später erreichbar. Willst du nur im Heimnetz arbeiten, brauchst du keine Freigabe (Kapitel 5).')
    s += h2('Schritt 1: Paket entpacken')
    s += schritte('Klicke mit der rechten Maustaste auf ' + k(f'backsAIde-{VERSION}-MS.zip') + ' und wähle <b>„Alle extrahieren…“</b>.', 'Öffne den entpackten Ordner ' + k(f'backsAIde-{VERSION}-MS') + '.')
    s += h2('Schritt 2: Installer starten')
    s += schritte('Doppelklicke auf ' + k('BacksAIde-Server-Installer.cmd') + '.', 'Windows fragt nach Administratorrechten. Klicke auf <b>„Ja“</b>.', 'Ein Fenster öffnet sich und führt dich durch die Fragen.')
    s += h2('Schritt 3: Fragen des Installers')
    s += schritte('<b>Domain:</b> deine Adresse, zum Beispiel ' + k('notizen.meine-firma.de') + '. Nur Enter heißt: nur Heimnetz (Kapitel 5).', '<b>Webserver:</b> Der Installer prüft Port 80 und 443. Steht dort „http.sys (IIS oder ein anderer Windows-Webdienst)“, läuft meist der Microsoft-Webserver IIS. Dann wählst du ihn aus (1 IIS, 2 nginx, 3 Apache, 4 Caddy, 5 anderer, 6 weiß nicht) und liest Kapitel 4. Sind die Ports frei, fragt er, ob backsAIde trotzdem hinter einem eigenen Webserver laufen soll: ' + k('n') + ' tippen, dann antwortet backsAIde selbst.', '<b>Let\'s Encrypt:</b> backsAIde holt sein Zertifikat selbst. Damit stimmst du den Nutzungsbedingungen zu.', '<b>E-Mail:</b> freiwillig, für Hinweise von Let\'s Encrypt.', '<b>Node.js:</b> Fehlt Node.js 22.13 oder neuer, legt der Installer ein eigenes Node.js 22 unter ' + k('C:\\ProgramData\\backsAIde2\\node') + ' an und prüft die Prüfsumme.', 'Er prüft die digitale Signatur, kompiliert das kleine Dienstprogramm aus dem mitgelieferten Quelltext (mit dem C#-Compiler, der zu Windows gehört), schützt den Ordner (nur SYSTEM, Administratoren und der Dienst haben Zugriff) und richtet den Dienst „backsAIde“ ein.', '<b>Firewall:</b> Ohne eigenen Webserver legt er die Regeln „backsAIde HTTPS“ (443) und „backsAIde HTTP (Zertifikat)“ (80) an.')
    s += h2('Schritt 4: So sehen die Portfreigaben aus')
    s += p('Steht der Server zu Hause oder im Büro hinter einem Router: Freigaben für <b>443 und 80</b> (TCP) zum Server. Bei einem gemieteten Server: im Kundenmenü des Hosters die Ports 80 und 443 freigeben, falls er eine eigene Firewall hat.')
    s += grafik_router('MS')
    s += h2('Schritt 5: Prüfung und Einrichtungscode')
    s += p('Drücke am Ende Enter für die Prüfung über die Domain. „backsAIde antwortet unter https://…“ heißt: alles richtig.')
    s += einrichtungscode('MS', 'in der Datei ' + k('C:\\ProgramData\\backsAIde2\\data\\einrichtungscode.txt') + ' (nur mit Administratorrechten lesbar)')
    s += h2('Wo ist was?')
    s += ul(k('C:\\ProgramData\\backsAIde2\\data') + ': deine verschlüsselten Daten', k('C:\\ProgramData\\backsAIde2\\sicherung') + ': die tägliche Sicherung', k('C:\\ProgramData\\backsAIde2\\logs') + ': Protokolle (' + k('backsaide2.log') + ' und ' + k('backsaide2.log.err') + ')', '<b>Dienste</b> (Start, ' + k('services.msc') + '): Dienst „backsAIde“. Dort beendest und startest du ihn.', '<b>Entfernen:</b> siehe Kapitel „backsAIde entfernen“.')
    return s

def kap_webserver(pf):
    s = p('Dieses Kapitel brauchst du nur, wenn auf dem Server schon ein anderer Webserver läuft, zum Beispiel für deine Webseite. Sonst überspringe es.')
    s += grafik_proxy()
    s += p('Der Installer stellt backsAIde dann so ein, dass es nur intern unter ' + k('http://127.0.0.1:8484') + ' lauscht. Dein Webserver nimmt die Besucher an und reicht sie weiter. Der Installer zeigt dir einen <b>fertig ausgefüllten Eintrag</b> für deinen Webserver an, mit deiner Domain und dem Geheimnis. An einem Webserver, den du schon betreibst, ändert er nie etwas. Den Eintrag machst du selbst, so wie hier beschrieben. Die Beispiele unten zeigen den Aufbau; nimm im Zweifel den Eintrag aus dem Installer.')
    s += wichtig('Der Webserver muss <b>Host</b> (den echten Namen), <b>X-Forwarded-For</b> (die Adresse des Besuchers) und <b>X-Forwarded-Proto: https</b> weitergeben, Antworten <b>nicht puffern</b> (sonst funktioniert die Live-Aktualisierung nicht), <b>WebSocket</b> durchreichen (Header Upgrade und Connection; sonst öffnen Notizen nur langsam und das Agenten-Cockpit gar nicht), ein Zeitlimit von mindestens einer Stunde haben, Uploads bis <b>310 MB</b> erlauben und das <b>Geheimnis</b> mitschicken (nächster Abschnitt).')
    s += h2('Das Geheimnis zwischen Webserver und backsAIde (seit 8.2)')
    s += p('Hinter einem Webserver sieht backsAIde jede Anfrage so, als käme sie vom eigenen Rechner. Die echte Adresse des Besuchers erfährt es nur aus dem Header ' + k('X-Forwarded-For') + '. Diese Adresse braucht backsAIde, damit es bei falschen Schlüsseln nur den Fremden bremst und nicht alle. Früher hätte jedes andere Programm auf demselben Rechner diesen Header fälschen können.')
    s += p('Deshalb legt der Installer ein zufälliges <b>Geheimnis</b> an. Dein Webserver schickt es bei jeder Anfrage im Header ' + k('X-Backsaide-Proxy') + ' mit. Nur bei Anfragen mit dem richtigen Geheimnis vertraut backsAIde der übermittelten Besucheradresse.')
    wo = {'LX': 'in ' + k('/etc/backsaide/proxy-secret') + ' (nur root und der Dienst lesen es). Für nginx legt der Installer zusätzlich die Datei ' + k('/etc/backsaide/nginx-proxy-secret.conf') + ' an (nur root); in deinem nginx-Eintrag steht dafür nur die Zeile ' + k('include /etc/backsaide/nginx-proxy-secret.conf;') + '.',
          'MAC': 'in ' + k('/usr/local/etc/backsaide/proxy-secret') + ' (nur root und der Dienstbenutzer ' + k('_backsaide') + ' lesen es). Der Installer schreibt den Wert direkt in den Eintrag für deinen Webserver.',
          'MS': 'in ' + k('C:\\ProgramData\\backsAIde2\\proxy-secret.txt') + ' (nur SYSTEM und Administratoren, der Dienst darf es lesen). Der Installer schreibt den Wert direkt in den Eintrag für deinen Webserver (bei IIS als Servervariable ' + k('HTTP_X_BACKSAIDE_PROXY') + ').'}[pf]
    s += p('Das Geheimnis liegt ' + wo)
    s += schritte('Trage den Eintrag aus dem Installer in deinen Webserver ein, mit der Zeile für ' + k('X-Backsaide-Proxy') + ', und lade den Webserver neu.', 'Am Ende fragt der Installer: „Hast du die Zeile mit X-Backsaide-Proxy in deinen Webserver eingetragen (und ihn neu geladen)?“ Antworte ' + k('j') + '. Erst dann verlangt backsAIde das Geheimnis.', 'Antwortest du ' + k('n') + ', läuft alles wie früher, aber im Protokoll steht eine Warnung. Nachrüsten geht jederzeit: Zeile eintragen, Webserver neu laden, Installer noch einmal starten und ' + k('j') + ' antworten. Deine Daten bleiben dabei.')
    if pf == 'LX':
        s += tipp('Hat der Installer nginx selbst eingerichtet (Angebot in Kapitel 3), trägt er die Zeile beim nächsten Lauf auch selbst ein. Du musst nichts tun.')
    else:
        s += achtung('Das Geheimnis steht dann im Klartext in der Einstellung deines Webservers. Halte diese Datei nur für dich (bzw. für Administratoren) lesbar und gib sie nicht weiter.')
    dom = 'notizen.meine-firma.de'
    if pf in ('LX', 'MAC'):
        s += h2('nginx')
        if pf == 'MAC':
            s += p('Lege die Datei ' + k('backsaide.conf') + ' im Ordner ' + k('servers') + ' deiner nginx-Konfiguration an: auf Macs mit Apple-Chip ' + k('/opt/homebrew/etc/nginx/servers/') + ', auf Intel-Macs ' + k('/usr/local/etc/nginx/servers/') + '. Den Block mit ' + k('map') + ' brauchst du nur einmal (für die Live-Verbindungen):')
            geheim = '        proxy_set_header X-Backsaide-Proxy "DEIN-GEHEIMNIS";'
        else:
            s += p('Lege einmalig die Datei ' + k('/etc/nginx/conf.d/backsaide-upgrade.conf') + ' mit dem ' + k('map') + '-Block an (für die Live-Verbindungen) und dann die Datei ' + k(f'/etc/nginx/sites-available/backsaide-{dom}.conf') + ' mit dem ' + k('server') + '-Block:')
            geheim = '        include /etc/backsaide/nginx-proxy-secret.conf;'
        s += code(f'''map $http_upgrade $connection_upgrade {{
    default upgrade;
    ''      '';
}}

server {{
    listen 80;
    server_name {dom};
    client_max_body_size 310m;
    location / {{
        proxy_pass http://127.0.0.1:8484;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
{geheim}
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }}
}}''')
        if pf == 'LX':
            s += p('Einschalten, prüfen, HTTPS ergänzen:')
            s += term(f'sudo ln -s /etc/nginx/sites-available/backsaide-{dom}.conf /etc/nginx/sites-enabled/\nsudo nginx -t && sudo systemctl reload nginx\nsudo apt install certbot python3-certbot-nginx\nsudo certbot --nginx -d {dom} --redirect')
        else:
            s += p(k('DEIN-GEHEIMNIS') + ' ersetzt der Installer im angezeigten Eintrag durch den echten Wert. nginx prüfen und neu laden. Das HTTPS-Zertifikat richtest du so ein, wie du es für deine anderen Seiten auf diesem nginx schon tust (der Eintrag oben braucht dafür noch einen Block mit ' + k('listen 443 ssl') + ' und deinem Zertifikat):')
            s += term('sudo nginx -t && sudo nginx -s reload')
            s += tipp('Ein nginx aus Homebrew darf als normaler Benutzer nicht auf Port 80 und 443 lauschen. Läuft er bei dir schon für eine Webseite, ist das bereits gelöst.')
        s += h2('Apache')
        if pf == 'LX':
            s += p(f'Lege die Datei {k("/etc/apache2/sites-available/backsaide-" + dom + ".conf")} an. Apache braucht mindestens Version 2.4.47 (wegen ' + k('upgrade=websocket') + '):')
        else:
            s += p('Trage den Eintrag in die Konfiguration deines Apache ein (bei Homebrew ' + k('/opt/homebrew/etc/httpd/extra/') + ' bzw. ' + k('/usr/local/etc/httpd/extra/') + ', eingebunden in ' + k('httpd.conf') + '). Die Module mod_proxy, mod_proxy_http, mod_proxy_wstunnel und mod_headers müssen geladen sein (Apache ab 2.4.47):')
        s += code(f'''<VirtualHost *:80>
    ServerName {dom}
    ProxyPreserveHost On
    ProxyPass / http://127.0.0.1:8484/ flushpackets=on timeout=3600 upgrade=websocket
    ProxyPassReverse / http://127.0.0.1:8484/
    RequestHeader set X-Forwarded-Proto "https"
    RequestHeader set X-Backsaide-Proxy "DEIN-GEHEIMNIS"
    LimitRequestBody 325058560
</VirtualHost>''')
        if pf == 'LX':
            s += term(f'sudo a2enmod proxy proxy_http proxy_wstunnel headers\nsudo a2ensite backsaide-{dom}\nsudo apache2ctl configtest && sudo systemctl reload apache2\nsudo apt install certbot python3-certbot-apache\nsudo certbot --apache -d {dom} --redirect')
        s += h2('Caddy')
        s += p('Caddy holt das Zertifikat selbst. In die Caddyfile:')
        s += code(f'''{dom} {{
    request_body {{
        max_size 310MB
    }}
    reverse_proxy 127.0.0.1:8484 {{
        flush_interval -1
        header_up X-Backsaide-Proxy "DEIN-GEHEIMNIS"
    }}
}}''')
        s += term('sudo systemctl reload caddy' if pf == 'LX' else 'caddy reload')
        s += h2('Traefik')
        s += p('Dynamische Konfiguration (Datei-Provider), zum Beispiel ' + k('backsaide.yml') + '. Den Namen deines Zertifikat-Resolvers setzt du ein:')
        s += code(f'''http:
  routers:
    backsaide:
      rule: "Host(`{dom}`)"
      entryPoints: [websecure]
      service: backsaide
      tls:
        certResolver: DEIN-RESOLVER
      middlewares: [backsaide-proxy]
  middlewares:
    backsaide-proxy:
      headers:
        customRequestHeaders:
          X-Backsaide-Proxy: "DEIN-GEHEIMNIS"
  services:
    backsaide:
      loadBalancer:
        servers:
          - url: "http://127.0.0.1:8484"''')
        s += p('In allen Beispielen ersetzt der Installer ' + k('DEIN-GEHEIMNIS') + ' durch den echten Wert (64 Zeichen).')
        if pf == 'LX':
            s += h2('Webserver in Docker (nur mit fester Adresse)')
            s += p('Läuft Traefik, nginx oder ein anderer Webserver in einem <b>Docker-Container</b>, ist ' + k('127.0.0.1') + ' der Container selbst. Dann gilt seit 8.2:')
            s += schritte('Gib dem Container in einem eigenen Docker-Netz eine <b>feste Adresse</b>, zum Beispiel ' + k('172.29.86.2') + ' im Netz ' + k('172.29.86.0/24') + ' mit Gateway ' + k('172.29.86.1') + ' (in seiner Compose-Datei mit ' + k('ipv4_address') + ').',
                          'Lass backsAIde auf dem Gateway lauschen und vertraue genau dieser einen Adresse: in ' + k('/etc/systemd/system/backsaide2.service.d/proxy.conf') + ' die Zeilen ' + k('Environment=BSA_HOST=172.29.86.1') + ' und ' + k('Environment=BSA_TRUSTED_PROXIES=172.29.86.2') + ' setzen.',
                          'Im Webserver das Ziel auf ' + k('http://172.29.86.1:8484') + ' ändern.',
                          'Übernehmen: ' + k('sudo systemctl daemon-reload && sudo systemctl restart backsaide2') + '.')
            s += achtung('Trage nie die Standard-Bridge ' + k('172.17.0.1') + ' oder ein ganzes Netz ein. Sonst vertraut backsAIde auch jedem anderen Container darin, wenn er eine Besucheradresse übermittelt. Für ein NAS gibt es ein eigenes Paket mit fertiger Einrichtung (feste Adresse ' + k('172.29.85.2') + ', siehe NAS-Handbuch).')
    if pf == 'MS':
        s += h2('IIS (Microsoft-Webserver)')
        s += schritte('Installiere einmalig die beiden kostenlosen Erweiterungen von Microsoft: <b>„URL Rewrite“</b> und <b>„Application Request Routing“ (ARR)</b>. Schalte außerdem im Server-Manager bei der Rolle Webserver (IIS) die Funktion <b>„WebSocket-Protokoll“</b> ein, sonst gehen die Live-Verbindungen nicht.',
                      'Öffne den <b>IIS-Manager</b>. Klicke links auf den Servernamen, dann doppelt auf <b>„Application Request Routing Cache“</b>, rechts auf <b>„Server Proxy Settings“</b>. Haken bei <b>„Enable proxy“</b>, bei <b>„Response buffer threshold“</b> 0 und bei <b>„Time-out (seconds)“</b> 3600 eintragen (sonst bricht eine lange Verbindung nach kurzer Zeit ab), rechts <b>„Apply“</b> (das Modul ist auch auf deutschem Windows englisch).',
                      'Lege eine neue <b>Website</b> für ' + k(dom) + ' mit HTTPS-Bindung (Port 443 und Zertifikat) an. Ein Zertifikat bekommst du zum Beispiel mit dem kostenlosen Programm „win-acme“.',
                      'Lege in den Ordner dieser Website die Datei ' + k('web.config') + ' aus dem Installer. So ist sie aufgebaut:')
        s += code(f'''<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <rule name="backsAIde" stopProcessing="true">
          <match url="(.*)" />
          <serverVariables>
            <set name="HTTP_X_FORWARDED_FOR" value="{{REMOTE_ADDR}}" />
            <set name="HTTP_X_FORWARDED_PROTO" value="https" />
            <set name="HTTP_X_BACKSAIDE_PROXY" value="DEIN-GEHEIMNIS" />
          </serverVariables>
          <action type="Rewrite" url="http://127.0.0.1:8484/{{R:1}}" />
        </rule>
      </rules>
    </rewrite>
    <security>
      <requestFiltering>
        <requestLimits maxAllowedContentLength="325058560" />
      </requestFiltering>
    </security>
  </system.webServer>
</configuration>''')
        s += p('Die drei Servervariablen aus der Datei musst du einmalig für den ganzen Server erlauben. In der ' + k('web.config') + ' einer Website sind sie ab Werk gesperrt, sonst zeigt IIS den Fehler 500.19. '
               'Im IIS-Manager: links auf den Servernamen, doppelt auf <b>„URL Rewrite“</b>, rechts <b>„Servervariablen anzeigen“</b> (englisch „View Server Variables“), dann mit „Hinzufügen“ nacheinander ' + k('HTTP_X_FORWARDED_FOR') + ', ' + k('HTTP_X_FORWARDED_PROTO') + ' und ' + k('HTTP_X_BACKSAIDE_PROXY') + ' eintragen.')
        s += p('Schneller geht das in einer <b>Eingabeaufforderung (cmd) als Administrator</b>. Die letzte Zeile ist immer nötig: Sie sorgt dafür, dass backsAIde den richtigen Namen sieht, und setzt das Zeitlimit auf eine Stunde.')
        s += term(IIS_APPCMD, 'Eingabeaufforderung als Administrator')
        s += h2('nginx, Apache oder Caddy unter Windows')
        s += p('Auch hier gilt: weiterleiten an ' + k('http://127.0.0.1:8484') + ', die Header weitergeben, WebSocket durchreichen, keine Pufferung, lange Zeitlimits, Uploads bis 310 MB, Geheimnis mitschicken. Der Installer zeigt den passenden Block mit deiner Domain und dem Geheimnis an. Beispiel nginx (in ' + k('nginx.conf') + ', Bereich ' + k('http') + '):')
        s += code(f'''map $http_upgrade $connection_upgrade {{
    default upgrade;
    ''      '';
}}
server {{
    listen 443 ssl;
    server_name {dom};
    ssl_certificate     fullchain.pem;
    ssl_certificate_key privkey.pem;
    client_max_body_size 310m;
    location / {{
        proxy_pass http://127.0.0.1:8484;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Backsaide-Proxy "DEIN-GEHEIMNIS";
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
    }}
}}''')
        s += p('Bei Apache unter Windows: ' + k('upgrade=websocket') + ' bei ' + k('ProxyPass') + ' und die Module mod_proxy_wstunnel und mod_headers (Apache ab 2.4.47). In allen Beispielen ersetzt der Installer ' + k('DEIN-GEHEIMNIS') + ' durch den echten Wert.')
    s += h2('Prüfen')
    s += p('Wenn der Eintrag fertig ist (mit HTTPS), drückst du im Installer Enter. Er prüft zwei Dinge: ' + k(f'https://{dom}/v2/health') + ' muss antworten, und die Anmeldung für Claude muss ' + k(f'https://{dom}/mcp') + ' nennen. Meldet er „Host-Header prüfen“, gibt dein Webserver den Namen nicht richtig weiter. Mit ' + k('s') + ' überspringst du die Prüfung und holst sie später nach.')
    s += merke('Die Einstellungen ' + k('BSA_PUBLIC_URL') + ' (deine Adresse) und ' + k('BSA_TRUST_PROXY') + ' setzt der Installer selbst. Sie gehören immer zusammen. Fehlen sie, könnten Anmeldelinks auf eine falsche Adresse zeigen, und alle Besucher sähen für backsAIde gleich aus.')
    return s

def kap_erste_anmeldung(pf):
    s = p('Jetzt öffnest du backsAIde zum ersten Mal. Nimm dafür am besten einen PC mit Browser (Chrome, Edge, Firefox oder Safari).')
    if pf == 'PI':
        s += h2('Schritt 1: Mit dem Schlüssel aus dem Installer anmelden')
        s += schritte('Öffne deine Adresse im Browser, zum Beispiel ' + k('https://meinpi.ipv64.net') + ' oder zu Hause ' + k('https://backsaide.local') + '.', 'Klicke auf der Begrüßung auf <b>„Weiter“</b>.', 'Trage den <b>Zugangsschlüssel</b> ein, den dir der Installer am PC gezeigt hat, und klicke auf <b>„Öffnen“</b>.')
        s += bild('v8-anmeldung', 'Die Anmeldeseite. backsAIde speichert den Schlüssel nicht im Browser.', 80)
        s += tipp('Fragt der Pi stattdessen nach einem <b>Einrichtungscode</b> (zum Beispiel weil die Schlüsseldatei auf der Karte fehlte), steht der Code am Pi in der Datei ' + k('BacksAIde-Einrichtung.txt') + ' im Benutzerordner von ' + k('claude') + ' (per Remotedesktop öffnen). Dann gehst du vor wie beim Einrichtungscode unten beschrieben.')
    else:
        s += h2('Schritt 1: Einrichtungscode eingeben')
        s += schritte('Öffne deine Adresse im Browser auf <b>deinem eigenen Rechner</b>, zum Beispiel ' + k('https://notizen.meine-firma.de') + '.', 'Die Seite „backsAIde einrichten“ erscheint. Gib den <b>Einrichtungscode</b> vom Ende der Installation ein und klicke auf <b>„Einrichten“</b>.')
        s += bild('v8-einrichtung-code', 'Die erste Einrichtung im Browser: Hier gibst du den Einrichtungscode ein.', 80)
        s += h2('Schritt 2: Zugangsschlüssel sichern')
        s += schritte('Jetzt erscheint <b>„Dein Zugangsschlüssel“</b>. Er wird nur dieses eine Mal angezeigt.', '<b>Schreib ihn auf oder speichere ihn</b> mit dem Knopf <b>„Als Datei speichern“</b>. Die Datei nicht in einen Cloud-Ordner legen.', 'Klicke auf <b>„Weiter zur Anmeldung“</b> und melde dich gleich mit dem Schlüssel an (Begrüßung „Weiter“, Schlüssel eintragen, „Öffnen“). So weißt du sicher, dass du ihn richtig hast.')
        s += bild('v8-anmeldung', 'Die Anmeldeseite. backsAIde speichert den Schlüssel nicht im Browser.', 80)
        s += achtung('Der Zugangsschlüssel ist zugleich der Schlüssel zu deinen Notizen. Auf dem Server liegt er nicht. Ohne ihn sind die Notizen nicht wiederherstellbar.')
        s += tipp('Meldet die Seite „Dieser Server ist schon eingerichtet“, obwohl du es nicht warst, hat jemand anderes den Code benutzt. Dann installiere den Server neu, bevor du Notizen hineinlegst.')
    s += p('Unter <b>„Weitere Möglichkeiten“</b> auf der Anmeldeseite findest du: Schlüssel aus einer Datei einlesen, mit Koppelcode anmelden, und „Schlüssel verloren?“.')
    s += h2('Betreiber-Angaben (einmalig)')
    s += p('Beim ersten Mal fragt backsAIde nach dir als <b>Betreiber</b> des Servers. Wähle „Privatperson“ oder „Firma / Verein“, fülle Name, Anschrift und E-Mail aus, setze den Haken, dass du die Lizenz gelesen und die Datenschutzhinweise zur Kenntnis genommen hast, und klicke auf <b>„Einrichtung abschließen“</b>.')
    s += ul('Bei einer <b>Firma oder einem Verein</b> erscheinen die Angaben öffentlich als Impressum.', 'Bei einer <b>Privatperson</b> bleiben sie ab Werk verschlüsselt auf dem Server; öffentlich steht nur „Privater Server“.', 'Dient dein Server nicht nur dir und deiner Familie (zum Beispiel Freunde, Verein, Kunden), brauchst du ein Impressum (§ 5 DDG, § 18 Abs. 1 MStV). Setze dann den Haken „öffentlich als Impressum zeigen“; das geht auch später unter <b>Menü, Über backsAIde und Export, Betreiber</b>.', 'Ändern lassen sich die Angaben selbst nur durch eine Neuinstallation (neue Server-ID). Prüfe sie deshalb vor dem Klick genau.')
    s += h2('Zwei-Faktor-Anmeldung einrichten (Pflicht)')
    s += p('Damit ein gestohlener Schlüssel allein nicht reicht, richtest du jetzt die Zwei-Faktor-Anmeldung ein. Für dich als Besitzer ist sie Pflicht und lässt sich danach nicht mehr abschalten. Es dauert eine Minute.')
    s += schritte('Installiere auf deinem Handy eine Authenticator-App (Google Authenticator, Microsoft Authenticator, Aegis oder 2FAS), falls noch nicht geschehen.', 'Klicke im Browser auf <b>„Zwei-Faktor einrichten“</b>.', 'Öffne die Authenticator-App, tippe auf „+“ oder „Konto hinzufügen“, dann „QR-Code scannen“, und halte das Handy auf den QR-Code am Bildschirm.', 'Die App zeigt jetzt einen Eintrag „backsAIde“ mit einem 6-stelligen Code. Tippe diesen Code im Browser ein und klicke auf <b>„Bestätigen und einschalten“</b>.')
    s += bild('v8-zweifaktor-einrichten', 'Der QR-Code für die Authenticator-App. Klappt das Scannen nicht, kannst du den Schlüssel darunter von Hand in die App eintragen (Typ „zeitbasiert“).', 70)
    s += h2('Notfall-Codes aufschreiben')
    s += p('Jetzt erscheinen <b>10 Notfall-Codes</b>. Jeder ersetzt einmal den Code aus der App, falls dein Handy weg ist. Schreibe sie auf oder drucke die Seite („Drucken“) und bewahre sie <b>getrennt vom Handy</b> auf.')
    s += h2('Reserveschlüssel anlegen (dringend empfohlen)')
    s += p('Oben erscheint der Hinweis, dass du noch keinen Reserveschlüssel hast (stehen mehrere Hinweise an, wartet er vielleicht hinter der Glocke rechts oben). Lege ihn sofort an: im Hinweis auf <b>„Jetzt erzeugen“</b> klicken (oder Menü, Schlüssel, Reiter „Reserveschlüssel“), aufschreiben oder ausdrucken, dann <b>„Aufgeschrieben“</b> bestätigen. Erst dann gilt er. Mehr dazu im Kapitel über Schlüssel, Geräte und Sicherheit.')
    s += merke('Bewahre an einem sicheren Ort zusammen auf: Adresse, Zugangsschlüssel, Notfall-Codes, Reserveschlüssel. Nicht in einer Cloud, nicht unverschlüsselt am PC.')
    s += h2('Startvorschlag wählen')
    s += p('Auf einem frisch eingerichteten Server fragt backsAIde dich als Admin, womit du anfangen willst: <b>„Nur Notizen“</b>, <b>„Mit KI-Agent“</b> (dazu Claude, Skills und Agenten-Cockpit), <b>„Team“</b> (dazu Chat und Claude) oder <b>„Selbst zusammenstellen“</b>. Das schaltet nur Module ein oder aus, es löscht nie Daten. Ändern kannst du es jederzeit unter <b>Menü, Verwaltung, Reiter „Module“</b>.')
    s += h2('Gut zu wissen')
    s += ul('Jede Anmeldung im Browser braucht ab jetzt zusätzlich den Code aus der Authenticator-App.', 'Im Browser wirst du nach <b>10 Minuten ohne Eingabe</b> abgemeldet; eine Minute vorher kommt eine Warnung mit „Angemeldet bleiben“. Die Handy-App und Claude sind davon nicht betroffen.', 'Nach jedem <b>Neustart</b> des Servers ist er gesperrt, bis sich ein Admin mit einem gültigen Schlüssel anmeldet. Das ist Absicht: Der Schlüssel zu deinen Daten liegt nie auf der Platte.', 'Wie du das Handy verbindest und wie die Oberfläche funktioniert, steht in den nächsten Kapiteln.')
    return s

def kap_heimnetz(pf):
    s = p('Du kannst backsAIde auch <b>nur im eigenen Heimnetz</b> betreiben: ohne Domain, ohne Portfreigabe und ohne Konto bei einem Anbieter. Der Server ist dann nur erreichbar, solange dein Gerät im selben Netz (WLAN oder Kabel) ist. Das ist der einfachste Weg, wenn du keinen Port im Router öffnen willst oder dein Anschluss keine eigene IPv4-Adresse hat (DS-Lite).')
    s += merke('<b>Wann geht der Server ins Internet?</b> backsAIde wird nur dann von außen erreichbar, wenn du beides einrichtest: eine Domain <b>und</b> eine Portfreigabe im Router. Fehlt eines davon, bleibt dein Server in deinem Heimnetz. Von sich aus baut das Programm keine Verbindungen nach außen auf. Ausnahmen sind nur die Update-Suche auf Knopfdruck und (nur mit Domain) die Erneuerung des Zertifikats.')
    s += h2('Heimnetz-Modus wählen')
    if pf == 'PI':
        s += p('Der Pi-Installer fragt dich zu Beginn, ob du backsAIde <b>„nur zu Hause“</b> (Standard, ' + k('1') + ') oder <b>„auch unterwegs“</b> (' + k('2') + ') nutzen willst. Für den Heimnetz-Modus wählst du ' + k('1') + '. Dann brauchst du kein ipv64-Konto, keinen Update-Token und keine Portfreigabe. Der Pi heißt dann ' + k('backsaide.local') + '.')
    else:
        extra = {'LX': ' Ist Port 443 schon belegt, nimmt backsAIde automatisch Port 8443.',
                 'MAC': ' Ist Port 443 schon belegt, nimmt backsAIde Port 8443. Der Mac öffnet seine Firewall nur für dein eigenes Heimnetz; ein MacBook ist allerdings in jedem WLAN erreichbar, in dem es gerade ist (Café, Hotel). Schalte den Dienst unterwegs bei Bedarf ab: ' + k('sudo launchctl bootout system /Library/LaunchDaemons/de.backsaide.server.plist') + ' (wieder an: ' + k('sudo launchctl bootstrap system /Library/LaunchDaemons/de.backsaide.server.plist') + ').',
                 'MS': ' Ist Port 443 schon belegt, nimmt backsAIde Port 8443. Windows öffnet den Port (Regel „backsAIde Heimnetz“) nur für private Netzwerke und nur für dein eigenes Subnetz; im öffentlichen WLAN bleibt er zu. Ist dein Netzwerk in Windows als „Öffentlich“ eingestellt, stelle es unter Einstellungen, Netzwerk und Internet auf „Privates Netzwerk“ um.'}[pf]
        s += p('Beim Installer lässt du die Frage nach der <b>Domain einfach leer</b> (nur Enter). Dann läuft backsAIde nur im Heimnetz, stellt sein HTTPS-Zertifikat selbst aus und holt keins bei Let\'s Encrypt.' + extra)
        s += p('Am Ende zeigt der Installer die Adresse (Name und IP-Adresse), den <b>Fingerabdruck</b> des Servers und den Einrichtungscode.')
    s += p('backsAIde stellt sein HTTPS-Zertifikat dann <b>selbst</b> aus. Der Schlüssel dazu entsteht einmal und bleibt; daraus ergibt sich ein <b>Fingerabdruck</b>, über den deine Geräte den Server wiedererkennen. Er ändert sich nie, auch wenn das Zertifikat nach 825 Tagen mit demselben Schlüssel neu ausgestellt wird.')
    s += h2('Die Browser-Warnung einmal bestätigen')
    s += p('Weil das Zertifikat von deinem Server selbst stammt und nicht von einer anerkannten Zertifizierungsstelle, zeigt der Browser beim ersten Öffnen eine Warnung („Verbindung nicht sicher“ oder „Ihre Verbindung ist nicht privat“). Das ist hier normal und kein Fehler.')
    s += schritte('Öffne die Adresse deines Servers im Heimnetz, zum Beispiel ' + k('https://192.168.178.40') + ' (die Adresse zeigt dir der Installer am Ende an).', 'Klicke in der Warnung auf <b>„Erweitert“</b> und dann auf <b>„Weiter zu … (unsicher)“</b> (Safari: „Details einblenden“, „Website besuchen“). Die Verbindung ist trotzdem verschlüsselt.', 'Danach kommt die normale Seite von backsAIde.')
    s += tipp('Willst du die Warnung ganz loswerden, kannst du das Zertifikat deines Servers freiwillig auf deinem PC installieren (nächster Abschnitt). Nötig ist das nicht.')
    s += h2('Zertifikat installieren und wieder entfernen (freiwillig)')
    s += p('Unter <b>Menü, Schlüssel, Reiter „Gerät verbinden“</b> zeigt backsAIde den Fingerabdruck und den Link <b>„Zertifikat für diesen PC laden“</b>. Installierst du diese Datei auf deinem PC, zeigt der Browser keine Warnung mehr.')
    s += ul('<b>Windows:</b> Datei doppelklicken, „Zertifikat installieren“, „Aktueller Benutzer“, „Alle Zertifikate in folgendem Speicher“, „Vertrauenswürdige Stammzertifizierungsstellen“.', '<b>Mac:</b> Datei in die „Schlüsselbundverwaltung“ ziehen, doppelklicken, unter „Vertrauen“ auf „Immer vertrauen“ stellen.')
    s += p('<b>Wieder entfernen:</b> Windows über ' + k('certmgr.msc') + ' (Vertrauenswürdige Stammzertifizierungsstellen, Zertifikate, den Eintrag deines Servers löschen), Mac in der Schlüsselbundverwaltung den Eintrag löschen. Entferne es, wenn du den Server nicht mehr nutzt.')
    s += h2('Zugriff über die IP-Adresse statt den Namen')
    s += p('Am einfachsten erreichst du den Server über seine <b>IP-Adresse</b> im Heimnetz, zum Beispiel ' + k('https://192.168.178.40') + '. Handys finden Namen wie ' + k('backsaide.local') + ' oft nicht zuverlässig, deshalb nennt dir backsAIde im QR-Code immer die IP-Adresse.')
    s += achtung('Ein Name auf ' + k('.local') + ' bekommt <b>kein</b> Zertifikat von Let\'s Encrypt und ist nur im eigenen Netz bekannt. Nutze im Heimnetz die IP-Adresse (mit dem selbst ausgestellten Zertifikat).')
    s += h2('Feste Adresse im Router vergeben')
    s += p('Damit sich die IP-Adresse deines Servers nicht ändert, gib ihm im Router <b>immer dieselbe Adresse</b>. In der FRITZ!Box: Heimnetz, Netzwerk, beim Gerät „Diesem Netzwerkgerät immer die gleiche IPv4-Adresse zuweisen“. Sonst ist der Server nach einem Neustart vielleicht unter einer anderen Adresse erreichbar.')
    s += h2('Handy-App im Heimnetz')
    s += p('Am PC erzeugst du wie gewohnt den QR-Code (Menü, Schlüssel, Reiter „Gerät verbinden“). Im Heimnetz trägt der QR-Code zusätzlich den <b>Fingerabdruck</b> des Servers. Die App zeigt ihn dir vor dem Verbinden an; verbinde nur, wenn er mit dem Fingerabdruck am PC übereinstimmt. Danach vertraut die App genau diesem Server. Unterwegs schreibst du in der App offline weiter, der Abgleich passiert wieder zu Hause.')
    s += h2('Claude im Heimnetz: nur am PC')
    s += wichtig('Der <b>Claude-Konnektor in claude.ai und in der Claude-App am Handy geht im Heimnetz nicht.</b> Anthropic greift aus der Cloud auf deinen Server zu und kommt an einen Server im Heimnetz nicht heran. Nutze Claude im Heimnetz über <b>Claude Code am PC</b> (oder Claude Desktop mit der Brücke).')
    s += p('Dafür prüft die Brücke den Fingerabdruck deines Servers. Erzeuge im Browser einen eigenen Schlüssel für Claude (Kapitel über Claude) und trage ihn zusammen mit dem Fingerabdruck (' + k('BACKSAIDE_PIN') + ') ein:')
    s += term('claude mcp add --scope user --env BACKSAIDE_URL=https://192.168.178.40 --env BACKSAIDE_TOKEN=DEIN-CLAUDE-SCHLÜSSEL --env BACKSAIDE_PIN=DEIN-FINGERABDRUCK backsaide -- node /pfad/backsaide-server.cjs mcp')
    s += p('Den Fingerabdruck für ' + k('BACKSAIDE_PIN') + ' zeigt dir die Seite „Gerät verbinden“. So prüft die Brücke bei jeder Verbindung, dass sie wirklich mit deinem Server spricht. Die Brücke braucht Node.js auf dem PC und die Datei ' + k('backsaide-server.cjs') + ' aus dem Paket.')
    s += h2('Grenzen des Heimnetz-Betriebs')
    s += ul('Der Server ist nur im eigenen Netz erreichbar. <b>Unterwegs</b> kommst du nicht an ihn heran (die App schreibt offline weiter und gleicht zu Hause ab).', 'Der <b>Claude-Konnektor</b> über claude.ai oder das Handy funktioniert nicht (siehe oben).', 'Wächst dein Bedarf später, kannst du jederzeit auf den Betrieb mit Domain und Portfreigabe wechseln: Installer noch einmal starten und diesmal die Domain eingeben (beim Pi: Linux-Paket oder Neuinstallation mit „auch unterwegs“ und Rücksicherung). Deine Daten bleiben.')
    s += h2('Wenn der Zugriff im Heimnetz nicht klappt (Router-Hilfe)')
    s += ul('<b>Rebind-Schutz:</b> Manche Router (FRITZ!Box: „DNS-Rebind-Schutz“) blockieren Namen, die auf eine private Adresse zeigen. Nutze dann die IP-Adresse oder trage deinen Namen als Ausnahme ein (FRITZ!Box: Heimnetz, Netzwerk, Netzwerkeinstellungen).', '<b>NAT-Loopback (Hairpin):</b> Manche Router lassen Geräte im Heimnetz nicht über den Internet-Namen auf den eigenen Server zugreifen. Im Heimnetz hilft dann die IP-Adresse.', '<b>Router des Anbieters:</b> Einfache Anbieter-Router (Kabel, LTE/5G) lassen oft weniger Einstellungen zu. Die IP-Adresse geht trotzdem immer.', '<b>Pi-hole oder eigener DNS-Filter:</b> Ein Werbefilter im Netz kann Namen blockieren. Nimm dann die IP-Adresse oder setze den Server-Namen auf die Ausnahmeliste.')
    return s

def kap_sicherung(pf):
    s = p('Deine Notizen liegen verschlüsselt auf dem Server. Der Zugangsschlüssel liegt nie dort, sondern nur bei dir. Geht der Server kaputt, fehlen also nicht die Schlüssel, sondern die Daten. Dagegen helfen zwei Wege, die zusammengehören: die heruntergeladene Sicherung und die automatische Sicherung auf dem Server.')
    s += h2('Sicherung herunterladen (am wichtigsten)')
    s += p('Im Browser unter <b>Menü, Über backsAIde und Export, Sicherung</b> auf <b>„Sicherung herunterladen“</b> klicken. Du bekommst eine Datei ' + k('backsAIde-Sicherung-JJJJ-MM-TT_HH-MM.bsa') + ' mit allen Notizen, Versionen, Anhängen, Skills, Schlüsseleinträgen, Zwei-Faktor-Daten und der Geräteliste, verschlüsselt wie auf dem Server. Ohne einen deiner Schlüssel ist sie für niemanden lesbar. Lege sie auf deinen PC, einen USB-Stick oder in einen Cloud-Speicher, aber nicht nur auf den Server selbst. Hast du noch nie oder vor mehr als 30 Tagen eine Sicherung heruntergeladen, erinnert dich backsAIde oben auf der Startseite daran.')
    s += h2('Automatische Sicherung auf dem Server')
    s += p('Der Server schreibt jeden Tag selbst eine Sicherung in den Ordner ' + k(SICHERUNG[pf]) + '. Ab Werk bleiben die neuesten 14; hat sich nichts geändert, entsteht keine neue Datei. Die Sicherung startet erst, wenn kein Schreibvorgang mehr läuft, wird danach vollständig zurückgelesen und mit ihren Prüfsummen verglichen. Eine halb geschriebene Sicherung gibt es dadurch nicht.')
    s += p('Unter <b>Menü, Über backsAIde und Export, Sicherung</b> stellst du ein, nach wie vielen Tagen backsAIde anbietet, ältere Sicherungen zu löschen (ab Werk 7 Tage, 0 = nie fragen). Gelöscht wird nur nach deinem „Ja, löschen“, die neueste Sicherung bleibt immer.')
    s += h2('Die Sicherungs-Zentrale (für Admins)')
    s += p('Unter <b>Menü, Verwaltung, Reiter „Sicherung“</b> siehst du, wann die letzte automatische Sicherung geschrieben und geprüft wurde, ob sie geklappt hat (sonst mit Grund, zum Beispiel ' + k('ENOSPC') + ' für eine volle Platte), wie groß sie ist und den Verlauf der letzten 30 Tage.')
    s += ul('<b>Jetzt sichern</b> erstellt sofort eine Sicherung, auf genau demselben Weg wie die tägliche (höchstens alle zwei Minuten).',
            '<b>Rücksicherung testen</b> entpackt die neueste Sicherung in einen leeren Ordner, prüft jede Datei, die Schlüsseldatei und jede Datenbank und löscht den Ordner danach wieder. Deine laufenden Daten fasst der Test nicht an. Er braucht freien Platz in etwa der Größe einer Sicherung.',
            '<b>Aufbewahrung:</b> wie viele Sicherungen bleiben (1 bis 60, nur der Besitzer). Jede Sicherung ist eine vollständige Kopie; auf einem Cloud-Server mit wenig Platz lohnen sich wenige, zum Beispiel 3.',
            '<b>Zweiter Ort:</b> ein USB-Stick oder ein Netzwerkordner (zum Beispiel ' + ({'MS': k('E:\\Sicherung') + ' oder ' + k('\\\\nas\\sicherung')}.get(pf, k('/media/usb/backsaide'))) + '). Nach jeder geprüften Sicherung legt der Server dort eine Kopie ab und prüft sie. Fehlt der Stick, gibt es eine Warnung, und die neueste Sicherung wird beim nächsten Mal nachgeholt. Der Ordner muss schon existieren und für den Dienst beschreibbar sein.' + (' Netzlaufwerke deines Benutzers sieht der Dienst nicht: nimm den vollständigen Pfad ' + k('\\\\server\\freigabe') + ' und gib dem Dienstkonto ' + k('NT SERVICE\\backsAIde') + ' dort Schreibrecht.' if pf == 'MS' else ''),
            'Nur Sicherungen, die der Server selbst geschrieben hat, zählen, werden geprüft und aufgeräumt. Andere Dateien im Ordner fasst er nie an. Die Sicherungsordner dürfen für andere Benutzer des Rechners nicht beschreibbar sein.')
    s += bild('v8-zustand', 'Verwaltung, Reiter „Zustand“: oben, was deine Aufmerksamkeit braucht, darunter die bestandenen Prüfungen, ausgeschaltete eingeklappt, unten der Verlauf.')
    s += h2('Der Zustand deines Servers')
    s += p('Unter <b>Menü, Verwaltung, Reiter „Zustand“</b> prüft sich der Server alle 10 Minuten und bei jedem Start selbst: Sicherung (älter als 26 Stunden oder fehlgeschlagen: kritisch), zweiter Ort, Speicherplatz, Arbeitsspeicher, HTTPS-Zertifikat, Rechner-Agent, Fehlanmeldungen, Neustarts, der letzte Rücksicherungs-Test, die eigene Adresse (antwortet dort ein anderer backsAIde: kritisch), die Uhrzeit, der Datenträger' + (' und beim Raspberry Pi Temperatur und Stromversorgung (Unterspannung)' if pf == 'PI' else '') + '. Was dein Eingreifen erfordert, steht ganz oben mit dem Warnzeichen (einer tiefroten Scheibe mit hellem Dreieck) und einem Vorschlag für den nächsten Schritt; bestandene Prüfungen stehen darunter mit grünem Haken, ausgeschaltete sind eingeklappt. Als Admin siehst du dann außerdem oben einen Hinweis mit „Zustand ansehen“.')
    s += tipp('Für eine Überwachung von außen (zum Beispiel mit Uptime Kuma) erzeugst du unter Verwaltung, Zustand eine geheime <b>Statusadresse</b> („Statusadresse erzeugen“). Sie verrät nur den Gesamtzustand, keine Inhalte. Teile sie nicht in öffentlichen Chats; „Neu erzeugen“ macht die alte sofort ungültig.')
    s += lebenszeichen()
    s += h2('Auf einem neuen Server wiederherstellen')
    s += schritte('Den neuen Server ganz normal installieren (Kapitel 3).', 'Auf der Einrichtungsseite unten <b>„Stattdessen aus einer Sicherung wiederherstellen“</b> wählen.', 'Einrichtungscode, Sicherungsdatei (.bsa) und einen <b>bisherigen</b> Zugangsschlüssel eingeben (oder „Schlüsseldatei wählen“) und auf <b>„Wiederherstellen“</b> klicken.', 'Danach mit dem bisherigen Schlüssel und dem bisherigen Code aus der Authenticator-App anmelden. Notizen und Geräte-Schlüssel sind wieder da. Prüfe unter Menü, Schlüssel die Geräte: Die Sicherung bringt alle Schlüssel von damals zurück, auch solche, die du später gesperrt hast.')
    if pf == 'PI':
        s += p('Beim Pi gibt der Installer schon einen Schlüssel vor. Für eine Wiederherstellung richtest du den neuen Server deshalb am besten mit dem Linux-Paket ein (Einrichtungscode), oder du spielst den Datenordner von Hand zurück (unten).')
    s += wichtig('Ohne Sicherung und ohne Schlüssel kann niemand deine Notizen wiederherstellen, auch nicht der Hersteller. Die automatische Sicherung liegt auf demselben Gerät wie der Server; gegen Plattenschaden, Diebstahl oder einen gelöschten Cloud-Server hilft nur eine Kopie an einem anderen Ort.')
    if pf == 'PI':
        s += h2('Tägliche Sicherung auf einen USB-Stick')
        s += p('Der Pi kann jeden Tag um 03:30 Uhr den ganzen Datenordner auf einen zweiten USB-Stick schreiben. Die letzten 14 bleiben erhalten, jede wird nach dem Schreiben geprüft. Einrichten (einmalig, per Remotedesktop am Pi, dort ein Terminal öffnen):')
        s += schritte('Stick einstecken. Im Terminal ' + k('sudo blkid') + ' eingeben und die <b>UUID</b> des Sticks ablesen (zum Beispiel ' + k('UUID="1234-ABCD"') + ').', 'Datei öffnen: ' + k('sudo nano /etc/backsaide/backup.env'), 'Die Zeile ' + k('BSA_BACKUP_UUID=') + ' ergänzen, zum Beispiel ' + k('BSA_BACKUP_UUID=1234-ABCD') + '. Speichern mit Strg+O, Enter, Strg+X.', 'Sofort testen: ' + k('sudo systemctl start backsaide2-backup.service') + ', Ergebnis: ' + k('sudo journalctl -t backsaide2-backup -n 20'))
        s += h2('Datenordner von Hand zurückspielen')
        s += term('sudo systemctl stop backsaide2\nsudo mv /var/lib/backsaide2 /var/lib/backsaide2.alt\nsudo mount -o ro /dev/sda1 /mnt\nsudo tar -C /var/lib -xf /mnt/Sicherungen/backsaide2/backsaide2-JJJJ-MM-TT-HHMM.tar\nsudo umount /mnt\nsudo chown -R backsaide:backsaide /var/lib/backsaide2\nsudo systemctl start backsaide2', 'Am Pi')
        s += p('Statt ' + k('/dev/sda1') + ' das Laufwerk deines Sticks nehmen (' + k('lsblk') + ' zeigt es).')
    elif pf == 'LX':
        s += h2('Zusätzlich: den ganzen Datenordner sichern')
        s += term('sudo systemctl stop backsaide2\nsudo tar -C /var/lib -cf ~/backsaide2-$(date +%F).tar backsaide2\nsudo systemctl start backsaide2', 'Auf dem Server')
        s += p('Kopiere die Datei danach auf einen anderen Rechner, zum Beispiel mit ' + k('scp') + '. Viele Hoster bieten zusätzlich automatische Snapshots des ganzen Servers an; das ist eine gute Ergänzung.')
        s += h3('Zurückspielen')
        s += term('sudo systemctl stop backsaide2\nsudo mv /var/lib/backsaide2 /var/lib/backsaide2.alt\nsudo tar -C /var/lib -xf ~/backsaide2-JJJJ-MM-TT.tar\nsudo chown -R backsaide:backsaide /var/lib/backsaide2\nsudo systemctl start backsaide2')
    elif pf == 'MAC':
        s += h2('Zusätzlich: den ganzen Datenordner sichern')
        s += term('sudo launchctl bootout system /Library/LaunchDaemons/de.backsaide.server.plist\nsudo tar -C /usr/local/var -cf ~/backsaide2-$(date +%F).tar backsaide2\nsudo launchctl bootstrap system /Library/LaunchDaemons/de.backsaide.server.plist', 'Im Terminal')
        s += p('Die Datei liegt dann in deinem Benutzerordner. Kopiere sie zusätzlich auf ein anderes Laufwerk.')
        s += h3('Zurückspielen')
        s += term('sudo launchctl bootout system /Library/LaunchDaemons/de.backsaide.server.plist\nsudo mv /usr/local/var/backsaide2 /usr/local/var/backsaide2.alt\nsudo tar -C /usr/local/var -xf ~/backsaide2-JJJJ-MM-TT.tar\nsudo chown -R _backsaide:_backsaide /usr/local/var/backsaide2\nsudo launchctl bootstrap system /Library/LaunchDaemons/de.backsaide.server.plist', 'Im Terminal')
    else:
        s += h2('Zusätzlich: den ganzen Datenordner sichern')
        s += schritte('Dienste öffnen (' + k('services.msc') + '), Dienst „backsAIde“ beenden.', 'Im Task-Manager (Strg+Umschalt+Esc, Reiter „Details“) prüfen, dass kein ' + k('node.exe') + ' von backsAIde mehr läuft; sonst diesen Eintrag beenden.', 'Den Ordner ' + k('C:\\ProgramData\\backsAIde2\\data') + ' an einen sicheren Ort kopieren (externe Festplatte, Netzlaufwerk).', 'Dienst „backsAIde“ wieder starten.')
        s += h3('Zurückspielen')
        s += schritte('Dienst „backsAIde“ beenden und prüfen, dass kein ' + k('node.exe') + ' von backsAIde mehr läuft.', 'Den Ordner ' + k('C:\\ProgramData\\backsAIde2\\data') + ' umbenennen, zum Beispiel in ' + k('data.alt') + '.', 'Deine Sicherung als ' + k('C:\\ProgramData\\backsAIde2\\data') + ' zurückkopieren.', 'Den Installer noch einmal starten (er stellt die Rechte des Ordners richtig ein und behält deine Daten) oder den Dienst „backsAIde“ starten.')
        s += p('Die Windows Server-Sicherung oder deine übliche Sicherungssoftware kann den Ordner auch automatisch sichern.')
    s += merke('Eine Sicherung, die am selben Gerät hängt, hilft nicht bei Brand oder Diebstahl. Lege ab und zu eine Kopie an einen anderen Ort. Deine Schlüssel hebst du getrennt davon auf.')
    return s

def kap_update(pf):
    s = h2('Programm-Update')
    s += p('Unter <b>Menü, Einstellungen, Reiter „Update“</b> klickst du auf <b>„Nach Update suchen“</b>. Nur dann fragt dein Server bei GitHub nach einer neueren Version. Gibt es eine, klickst du auf <b>„Jetzt installieren“</b> und bestätigst.')
    s += ul('Installiert wird nur eine Datei mit gültiger <b>digitaler Signatur</b> des Rechteinhabers.', 'Der Server tauscht das Programm und startet neu. Deine Notizen bleiben unberührt. Danach ist er gesperrt, bis sich ein Admin anmeldet (wie nach jedem Neustart).', 'Startet das neue Programm dreimal nicht, kehrt der Dienst von selbst zur alten Version zurück.', 'Ohne Knopfdruck fragt der Server nie nach Updates, außer du schaltest das automatische Update ein (unten).')
    s += tipp('<b>Notizen bei Updates nie anfassen lassen.</b> Ein Update tauscht nur das Programm, deine Notizen bleiben, wie sie sind. Lässt du Claude oder einen anderen KI-Helfer Software bauen, aktualisieren oder ändern, gib ihm diese Regel fest mit, zum Beispiel in deiner ' + k('CLAUDE.md') + ': „Greife bei Updates oder Änderungen einer Software nie bereits erstellte Notizen oder Dateien mit Einträgen von backsAIde, Obsidian oder anderen Second-Brain-Programmen an. Prüfe vor jedem Update, ob die neue Software Notizen, Ordner oder das Speicherformat verändert, damit diese Regel eingehalten wird.“ Das gilt genauso für Obsidian und andere Notiz-Programme.')
    s += was_ist_neu()
    s += auto_update(pf)
    s += h2('Signaturprüfung bei jedem Start')
    wo = {'PI': k('/usr/local/lib/backsaide2'), 'LX': k('/usr/local/lib/backsaide2'), 'MAC': k('/usr/local/lib/backsaide2'), 'MS': 'dem Ordner ' + k('C:\\ProgramData\\backsAIde2\\bin')}[pf]
    s += p('Vor <b>jedem Start</b> prüft ein eigenes Startprogramm des Dienstes Prüfsumme und Signatur des Programms. Das Startprogramm, die Prüfung und der öffentliche Schlüssel liegen in ' + wo + ', den nur der Administrator ändern kann. Ein verändertes Programm startet nie: Gibt es ein signiertes Vorgänger-Programm, nimmt der Dienst dieses, sonst bleibt er aus und meldet im Protokoll „no valid signature“.')
    s += p('<b>Abhilfe in diesem Fall:</b> backsAIde mit dem Installer noch einmal installieren. Deine Daten bleiben dabei erhalten.')
    s += h2('Node.js 22.13 oder neuer')
    s += p('Seit 7.5 braucht backsAIde Node.js 22.13 oder neuer. Läuft dein Server noch mit einem älteren Node.js, zeigt die Update-Seite statt „Jetzt installieren“ einen Hinweis, und der Server lehnt das Update ab, bevor er etwas verändert. Abhilfe: den Installer von backsAIde noch einmal ausführen. Er richtet Node.js 22 ein, die Daten bleiben erhalten. Danach das Update installieren.')
    if pf in ('LX', 'MAC', 'MS'):
        s += h2('Nach dem Update auf 8.2: einmal den Installer starten')
        s += p('Läuft backsAIde hinter deinem eigenen Webserver, wird das Geheimnis zwischen Webserver und backsAIde (Kapitel 4) erst eingerichtet, wenn du den Installer der neuen Version noch einmal laufen lässt. Bis dahin läuft alles wie vorher, mit einer Warnung im Protokoll.')
    if pf in ('PI', 'LX'):
        s += systemteile(pf)
    s += h2('Rechner-Agent und Handy-App')
    s += ul('<b>Handy-App:</b> Meldet die App eine neue Version, öffne im Handy-Browser deine Adresse mit ' + k('/download') + ' und installiere die neue App über die alte. Deine Notizen bleiben erhalten.', '<b>Rechner-Agent</b> (für das Agenten-Cockpit auf deinem PC): neuen Installer ' + k('backsAIde-Rechner-<Version>-Setup.exe') + ' ausführen. Er ersetzt die alte Fassung, die Kopplung bleibt.')
    s += h2('Zertifikat')
    s += p({'PI': 'Das HTTPS-Zertifikat erneuert der Pi selbst. Du musst nichts tun. Im Heimnetz-Modus stellt er sein Zertifikat ohnehin selbst aus.', 'LX': 'Ohne eigenen Webserver erneuert der Server das Zertifikat selbst (Port 80 muss erreichbar bleiben). Mit eigenem Webserver kümmert sich dessen Zertifikats-Programm (zum Beispiel certbot) darum.', 'MAC': 'backsAIde prüft zweimal am Tag und erneuert das Zertifikat 30 Tage vor Ablauf selbst. Port 80 muss dafür erreichbar bleiben.', 'MS': 'backsAIde prüft zweimal am Tag und erneuert das Zertifikat 30 Tage vor Ablauf selbst. Port 80 muss dafür erreichbar bleiben. Mit IIS kümmert sich dessen Zertifikats-Programm darum.'}[pf])
    s += p('Klappt die Erneuerung nicht, siehst du das im Zustand (Kapitel „Datensicherung“): Unter 25 Tagen Restlaufzeit gibt es einen Hinweis.')
    return s

def entfernen_verbindungen():
    """Vor dem Entfernen: Verbindungen trennen, solange der Server noch läuft (alle Plattformen, auch NAS)."""
    s = h2('Zuerst: Verbindungen trennen, solange der Server läuft')
    s += p('Mach diese Schritte, bevor du den Server entfernst. Danach ist er nicht mehr erreichbar und kann nichts mehr widerrufen.')
    s += schritte('<b>Sicherung herunterladen</b> (Menü, Über backsAIde und Export, Sicherung) und, wenn du zu einem anderen Programm umziehst, den <b>Export</b> als ZIP (Menü, Über backsAIde und Export). Beides ist dein Weg zurück.',
                  '<b>Claude-Verbindungen entfernen:</b> in backsAIde unter Menü, Schlüssel, Reiter „Claude“, Abschnitt „Was Claude darf“, bei jeder Karte „Entfernen“. In Claude selbst unter Einstellungen, Konnektoren den Konnektor backsAIde entfernen. In Claude Code am PC: ' + k('claude mcp remove backsaide --scope user') + '.',
                  '<b>Rechner-Agent am PC:</b> vorher im Symbol „Entkoppeln …“ wählen (dann widerruft der Server die Schlüssel dieses Rechners), danach Windows-Einstellungen › Apps › ' + k('backsAIde Rechner') + ' › Deinstallieren. Die Kopplungsdaten (' + k('%APPDATA%\\backsAIde-Rechner') + ') und dein Arbeitsordner (' + k('%USERPROFILE%\\backsAIde-Arbeit') + ') bleiben; lösche sie bei Bedarf selbst.',
                  '<b>Handy-App:</b> in backsAIde unter Menü, Schlüssel, Reiter „Geräte“ das Handy sperren, dann die App am Handy wie jede andere App deinstallieren. Am iPhone das Symbol auf dem Home-Bildschirm löschen.',
                  '<b>Andere Mitglieder</b> rechtzeitig informieren, damit sie ihre Notizen exportieren können.')
    return s

def entfernen_aufraeumen(pf):
    s = h2('Danach aufräumen')
    punkte = ['<b>Authenticator-App:</b> den Eintrag „backsAIde“ löschen, wenn du den Server nicht mehr nutzt.',
              '<b>Heimnetz-Zertifikat</b> (falls installiert): wie im Kapitel 5 beschrieben entfernen.' if pf != 'NAS' else '<b>Reverse-Proxy:</b> die Regel für backsAIde im NAS löschen.']
    if pf == 'PI':
        punkte += ['<b>Router:</b> die Portfreigabe 443 (und bei WireGuard UDP 51820) zum Pi löschen.', '<b>ipv64.net:</b> die Domain löschen, wenn du sie nicht mehr brauchst. Die DynDNS-Meldung gehört zum Grundsystem des Pi und läuft sonst weiter, solange der Pi läuft.']
    else:
        punkte += ['<b>Router oder Hoster:</b> die Portfreigaben 443 und 80 zum Server löschen.', '<b>Domain:</b> den DNS-Eintrag für backsAIde löschen oder auf etwas anderes zeigen lassen.']
    s += ul(*punkte)
    s += merke('Notizen, die du behalten willst, hast du in der Sicherung (.bsa) und im Export (ZIP). Die Sicherung öffnet nur ein neuer backsAIde-Server mit deinem bisherigen Schlüssel; den Export öffnet zum Beispiel Obsidian direkt als Tresor.')
    return s

def kap_entfernen(pf):
    s = p('So entfernst du backsAIde wieder von deinem Gerät. <b>Deine Notizen bleiben ab Werk erhalten</b> (verschlüsselt), damit ein späterer Installer-Lauf sie wieder übernimmt. Gelöscht werden sie nur, wenn du es ausdrücklich bestätigst.')
    s += entfernen_verbindungen()
    s += h2('backsAIde vom Server entfernen')
    if pf in ('PI', 'LX'):
        if pf == 'PI':
            s += p('Du hast zwei Wege:')
            s += ul('<b>Der Pi war nur für backsAIde da:</b> Sicherung herunterladen (oben), Pi herunterfahren und die Speicherkarte neu beschreiben oder formatieren. Die verschlüsselten Notizen auf der Karte sind damit weg; deine Sicherung bleibt.', '<b>Der Pi soll weiterlaufen</b> (zum Beispiel für Homematic): Nimm den Deinstaller aus dem Linux-Paket ' + k(f'backsAIde-{VERSION}-Lx.tar.gz') + '. Er entfernt auf dem Pi auch die tägliche Sicherung und die Pi-Hilfsprogramme.')
            s += schritte('Kopiere das Linux-Paket auf den Pi, zum Beispiel über einen USB-Stick: Stick in den Pi, in der Remotedesktop-Sitzung im Dateimanager die Datei in deinen Benutzerordner ziehen.', 'Öffne am Pi ein Terminal und gib ein:')
            s += term(f'tar -xzf backsAIde-{VERSION}-Lx.tar.gz\ncd backsAIde-{VERSION}-Lx\nsudo bash uninstall.sh', 'Am Pi')
            s += p(k('sudo') + ' fragt nach dem Passwort für den Pi (Installation, Schritt 5).')
        else:
            s += p('Im entpackten Paket (dasselbe, mit dem du installiert hast, oder ein neueres):')
            s += term(f'cd backsAIde-{VERSION}-Lx\nsudo bash uninstall.sh', 'Auf dem Server')
        s += schritte('„Weiter?“: ' + k('j') + '.', '„Auch alle Notizen und Sicherungen löschen?“: Willst du sie behalten, ' + k('n') + '. Nur wenn du ' + k('j') + ' sagst <b>und</b> die zweite Frage „Wirklich alle Notizen … löschen?“ ebenfalls mit ' + k('j') + ' beantwortest, werden sie gelöscht.', 'Der Deinstaller entfernt Dienste, Programm, Startprogramm, Einstellungen, Zertifikat und die gespeicherten Zugangsdaten für Let\'s Encrypt. Am Ende meldet er „backsAIde ist entfernt“.')
        s += p('<b>Was bleibt:</b> deine Notizen und Sicherungen in ' + k('/var/lib/backsaide2') + ' und ' + k('/var/backups/backsaide2') + ' (verschlüsselt; ein neuer Installer-Lauf übernimmt sie), Node.js in ' + k('/opt/nodejs') + ' (andere Programme könnten es nutzen) und die Arbeitsordner der Personen, die das Agenten-Cockpit nutzen (Konten ' + k('bsu-…') + '). Später löschen: ' + k('sudo rm -rf /var/lib/backsaide2 /var/backups/backsaide2') + '.')
        s += h3('Wenn du nginx selbst eingerichtet hast')
        s += p('Einen Webserver, den du selbst betreibst, fasst der Deinstaller nicht an. Er entfernt nur nginx-Dateien, die der Installer selbst angelegt hat. Bindet deine eigene nginx-Einstellung noch die Zeile ' + k('include /etc/backsaide/nginx-proxy-secret.conf;') + ' ein, lässt er diese Datei <b>leer stehen</b>, damit nginx und alle deine anderen Seiten weiterlaufen, und nennt dir die Datei mit der Zeile. Dann:')
        s += schritte('In der genannten Datei die Zeile ' + k('include /etc/backsaide/nginx-proxy-secret.conf;') + ' löschen (am besten gleich den ganzen Eintrag für backsAIde).', 'nginx prüfen und neu laden: ' + k('sudo nginx -t && sudo systemctl reload nginx') + '.', 'Zum Schluss: ' + k('sudo rm -rf /etc/backsaide') + '.')
        s += p('Am Ende prüft der Deinstaller nginx selbst und meldet „nginx-Prüfung: in Ordnung“ oder einen Fehler mit der Zeile, die du korrigieren musst. Bei Apache, Caddy oder Traefik entfernst du den Eintrag für backsAIde selbst. Ein Zertifikat, das certbot für backsAIde geholt hat, löschst du mit ' + k('sudo certbot delete --cert-name notizen.meine-firma.de') + '.')
    elif pf == 'MAC':
        s += p('Im entpackten Mac-Paket im Terminal:')
        s += term(f'cd ~/Downloads/backsAIde-{VERSION}-Mac\nsudo bash uninstall.sh', 'Im Terminal')
        s += schritte('„Weiter?“: ' + k('j') + '.', '„Auch alle Notizen und Sicherungen löschen?“: Willst du sie behalten, ' + k('n') + '. Gelöscht wird nur, wenn du auch die zweite Frage mit ' + k('j') + ' beantwortest.', 'Der Deinstaller entfernt den Dienst, das Programm, das eigene Node.js von backsAIde, die Einstellungen (mit dem Geheimnis für den Webserver) und die Protokolle.')
        s += p('<b>Was bleibt:</b> deine Notizen und Sicherungen in ' + k('/usr/local/var/backsaide2') + ' und ' + k('/usr/local/var/backsaide2-sicherung') + ' (verschlüsselt) und der versteckte Benutzer ' + k('_backsaide') + ', damit die Notizen ihm weiter gehören. Löschst du die Notizen mit, verschwindet auch der Benutzer. Später löschen: ' + k('sudo rm -rf /usr/local/var/backsaide2 /usr/local/var/backsaide2-sicherung') + '.')
        s += p('Einen Webserver, den du für backsAIde eingerichtet hast, fasst der Deinstaller nicht an: Entferne dort den Eintrag für backsAIde selbst (er zeigt auf ' + k('127.0.0.1:8484') + ' und enthält die Zeile mit ' + k('X-Backsaide-Proxy') + ') und lade den Webserver neu.')
    else:
        s += schritte('Im entpackten Paket ' + k('BacksAIde-Server-Deinstallieren.cmd') + ' doppelklicken und die Frage nach Administratorrechten mit „Ja“ beantworten.', '„Fortfahren?“: ' + k('j') + '. Der Deinstaller entfernt den Dienst „backsAIde“, die Firewall-Regeln und die Programmdateien (Ordner ' + k('bin') + ', ' + k('program') + ', ' + k('node') + ', ' + k('logs') + ').', 'Dann fragt er, ob auch deine Notizen gelöscht werden sollen. Willst du sie behalten, drückst du nur <b>Enter</b>. Nur wenn du genau ' + k('LÖSCHEN') + ' eintippst, löscht er den ganzen Ordner ' + k('C:\\ProgramData\\backsAIde2') + ' mit allen Notizen und Sicherungen.')
        s += p('<b>Was bleibt</b> (ohne LÖSCHEN): ' + k('C:\\ProgramData\\backsAIde2\\data') + ' mit deinen Notizen, ' + k('C:\\ProgramData\\backsAIde2\\sicherung') + ' mit den Sicherungen und, falls angelegt, das Geheimnis für den Webserver. Ein neuer Installer-Lauf übernimmt die Daten. Löschen kannst du den Ordner später als Administrator im Explorer.')
        s += p('Eine IIS-Website oder einen anderen Webserver, den du für backsAIde eingerichtet hast, entfernst du selbst (IIS-Manager: Website löschen). Ein Zertifikat von win-acme entfernst du dort.')
    s += entfernen_aufraeumen(pf)
    return s

def hilfe_fragen(pf):
    """Häufige Probleme. pf: PI, LX, MAC, MS oder NAS (dann nur die allgemeinen Fragen ohne Plattform-Angaben)."""
    log = PROTOKOLL.get(pf)
    logtext = (k(log) if pf != 'MS' else 'der Datei ' + k(log)) if log else 'dem Protokoll des Containers'
    fragen = [
        ('Die Adresse zeigt „Seite nicht erreichbar“.', 'Prüfe der Reihe nach: Läuft der Server? Stimmt die Portfreigabe im Router (443' + (', 80' if pf != 'PI' else '') + ')? Zeigt die Domain auf deine aktuelle Adresse? Teste mit dem Handy über Mobilfunk, nicht im eigenen WLAN. Im Heimnetz-Betrieb nimm die IP-Adresse statt des Namens.'),
    ]
    if pf in PROTOKOLL:
        fragen.append(('Der Browser warnt „Verbindung nicht sicher“.', 'Im Heimnetz-Betrieb ist das beim ersten Mal normal (Kapitel 5). Sonst fehlt das Zertifikat noch oder passt nicht zur Adresse. ' + {'PI': 'Warte nach dem ersten Start bis zu einer Stunde.', 'LX': 'Prüfe, ob Port 80 erreichbar ist, und sieh mit ' + k('sudo journalctl -u backsaide2 -n 50') + ' nach.', 'MAC': 'Prüfe, ob Port 80 erreichbar ist, und sieh in ' + k('/usr/local/var/log/backsaide2.log') + ' nach.', 'MS': 'Prüfe, ob Port 80 erreichbar ist, und sieh in ' + k('C:\\ProgramData\\backsAIde2\\logs') + ' nach. Ohne Zertifikat versucht backsAIde es nach 10 Minuten erneut, danach in größeren Abständen.'}[pf]))
    fragen += [
        ('Nach einem Neustart oder Stromausfall kommt niemand mehr hinein.', 'Nach jedem Neustart (auch nach einem Update) ist der Server gesperrt, bis sich ein <b>Admin</b> mit einem gültigen Schlüssel anmeldet. Das ist Absicht: Der Schlüssel zu den Daten liegt nie auf der Platte. Öffne als Admin die App oder melde dich im Browser an; danach kommen auch alle anderen wieder hinein. Mitglieder ohne Admin-Rechte können den Server nicht entsperren.'),
        ('„Der Schlüssel stimmt nicht.“', 'Achte auf Groß- und Kleinschreibung und auf Leerzeichen am Anfang oder Ende. Kopieren und Einfügen ist sicherer als Abtippen. Ab dem dritten Fehlversuch zeigt backsAIde, wie viele Versuche bleiben; ab dem fünften musst du von deiner Adresse aus immer länger warten (bis 60 Minuten). Bereits angemeldete Geräte sind nicht betroffen.'),
        ('„Der Code stimmt nicht.“ (Zwei-Faktor)', 'Prüfe die Uhrzeit deines Handys (automatische Zeit einschalten) und nimm den aktuellen Code. Jeder Code gilt nur einmal. Handy weg: einen deiner Notfall-Codes eingeben.'),
        ('Ich wurde im Browser abgemeldet.', 'Nach 10 Minuten ohne Eingabe meldet backsAIde den Browser ab. Einfach neu anmelden. Abschalten kannst du das unter Einstellungen, Sitzung (mit Zwei-Faktor, auf eigene Gefahr).'),
        ('Ein neuer Schlüssel wird abgelehnt: „mehr geht für ein Mitglied nicht“.', 'Du hast schon 30 Geräte und Claude-Verbindungen. Sperre unter Menü, Schlüssel ein Gerät, das du nicht mehr brauchst (dort steht „zuletzt benutzt“), und versuche es noch einmal.'),
    ]
    if pf != 'PI':
        fragen.append(('Notizen öffnen sehr langsam, das Agenten-Cockpit öffnet gar nicht.', 'Dein Webserver reicht die Live-Verbindungen (WebSocket) nicht durch. ' + {'NAS': 'Schalte im Reverse-Proxy des NAS „WebSocket“ ein (Kapitel 4).', 'MS': 'Bei IIS: Funktion „WebSocket-Protokoll“ einschalten. Bei nginx: den ' + k('map') + '-Block und die Zeilen ' + k('Upgrade') + ' und ' + k('Connection') + ' ergänzen. Bei Apache: ' + k('upgrade=websocket') + ' (Kapitel 4).'}.get(pf, 'Bei nginx: den ' + k('map') + '-Block und die Zeilen ' + k('proxy_set_header Upgrade') + ' und ' + k('Connection') + ' ergänzen. Bei Apache: ' + k('upgrade=websocket') + ' und das Modul proxy_wstunnel (Kapitel 4).') + ' Danach den Webserver neu laden. Läuft backsAIde ohne eigenen Webserver, liegt es nicht daran: dann Verbindung und Protokoll prüfen.'))
    if pf in ('LX', 'MAC', 'MS'):
        fragen.append(('Im Protokoll steht „Warnung: BSA_TRUST_PROXY=1 ohne BSA_PROXY_SECRET_FILE“.', 'backsAIde läuft hinter deinem Webserver, aber noch ohne das Geheimnis (Kapitel 4). Es funktioniert, ist aber weniger geschützt. Abhilfe: die Zeile mit ' + k('X-Backsaide-Proxy') + ' in deinen Webserver eintragen, ihn neu laden, den Installer noch einmal starten und die Frage nach der Zeile mit ' + k('j') + ' beantworten. Das Protokoll findest du mit ' + logtext + '.'))
        fragen.append(('Seit dem Einschalten des Geheimnisses sperrt ein falscher Schlüssel alle aus, oder bei der Claude-Bestätigung steht die Adresse des Servers statt deiner.', 'Dann kommt das Geheimnis beim Server nicht richtig an (falscher Wert, Zeile vergessen, Webserver nicht neu geladen) oder die Datei ist nicht lesbar (im Protokoll: „BSA_PROXY_SECRET_FILE ist nicht lesbar oder zu kurz“). backsAIde vertraut dann keiner weitergegebenen Adresse und behandelt alle Besucher gleich. Prüfe die Zeile im Webserver, lade ihn neu oder starte den Installer noch einmal; er legt ein gültiges Geheimnis an und zeigt den Eintrag neu.'))
    fragen += [
        ('Claude sagt, es kann backsAIde nicht erreichen.', 'Dein Server muss über HTTPS auf Port 443 aus dem Internet erreichbar sein (im reinen Heimnetz geht der Konnektor nicht, Kapitel 5). Prüfe den Konnektor in Claude (Einstellungen, Konnektoren) und die Werkzeug-Genehmigungen. Notfalls Konnektor trennen und neu verbinden.'),
        ('Claude fragt bei jedem Zugriff nach.', 'Gib die Werkzeug-Genehmigungen: in Claude unter Einstellungen, Konnektoren, backsAIde, „Immer erlauben“.'),
        ('Das Agenten-Cockpit meldet, dass der Rechner nicht verbunden ist.', 'Der Rechner-Agent auf deinem PC läuft nicht oder hat die Verbindung verloren (nach einem Tag warnt der Zustand). Prüfe: Ist der PC an und unten rechts das backsAIde-Symbol zu sehen? Rechtsklick auf das Symbol zeigt den Status; „Neu starten“ hilft meist. Fehlt das Symbol, starte „backsAIde Rechner“ aus dem Startmenü und schalte im Symbol-Menü „Mit Windows starten“ ein. Hilft das nicht, kopple den Rechner neu (Menü, Schlüssel, Reiter „Gerät verbinden“, „Rechner für den Agenten“). Das Protokoll liegt in ' + k('%LOCALAPPDATA%\\backsAIde-Rechner.log') + '.'),
        ('Claude darf auf meinem PC keine Befehle ausführen.', 'Seit 8.2 sind Befehle am Rechner-Agenten ab Werk gesperrt (seit 8.6.0 PowerShell und Bash gemeinsam). Erlauben kannst du sie nur am PC selbst: Rechtsklick auf das Symbol, „Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)“. Es gilt ab der nächsten Sitzung. Vor jeder neuen Sitzung fragt das Cockpit außerdem nach dem aktuellen Code deiner Authenticator-App.'),
        ('Ein E-Mail-Postfach meldet „Anmeldung abgelehnt“.', 'Viele Anbieter verlangen für fremde Programme ein eigenes <b>App-Passwort</b> statt deines normalen Passworts (zum Beispiel AOL, und alle Anbieter mit eingeschalteter Zwei-Faktor-Anmeldung). Bei GMX und WEB.DE muss im Webmail „POP3- und IMAP-Zugriff erlauben“ eingeschaltet sein; GMX schaltet das nach längerer Pause wieder ab. Outlook.com und Hotmail gehen nicht; richte dort eine Weiterleitung an ein anderes Postfach ein und trage dieses ein. Einen Mail-Server im eigenen Heimnetz lässt backsAIde zum Schutz nicht zu, auch ein Admin kann das nicht freischalten. Dein Weg: Lass den eigenen Mail-Server die Mails an ein Postfach bei einem Anbieter im Internet weiterleiten (zum Beispiel GMX, WEB.DE oder mail.de) und trage dieses Postfach in backsAIde ein.'),
        ('Die App gleicht nicht ab.', 'Prüfe die Serveradresse in der App (https://…, ohne /download). Erlaube der App im Akku-Menü des Handys, im Hintergrund zu laufen.'),
        ('Ich habe alle Schlüssel verloren.', 'Reserveschlüssel benutzen (Anmeldeseite, „Schlüssel verloren?“). Ohne ihn: Notausgang direkt am Server (nächster Abschnitt).'),
    ]
    return fragen

def notausgang(pf):
    """Koppelcode und Notfallcode direkt am Server (Plattform-Befehle)."""
    s = h2('Alle Schlüssel verloren: Notausgang am Server')
    s += p('Solange der Server läuft und entsperrt ist (seit dem letzten Neustart hat sich schon einmal ein Admin angemeldet), erzeugst du direkt am Server einen <b>Koppelcode</b> für ein neues Gerät:')
    s += term(SERVERBEFEHL[pf] + 'pair', WO_BEFEHL[pf])
    if pf in ('PI', 'LX'):
        s += p('Meldet der Befehl, dass Node.js zu alt ist, schreibst du ' + k('/usr/local/bin/node') + ' statt ' + k('node') + '.')
    # 9.1.12: owner asked why no authenticator code was asked; it is on purpose.
    s += p('Dieser Koppelcode führt <b>ohne Code aus der Authenticator-App</b> ins Konto. Das ist Absicht: Er soll gerade dann helfen, wenn das Handy samt Authenticator-App weg ist. Darum kann ihn nur erzeugen, wer auf dem Server Befehle ausführt. Öffne die Anmeldeseite dabei über die Adresse deines Servers, nicht über seine IP-Adresse, sonst lehnt der Server das Koppeln ab.')
    s += p('Hast du auch den Reserveschlüssel verloren, erzeugst du mit demselben Befehl, nur mit ' + k('emergency-code') + ' statt ' + k('pair') + ' am Ende, einen <b>Notfallcode</b>. Niemand sonst kann ihn erzeugen, auch nicht die Entwickler von backsAIde. Er gilt 24 Stunden und nur einmal. Gib ihn auf der Anmeldeseite unter „Schlüssel verloren?“ ein. Daraus entsteht ein Reserveschlüssel, der erst <b>nach 48 Stunden</b> gilt; in dieser Zeit sehen alle angemeldeten Geräte einen Hinweis und können abbrechen.')
    s += achtung('Nach einem <b>Neustart</b> ist der Server gesperrt, bis sich ein Admin mit einem gültigen Schlüssel anmeldet. Dann helfen weder Koppelcode noch Notfallcode, nur ein gültiger Schlüssel oder der Reserveschlüssel. Starte den Server deshalb nicht neu, solange du keinen Schlüssel hast.')
    return s

def kap_hilfe(pf):
    s = p('Die häufigsten Probleme und was du tun kannst.')
    s += faq(hilfe_fragen(pf))
    s += notausgang(pf)
    s += h2('Hilfe bekommen')
    s += p('Schreibe an ' + k('info@backsaide.de') + '. Nenne deine Server-ID (Menü, Über backsAIde und Export), deine Plattform (' + PLATTFORMEN[pf]['titel'] + '), die Version und was du gemacht hast. Hilfreich sind die letzten Zeilen aus dem Protokoll. <b>Schicke niemals deinen Zugangsschlüssel, Reserveschlüssel, Notfall-Codes oder das Geheimnis für den Webserver</b>, auch nicht auf Nachfrage.')
    return s

def kap_recht(pf):
    s = p('backsAIde ist freie Software unter der GNU Affero General Public License, Version 3 oder (nach deiner Wahl) jeder späteren Version (Datei ' + k('LICENSE.txt') + ' im Paket, Urheberhinweis in ' + k('NOTICE') + ', Quellcode unter ' + k('https://github.com/backsAIde/backsAIde') + '). Du darfst es nutzen, weitergeben und ändern, privat wie geschäftlich, ohne Gebühr. Für die Nutzung musst du der Lizenz nicht zustimmen; sie wird dir zur Kenntnis gegeben. Es gelten außerdem die Datenschutzhinweise (' + k('DATENSCHUTZ.md') + ').')
    s += p('<b>Gewährleistung und Haftung:</b> backsAIde wird unentgeltlich und ohne Gewährleistung überlassen, soweit gesetzlich zulässig (AGPL Abschnitte 15 und 16). Die gesetzliche Haftung für Vorsatz und grobe Fahrlässigkeit, für Schäden an Leben, Körper oder Gesundheit und nach dem Produkthaftungsgesetz bleibt unberührt. Es gibt kein Support-Versprechen; Updates erscheinen freiwillig, ohne Zusage.')
    s += h2('Impressum und Datenschutz deines Servers')
    s += p('Dein Server zeigt eigene Rechtsseiten: ' + k('/legal/impressum') + ', ' + k('/legal/datenschutz') + ' und ' + k('/legal/bedingungen') + ' (der Lizenztext der GNU AGPL-3.0), verlinkt auch in der Fußzeile der Download-Seite. Sie nutzen deine Betreiber-Angaben aus der ersten Anmeldung. Bei einer Privatperson steht öffentlich nur „Privater Server“, bis du das Impressum einschaltest (Menü, Über backsAIde und Export, Betreiber). Die mitgelieferten Texte sind Entwürfe; prüfe sie für deinen Fall.')
    if pf == 'PI':
        geladen = ('Bei der Einrichtung und im laufenden Betrieb verbindet sich der Pi mit Diensten Dritter: Er lädt Programme aus den Paketquellen von Debian und Raspberry Pi OS, Node.js von nodejs.org, Google Chrome und Claude Code, der Installer lädt die backsAIde-Dateien von GitHub. Nur bei „auch unterwegs“ holt und erneuert er das HTTPS-Zertifikat bei Let\'s Encrypt und meldet laufend seine Internet-Adresse an ipv64.net (DynDNS). Hast du Claude Desktop, Homematic oder WireGuard mitinstallieren lassen, lädt der Pi auch dafür Bausteine. Diese Dienste sehen dabei die Adresse deines Servers.')
    else:
        geladen = ('Bei der Einrichtung werden Programme und Zertifikate von Dritten geladen (zum Beispiel GitHub, nodejs.org, Let\'s Encrypt). Diese sehen dabei die Adresse deines Servers. Auch später erneuert der Server das HTTPS-Zertifikat selbsttätig, und eine Update-Suche fragt bei GitHub nach.')
    s += h2('Deine Rolle und deine Daten')
    s += ul('Du bist <b>Betreiber</b> deines Servers und damit Verantwortlicher für die Daten darauf, auch für die Daten der Mitglieder, denen du Zugang gibst. Der Rechteinhaber betreibt deinen Server nicht, hat keinen Zugriff auf deine Notizen und kann sie nicht entschlüsseln.', 'Das Programm sendet von sich aus keine Daten an den Rechteinhaber. Es gibt keine Telemetrie, keine Werbung, keine Nutzungsstatistik und keine Lizenzabfrage über das Internet.', geladen, 'Was Claude aus deinen Notizen und freigegebenen Postfächern liest, geht an Anthropic. In geteilten Tresoren ist Claude deshalb ab Werk aus.', 'Verwendete Bausteine anderer Hersteller und ihre Lizenzen stehen in ' + k('LIZENZEN.md') + '.')
    s += p('Marken: Raspberry Pi ist eine Marke der Raspberry Pi Ltd. Claude ist eine Marke der Anthropic, PBC. Apple, Mac, macOS, iPhone und Safari sind Marken der Apple Inc. Microsoft, Windows und IIS sind Marken der Microsoft Corporation. Android und Chrome sind Marken der Google LLC. Let\'s Encrypt ist eine Marke der ISRG. Node.js ist eine Marke der OpenJS Foundation. FRITZ!Box ist eine Marke der AVM GmbH (FRITZ! Technology). Weitere genannte Namen (zum Beispiel ipv64.net, DuckDNS, Cloudflare, deSEC, Google Authenticator, Microsoft Authenticator, Aegis, 2FAS, Obsidian, AOL, GMX, WEB.DE, mail.de, Outlook.com, Homematic, debmatic, WireGuard, Uptime Kuma, nginx, Apache, Caddy, Traefik, Docker, Homebrew, win-acme, certbot) gehören ihren jeweiligen Inhabern. Alle Marken und Namen werden nur beschreibend genannt; backsAIde steht in keiner Verbindung zu diesen Unternehmen.')
    s += h2('Dienste und Programme anderer Anbieter')
    s += p('Dieses Handbuch nennt Dienste und Programme anderer Anbieter (zum Beispiel ipv64.net, Hoster, Router, Authenticator-Apps, Webserver, win-acme, Homebrew, certbot) nur als Beispiele. backsAIde steht in keiner Verbindung zu diesen Anbietern. Für deren Angebote, Bedingungen, Kosten und Datenschutz sind allein die Anbieter verantwortlich; prüfe sie selbst, bevor du sie nutzt. Menüs anderer Programme und Geräte können je nach Version anders aussehen als hier beschrieben.')
    s += h2('Sicherheitslücken melden')
    s += p('Hast du eine Sicherheitslücke in backsAIde gefunden, melde sie bitte vertraulich an ' + k('info@backsaide.de') + ' mit dem Betreff „Sicherheit“ (Einzelheiten in ' + k('SECURITY.md') + ' im Quellcode). Schicke dabei keine Zugangsschlüssel. Behobene Lücken kommen als signiertes Update (Kapitel „Updates“).')
    s += h2('Hinweise zu diesem Handbuch')
    s += p('Die Angaben wurden sorgfältig am Programm geprüft. Maßgeblich sind die Lizenz- und Nutzungsbedingungen; gesetzliche Rechte, insbesondere als Verbraucher, bleiben unberührt. Dieses Handbuch ist keine Rechtsberatung, etwa zur Frage, ob du für deinen Server ein Impressum brauchst.')
    s += p('Rechteinhaber: Timo Kaepplinger, ' + k('info@backsaide.de') + ', Impressum auf backsaide.de.')
    return s

def kap_zugriff_pi(pf):
    s = p('Bevor du weitermachst, prüfe einmal, ob alles erreichbar ist.')
    s += h2('Bei „auch unterwegs“')
    s += schritte('Schalte am Handy das <b>WLAN aus</b>, damit es über Mobilfunk geht.', 'Öffne im Handy-Browser deine Adresse, zum Beispiel ' + k('https://meinpi.ipv64.net') + '.', 'Erscheint die Seite von backsAIde mit dem Schloss in der Adresszeile, ist alles richtig.')
    s += p('Klappt es nicht: Warte noch etwas (bis zu 60 Minuten nach dem Einschalten), prüfe die Portfreigabe 443 im Router und ob der Pi im Router als verbunden angezeigt wird. Kommst du über Mobilfunk gar nicht durch (zum Beispiel wegen DS-Lite), nutze backsAIde nur zu Hause (Kapitel 5).')
    s += h2('Bei „nur zu Hause“')
    s += p('Öffne am PC im selben WLAN ' + k('https://backsaide.local') + ' oder die IP-Adresse des Pi aus der Geräteliste deines Routers. Die Browser-Warnung beim ersten Mal ist normal (Kapitel 5).')
    s += p('Einen eigenen Webserver vor backsAIde sieht der Pi-Installer nicht vor; das Kapitel „Mit vorhandenem Webserver“ entfällt deshalb hier. Brauchst du das, nimm einen Linux-Rechner mit dem Paket „Lx“.')
    return s

# ---------------------------------------------------------------- Zusammensetzen
BENUTZER_MODULE = ('kap_arbeiten', 'kap_team_claude')

# ---------------------------------------------------------------- 8.3.0: neue Bausteine (auch für das NAS-Handbuch)
def neu_830(pf):
    """Kurzer Überblick über 8.3 am Ende der Einleitung. pf 'NAS' lässt das Cockpit auf dem Server weg."""
    s = h2('Neu in Version 8.3')
    punkte = ['<b>„Was ist neu“:</b> Nach einem Update siehst du einmal, was sich geändert hat (Kapitel „Updates“).',
              '<b>Automatisches Update</b> auf Wunsch, nachts und nur mit Einwilligung des Besitzers (Kapitel „Updates“).',
              '<b>Lebenszeichen und Alarm:</b> Dein Server meldet sich bei einem Überwachungsdienst. Fällt er aus, bekommst du Bescheid (Kapitel „Datensicherung“).']
    if pf in ('PI', 'LX'):
        punkte += ['<b>Heimnetz für das Agenten-Cockpit:</b> Der Besitzer kann einzelnen Personen erlauben, dass Claude Geräte im Heimnetz erreicht (Kapitel „Agenten-Cockpit und Rechner-Agent“).',
                   '<b>Systemteile des Cockpits</b> kommen mit dem Update. Eingespielt werden sie mit einem festen Befehl des Admins (Kapitel „Updates“).']
    punkte += ['Ein Neustart des Servers dauert nur noch wenige Sekunden (vorher hing er manchmal bis zu 90 Sekunden).',
               'Das „AI“ im Namen backsAIde ist in der Oberfläche überall farbig.']
    s += ul(*punkte)
    return s

def was_ist_neu():
    s = h2('„Was ist neu“ nach einem Update (seit 8.3)')
    s += p('Nach einem Update zeigt backsAIde jeder Person beim nächsten Öffnen <b>einmal</b> ein Fenster <b>„Was ist neu“</b>. Oben steht, ob es ein <b>„Sicherheitsupdate“</b> ist, <b>„Neue Funktionen“</b> bringt oder beides. Hast du mehrere Versionen verpasst, stehen alle zusammen darin.')
    s += ul('<b>„Verstanden“</b> schließt das Fenster. Für diese Version kommt es nicht wieder.',
            'Später findest du die Hinweise unter <b>Menü, „Über backsAIde und Export“, „Was ist neu“</b>.',
            'Der Server merkt sich nur, bis zu welcher Version du die Hinweise gesehen hast. Dabei geht nichts an Dritte.')
    return s

def auto_update(pf):
    s = h2('Automatisches Update (seit 8.3)')
    s += p('Auf Wunsch installiert dein Server Updates selbst. Ab Werk ist das <b>aus</b>. Einschalten kann es nur der <b>Besitzer des Servers</b>, im Browser.')
    s += schritte('Öffne <b>Menü, Einstellungen, Reiter „Update“</b>, Abschnitt <b>„Automatisches Update“</b>.',
                  'Lies den Text und setze das Häkchen <b>„Ich bin einverstanden, dass dieser Server einmal am Tag bei GitHub (USA) nach Updates fragt …“</b>. Das ist deine Einwilligung.',
                  'Klicke auf <b>„Einschalten“</b>. Es erscheint „Automatisches Update eingeschaltet.“')
    s += p('Danach gelten feste Regeln:')
    s += ul('Der Server fragt <b>höchstens einmal am Tag</b> bei GitHub nach. GitHub sieht dabei die Adresse deines Servers, sonst nichts.',
            'Installiert wird nur ein Update mit gültiger <b>Signatur</b>, das seit <b>mindestens 48 Stunden</b> veröffentlicht ist. So fällt ein fehlerhaftes Update vorher auf.',
            'Nur <b>nachts zwischen 3 und 5 Uhr</b> (Uhrzeit des Servers) und nur, wenn gerade <b>kein Terminal im Agenten-Cockpit</b> läuft. Sonst versucht er es in der nächsten Runde.',
            'Vorher macht der Server eine <b>frische Sicherung</b>. Klappt sie nicht, installiert er nichts.',
            'Startet die neue Version nicht, kehrt der Server von selbst zur alten zurück.',
            'Wie nach jedem Neustart ist der Server danach <b>gesperrt, bis sich ein Admin anmeldet</b>. Melde dich also am Morgen einmal an.')
    s += p('<b>Ausschalten:</b> an derselben Stelle auf <b>„Ausschalten“</b> klicken. Damit ist auch deine Einwilligung widerrufen, und der gespeicherte Zeitpunkt wird gelöscht. Von Hand kannst du weiterhin wie oben beschrieben nach Updates suchen.')
    s += tipp('Steht dort „Auf diesem Server nicht möglich“, ist die Update-Funktion abgeschaltet, oder der Dienst startet den Server nach einem Update nicht von selbst neu. Dann installierst du Updates weiter von Hand.')
    return s

def systemteile(pf):
    """8.3.0: Cockpit-Systemteile mit festem Admin-Befehl (nur Linux und Pi, dort gibt es das Cockpit auf dem Server)."""
    s = h2('Neue Systemteile für das Agenten-Cockpit (seit 8.3)')
    s += p('Das Agenten-Cockpit auf dem Server braucht ein paar <b>Systemteile</b>: einen Helfer, einen Starter und die Portregel. Sie stecken seit 8.3 signiert im Update. '
           'Der Server spielt sie aber <b>nie selbst</b> ein. Das ist Absicht: Selbst wer den Signierschlüssel stehlen würde, bekäme so keine Administratorrechte auf deinem Server.')
    s += p('Sind neue Systemteile da, zeigt die Verwaltung dem Admin einen Hinweis, und unter <b>Menü, Verwaltung, Reiter „Zustand“</b> steht bei <b>„Systemteile des Agenten-Cockpits“</b>: „neue Version bereit“. Dann:')
    wo = 'Auf dem Pi (Terminal)' if pf == 'PI' else 'Auf dem Server'
    s += schritte(('Öffne am Pi ein Terminal (per Remotedesktop oder SSH, siehe „Wartung am Pi“).' if pf == 'PI' else 'Verbinde dich per SSH mit dem Server.'),
                  'Gib <b>genau diesen Befehl</b> ein:' + term('sudo backsaide-systemteile', wo),
                  'Der Befehl prüft die Signatur an einer Kopie des Programms und spielt die Teile ein. Der Server läuft dabei weiter. Ein zweiter Aufruf meldet, dass alles schon auf dem neuesten Stand ist.')
    s += achtung('Führe nur genau den Befehl ' + k('sudo backsaide-systemteile') + ' aus, so wie er hier im Handbuch steht. Zeigt dir eine Seite, eine Mail oder ein Chat einen anderen oder längeren Befehl (zum Beispiel mit einer Webadresse, ' + k('curl') + ' oder weiteren Zeichen dahinter), führe ihn <b>nicht</b> aus. Ein gefälschter Server oder eine fremde Seite könnte so versuchen, an Administratorrechte zu kommen.')
    s += h3('Einmalig für Installationen von vor 8.3')
    s += p('Steht im Zustand „den Installer von backsAIde einmal erneut ausführen“, fehlt der Befehl noch. Der einfachste Weg: den Installer der neuen Version noch einmal laufen lassen (deine Daten bleiben erhalten). '
           'Ohne Neuinstallation legst du den Befehl einmal selbst an. Die Datei ' + k('backsaide-systemteile.sh') + ' liegt im Linux-Paket ' + k(f'backsAIde-{VERSION}-Lx.tar.gz') + ' im Ordner ' + k('files') + '. Im entpackten Paketordner:')
    s += term(f'cd backsAIde-{VERSION}-Lx/files\nsudo install -o root -g root -m 0755 backsaide-systemteile.sh /usr/local/sbin/backsaide-systemteile\nsudo backsaide-systemteile', wo)
    s += p('Bis dahin meldet der Heimnetz-Schalter „Systemteile älter als 8.3.0“.')
    return s

def lebenszeichen():
    s = h2('Lebenszeichen und Alarm (seit 8.3)')
    s += p('Dein Server kann sich <b>alle 5 Minuten</b> bei einem Überwachungsdienst melden, auch wenn er gesperrt ist. Bleibt die Meldung aus (Server aus, Stromausfall, Netz weg), schlägt der Dienst Alarm, zum Beispiel per Mail oder Nachricht aufs Handy. '
           'Zusätzlich schickt der Server kurze Alarme bei vielen Fehlanmeldungen, bei kritischem Zustand, bei einem fehlgeschlagenen Update und nach einem unerwarteten Neustart, höchstens einen je Art und Stunde. '
           'Die Meldungen enthalten <b>keine Namen, keine IP-Adressen und keine Inhalte</b>. Ab Werk ist das aus, einrichten kann es nur der <b>Besitzer des Servers</b>.')
    s += p('Passende Dienste sind <b>Healthchecks</b> (healthchecks.io oder ein eigener Healthchecks-Server) und <b>Uptime Kuma</b>.')
    s += schritte('Beim Dienst eine neue Prüfung anlegen. <b>Healthchecks:</b> neuen „Check“ mit 5 Minuten Abstand anlegen und seine Ping-Adresse kopieren. <b>Uptime Kuma:</b> neuen Monitor vom Typ „Push“ anlegen und die Push-Adresse kopieren.',
                  'In backsAIde <b>Menü, Verwaltung, Reiter „Zustand“</b> öffnen, Abschnitt <b>„Lebenszeichen und Alarm“</b>.',
                  'Bei <b>„Dienst“</b> Healthchecks oder Uptime Kuma (Push) wählen und die Adresse bei <b>„Ping-Adresse“</b> einfügen.',
                  'Den Text der Einwilligung lesen, das Häkchen setzen und <b>„Speichern“</b> klicken.',
                  '<b>„Test senden“</b> klicken. Es erscheint „Test gesendet, der Dienst hat ihn angenommen.“ Beim Dienst siehst du die erste Meldung. Ohne Test geht sie spätestens nach 5 Minuten raus.')
    s += ul('Die Adresse muss mit ' + k('https://') + ' beginnen. ' + k('http://') + ' geht nur zu einem Gerät im eigenen Heimnetz.',
            'Die Adresse liegt nur auf dem Server, nie im Browser, und wird nur gekürzt angezeigt.',
            '<b>Ausschalten:</b> im selben Abschnitt auf <b>„Abschalten“</b> klicken. Die Adresse wird gelöscht, danach geht nichts mehr raus.')
    s += tipp('Der Dienst sieht die Adresse deines Servers und die Uhrzeit jeder Meldung. Läuft dein eigener Uptime Kuma oder Healthchecks im Heimnetz, bleibt alles im Haus. Für einen Vereins- oder Firmenserver mit einem Konto bei healthchecks.io schließe mit dem Anbieter einen Vertrag zur Auftragsverarbeitung, soweit er einen anbietet.')
    s += merke('Statusadresse und Lebenszeichen ergänzen sich: Bei der Statusadresse fragt dein Überwachungsprogramm nach, beim Lebenszeichen meldet sich der Server selbst. Nur das Lebenszeichen merkt auch, wenn der Server ganz weg ist.')
    return s

def skill_installieren(pf):
    """8.2.3: Installations-Skill für Claude in den Paketen (Linux, Mac, Windows, NAS)."""
    pfad = {'LX': 'agenten-cockpit/skills/backsaide-installieren'}.get(pf, 'skills/backsaide-installieren')
    return tipp('Claude kann dir bei der Installation helfen. Im Paket liegt dafür der Skill ' + k(pfad) + '. Gib ihn Claude (zum Beispiel Claude Code am PC) und frag nach dem nächsten Schritt. Befehle mit ' + k('sudo') + ' oder als Administrator gibst du trotzdem selbst ein.')

def benutzer_kapitel(pf):
    """Die Kapitel zur Benutzung aus kap_arbeiten.py und kap_team_claude.py (für alle Plattformen gleich).
    KAPITEL ist dort eine Liste von (Titel, Inhalt); der Inhalt ist HTML oder eine Funktion, die pf bekommt."""
    import importlib
    liste = []
    for name in BENUTZER_MODULE:
        try:
            modul = importlib.import_module(name)
        except ModuleNotFoundError as e:
            if e.name != name:
                raise
            raise SystemExit(f'Handbuch: Das Kapitelmodul {name}.py fehlt in docs/handbuch. Es muss vor dem Bau da sein.') from None
        kap = getattr(modul, 'KAPITEL', None)
        if not kap:
            raise SystemExit(f'Handbuch: {name}.py hat keine Liste KAPITEL mit (Titel, Inhalt).')
        for titel, inhalt in kap:
            liste.append((titel, inhalt(pf) if callable(inhalt) else inhalt))
    return liste

def kapitel(pf):
    inst = {'PI': kap_installation_pi, 'LX': kap_installation_lx, 'MAC': kap_installation_mac, 'MS': kap_installation_ms}[pf]()
    liste = [
        ('Einleitung', kap_einleitung(pf) + neu_830(pf)),
        ('Begriffe einfach erklärt', kap_begriffe(pf)),
        ('Vorbereitung', kap_vorbereitung(pf)),
        ('Installation: ' + PLATTFORMEN[pf]['titel'], inst),
        ('Zugriff prüfen', kap_zugriff_pi(pf)) if pf == 'PI' else ('Mit vorhandenem Webserver', kap_webserver(pf)),
        ('Nur im Heimnetz', kap_heimnetz(pf)),
        ('Erste Anmeldung', kap_erste_anmeldung(pf)),
    ]
    liste += benutzer_kapitel(pf)
    liste += [
        ('Datensicherung', kap_sicherung(pf)),
        ('Updates', kap_update(pf)),
        ('backsAIde entfernen', kap_entfernen(pf)),
        ('Hilfe bei Problemen', kap_hilfe(pf)),
        ('Rechtliches und Kontakt', kap_recht(pf)),
    ]
    return liste
