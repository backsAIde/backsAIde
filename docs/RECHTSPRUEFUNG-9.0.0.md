# Rechtsprüfung 9.0.0 (07.12.2026)

Kurzprüfung der Änderungen gegenüber 8.8.0 (Grundlage: `docs/RECHTSPRUEFUNG-8.8.0.md`, Umfang `git diff 0d015c5..HEAD`,
13 Commits: Gestaltung „Papier mit Lila“, Schriften, Lucide-Symbole, Hinweise je Person, Neustart durch Admins,
Container-Erkennung, Android-App ohne Fußzeile). Keine anwaltliche Prüfung. Interner Testbuild, nicht veröffentlicht.

## 1. Schriften Source Sans 3 (3.052R) und Source Serif 4 (4.005R), SIL OFL 1.1

- **Unverändert, mit Nachweis:** Die vier WOFF2-Dateien in `packages/ui/assets/fonts/` sind Byte für Byte identisch mit
  den offiziellen Veröffentlichungen von Adobe. Geprüft am 07.12.2026 in einem frischen Prüfordner außerhalb des
  Projekts (SHA-256):
  - `WOFF2-source-sans-3.052R.zip`, Ordner `WOFF2/VF/`
    (https://github.com/adobe-fonts/source-sans/releases/tag/3.052R):
    `SourceSans3VF-Upright.ttf.woff2` 5f16566f…acbd8, `SourceSans3VF-Italic.ttf.woff2` b4959abc…f347d3.
  - `source-serif-4.005_WOFF2.zip`, Ordner `VAR/`
    (https://github.com/adobe-fonts/source-serif/releases/tag/4.005R):
    `SourceSerif4Variable-Roman.ttf.woff2` 940a76ed…1be, `SourceSerif4Variable-Italic.ttf.woff2` 9d28b574…fb44.
  - Dieselben Prüfsummen haben die Dateien im gebauten `packages/ui/dist-web/fonts/` und in den Assets der
    Android-App (`packages/android/app/src/main/assets/web/fonts/`). Der Bau kopiert sie nur (`scripts/build-ui.mjs`),
    Git behandelt sie als Binärdateien (keine Zeilenende-Umwandlung).
- **Keine Bearbeitung, Reserved Font Name:** Keine Teilmenge, keine Umwandlung, kein neuer Name. Die WOFF2-Dateien
  stammen von Adobe selbst; damit ist es die Original Version, der Name „Source“ darf bleiben (OFL Abschnitt 3; OFL-FAQ
  2.2 und 2.2.1 zu WOFF/WOFF2, https://openfontlicense.org/ofl-faq/). Würde später eine Teilmenge gebildet oder
  umgewandelt, wäre das eine Modified Version und der Name „Source“ müsste weg (OFL-FAQ 2.3 bis 2.5).
- **Lizenztext und Urheberzeile:** Je Familie liegt `LICENSE.md` neben den Dateien; inhaltlich identisch mit
  `LICENSE.md` im Repository von Adobe am jeweiligen Release-Tag (SHA-256 gleich, also auch die Copyright-Zeilen
  „Copyright 2010-2022 Adobe … Reserved Font Name 'Source'“ bzw. „Copyright 2014 - 2023 Adobe …“). Der Server liefert die
  Lizenzdateien unter `/fonts/<Familie>/LICENSE.md` mit aus, die App hat sie in ihren Assets. Zusätzlich stehen Hinweis
  und voller OFL-Text in `LIZENZEN.md` (in der App unter Menü › Über › Lizenz › „Fremdlizenzen“ lesbar, auch ohne
  Verbindung) und eine Kurzfassung in `NOTICE`. Bedingung 2 der OFL (Copyright-Hinweis und Lizenz in jeder Kopie) ist
  erfüllt. In `LIZENZEN.md` steht „2010 - 2022“ mit Leerzeichen statt „2010-2022“; das ist ohne Bedeutung, die Datei
  neben den Schriften ist wortgleich.
- **Kein Verkauf allein, Marke:** Die Schriften werden nicht einzeln verkauft (Bedingung 1). „Source“ ist eine Marke
  von Adobe; sie wird nur zur Bezeichnung der unveränderten Schrift genannt, nicht für Werbung (Bedingung 4).
- **Verträglichkeit mit der AGPL:** Die Schriften werden nur gebündelt (Zusammenstellung), nicht mit dem Programmcode
  verschmolzen; sie bleiben unter der OFL. Die OFL erlaubt das ausdrücklich, auch neben freier Software unter anderen
  Lizenzen (OFL-FAQ 1.2 und 1.3); auch die AGPL sieht für getrennte Werke in einer Zusammenstellung keine Erstreckung
  vor (AGPL Abschnitt 5, letzter Absatz). Gleiche Lage wie bei den KaTeX-Schriften seit 6.5.

Ergebnis: **erfüllt.**

## 2. Symbole von Lucide (lucide-static 1.88.0, ISC und MIT für die Feather-Symbole)

- Das Paket ist nur Bauabhängigkeit (`devDependencies`, im Lock als `dev: true`, Lizenz ISC); die 54 genutzten Symbole
  stecken als SVG-Text in der gebauten Oberfläche (`packages/ui/src/icons.tsx`). Damit werden Teile weitergegeben, und
  der Hinweis muss mitgehen (ISC: „copyright notice and this permission notice appear in all copies“).
- Der Lizenztext in `LIZENZEN.md` ist wortgleich mit `node_modules/lucide-static/LICENSE` (Vergleich ohne
  Zeilenende-Unterschiede: identisch), mit der Liste der aus Feather stammenden Symbole und der MIT-Lizenz
  (Copyright (c) 2013-present Cole Bemis). Unter den genutzten Symbolen sind Feather-Abkömmlinge (unter anderem
  calendar, check, chevron-down, chevron-right, clock, external-link, hash, info, italic, link, lock, minimize-2,
  plus, power, search, terminal, trash, x); die MIT-Bedingung ist mit dem vollen Text
  abgedeckt. `NOTICE` nennt beide Lizenzen.
- **Für Endnutzer erreichbar:** `LIZENZEN.md` wird beim Bau in den Server eingebettet (`scripts/embed-legal.mjs`,
  `legal-text.generated.ts` enthält „Lucide Icons and Contributors“ und „Cole Bemis“) und unter „Fremdlizenzen“ angezeigt
  (`/v2/legal/lizenzen`); die Android-App kopiert `LIZENZEN.md` und `NOTICE` in ihre Assets (`build.gradle`, Aufgabe
  `copyLegal`) und zeigt sie ohne Verbindung an. Der Quellcode-Kopf in `icons.tsx` verweist zusätzlich darauf.

Ergebnis: **erfüllt.**

## 3. Keine Anfragen an fremde Server (Datenschutz)

- Die Oberfläche lädt Schriften und Symbole nur vom eigenen Server: `@font-face` in `styles.css` zeigt auf
  `fonts/source-…` (relativ), die Symbole sind eingebaut. Im gebauten `packages/ui/dist-web` gibt es keinen Verweis auf
  Google Fonts, gstatic, jsdelivr, unpkg, cdnjs, Typekit oder einen anderen CDN; `app.css` enthält nur die vier lokalen
  `url(fonts/…)`, kein `@import`. Die übrigen Adressen im Build sind Namensräume (w3.org, openxmlformats, adobe.com
  in Metadaten), Beispieladressen und Links, die erst der Klick der Person öffnet (GitHub, wie in 8.8.0).
- Die Inhaltssicherheitsregel der Seite erlaubt Schriften nur vom eigenen Server (`font-src 'self' data:`); ein
  versehentlicher Fremdabruf würde vom Browser blockiert. Der Bau bricht ab, wenn `app.css` eine nicht mitgelieferte
  Schrift braucht.
- Damit wird keine IP-Adresse an Google oder einen anderen Dienst übertragen; die Fallgruppe von LG München I, Urteil
  vom 20.01.2022, 3 O 17493/20 (dynamisch eingebundene Google Fonts, Weitergabe der IP-Adresse ohne Einwilligung) liegt
  nicht vor (Einordnung auch bei WD 10 - 038/22 des Bundestags,
  https://www.bundestag.de/resource/blob/944580/WD-10-038-22-pdf.pdf). Kein Zugriff auf das Endgerät nach § 25 TDDDG
  über das Laden der eigenen Seite hinaus.

Ergebnis: **erfüllt.**

## 4. Impressum in der Android-App

- **Neu:** Die App zeigt keine Fußzeile mehr (`App.tsx`, nur noch `!native`). Stattdessen gibt es im Menü den Eintrag
  **„Impressum und Datenschutz“** (nur in der App, `role="menuitem"`), der direkt das Impressum öffnet; von dort sind
  Datenschutz, Lizenz und Fremdlizenzen über die Leiste oben erreichbar. Weg: Menü-Knopf in der Kopfleiste (auf dem Handy
  das übliche Drei-Striche-Symbol, als „Menü“ benannt), dann „Impressum und Datenschutz“: **zwei Fingertipps** von jeder
  Seite, weil die Kopfleiste immer sichtbar ist. Zusätzlich oben auf „Über backsAIde und Export“ die Links Impressum,
  Datenschutz, Lizenz.
- **Rechtslage:** § 5 Abs. 1 DDG verlangt „leicht erkennbar und unmittelbar erreichbar“, nicht eine Zeile auf jeder
  Seite (https://www.gesetze-im-internet.de/ddg/__5.html). Zwei Schritte über eindeutig benannte Links genügen (BGH,
  Urteil vom 20.07.2006, I ZR 228/03, „Anbieterkennzeichnung im Internet“). Beanstandet wurde in Apps ein Link hinter
  einem nicht aussagekräftigen Zeichen („>“) (OLG Hamm, Urteil vom 20.05.2010, I-4 U 225/09,
  https://nrwe.justiz.nrw.de/nrwe/olgs/hamm/j2010/I_4_U_225_09urteil20100520.html). Hier trägt der zweite Schritt das Wort „Impressum“; das
  Menüsymbol ist allgemein bekannt und als „Menü“ benannt. Angezeigt wird das Impressum des Betreibers des Servers,
  ohne Verbindung das des Rechteinhabers (unverändert seit 6.3).
- **Unverändert, nur zur Einordnung:** Der Anmeldebildschirm der App zeigt wie in 8.8.0 keinen Impressum-Link (vor der
  Kopplung gibt es noch keinen Betreiber). Kein neuer Mangel; ein kleiner Link „Impressum“ dort (Text aus den Assets der
  App) wäre eine freiwillige Verbesserung.
- **Play Store:** Die App wird bisher nur über `/download` des eigenen Servers verteilt. Sollte sie je in Google Play
  erscheinen, braucht der Eintrag dort eigene Anbieterangaben (Entwicklerprofil mit Anschrift und E-Mail, Link zur
  Datenschutzerklärung im Eintrag, Datensicherheitsabschnitt); geschäftliche Auftritte im Play Store sind
  impressumspflichtig (so die IHK-Merkblätter zu § 5 DDG). Neu ist nur ein Link zur Play-Store-Seite von „Android System
  WebView“, wenn die WebView zu alt ist (erst nach Antippen, „Google Play“ nur beschreibend genannt).

Ergebnis: **erfüllt.**

## 5. Neue Daten: „Hinweis gesehen“ je Person, Neustart-Eintrag, Container-Angabe

- **Hinweise je Person (`User.hinweise`):** Drückt jemand bei einem Hinweis „Später“, speichert der Server beim Konto je
  Hinweis die Kennung (zum Beispiel `backup`), einen kurzen Fingerabdruck des Inhalts (zum Beispiel Datum der letzten
  heruntergeladenen Sicherung, Zustand der Prüfungen, beim Cockpit-Hinweis Name des gekoppelten Rechners und Kennung
  des Tresors; streng geprüftes Zeichenformat, höchstens 128 Zeichen), den Zeitpunkt und das Ende der Frist (ab Werk
  14 Tage). Höchstens 32 Einträge, Schreibbremse (30 je 10 Minuten). Gespeichert verschlüsselt im Verzeichnis
  (`directory.bin`), nie im Browser (geprüft: kein `localStorage`, `sessionStorage`, IndexedDB oder Cookie im Diff);
  Claude-Schlüssel sehen und setzen nichts (`noClaude`). Zweck: denselben Hinweis auf allen Geräten nicht zu wiederholen,
  solange sich sein Inhalt nicht ändert (Art. 6 Abs. 1 Buchst. b DSGVO; bei rein privater Nutzung gilt die DSGVO nicht,
  Art. 2 Abs. 2 Buchst. c). Zweckbindung: Die Daten werden nur zum Ausblenden gelesen. Datenminimierung ausreichend.
  Gelöscht mit dem Konto (Feld des Benutzereintrags).
- **Auskunft (Art. 15 DSGVO):** Enthalten als `ausgeblendeteHinweise` (`service.ts`). **Lücke:** `hintsText` nennt nur
  Einträge, deren Frist noch läuft. Abgelaufene Einträge bleiben aber gespeichert, bis die Person das nächste Mal
  „Später“ drückt (erst `nextHints` räumt auf). Was gespeichert ist, gehört in die Auskunft, und Abgelaufenes sollte
  nicht liegen bleiben (Art. 5 Abs. 1 Buchst. e DSGVO). **Nachbesserung:** entweder abgelaufene Einträge beim Lesen bzw.
  beim Anmelden entfernen, oder `hintsText` alle gespeicherten Einträge nennen (abgelaufene mit „abgelaufen“).
  Empfohlen: beides einfach lösen, indem die Auskunft alle gültigen Einträge zeigt und das Speichern Abgelaufenes
  entfernt; ein Test dazu.
- **Datenschutzhinweis:** `DATENSCHUTZ.md` wurde im Diff nicht geändert. Wie bei der Bewertungsfrage in 8.8.0 gehört die
  neue Speicherung hinein. **Nachbesserung**, Vorschlag (nach dem Absatz „Bewerten und Rückmeldung“):

  > - **Hinweise später anzeigen (seit 9.0):** Drückst du bei einem Hinweis oben (zum Beispiel Sicherung,
  >   Zwei-Faktor-Anmeldung, Zustand des Servers) auf „Später“, speichert der Server verschlüsselt bei deinem Konto,
  >   welcher Hinweis es war, wann du ihn ausgeblendet hast, bis wann er wegbleibt (ab Werk 14 Tage) und einen kurzen
  >   Prüfwert seines Inhalts (zum Beispiel das Datum deiner letzten Sicherung oder den Namen deines gekoppelten
  >   Rechners), damit derselbe Hinweis auf allen deinen Geräten wegbleibt und sofort wiederkommt, wenn sich sein
  >   Inhalt ändert. Höchstens 32 Einträge; der Browser speichert nichts davon. Die Auskunft nennt den Stand, mit dem
  >   Konto wird er gelöscht. Rechtsgrundlage ist die Bereitstellung des Programms, wie du es nutzt (Art. 6 Abs. 1
  >   Buchst. b DSGVO); nutzt du den Server nur privat, gilt die DSGVO dafür nicht (Art. 2 Abs. 2 Buchst. c).

- **Neustart durch Admins (`server.restart`):** Vor dem Neustart schreibt der Server einen Eintrag ins
  Sicherheitsprotokoll der Erweiterungen (`ext/security.log`, verschlüsselt): Benutzerkennung des Admins, Zeit, fester
  Text „requested by an admin“. Ohne Eintrag kein Neustart. Zweck: Nachvollziehbarkeit eines sicherheitsrelevanten
  Eingriffs (Art. 6 Abs. 1 Buchst. f und Art. 32 DSGVO), nur für Admins sichtbar; zulässig. **Altbefund (nicht neu in
  9.0):** `DATENSCHUTZ.md` sagt beim Protokoll „`ext/audit.bin`, höchstens 2000 Einträge“; seit 6.9 (R69C-1) liegen die
  Sicherheitseinträge aber getrennt in `ext/security.log`, werden nie vom Server gekürzt und bleiben, bis der Admin sie
  löscht. **Nachbesserung** im selben Zug, Vorschlag für den Satz im Absatz „Terminal und Programme“:

  > Der Server protokolliert verschlüsselt jede Sitzung und jeden Programmlauf mit Person, Erweiterung, Tresor, Zeit,
  > Prozessnummer und Ergebnis, nie den Inhalt des Terminals. Sicherheitsrelevante Einträge (Sitzungen, Programmläufe,
  > Freigaben, Änderungen an Geheimnissen, Abmelde-Regeln und seit 9.0 der Neustart des Servers durch einen Admin mit
  > dessen Kennung) stehen in `ext/security.log` und werden nicht automatisch gekürzt, damit sie sich nicht verdrängen
  > lassen; abgewiesene Versuche zählt `ext/audit.bin` (höchstens 2000 Einträge).

- **Container-Angabe:** `/v3/me/server-wake` und die Cockpit-Abfrage sagen angemeldeten Personen zusätzlich, ob der
  Server in einem Container läuft (dann ohne MAC-Adressen). Das ist eine technische Angabe über die Installation, kein
  personenbezogenes Datum; eher weniger als vorher (keine MAC-Adressen des Containers).
- **Ergebnis der Sicherung (`result`):** nur „ok“, „error“ oder „none“, keine Personendaten.
- **Android:** Die Frage nach Benachrichtigungen kommt jetzt erst nach der Anmeldung (Android-Berechtigung, vorher
  erklärt); die Sperre speichert weiter nur den Schalter „an/aus“. Keine neue Verarbeitung.
- **Erweiterungen:** Den Rahmen der Erweiterungen erreicht neu nur das Farbschema (Name und geprüfte Farbwerte), nie an
  den Worker; keine Personendaten.

Ergebnis: **Nachbesserung nötig** (Datenschutzhinweis ergänzen, Auskunft bzw. Aufräumen der abgelaufenen Hinweise);
**erledigt in `3ce24f2`**, siehe Ergebnis unten.

## 6. Barrierefreiheit (BFSG)

Das BFSG gilt nur für die in § 1 Abs. 2 und 3 genannten Produkte und Dienstleistungen für Verbraucher
(https://www.gesetze-im-internet.de/bfsg/__1.html): unter anderem Computer mit Betriebssystem, Selbstbedienungsterminals,
Telekommunikation, Bankdienste, E-Books und Dienstleistungen im elektronischen Geschäftsverkehr (auf den Abschluss eines
Verbrauchervertrags gerichtet, § 2 Nr. 26 BFSG). Kostenlose freie Software zum Selbstbetrieb, von einer Privatperson
ohne Vertrag mit Verbrauchern bereitgestellt, fällt nicht darunter (so auch die FAQ der Bundesfachstelle
Barrierefreiheit). Die Verbesserungen in 9.0 (Kontrast nach WCAG 2.2 AA mit Test `tokens-9.0.test.ts`, Symbole mit
Namen, verdeckte Seite für Bildschirmleser ausgeblendet, Tastaturbetrieb) sind freiwillig und als Maßstab gut.

Ergebnis: **nicht anwendbar, freiwillig erfüllt.**

## 7. Sonstiges aus dem Diff

- **Uiverse-Knöpfe:** `LIZENZEN.md` richtig angepasst (nur noch im Agenten-Cockpit, MIT-Hinweis bleibt).
- **Neue Abhängigkeit:** nur `lucide-static` (Bauzeit, ISC). Sonst keine neuen fremden Teile; Android ohne neue
  Bibliotheken (nur eigene Ressourcen und Plattform-Funktionen).
- **Preise, Lizenzen von backsAIde, Marken:** keine Änderung; AGPL-3.0-or-later unverändert. Keine Werbung, kein
  Tracking, keine neuen Empfänger.
- **Rechtstexte:** `LEGAL_TEXT_VERSION` bleibt `2026-11-30-entwurf`. Die vorgeschlagenen Ergänzungen in
  `DATENSCHUTZ.md` beschreiben eine kleine Komfortspeicherung beim eigenen Konto und präzisieren das bestehende
  Protokoll (gleicher Zweck, keine neuen Empfänger); Betreiber müssen nicht neu bestätigen.
- **Vor einer Veröffentlichung:** die üblichen Punkte (nur Standard-Fassung, Leak-Prüfung, alle Versionsstellen); die
  Fundstellen in Abschnitt 1 bis 3 gelten für die Standard-Fassung genauso (Schriften und Symbole sind in beiden
  Fassungen gleich).

## Ergebnis

Keine rechtlichen Hindernisse aus Lizenzen, Schriften, Symbolen, Fremdabrufen, Impressum oder Barrierefreiheit.
Vor „fertig“ nachzubessern, **alle drei erledigt in Commit `3ce24f2`** (07.12.2026):

1. `DATENSCHUTZ.md`: Absatz „Hinweise später anzeigen (seit 9.0)“ ergänzen (Text oben). **Erledigt:** wörtlich
   übernommen, direkt nach „Bewerten und Rückmeldung“. Andere Fassungen gibt es nicht (keine englische
   `DATENSCHUTZ.md`; die Datei wird nicht in `legal-text.generated.ts` eingebettet, sondern von den Paketen als Datei
   mitgenommen, `scripts/build-server.mjs`).
2. `DATENSCHUTZ.md`: Satz zum Protokoll der Erweiterungen berichtigen und den Neustart-Eintrag nennen (Text oben;
   Altbefund seit 6.9). **Erledigt:** Satz im Absatz „Terminal und Programme“ ersetzt und gegen den Code geprüft
   (`ext/audit.ts`: die Arten `terminal.*`, `run.*`, `approval`, `secret.*`, `session.auto-signout*` und
   `server.restart` gehen in `ext/security.log`, das nie gekürzt wird; abgewiesene Versuche in den Ring `ext/audit.bin`
   mit `MAX_OTHER = 2000`; `logServerRestart` schreibt die Kennung des Admins). Gleicher Fehler auch im Absatz
   „Automatische Abmeldung abschalten“ (nannte `ext/audit.bin` für Schalter, Fehlversuche und Admin-Regel, die alle in
   `ext/security.log` stehen); dort mit berichtigt.
3. Server: abgelaufene Hinweis-Einträge entfernen oder in der Auskunft mit nennen, mit Test. **Erledigt:**
   abgelaufene Einträge werden entfernt beim Speichern (wie bisher in `nextHints`, neu auch bei einer Wiederholung,
   die sonst nichts schreibt), beim Lesen (`GET /v3/me/hinweise`) und vor dem Erstellen der Auskunft
   (`personalData`). Geschrieben wird nur, wenn wirklich ein Eintrag wegfällt; das zählt nicht gegen die Schreibbremse
   (L3), weil jedes solche Schreiben mindestens einen Eintrag entfernt und Einträge nur über gebremste Schreibvorgänge
   hinzukommen. Test „Legal check 9.0.0“ in `packages/server/test/server-9.0.0.test.ts` (schlägt ohne die Änderung
   fehl; prüft auch, dass ohne Abgelaufenes nichts geschrieben wird und das L3-Budget voll bleibt).

`LEGAL_TEXT_VERSION` bleibt `2026-11-30-entwurf`: Wie in 8.6.0, 8.7.0 und 8.8.0 beschreiben die Ergänzungen eine
Komfortspeicherung beim eigenen Konto und berichtigen die Beschreibung eines bestehenden Protokolls (gleicher Zweck,
keine neuen Empfänger, keine neuen Pflichten des Betreibers). Erhöht wurde die Version bisher nur bei Änderungen in der
Sache für Betreiber (zuletzt 8.5.0); Betreiber müssen nicht neu bestätigen.

## Nachtrag 08.12.2026 abends: Änderungen bis zur Veröffentlichung (f27ef8b..aef2ffb)

Geprüft am Diff, keine neuen Abhängigkeiten (`package.json`, `package-lock.json`, `build.gradle` unverändert).

1. **Offline-Änderungen bestehender Notizen (Android-App, `workspace/source.ts`):** Die Änderung wartet in derselben
   verschlüsselten Warteschlange (`ops:<Tresor>` im privaten Speicher der App, Schlüssel im Android-Keystore) wie seit
   6.4 neue, umbenannte und gelöschte Notizen, und geht nur an den eigenen Server. Kein neuer Empfänger, keine neue
   Datenart, kein Browser-Speicher. `DATENSCHUTZ.md` deckt das schon ab („Änderungen, die noch nicht beim Server
   sind“). Für 9.1 vorgemerkt: im Satz zur Warteschlange von 6.4 „änderst“ ausdrücklich ergänzen (nur Klarstellung).
2. **Bedienung (Titelumbruch, Statuszeile, „Notizen“ im Menü, Zurück-Taste, Cockpit-Terminal, Blättertasten):** ohne
   rechtliche Bedeutung. Barrierefreiheit: Umbruch langer Titel statt Überlauf entspricht WCAG 1.4.10 (Reflow), die
   Zurück-Taste schließt Dialoge wie erwartet; beides verbessert, nichts verschlechtert.
3. **Öffentlicher Quelltext (AGPL):** Zwei Testdateien (`cockpit-9.0-design.test.ts`, `tokens-9.0.test.ts`) sind wie
   die übrigen editionsbezogenen Tests nicht im öffentlichen Export. Tests gehören nicht zu dem, was zum Bauen und
   Installieren nötig ist; der Export baut vollständig (Export-Lauf mit Neubau der Oberfläche und Einbettung der App
   ohne Fehler, Leak-Prüfung ohne Treffer).
4. **Release-Texte:** keine Ankündigungen künftiger Funktionen (Entscheidung des Inhabers), Herstellernamen nur
   beschreibend, keine Aussagen zu Rechtssicherheit.
5. **Produkthaftung:** Das neue Produkthaftungsgesetz gilt ab 09.12.2026 und erfasst Software als Produkt. 9.0.0 ist
   am 08.12.2026 in Verkehr gebracht; spätere Versionen fallen unter das neue Recht. Empfehlung unverändert: eine
   Produkthaftpflicht prüfen (Entscheidung des Inhabers).

Ergebnis: grün. Keine Änderung an Texten oder Code nötig, `LEGAL_TEXT_VERSION` bleibt.
