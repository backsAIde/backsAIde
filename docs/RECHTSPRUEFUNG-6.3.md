# Rechtsprüfung backsAIde 6.3 (Android-App auf dem gemeinsamen Kern, erste Auslieferung von 6.x)

Stand: 18.11.2026. Prüfung nach deutschem und EU-Recht, wie im Fahrplan für 6.3 vorgesehen („Rechtsprüfung: ja. App-
Datenschutzhinweis (Offline-Kopie auf dem Gerät), Update der Rechtstexte für 6.x, Lizenz unverändert“). Das ist eine
sorgfältige technische Einordnung, keine Rechtsberatung. 6.3 ist die erste 6.x-Version, die auf laufende Pis gehen soll;
die mit **Prüfpunkt Fachperson** markierten Stellen sollte vorher eine Fachperson bestätigen. Grundlagen:
`docs/RECHTSPRUEFUNG-6.2.md`, `DATENSCHUTZ.md`, Datenschutzseite des Servers (`packages/server/src/legal.ts`),
`LICENSE.txt`, `LIZENZEN.md`, Fahrplan Teil E.

## 1. Offline-Kopie auf dem Handy (neu in 6.3)

- **Was:** Die App hält für die Arbeit ohne Verbindung auf dem Handy: alle Notizen (Text, Pfad, Änderungszeit) der
  Tresore, die in der App geöffnet wurden, den Anzeigenamen, die Tresorliste, die Einstellungen, für jede in der App
  geöffnete Notiz den Bearbeitungsstand (Yjs, technische Kennungen ohne Namen) und noch nicht gesendete Änderungen.
  Bisher (5.x bis 6.2) hielt die App schon eine Kopie des eigenen Tresors; neu sind geteilte Tresore, also auch Notizen
  anderer Personen.
- **Rechtsgrundlage:** Bereitstellung der Notizen für die Nutzerin auf ihrem Gerät (Art. 6 Abs. 1 Buchst. b DSGVO, soweit
  ein Nutzungsverhältnis mit dem Betreiber besteht, sonst Buchst. f). Rein private oder familiäre Nutzung fällt nicht
  unter die DSGVO (Art. 2 Abs. 2 Buchst. c).
- **Sicherheit (Art. 32, Art. 25):** Nur im privaten Bereich der App; AES-256-GCM mit einem Schlüssel, der im
  Android-Keystore erzeugt wird und ihn nie verlässt; Dateinamen sind HMAC-Prüfwerte mit einem zweiten Keystore-Schlüssel
  (keine Tresor- oder Notizkennungen lesbar); jeder Block ist an seinen Namen gebunden (AAD), vertauschte oder veränderte
  Dateien werden abgelehnt. Android-Backup und Geräteübertragung sind ausgeschlossen (`data_extraction_rules.xml`,
  `allowBackup=false`). Die WebView speichert nichts (`setDomStorageEnabled(false)`, kein localStorage, IndexedDB oder
  Cookies; Playwright-Test prüft es), Zugangsschlüssel und Geräte-Geheimnis erreichen sie nie. Nachweis: JVM-Test
  `BlockStoreTest` (Klartext und Kennungen nicht auf der Platte, anderer Schlüssel öffnet nichts, Manipulation erkannt),
  `NetTest` (Geräte-Geheimnis nie an die Seite). Grenze: Wer das entsperrte Handy in der Hand hat, sieht die Notizen in
  der App, sofern die App-Sperre aus ist (Standard: an, sobald das Handy eine Displaysperre hat); auf einem gerooteten
  Handy kann Schadsoftware die laufende App auslesen. Das ist Stand der Technik und wird im Hinweis nicht verschwiegen.
- **Speicherbegrenzung und Löschen (Art. 5 Abs. 1 Buchst. e, Art. 17):** Abmelden löscht Kopie, Zugangsdaten und die
  Keystore-Schlüssel; Deinstallieren löscht alles. Wird einer Person ein Tresor oder eine Notiz entzogen, bleibt eine
  bereits angelegte Kopie auf ihrem Handy, bis die App das nächste Mal mit Verbindung startet: dann löscht sie die Kopien
  von Tresoren, die die Person nicht mehr sieht, und baut die Kopie jedes Tresors neu aus dem auf, was sie lesen darf.
  Bleibt das Handy offline, bleibt die Kopie; eine ferngesteuerte Löschung gibt es nicht (Sperren des Geräteschlüssels
  verhindert nur neue Abfragen). Eine Anmeldung mit einem anderen Schlüssel oder bei einem anderen Server löscht vorher
  alles der vorigen Anmeldung (Gegenkontrolle 6.3, A-5), damit nichts einer Person bei einer anderen landet; ebenso wartet
  das Abmelden auf einen laufenden Hintergrundabgleich (A-2). **Prüfpunkt Fachperson:** Für Betreiber, die
  Beschäftigten Zugang geben, sollte die Betreiber-Anleitung darauf hinweisen (Herausgabe oder Löschung beim Ausscheiden,
  Art. 5 Abs. 1 Buchst. f). Der Datenschutzhinweis nennt es bereits.
- **Transparenz (Art. 13):** `DATENSCHUTZ.md` (Absatz „Offline-Kopie in der App“) und die Datenschutzseite des Servers
  (Absatz „Android-App“) sind ergänzt. Die App zeigt den Hinweis über „Datenschutz“ im Fuß jeder Seite; ohne Verbindung die
  Texte, die in der App liegen ( `DATENSCHUTZ.md`, `IMPRESSUM.md`, `LICENSE.txt`, `LIZENZEN.md` in den
  APK-Assets).

## 2. Hintergrundabgleich bei geschlossener App

Der Vordergrunddienst (sichtbare Benachrichtigung „Notizen werden im Hintergrund abgeglichen“) schickt etwa jede Minute
noch nicht gesendete Änderungen und holt, solange die App nicht offen ist, neue Änderungen in die Kopie. Er spricht nur
mit dem Server des Betreibers, nicht mit dem Rechteinhaber oder Dritten. Berechtigungen wie bisher (Internet,
Vordergrunddienst Datenabgleich, Benachrichtigungen, Start nach Neustart). Keine neue Datenart; im Hinweis genannt.

## 3. Anwesenheit abschaltbar (offener Punkt aus 6.2, erledigt)

- Jede Person kann ihre Anwesenheit (Name, Farbe, Cursorstelle in gemeinsam geöffneten Notizen) unter Einstellungen,
  Meine Daten ausschalten. Gespeichert wird nur „aus“ beim Konto im verschlüsselten Verzeichnis, Standard „an“. Aus
  heißt: Der Server gibt Namen und Cursor dieser Person nicht weiter, auch nicht nachträglich; eine gerade sichtbare
  Anwesenheit verschwindet bei den anderen sofort (Test `collab-http.test.ts`, unter einer Sekunde). Änderungen am Text
  erscheinen weiter live (sonst wäre gemeinsames Schreiben nicht möglich); wer schreibt, ist aus dem Text selbst nicht
  ablesbar, der Bearbeitungsstand enthält keine Namen.
- Die App sendet keine eigene Anwesenheit (technisch bedingt, sie verbindet sich in kurzen Abfragen).
- Damit ist der Prüfpunkt aus 6.2 (Widerspruchs- bzw. Abschaltmöglichkeit beim Einsatz mit Beschäftigten, Art. 88 DSGVO,
  § 26 BDSG) technisch erfüllt. Ob der Betreiber zusätzlich eine Betriebsvereinbarung braucht (§ 87 Abs. 1 Nr. 6 BetrVG,
  technische Einrichtung, die zur Überwachung geeignet ist), bleibt Sache des Betreibers; die Abschaltung je Person und
  das Fehlen jeder Protokollierung sprechen für eine geringe Eingriffstiefe. **Prüfpunkt Fachperson:** Hinweis in der
  Betreiber-Anleitung.

## 4. Gerätefreigabe und Geräte-Geheimnis in der App

Seit 6.0 bekommt ein Gerät bei der Freigabe (Code oder Koppelcode) ein Geräte-Geheimnis; die App 6.3 unterstützt es
jetzt: es liegt verschlüsselt bei den Zugangsdaten, geht bei jeder Anfrage mit und wird aus Antworten an die Oberfläche
entfernt. Ein 5.x-Handy braucht nach dem Umstieg einmal einen Code (danach wie gewohnt). Keine neuen personenbezogenen
Daten; Sicherheitsmaßnahme nach Art. 32.

## 5. Rechtstexte für 6.x

- `DATENSCHUTZ.md` und die Datenschutzseite des Servers: ergänzt um Offline-Kopie, Hintergrundabgleich, Live-Schreiben in
  der App, Abschalten der Anwesenheit, Übernahme ungesendeter Notizen der alten App.
- `LICENSE.txt` (Nutzungsbedingungen): Abschnitt 6 nennt jetzt alle Bestandteile Dritter von 6.x (CodeMirror, Lezer, Yjs,
  y-protocols, y-codemirror.next, lib0, ws, androidx.webkit). Keine inhaltliche Änderung der Rechte und Pflichten, daher
  keine neue Bestätigung durch den Betreiber (`LEGAL_TEXT_VERSION` bleibt `2026-11-18-entwurf`). Der Hinweis „ENTWURF,
  noch nicht anwaltlich geprüft“ bleibt. **Prüfpunkt Fachperson:** Bedingungen und Datenschutzhinweis vor der ersten
  Auslieferung von 6.x insgesamt anwaltlich prüfen lassen (seit 6.0 mehrere Benutzer, Haftung gegenüber weiteren
  Benutzern, Offline-Kopien auf fremden Handys).
- Impressum unverändert.

## 6. Lizenzen der neuen Bestandteile

- **androidx.webkit 1.12.1** (nur in der App): Apache License 2.0, Copyright The Android Open Source Project. Pflichten
  nach Abschnitt 4 der Lizenz: Lizenztext beilegen (erfüllt: voller Text in `LIZENZEN.md`, die in der APK liegt, Abschnitt
  „androidx.webkit“, übernommen aus der Bibliothek selbst), Hinweise auf Änderungen (keine, unverändert übernommen,
  Prüfsumme im Bauweg festgelegt), NOTICE-Datei weitergeben (die Bibliothek hat keine). Apache-2.0 ist mit der
  proprietären Lizenz von backsAIde vereinbar (kein Copyleft). Patentklausel: betrifft nur Patentklagen gegen die
  Bibliothek, keine Pflicht für backsAIde.
- Nur zum Bauen, nicht weitergegeben: Android Gradle Plugin 9.4.1, Gradle 9.8.1 (Apache-2.0), JUnit 4.13.2 (EPL-1.0) und
  org.json (nur Tests). Keine Weitergabepflichten.
- Keine weiteren neuen Abhängigkeiten im Server oder in der Oberfläche.

## 7. Lizenzmodell, Preise

Unverändert. Die App zählt wie bisher als ein Gerät (ein Platz je App-Schlüssel); der HTTP-Abgleich der App geht über
dieselbe Lizenzprüfung wie REST (ohne Platz oder nach der Testzeit nur lesend, Test `collab-http.test.ts`). Gekaufte Codes
bleiben gültig, die Server-Kennung ändert sich beim Umstieg nicht (Test `migration-cli.test.ts`).

## 8. Umstieg der laufenden Pis (Teil E)

Vor dem Umstieg legt das Programm selbst eine geprüfte Vollsicherung an (`v5-archiv/sicherung-vor-6.0.bsa`), die 5.x-
Dateien bleiben im Archiv. Das Archiv enthält auch inzwischen gelöschte Daten; der Hinweis empfiehlt das Löschen nach 30
Tagen (Speicherbegrenzung), die Verwaltung bietet es an. Der Rückweg stellt den 5.x-Stand Byte für Byte her (Test).
Datenschutzrechtlich keine neue Verarbeitung.

## 9. Ergebnis

Keine Hindernisse für 6.3 als Auslieferungskandidat. Vor der Auslieferung durch eine Fachperson zu bestätigen:
Gesamtprüfung von Bedingungen und Datenschutzhinweis für 6.x (5), Betreiber-Hinweise zu Offline-Kopien auf Handys von
Beschäftigten (1) und zur Anwesenheit (3).
