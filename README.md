<h1 align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/bilder/schriftzug-dunkel.svg"><img src="docs/bilder/schriftzug-hell.svg" alt="backsAIde" width="560"></picture></h1>

**Deutsch** · [English](README.en.md) · [Français](README.fr.md) · [Español](README.es.md)

Dein privates Second Brain, selbst gehostet: ein eigener Notizserver mit allen Notizen an einem Ort, verschlüsselt auf deinem eigenen Gerät, abgeglichen mit Browser,
Handy-App und KI-Assistenten. Freie Software unter der AGPL-3.0-or-later.

## Neu in dieser Version

<details open>
<summary><b>9.2.1</b> (29.12.2026): Anmeldeseite nach einem Neustart</summary>

- **Behoben:** Nach einem Neustart zeigte der Server seit 9.2.0 nur Fehler 500 statt der Anmeldeseite und ließ sich im
  Browser nicht öffnen. Bitte vor dem nächsten Neustart aktualisieren.
- **Rechner-Agent (Windows):** neuer Installer, weil ein Virenscanner den alten fälschlich meldete. Einfach drüberspielen,
  die Kopplung bleibt.
- **Update von 9.2.0:** Server drüberspielen, Notizen bleiben unverändert. Danach einmal als Admin anmelden. Details in
  `docs/versionen/9.2.1.md` und `CHANGELOG.md`.

</details>

<details>
<summary><b>9.2.0</b> (19.12.2026): Per Link einladen, Hilfe-Videos, Speicher je Tresor</summary>

- **Per Link einladen:** Verwaltung › Einladungen erzeugt einen Link (einmal gültig, 1 bis 7 Tage). Die Person gibt
  nur ihren Namen ein und bekommt Konto, QR-Code für die App und Koppelcode für den Browser. Gespeichert wird vom Link
  nur ein Prüfwert. Auf Wunsch bekommt der neue Tresor vier Beispielnotizen.
- **Hilfe-Videos:** „Erste Schritte“ zeigt die offenen Schritte mit kurzen Erklärvideos. Jeder Reiter hat einen Platz
  für ein Video; ein Admin lädt eigene unter Verwaltung › Hilfe-Videos hoch, ohne neuen Bau. Sie kommen nicht in die
  Sicherung. Abschaltbar als Modul.
- **Speicher je Tresor:** Verwaltung › Speicher zeigt den belegten Platz; eine Grenze für Anhänge je Tresor ist
  möglich, ab Werk gibt es keine.
- **E-Mail im Menü**, im Browser mit einem Knopf eingeschaltet; die App erklärt die Einrichtung am PC.
- **Handy-App:** „Am PC anmelden“ holt einen einmaligen Koppelcode für den Browser; die App kennt die Adresse des
  Servers, von dem sie geladen wurde; Koppeln mit Zwei-Faktor-Anmeldung funktioniert jetzt auch auf Servern im Internet.
- **Neue Server:** alle Module an (Befehle und echter Agent bleiben aus); auf Wunsch Mail an den Admin bei einer neuen
  Bewerbung. Authenticator-Code für Agenten-Starts nur einmal je Browser-Anmeldung (höchstens 30 Minuten).
- **Behoben:** klarere Meldungen beim Koppeln, Warnung bei Aufruf über die IP-Adresse, `pair` als root in Docker,
  Linux-Installer bei belegtem Port 80, Rechner-Agent mit abgelehntem Schlüssel.
- **Update von 9.1.3:** Server drüberspielen, Notizen bleiben unverändert. Den geänderten Datenschutzhinweis bestätigt
  der Betreiber einmal neu. Android-App und Rechner-Agent auf 9.2.0 bringen. Handbücher von 9.1.2 gelten weiter.
  Details in `docs/versionen/9.2.0.md` und `CHANGELOG.md`.

</details>

<details>
<summary><b>9.1.3</b> (14.12.2026): Vorlesestimme wählbar, Schriftzug</summary>

- **Vorlesestimme wählbar:** Einstellungen › Allgemein › Vorlesestimme, mit Hörprobe. „Automatisch“ nimmt die Stimme,
  die in der Sprachausgabe deines Geräts eingestellt ist.
- **Handy-App:** liest mit der im Handy eingestellten Sprachausgabe vor. So gehen auch freie Stimmen wie Piper über
  VoxSherpa (Play Store) oder SherpaTTS (F-Droid), ohne Internet.
- **Online-Stimmen** per Schalter, ab Werk aus. Ist er an, geht der vorgelesene Text an den Anbieter der Stimme (meist
  Google); siehe `DATENSCHUTZ.md`.
- **Schriftzug:** Anmelde- und Einrichtungsseiten zeigen „AI“ gleich groß und mit Farbverlauf; am Computer steht der
  Kopf groß darüber. Der Knopf „Notizen“ zeigt ein Notizbuch.
- **Update von 9.1.2:** Server drüberspielen, Notizen bleiben unverändert. Android-App und Rechner-Agent auf 9.1.3
  bringen. Handbücher von 9.1.2 gelten weiter. Details in `docs/versionen/9.1.3.md`.

</details>

<details>
<summary><b>9.1.2</b> (10.12.2026): Rechner-Agent für Windows mit normalem Installer</summary>

- **Warum der Umbau:** Der Rechner-Agent für Windows wurde **ausschließlich wegen der vielen Fehlermeldungen und
  Fehlalarme von Virenschutzprogrammen** umgebaut. Sie hielten den bisherigen Installer (ein Skript, das PowerShell
  startet) fälschlich für Schadsoftware und entfernten Teile des Agenten. An den Funktionen ändert sich nichts.
- **Neu:** ein normaler Installer `backsAIde-Rechner-9.1.2-Setup.exe`. Er installiert nur für deinen Benutzer, ohne
  Administratorrechte, mit Eintrag unter Apps und im Startmenü. Entfernen über Windows-Einstellungen › Apps. Das
  Programm ist noch nicht digital signiert; Windows kann beim ersten Start warnen („Weitere Informationen“, „Trotzdem
  ausführen“).
- **Nach einem Server-Neustart** sagt der Agent jetzt klar, dass der Server gesperrt ist (Sprechblase am Symbol), statt
  „nicht erreichbar“. Nach der Anmeldung verbindet er sich von selbst.
- **Behoben:** Die Handy-App fand Änderungen ohne Netz in manchen Telefonsprachen nicht wieder.
- **Update von 9.1.1:** Server drüberspielen, Notizen bleiben unverändert. Rechner-Agent: neuen Installer ausführen,
  er räumt die alte Fassung weg, die Kopplung bleibt. Handbücher neu. Details in `docs/versionen/9.1.2.md`.

</details>

<details>
<summary><b>9.1.1</b> (09.12.2026): Sicherheitsupdate, bitte einspielen</summary>

- **Server per präparierter Notiz einfrieren (ReDoS) behoben:** Sehr lange, gezielt gebaute Zeilen konnten den Server
  für alle blockieren, auch nach jedem Neustart. 34 Suchmuster in Server, Abfragen und Import arbeiten jetzt linear,
  14 im Browser und in Erweiterungen ebenso. Gefunden bei einer externen Code-Prüfung.
- **Härtung:** WebSocket-Pfade geprüft wie normale Anfragen, Mail-Schutz erkennt NAT64-Adressen, Installer für Linux
  und Mac prüfen Node.js gegen eine feste Prüfsumme und laden nur über HTTPS.
- **Behoben:** Neulade-Schleife der Anmeldeseite nach Ablauf einer Sitzung, Speicherfehler gemeinsamer Notizen werden
  wiederholt, neues Zertifikat nach Domainwechsel, Sortierung mit Umlauten.
- **Update von 9.1.0:** Server drüberspielen, Notizen bleiben unverändert. Android-App auf 9.1.1 bringen. Details in
  `docs/versionen/9.1.1.md`.

</details>

<details>
<summary><b>9.1.0</b> (09.12.2026): Text aus Foto, Probe-Server per Einladung, Eingabe im Cockpit wie bei Claude</summary>

- **Text aus Foto** (läuft mit Claude Code, ab Werk aus): Foto aufnehmen oder Bild wählen, Claude Code auf deinem
  eigenen Rechner erkennt Hand- und Druckschrift und schlägt eine Notiz mit Terminen vor; sie entsteht erst nach deiner
  Bestätigung. Claude liest nur dieses eine Foto, Ortsangaben entfernt der Server vorher. Braucht den Rechner-Agenten
  9.1.0.
- **Probe-Server** (ab Werk aus): Andere probieren backsAIde auf deinem Server über einen persönlichen Einladungslink
  aus. Testzugänge laufen ab, nach Untätigkeit wird der Tresor zurückgesetzt; Mail, Claude, Cockpit, Erweiterungen und
  Verwaltung sind für Testpersonen gesperrt.
- **Agenten-Cockpit am Handy:** Eingabe wie bei Claude; „+“ hängt Bilder und Dateien an (PDF, Word, Excel, PowerPoint,
  Text, je bis 10 MB), ein runder Knopf sendet und stoppt.
- **Oberfläche:** Schriftzug oben, farbige Linien zeigen den Abgleich mit dem Server, feines Logo auf Willkommens-,
  Anmelde- und Sperrbildschirm. Die Vernetzung zeigt Titel nur auf Wunsch. Gesehene Hinweise kommen erst bei einer
  Änderung wieder. Knöpfe haben überall Abstand.
- **Browser:** Die Zurück-Taste geht schrittweise zurück wie am Handy. Neue Notizen lassen sich offline anlegen (bis
  zur Verbindung nur in der offenen Seite). **Android:** meldet einmal leise, wenn der Rechner-Agent länger fehlt.
- **Installer Linux und Mac hinter eigenem Webserver:** klare Meldung bei selbst ausgestelltem Zertifikat, für reine
  IP-Adressen kein certbot-Befehl mehr.
- **Update von 9.0.0:** Server drüberspielen, Notizen bleiben unverändert. Admins bestätigen den ergänzten
  Datenschutzhinweis einmal neu. Rechner-Agent und Android-App auf 9.1.0 bringen. Die Handbücher von 9.0.0 gelten
  weiter. Details in `docs/versionen/9.1.0.md`.

</details>

<details>
<summary><b>9.0.0</b> (08.12.2026): neue Gestaltung, Agenten-Cockpit am Handy, eine Suche für alles</summary>

Erste Veröffentlichung seit 8.5.1, enthält auch 8.6.0, 8.7.0 und 8.8.0 (nur intern gebaut).

- **Neue Gestaltung „Papier mit Lila“:** warmes Papier, Lila nur dort, wo du etwas tun kannst, hell und dunkel nach
  WCAG AA lesbar. Schriften vom eigenen Server, keine Anfrage an Google. Eine Kopfzeile auf jeder Seite, höchstens ein
  Hinweis sichtbar (der Rest hinter der Glocke), Verwaltung mit Problemen oben, Admins können den Server neu starten.
- **Agenten-Cockpit in der Android-App:** Claude-Sitzungen auf dem eigenen PC mit Finger, Gesicht oder PIN bestätigen
  statt mit dem Code. Terminal füllt den Bildschirm, eigene Eingabezeile, Zurückblättern per Wischen. Antwortet ein
  PC nicht, startet die Sitzung auf dem nächsten verbundenen.
- **Eine Suche für alles:** findet auch Funktionen und einzelne Einstellungen. **Koppeln** nimmt immer die
  öffentliche Adresse. **Bewerten** führt zu den GitHub-Discussions, backsAIde sendet nichts.
- **Android-App:** hell und dunkel wie das Handy, ruhigere App-Sperre; öffnet den Server nach einem Neustart wieder.
  Änderungen ohne Verbindung werden nachgesendet; kein Absturz beim Start unter Android 15.
- **Sicherheit:** Pfade mit Punkt- oder leeren Abschnitten werden abgelehnt (alt seit 6.3). Rechner-Agent: ein
  Schalter für Befehle (PowerShell und Bash gemeinsam), ab Werk gesperrt.
- **Update von 8.5.1:** Server drüberspielen, Notizen bleiben unverändert. Rechner-Agent und Android-App auf 9.0.0
  bringen, danach im Symbol des Agenten den Schalter für Befehle prüfen. **Wer in Docker betreibt:** in der eigenen
  `compose.yaml` unter `cap_add` die Zeile `- KILL` ergänzen. Handbücher neu. Details in `docs/versionen/8.6.0.md`
  bis `9.0.0.md`.

</details>

<details>
<summary><b>8.5.1</b> (30.11.2026): Rechner-Agent verbindet sich wieder</summary>

- **Rechner-Agent:** 8.5.0 verband sich nicht mehr mit dem Server und startete immer wieder neu. Behoben, bitte den
  Rechner-Agenten auf 8.5.1 bringen.
- **Ältere Server:** App und Rechner-Agent verbinden sich wieder mit Servern vor 8.5.0.
- Sicherheitsprüfung: `rechner status` schickt den Schlüssel nur noch nach bestätigtem Server-Ausweis.
  Details in `docs/versionen/8.5.1.md`.

</details>

<details>
<summary><b>8.5.0</b> (30.11.2026): Server-Ausweis, Mail-Anhänge, Aufwecken aus dem Standby</summary>

- **Server-Ausweis:** Die App und der Rechner-Agent prüfen vor jedem Senden, dass wirklich dein Server antwortet.
  Antwortet ein anderer unter deiner Adresse (etwa in einem fremden WLAN), geht nichts raus. Für Claude gibt es ein
  Kontrollwort. Der Server prüft zusätzlich die öffentlichen Zertifikatslisten auf fremde Zertifikate für seine Adresse.
- **E-Mail mit Anhängen:** vom Gerät oder aus den Notizen, beim Weiterleiten mit. Mehr als 14 MB gehen in mehreren
  Mails, eine einzelne größere Datei nach Rückfrage als Download-Link (7 Tage, sperrbar).
- **Aufwecken:** Rechner-Agent und App wecken einen schlafenden Server im Heimnetz und warnen, wenn er aus ist;
  unterwegs hilft ein Weckposten oder der Router.
- **Agenten-Cockpit:** Eine Sitzung auf dem PC übersteht Verbindungsabrisse bis 10 Minuten.
- Enthält alle Änderungen von 8.4.0 bis 8.4.2. Bitte den Rechner-Agenten 8.5.0 installieren. Handbücher neu.
  Details in `docs/versionen/8.5.0.md`.

</details>

<details>
<summary><b>8.4.2</b> (29.11.2026): Rechner-Agent verbindet nach Server-Neustart wieder, ehrliche Meldung</summary>

- Der Rechner-Agent bleibt nach einem Neustart des Servers (etwa für ein Update) am Leben und verbindet sich wieder.
  Bisher konnte er sich dabei unbemerkt beenden.
- Ist der Rechner-Agent nicht verbunden und Claude auf dem Server nicht installiert, sagt das Cockpit genau das und
  was zu tun ist (bisher eine falsche Meldung über die Notizen).
- Bitte den Rechner-Agenten 8.4.2 installieren. Details in `docs/versionen/8.4.2.md`.

</details>

<details>
<summary><b>8.4.1</b> (29.11.2026): Fehlerbehebungen aus dem ersten Echttest</summary>

- Abmeldung im Browser erst nach 10 Minuten ohne Eingabe (bisher 5).
- Die Startvorschläge der Einrichtung sind Karten statt Ovale; der Text stößt nicht mehr an den Rand.
- Rechner-Agent: Koppeln mit Pin klappt auch bei einem Zertifikat von Let's Encrypt.
- Klare Meldung, wenn der Code aus der Authenticator-App abgelehnt wird.

- Details in `docs/versionen/8.4.1.md`.

</details>

<details>
<summary><b>8.4.0</b> (29.11.2026): Agenten-Cockpit: Hinweis statt Fehler, Sitzungsgrenze bei parallelen Starts</summary>



- Das Cockpit zeigt auf Servern ohne Agenten-Ordner einen Hinweis statt Fehlern; parallele Starts halten die
  Sitzungsgrenze ein.
- Pi und Linux: einmal `sudo backsaide-systemteile`. Chat auf dem PC braucht den Rechner-Agent 8.4.0.
- Datenschutz- und Lizenzhinweise ergänzt (Details in `docs/versionen/8.4.0.md`).

</details>

<details>
<summary><b>8.3.1</b> (28.11.2026): Update über die Oberfläche auf Pi und Linux repariert</summary>

- Auf dem Raspberry Pi und unter Linux brach „Jetzt installieren“ bisher lautlos ab: Die Schutzeinstellungen des Dienstes verhinderten das Kopieren des alten Programms. Ab jetzt werden Updates dort wirklich eingespielt.
- Verbietet die Härtung einmal einen Systemaufruf, meldet der Server einen Fehler, statt ohne Nachricht beendet zu werden.
- Server mit 8.2.x oder 8.3.0 auf Pi oder Linux brauchen dafür einmal eine kleine Zusatzeinstellung (Befehle in `docs/versionen/8.3.1.md`) oder den Installer.
- Zwei-Faktor-Code: Der Cursor steht sofort im Code-Feld, sobald der Code verlangt wird, auch nach einem falschen Code.

</details>

<details>
<summary><b>8.3.0</b> (28.11.2026): Heimnetz fürs Cockpit, automatisches Update, Lebenszeichen, „Was ist neu“</summary>

- Neustart ohne Hängen: Der Server beendet sich jetzt in Sekunden, auch wenn Browser oder App verbunden sind (bisher
  bis zu 90 Sekunden).
- Neu: „Was ist neu“. Nach jedem Update sieht jede Person einmal, was sich geändert hat, gekennzeichnet als
  Sicherheitsupdate oder neue Funktionen. Später unter Menü › Über.
- Neu, optional und ab Werk aus: automatisches Update. Nur der Besitzer schaltet es ein (Einstellungen › Update).
  Installiert werden nur signierte Updates, die mindestens 48 Stunden veröffentlicht sind, nachts zwischen 3 und 5 Uhr,
  nach einer frischen Sicherung und nur ohne laufende Cockpit-Sitzung.
- Neu, optional und ab Werk aus: Lebenszeichen und Alarm an einen Überwachungsdienst (Healthchecks oder Uptime Kuma,
  auch selbst betrieben). Fällt der Server aus oder häufen sich Fehlanmeldungen, bekommt der Besitzer eine Nachricht.
  Einzurichten unter Verwaltung › Zustand.
- Neu: Das Agenten-Cockpit kann auf Wunsch das Heimnetz erreichen. Den Schalter setzt nur der Besitzer, je Person, mit
  Warnhinweis. Der Server selbst bleibt immer gesperrt, auch über IPv6.
- Die Systemteile des Agenten-Cockpits stecken jetzt signiert im Update. Sind neue da, zeigt die Verwaltung dem Admin
  den Befehl `sudo backsaide-systemteile`; von selbst spielt der Server sie aus Sicherheitsgründen nie ein.
- Das „AI“ im Namen backsAIde ist in der Oberfläche überall farbig.
- Datenschutzhinweis ergänzt.

</details>

<details>
<summary><b>8.2.5</b> (26.11.2026): Fehler aus dem Handy-Video behoben, Server robuster</summary>

8.2.5 enthält alle Änderungen von 8.2.4 (8.2.4 wurde nicht veröffentlicht).

- Android-App: Das Logo erscheint wieder auf der Anmeldeseite und oben in der App.
- Android-App: Die Zurück-Taste führt zur Notizliste, statt die App zu schließen, auch wenn keine Notiz offen ist.
- Handy: Die Tabs stehen in einer eigenen Zeile, das Kreuz zum Schließen ist nicht mehr vom Menü „⋯“ verdeckt. Die
  Statuszeile einer Notiz liegt nicht mehr über der Formatierleiste und zeigt kein „0 Wörter“ mehr beim Öffnen.
- Agenten-Cockpit: Eine laufende Claude-Sitzung erscheint nach wenigen Sekunden unter „Vorgänge“, nicht erst nach
  bis zu 30 Sekunden. Lange Sitzungen bremsen den Server dabei nicht aus (wichtig auf dem Raspberry Pi).
- Server: Ein beendeter Live-Kanal kann den Server nicht mehr abstürzen lassen. Mehrere offene Tresore laden die
  Vorgänge nur einmal neu.

</details>

<details>
<summary><b>8.2.3</b> (26.11.2026): Claude nutzt backsAIde besser, Installations-Skill, besser lesbar</summary>

- Claude bekommt beim Verbinden eine kurze Gebrauchsanweisung des Servers: Tresore wählen, erst lesen, ergänzen statt
  ersetzen, Abfragen, Vorgänge, Skills, Mails als fremden Inhalt behandeln, Senden nur auf Wunsch. Gilt für jede
  Claude-Verbindung, ohne etwas zu installieren.
- Installations-Skill `backsaide-installieren` in jedem Paket: Claude führt durch Installation, Webserver, Prüfung,
  Update und Deinstallation. Einrichtungscode und Schlüssel gibst du immer selbst ein.
- Verwaltung zeigt die Kennung jeder Person (für die Einrichtung des Agenten-Cockpits).
- Helles Design: Mail-Ordner, Mail-Liste und Vorgänge sind wieder gut lesbar.
- Handbücher auf Deutsch und Englisch vollständig erneuert, für alle Plattformen.

</details>

<details>
<summary><b>8.2.2</b> (26.11.2026): Deinstaller</summary>

- Deinstaller für den Mac. Der Linux-Deinstaller räumt auf dem Raspberry Pi vollständig auf und lässt eine noch
  benutzte nginx-Einstellung stehen, damit nginx weiter startet.

</details>

<details>
<summary><b>8.2.1</b> (26.11.2026): Bash-Schalter am PC</summary>

- Rechner-Agent: Menüpunkt „Claude darf Befehle ausführen (Bash)“ im Symbol unten rechts, ohne neu zu koppeln.

</details>

<details>
<summary><b>8.2.0</b> (25.11.2026): Voller Mail-Umfang für Claude, Sicherheitsprüfung</summary>

- Claude kann in freigegebenen Postfächern markieren, verschieben, in den Papierkorb legen, als Notiz ablegen, Anhänge
  lesen und senden. Senden wartet auf deinen Klick, außer du schaltest es je Postfach ausdrücklich frei.
- Ordner als Ganzes umbenennen und verschieben; Hauptschlüssel erneuern.
- Gesamte Sicherheitsprüfung mit unabhängiger Gegenkontrolle: frischer 2FA-Code für neue Claude-Schlüssel und
  Kopplungen, Schutz gegen fremde Seiten, neue Benutzerschlüssel beim Sperren eines Geräts, Proxy-Geheimnis gegen
  gefälschte Absenderadressen, strengere Netzsperre für das Agenten-Cockpit.

</details>

<details>
<summary><b>8.1</b> (25.11.2026): Modul E-Mail</summary>

- Eigene Postfächer (zum Beispiel AOL, GMX, mail.de) lesen, beantworten, weiterleiten und als Notiz ablegen.

</details>

<details>
<summary><b>8.0</b> (25.11.2026): Kern und Module</summary>

- 14 Module zum Ein- und Ausschalten (Admin gibt frei, jede Person wählt für sich), Startvorschläge nach der
  Einrichtung, weitere MCP-Server für Claude im Agenten-Cockpit.

</details>

Alle Versionen: [`CHANGELOG.md`](CHANGELOG.md), Einzelheiten je Version in [`docs/versionen/`](docs/versionen/).

## Was ist backsAIde?

backsAIde ist ein selbst betriebener Server für Notizen im Markdown-Format. Er läuft auf einem Raspberry Pi, einem
Linux-Server, einem NAS, einem Mac oder einem Windows-Rechner. Du öffnest deine Notizen im Browser oder in der
Android-App; mehrere Personen können gleichzeitig in derselben Notiz schreiben. Die Bedienung orientiert sich an
bekannten Notiz-Programmen, der Code ist vollständig eigener Code.

**Keine Telemetrie:** Das Programm sendet von sich aus keine Daten an den Rechteinhaber oder an Dritte. Deine Notizen
bleiben auf deinem Server.

## Funktionen (Stand 8.5)

- **Mehrere Benutzer und Tresore:** Admins und Mitglieder, persönliche und geteilte Tresore, Rollen (Besitzer,
  Bearbeiter, Leser) und Ausnahmen je Ordner oder Notiz. Jeder Tresor hat einen eigenen Schlüssel; Notizen liegen
  verschlüsselt auf der Platte.
- **Anmeldung ohne Passwort:** Zugangsschlüssel je Gerät, Zwei-Faktor-Anmeldung, Reserveschlüssel, Kopplung neuer
  Geräte per Code oder QR-Code.
- **Editor:** Live-Vorschau, Quelltext- und Leseansicht, Wiki-Links, Einbettungen, Callouts, Aufgaben, Tabellen,
  Eigenschaften, Formeln (KaTeX), Diagramme (Mermaid), PDF-Anzeige.
- **Echtzeit-Zusammenarbeit:** gleichzeitiges Schreiben ohne Konfliktkopien (Yjs), Anwesenheitsanzeige, Versionen und
  Papierkorb.
- **Arbeitsbereich:** Tabs und Tab-Gruppen, Graph, Rückverweise, Gliederung, Lesezeichen, Kalender, Pinnwand
  (JSON Canvas), Datenbank-Ansichten (`.base`), Suche mit Operatoren, Vorlagen und Tagesnotizen.
- **Module:** Kern plus 14 Module zum Ein- und Ausschalten, zum Beispiel E-Mail, Agenten-Cockpit, Rechner-Agent,
  Skills, Erweiterungen. Ausschalten löscht nie Daten.
- **E-Mail:** eigene Postfächer lesen, beantworten, mit Anhängen senden (große Dateien als Download-Link), als Notiz ablegen; Claude nur in Postfächern, die du freigibst.
- **KI-Anbindung (MCP):** Claude oder ein anderer Assistent liest und schreibt mit deiner Erlaubnis Notizen, nutzt
  Abfragen, Aufgaben, Skills und Vorgänge (gemeinsames Arbeitsprotokoll). Rechte je Tresor und Ordner. Was der
  Assistent liest, geht an dessen Anbieter.
- **Agenten-Cockpit:** Claude Code im Browser und am Handy, jede Person in ihrem eigenen abgeschotteten Bereich
  (Linux und Raspberry Pi). Zugang zum Heimnetz auf Wunsch, nur vom Besitzer je Person freigeschaltet.
- **Rechner-Agent:** Claude arbeitet auf deinem eigenen Windows-PC und meldet sich bei backsAIde; Befehle nur, wenn du
  sie am PC erlaubst.
- **Import und Export:** Import aus Obsidian, Evernote, Notion, Joplin, Google Keep und weiteren Programmen. Export als
  Markdown-ZIP, Word und Excel, Umzug eines ganzen Tresors.
- **Server-Ausweis:** App und Rechner-Agent prüfen vor jedem Senden, dass sie mit deinem Server sprechen;
  Kontrollwort für Claude; Warnung bei fremden Zertifikaten für deine Adresse.
- **Aufwecken:** schlafende Server (PC, Mac, NAS) wecken Rechner-Agent und App im Heimnetz, unterwegs ein Weckposten.
- **Android-App:** gleiche Oberfläche wie im Browser, Offline-Kopie mit späterem Abgleich.
- **Betrieb:** HTTPS mit Let's Encrypt oder Heimnetz-Zertifikat, tägliche Sicherung, Wiederherstellung im Browser,
  signierte Updates, Deinstaller für alle Plattformen, „Was ist neu“ nach jedem Update. Optional und ab Werk aus:
  automatisches Update sowie Lebenszeichen und Alarm an einen Überwachungsdienst.

## Installation

Fertige Pakete: [Releases](https://github.com/backsAIde/backsAIde/releases). Jedes Paket enthält ein Handbuch als PDF
und den Skill `backsaide-installieren`, mit dem Claude dich durch die Installation führt.

| Plattform | Ordner | Hinweis |
| --- | --- | --- |
| Raspberry Pi 4 (eingerichtet vom Windows-PC) | `installer/windows`, `installer/pi` | schreibt die Speicherkarte und richtet den Pi ein |
| Linux (Debian, Ubuntu; x64 und arm64) | `installer/linux` | auch für Cloudserver |
| NAS mit Docker | `installer/nas` | Anleitung `ANLEITUNG-NAS.md`, englisch `NAS-GUIDE-EN.md` |
| Mac | `installer/mac` | macOS 12 oder neuer, **völlig ungetestet** |
| Windows als Server | `installer/windows-server` | |

> **Hinweis zum Mac:** Die Mac-Fassung ist völlig ungetestet. Sie wurde nie auf einem echten Mac installiert oder benutzt. Nutze sie nur zum Ausprobieren und melde Fehler bitte über die Issues.

Optional und ab Werk aus: automatisches Update (nur signierte Releases, 48 Stunden Wartezeit, nachts) und Lebenszeichen
an einen Überwachungsdienst (Healthchecks oder Uptime Kuma). Beides schaltet nur der Besitzer des Servers ein; der
Rechteinhaber erhält dabei keine Daten.

Aus dem Quellcode (Node.js 22.13 oder neuer):

```
npm ci
npm run check         # build UI, type check, lint, tests
npm start             # start a development server
npm run build:server  # build the server bundle into dist/
```

Entwicklerdokumentation: `docs/ENTWICKLUNG.md`.

## Passend dazu: tokenspAIre

[tokenspAIre](https://github.com/backsAIde/tokenspAIre) ist ein eigenes, kostenloses Werkzeug für Claude Code (MIT-Lizenz). Es misst, wie viele Tokens jeder Schritt als feste Grundlast mitliest, senkt sie, ohne etwas zu löschen, und vergleicht den Verbrauch vorher und nachher. Jede Änderung lässt sich zurücknehmen. Es funktioniert auch ohne backsAIde.

## Lizenz

Copyright (C) 2026 Timo Kaepplinger.

backsAIde ist freie Software: Du darfst es nach den Bedingungen der GNU Affero General Public License, Version 3 oder
(nach deiner Wahl) jeder späteren Version, nutzen, weitergeben und verändern, privat wie geschäftlich und ohne Gebühr.
Lizenztext: `LICENSE.txt`, Urheberhinweis: `NOTICE`, Lizenzen der Fremdbausteine: `LIZENZEN.md`. Wer eine veränderte
Fassung über ein Netzwerk anbietet, muss deren Quellcode den Nutzern anbieten (AGPL Abschnitt 13). Wer backsAIde
verändert, setzt dafür `SOURCE_URL` in `packages/core/src/index.ts` auf das eigene Repository; dorthin zeigen die
Quellcode-Links in der App und auf der Seite `/download`.

Den Namen backsAIde verwendet Timo Kaepplinger für das Originalprojekt. Geänderte Fassungen bitte unter anderem Namen
weitergeben; die Rechte aus der AGPL schränkt das nicht ein.

Obsidian, Evernote, Notion, Joplin, Google Keep, Logseq, Claude, Anthropic, Raspberry Pi, GitHub, Healthchecks,
Uptime Kuma und andere hier genannte Namen sind Marken ihrer Inhaber. Sie werden nur beschreibend genannt (zum Beispiel als Import-Quelle); backsAIde steht mit
ihnen in keiner Verbindung.



**Keine Gewährleistung:** backsAIde wird unentgeltlich und ohne Gewährleistung überlassen, soweit gesetzlich zulässig
(AGPL Abschnitte 15 und 16). Die gesetzliche Haftung für Vorsatz und grobe Fahrlässigkeit, für Schäden an Leben,
Körper oder Gesundheit und nach dem Produkthaftungsgesetz bleibt unberührt.

**Kein Support-Versprechen:** Es gibt keinen zugesagten Support. Updates erscheinen freiwillig, ohne Zusage. Das gilt
auch für das automatische Update: Es ist eine Bequemlichkeit, keine Zusage, dass Updates erscheinen oder fehlerfrei
sind.

## Mitmachen und Sicherheit

- Beiträge: `CONTRIBUTING.md` (Developer Certificate of Origin, Reinraum-Regel).
- Sicherheitslücken bitte vertraulich melden: `SECURITY.md`.
- Datenschutz der Software: `DATENSCHUTZ.md`. Impressum: `IMPRESSUM.md`.
- Nutzt du backsAIde im Verein oder in der Firma? Erzähl es uns gern an info@backsAIde.de. Freiwillig, es wird nichts
  automatisch gemeldet.

Ältere Fassungen bis 6.x liegen nur lesbar im Archiv; weiterentwickelt wird ausschließlich 8.x.
