# Agenten-Anleitung: mit Claude in backsAIde arbeiten (Stand 7.3)

Diese Anleitung zeigt den empfohlenen Weg, Claude mit deinen Notizen arbeiten zu lassen: das **Agenten-Cockpit**.
Dort läuft Claude Code direkt auf deinem backsAIde-Server, und du bedienst es im Browser, am Handy oder in einem
zweiten Fenster. Die Einrichtung Schritt für Schritt steht in [COCKPIT-EINRICHTEN.md](COCKPIT-EINRICHTEN.md). Hier
geht es um die Frage, warum dieser Weg empfohlen ist, wie man täglich damit arbeitet und wie Claude am PC den
gleichen Stand bekommt.

## 1. Warum das Cockpit und nicht ein lokales Bastel-Setup

**Sicherer:**
- Dein Zugangsschlüssel verlässt den Server nie. Claude bekommt nur ein internes Kennwort für den Agenten-Zugang
  (`127.0.0.1`, Port 8790). Dieses Kennwort kann nichts entschlüsseln und ist außerhalb des Servers wertlos.
- Auf Linux und dem Raspberry Pi läuft jede Person in einem eigenen Systemkonto. Eine Firewall-Regel sorgt dafür, dass
  Claude auf dem Server nur deine Notizen und DNS erreicht, nichts sonst im Heimnetz.
- Es liegen keine Klartext-Kopien deiner Notizen und keine Schlüssel in Konfigurationsdateien auf einem PC.
- Claude bekommt genau deine Rechte, nicht mehr. Den Schlüssel „Agenten-Cockpit“ kannst du jederzeit unter
  Menü › Schlüssel › Geräte sperren.

**Ausbaufähiger:**
- Mehrere Reiter mit Claude, eigenen Agenten oder einer Befehlszeile.
- Ein Skill-Paket mit acht fertigen Skills, dazu eigene Skills, Befehle und Agenten im Kasten „Skills“ der Kommandozentrale.
- Geplante Agenten-Läufe, zum Beispiel ein tägliches Briefing. Dabei darf Claude nur lesen.
- Vorgänge: Jede Sitzung erscheint von selbst in der linken Leiste, und Claude am PC kann dort weitermachen.

**Neu in 7.3: Claude rechnet auf deinem eigenen PC.** Mit dem Rechner-Agenten läuft Claude Code für deine
Cockpit-Sitzungen auf deinem Rechner, der Server reicht nur die Ein- und Ausgabe weiter. So bremsen sich mehrere
Personen nicht gegenseitig aus, und ein kleiner Server wie der Pi bleibt frei. So geht es:
1. Paket `backsAIde-Rechner-7.4.0-windows.zip` entpacken und `Installieren.vbs` doppelklicken (Node.js ist dabei;
   nötig ist nur Claude Code, angemeldet mit deinem eigenen Claude-Konto). Unten rechts erscheint das backsAIde-Symbol.
2. In backsAIde unter Menü › Schlüssel › Gerät verbinden auf „Rechner für den Agenten“ und „Koppel-Text kopieren“ klicken.
3. Rechtsklick auf das Symbol › „Koppeln …“: Der Text ist eingefügt, das Fenster zeigt den Server-Namen. Stimmt er,
   „Verbinden“ klicken.
4. Fertig: Der Agent läuft unsichtbar und startet mit Windows. Im Kopf von backsAIde zeigt der Agent-Knopf mit einem
   grünen Punkt, dass dein Rechner verbunden ist.

Wichtig: Wer deine Cockpit-Sitzung bedient, bedient Claude auf deinem PC, und Claude kann dort Befehle ausführen.
Koppel deshalb nur mit einem Server, dem du vertraust, und schütze dein Konto mit dem zweiten Faktor. Der Schlüssel
des PCs öffnet nur den Rechner-Kanal, nicht deine Notizen. `node backsaide-server.cjs rechner trennen` widerruft
beide Schlüssel. Ob der Server ohne verbundenen PC selbst Claude startet, legt der Admin unter Verwaltung ›
Erweiterungen › „Wo Claude Code läuft“ fest.

**Grenzen, ehrlich gesagt:**
- Jede Person braucht ein eigenes Claude-Abo (Pro oder Max).
- Was Claude liest, geht an Anthropic (USA). Siehe [DATENSCHUTZ.md](../DATENSCHUTZ.md).
- Windows kann die Personen nicht voneinander trennen. Dort ist das Cockpit nur für dich allein oder für vertraute
  Personen gedacht.
- Die Zahl der Sitzungen hängt vom Arbeitsspeicher ab: eine je 2 GB, auf dem Pi 4 also zwei.

## 2. Einrichten (einmalig)

Kurzfassung, Details in [COCKPIT-EINRICHTEN.md](COCKPIT-EINRICHTEN.md):

1. **Claude Code auf dem Server installieren.**
2. **Hilfsskript ausführen:**
   - Linux oder Pi: `sudo sh install-agenten-cockpit.sh <Benutzer-Kennung>`.
   - Windows: Hier gibt es kein Hilfsskript. Stattdessen schaltet der Admin „ohne Trennung der Personen erlauben“ ein
     und trägt `claude.exe` als freigegebenes Programm ein.
3. **Admin:** Unter Einstellungen › Erweiterungen › Server-Admin das Häkchen beim Agenten-Cockpit für die Person setzen.
4. **Person:** Unter Einstellungen › Erweiterungen beim Agenten-Cockpit auf „Einschalten …“ klicken und die Rechte bestätigen.
5. **Erster Start mit dem Knopf ✦ links:**
   - Den Anmelde-Link anklicken und auf claude.ai „Autorisieren“ drücken.
   - Den angezeigten Code ins Terminal einfügen.
   - „Yes, I trust this folder“ wählen.
6. **Optional:** „Skill-Paket einrichten“ und „Statuszeile“.

## 3. Täglich arbeiten

- **Öffnen:** Knopf ✦ in der Symbolleiste oder Strg+P und dann „Agenten-Cockpit“.
- **Sprechen statt tippen:** Diktat mit Wispr Flow, Win+H oder der Handy-Tastatur. Der Text landet im Terminal, Enter schickt ihn ab.
- **Steuerleiste:** ↑ ↓ ↵ Tab, Modus wechseln, Ja, Nein, Anhalten. Damit bedienst du Claudes Auswahlmenüs auch am Handy.
- **Notiz übergeben:** „Aktive Notiz einfügen“ schreibt den Pfad der offenen Notiz ins Terminal.
- **Bilder:** Ins Terminal ziehen oder mit Strg+V einfügen. Sie landen in `~/arbeit/bilder`. Fotos behalten ihre Standortdaten.
- **Weitermachen:** „Letzten Vorgang laden“ schreibt Claude die Bitte, beim letzten Stand anzusetzen.
- **Briefing:** Die Kachel „Briefing heute“ zeigt die Notiz des Tages. „Briefing erstellen“ lässt Claude sie schreiben.
- **Geplante Läufe:** Auftrag und Abstand festlegen. Wähle einen gemächlichen Abstand, zum Beispiel täglich, weil der
  Lauf dein Abo verbraucht.
- **Sitzungen laufen weiter**, auch nach Neuladen oder einem kurzen Verbindungsabbruch, noch 30 Minuten. Bei einer
  Abmeldung wegen Untätigkeit gilt das ebenfalls. Wählst du selbst „Abmelden“, enden die Sitzungen.




## 4. Gleicher Stand mit Claude am PC

Das Cockpit ist der Hauptarbeitsplatz. Arbeitest du zusätzlich mit Claude auf dem PC (Claude Desktop oder Claude
Code), sorgen die **Vorgänge** dafür, dass beide denselben Stand haben:
- Claude am PC kennt die Werkzeuge `vorgaenge_liste`, `vorgang_lesen` und `vorgang_melden`.
- Sag zum Beispiel: „Lies meinen letzten Vorgang und mach weiter“ oder „Melde den Stand als Vorgang“.
- Abschalten kannst du das unter Einstellungen › Meine Daten › „Claude-Verbindungen dürfen Vorgänge lesen und melden“.

**So verbindest du Claude am PC.** Es gibt zwei Wege.

**a) Konnektor auf claude.ai.** Das geht nur, wenn dein Server eine eigene Domain mit echtem Zertifikat hat, wie beim Pi.

**b) Eingebaute Brücke.** Sie funktioniert auch im Heimnetz und ist auf Windows mit 7.2.0 geprüft:
1. Unter Menü › Schlüssel › Geräte einen neuen Schlüssel mit dem Häkchen **„Für Claude“** erzeugen. Ist die
   Zwei-Faktor-Anmeldung an, geht ein normaler Schlüssel nicht, weil in eine Konfiguration kein 6-stelliger Code passt.
2. Den Fingerabdruck des Servers mit 43 Zeichen ohne Leerzeichen übernehmen. Vollständig steht er unter
   `https://<Server>/v2/health` im Feld `pin` und im Installer-Protokoll. Menü › Schlüssel › Gerät verbinden zeigt
   zum Vergleich nur den Anfang.
3. In Claude Desktop unter Einstellungen › Entwickler › Konfiguration bearbeiten eintragen, **nicht** unter
   Konnektoren. Vorher eine Sicherungskopie der Datei anlegen. Beispiel für einen Windows-Server, Claude auf
   demselben PC:

```json
{
  "mcpServers": {
    "backsaide": {
      "command": "C:\\ProgramData\\backsAIde2\\node\\node.exe",
      "args": ["C:\\ProgramData\\backsAIde2\\program\\backsaide-server.cjs", "mcp"],
      "env": {
        "BACKSAIDE_URL": "https://127.0.0.1",
        "BACKSAIDE_TOKEN": "<Schlüssel „Für Claude“>",
        "BACKSAIDE_PIN": "<Fingerabdruck, 43 Zeichen>"
      }
    }
  }
}
```

4. Claude Desktop ganz beenden, auch im Infobereich, und neu starten.
5. Für Claude Code: `claude mcp add-json --scope user backsaide '<derselbe Block wie oben, ab {"command" …>'`
   eingeben und mit `claude mcp get backsaide` prüfen.
6. Auf einem anderen PC im Heimnetz statt `127.0.0.1` die Adresse des Servers nehmen. `node.exe` und
   `backsaide-server.cjs` müssen dann auf diesem PC liegen.

**Rechte festlegen** unter Menü › Schlüssel › Claude, je Tresor und Ordner. Zur Wahl stehen „Kein Zugriff“, „Lesen“,
„Lesen und anhängen“ und „Lesen und schreiben“. Ab Werk gilt „Lesen und anhängen“, in geteilten Tresoren „Kein
Zugriff“. Gib nur so viel frei, wie Claude wirklich braucht.

**Achtung:** Bei Weg b steht der Schlüssel im Klartext in der Konfigurationsdatei im Benutzerprofil. Nimm dafür einen
eigenen Schlüssel „Für Claude“ und sperre ihn, wenn du den PC nicht mehr nutzt oder der Schlüssel irgendwo
aufgetaucht ist, etwa in einem Chat. Port 8790 ist **nur** für das Cockpit da. Ein normaler Claude-Schlüssel wird dort
abgewiesen.

## 5. Sicherheit und Datenschutz in Kürze

- **Passwörter, Schlüssel und Codes nie in Claude eintippen.** Der Server schwärzt erkennbare Geheimnisse in
  Vorgängen, aber nicht alles ist erkennbar.
- Notizen mit Daten anderer Menschen nur mit einem geschäftlichen Claude-Tarif an Claude geben.
- „Ohne Rückfrage“-Modi und „Lesen und schreiben“ nur bewusst nutzen. Ein Diktierfehler kann dann eine Notiz
  überschreiben. Die Versionen jeder Notiz helfen beim Zurückholen.
- Nicht mehr gebrauchte Claude-Schlüssel unter Menü › Schlüssel › Geräte sperren.
- **Tipp für Updates und Umbauten:** Lässt du Claude Software bauen, aktualisieren oder ändern, schreib diese Regel in
  deine `CLAUDE.md`: „Greife bei Updates oder Änderungen einer Software nie bereits erstellte Notizen oder Dateien mit Einträgen von backsAIde, Obsidian oder anderen Second-Brain-Programmen an. Prüfe vor jedem Update die neue Software, ob sie Notizen, Ordner oder das Speicherformat verändert, damit diese Regel eingehalten wird.“
  Das schützt deine Notizen in backsAIde genauso wie in Obsidian.

## 6. Wenn etwas nicht geht

- **Fehlermeldungen des Cockpits** (fehlende Einrichtung, Programm nicht freigegeben, keine Freigabe): siehe
  [COCKPIT-EINRICHTEN.md](COCKPIT-EINRICHTEN.md), Abschnitt „Wenn etwas nicht geht“.
- **Brücke meldet `totp_required`:** Der Schlüssel ist nicht „Für Claude“ erzeugt.
- **Brücke meldet „fingerprint does not match“:** Die PIN passt nicht zum Server. Die Brücke schickt dann bewusst nichts.
- **Claude kann Notizen nicht ersetzen:** Unter Menü › Schlüssel › Claude steht nur „Lesen und anhängen“.

Eine Bastel-Variante mit Sprachsteuerung und Animation („Jarvis“) beschreibt
[ZUSATZ-JARVIS.md](ZUSATZ-JARVIS.md). Sie ist ein Drittprojekt ohne Unterstützung und weniger sicher als das Cockpit.
