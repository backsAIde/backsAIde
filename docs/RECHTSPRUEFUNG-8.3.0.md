# Rechtsprüfung 8.3.0

Stand: 28.11.2026 · Entwurf, keine Rechtsberatung. Eine sorgfältige Prüfung nach deutschem und EU-Recht; vor der
Veröffentlichung sollte eine Anwältin oder ein Anwalt die markierten Punkte durchsehen. Geprüft wurde der Arbeitsbaum
von `feat/7.0-opensource` (`git diff HEAD` und neue Dateien) mit Schwerpunkt auf:

1. Lebenszeichen und Alarm (`packages/server/src/zustand/lebenszeichen.ts`, Routen in `api/rest/zustand.ts`,
   Oberfläche `packages/ui/src/app/zustand.tsx`),
2. Automatisches Update (`packages/server/src/update/auto.ts`, `update/control.ts`, Route `/v2/update/auto` in
   `api/rest/v2.ts`, Oberfläche `packages/ui/src/app/settings.tsx`),
3. Heimnetz-Schalter für das Agenten-Cockpit (`packages/ui/src/app/admin.tsx`, Route in `api/rest/v3.ts`,
   `deploy/linux/*`),
4. „Was ist neu“ (`packages/server/src/neuigkeiten.ts`, `docs/neuigkeiten/8.3.0.json`),
5. signierte Systemteile im Update (`installer/pi/modules/backsaide2/files/backsaide-system-update.sh`,
   `update/cockpit-files.ts`),

dazu `DATENSCHUTZ.md` (Stand 28.11.2026), `README.md`, `NOTICE`, `LICENSE.txt`. Fach-Leitfäden genutzt (nur der
Prüfkern): Datenschutzrecht `tia-eu-us-data-privacy-framework-aktueller-stand`, `rechtsgrundlage-mandantenentscheidung`;
Softwarerecht `eu-cyber-resilience-act-software`, `product-liability-prompt-code-public`.

## Ergebnis: GELB

Die neuen Funktionen sind zulässig und datensparsam gebaut: alles ist ab Werk aus, nur der Besitzer schaltet es im
Browser ein, ohne Häkchen speichert und sendet der Server nichts (serverseitig geprüft, `lebenszeichen.ts:configure`,
`auto.ts:set`), die Alarme enthalten keine Namen, keine IP-Adressen von Nutzern und keine Inhalte, und der
Rechteinhaber erhält weiterhin keinerlei Daten. Gelb ist das Ergebnis wegen Lücken in den Texten, die vor der
Veröffentlichung geschlossen werden sollten: Die beiden Einwilligungs-Häkchen nennen das Widerrufsrecht nicht
(Art. 7 Abs. 3 Satz 3 DSGVO), `DATENSCHUTZ.md` nennt weder den Betreiber von healthchecks.io noch den
Angemessenheitsbeschluss für GitHub (Art. 13 Abs. 1 Buchst. e und f), die Rechtsgrundlage „Einwilligung“ passt
dogmatisch nicht zu der Lage, in der der Besitzer selbst Verantwortlicher ist, der Heimnetz-Dialog verschweigt den
Datenfluss zu Anthropic und die Daten anderer Personen im Heimnetz, und ein Satz in `DATENSCHUTZ.md` verspricht mehr,
als „Was ist neu“ tut. Für die Haftung ist entscheidend, dass backsAIde außerhalb einer Geschäftstätigkeit bereitgestellt
bleibt; dann greift die Ausnahme für freie Software im neuen Produkthaftungsgesetz. Kein Punkt ist ein grundsätzliches
Hindernis.

## 1. Wer ist verantwortlich?

- **Betreiber, nicht Rechteinhaber.** Die Daten (Server-IP, Zeitpunkte, Zahl der Fehlanmeldungen, Heimnetz-Erlaubnis,
  Gesehen-Stand) entstehen und liegen auf dem Server des Betreibers; der Rechteinhaber hat keinen Zugriff und bekommt
  nichts. Die Abfragen an GitHub und an den Überwachungsdienst löst der Server des Betreibers aus, auf dessen
  Entscheidung (Häkchen). Verantwortlicher im Sinne von Art. 4 Nr. 7 DSGVO ist damit der Betreiber (Wortlaut Art. 4
  für diese Prüfung nicht neu abgerufen). `DATENSCHUTZ.md` sagt das richtig („Wer ist verantwortlich?“). Erfüllt.
- **Rein private Nutzung:** Betreibt eine Privatperson den Server nur für sich oder die Familie, gilt die DSGVO nach
  Art. 2 Abs. 2 Buchst. c nicht („durch natürliche Personen zur Ausübung ausschließlich persönlicher oder familiärer
  Tätigkeiten“, abgerufen dejure.org). Die Häkchen sind dann keine Einwilligung im Rechtssinn, sondern eine bewusste
  Einstellung; sinnvoll bleiben sie trotzdem (Transparenz, Schutz vor versehentlichem Einschalten).
- **Empfänger** (GitHub, healthchecks.io, ein selbst betriebenes Uptime Kuma) verarbeiten die Server-IP in eigener
  Verantwortung für den Abruf, den der Server bei ihnen macht. Eine Auftragsverarbeitung (Art. 28) liegt beim bloßen
  Abruf von GitHub nicht vor; bei healthchecks.io wird man eher eine Auftragsverarbeitung des Betreibers annehmen
  können, wenn der Betreiber den Dienst für einen Team-Server nutzt (Konto, gespeicherte Pings). Siehe Punkt 3.3.

## 2. Befunde nach Risiko

### 2.1 MITTEL: Widerrufshinweis fehlt in beiden Häkchen (Art. 7 Abs. 3 DSGVO)

- **Norm:** Art. 7 Abs. 3 DSGVO: „Die betroffene Person hat das Recht, ihre Einwilligung jederzeit zu widerrufen.“ …
  „Die betroffene Person wird vor Abgabe der Einwilligung hiervon in Kenntnis gesetzt.“ … „Der Widerruf der
  Einwilligung muss so einfach wie die Erteilung der Einwilligung sein.“ (abgerufen dejure.org). Dazu Art. 13 Abs. 2
  Buchst. c (Hinweis auf das Widerrufsrecht in der Information).
- **Ist-Zustand (wörtlich):**
  - Automatisches Update, `settings.tsx`: „Ich bin einverstanden, dass dieser Server einmal am Tag bei GitHub nach
    Updates fragt und signierte Updates nachts selbst installiert.“ Daneben (Hinweis, aufklappbar): „Der Server fragt
    dann einmal am Tag bei GitHub nach einer neuen Version; GitHub sieht dabei die Adresse deines Servers. …“
  - Lebenszeichen, `zustand.tsx`: „Ich bin einverstanden, dass dieser Server regelmäßig ein Lebenszeichen und bei
    Störungen kurze Alarmmeldungen an diese Adresse schickt. Der Dienst sieht dabei die Adresse des Servers.“
- **Bewertung:** Informiert (Zweck, Empfänger, welches Datum) und freiwillig (keine Funktion hängt daran, Art. 7 Abs. 4)
  sind beide Texte. Der Widerruf ist technisch so einfach wie die Erteilung (ein Knopf „Ausschalten“ bzw.
  „Abschalten“, serverseitig löscht er Zeitpunkt bzw. Adresse) und damit erfüllt. Es fehlt aber der **Hinweis vor der
  Abgabe**. Beim automatischen Update fehlt außerdem „USA“ im Häkchen selbst (steht nur in `DATENSCHUTZ.md`).
- **Abhilfe:** Texte ergänzen, siehe Abschnitt 4.1 und 4.2. Gilt die DSGVO wegen Art. 2 Abs. 2 Buchst. c nicht, schadet
  der Satz nicht.

### 2.2 MITTEL: Empfänger und Drittland in `DATENSCHUTZ.md` unvollständig (Art. 13 Abs. 1 Buchst. e und f DSGVO)

- **Norm:** Art. 13 Abs. 1 Buchst. e („gegebenenfalls die Empfänger oder Kategorien von Empfängern“) und Buchst. f
  (Absicht der Übermittlung in ein Drittland „sowie das Vorhandensein oder das Fehlen eines Angemessenheitsbeschlusses“),
  abgerufen dejure.org.
- **GitHub:** Laut offizieller DPF-Teilnehmerliste ist „GitHub“ (San Francisco, CA, Organisation 6174) unter dem
  EU-US-DPF, dem Swiss-US-DPF und der UK-Erweiterung **aktiv** zertifiziert, für Nicht-Personaldaten (Non-HR), Abruf
  28.11.2026 über die Teilnehmersuche (Quelle 6). GitHub bestätigt das in seiner Datenschutzerklärung
  („GitHub also complies with the EU-U.S. Data Privacy Framework“, Quelle 7). Die Übermittlung der Server-IP an GitHub
  ist damit auf Art. 45 DSGVO i. V. m. dem Durchführungsbeschluss (EU) 2023/1795 gestützt. Restrisiko laut Leitfaden:
  Das Rechtsmittel C-703/25 P (Latombe) gegen das Urteil T-553/23 ist beim EuGH anhängig; der Beschluss gilt bis dahin
  fort (aus dem Leitfaden übernommen, **für diese Prüfung nicht live geprüft**).
  `DATENSCHUTZ.md` nennt „GitHub, Inc., USA“, aber nicht den Angemessenheitsbeschluss.
- **healthchecks.io:** Betreiber ist die **SIA Monkey See Monkey Do, Matīsa iela 61A - 20, Rīga, LV-1009, Lettland**
  (EU). Gehostet bei Hetzner; Datenbank-Sicherungen bei Amazon Web Services (laut Betreiber clientseitig verschlüsselt);
  weitere Unterauftragnehmer (Twilio, Braintree, Fastmail, Paddle) betreffen Benachrichtigung, Zahlung und E-Mail. Der
  Betreiber schreibt, Daten könnten auch von Unterauftragnehmern außerhalb des EWR verarbeitet werden; Rechenzentrumsort
  nennt er nicht. Gespeichert werden die letzten 100 Pings je Prüfung (kostenloses Konto), Sicherungen bis zu 2 Monate
  (Quelle 5, Abruf 28.11.2026). Ob die IP je Ping gespeichert wird, sagt die Erklärung nicht ausdrücklich; die
  Weboberfläche von Healthchecks zeigt erfahrungsgemäß die Absender-IP je Ping (**nicht geprüft**).
  `DATENSCHUTZ.md` nennt den Betreiber nicht.
- **Uptime Kuma** ist Software zum Selbstbetrieb, kein Dienst; Empfänger ist, wer die Instanz betreibt (der Betreiber
  selbst oder sein Hoster). `DATENSCHUTZ.md` beschreibt das richtig für das Heimnetz, nicht für eine gemietete Instanz.
- **Abhilfe:** Absätze in `DATENSCHUTZ.md` ergänzen, siehe 4.4 und 4.5.

### 2.3 MITTEL: Heimnetz-Dialog verschweigt Anthropic und die Daten anderer (Art. 5 Abs. 1 Buchst. a, Art. 13, Art. 44 ff. DSGVO)

- **Ist-Zustand (wörtlich, `admin.tsx`):** „Die Claude-Terminals von „{n}“ im Agenten-Cockpit dürfen dann alle Geräte
  in deinem Heimnetz erreichen: Router, Drucker, andere Rechner und ihre Freigaben. Nur dieser Server selbst bleibt
  gesperrt. Wer eine Sitzung von {n} übernimmt, etwa mit einem gestohlenen Gerät, kommt damit auch an dein Heimnetz.
  Nur freigeben, wenn es nötig ist.“
- **Bewertung:** Die Sicherheitswarnung ist gut. Es fehlt der Datenfluss: Was Claude von Geräten im Heimnetz liest
  (Dateifreigaben, Router-Seiten, Drucker), geht über das Claude-Konto der Person an Anthropic (USA). Anthropic war bei
  der Prüfung zu 7.1 nicht DPF-zertifiziert (geprüft 21.11.2026, **für 8.3 nicht neu geprüft**). Betroffen sind auch
  **Dritte**, die mit dem Schalter nichts zu tun haben: andere Haushaltsmitglieder oder Beschäftigte mit Dateien auf
  einem NAS, Kamerabilder, Router-Listen mit Gerätenamen. Im privaten Haushalt greift meist Art. 2 Abs. 2 Buchst. c;
  auf einem Vereins- oder Firmenserver ist der Betreiber für diese Freigabe verantwortlich und braucht für Daten
  Beschäftigter und Kunden einen Tarif mit Auftragsverarbeitung (wie schon in `DATENSCHUTZ.md` für Notizen gesagt).
  Strafrechtlich bleibt die Verantwortung bei der Person, die auf fremde, gesicherte Daten zugreift; der Schalter selbst
  verschafft keine Zugangsdaten (§ 202a StGB, **nicht abgerufen**).
- **Positiv:** Standard aus, nur Besitzer, nur im Browser (`owner: true, browserOnly: true`), Auskunftsdatei enthält
  den Stand (`service.ts:955`), Löschen der Person schließt das Heimnetz (`service.ts:889`), eigener Server immer gesperrt.
- **Lücke Nachweis:** Wer den Schalter wann gesetzt hat, wird nicht protokolliert (im Code kein Eintrag ins
  Erweiterungsprotokoll gefunden). Für Team-Server hilft ein Eintrag bei der Rechenschaftspflicht (Art. 5 Abs. 2).
  Niedrig.
- **Abhilfe:** Dialogtext ergänzen (4.3), Absatz in `DATENSCHUTZ.md` schärfen (4.6), optional Protokolleintrag.

### 2.4 NIEDRIG bis MITTEL: Rechtsgrundlage „Einwilligung“ passt nur teilweise (Art. 6 Abs. 1 DSGVO)

- **Ist-Zustand:** `DATENSCHUTZ.md` nennt für automatisches Update und Lebenszeichen „Rechtsgrundlage ist deine
  Einwilligung (Art. 6 Abs. 1 Buchst. a DSGVO)“, beim Lebenszeichen zusätzlich Art. 6 Abs. 1 Buchst. f.
- **Bewertung:** Das einzige Personendatum, das hinausgeht, ist die IP-Adresse des Servers, also in der Regel des
  Internetanschlusses des Betreibers. Der Betreiber ist selbst Verantwortlicher; eine Einwilligung „in die eigene
  Verarbeitung gegenüber sich selbst“ ist dogmatisch schief. Andere Personen auf dem Server sind nur mittelbar betroffen
  (die Zahl der Fehlanmeldungen ist eine Summe ohne Personenbezug; der Anschluss kann aber einer Familie oder Firma
  gehören). Der Leitfaden rät: je Zweck genau eine Rechtsgrundlage; Kumulation ist fehleranfällig. Wer Einwilligung
  nennt, muss außerdem deren Nachweis führen können (Art. 7 Abs. 1); gespeichert wird nur der Zeitpunkt, nicht die
  Textfassung (anders als bei der Bewerbung, 7.5).
- **Empfehlung:** Für beide Funktionen als Grundlage das berechtigte Interesse des Betreibers an Sicherheit, Aktualität
  und Erreichbarkeit seines Servers nennen (Art. 6 Abs. 1 Buchst. f, Art. 32), das Häkchen als bewusste Entscheidung
  und Schutz vor versehentlichem Einschalten beschreiben und den Satz zur rein privaten Nutzung ergänzen. Alternativ
  bei „Einwilligung“ bleiben, dann aber die Textversion mit dem Zeitpunkt speichern (`auto-update.json`,
  `lebenszeichen.json`) und 2.1 umsetzen. Textvorschlag in 4.4 und 4.5. Mit der Anwältin abstimmen.

### 2.5 NIEDRIG: Versprechen „neue Datenschutztexte unter Was ist neu“ wird nicht eingelöst

- **Ist-Zustand:** `DATENSCHUTZ.md` (Automatisches Update): „Bringt ein Update neue Datenschutz- oder Lizenztexte mit,
  siehst du sie nach dem Update unter „Was ist neu“ und unter Menü › Über.“ `docs/neuigkeiten/8.3.0.json` erwähnt die
  Ergänzung des Datenschutzhinweises nicht, und der Code zeigt nur die Texte aus der Neuigkeiten-Datei.
- **Bewertung:** Gerade beim automatischen Update ist das der Weg, auf dem Personen von geänderten Datenflüssen erfahren
  (Art. 12, 13 Abs. 3 sinngemäß). Ein Versprechen, das nicht eingehalten wird, ist irreführend.
- **Abhilfe:** In `docs/neuigkeiten/8.3.0.json` einen Punkt ergänzen (4.7) und als Bauregel festhalten: Jede Änderung
  an `DATENSCHUTZ.md` oder `LICENSE.txt`/`NOTICE` bekommt einen Punkt in der Neuigkeiten-Datei der Version.

### 2.6 NIEDRIG: Haftung bei automatisch installiertem fehlerhaftem Update

- **Vertragsrecht:** backsAIde wird unentgeltlich überlassen. Für Schenkungen gilt: „Der Schenker hat nur Vorsatz und
  grobe Fahrlässigkeit zu vertreten.“ (§ 521 BGB) und für Fehler der Sache nur bei Arglist (§ 524 Abs. 1 BGB), beide
  abgerufen gesetze-im-internet.de. Ob die Überlassung freier Software rechtlich Schenkung ist, ist **nicht abschließend
  geprüft** (vertretbar, verbreitet angenommen). Der Gewährleistungsausschluss der AGPL (Abschnitte 15, 16) ist,
  soweit er AGB ist, an § 309 Nr. 7 BGB zu messen: unwirksam wäre ein Ausschluss für Leben, Körper, Gesundheit bei
  Fahrlässigkeit (Buchst. a) und für sonstige Schäden bei grober Fahrlässigkeit (Buchst. b). `README.md` und `NOTICE`
  nehmen genau diese Fälle und das Produkthaftungsgesetz aus. Erfüllt.
- **Digitale Produkte (§§ 327 ff. BGB):** Nicht anwendbar. § 327 Abs. 1 setzt einen „Preis“ voraus, Abs. 3 die
  Bereitstellung personenbezogener Daten an den Unternehmer; beides fehlt. Zudem nimmt § 327 Abs. 6 Nr. 6 ausdrücklich
  aus: „Verträge über die Bereitstellung von Software, für die der Verbraucher keinen Preis zahlt und die der
  Unternehmer im Rahmen einer freien und quelloffenen Lizenz anbietet“, sofern Daten nur für Sicherheit, Kompatibilität
  oder Interoperabilität verarbeitet werden (abgerufen). Damit greifen auch die Aktualisierungspflicht (§ 327f) und die
  Regeln für Änderungen (§ 327r: Vertragsklausel mit triftigem Grund, keine Mehrkosten, klare Information) nicht.
  Hinweis für später: Käme ein bezahltes Angebot dazu, wäre das automatische Update für die Pflicht nach § 327f Abs. 1
  (Aktualisierungen bereitstellen und informieren) hilfreich, und Änderungen über die Vertragsmäßigkeit hinaus bräuchten
  die Klausel nach § 327r Abs. 1.
- **Produkthaftung neu:** Der Bundestag hat das Gesetz zur Modernisierung des Produkthaftungsrechts am 08.10.2026
  beschlossen (BR-Drs. 584/26, Quelle 9); Art. 17 Abs. 1: Inkrafttreten am 09.12.2026. Neu: § 1 Abs. 1 Nr. 3 erfasst
  auch das Vernichten oder Beschädigen von **Daten, die nicht für berufliche Zwecke verwendet werden**. Ein fehlerhaftes
  automatisches Update, das Notizen zerstört, wäre genau so ein Schaden. Aber § 2 Abs. 1 Nr. 3: Produkte sind
  „Software mit Ausnahme von freier und Open-Source-Software, die außerhalb einer Geschäftstätigkeit entwickelt oder
  bereitgestellt wird“ (Gesetzesbeschluss, abgerufen 28.11.2026). Die Verkündung im BGBl. konnte ich nicht selbst
  belegen (IHK Frankfurt nennt den 27.10.2026, Quelle 10; **nicht am BGBl. geprüft**). Für die Frage „Geschäftstätigkeit“
  geben die Erwägungsgründe des CRA einen Maßstab (Erwägungsgrund 15: Preis, Entgelt für Support über Kostendeckung,
  Gewinnabsicht über eine Plattform, Daten als Bedingung, Spenden über den Kosten; „Die Annahme von Spenden ohne
  Gewinnabsicht sollte nicht als Geschäftstätigkeit gelten.“). Ob die Gerichte den ProdHaftG-Begriff gleich auslegen,
  ist offen. Solange backsAIde nicht zu Geld gemacht wird, greift die Ausnahme; dann bleibt die allgemeine
  Deliktshaftung (§ 823 BGB, Verschulden nötig, **nicht abgerufen**).
- **Sorgfalt, die gegen grobe Fahrlässigkeit spricht (schon gebaut):** Opt-in, nur Besitzer, nur signierte Releases,
  48 Stunden Wartezeit, Nachtfenster, nicht bei laufender Cockpit-Sitzung, Rückkehr zur alten Programmdatei nach drei
  Fehlstarts, Alarm bei Update-Fehler. **Lücke:** Vor dem automatischen Einspielen wird keine Datensicherung erzwungen;
  `.prev` stellt nur das Programm wieder her, nicht Daten, die ein neues Programm schon umgestellt hat
  (`app/migrate.ts` ist in 8.3 geändert). Empfehlung (technisch, haftungsmindernd): vor der automatischen Installation
  eine frische Sicherung schreiben oder nur installieren, wenn die tägliche Sicherung jünger als 24 Stunden ist; und in
  der Oberfläche auf das Restrisiko hinweisen (Text 4.1).
- **Root-Systemteile im Update:** Der Signierschlüssel wird damit root-wirksam auf allen Servern mit Cockpit und
  automatischem Update. Rechtlich erhöht das die Sorgfaltsanforderungen an die Verwahrung des Schlüssels (Grenze zur
  groben Fahrlässigkeit, § 521 BGB). Die Entscheidung des Inhabers gegen einen eigenen Offline-Schlüssel ist notiert;
  Empfehlung: Verwahrung und Notfallplan (Schlüssel widerrufen, neuen Schlüssel ausliefern) in `docs/ENTWICKLUNG.md`
  oder `SECURITY.md` schriftlich festhalten.

### 2.7 NIEDRIG: Cyber Resilience Act (Verordnung (EU) 2024/2847)

- **Geltung:** „Diese Verordnung gilt ab dem 11. Dezember 2027. Artikel 14 gilt jedoch ab dem 11. September 2026.“
  (Art. 71 Abs. 2, abgerufen EUR-Lex über eine Textauszugs-Abfrage; Wortlaut sinngemäß bestätigt).
- **Anwendbarkeit:** Erwägungsgrund 18: freie Software fällt nur unter die Verordnung, wenn sie „im Rahmen einer
  Geschäftstätigkeit“ bereitgestellt wird; Software, die „von ihren Herstellern nicht zu Geld gemacht“ wird, gilt nicht
  als Geschäftstätigkeit; regelmäßige Versionen allein machen sie nicht kommerziell. Heute nicht anwendbar, also auch
  keine Meldepflicht nach Art. 14.
- **Für später:** Anhang I Teil I Nr. 2 Buchst. c verlangt Sicherheitsaktualisierungen, „gegebenenfalls auch durch
  automatische Sicherheitsaktualisierungen, die als Standardeinstellung … installiert werden“, mit Opt-out. backsAIde
  macht es umgekehrt (Standard aus, Opt-in), was die DSGVO-Voreinstellung (Art. 25 Abs. 2) bevorzugt. Bei einer
  künftigen Geschäftstätigkeit wären automatische **Sicherheits**updates ab Werk an mit Opt-out zu prüfen.

### 2.8 GRÜN: § 25 TDDDG

- § 25 Abs. 1 betrifft „die Speicherung von Informationen in der Endeinrichtung des Endnutzers oder den Zugriff auf
  Informationen“ (abgerufen). Der Server des Betreibers fragt auf dessen Einstellung selbst an; weder GitHub noch der
  Überwachungsdienst noch der Rechteinhaber greifen auf das Gerät zu. Selbst wenn man das anders sieht, wäre es ein
  „vom Nutzer ausdrücklich gewünschter digitaler Dienst“ (§ 25 Abs. 2 Nr. 2). Nicht einschlägig.

### 2.9 GRÜN: „Was ist neu“

- Gespeichert wird je Person eine Versionsnummer beim Konto (verschlüsselt), nichts geht an Dritte, Texte stecken im
  Programm. Zweck: Information der Person über Änderungen; Art. 6 Abs. 1 Buchst. f (Wortlaut nicht neu abgerufen).
  Kleinigkeit: Der Gesehen-Stand fehlt in der Auskunftsdatei (`service.ts:945 ff.`); vollständigkeitshalber ergänzen
  (Art. 15). Inhaltlich sind die Neuigkeiten-Texte zutreffend und versprechen nichts.

### 2.10 GRÜN: Lebenszeichen, Inhalt der Meldungen

- Texte im Code: „backsAIde: {n} Fehlanmeldungen in 10 Minuten“, „… in 24 Stunden“, „backsAIde: Zustand kritisch
  ({Namen der roten Prüfungen})“, „backsAIde: Update abgelehnt, Signatur oder Prüfsumme stimmt nicht“, „backsAIde:
  Update fehlgeschlagen“, „backsAIde: Neustart nach unerwartetem Ende“. Keine Personendaten. Die Ping-Adresse wird nie
  protokolliert und der Seite nur gekürzt gezeigt; http nur ins eigene Netz. Datenminimierung (Art. 5 Abs. 1 Buchst. c)
  erfüllt. Hinweis: Bei Uptime Kuma steht der Alarmtext in der Adresse (`msg=`), landet also im Zugriffsprotokoll des
  Dienstes; unschädlich, weil ohne Personenbezug.

## 3. Urheberrecht und Lizenzen

- Keine neuen Abhängigkeiten mit eigener Lizenz erkennbar (`package.json`-Änderungen nur Versionen; nicht im Einzelnen
  geprüft). Healthchecks und Uptime Kuma werden nur über ihre öffentliche Ping-Schnittstelle angesprochen, kein fremder
  Code. Namen werden beschreibend genannt; der Markenhinweis in `README.md` sollte „Healthchecks“, „Uptime Kuma“ und
  „GitHub“ mit aufzählen (4.8).
- AGPL: Die Systemteile des Cockpits liegen jetzt eingebettet im Programm; sie sind Teil des Quellcodes im Repository
  (`deploy/linux`). Erfüllt.

## 4. Textvorschläge (wörtlich)

### 4.1 Oberfläche, automatisches Update (`packages/ui/src/app/settings.tsx`, Häkchen)

Statt „Ich bin einverstanden, dass dieser Server einmal am Tag bei GitHub nach Updates fragt und signierte Updates
nachts selbst installiert.“:

> Ich bin einverstanden, dass dieser Server einmal am Tag bei GitHub (USA) nach Updates fragt und signierte Updates
> nachts selbst installiert. GitHub sieht dabei die Adresse des Servers. Ich kann das jederzeit mit „Ausschalten“
> widerrufen. Ein Update kann trotz aller Prüfungen Fehler haben; die tägliche Sicherung bleibt wichtig.

### 4.2 Oberfläche, Lebenszeichen (`packages/ui/src/app/zustand.tsx`, Häkchen)

Statt „… Der Dienst sieht dabei die Adresse des Servers.“:

> Ich bin einverstanden, dass dieser Server regelmäßig ein Lebenszeichen und bei Störungen kurze Alarmmeldungen an
> diese Adresse schickt. Der Dienst sieht dabei die Adresse des Servers; es gelten seine Datenschutzbedingungen. Ich
> kann das jederzeit mit „Abschalten“ widerrufen, dann wird nichts mehr gesendet.

### 4.3 Oberfläche, Heimnetz-Dialog (`packages/ui/src/app/admin.tsx`)

Nach „… kommt damit auch an dein Heimnetz.“ einfügen, vor „Nur freigeben, wenn es nötig ist.“:

> Was Claude dabei von Geräten im Heimnetz liest, auch Dateien und Daten anderer Personen, geht über das Claude-Konto
> von {n} an Anthropic (USA). Gib nur frei, wenn die anderen Personen im Netz damit rechnen können.

### 4.4 `DATENSCHUTZ.md`, Absatz „Automatisches Update“

Den Satz „Rechtsgrundlage ist deine Einwilligung (Art. 6 Abs. 1 Buchst. a DSGVO).“ ersetzen durch:

> GitHub, Inc. ist unter dem EU-US-Datenschutzrahmen (Data Privacy Framework) zertifiziert (offizielle Teilnehmerliste,
> geprüft am 28.11.2026); die Übermittlung stützt sich auf den Angemessenheitsbeschluss der EU-Kommission (Art. 45
> DSGVO). Nutzt du den Server nur privat für dich oder deine Familie, gilt die DSGVO dafür nicht (Art. 2 Abs. 2
> Buchst. c). Betreibst du ihn für andere, ist Rechtsgrundlage dein berechtigtes Interesse an einem sicheren und
> aktuellen Server (Art. 6 Abs. 1 Buchst. f und Art. 32 DSGVO); das Häkchen sorgt dafür, dass das nur auf deine
> ausdrückliche Entscheidung geschieht. Mit „Ausschalten“ beendest du es jederzeit.

Den Satz „Bringt ein Update neue Datenschutz- oder Lizenztexte mit, siehst du sie nach dem Update unter „Was ist neu“
und unter Menü › Über.“ nur behalten, wenn 4.7 umgesetzt ist; sonst ersetzen durch:

> Die aktuellen Datenschutz- und Lizenztexte findest du jederzeit unter Menü › Über; Änderungen nennt „Was ist neu“.

### 4.5 `DATENSCHUTZ.md`, Absatz „Lebenszeichen und Alarm“

Nach „… für die Verarbeitung dort gelten die Bedingungen des gewählten Dienstes“ einfügen:

> (healthchecks.io betreibt die SIA Monkey See Monkey Do, Rīga, Lettland; der Dienst läuft nach dessen Angaben bei
> Hetzner und speichert je Prüfung die letzten Pings, Sicherungen bis zu zwei Monate; eine Uptime-Kuma-Instanz betreibt,
> wer sie eingerichtet hat, also du selbst oder dein Hoster)

Den Satz zur Rechtsgrundlage ersetzen durch:

> Nutzt du den Server nur privat, gilt die DSGVO dafür nicht (Art. 2 Abs. 2 Buchst. c). Betreibst du ihn für andere,
> ist Rechtsgrundlage dein berechtigtes Interesse an Sicherheit und Erreichbarkeit des Servers (Art. 6 Abs. 1
> Buchst. f und Art. 32 DSGVO). Nutzt du für einen Vereins- oder Firmenserver ein Konto bei healthchecks.io, schließe
> mit dem Anbieter einen Vertrag zur Auftragsverarbeitung (Art. 28 DSGVO), soweit er einen anbietet.

### 4.6 `DATENSCHUTZ.md`, Absatz „Heimnetz im Agenten-Cockpit“

Den Satz „Welche Daten Claude dabei von Geräten im Heimnetz liest, gehen wie alles im Cockpit …“ ersetzen durch:

> Was Claude dabei von Geräten im Heimnetz liest (zum Beispiel Dateien auf einem NAS, Seiten des Routers mit Namen der
> verbundenen Geräte), geht wie alles im Cockpit über das eigene Claude-Konto der Person an Anthropic (USA). Das können
> auch Daten anderer Menschen im Haushalt, im Verein oder in der Firma sein. Der Besitzer sollte nur Personen
> freigeben, denen er dieses Netz anvertraut, und die anderen Nutzer des Netzes darauf hinweisen; für Daten von
> Beschäftigten oder Kunden gilt der Hinweis zu den geschäftlichen Claude-Tarifen oben.

### 4.7 `docs/neuigkeiten/8.3.0.json`, zusätzlicher Punkt

- de: „Der Datenschutzhinweis ist ergänzt um automatisches Update, Lebenszeichen und Alarm, „Was ist neu“ und den
  Heimnetz-Schalter. Du findest ihn unter Menü → Über.“
- en: “The privacy notice now covers automatic update, heartbeat and alarm, “What's new” and the home network switch.
  You find it under Menu → About.”

### 4.8 `README.md`

Im Abschnitt „Betrieb“ (Zeile 120) ergänzen:

> Optional und ab Werk aus: automatisches Update (nur signierte Releases, 48 Stunden Wartezeit, nachts) und
> Lebenszeichen an einen Überwachungsdienst (Healthchecks oder Uptime Kuma). Beides schaltet nur der Besitzer des
> Servers ein; der Rechteinhaber erhält dabei keine Daten.

Im Markenhinweis die Aufzählung ergänzen um „GitHub, Healthchecks, Uptime Kuma“. Nach „Updates erscheinen freiwillig,
ohne Zusage.“ ergänzen:

> Das gilt auch für das automatische Update: Es ist eine Bequemlichkeit, keine Zusage, dass Updates erscheinen oder
> fehlerfrei sind.

## 5. Offene Punkte

1. **Geschäftstätigkeit:** Gibt es Spenden, bezahlten Support, Werbung oder bezahlte Zusätze rund um backsAIde oder
   backsaide.de? Davon hängen Produkthaftung (ab 09.12.2026) und CRA ab. Bitte vom Inhaber bestätigen.
2. Verkündung des neuen ProdHaftG im BGBl. am Original prüfen (hier nur Gesetzesbeschluss und IHK-Angabe).
3. Stand des Rechtsmittels C-703/25 P (DPF) und DPF-Status von Anthropic vor der Veröffentlichung erneut prüfen.
4. Anwaltsdurchsicht: Rechtsgrundlage (2.4) und ob healthchecks.io für Team-Server Auftragsverarbeiter ist.
5. Technisch (haftungsmindernd): Sicherung vor automatischer Installation (2.6); Protokolleintrag für den
   Heimnetz-Schalter (2.3); Gesehen-Stand in die Auskunft (2.9).

## 6. Gegenkontrolle der tragenden Aussagen gegen die Quelle

| Aussage | Quelle geprüft | Ergebnis |
|---|---|---|
| Widerrufshinweis vor Abgabe nötig | Art. 7 Abs. 3 Satz 3 DSGVO, dejure.org | bestätigt |
| Empfänger und Angemessenheitsbeschluss angeben | Art. 13 Abs. 1 Buchst. e, f DSGVO, dejure.org | bestätigt |
| Haushaltsausnahme | Art. 2 Abs. 2 Buchst. c DSGVO, dejure.org | bestätigt |
| GitHub DPF aktiv (EU-US, Non-HR) | dataprivacyframework.gov, Teilnehmer 6174 | bestätigt |
| healthchecks.io: SIA Monkey See Monkey Do, Lettland | healthchecks.io/privacy | bestätigt; Rechenzentrumsort nicht genannt |
| §§ 327 ff. nicht anwendbar | § 327 Abs. 1, 3, 6 Nr. 6 BGB | bestätigt |
| § 327f / § 327r Inhalt | gesetze-im-internet.de | bestätigt |
| § 309 Nr. 7 Grenzen, README wahrt sie | § 309 Nr. 7 BGB; README Z. 167-169 | bestätigt |
| Schenker haftet nur Vorsatz/grobe Fahrlässigkeit | § 521, § 524 BGB | Wortlaut bestätigt; Einordnung als Schenkung ungeprüft |
| ProdHaftG neu: FOSS-Ausnahme, Datenschäden, 09.12.2026 | BR-Drs. 584/26, § 1, § 2, Art. 17 | bestätigt; BGBl. ungeprüft |
| CRA: Art. 14 ab 11.09.2026, Rest ab 11.12.2027, FOSS-Ausnahme | EUR-Lex 32024R2847 (Textauszug) | bestätigt |
| § 25 TDDDG nicht einschlägig | § 25 Abs. 1, Abs. 2 Nr. 2 TDDDG | Wortlaut bestätigt; Einordnung eigene Wertung |
| UI-Texte, Besitzer-Pflicht, serverseitige Häkchen-Prüfung | Code (`settings.tsx`, `zustand.tsx`, `admin.tsx`, `v2.ts:193-209`, `zustand.ts`, `lebenszeichen.ts`, `auto.ts`) | bestätigt |

## Quellen (Abruf 28.11.2026)

1. DSGVO Art. 2, 7, 13: https://dejure.org/gesetze/DSGVO/2.html, https://dejure.org/gesetze/DSGVO/7.html,
   https://dejure.org/gesetze/DSGVO/13.html
2. BGB §§ 309, 312, 327, 327f, 327r, 521, 524: https://www.gesetze-im-internet.de/bgb/__309.html,
   https://www.gesetze-im-internet.de/bgb/__312.html, https://www.gesetze-im-internet.de/bgb/__327.html,
   https://www.gesetze-im-internet.de/bgb/__327f.html, https://www.gesetze-im-internet.de/bgb/__327r.html,
   https://www.gesetze-im-internet.de/bgb/__521.html, https://www.gesetze-im-internet.de/bgb/__524.html
3. TDDDG § 25: https://www.gesetze-im-internet.de/ttdsg/__25.html
4. Verordnung (EU) 2024/2847 (CRA): https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32024R2847
5. healthchecks.io Datenschutzerklärung: https://healthchecks.io/privacy/
6. DPF-Teilnehmerliste, GitHub: https://www.dataprivacyframework.gov/participant/6174 (Suche über
   https://www.dataprivacyframework.gov/list)
7. GitHub General Privacy Statement:
   https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement
8. Durchführungsbeschluss (EU) 2023/1795: https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX:32023D1795
   (nicht neu abgerufen, aus dem Leitfaden)
9. Gesetzesbeschluss Modernisierung des Produkthaftungsrechts, BR-Drs. 584/26:
   https://dserver.bundestag.de/brd/2026/0584-26.pdf
10. IHK Frankfurt, Neue Regelungen zur Produkthaftung 2026:
    https://www.frankfurt-main.ihk.de/recht/uebersicht-alle-rechtsthemen/vertragsrecht-und-e-commerce-recht/uebersicht/neue-regelungen-zur-produkthaftung-2026-7177184
