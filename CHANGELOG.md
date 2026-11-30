# Änderungsprotokoll

Alle nennenswerten Änderungen an backsAIde, neueste zuerst. Ausführlich (Hintergrund, Sicherheitsprüfung,
Tests, bekannte Schwächen) steht jede Version in `docs/versionen/<Version>.md`, die Rechtsprüfung in
`docs/RECHTSPRUEFUNG-<Version>.md`. Dieses Protokoll ist bewusst offen: Es nennt auch Fehler, abgebrochene
Testläufe und offene Punkte.

Format angelehnt an [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach
[Semantic Versioning](https://semver.org/lang/de/).

## [8.5.1] – 30.11.2026

Fehlerbehebung. Details: `docs/versionen/8.5.1.md`.

### Behoben
- **Rechner-Agent 8.5.0 verband sich nicht mehr** und wurde vom Symbol immer wieder neu gestartet: Absturz beim Lesen
  der Zertifikatskette (`X509Certificate` mit leerem Eintrag) unter dem mitgelieferten Node.js 24.20. Die Kette wird
  jetzt zuerst gelesen, ein leerer Eintrag beendet sie.
- **Ältere Server galten als „nicht erreichbar“:** Ein Server vor 8.5.0 beantwortet die Ausweis-Frage mit 401 statt
  404. Agent und Android-App werten 401 jetzt als Server ohne Ausweis; mit bekanntem Ausweis wird ein solcher Server
  weiter abgelehnt.
- **Sicherheitsprüfung 8.5.1:** `rechner status` schickte bei gespeichertem Ausweis und einer Fehlerantwort (etwa 503)
  den Schlüssel trotzdem. Jetzt geht nur nach bestätigtem Ausweis etwas raus, wie beim Verbinden.

## [8.5.0] – 30.11.2026

Wünsche des Inhabers vom 30.11.2026. Details, Sicherheitsprüfung und Grenzen: `docs/versionen/8.5.0.md`.
Enthält alle Änderungen von 8.4.0 bis 8.4.2 (sie wurden nicht einzeln veröffentlicht).

### Neu: Server-Ausweis (Sicherheit)
- Jeder Server hat einen eigenen Ausweis-Schlüssel (ECDSA P-256), der ihn nie verlässt. Die verschlüsselte Kopie
  (`ausweis.bin`) ist in der Sicherung und im Schlüsseltausch, die Klartextkopie (`ausweis.key`, 600) lässt den
  gesperrten Server nach einem Neustart antworten. `GET /v2/ausweis?nonce=` unterschreibt eine Zufallszahl.
- **Android-App:** prüft den Ausweis vor Kopplung, Anmeldung und jeder Anfrage mit Schlüssel. Danach geht jede
  Anfrage nur an genau den TLS-Schlüssel, den der Server bei der Prüfung zeigte; eine Erneuerung des Zertifikats wird
  neu geprüft. Antwortet ein anderer Server: nichts wird gesendet, rote Warnung (Status 498). Der QR-Code bringt den
  Ausweis vom PC mit; Anmeldungen von vor 8.5.0 übernehmen ihn beim ersten Kontakt.
- **Rechner-Agent:** dasselbe vor Kopplung, Verbindung, `status` und `trennen`; der Koppel-Text trägt
  `ausweis:<Fingerabdruck>`.
- **Claude:** Kontrollwort unter Menü › Über (verschlüsselt in den eigenen Einstellungen, die Seite sieht es nie) und
  das Werkzeug `server_ausweis`; Claude vergleicht zu Beginn der Sitzung mit seinen eigenen Anweisungen.
- **Selbstüberwachung:** neuer Check „Fremde Zertifikate“ (Zertifikats-Transparenz über crt.sh, alle 12 Stunden;
  nach außen geht nur der Domainname). Ein Zertifikat für die eigene Adresse, das der Server nie gezeigt hat, ist rot
  und löst den Alarm aus.

### Neu: Anhänge beim Mail-Versand
- Dateien vom Gerät (als verschlüsselter Anhang im Tresor, Ordner „Mail-Anhänge“) oder aus den Notizen anhängen;
  Weiterleiten nimmt die Anhänge mit; Claude kann vorbereiteten Mails Anhänge aus den Notizen beilegen.
- Höchstens 14 MB Anhänge je Mail (Anbieter zählen die kodierte Mail; 20 MB wären bei Outlook.com, iCloud, web.de und
  GMX zu viel). Mehr geht automatisch in mehreren Mails („Teil 1 von N“), jede Datei ganz.
- Eine einzelne größere Datei geht nach Rückfrage als Download-Link mit: 256 Bit Zufall, gespeichert nur als
  Prüfsumme, 7 Tage (höchstens 30), sperrbar unter „Download-Links“, nur als Download ausgeliefert.
- nodemailer ohne Datei- und Adresszugriff; Dateinamen ohne Pfad und Steuerzeichen.

### Neu: Aufwecken aus dem Standby
- Der Rechner-Agent und die App wecken einen schlafenden Server (Windows, Mac, NAS) im Heimnetz per Wake-on-LAN und
  warnen nach 90 Sekunden: „vermutlich ganz aus oder ohne Netz“. Ein Pi schläft nie und wird nicht geweckt.
- Weckposten: ein immer laufendes backsAIde-Gerät weckt eingetragene Rechner für Geräte unterwegs. Verwaltung ›
  Zustand: Weck-Adressen, Weckposten, und unter Windows, ob die Netzwerkkarte das Wecken erlaubt.

### Behoben
- **Agenten-Cockpit:** Eine Claude-Sitzung auf dem PC übersteht einen Verbindungsabriss von bis zu 10 Minuten (vorher
  2). Das Protokoll des Rechner-Agenten hat Datum und Uhrzeit.
- Einrichtung: Der Text neben „öffentlich als Impressum zeigen“ zerfiel in Spalten.
- Rechner-Agent: Änderungen an `rechner.json` laufen nacheinander und atomar (vorher konnte ein Leser eine halbe Datei
  sehen).

### Sicherheitsprüfung mit unabhängiger Gegenkontrolle (vor der Veröffentlichung behoben)
- **Hoch:** Ein fremder Server konnte die Ausweis-Frage an den echten Server weiterreichen. Jetzt unterschreibt der
  Ausweis auch den TLS-Schlüssel, den das Gerät sieht, und der Server nur für eigene Schlüssel (`/v2/ausweis?tls=`,
  Nachricht v2). App und Agent reden danach nur mit genau diesem Schlüssel. Hinter einem Proxy fragt der Server ihn
  direkt (127.0.0.1, der vertraute Proxy des NAS oder `BSA_TLS_PROBE`) oder liest `BSA_TLS_CERT_PUBLIC`; geht beides
  nicht, warnt Verwaltung › Zustand. Test mit echtem Weiterleiter (ohne die Bindung rot).
- Zertifikats-Transparenz zählt nur Zertifikate aus eigenen Dateien, nie, was unter der Adresse antwortete.
- Download-Links: höchstens zwei Downloads gleichzeitig, nur über https, nur solange die Person die Datei lesen darf;
  beim Entfernen einer Person enden ihre Links.
- Claude kann Anhänge nicht umbenennen; Mails mit Anhängen warten immer auf den Klick; die Seite zeigt echte Namen und
  Größen.
- Nach einer Wiederherstellung wird `ausweis.key` beim ersten Entsperren neu geschrieben.
- Das Kontrollwort bekommen nur Claude-Verbindungen, die den ganzen persönlichen Tresor lesen dürfen.
- Weckposten antwortet, bevor er sendet; Weckpakete nur in Netzen, in denen der Server schon geantwortet hat.
- Begrenzer verwerfen bei Überlast die ältesten Absender ohne Durchlauf je Anfrage.
- Zweite unabhängige Prüfung: Der Rechner-Agent hält nur noch einen TLS-Schlüssel fest, für den eine
  Zertifizierungsstelle bürgt oder der dem Fingerabdruck aus dem Koppel-Text entspricht (vorher konnte ein Weiterleiter
  mit selbst gemachtem Zertifikat beim ersten Kontakt oder vor einem ungebundenen Server den Koppelcode bekommen; zwei
  Funde hoch, nachgestellt und behoben). Einmal gebunden, keine ungebundene Antwort mehr; 409/404 halten den Agenten
  nicht mehr an; Anhänge über eine Mail werden vor dem Laden abgelehnt.

### Wichtig
- Rechner-Agent auf 8.5.0 bringen (Ausweis-Prüfung, Aufwecken, längere Wartezeit).
- Für die Prüfung durch Claude das Kontrollwort festlegen und den angezeigten Text in die Anweisungen von Claude
  übernehmen. Ohne diese Regel in den eigenen Anweisungen prüft Claude nicht.
- Grenze: Im Browser kann sich backsAIde nicht selbst prüfen; unterwegs die App nehmen.

## [8.4.2] – 29.11.2026

Gefunden beim Echttest von 8.4.1 auf dem Linux-Testserver. Details: `docs/versionen/8.4.2.md`.

### Behoben
- **Rechner-Agent beendete sich unbemerkt**, wenn der Server neu startete (etwa für ein Update) und gerade keine
  Claude-Sitzung lief: Der Zeitgeber für den nächsten Verbindungsversuch hielt Node nicht am Leben (`unref`). Jetzt
  bleibt der Agent und verbindet sich wieder. Test `rechner-bleibt-8.4.2` (echter Prozess; mit dem alten Code rot).
- **Falsche Meldung „Die Verbindung von Claude zu deinen Notizen ließ sich nicht einrichten“**, wenn der
  Rechner-Agent weg und Claude Code auf dem Server nicht installiert ist. Der Server versucht es dann nicht mehr auf
  sich selbst, sondern antwortet `claude_nowhere`; das Cockpit sagt genau das und was zu tun ist. Die Projektliste
  meldet in dem Fall „Claude kann nirgends starten“. Test `claude-nirgends-8.4.2`.

### Dokumentation
- Anleitung, Agenten-Anleitung und Handbuch-Quelle: Tipp, KI-Helfern die Regel mitzugeben, bei Updates oder Änderungen
  einer Software nie vorhandene Notizen von backsAIde, Obsidian oder anderen Second-Brain-Programmen anzufassen.

### Quelltext

- Der öffentliche Quelltext ist genau der der Standard-Fassung; die erzeugten Dateien (Oberfläche, Hinweise, Lizenztexte, App) werden darin neu gebaut. Lizenzhinweise im Programm nennen nur, was es enthält.

## [8.4.1] – 29.11.2026

Fehlerbehebungen aus dem ersten Echttest von 8.4.0 auf einem Linux-Testserver hinter nginx. Details:
`docs/versionen/8.4.1.md`.

### Geändert
- **Abmeldung im Browser nach 10 statt 5 Minuten** ohne Eingabe (Wunsch des Inhabers). Der Server wartet 12 Minuten,
  damit er nie vor der Seite abläuft. Texte in Oberfläche, Anleitung, Datenschutzhinweis und Handbuch-Quellen
  angepasst; Test `idle-zeiten-8.4.1` prüft beide Werte und die Texte.


### Behoben
- Startvorschläge der Einrichtung waren Ovale (alle Schaltflächen sind seit 7.4.2 Pillen); der Text lief in den
  gekrümmten Rand. Jetzt Karten mit 14 px Eckenradius und mehr Innenabstand.

- Agenten-Cockpit: klare Texte für einen abgelehnten Authenticator-Code (`code_invalid`, `too_many_attempts`, `code_required`).
- `rechner koppeln https://<Adresse> --pin <Pin>` scheiterte bei einem Zertifikat von Let's Encrypt („unable to get
  local issuer certificate“). Die Vertrauensliste enthält jetzt die gesendete Kette und die öffentlichen Wurzeln; der
  Pin bindet die Verbindung weiter an genau einen Schlüssel.
- `install-agenten-cockpit.sh --update`: Der Hinweis „Claude Code nicht gefunden“ sagt jetzt, dass er nur gilt, wenn
  Claude auf dem Server selbst laufen soll.

### Geprüft, kein Fehler im Server
- „Geister-Sitzungen“: Eine auf dem PC beendete Claude-Sitzung trägt der Server sofort aus, auch wenn sie endete,
  während die Verbindung weg war (neuer Test `rechner-ende-8.4.1`, echter Prozessabbruch im Browser-Test).

## [8.4.0] – 29.11.2026

### Neu

- **Schalter für die Fassung beim Bau** (`BACKSAIDE_EDITION`, `scripts/edition.mjs`); der öffentliche Quelltext ist die Standard-Fassung. Feld `edition` in `/v2/health`.
- **Update bleibt in seiner Fassung:** Die Fassung ist im Manifest signiert (`sig3`), eine andere wird nie installiert. Die Release-Dateien behalten die Namen, nach denen 8.3.x fragt.

### Behoben
- Cockpit auf Servern ohne Agenten-Ordner („Claude nur am PC“): Hinweis statt 503-Fehlern.
- Sicherheitsprüfung 8.4.0: N1 (Sitzungsgrenze bei parallelen Starts).

### Rechtliches

- `LEGAL_TEXT_VERSION` 2026-11-29.

### Wichtig
- Pi und Linux: einmal `sudo backsaide-systemteile` (neuer Helfer, führt `install-agenten-cockpit.sh --update` aus).


## [8.3.1] – 28.11.2026

### Behoben
- **Update über die Oberfläche auf Pi und Linux:** „Jetzt installieren“ brach lautlos ab. Die Rückfall-Kopie des alten
  Programms entstand mit `fs.copyFile`, das `fchown` aufruft; die Dienstdateien verbieten `@chown`, und der Kernel
  beendete den Prozess sofort (SIGSYS). Kopiert wird jetzt durch Lesen und Schreiben (`plaincopy.ts`, auch in Sicherung
  und Datenbank-Ausweichweg). Nachgewiesen auf dem Pi unter der echten Härtung: alter Code getötet, neuer installiert.
- Dienstdateien: `SystemCallErrorNumber=EPERM`, ein verbotener Systemaufruf meldet einen Fehler statt den Server zu
  beenden.

### Neu
- Zwei-Faktor-Code: Der Cursor springt in das Code-Feld, sobald der Code verlangt wird (Anmeldung nach dem Schlüssel
  und nach einem falschen Code, der falsche Code ist dann markiert), ebenso beim Verbinden von Claude und beim Einschalten
  der Zwei-Faktor-Anmeldung. Browser-Test `packages/ui/e2e/v-8.3.1.spec.ts`.
- Test-Schalter `BSA_AUTO_UPDATE_TEST=1` (nur Testserver): automatisches Update mit 5 Minuten Wartezeit, zu jeder
  Uhrzeit. Ohne ihn bleibt es bei 48 Stunden und 3 bis 5 Uhr.

### Wichtig
- Server mit 8.2.x oder 8.3.0 auf Pi oder Linux brauchen einmal die Zusatzeinstellung aus `docs/versionen/8.3.1.md`
  (oder den Installer), danach klappt das Update über die Oberfläche.

## [8.3.0] – 28.11.2026

### Neu
- **Heimnetz für das Agenten-Cockpit** (je Person, nur der Besitzer, standardmäßig aus): Verwaltung › Personen,
  „Cockpit darf ins Heimnetz“, mit Warnhinweis. Die Claude-Terminals der Person erreichen dann die privaten Netze
  (IPv4 10/8, 172.16/12, 192.168/16, IPv6 fc00::/7). Der Server selbst und die öffentliche Adresse des Routers bleiben
  gesperrt. Ausschalten trennt auch laufende Sitzungen. Auf dem Server sperrt `/etc/backsaide/heimnetz-aus` die
  Funktion für die ganze Maschine.
- **Cockpit-Systemteile kommen mit dem Update**: Helfer, Starter und Portfilter stecken im signierten Programm. Sind
  neue Teile da, zeigt die Verwaltung dem Admin den Befehl `sudo backsaide-systemteile`; er prüft die Signatur an einer
  Kopie und spielt die Teile ein. Der Server selbst tut das nie (ein gestohlener Signierschlüssel allein gibt so keine
  Root-Rechte). Installationen von vor 8.3 bekommen den Befehl mit dem Installer oder dem Schritt aus
  `docs/versionen/8.3.0.md`.
- **Automatisches Update** (nur der Besitzer, mit Einwilligung, standardmäßig aus): Einstellungen › Update. Nur
  signierte Releases, die mindestens 48 Stunden veröffentlicht sind, nur 3 bis 5 Uhr Serverzeit, nur ohne laufende
  Cockpit-Sitzung und nur nach einer gelungenen frischen Sicherung.
- **Lebenszeichen und Alarm** (nur der Besitzer, mit Einwilligung, standardmäßig aus): Verwaltung › Zustand.
  Healthchecks oder Uptime Kuma (fremd oder eigener Server). Lebenszeichen alle 5 Minuten, Alarme bei Häufung von
  Fehlanmeldungen, kritischem Zustand, fehlgeschlagenem Update und nach einem unsauberen Ende; höchstens einer je Art
  und Stunde, ohne Personendaten.
- **„Was ist neu“**: Nach einem Update sieht jede Person einmal die Neuerungen, gekennzeichnet als Sicherheitsupdate
  und/oder neue Funktionen; verpasste Versionen zusammen. Später unter Menü › Über. Texte je Version in
  `docs/neuigkeiten/`.
- Das „AI“ im Namen backsAIde ist in der Oberfläche überall farbig (Akzentfarbe, lesbarer Kontrast in hell und dunkel).

### Behoben
- **Neustart hing bis zu 90 Sekunden**: Offene Live-Kanäle (`/v2/events`) endeten nie, `server.close()` wartete, bis
  systemd den Prozess abschoss. Jetzt: keine neuen Verbindungen, Dienst schreibt alles, dann werden alle Verbindungen
  getrennt; harte Grenze 15 s mit Exit-Code 1. Nachweis: neues Programm endet in unter 2 s, 8.2.2 hing über 18 Minuten.

### Dokumentation
- Datenschutzhinweis um automatisches Update, Lebenszeichen und Alarm, „Was ist neu“ und Heimnetz ergänzt.
- Handbücher neu gebaut (alle Neuerungen seit dem letzten Bau, Name Kaepplinger, ohne Anschrift).

## [8.2.5] – 26.11.2026

Enthält 8.2.4 (8.2.4 wurde gebaut, aber nicht veröffentlicht). Behebt drei Funde der unabhängigen Prüfung von 8.2.4.

### Behoben
- Vorgänge aus dem Cockpit: Solange ein Claude-Terminal etwas ausgab, las der Server alle 4 s bis zu drei geänderte
  Protokolle neu (je bis 4 MiB) und wertete sie im Hauptfaden aus (auf dem Pi rund 1 s je Protokoll, der Server stand
  dabei für alle). Nach einer Ausgabe liest er jetzt nur neue Sitzungen und bekannte Protokolle unter 256 KiB; größere
  kommen mit dem 30-s-Takt und beim Ende des Terminals. Der Abstand wächst mit der Dauer des letzten Lesens (mindestens
  4 s, sonst das Zehnfache), zwischen zwei Protokollen kommen andere Anfragen dran.
- Live-Kanal eines Tresors: Endete der Strom (Herzschlag nach Abmeldung, Chat-Recht entzogen) und kam im selben Moment
  eine Vorgangs- oder Chat-Meldung, schrieb der Server in den beendeten Strom; der unbehandelte Fehler beendete den
  ganzen Server. Ein beendeter Strom nimmt nichts mehr an, die Abmeldung der Zuhörer kommt vor dem Ende.
- Oberfläche: Mit mehreren offenen Tresoren lud jede Vorgangs-Meldung die Liste mehrfach; jetzt einmal (gebündelt
  innerhalb von 300 ms).
- Handy: Zurück ohne offene Notiz und mit geschlossener Seitenleiste schloss die App; jetzt zeigt es die Notizliste.

## [8.2.4] – 26.11.2026

### Behoben
- Android-App: Logo und Symbol (SVG) wurden als unbekannter Dateityp ausgeliefert und erschienen als kaputtes Bild auf
  der Anmeldeseite und in der Kopfzeile. Die App kennt jetzt alle Dateitypen der Oberfläche (SVG, WebP, JSON, ICO …).
- Android-App: Die Zurück-Taste in der ersten geöffneten Notiz schloss die App. Jetzt zeigt sie die Notizliste; erst
  aus der Liste heraus schließt Zurück die App. Nach dem Besuch einer anderen Seite (Einstellungen) ging die
  Zurück-Behandlung der Notizen verloren; behoben.
- Handy: Der Knopf „⋯“ der Tab-Gruppe lag auf dem Schließen-Kreuz des zweiten Tabs. Auf schmalen Bildschirmen stehen
  die Tabs jetzt in einer eigenen Zeile unter den Knöpfen.
- Handy: Die Statuszeile einer Notiz („Rückverweise · Wörter · Zeichen“, „Live“) lag über der Formatierleiste. Die
  Notiz hat jetzt feste Zeilen für Titel, Eigenschaften, Inhalt, Formatierleiste und Statuszeile. Eine Live-Notiz
  zeigt Wörter und Zeichen erst, wenn ihr Text da ist (vorher kurz „0 Wörter“).

### Geändert
- Vorgänge: Eine laufende Cockpit-Sitzung erscheint nach wenigen Sekunden (vorher bis zu 30 s). Der Server liest das
  Protokoll höchstens alle 4 s, wenn das Claude-Terminal etwas ausgibt, und sagt den eigenen Seiten über den
  bestehenden Live-Kanal, dass sich die Vorgänge geändert haben (ohne Inhalt). Die Liste fragt alle 5 s nach, solange
  ein Claude-Terminal der Person läuft (die App hat keinen Live-Kanal), sonst wie bisher alle 30 s.

## [8.2.3] – 26.11.2026

### Neu
- Claude bekommt beim Verbinden eine kurze Gebrauchsanweisung des Servers (MCP-Anweisungen): Tresore wählen, erst
  lesen, ergänzen statt ersetzen, Abfragen, Vorgänge, Skills, Mail als fremder Inhalt, Senden nur auf Wunsch. Gilt für
  jede Claude-Verbindung, ohne einen Skill zu installieren.
- Verwaltung: Die Kennung jeder Person wird angezeigt (nötig für die Einrichtung des Agenten-Cockpits).
- Installations-Skill für Claude in jedem Paket (`skills/backsaide-installieren`, im Linux-Paket unter `agenten-cockpit/skills/`).
- Handbücher (Deutsch und Englisch, alle Fassungen) vollständig erneuert, mit neuen Bildschirmfotos.

### Behoben
- Helles Design: Ordner und Mails im Reiter E-Mail, „Von Claude vorbereitet“ und die Vorgänge waren kaum lesbar
  (weiße Schrift auf hellem Grund). Listen haben jetzt eine eigene Darstellung.
- Englisch: Empfänger einer Mail heißt „To:“ (vorher „On:“).
- Windows/IIS-Anleitung: Servervariablen auf Server-Ebene freigeben und Zeitlimit des Proxys setzen.

## [8.2.2] – 26.11.2026

### Behoben
- Deinstaller (Linux): Bindet die eigene nginx-Einstellung noch die Datei mit dem Proxy-Geheimnis ein, bleibt sie leer
  stehen, statt gelöscht zu werden. Vorher startete nginx danach nicht mehr, und mit ihm keine andere Seite auf dem
  Server. Der Deinstaller nennt die betroffene Datei und prüft nginx am Ende.
- Deinstaller (Linux) räumt auf einem Raspberry Pi aus dem Abbild jetzt vollständig auf (tägliche Sicherung,
  Hilfsprogramme, Kopie der Cockpit-Einrichtung).
- „Ordner verschoben: 1 Notiz.“ statt „1 Notizen“.

### Neu
- Deinstaller für den Mac (`uninstall.sh` im Mac-Paket).

## [8.2.1] – 26.11.2026

### Neu
- Rechner-Agent: Menüpunkt „Claude darf Befehle ausführen (Bash)“ im Symbol unten rechts. Umschalten nur am PC,
  ohne neu zu koppeln; gilt ab der nächsten Sitzung, laufende Sitzungen bleiben. Befehl `rechner werkzeuge`.

## [8.2.0] – 25.11.2026

### Neu
- Claude bekommt den vollen Mail-Umfang in freigegebenen Postfächern: markieren (gelesen, ungelesen, markiert),
  verschieben, in den Papierkorb legen (aus dem Papierkorb endgültig löschen), als Notiz ablegen, Text- und
  Bild-Anhänge lesen, senden. Neue Werkzeuge `mail_markieren`, `mail_verschieben`, `mail_loeschen`,
  `mail_als_notiz`, `mail_anhang`, `mail_senden`.
- Senden durch Claude wartet unter E-Mail → „Von Claude vorbereitet“ auf deinen Klick (Senden, Bearbeiten,
  Verwerfen). Neuer Schalter je Postfach „Claude darf ohne meine Bestätigung senden“ (ab Werk aus, nur im Browser,
  höchstens 10 Mails je Stunde).
- Der Schalter heißt jetzt „Claude darf dieses Postfach nutzen“. Auskunftsdatei nennt den Sende-Schalter und
  wartende Mails.
- Ordner lassen sich als Ganzes umbenennen oder verschieben (F2 oder Stift im Dateibaum); Sperren und Claude-Regeln
  wandern mit.
- Verwaltung › Geräte: „Hauptschlüssel erneuern“ (nach Ausscheiden eines Admins oder Verlust eines Admin-Geräts), mit
  „Jetzt neu starten“, wo der Dienst sich selbst neu startet.

### Sicherheit (Gesamtprüfung mit unabhängiger Gegenkontrolle, kein Fund der Stufe Hoch)
- Anmeldung: Neue Claude-Schlüssel und Kopplungscodes verlangen einen frischen Code der Authenticator-App (wenn 2FA an).
  Rechner- und Cockpit-Schlüssel öffnen keine Browser-Anmeldung mehr. Fremde Seiten können keine Anmeldung mehr
  auslösen (Herkunftsprüfung für alle öffentlichen Routen, auch Sicherung hochladen). Pflicht-2FA gilt im Browser auch
  für den Eigentümer. Sperre nach Fehlversuchen je IPv6-/64-Netz.
- Schlüssel: Wer ein Gerät sperrt, bekommt einen neuen Benutzerschlüssel; die übrigen Geräte stellen bei ihrer
  nächsten Nutzung um. Gelöschte oder herabgestufte Admins verlieren ihre Kopie des Hauptschlüssels. keys.json und
  Anhänge werden stromausfallsicher geschrieben; ein beschädigter Anhang blockiert den Start nicht mehr.
- Anhänge: Name und Zeit des Hochladens liegen je Tresor (verschlüsselt) und sind für andere Tresore nicht mehr
  sichtbar; bestehende Angaben ziehen beim ersten Start automatisch um.
- Claude: Vorgänge nur für Claude-Verbindungen, die alle deine Tresore vollständig lesen dürfen. Claude-Zugriff auf
  geteilte oder fremde persönliche Tresore geben nur deren Besitzer. Als Notiz abgelegte Mails bleiben für Claude als
  fremder Inhalt markiert.
- Agenten-Cockpit: Start über einen eigenen Starter-Dienst; der backsAIde-Dienst behält seine volle Härtung. Die
  Netzsperre der Sandkästen gilt auch für globale IPv6-Netze und den Rückweg über die öffentliche Adresse des Routers
  (läuft auch ganz ohne IPv6).
- Rechner-Agent: Jede Sitzung auf dem PC verlangt einen frischen 2FA-Code; Bash ist ab Werk gesperrt und lässt sich nur
  am PC selbst erlauben.
- Betrieb: Proxy-Geheimnis zwischen nginx (oder anderem Webserver) und backsAIde gegen gefälschte Absenderadressen
  (Linux, Mac, Windows; ohne Eintrag bleibt der alte Weg mit Warnung). Docker: nur noch die feste Adresse des
  Proxy-Containers gilt als vertrauenswürdig. katex und mermaid aktualisiert.

### Hinweis zum Update
- Linux-Paket und Pi stellen das Cockpit beim Update selbst um. Das Proxy-Geheimnis kommt erst, wenn du `install.sh`
  noch einmal laufen lässt.
- Am Rechner-Agenten ist Bash danach gesperrt, bis du es am PC erlaubst.
- Nach einer Erneuerung des Hauptschlüssels gleich eine neue Sicherung machen.

## [8.1.1] – 25.11.2026

### Behoben
- Postfach ließ sich auf dem Pi nicht speichern (interner Fehler bei der Abfrage der eigenen Netzadressen im abgesicherten Dienst).

## [8.1.0] – 25.11.2026

### Neu
- Modul E-Mail: eigene Postfächer (AOL, GMX, mail.de und andere) lesen, beantworten, weiterleiten, als Notiz ablegen.
  Senden nur per Klick mit Bestätigung. Claude liest nur Postfächer, die man einzeln freigibt, und sendet nie.
- Auskunftsdatei nennt die Postfächer (ohne Passwort).

### Behoben (Sicherheitsprüfung)
- Die Admin-Route zum Ändern einer Person gab zu viel zurück (auch Schlüssel weiterer MCP-Server); jetzt nur
  öffentliche Felder.

### Hinweis
- Auf bestehenden Servern ist E-Mail aus, bis der Admin es unter Verwaltung → Module freigibt. Outlook.com geht nicht
  (nur OAuth). Noch nicht mit echten Postfächern getestet.

## [8.0.0] – 25.11.2026

### Neu
- Kern + Module: 14 Module im Programm, nur ein- und ausschalten. Der Admin gibt frei (Verwaltung → Module), jede
  Person schaltet für sich aus (Einstellungen → Module). Ausschalten löscht nie Daten.
- Startvorschläge nach einer frischen Einrichtung („Nur Notizen“, „Mit KI-Agent“, „Team“, „Selbst zusammenstellen“).
- Weitere MCP-Server für Claude im Agenten-Cockpit (Webadresse, Schlüssel verschlüsselt auf dem Server).

### Geändert
- Claude im Agenten-Cockpit hängt am Modul Agenten-Cockpit, nicht mehr am Claude-Konnektor.

### Hinweis
- Ein Server von 7.x behält beim Update alles (alle Module an). Rechner-Agent auf 8.0 aktualisieren, damit weitere
  MCP-Server auch für Sitzungen auf dem PC gelten.

## [7.7.1] – 25.11.2026

### Behoben
- Lange Notiztitel in Reitern beginnen links und enden mit „…“ (waren beidseitig abgeschnitten).
- Abo-Verbrauch in der Kommandozentrale blieb leer: wird jetzt vom Bildschirm des Terminals abgelesen.

## [7.7.0] – 25.11.2026

### Neu
- Agenten-Cockpit: Chats als Schublade unter der Kommandozentrale (Höhe in vier Stufen, einklappen, für die Person
  gemerkt).
- Claude-Sitzungen des Cockpits zusätzlich in der Claude-App und auf claude.ai (Fernsteuerung von Claude Code,
  abschaltbar).
- Abo-Verbrauch (5 Stunden und Woche) in der Kommandozentrale, aus Claudes Statuszeile, ohne Zugangsdaten.

### Geändert
- Das Cockpit richtet Claudes Statuszeile selbst ein (Modell · Kontext · Abo); der Knopf „Statuszeile“ entfällt.

### Behoben
- Fehlte das Briefing des Tages, stand beim Öffnen des Cockpits ein Fehler in der Konsole.

### Hinweis
- Rechner-Agent auf 7.7 aktualisieren, damit Fernsteuerung und Abo-Verbrauch auch für Sitzungen auf dem PC gehen.

## [7.6.0] – 25.11.2026

### Neu
- Kommandozentrale im Agenten-Cockpit: Zählkacheln, Skills nach Bereich, Tagesaufgaben mit Fortschritt, ältere Briefings.
- Projekte: ein Ordner je Projekt im eigenen Ordner der Person; Claude startet direkt darin (Server und eigener PC).
- Skill „council“ (Entscheidungen aus vier Rollen prüfen).
- Überwachung: eigene Adresse führt zum richtigen Server, Uhrzeit, Raspberry Pi (Temperatur, Unterspannung),
  Datenträger beschreibbar, Zertifikat-Erneuerung.

### Behoben
- Tote Leitung zwischen Server und Rechner-Agent blieb unbemerkt („Rechner hat nicht rechtzeitig geantwortet“); jetzt
  Lebenszeichen alle 30 Sekunden und automatisches Neuverbinden.

### Hinweis
- Linux-Server mit Agenten-Cockpit: das Hilfsprogramm `backsaide-term` neu installieren (neue Befehle für Projekte).

## [7.5.1] – 24.11.2026

### Behoben
- Seite wurde leer, wenn man den Graph- oder PDF-Reiter ein zweites Mal anzeigte.
- Hinter nginx oder Apache gingen keine Live-Verbindungen (WebSocket): Notizen öffneten langsam, das Cockpit gar nicht.
- Rechner-Agent blieb nach neuem Koppeln beim alten Server.
- Unbekannte Adressen lieferten die Startseite statt „nicht gefunden“.

### Neu
- Hinweis und Schritt-Liste zum Agenten-Cockpit nach dem Koppeln eines Rechners.
- Claude-Verbindungen mit sprechendem Namen, „zuletzt benutzt“, Umbenennen, Entfernen; Rechte bleiben beim Neuverbinden.
- Linux-Installer: prüft den gewählten Webserver, richtet nginx auf Wunsch ein, warnt bei fremdem backsAIde unter der
  Domain, Let's Encrypt wahlweise über DNS (Port 80 bleibt zu); neuer Deinstaller.
- Anleitung 5i: Agenten-Cockpit und Rechte Schritt für Schritt.

### Gefunden durch
- Echten Installer-Test des Inhabers auf der Test-VM hinter nginx. Kein automatischer Test hatte diese Fehler gefunden;
  neu dazu ein Browser-Rundgang, der jede Ansicht mehrmals anzeigt.

## [7.5.0] – 24.11.2026

### Neu
- Tresor-Chat mit Anwesenheit; Aufgaben zuweisen mit „Meine Aufgaben“ und Übersicht pro Person.
- Claude verbinden per Kurzcode und Authenticator-Bestätigung statt langem Schlüssel.
- Bewerbung mit Freigabe (ab Werk aus), Pflicht-Einwilligung und Altersbestätigung ab 16, gespeichert als Nachweis.
- Sicherungs-Zentrale mit Rücksicherungs-Test und zweitem Ort, Selbstüberwachung, Statusadresse für Uptime Kuma.
- SQLite für Chat, Bewerbungen, Überwachung und Suchverzeichnis, jede Zeile verschlüsselt.
- Logo in eigener Zeile oben mittig, Reiter ohne Laufleisten, Gruppenmenü „⋯“.

### Geändert
- Node.js 22.13 ist Pflicht (Startprüfung, Installer, Update-Schutz).

### Sicherheit
- Unabhängige Prüfung: 1 mittlerer, 5 niedrige Funde, alle behoben.

## [7.4.5] – 24.11.2026

### Behoben
- **Kopieren im Cockpit** mit echtem Strg+C (in 7.4.4 im echten Chrome kaputt, erst der Test mit echten Tasten zeigte es).
- Einrichtungscode nicht mehr im Systemprotokoll; Installer zeigte beim zweiten Lauf einen veralteten Code.
- Sicherheitsprüfung: Sprachdatei konnte den Server einfrieren (behoben), weitere niedrige Funde behoben.

### Neu
- Logo wieder oben. Sprachdateien zum Nachladen (Prüfung nur reiner Text). Englisch vollständig.
- Linux-, Mac- und Windows-Server-Pakete enthalten das signierte Programm; Linux echt getestet auf Ubuntu 24.04.5.
- Handbuch: weitere Person einladen.

### Schneller
- Start mit 10.000 Notizen 22,5 s → ca. 9 s; große Tresore öffnen 7,8 s → 1,4 s; Graph verschieben 23 → 61 Bilder/s.
- SQLite fürs Suchverzeichnis (wo Node 22.13+ läuft), sonst wie bisher.

## [7.4.4] – 23.11.2026

### Behoben
- **Kopieren im Cockpit:** Claude Code lässt die Maus dem Terminal, Markieren und Strg+C (auch Strg+Umschalt+C)
  kopieren wieder. Ursache war Claudes eigener Maus-Modus.
- **Kopieren-Knöpfe im Heimnetz (http):** funktionieren jetzt; neue Knöpfe für Adressen, Codes, Links und Schlüssel.
- Einfügen aus Word/Excel bleibt Text; Markieren auf Links und in Meldungen öffnet bzw. schließt nichts mehr;
  Strg+C/V/X/A/Z/Y nicht mehr als eigenes Kürzel belegbar.
- Doppelklick legt nichts mehr doppelt an; Rückfragen vor Löschen, Überschreiben und Beenden; Warnung bei
  ungespeichertem Text; Bildschirmleser-Angaben im Cockpit kommen an.
- Englische Oberfläche: viele fehlende Übersetzungen und Datumsformate.

## [7.4.3] – 23.11.2026

### Behoben
- **Rechner-Symbol gibt nicht mehr auf:** Nach einem Server-Neustart (Server gesperrt bis zur Anmeldung) versucht
  das Symbol den Agenten nach drei schnellen Versuchen jede Minute neu zu starten, statt endgültig aufzugeben.

## [7.4.2] – 23.11.2026

### Neu
- **Logo unten links**, auf der Notizen-Seite keine eigene Kopfleiste mehr: Menü und Tresor vorn in der Tab-Leiste,
  Agent hinten, die Mitte reicht bis nach oben.
- **Vollbild** für das Agenten-Cockpit (und jede andere Ansicht): Knopf „⛶“ in der Tab-Leiste. Warnungen bleiben sichtbar.
- **Knöpfe als Pillen mit Farbverlauf** (Vorlage von Uiverse.io, MIT, in den backsAIde-Farben), in App und Cockpit.
- **Eine Hintergrundfarbe** für Seitenleisten, Mitte, Fußzeile und Terminal.
- **30 Minuten statt 5 bis zur Abmeldung auf Antrag:** Die Person beantragt, der Inhaber oder ein Admin schaltet frei
  oder nimmt es zurück. Nur der Server entscheidet. Steht auch in der Auskunft nach Art. 15 DSGVO.
- **Kopieren aus dem Cockpit-Terminal:** markierten Text mit Strg+C kopieren; ohne Markierung unterbricht Strg+C wie bisher.
- Ab jetzt tragen Server, Rechner-Agent, App und Installer-Pakete immer dieselbe Version.

### Behoben
- Ohne Kopfleiste war der Arbeitsbereich nur halb so hoch (festes Seitenraster).
- Cockpit-Sitzungen speicherten kein Protokoll („inherited CLAUDE_CODE_CHILD_SESSION marker“): Der Rechner-Agent gab
  Sitzungsmerker und das Nachrichten-Token eines Claude Code, aus dem er gestartet wurde, an Claude weiter.
- Die Auskunft nach Art. 15 enthielt die Abmelde-Einstellungen der Person nicht.

## [7.4.1] – 22.11.2026

### Behoben
- **Rechner-Agent stürzte ab**, wenn nach dem Ende einer Claude-Sitzung noch eine Eingabe kam („write EAGAIN“ von
  node-pty unter Windows). Jetzt abgefangen, mit unabhängiger Gegenkontrolle.
- **Symbol im Infobereich startete still nicht** (deutsche Anführungszeichen in PowerShell 5.1). Der Bau prüft die
  Skripte jetzt mit dem echten PowerShell-Parser.
- Nur das Windows-Paket des Rechner-Agenten ändert sich; der Server bleibt 7.4.0.

## [7.4.0] – 22.11.2026

### Neu
- **Neue Gestaltung:** ruhige violette Grautöne, ein Akzent aus dem Logo, kompakte Knöpfe (32 px), Kopfleiste mit Logo
  in der Mitte, links Menü, rechts Notizen und Agent. Kein Braun mehr im Agenten-Cockpit und Terminal.
- **Agent-Knopf oben** mit Status deines Rechners (verbunden, Server, nicht verbunden).
- **Verwaltung › Übersicht** für Serverbetreiber: Version, Speicher, Personen, Geräte, Agent-Sitzungen, verbundene Rechner.
- **Rechner-Agent mit einem Klick:** Node.js im Paket, Installer, Symbol im Infobereich, Autostart, Koppeln per
  Koppel-Text ohne Konsole.
- **Android-App 7.4.0** auf der Download-Seite. Skills als „Beta“ gekennzeichnet.

### Sicherheit
- Unabhängige Prüfung: 1 hoher Befund (gefälschte Koppel-Datei) vor der Auslieferung behoben, weitere behoben oder
  offen benannt (siehe `docs/versionen/7.4.0.md`).

### Offen
- Eigener Codetyp „nur Rechner“, Rechner-Paket zum Download vom Server, Mac/Linux.

## [7.3.0] – 22.11.2026

### Neu
- **Claude auf dem eigenen Rechner (Rechner-Agent):** Claude Code des Agenten-Cockpits läuft auf dem PC der Person
  statt auf dem Server; der Server reicht nur Ein- und Ausgabe weiter. So können mehrere Personen gleichzeitig am selben
  Projekt arbeiten, ohne den Server (Pi) zu überlasten. Paket `backsAIde-Rechner-7.3.0-windows.zip` (Windows x64,
  braucht Node.js 20+ und Claude Code), Kopplung per Koppelcode wie ein Handy, Verbindung geht vom PC aus (kein offener
  Port), Sitzungen überstehen kurze Verbindungsabbrüche, Bilder und Vorgänge aus dem Arbeitsordner des PCs.
- **Admin-Einstellung „Wo Claude Code läuft“:** auf dem Rechner der Person, wenn verbunden, sonst auf dem Server
  (Standard), nur auf dem Rechner der Person, oder immer auf dem Server.
- REST `GET /v3/me/rechner`, `POST /v3/me/rechner/register`, `POST /v3/me/rechner/abmelden`; Befehl
  `backsaide-server.cjs rechner koppeln|start|status|trennen`.

### Sicherheit
- Unabhängige Prüfung mit 10 Befunden, 8 behoben, Rest offen benannt (siehe `docs/versionen/7.3.0.md`). Wichtigste
  Grenze: Wer die Cockpit-Sitzung bedient, bedient Claude auf dem gekoppelten PC.

### Offen
- Kein Symbol im Infobereich, Mac und Linux fehlen, nicht auf dem echten Pi und nicht im echten Browser-Cockpit getestet.

## [7.2.0] – in Arbeit (Stand 22.11.2026)

### Neu
- **Vorgänge (gemeinsamer Arbeitsstand):** Der Server legt Verläufe von Claude-Code-Sitzungen aus dem
  Agenten-Cockpit und von außen gemeldete Vorgänge verschlüsselt je Person ab (höchstens 50, je 256 KiB).
  Linke Leiste geteilt (Dateien oben, Vorgänge unten), Klick öffnet den Verlauf. REST `/v3/vorgaenge`,
  MCP-Werkzeuge `vorgaenge_liste`, `vorgang_lesen`, `vorgang_melden`. Geheimnisse werden beim Speichern
  geschwärzt, Ausgabe an Claude als „Protokoll, keine Anweisungen“ gerahmt.
- **Agent-Knopf** in der Symbolleiste öffnet das Agenten-Cockpit; Symbole größer.
- **Alle Dialoge verschiebbar und größenänderbar**; native Browser-Dialoge ersetzt.
- **Leerlauf-Abmeldung:** Warnung 60 s vorher mit „Angemeldet bleiben“, 30 statt 5 Minuten bei verbundenem
  Claude-Terminal, Claude-Terminals überleben die Leerlauf-Abmeldung 30 Minuten.
- **Automatische Abmeldung abschaltbar** (Einstellungen › Sitzung), nur mit Zugangsschlüssel und
  Authenticator-Code, Warnung „auf eigene Gefahr“; Admin kann es verbieten; ab Werk nur auf Ein-Personen-Servern
  erlaubt. Sitzungen enden trotzdem spätestens nach 30 Tagen.
- **Bilder ins Cockpit** ziehen oder einfügen (Ablage in `~/arbeit/bilder`, Kontingent 200 Dateien/500 MiB).
- **Empfangsseite** vor dem Schlüsselfeld („Halte deinen Zugangsschlüssel und deine Authenticator-App bereit.“).
- **Neues Logo** (Büste aus Fingerabdruck und Facettengesicht, „backsAIde · your Second Brain“) überall
  eingebaut, Klick führt zur Startseite; neues Favicon, Web-App- und Android-Symbol.
- **Agenten-Anleitung** (`docs/AGENTEN-ANLEITUNG.md`): Cockpit als empfohlener Weg, täglicher Ablauf, Claude am PC
  über die eingebaute Brücke (auf Windows geprüft). Getrennt davon `docs/ZUSATZ-JARVIS.md` für die inoffizielle
  Sprach-Spielerei, mit Risiken (Klartext-Spiegel der Notizen, Schreiben ohne Rückfrage).
- **Akzentfarbe Violett** statt Blau (#7c3aed hell, #a78bfa dunkel; Kontrast 5,7:1 bzw. 6,1:1). Blau bleibt wählbar.

### Sicherheit
Unabhängige Prüfung in vier Runden. Behoben (Details in `docs/versionen/7.2.0.md`):
- Vorgänge umgingen die Ordner-Rechte von Claude-Verbindungen (hoch).
- Prompt-Injection-Kanal zwischen Claude-Sitzungen über Vorgänge (hoch).
- Absturz des Servers durch Bild-Upload (EPIPE, hoch).
- Zwei ReDoS-Stellen (Schwärzung, Einlesen der Cockpit-Protokolle), die den Server blockieren konnten (hoch).
- Löschreihenfolge beim Entfernen einer Person, Upload-Grenzen, verwaiste Terminals beim Abmelden,
  Auskunft nach Art. 15 vollständig.
- Abmelde-Schalter: Verbot durch den Admin löscht frühere Abschaltungen; Fehlversuche dauerhaft im
  Sicherheitsprotokoll.

### Bekannt / offen
- Nicht auf echtem Linux/Pi geprüft: Kontingent-Zählung im Hilfsskript, Strg+V mit Bild,
  „Letzten Vorgang laden“ mit echtem Claude.
- Android-APK mit neuem Symbol noch nicht gebaut; Website-Upload macht der Betreiber.
- Download-Seite und Rechtstexte-Seiten noch im alten Stil.
- Heimnetz-Modus: Browser zeigen „Nicht sicher“ (selbst ausgestelltes Zertifikat). Installationsanleitung braucht einen Abschnitt zum Eintragen des Zertifikats; Produktlösung geplant.
- Unterzeile „your Second Brain“: in den USA ist eine Marke „SECOND BRAIN“ für Software angemeldet
  (Rechtsprüfung 7.2, Abschnitt 8); Ersatzzeile bereithalten.
- Pinnwand: gleichzeitiges Verschieben zweier Personen ging im Gesamttestlauf 2 von 3 Mal verloren (allein grün); Ursache offen.
- Windows-Testrechner am 22.11. von 5.5.0 auf 7.2.0 gebracht (signiert, Dienst startet, Health ok); dort noch nicht eingerichtet und nicht im Browser durchgeklickt.
- Ablauf offen dokumentiert: Ein Gesamttestlauf wurde am 22.11. wegen Speichermangel des Entwicklungs-PCs
  abgebrochen und wiederholt; für die Markenrecherche fielen 20 Firecrawl-Credits an (ohne vorherige Rückfrage).

## [7.1.0] – 21.11.2026
Agenten-Cockpit (Claude Code im Browser, Linux-Käfig), Sprache (Diktat, Vorlesen). Siehe `docs/versionen/7.1.0.md`.

## [7.0.1] und [7.0.0] – 19./20.11.2026
Open-Source-Neuanfang unter AGPL-3.0. Siehe `docs/versionen/7.0.0.md` und `7.0.1.md`.

Ältere Versionen: `docs/versionen/`.
