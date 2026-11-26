# Agenten-Cockpit einrichten (backsAIde 7.1, ergänzt 7.2)

Claude Code direkt in backsAIde: im Browser, am Handy und in einem zweiten Fenster, mit Zugriff auf deine Notizen.
Claude läuft dabei auf deinem Server, jede Person in ihrem eigenen abgeschotteten Bereich, mit ihrem eigenen Claude-Abo.

Dauer: etwa 15 Minuten. Du brauchst: einen laufenden backsAIde-Server ab 7.1, Admin-Rechte, ein Claude-Abo (Pro oder
Max) je Person, die das Cockpit nutzt.

> Mit Claude statt von Hand: Der Skill `cockpit-einrichten` (Ordner `skills/` neben dieser Anleitung oder im
> Quellcode unter `docs/skills/`) führt dich Schritt für Schritt durch dasselbe. Befehle mit `sudo` gibst du selbst ein.

## 1. Linux-Server und Raspberry Pi (empfohlen)

**Wo die Dateien liegen:**
- Raspberry Pi (mit dem backsAIde-Installer eingerichtet): `/usr/local/share/backsaide2/agenten-cockpit/`
- Linux-Paket (`backsAIde-7.1.x-Lx.tar.gz`): Ordner `agenten-cockpit/` im entpackten Paket
- Quellcode: `deploy/linux/`

**a) Claude Code für alle installieren** (als normaler Benutzer, nicht als root):

```sh
curl -fsSL https://claude.ai/install.sh | bash
sudo install -m 0755 "$(readlink -f ~/.local/bin/claude)" /usr/local/bin/claude
```

**b) Benutzer-Kennung nachsehen:** im Browser unter Menü, Verwaltung, Reiter „Benutzer“: hinter „Kennung“ (16 Zeichen,
zum Beispiel `1eb77d6ea0170c3a`, daneben „Kopieren“). Eine Kennung je Person, die das Cockpit bekommt.

**c) Einrichtung starten** (im Ordner mit den Dateien aus „Wo die Dateien liegen“):

```sh
cd /usr/local/share/backsaide2/agenten-cockpit
sudo sh install-agenten-cockpit.sh <Benutzer-Kennung> [<weitere Kennung> …]
```

Das Skript legt ein Hilfsprogramm an, das nur ein eigener Starter-Dienst von root aufruft (seit 8.2 statt einer
sudo-Regel; der backsAIde-Dienst selbst behält dadurch seine volle Härtung), je Person ein eigenes Systemkonto (`bsu-…`), eine
Portregel (die Person erreicht auf dem Server nur ihre Notizen und DNS, nichts im Heimnetz) und gibt Claude Code frei.
Es darf jederzeit erneut laufen, zum Beispiel für eine neue Person. Am Ende meldet es, ob die Portregel aktiv ist.

**Update auf 8.2:** Der Installer (Linux-Paket, Raspberry Pi) erledigt das selbst, wenn das Cockpit eingerichtet ist.
Von Hand: `sudo sh install-agenten-cockpit.sh --update` im Ordner der Dateien. Bis dahin startet das Cockpit wie
bisher über sudo.

**Ab 8.2** sperrt die Portregel auch die öffentlichen Wege zurück ins Heimnetz: die eigenen globalen Adressen des
Servers, die globalen IPv6-Netze des Heimnetzes (das /64 jeder eigenen Adresse und geroutete Netze von /48 bis /128)
und die öffentliche IPv4-Adresse des Routers (Rückweg über die Portweiterleitung, „Hairpin“). Der Dienst
`backsaide-agents-addr` hält diese Listen aktuell, sobald sich Adressen oder Routen ändern (neues Präfix vom Anbieter),
und schlägt die Namen alle 10 Minuten neu nach. Die öffentliche IPv4-Adresse findet er ohne fremden Dienst nur über
die Namen des Servers (Namen im TLS-Zertifikat, `BSA_PUBLIC_URL`). Hat dein Server keinen solchen Namen, trag die
Adresse oder deinen DynDNS-Namen zeilenweise in `/etc/backsaide/agents-block.conf` ein. Ohne IPv6 (auch ganz
abgeschaltet) bleiben die IPv6-Listen leer, das Cockpit startet wie gewohnt. Prüfen mit
`sudo nft list set inet backsaide_agents home6` und `journalctl -u backsaide-agents-addr`.

**Nach einem Update auf 7.6 oder neuer** das Skript einmal erneut laufen lassen: Das Hilfsprogramm kennt seit 7.6 die
Projekte (Claude startet direkt in `~/arbeit/<Projekt>`). Mit dem alten Hilfsprogramm starten Projekte auf dem Server
nicht, alles andere läuft weiter.

## 2. Windows-Server (nur für dich allein oder vertraute Personen)

Windows kann die Personen nicht voneinander trennen. Deshalb ist das Cockpit dort gesperrt, bis der Admin es bewusst
erlaubt:
1. Claude Code auf dem Server installieren (`irm https://claude.ai/install.ps1 | iex` in PowerShell).
2. Einstellungen, Erweiterungen, Abschnitt „Server-Admin: besondere Rechte“: „Terminal und Programme ohne Trennung der Personen erlauben“
   einschalten und unter „Freigegebene Programme“ den Namen `claude` mit dem vollständigen Pfad zu `claude.exe`
   eintragen.

Alles läuft dann mit den Rechten des Server-Programms. Für einen Server mit mehreren Personen: Linux nehmen.

## 3. Freigeben und einschalten (alle Systeme)

1. **Admin:** Einstellungen, Erweiterungen, Abschnitt „Server-Admin: besondere Rechte“: beim Agenten-Cockpit ein
   Häkchen bei jeder Person setzen, die es nutzen darf.
2. **Jede Person:** Einstellungen, Erweiterungen: Agenten-Cockpit „Einschalten …“, die Rechte lesen und bestätigen.
3. **Öffnen:** Knopf ✦ in der Symbolleiste links (seit 7.2) oder Befehlsliste (Strg+P), „Ansicht öffnen: Agenten-Cockpit“.

## 4. Erster Start

1. Im ersten Reiter „Claude“ erscheint ein Anmelde-Link: anklicken, auf claude.ai „Autorisieren“ drücken, den Code
   kopieren und ins Terminal einfügen (Strg+V).
2. „Yes, I trust this folder“ wählen (nur beim ersten Mal; Claude arbeitet im Ordner `arbeit` deines Bereichs).
3. Unten bei Skills „Skill-Paket einrichten“: legt neun fertige Skills an (morgen-briefing, tagesplan, wochenplan,
   notiz-anlegen, recherche, zusammenfassen, uebergabe, erklaer-mir, council). Eigene Skills gleichen Namens bleiben unverändert.
4. Optional bei Konto „Statuszeile“: Claude richtet unten eine Zeile mit Modell, Denkstufe, Modus und Kontext ein.

## Was das Cockpit kann

- Mehrere Reiter mit Claude Code, eigenen Agenten oder einer Befehlszeile; umbenennen; Sitzungen laufen beim Neuladen
  weiter; eigenes Fenster für den zweiten Bildschirm.
- Steuerleiste ↑ ↓ ↵ Tab, Modus wechseln, Ja, Nein, Anhalten (auch am Handy ohne Pfeiltasten).
- Befehle für Claude in Gruppen: Modell, Denkstufe, Planen, Kontext, Kompakt, Rückgängig, Kurzfassung, Fortsetzen,
  Änderungen, Verbrauch (Abo-Grenzen), Status, Rechte, Statuszeile, Plugins, MCP, Skills, Gedächtnis, Hilfe.
- Arbeitsordner je Reiter unter `~/arbeit`, „Aktive Notiz einfügen“, Schnellstart für eigene Befehle, Skills, Agenten.
- Briefing-Kachel (Notiz `Agenten/Briefings/<Datum>.md`) mit „Briefing erstellen“ und „Hiermit weiterarbeiten“.
- Verlauf der gesendeten Befehle (auch in `Agenten/Verlauf.md`), geplante Agenten-Läufe mit Ergebnis als Notiz.
- Diktat (Wispr Flow, Windows Win+H, Handy-Tastatur) per Einfügen direkt ins Terminal.
- Seit 7.2: Vorgänge (jede Claude-Sitzung erscheint von selbst in der linken Leiste, Claude am PC meldet und liest
  über den Konnektor mit), Knopf „Letzten Vorgang laden“, Bilder ins Terminal ziehen oder einfügen (Ablage in
  `~/arbeit/bilder`), 30 Minuten Leerlaufzeit bei verbundenem Claude, und Terminals überleben eine Abmeldung wegen
  Untätigkeit 30 Minuten lang.

## Wenn etwas nicht geht

- „Auf diesem Server fehlt die Einrichtung für Terminals“: Schritt 1c fehlt oder lief nicht durch.
- „Claude Code ist auf diesem Server nicht freigegeben“: Schritt 1a (Pfad `/usr/local/bin/claude`) oder unter Windows
  der Eintrag bei „Freigegebene Programme“.
- „Keine Freigabe“: Schritt 3.1.
- Keine Vorgänge aus dem Cockpit oder Bilder scheitern mit „ließ sich nicht im Arbeitsordner ablegen“ (seit 7.2):
  Das Hilfsprogramm ist noch der Stand von 7.1. Schritt 1c erneut ausführen, damit `backsaide-term` die Unterbefehle
  `agent-log` und `file-put` kennt.
- Claude startet ohne Notizen: Die Portregel ist nicht aktiv; Schritt 1c erneut ausführen und die Meldung am Ende lesen.
- Datenschutz: Was Claude liest, geht an Anthropic (USA). Notizen mit Daten anderer Menschen nur mit einem
  geschäftlichen Claude-Tarif an Claude geben (siehe DATENSCHUTZ.md).
