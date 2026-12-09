# Rechtsprüfung 9.1.0 (Stand 08.12.2026)

Keine Rechtsberatung, sondern ein Abgleich: Was die Vorprüfung vom selben Tag (`docs/RECHTSPRUEFUNG-9.1-vorab.md`,
mit Live-Quellen und Gegenkontrolle) verlangt hat, gegen das, was in 9.1.0 tatsächlich gebaut ist. Geprüft am Code,
nicht aus dem Gedächtnis. Die Texterkennung („KI-Agent“, Teil 2 der Vorprüfung) ist **nicht** in 9.1.0 enthalten.

## Ergebnis

**Gelb, aber startklar.** Was die Software liefern kann, ist eingebaut. Drei Pflichten kann nur der Betreiber selbst
erfüllen (Impressum mit echtem Namen, AV-Vertrag mit dem Hoster, Hoster-Snapshots und Protokolle auf höchstens 7 Tage).
Sie stehen in der Anleitung, Abschnitt 5o. Ohne sie sollte der Probe-Server nicht für andere geöffnet werden.

## Abgleich Punkt für Punkt

- **Impressum (§ 18 Abs. 1 MStV, ggf. § 5 DDG):** Links zu Impressum und Datenschutz auf der Einladungsseite, der
  Anmeldeseite und in der App. Der Inhalt kommt aus den Betreiberangaben. **Pflicht des Betreibers:** vollen Namen und
  Anschrift eintragen und die Einstellung „privat, nicht veröffentlichen“ nicht wählen (Anleitung 5o, Schritt 1).
  Die Software erzwingt das nicht. Offen: Ein Warnhinweis in der Verwaltung, wenn der Probe-Modus mit verborgenem
  Impressum läuft, wäre eine sinnvolle Ergänzung für einen späteren Build.
- **Datenschutzhinweis nach Art. 13 DSGVO:** eigener Absatz „Probe-Server“ in `/legal/datenschutz` (Server,
  `legal.ts`): welche Daten, Zweck und Rechtsgrundlage (Art. 6 Abs. 1 lit. b), Zurücksetzen nach 12 Minuten, Löschung
  nach Ablauf, keine Daten an Anthropic oder Mail-Anbieter, Sicherungen und Protokolle höchstens 7 Tage. Verantwortlicher
  und Betroffenenrechte stehen in den allgemeinen Absätzen. Der Hinweis bleibt als Entwurf gekennzeichnet.
- **Speicherfristen:** Programm schreibt keine IP-Adressen auf die Platte (Drosselung nur im Arbeitsspeicher). Konten
  enden nach 1 bis 30 Tagen (Standard 14) mit vollständiger Löschung, unbenutzte Einladungen nach Ablauf. **Neu:** Im
  Probe-Modus behält der Server höchstens 7 automatische Sicherungen (eine am Tag), Test vorhanden. Hoster-Snapshots
  und nginx-Protokolle: Pflicht des Betreibers.
- **Verschlüsselung ehrlich benennen:** Der Datenschutzhinweis sagt schon bisher, dass Admins den entsperrten Server
  lesen können und ein Hoster technisch mitlesen kann. Damit ist „verschlüsselt“ nicht als Ende-zu-Ende dargestellt.
- **AV-Vertrag mit dem Hoster (Art. 28 DSGVO):** Pflicht des Betreibers, Anleitung 5o nennt den Weg.
- **Mindestalter 18:** Pflichthäkchen beim Einlösen; der Server lehnt ohne `adult: true` ab und speichert Zeitpunkt,
  Regelversion und Bestätigung beim Konto (Nachweis).
- **Nutzungsregeln:** sechs Regeln auf der Einladungsseite, Pflichthäkchen. Inhalt wie in der Vorprüfung verlangt: nur
  zum Testen, keine echten oder fremden Daten, Löschung nach Ablauf, keine rechtswidrigen Inhalte, Beenden durch den
  Betreiber mit Begründung (Art. 17 DSA), kein Anspruch auf Verfügbarkeit, Haftung beschränkt auf Vorsatz und grobe
  Fahrlässigkeit mit den zwingenden Ausnahmen (§ 309 Nr. 7 BGB, Produkthaftungsgesetz). Abweichung zur Vorprüfung:
  Es gibt keinen Export vor dem Ablauf, weil der Tresor ohnehin nach 12 Minuten Untätigkeit zurückgesetzt wird und die
  Regeln ausdrücklich sagen, dass keine echten Daten abgelegt werden sollen. Vertretbar, da es reine Testinhalte sind.
- **DSA, Kontaktstelle und Meldeweg (Art. 11, 12, 16):** vorsorglich über die E-Mail im Impressum; Anleitung 5o sagt,
  dass Hinweise zügig geprüft und Inhalte oder Zugänge entfernt werden. Ein eigenes Meldeformular gibt es nicht.
  Ob der DSA für einen unentgeltlichen Privatdienst gilt, bleibt offen (siehe Vorprüfung).
- **Haftung für Inhalte der Testpersonen:** unverändert grün (§ 7 DDG, Art. 6 DSA). Zusätzlich verringert das
  Zurücksetzen nach 12 Minuten die Zeit, in der fremde Inhalte überhaupt liegen.
- **Cookies:** keine neuen. Die neuen Seiten nutzen keinen Browser-Speicher (im Code geprüft: kein localStorage,
  sessionStorage, IndexedDB oder Cookie); der Einladungs-Token steht nur im Adress-Anhang und wird nach dem Einlösen entfernt.
- **AGPL Abschnitt 13:** Quellcode-Link (zur laufenden Version) jetzt auch auf der Anmelde- und der Einladungsseite,
  in der App wie bisher in der Fußzeile.
- **Gesperrte Funktionen:** E-Mail, Claude/MCP und das Agenten-Cockpit sind für Testpersonen im Server gesperrt. Damit
  fließen keine Daten von Testpersonen an Anthropic oder Mail-Anbieter, und die Fragen aus Teil 2 der Vorprüfung
  (Claude-Abo) stellen sich auf dem Probe-Server nicht.
- **Gemeinsame Tresore unter Testpersonen:** nicht möglich (Testpersonen können keine Tresore anlegen). Damit entfällt
  die in der Vorprüfung genannte Neuprüfung.

## Offen

- Gilt der DSA für einen unentgeltlichen Privatdienst? Zuständige Aufsicht (vermutlich LfDI Rheinland-Pfalz)?
- Verzeichnis der Verarbeitungstätigkeiten: eine Seite empfohlen, Aufgabe des Betreibers.
- Warnhinweis in der Verwaltung bei Probe-Modus mit verborgenem Impressum (Idee für später).

## Quellen

Siehe `docs/RECHTSPRUEFUNG-9.1-vorab.md` (alle Normen am 08.12.2026 live abgerufen, tragende Aussagen gegengeprüft).

## Texterkennung und Ergänzungen (Stand 09.12.2026)

Keine Rechtsberatung. Geprüft am Code des Zweigs `feat/9.1.0-probeserver` (Stand 53c13a7) gegen die Vorgaben aus
`docs/RECHTSPRUEFUNG-9.1-vorab.md` Teil 2, mit Live-Quellen (abgerufen am 08./09.12.2026) und Gegenkontrolle der
tragenden Aussagen am Wortlaut.

### Ergebnis

**Gelb, nach kleinen Textänderungen startklar.** Alle sieben Bauvorgaben der Vorprüfung sind im Code erfüllt. Die
Anthropic-Regeln erlauben den gewählten Weg weiterhin; der Weg „Abo + automatisch ausgelöst“ bleibt eine Restunschärfe.
Nachbessern muss man nur Texte: zwei sachliche Ungenauigkeiten im Datenschutzhinweis, fehlende Angaben im
Server-Datenschutzhinweis (`legal.ts`) und den Namen der Claude-Einstellung.

### Abgleich der Bauvorgaben (Code gelesen)

1. **Ab Werk aus, Einwilligung:** erfüllt. `PUT /v3/me/texterkennung` verlangt `confirm: true`, speichert Zeitpunkt
   und Hinweis-Version (`OCR_NOTICE_VERSION`); `ocrReady` lehnt ohne passende Version ab (403 `ocr_off`). Ein neuer
   Hinweistext mit neuer Version fragt erneut.
2. **Nur unverändertes, selbst installiertes und angemeldetes Claude Code, nie Zugangsdaten:** erfüllt. Der
   Rechner-Agent sucht das installierte `claude` (`findClaude`), startet es mit `--tools Read`, ohne MCP-Datei und ohne
   Notizen-Schlüssel (`rechner/agent.ts`, `ocr`-Zweig). backsAIde berührt keine Claude-Anmeldung.
3. **API-Schlüssel als Weg für berufliche Nutzung:** als Hinweis umgesetzt (Anmeldung mit eigenem Schlüssel in Claude
   Code selbst, kein Schlüssel in backsAIde). Vertretbar, sogar schlanker als vorab geplant.
4. **Nur eigener Login und eigene Fotos:** erfüllt. Sitzung nur auf dem Rechner-Agenten derselben Person,
   Claude-Verbindungen (MCP-Schlüssel) abgewiesen (`mcp_key`), Vorschlag an die Person gebunden.
5. **Bremse:** erfüllt, 20 Fotos je Person und Stunde, eine Erkennung zur Zeit (`OcrRate`). Ein Neustart setzt den
   Zähler zurück (ehrlich dokumentiert, unkritisch).
6. **Kein Logo, kein Markenname im Funktionsnamen:** erfüllt. Name „Text aus Foto“, Zusatz „läuft mit Claude Code“ als
   kleiner Text, Kamera-Symbol, kein Claude- oder Anthropic-Logo (Code durchsucht).
7. **Hinweis zu Daten Dritter, Speicherdauer, Link zu den Einstellungen:** erfüllt (`OcrNotice`). Der Link
   `https://claude.ai/settings/data-privacy-controls` ist laut Anthropic-Hilfeartikel (Stand 03.08.2026) genau die
   Seite „Privacy“ mit dem Schalter. Der Schalter heißt dort aber „Help improve Claude“ bzw. „Help Improve our AI
   models“, nicht „Modelle verbessern“ (siehe Änderung 1).
- **Testpersonen:** alle Routen `module: 'cockpit'`, auf dem Probe-Server 403 `probe_locked` (`app/probe.ts`).
- **KI-Verordnung Art. 50:** Vermerk „von Claude aus Foto erkannt am …“ in jeder Notiz, Ergebnis nur als Vorschlag.

### Anthropic-Regeln, live neu geprüft

- **Legal and compliance (code.claude.com):** unverändert erlaubt bleibt „an end user signing in to the unmodified
  Claude Code binary with their own Claude subscription“. Verboten: Claude-Login in eigene Apps, Anfragen über
  Abo-Zugänge der Nutzer leiten, Zugangsdaten sammeln. backsAIde hält das ein. **Neu auf der Seite:** ein Absatz zu Name
  und Logo: Man darf „in plain text“ sagen, dass ein Produkt Claude Code „runs“, aber die Namen nicht als Teil eines
  Produkt- oder Funktionsnamens nutzen. „läuft mit Claude Code“ als Zusatz passt genau dazu. Weiter gilt: Wer Claude Code
  in Produkten „preinstalls or runs“, braucht die Commercial Terms. backsAIde liefert Claude Code nicht mit, startet es
  aber auf dem Rechner der Person. Ob das „running in your products“ ist, bleibt offen (siehe Offen).
- **Support-Artikel 15036540 (Stand 30.10.2026):** Update vom 15.06.: „Claude Agent SDK, `claude -p`, and third-party
  app usage still draw from your subscription limits“; Update vom 07.10.: „Nothing changes for your plan“. Damit ist
  die Nutzung über das Abo, auch aus Drittprogrammen, von Anthropic ausdrücklich vorgesehen. Das stützt die Ausnahme
  „where we otherwise explicitly permit it“ der Consumer Terms (gültig ab 08.10.2025, Abschnitt 3 Nr. 7: kein Zugriff
  „through automated or non-human means … bot, script“). Restunschärfe: Ein Foto löst den Aufruf aus, die Person
  startet ihn aber jedes Mal selbst; das spricht gegen „automatisiert“ im Sinne eines Bots.
- **Usage Policy (gültig ab 08.12.2026, neu):** verbietet u. a. „sharing personal information without consent“ und das
  Sammeln privater Informationen ohne Erlaubnis. Der Hinweis „Fotografiere nur eigene Unterlagen oder solche, die du
  weitergeben darfst“ deckt das ab.
- **Speicherdauer (privacy.claude.com, Artikel 10023548):** mit Modellverbesserung bis 5 Jahre, sonst 30 Tage. Zusätzlich:
  vom Sicherheitssystem markierte Inhalte bis 2 Jahre, Bewertungen (Daumen) 5 Jahre. Der Hinweis nennt das Wichtigste;
  Ergänzung siehe Änderung 1.

### Erforderliche Änderungen (Texte, Vorschläge zum Übernehmen)

1. **Name der Claude-Einstellung, Hinweis und Anleitung** (Art. 12 Abs. 1, Art. 13 DSGVO: klare, zutreffende
   Information). `packages/ui/src/app/texterkennung.tsx` (`OcrNotice`, zweiter Punkt), `DATENSCHUTZ.md` (Absatz Text aus
   Foto), `docs/ANLEITUNG.md` 5p Schritt 1: statt „Einstellung „Modelle verbessern““ schreiben:
   „Einstellung zur Modellverbesserung (bei Claude unter Einstellungen › Datenschutz, englisch „Help improve Claude“)“.
   Im Hinweis den Satz ergänzen: „Inhalte, die Anthropic als Verstoß gegen seine Nutzungsrichtlinie markiert, kann
   Anthropic länger aufbewahren (bis zu 2 Jahre).“ Wird der Hinweistext nach einer Veröffentlichung geändert,
   `OCR_NOTICE_VERSION` erhöhen; vor der ersten Veröffentlichung nicht nötig.
2. **DATENSCHUTZ.md, Absatz „Text aus Foto“, sachlich korrigieren** (Art. 5 Abs. 1 Buchst. a, Art. 13 DSGVO). Der
   Server hält im Arbeitsspeicher das **Foto**, nicht den Text (`Pending` enthält nur `bytes`); der Text geht an die
   Seite. Außerdem fehlt der Protokolleintrag (`ocr.start`/`ocr.done` in `ext/audit.bin`, für Admins sichtbar). Ersetzen
   von „Der erkannte Text und die Termine liegen als Vorschlag höchstens 30 Minuten im Arbeitsspeicher des Servers, nie
   auf der Platte;“ durch:
   „Bis du bestätigst oder verwirfst, hält der Server das Foto höchstens 30 Minuten im Arbeitsspeicher, nie auf der
   Platte; erkannter Text und Termine gehen nur an deine geöffnete Seite. Das Protokoll der Erweiterungen (für Admins
   sichtbar) vermerkt nur, dass du eine Erkennung gestartet hast, Bildart, Größe, den Namen deines Rechners sowie die
   Zahl der erkannten Zeichen und Termine, nie Foto oder Text.“
   Und am Ende ergänzen: „Rechtsgrundlage ist dein Auftrag (Art. 6 Abs. 1 Buchst. b DSGVO); nutzt du den Server nur
   privat, gilt die DSGVO dafür nicht (Art. 2 Abs. 2 Buchst. c). Claude Code auf deinem Rechner läuft mit deinen eigenen
   Einstellungen dort (zum Beispiel Hooks); was diese mit Daten tun, bestimmst du.“
3. **Server-Datenschutzhinweis `packages/server/src/legal.ts`** (der Text, den Nutzer eines fremden Servers unter
   `/legal/datenschutz` sehen; Art. 13 DSGVO für Betreiber mit mehreren Personen): Absatz „Text aus Foto“ fehlt.
   Vorschlag, als eigener Absatz nach „Probe-Server“:
   „Text aus Foto (seit 9.1.0, ab Werk aus, nur wenn du es selbst einschaltest): Ein Foto, das du aufnimmst oder wählst,
   reicht der Server an deinen eigenen gekoppelten Rechner weiter. Dort liest Claude Code mit deinem eigenen Claude-Konto
   den Text; dafür geht das Foto mit allem, was darauf steht, an Anthropic (USA). Der Server hält das Foto bis zu deiner
   Entscheidung höchstens 30 Minuten im Arbeitsspeicher; eine Notiz mit dem Foto als Anhang entsteht erst, wenn du
   bestätigst. Gespeichert wird bei deinem Konto, wann du den Hinweis bestätigt hast; das Protokoll für Admins vermerkt
   nur Start, Bildgröße und Anzahl erkannter Zeichen, nie Inhalte. Zweck: deine Notizen (Art. 6 Abs. 1 Buchst. b DSGVO).
   Fotografiere keine Daten anderer Menschen, die du nicht weitergeben darfst.“
4. **DATENSCHUTZ.md, Ergänzungen 9.1** (Transparenz, Art. 13 DSGVO; geringes Risiko, nur eigene Daten der Person):
   - Absatz „Hinweise später anzeigen (seit 9.0)“ anhängen: „Seit 9.1 gilt ein Hinweis auch als gesehen, wenn er einige
     Sekunden sichtbar war, während die Seite offen ist; der Server speichert das genauso (Hinweis, Zeitpunkt, Prüfwert
     des Inhalts), und der Hinweis kommt erst wieder, wenn sich sein Inhalt ändert oder verschlechtert; Erinnerungen an
     Zwei-Faktor-Anmeldung und Reserveschlüssel kommen spätestens nach 30 Tagen wieder.“
   - Absatz „Android-App“ nach „… und speichert nichts Neues.“ anhängen: „Seit 9.1 fragt sie dabei auch, ob dein
     gekoppelter Rechner-Agent verbunden ist; fehlt er zweimal hintereinander, zeigt sie eine leise Benachrichtigung
     „Rechner-Agent nicht verbunden“. Gespeichert wird in der App nur die Zahl dieser Abfragen ohne Agent.“
   - Absatz „Browser“ anhängen: „Seit 9.1 kannst du im Browser auch ohne Verbindung neue Notizen anlegen; sie warten
     nur im Arbeitsspeicher der Seite (nicht im Browser-Speicher) und gehen verloren, wenn du die Seite vorher schließt
     (die Seite warnt davor).“
   - Graph-Titel ab Werk aus: datenschutzfreundliche Voreinstellung (Art. 25 Abs. 2 DSGVO); die Einstellung liegt wie
     die übrigen Graph-Einstellungen im Arbeitsbereich auf dem Server, der Text deckt das schon ab. Grün.

### Weitere Punkte

- **Marken (§ 23 Abs. 1 Nr. 3, Abs. 2 MarkenG, Wortlaut geprüft):** „läuft mit Claude Code“ und „von Claude aus Foto
  erkannt“ benennen fremde Ware zur Identifizierung, entsprechen den anständigen Gepflogenheiten und zugleich der neuen
  Namensregel von Anthropic. Der Satz „steht in keiner Verbindung zu Anthropic“ steht in `legal.ts` (Software-Hinweis).
  Grün.
- **Produkthaftung:** Das neue ProdHaftG gilt nach übereinstimmenden Kammer- und Kanzleiquellen ab 09.12.2026
  (verkündet 27.10.2026; das Zitat „BGBl. 2026 I Nr. 321“ konnte nicht am amtlichen Bundesgesetzblatt bestätigt werden,
  ungeprüft). Für 9.1.0, veröffentlicht danach, gilt also neues Recht: Software ist Produkt, Datenverlust bei privat
  genutzten Daten ist ersatzfähig. Freie Software, die außerhalb einer Geschäftstätigkeit entwickelt oder bereitgestellt
  wird, ist ausgenommen; das trifft auf backsAIde (kostenlos, ohne Einnahmen, Privatperson) voraussichtlich zu. Eine
  private Haftpflicht mit Deckung für unentgeltliche Software bleibt empfehlenswert. Gelb (nur Hinweis).
- **AGPL Abschnitt 13:** Quellcode-Link zur laufenden Version (`sourceUrlFor(APP_VERSION)`) auf Anmeldeseite
  (`app/auth.tsx`), Einladungsseite (`app/probe.tsx`), Fußzeile und „Über“ vorhanden. Grün.

### Offen

- Ob das Starten von Claude Code auf dem Rechner der Person als „running Claude Code in your products“ die Commercial
  Terms auslöst. Die übrigen Bedingungen dieses Absatzes (unverändertes Programm, keine Vermittlung) sind erfüllt.
  Empfehlung bleibt: kurze Anfrage an Anthropic (Vertrieb) vor einer größeren Bekanntmachung.
- Die Regeln haben sich 2026 mehrfach geändert: vor jedem Release mit dieser Funktion die Seite „Legal and compliance“
  und den Artikel 15036540 erneut prüfen.
- Ob die deutsche Oberfläche von claude.ai den Schalter anders benennt, ließ sich nicht prüfen (Anmeldung nötig);
  deshalb der englische Name in Klammern.
- Funktion noch nicht mit echtem Handy, echtem Rechner und echtem Claude getestet (laut Versionsnotiz).

### Quellen (abgerufen am 08./09.12.2026)

- Anthropic, Legal and compliance: https://code.claude.com/docs/en/legal-and-compliance (gegengeprüft, Wortlaut zitiert)
- Anthropic, Consumer Terms (gültig ab 08.10.2025): https://www.anthropic.com/legal/consumer-terms
- Anthropic, Usage Policy (gültig ab 08.12.2026): https://www.anthropic.com/legal/aup
- Support-Artikel 15036540 (Stand 30.10.2026): https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan
- Datenschutz-Einstellung ändern (Stand 03.08.2026, nennt `claude.ai/settings/data-privacy-controls`):
  https://privacy.claude.com/en/articles/12109829-how-do-i-change-my-model-improvement-privacy-settings
- Speicherdauer: https://privacy.claude.com/en/articles/10023548-how-long-do-you-store-my-data
- § 23 MarkenG: https://www.gesetze-im-internet.de/markeng/__23.html (Wortlaut gegengeprüft)
- Neues ProdHaftG: https://www.ihk.de/koeln/hauptnavigation/recht-steuern/neues-produkthaftungsrecht-ab-dezember-2026-7219976,
  https://www.bundesregierung.de/breg-de/aktuelles/neuregelungen-dezember-2026-2462734
