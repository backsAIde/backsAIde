# Änderungsprotokoll

Alle nennenswerten Änderungen an backsAIde, neueste zuerst. Ausführlich (Hintergrund, Sicherheitsprüfung,
Tests, bekannte Schwächen) steht jede Version in `docs/versionen/<Version>.md`, die Rechtsprüfung in
`docs/RECHTSPRUEFUNG-<Version>.md`. Dieses Protokoll ist bewusst offen: Es nennt auch Fehler, abgebrochene
Testläufe und offene Punkte.

Format angelehnt an [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach
[Semantic Versioning](https://semver.org/lang/de/).

## [9.2.1] – 29.12.2026

Details: `docs/versionen/9.2.1.md`.

### Behoben
- **Anmeldeseite nach einem Neustart:** Ein neu gestarteter Server ist gesperrt, bis sich ein Admin anmeldet. In 9.2.0
  antwortete er in diesem Zustand auf jede Seite mit Fehler 500, auch auf die Anmeldeseite. Im Browser ließ er sich
  deshalb nicht mehr öffnen, und ein neu installierter Server ließ sich nicht einrichten. Jetzt liefert er die Seite aus. Hochgeladene Hilfe-Videos bleiben bis zum Entsperren
  zurückgehalten. Auch die Liste der Hilfe-Videos meldet jetzt sauber „gesperrt“ statt eines internen Fehlers.
- **Knopfabstand:** Unter Verwaltung, Bewerbungen klebte „Text speichern“ direkt am Kasten „Mail bei neuer Bewerbung“
  (seit 9.1.19).

### Sicherheit
- **Mail-Modul und Diagramme:** `mailparser`, `domutils` und `dompurify` aktualisiert, weil für die alten Fassungen
  Schwachstellen bekannt sind (unter anderem hohe Last durch präparierte HTML-Mails).
- **Rechner-Agent (Windows):** mitgeliefertes Node.js von 24.20.0 auf 24.24.0 (Sicherheitsupdates). Der Installer lehnt
  Ordner mit fremden Dateien ab und prüft vor dem Austausch alle Programmdateien.

### Geändert
- **Installer des Rechner-Agenten (Windows):** jetzt mit NSIS gebaut statt mit Inno Setup, weil ein Virenscanner den alten
  Installer fälschlich meldete. Darin steckt nur noch der Agent selbst statt des ganzen Serverprogramms. Einfach über die vorhandene Installation spielen; Kopplung und Einstellungen bleiben.

## [9.2.0] – 19.12.2026

Details: `docs/versionen/9.2.0.md`. Übernommen vom Probe-Server, was jedem Server nützt.

### Neu
- **Per Link einladen:** Unter Verwaltung, Einladungen erzeugt ein Admin einen Einladungslink (einmal gültig, 1 bis
  7 Tage, nur einmal angezeigt, zurückziehbar). Die Person öffnet ihn, gibt nur ihren Namen ein und bekommt ihr
  Konto samt QR-Code für die App und Koppelcode für den Browser. Ohne Altersbestätigung und Regeln des Probe-Servers;
  die Höchstzahl der Personen gilt. Gespeichert wird vom Link nur ein Prüfwert.
- **Beispielnotizen:** Beim Anlegen (Benutzer) und beim Einladen kann der Admin einem neuen, leeren Tresor vier kurze
  Beispielnotizen mitgeben (Häkchen ab Werk an). Vorhandene Tresore bleiben unberührt.
- **Speicher je Tresor:** Unter Verwaltung, Speicher steht der belegte Platz je Tresor. Eine Grenze für Anhänge je
  Tresor lässt sich setzen; ab Werk gibt es keine. Über der Grenze nimmt der Tresor keine neuen Anhänge an (507 mit
  klarer Meldung), vorhandene bleiben.
- **Hilfe-Videos ohne neuen Bau:** Jeder Reiter hat einen Platz für ein Erklärvideo. Ein Admin lädt unter Verwaltung,
  Hilfe-Videos MP4 und Standbild hoch, ersetzt mitgelieferte Videos oder löscht eigene. Ohne Video gibt es keinen
  Knopf. Die Videos liegen im Datenordner unter `hilfe/` und kommen nicht in die Sicherung. Neues Modul
  „Hilfe-Videos“, bei der Einrichtung abwählbar, auf bestehenden Servern ohne Zutun an.

### Geändert
- Datenschutzhinweis (DATENSCHUTZ.md und Seite Datenschutz) um Einladungslink und Hilfe-Videos ergänzt; neue
  Textversion `2026-12-19c-entwurf` (der Betreiber bestätigt die Angaben einmal neu).

## [9.1.20] – 19.12.2026

Details: `docs/versionen/9.1.20.md`.

### Neu
- **E-Mail im Menü:** Bisher war E-Mail nur über ein kleines Briefsymbol in der linken Leiste erreichbar, und zum
  Einschalten brauchte es zwei Schalter (Verwaltung und Einstellungen). Jetzt steht „E-Mail“ im Menü. Ist sie an,
  öffnen sich die Postfächer. Ist sie aus, schaltet im Browser ein Knopf „E-Mail einschalten“ sie in einem Schritt ein
  (für einen Admin samt Freigabe für den Server) und öffnet gleich „Postfächer“ zum Eintragen.
- **In der App** schaltet der Menüpunkt nichts, sondern erklärt in vier Schritten, wie E-Mail einmal am PC im Browser
  eingerichtet wird (mit der Adresse des Servers). Admin-Schalter bleiben wie bisher nur im Browser änderbar. Wurde
  E-Mail inzwischen am PC eingeschaltet, öffnet die App beim nächsten Tippen gleich die Postfächer.

## [9.1.19] – 19.12.2026

Details: `docs/versionen/9.1.19.md`.

### Neu
- **„Erste Schritte“:** Ein Hilfe-Knopf oben zeigt die offenen Schritte (Zwei-Faktor, App, PC im Browser) mit
  „Dorthin“ und einem kurzen Erklärvideo. Er verschwindet, wenn die drei Schritte erledigt sind.
- **Erklärvideos** (stumm, mit Untertiteln, Beispieldaten, im Server enthalten): Erste Anmeldung, Gerät verbinden,
  Agent einschalten, Morgen-Briefing. Ein Video-Knopf steht auch direkt auf den passenden Seiten.
- **Neuer Server: alle Module an.** Die Frage „Wie möchtest du backsAIde nutzen?“ entfällt bei neuen Servern.
  Befehle und der echte Agent auf dem Rechner bleiben über ihre eigenen Schalter aus. Bestehende Server behalten
  ihre Auswahl. Freigegeben sind damit auch Claude, Agenten-Cockpit und E-Mail; Daten fließen dort aber erst, wenn
  jemand selbst einen Claude-Schlüssel anlegt, einen Rechner koppelt oder ein Postfach einträgt. Abschalten jederzeit
  unter Verwaltung, Module.
- **Mail bei neuer Bewerbung:** Der Admin kann sich aus seinem eigenen Postfach benachrichtigen lassen, höchstens
  alle 10 Minuten, ohne Daten der Person.
- **Agentic-OS-Optik in Rot:** Wer beim Agenten die Optik „Agentic OS“ wählt, bekommt die ganze Oberfläche mit roten
  Akzenten und roten Verläufen; „Cockpit“ bleibt lila.
- **Probe-Server:** Koppelcodes gelten 30 Minuten. Die Seite heißt auch im gesperrten Zustand „Einladung anfordern“,
  der Knopf „Anfrage senden“. Neben „In der App öffnen“ steht „App laden“.
- **App:** Neben dem Koppelcode für den PC steht groß die Adresse, die am PC zu öffnen ist.

### Behoben
- Die Koppel-Seite am PC hieß „Handy verbinden“; sie heißt jetzt „Diesen Browser anmelden“.
- Ein ungültiger Koppelcode erklärt jetzt, dass er nur auf dem Server gilt, der ihn erzeugt hat.
- Texte nannten „10 Minuten“ auch dort, wo der Code länger gilt; sie verweisen jetzt auf die angezeigte Uhrzeit.

## [9.1.18] – 19.12.2026

Details: `docs/versionen/9.1.18.md`.

### Neu
- **App: „Am PC anmelden“** unter Menü, Schlüssel, Gerät verbinden. Mit einem frischen Code aus der
  Authenticator-App holt die App beim Server einen neuen, einmaligen Koppelcode (10 Minuten), den man am PC unter
  „Weitere Möglichkeiten“, „Mit Koppelcode anmelden“ eingibt. Die App speichert ihn nicht; ohne eingerichtete
  Zwei-Faktor-Anmeldung zeigt sie stattdessen den Weg dorthin. Die Willkommensseite des Probe-Servers weist darauf hin.

### Behoben
- **Probe-Server: zwei verschiedene Altersgrenzen.** Die Anfrage einer Einladung fragte nach mindestens 16 Jahren,
  der Probezugang danach nach 18. Jetzt fragt auf einem Probe-Server beides nach 18 (der Server prüft es und speichert
  den genauen Wortlaut mit); normale Server bleiben bei 16. Datenschutzhinweise und Anleitung nennen beides, die
  Textversion steigt auf 2026-12-19 (Betreiber bestätigen die Texte einmal neu). Ein Test prüft, dass Anfrage und
  Probezugang dasselbe Alter verlangen.

## [9.1.17] – 19.12.2026

Fehlerbehebung zu 9.1.16. Details: `docs/versionen/9.1.17.md`.

### Behoben
- **Englische Oberfläche: Texte zur Einladung waren deutsch.** Neun neue Texte aus 9.1.16 („Einladung anfordern“,
  „Noch kein Zugang? Einladung anfordern“, „In der App öffnen“ und die Hinweise auf der Anfrage- und Status-Seite)
  hatten ihre englische Fassung in der falschen Liste. Gefunden hat es der vollständige Testlauf vor dem Einspielen;
  9.1.16 wurde deshalb nicht eingespielt.

## [9.1.16] – 19.12.2026

Probe-Server (probe.backsaide.de): Einladung anfordern und Agent in der App. Details: `docs/versionen/9.1.16.md`.

### Neu
- **Einladung anfordern, auch in der Handy-App.** Unter „Koppeln“ steht „Noch kein Zugang? Einladung anfordern“. Der
  Knopf öffnet die Anfrage-Seite des Servers aus dem Adressfeld im Browser des Handys. Formular, Einwilligung und
  privater Status-Link bleiben beim Server. Im Browser heißt der Link auf der Startseite eines Probe-Servers genauso.
- **Probe-Server: angenommene Anfrage wird zur Einladung.** Nimmt der Betreiber an, entsteht noch kein Konto. Über den
  Status-Link holt die Person einmalig eine Einladung ab und richtet damit einen Testzugang ein, mit Agent,
  Zurücksetzen und Ablauf wie bei jeder Einladung. Danach trägt „In der App öffnen“ Adresse und Code in die App ein.
  Ohne Probe-Modus bleibt alles wie in 7.5.

### Behoben
- **Agent fehlte in der App.** Auf einem Probe-Server erschien der Agent nur für Konten aus einer Einladung. Wer über
  eine Bewerbung kam, sah ihn nicht, auch nicht in der App. Jetzt hat jedes Konto dort den simulierten Agenten, in der
  Optik von Agentic OS (umschaltbar). Echtes Claude läuft auf dem Probe-Server weiterhin nicht.

## [9.1.15] – 18.12.2026

Fehlerbehebung für den Probe-Server (probe.backsaide.de). Details: `docs/versionen/9.1.15.md`.

### Neu
- **Handy-App kennt die Adresse ihres Servers.** Jeder Server schreibt beim Herunterladen der App seine eigene Adresse
  in die App-Datei, an eine Stelle, die die Signatur ausdrücklich frei lässt (APK Signing Block, Signatur bleibt
  gültig, mit `apksigner verify` geprüft). Die App trägt sie beim ersten Start ins Feld „Server“ ein; man bestätigt sie
  wie bisher. Der Fingerabdruck eines Heimnetz-Servers kommt bewusst nicht mit, weil diese Stelle nicht signiert ist;
  dafür bleibt der QR-Code vom PC.

### Behoben
- **Einladung zum Ausprobieren: Zugang im Browser an einem anderen Gerät.** Nach dem Einlösen zeigte die Seite nur
  den Koppelcode für die App. Der Zugang im Browser ging nur über einen Knopf, der allein in diesem Browser wirkt.
  Wer die Einladung am Handy einlöste, kam am PC nicht auf den Server. Jetzt zeigt die Seite auch den Code für den
  Browser, mit Anleitung zum Eintippen am PC.

## [9.1.14] – 18.12.2026

Fehlerbehebung für den Probe-Server (probe.backsaide.de). Details: `docs/versionen/9.1.14.md`.

### Behoben
- **Handy-App: Koppeln einer neuen Person auf einem von außen erreichbaren Server.** Der Koppelcode wurde angenommen,
  die App meldete danach aber „zu viele Geräte“ und beim nächsten Versuch „Koppelcode nicht gültig oder abgelaufen“.
  Ursache: Eine neue Person muss dort zuerst die Zwei-Faktor-Anmeldung einrichten, und diese Antwort des Servers
  kannte die App nicht. Jetzt meldet sich die App an und zeigt gleich die Einrichtung des zweiten Faktors.
- **Handy-App: Koppelcode, für den das neue Gerät noch einen Authenticator-Code braucht** (Code vom Verwalter für ein
  Mitglied): Die App fragt jetzt nach dem Code, statt den neuen Schlüssel zu verlieren.
- **Handy-App: „zu viele Geräte“ nur noch, wenn es stimmt.** Andere Ablehnungen nach dem Koppeln haben einen eigenen
  Text.

## [9.1.13 I] – 18.12.2026

Interne Fassung (nicht veröffentlicht). Details: `docs/versionen/9.1.13.md`.

### Neu
- **Probe-Server: simulierter Agent für Testpersonen.** Sieht aus wie ein Chat mit Claude, ohne Logo, mit der Optik
  „Agentic OS“ (umschaltbar auf „Cockpit“). Es läuft keine KI und kein Claude: „merke …“ legt eine Notiz an,
  „aufgabe …“ trägt eine Aufgabe ein, „suche …“ durchsucht die eigenen Notizen, alles andere wird als Notiz unter
  `Agent-Probe/` gespeichert, mit einem Satz dazu, was Claude auf dem eigenen Server täte.
- **Probe-Server: Einschränkungen ganz am Anfang.** Die Einladungsseite nennt alle Sperren (auch Bewerbungen, Umzug,
  Import, Teilen, Sicherungen, Updates, Verwaltung, 5 MB je Datei) und dankt Sebastian Kauffmann für das Überlassen
  der Oberfläche „Agentic OS“; die Willkommensseite erinnert nach dem Einlösen daran.
- **Agent groß:** Steht der Agent (Cockpit oder Simulation) vorn, klappen die Seitenleisten links und rechts
  automatisch ein und kommen beim Wechsel zurück.
- **Authenticator-Code für Agenten-Starts nur einmal je Browser-Anmeldung** statt bei jedem Klick auf „Agent“, für
  höchstens 30 Minuten (Sicherheitsprüfung: auch bei abgeschalteter Auto-Abmeldung). Ein neu eingerichteter zweiter
  Faktor, Abmelden oder Leerlauf beenden die Freigabe. Die Handy-App fragt weiter jedes Mal (Bildschirmsperre oder
  Code).

### Behoben
- **Rechner-Agent mit abgelehntem Schlüssel:** Er versuchte es endlos neu. Lehnt der Server den Schlüssel ausdrücklich
  ab (oder hat er ihn widerrufen), endet er jetzt mit eigenem Code, und das Windows-Symbol meldet „Vom Server
  abgelehnt: bitte neu koppeln“, statt ihn alle 5 Sekunden neu zu starten. Ablehnungen eines Proxys, „erst zweiten
  Faktor einrichten“ und ein fremder Server (fremdes Netz) werden wie bisher später erneut versucht.

### Geändert
- **Probe-Server: Testpersonen behalten höchstens 50 MB Anhänge je Tresor**; die Grenze für den ganzen Server bleibt
  2 GB, damit eine einzelne Testperson nicht alle anderen aussperrt.

## [9.1.12 I] – 17.12.2026

Interne Fassung (nicht veröffentlicht). Details: `docs/versionen/9.1.12.md`.

### Behoben
- **Koppelcode im Notfall-Zugang und unter „Gerät verbinden“:** Statt immer „zu viele Koppelcodes offen“ steht jetzt
  die echte Ursache da (abgemeldet, falsche Adresse, wirklich zu viele, sonstiger Fehler).
- **Seite über die IP-Adresse statt über die Adresse des Servers geöffnet:** Anmeldeseite und Notfall-Zugang warnen und
  verlinken die richtige Adresse; Anmelden und Koppeln melden das statt „Gerätelimit“.
- **Koppelcode, der nicht am zweiten Faktor vorbeiführt (Browser):** Die Seite fragt nach dem Code der
  Authenticator-App, statt „Koppelcode nicht gültig“ zu melden (der Code war da schon verbraucht).
- **`pair` und `emergency-code` als root (Docker ohne `-u`):** Der Befehl gibt root ab und schreibt als Benutzer des
  Servers; vorher nahm der Server keinen der Codes an.
- **Linux-Installer:** Ist nur Port 80 belegt (etwa Homematic auf dem Pi) und 443 frei, bietet er backsAIde direkt auf
  443 mit Zertifikat über einen DNS-Eintrag an, statt den Webserver-Weg zu erzwingen.

### Geändert
- Unter Schlüssel › Geräte und im Reiter Reserveschlüssel ein Hinweis auf den eigenen Schlüssel zum Aufschreiben.

## [9.1.11 I] – 12.12.2026

Interne Fassung (nicht veröffentlicht). Details: `docs/versionen/9.1.11.md`.

### Geändert
- **Vorlesen am Handy:** „Automatisch“ nimmt die in den Handy-Einstellungen gewählte Stimme.

## [9.1.10 I] – 12.12.2026

Interne Fassung (nicht veröffentlicht). Details: `docs/versionen/9.1.10.md`.

### Behoben
- **Handy-App** nimmt wieder die im Handy eingestellte Sprachausgabe statt immer Google (bessere Stimmen möglich).

## [9.1.9 I] – 12.12.2026

Interne Fassung (nicht veröffentlicht). Details: `docs/versionen/9.1.9.md`.

### Neu
- **Online-Stimmen zum Vorlesen** per Schalter (Voreinstellung aus), mit Hinweis, dass der Text an den Anbieter geht.

## [9.1.8 I] – 12.12.2026

Interne Fassung (nicht veröffentlicht). Details: `docs/versionen/9.1.8.md`.

### Neu
- **Vorlesestimme wählbar** (Einstellungen, Allgemein) mit Hörprobe; gilt für Notizen und Jarvis; nur Offline-Stimmen.
- **Handy-App** liest von sich aus mit den Sprachdiensten von Google, wenn installiert.


### Geändert
- **Anmeldeseite am Computer:** Kopf groß über dem Schriftzug; Handy unverändert.

## [9.1.7 I] – 12.12.2026

Interne Fassung (nicht veröffentlicht). Details: `docs/versionen/9.1.7.md`.

### Geändert
- **Interne Fassungen** zeigen überall „I“ hinter der Nummer (App, Server, Einstellungen, Verwaltung, „Was ist neu“,
  Rechner-Agent), Schalter `BACKSAIDE_INTERN=1`. Die technische Nummer bleibt x.y.z. `export-public` verweigert
  interne Bauten. Veröffentlichungen zählen lückenlos ab der letzten öffentlichen Nummer.
- **„Was ist neu“:** neue Felder `de_std`/`en_std` für Punkte, die nur in der Standard-Fassung gelten.

## [9.1.6] – 12.12.2026

Wartungsversion (intern, nicht veröffentlicht), ohne Änderung an der Standard-Fassung. Details: `docs/versionen/9.1.6.md`.

## [9.1.5] – 12.12.2026

Wartungsversion (intern, nicht veröffentlicht). Details: `docs/versionen/9.1.5.md`.

### Geändert
- **Kopfleiste:** Der Knopf „Notizen“ zeigt ein Notizbuch (Lucide „notebook-pen“) statt des Symbols „files“, das auf
  dem Handy ohne Beschriftung wie „Kopieren“ aussah.

## [9.1.4] – 11.12.2026

Wartungsversion (intern, nicht veröffentlicht). Details: `docs/versionen/9.1.4.md`.

### Behoben
- **Agenten-Cockpit:** Ein neuer Chat, der auf die erste Nachricht wartet, galt als „arbeitet“ (drehendes Rädchen).
  Claude Code meldet sich in diesem Modus erst nach der ersten Nachricht; bis dahin ist der Chat jetzt „bereit“.

## [9.1.3] – 11.12.2026

Kleine Verbesserungen aus dem Praxistest (intern, nicht veröffentlicht: im Praxistest gehen nur Sicherheitsupdates
hinaus). Details: `docs/versionen/9.1.3.md`.

### Geändert
- **Schriftzug:** Anmelde-, Willkommens- und Einrichtungsseiten zeigen die Schriftzug-Grafik der oberen Leiste statt
  eines nachgebauten Text-Schriftzugs (dort war „AI“ kleiner und ohne Farbverlauf).
- **Eingabeprüfung für Chats (Server und Rechner-Agent):** Eine Freigabe darf jetzt Erlauben-Regeln für die laufende
  Sitzung mitschicken, aber nur solche, die Claude mit genau dieser Frage selbst vorgeschlagen hat, nur mit Ziel
  „Sitzung“, nie für ein ganzes Befehlswerkzeug. Alles andere wird wie bisher entfernt (die Freigabe gilt dann einmal).

## [9.1.2] – 10.12.2026

Fehlerbehebung für den Rechner-Agenten unter Windows. Details: `docs/versionen/9.1.2.md`.

### Behoben
- **Virenschutz blockierte den Rechner-Agenten:** Kaspersky meldete den Installer `Installieren.vbs` und das
  Einspielen als Schadsoftware-Verhalten (`PDM:Trojan.Win32.Generic`) und entfernte Teile des Agenten. Ursache war die
  Kette VBS → versteckte PowerShell mit `-ExecutionPolicy Bypass` → Autostart-Eintrag, wie sie auch Schadsoftware nutzt.
  Ein erster Ersatz, ein Programm, das sich selbst installiert, wurde ebenso gemeldet (Muster „Dropper“; bei VirusTotal
  auch Microsoft `Wacatac.B!ml`). Jetzt:
  - Ein normaler Installer `backsAIde-Rechner-<Version>-Setup.exe` (Inno Setup 7): installiert für den eigenen
    Benutzer, ohne Administratorrechte, Eintrag unter Apps, Startmenü, Häkchen „Mit
    Windows starten“. Entfernen über Windows-Einstellungen › Apps.
  - `backsAIde Rechner.exe` ist nur noch das Symbol im Infobereich (C#, gebaut mit dem Compiler, der in Windows
    enthalten ist). Es läuft mit den normalen Rechten der Person, kopiert sich nicht, sucht und beendet keine fremden
    Prozesse und startet nichts über `cmd`, PowerShell oder wscript.
  - Der Agent schreibt sein Protokoll selbst (`rechner start --protokoll <Datei>`) und beendet sich, wenn sein Symbol
    nicht mehr läuft (`--symbol <Prozess>`).
  - Ein Update über 7.4 bis 9.1.1 entfernt die alte Installation in `%LOCALAPPDATA%\Programs\backsAIde-Rechner` und
    ihre Verknüpfungen; läuft sie noch, bittet der Installer, das alte Symbol zu beenden. Die Kopplung
    (`%APPDATA%\backsAIde-Rechner`) und der Arbeitsordner bleiben unberührt.
- **Rechner-Agent nach einem Server-Neustart:** Ein neu gestarteter Server bleibt gesperrt, bis sich jemand anmeldet,
  und weist den Agenten ab. Der Agent hielt das für „Server aus“, schickte Weckpakete und meldete „vermutlich ganz aus
  oder ohne Netz“. Jetzt fragt er beim Server nach, erkennt die Sperre und sagt einmal: „Der Server ist gesperrt …
  Bitte einmal in backsAIde anmelden“; das Symbol zeigt dazu eine Sprechblase. Nach der Anmeldung verbindet er sich
  von selbst.
- Handy-App: Die Offline-Warteschlange benannte ihre Dateien mit den Ziffern der Telefonsprache (z. B. arabische
  Ziffern) und fand sie danach nicht wieder. Jetzt immer mit ASCII-Ziffern.

## [9.1.1] – 09.12.2026

Sicherheitsupdate nach einer vollständigen externen Code-Prüfung des öffentlichen Quelltexts, jeder Befund einzeln
von Hand geprüft, Fehlalarme eingeschlossen. Details: `docs/versionen/9.1.1.md`.

### Sicherheit
- **Server einfrieren über eine präparierte Notiz (ReDoS):** 34 reguläre Ausdrücke in Kern, Server und Import brauchten
  bei langen, gezielt gebauten Zeilen quadratische Zeit (Beispiel: Überschrift mit 50.000 Leerzeichen 21 s). Weil der
  Server beim Start alle Notizen neu einliest, hing er auch nach jedem Neustart wieder. Alle 34 Stellen sind linear
  umgeschrieben (Ergebnis bei normaler Eingabe gleich, per Zufallsvergleich alt gegen neu geprüft); Längenprüfungen
  stehen jetzt vor dem Ausdruck. Neue Tests messen jeden schlimmsten Fall mit mindestens 50.000 Zeichen.
- 14 gleichartige Ausdrücke im Browser und in den Erweiterungen ebenso umgeschrieben (dort hätte nur ein Tab oder eine
  Erweiterung gehangen).
- WebSocket-Verbindungen prüfen den Pfad wie normale Anfragen (`rawPathOk`).
- Mail-Schutz gegen das eigene Netz: Adressen im NAT64-Bereich `64:ff9b::/96` und IPv4-in-IPv6 werden über die
  eingebettete IPv4 geprüft; öffentliche Anbieter funktionieren damit auch auf reinen IPv6-Servern, die ausgeschriebene
  Form ist nicht mehr durchlässig.
- Installer Linux/Mac: Node.js v22.24.0 mit fest eingetragenem SHA-256 je Architektur, `curl` nur über HTTPS
  (auch bei Weiterleitungen).
- `wake.ts` ruft `powershell.exe` mit absolutem Pfad auf. Android-Manifest: `usesCleartextTraffic="false"`.
  `build-apk.mjs` prüft das Signier-Zertifikat vor dem Kopieren. Unsichtbare Steuerzeichen in Filtern als `\u`-Escapes;
  der Chat-Filter entfernt zusätzlich U+061C.

### Behoben
- Anmeldeseite lud sich in einer Schleife neu, wenn das Cookie einer wegen Untätigkeit beendeten Sitzung übrig war
  (gemessen 221 Neuladungen in 12 s). Der Server löscht das Cookie mit der Antwort `session_idle`.
- Gemeinsam bearbeitete Notizen: Ein fehlgeschlagenes Speichern (z. B. volle Platte) wurde nur mit `BSA_DEBUG`
  gemeldet und erst beim nächsten Tippen wiederholt. Jetzt immer protokolliert (ohne Inhalt), automatisch wiederholt.
- Zertifikat nach Domainwechsel: Das Zertifikatsskript prüft auch, ob das Zertifikat zur Domain passt.
- Mac-Installer: Ein Node-Prozess auf einem Port ließ belegte Ports anderer Dienste übersehen.
- Sortierung mit Umlauten und Kleinbuchstaben (Startseiten-Auswahl, Wiederherstellen, Pinnwand); bei langen Listen
  fielen diese Einträge beim Kürzen heraus. Englisch „1 recipient“ statt „1 Recipients“. Postfach-Kennung aus dem
  Zufallsgenerator des Browsers statt `Math.random`.
- 30 nicht mehr benutzte alte Handbuch-Bilder entfernt.

## [9.1.0] – 09.12.2026

Probe-Server zum Ausprobieren per Einladung, Text aus Foto, Wünsche aus dem Handytest vom 08.12.2026. Baut auf dem
veröffentlichten 9.0.0 auf; was 9.0.0 schon enthält (Tastatur nach der App-Sperre, offline geänderte Notizen in der
App, lange Titel, Zurück-Taste unter Android, Android 15), steht hier nicht noch einmal. Details, Sicherheitsprüfung
und Grenzen: `docs/versionen/9.1.0.md`, Rechtsprüfung: `docs/RECHTSPRUEFUNG-9.1.0.md`.

### Neu
- **Probe-Server** (Start mit `BSA_PROBE=1`, ab Werk aus): Zugang nur über einen persönlichen Einladungslink des
  Besitzers (einmal gültig, 48 Stunden, gespeichert nur als SHA-256-Prüfwert). Beim Einlösen Name, Regeln und
  18+-Bestätigung; danach Koppelcode mit QR-Code für die App und ein Anmeldelink für den Browser.
- **Zurücksetzen bei Untätigkeit:** Nach 10 Minuten ohne Bedienung warnt die Oberfläche, nach 12 Minuten setzt der
  Server den persönlichen Tresor der Testperson auf einen Beispielinhalt zurück. Der Zugang endet nach 1 bis 30 Tagen
  (Standard 14), dann löscht der Server das Konto. Besitzer und von Admins angelegte Konten sind nie betroffen.
- **Gesperrte Funktionen für Testpersonen:** E-Mail, Claude/MCP, Agenten-Cockpit, Erweiterungen (samt ihrer
  Geheimnisse), Rechner-Agent, Sicherung, Import, Update, Teilen des eigenen Tresors und die Verwaltung sperrt der Server selbst (403 `probe_locked`); ansehen bleibt möglich,
  die Oberfläche erklärt die Sperre mit Link zur Anleitung.
- **Verwaltung „Einladungen“** für den Besitzer: erstellen, Link einmal anzeigen, Liste, zurückziehen.
- Dateigrenzen auf dem Probe-Server: 5 MB je Datei, 2 GB insgesamt (änderbar mit `BSA_FILES_MAX_MB`).
  Höchstens 7 automatische Sicherungen, damit gelöschte Testkonten nach einer Woche auch aus den Sicherungen sind.
- Datenschutzhinweis um einen Absatz zum Probe-Server ergänzt.
- **Text aus Foto** (läuft mit Claude Code, ab Werk aus): Foto aufnehmen (App: Kamera) oder Bild wählen; Claude Code
  auf dem eigenen Rechner (Rechner-Agent ab 9.1.0) erkennt Hand- und Druckschrift. Vorschlag zum Bestätigen: neue
  Notiz mit Vermerk „von Claude aus Foto erkannt“ und Foto als Anhang, Termine als `- [ ] … 📅 JJJJ-MM-TT`. Einschalten
  nur mit bestätigtem Hinweis; der Server begrenzt auf 20 Fotos pro Stunde, Claude darf in dieser Sitzung nur das eine
  Foto lesen (keine Befehle, keine MCP-Werkzeuge), in einem eigenen Ordner auf dem Rechner, der danach gelöscht wird,
  ohne Sitzungsprotokoll. Die Erkennung lädt die eigene CLAUDE.md, Erinnerungen und Hooks der Person nicht
  (`--setting-sources local`). Ortsangaben und andere Zusatzdaten (Exif) entfernt der Server vorher. Für Testpersonen
  eines Probe-Servers gesperrt. Datenschutzhinweis (auch der des Servers, Textversion 2026-12-09) um einen Absatz
  ergänzt (Entwurf).
- **Eingabe im Agenten-Cockpit am Handy wie bei Claude:** „+“ hängt Bilder und Dateien an (Kärtchen mit Kreuz zum
  Entfernen), der runde Knopf sendet und wird zum Stopp, solange Claude arbeitet. Das Feld liegt über dem leeren
  Eingabefeld von Claude Code, so gibt es nur eine Stelle zum Tippen.
- **Dateien für Claude:** PDF, Word, Excel, PowerPoint, OpenDocument und Text (je bis 10 MB), am Inhalt geprüft,
  Ablage `~/arbeit/dateien`; ein Projekt darf nicht mehr „dateien“ heißen.
- **Schriftzug und Abgleich:** Oben steht der Schriftzug der Webseite, groß und mittig. Grüne oder rote Linien über
  Formatleiste und Statuszeile zeigen den Abgleich mit dem Server. Der Agent-Punkt ist grün mit verbundenem Rechner,
  rot ohne.
- **Logo:** Willkommens- und Anmeldeseite zeigen den feinen Kopf des Webseiten-Logos statt der App-Symbol-Kachel. Der
  Sperrbildschirm der Android-App zeigt denselben Kopf über dem farbigen Schriftzug; die Entsperr-Abfrage heißt
  „Notizen entsperren“.
- **Vernetzung:** Schalter „Titel anzeigen“, ab Werk aus. Ohne ihn zeigt der Graph nur Punkte; der Punkt unter der
  Maus oder ein angetippter Punkt zeigt seinen einen Titel. Die Wahl liegt auf dem Server.
- **Hinweise einmal gesehen:** Ein Hinweis, der 3 Sekunden sichtbar war, kommt nicht wieder, bis sich sein Inhalt
  ändert oder verschlechtert (serverseitig je Person, wie „Später“). Erinnerungen an Zwei-Faktor-Anmeldung und
  Reserveschlüssel kommen nach 30 Tagen wieder. Verwaltung › Zustand zeigt weiter alle aktuellen Warnungen.
- **Zurück-Taste im Browser** geht schrittweise zurück wie die Zurück-Taste der Android-App: erst Menü, Dialog oder
  Seitenleiste schließen, dann zur vorigen Notiz, dann zur Notizenseite; erst danach verlässt sie backsAIde.
- **Neue Notiz offline im Browser:** Ohne Verbindung angelegte Notizen warten nur im Arbeitsspeicher der Seite (nie im
  Browser-Speicher). Ein Warnhinweis bittet, die Seite offen zu lassen, und der Browser fragt vor dem Schließen nach.
  Mit der Verbindung gehen sie zum Server; ist der Name dort schon vergeben, entsteht eine Kopie.
- **Android:** Bleibt der gekoppelte Rechner-Agent bei offenem Server eine Weile weg (zwei Prüfungen, etwa alle 15
  Minuten, App im Hintergrund), meldet die App einmal leise „Rechner-Agent nicht verbunden“.
- **Agenten-Cockpit:** Der eigene Menüknopf am Reiter entfällt; erneutes Tippen auf den aktiven Reiter öffnet seine
  Aktionen. Gleiche Abstände zwischen den Befehlsgruppen.

### Behoben
- Knöpfe, die direkt aneinander standen, haben auf allen Seiten der Verwaltung und der Einstellungen Abstand zum
  nächsten Knopf, zur Überschrift und zu Code.
- Ein Klick auf das Logo führt auch auf breiten Bildschirmen aus der Vernetzung zurück zur Notiz.
- „Notizen“ von einer anderen Seite aus verlässt die Vernetzung; ein offenes Agenten-Cockpit bleibt dabei vorn.
- Linux- und Mac-Installer hinter einem eigenen Webserver: Bei einem selbst ausgestellten oder nicht passenden
  Zertifikat sagt die Abschlussprüfung jetzt genau das (backsAIde läuft, Browser warnt, Claude kann sich so nicht
  verbinden), statt endlos zu scheitern. Für eine reine IP-Adresse nennt die Anleitung keinen certbot-Befehl mehr,
  sondern den Weg über eine Domain.

### Bekannte Grenzen
- Offline anlegen im Browser gilt nur für neue Notizen; bestehende Notizen lassen sich im Browser offline nicht
  ändern. Wird die Seite vorher geschlossen, ist die offline angelegte Notiz weg.
- Text aus Foto ist noch nicht auf echtem Handy und echtem Rechner mit echtem Claude geprüft. Das Zählwerk für 20
  Fotos pro Stunde beginnt nach einem Server-Neustart neu.

## [9.0.0] – 08.12.2026

Neue Gestaltung „Papier mit Lila“ nach den Gestaltungsprüfungen vom 06. und 07.12.2026 (Web und Android), dazu
Fehlerbehebungen für die Android-App und das Handy. Erste Veröffentlichung seit 8.5.1: enthält alle Änderungen von
8.6.0, 8.7.0 und 8.8.0 (nur intern gebaut). Details, Sicherheitsprüfung und Grenzen: `docs/versionen/9.0.0.md`.

### Neu
- **Gestaltungssystem:** Farben, Abstände, Schriftgrößen und Rundungen als Tokens, hell und dunkel, alle Text- und
  Rahmenkontraste nach WCAG AA (im Test nachgerechnet). Lila nur dort, wo man handeln soll; Verlauf nur im Logo.
- **Schriften Source Sans 3 und Source Serif 4** (SIL OFL 1.1), vom eigenen Server unter `/fonts/` ausgeliefert, keine
  Anfrage an Google oder ein CDN.
- **Knöpfe in Stufen** (ruhig, `.primary` höchstens einmal je Bereich, `.soft`, `.link`, `.danger`), eine Regel für
  alle Felder, gefüllte Abzeichen (ok, offen, Warnung), Hinweiskasten `.info`, Symbole aus Lucide (ISC).
- **App-Rahmen:** eine Kopfzeile auf jeder Seite, höchstens ein Hinweis sichtbar, die übrigen hinter einer Glocke mit Zähler, „Später“
  serverseitig mit Inhalts-Fingerabdruck (`GET`/`POST /v3/me/hinweise`), Reiter unter 480 px als Auswahlliste,
  neue Anmeldeseite, in der App bei offener Tastatur nur Notiz und Formatleiste.
- **Verwaltung und Einstellungen:** Zustand sortiert (Probleme oben mit nächstem Schritt, Ausgeschaltetes
  eingeklappt), Knopf „Server neu starten“ für Admins (`/v2/server/restart`, mit Bestätigung und Protokolleintrag),
  Hinweis im Container statt MAC-Adresse, kein Ergebnis „in Ordnung“ vor der ersten Sicherung.
- **Agenten-Cockpit:** Farben der App über den Erweiterungsrahmen (folgt dem Thema sofort), ein Hauptknopf „+ Claude“,
  Verbrauch fest im Kopf, Gruppen „Sitzung“, „Einfügen“, „Erweitern“, Steuertasten ohne Sitzung gesperrt.
- **Android:** Tag- und Nachtthema wie das Handy, Systemleisten in der Flächenfarbe, kein weißes Aufblitzen, App-Sperre
  als geprüfter Zustandsautomat, Benachrichtigungsfrage erst nach dem Koppeln, eigenes Benachrichtigungssymbol.
- **Server nach Neustart:** Die App prüft etwa alle 15 Minuten, ob der Server nach einem Neustart gesperrt ist, öffnet
  ihn mit ihrem Schlüssel und meldet das (sonst „Server gesperrt“), damit sich auch der Rechner-Agent wieder verbindet.

### Behoben
- Aus der Sicherheitsprüfung des Baus: L1 bis L6, I1 und I7; aus der unabhängigen Gegenkontrolle S1 bis S3
  (Warnungen nie eingeklappt, Tastatur unter dem Sperrbild gesperrt, Neustart wartet auf laufende Arbeit).
- Nach der Design-Gegenprobe: dunkle Feldrahmen in Dialogen 3:1, Einstellungen/Verwaltung mit Liste links auf breiten
  Bildschirmen, flacheres Hinweisband am Handy, kein Ziehgriff in Bestätigungen, Symbole in der Dateileiste,
  größere Klickflächen, „Anhalten“ im Cockpit abgesetzt, ETag für Oberflächen-Dateien.
- Schnellwechsler: Enter öffnet immer die Notiz zum eingetippten Text, auch wenn die Liste auf einem langsamen Gerät
  noch nicht nachgezogen hat.
- Ein Klick auf einen Suchtreffer holt den Fokus nicht mehr in die Notiz zurück, wenn gleich danach ein Fenster wie
  der Schnellwechsler aufgeht; die nächsten Tasten landen dort und nicht in der Notiz dahinter.
- Verwaltung: Ein Text, der getippt wird, während eine Antwort des Servers noch unterwegs ist (Begrüßungstext der
  Bewerbungen, Höchstzahl der Mitglieder), wird nicht mehr von der verspäteten Antwort überschrieben.
- Warnzeichen: überall dieselbe tiefrote Scheibe mit hellem Dreieck, im dunklen Modus mit hellem Rand gut sichtbar.
- Einstellungen: die gewählte Akzentfarbe behält ihre Farbe; die Seitenliste ist links bündig.
- Handy: Eigenschaften einer Notiz starten zugeklappt; Wertfeld in voller Breite, „×“ direkt daneben.
- Eine unbekannte Notiz bietet „Neue Notiz mit diesem Namen“ an; Wortzählung bei Live-Notizen.
- **Android-App offline:** Änderungen an bestehenden Notizen ohne Verbindung werden gemerkt und gesendet, sobald die
  Verbindung zurück ist. Vorher kam endlos „Speichern nicht möglich“.
- **Lange Notiztitel** brechen am Handy um, statt die Seite über den Bildschirmrand zu schieben (Fehler seit 8.2.4);
  die Statuszeile unter dem Titel springt nicht mehr.
- „Notizen“ im Hauptmenü holt eine Notiz aus der Graph-Ansicht zurück.
- **Android, Zurück-Taste:** schließt zuerst ein offenes Hauptmenü und einen offenen Dialog, statt die Seite zu
  verlassen.
- **Android:** Die Tastatur funktioniert nach der App-Sperre wieder.
- **Agenten-Cockpit am Handy:** Das Terminal bleibt in seinem Bereich, ein Tipp setzt den Fokus in die Eingabezeile.
- **Android 15:** Die App stürzt beim Start nicht mehr ab (gemeldet auf einem Xiaomi-Handy).

### Bekannte Grenzen
- Das Cockpit behält wegen seiner CSP die Systemschrift. Keine Suche in der Kopfzeile.

## [8.8.0] – 08.12.2026 (veröffentlicht mit 9.0.0)

Funde aus dem Handytest vom 06.12.2026 und Wunsch des Inhabers. Interner Build, veröffentlicht mit 9.0.0; enthält
alle Änderungen von 8.6.0 und 8.7.0 (beide nur intern im Praxistest gebaut). Details: `docs/versionen/8.8.0.md`.

### Neu
- **Bewerten und Rückmeldung:** „Bewerten“ in der Fußzeile jeder Seite und ein Abschnitt unter Menü › Über führen zu
  den GitHub-Discussions des öffentlichen Projekts und zur Projektseite (Stern). backsAIde sendet dabei nichts.
- **Einblendung „Gefällt dir backsAIde?“:** ab drei Tagen nach dem Anlegen des Kontos beim Start der Seite, auf jedem
  Gerät, mit „Jetzt bewerten“ (öffnet GitHub, fragt nie wieder), „Später“ (14 Tage) und „Nicht mehr anzeigen“. Die Wahl
  liegt beim Konto auf dem Server und gilt auf allen Geräten (`GET`/`POST /v3/me/bewertung`); in der Auskunft enthalten.
- **Tasten „Bild ↑“ / „Bild ↓“** im Cockpit (Page Up/Down für Claudes Vollbild-Ansicht).
- **Handy-Bedienung:** Hinter dem Agenten-Cockpit ist die Reiterzeile ausgeblendet, der Stift oben führt zur letzten
  Notiz zurück. Seitenleisten und das Menü ☰ schließen per Wischen nach links. Das Logo bringt alles in die
  Ausgangsposition (Menü und Seitenleisten zu, letzte Notiz vorn). Die Bewertungs-Knöpfe stehen gleich groß untereinander.

### Behoben
- **NAS/Docker: sauberes Anhalten.** Beim Anhalten des Containers (`docker stop`, Neustart, Update des Images)
  stürzte das Startskript mit `EPERM` ab, weil ihm das Recht fehlte, das Signal an backsAIde weiterzugeben; der Server
  endete ohne geordnetes Herunterfahren. Alle Compose-Dateien erhalten `KILL` unter `cap_add`, das Startskript meldet
  den Fall statt abzustürzen. Gefunden im Praxistest mit Docker. **Wer backsAIde schon in Docker betreibt: in der eigenen
  `compose.yaml` unter `cap_add` die Zeile `- KILL` ergänzen** (Test `nas-stop-8.8.0.test.ts`).
- **Cockpit am Handy zu klein:** Die Seite meldet Erweiterungsrahmen die sichtbare Höhe (`viewport` → `--bsa-vh`);
  auf Touch-Geräten füllt das Terminal sie unabhängig von der Höhenstufe, die Steuertasten stehen in einer Zeile direkt
  darunter.
- **Zurückblättern am Handy:** Auf dem zweiten Bildschirm des Terminals (Claudes Vollbild-Ansicht, ohne Verlauf) wird
  Wischen in Bild hoch/runter für das Programm übersetzt.

## [8.7.0] – 06.12.2026 (veröffentlicht mit 9.0.0)

Wünsche des Inhabers vom 06.12.2026 und Funde aus dem Praxistest. Im Praxistest gebaut, veröffentlicht mit 9.0.0. Details,
Sicherheitsprüfung und Grenzen: `docs/versionen/8.7.0.md`.

### Neu
- **Agenten-Cockpit mit mehreren Rechnern:** Neue Sitzungen versuchen die Rechner der Person in fester Reihenfolge
  (gewählter Rechner, sonst Kopplungsreihenfolge) statt immer den zuletzt verbundenen. Wer nicht binnen 4 Sekunden auf
  einen Ping antwortet oder den Start ablehnt, gibt an den nächsten verbundenen ab. Der Reiter nennt den Rechner und
  die übersprungenen, das Protokoll vermerkt den Wechsel (`rechner.switch`). Wahl in Kommandozentrale › Projekte
  (`PUT /v3/vaults/<v>/ext/<ext>/machine`, RPC `terminal.machine`). Projektliste und Vorgänge fragen den ersten
  antwortenden Rechner.
- **Eingabezeile auf Touch-Geräten:** Unter dem Cockpit-Terminal eine eigene Eingabezeile, xterm nimmt dort keine
  Tastatur an (Android-Tastaturen setzten Text doppelt ein, xterm.js #3600/#4173). Text geht als markiertes Einfügen
  plus Enter, wenn das Programm es verlangt. Wischen scrollt den Verlauf (xterm.js #5489). Am PC unverändert.
- **Test-App ohne Bildschirmschutz:** nur `de.backsaide.app.test` erlaubt Bildschirmfotos (für die Anleitung); die
  echte App behält `FLAG_SECURE`. Die Identitätsprüfung der App protokolliert im Fehlerfall Art und Adresse
  (`logcat`, Tag `BSA`), ohne Codes oder Schlüssel.

### Bekannt
- Fortsetzen eines Chats bleibt auf dem ersten Rechner der Reihenfolge, auch wenn der Chat auf einem anderen lief.
- Die Eingabezeile erscheint auf jedem Gerät mit grobem Zeiger, also auch auf Tablets mit Tastatur.
- Der Fehler 599 beim Koppeln der Test-App ist nicht nachgestellt; Vermutung und Diagnoseweg in der Versionsnotiz.

## [8.6.0] – 03.12.2026 (veröffentlicht mit 9.0.0)

Wünsche des Inhabers vom 02.12.2026 und Funde aus dem Praxistest. Im Praxistest gebaut, veröffentlicht mit 9.0.0. Details,
Sicherheitsprüfung und Grenzen: `docs/versionen/8.6.0.md`.

### Neu
- **Agenten-Cockpit in der Android-App:** Eine Claude-Sitzung auf dem eigenen PC bestätigt die Displaysperre des Handys
  (Finger, Gesicht oder PIN) statt des Authenticator-Codes. Ab Android 11, einmal mit einem Code eingerichtet, gilt
  90 Tage. Schlüssel im Android-Keystore, signiert nur bei entsperrtem Handy; der Server kennt nur den öffentlichen
  Schlüssel. Im Browser sichtbar und entfernbar unter Schlüssel › Geräte, jedes Einrichten und Entfernen ist ein
  Vorgang. Der Browser fragt weiter nach dem Code.
- **Eine Suche für alles:** Die normale Suche findet auch Funktionen und einzelne Einstellungen, oben vor den Notizen,
  mit Alltagswörtern („Handy“, „Backup“, „Abmeldezeit“). Ein Klick öffnet die Seite und zeigt die Einstellung. Nur, was
  die Person erreichen kann. Browser und App.
- **Koppeln über die öffentliche Adresse:** QR-Code, Koppel-Links, Koppel-Text des Rechner-Agenten, Konnektor-Adresse,
  Bewerbungslink und Statusadresse nehmen immer die bestätigte öffentliche Adresse des Servers (`publicUrl` in
  `/v2/health`). Verwaltung › Zustand zeigt sie unter „Adresse zum Koppeln“.
- Bauskript: `BSA_APK_TEST_APP=1` baut eine Test-App `de.backsaide.app.test` neben der echten (nur Entwicklerschlüssel).
- **Rechner-Agent: ein Schalter für Befehle.** Claude darf auf dem PC Befehle nur ausführen, wenn es dort erlaubt ist,
  jetzt für PowerShell und Bash gemeinsam (dazu Befehle im Hintergrund, Werkzeug `Monitor`). Voreinstellung gesperrt;
  eine Einstellung von 8.2 bis 8.5 mit nur „Bash“ gesperrt sperrt ab jetzt auch PowerShell. Menüpunkt im Symbol:
  „Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)“. Das Agenten-Cockpit zeigt beim Start einer
  Sitzung auf dem PC „Befehle gesperrt“ und wo man es ändert.
- **Claude-Werkzeuge mit Kennzeichen:** Alle Werkzeuge für Claude (MCP) sagen jetzt, ob sie nur lesen, etwas ersetzen
  oder löschen können, ob ein zweiter Aufruf etwas ändert und ob sie nach außen wirken (Mail-Anbieter, Erweiterungen).

### Behoben
- **Sicherheit (alt seit 6.3):** Pfade mit Punkt- oder leeren Abschnitten lehnt der Server mit `400 bad_path` ab, der
  Seitenfilter der App ebenso. Darüber hätte die Seite in der App Wege erreichen können, die Schlüssel ausgeben.
- **Windows-Server:** Verwaltung › Zustand warnte fälschlich „PC lässt sich nicht aufwecken“ (GitHub-Issue #1).
- Ein Entwicklungsbau der App löscht die echt signierte APK derselben Version nicht mehr.
- **Oberfläche:** Die Reiter auf Einstellungen, Schlüssel und Verwaltung brechen auf Tablet und PC in eine weitere Zeile
  um, statt neben freiem Platz seitlich zu scrollen (nur auf schmalen Handys bleibt eine wischbare Zeile). Auf dem Handy
  verbreiterte eine lange Auswahlliste die ganze Seite (Einstellungen › Erweiterungen, Verwaltung › Zustand), und die
  Werkzeugleiste des Arbeitsbereichs verdeckte im Hauptmenü den Eintrag „Verwaltung“. Alle Seiten headless auf 390, 820
  und 1440 Pixel Breite geprüft.

### Sicherheitsprüfung mit unabhängiger Gegenkontrolle (vor dem Build behoben)
- Hoch: Punkt- und Leerabschnitte im Pfad; dazu verlangen die Displaysperre-Wege die Kopfzeile `X-BSA-Native` der
  nativen App-Seite.
- Mittel: Displaysperre-Schlüssel sichtbar, entfernbar, mit Vorgang, 90 Tage, nur bei entsperrtem Handy.
- Niedrig: öffentliche Adresse nur nach bestätigter Domain-Selbstprüfung; Schnellwechsler trennt die Art eines Eintrags
  vom Notizpfad; Enter führt keine ungewählte Funktion aus.
- Bewusst offen: keine Schlüssel-Bestätigung (Key Attestation) beim Einrichten der Displaysperre; Entwurf liegt vor.
- Zweite Gegenkontrolle (03.12.): Die Sperrliste des Rechner-Agenten verliert die Befehls-Werkzeuge nicht mehr an der
  Grenze von 40 Namen, ein kaputter Eintrag sperrt Befehle (fail closed); `mail_verschieben` gilt als entfernend
  (Ziel kann der Papierkorb sein); die öffentliche Adresse wird alle 6 Stunden neu geprüft und folgt einem neuen
  Proxy-Zertifikat. Offen für den nächsten Build: Härtung gegen einen übernommenen Server (Einstellungsdateien,
  Hooks), siehe Versionsnotiz.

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
