# Rechtsprüfung backsAIde 7.0.0 (freie Software unter der AGPL, Haftung, Datenschutz, Marke)

Stand: 20.11.2026. Geprüft: Arbeitsstand des Zweigs `feat/7.0-opensource` (Commit `eb9f11b` und Arbeitsbaum).

Ergebnis: **GELB**

7.0 ist lizenzrechtlich sauber aufgesetzt: `LICENSE.txt` ist der unveränderte offizielle Text der GNU AGPL-3.0, alle
`package.json` tragen `AGPL-3.0-or-later`, die Fremdlizenzen sind mit der AGPL vereinbar, die Haftungsausschlüsse in
`NOTICE`, `README.md`, `SECURITY.md` und `IMPRESSUM.md` wahren die zwingenden Grenzen des deutschen Rechts, und die
Software verlangt keine Annahme der AGPL. Die Software sendet nichts an den Rechteinhaber; die einzige Abfrage bei
GitHub gibt es nur auf Knopfdruck. Gelb ist das Ergebnis wegen vier Punkten, die vor der ersten Auslieferung erledigt
sein sollten: (1) Das öffentliche Repository, auf das jeder Quellcode-Hinweis zeigt, gibt es noch nicht; ohne es ist
das Quellcode-Angebot nach AGPL §§ 6 und 13 eine Lücke, vor allem für Betreiber, die die Android-App über `/download`
weitergeben. (2) Die Git-Historie trägt in allen 385 Commits den Namen und die private E-Mail-Adresse der früheren
Rechteinhaberin. (3) `DATENSCHUTZ.md` beschreibt noch den abgeschafften Notfallcode über den Rechteinhaber.
(4) Die MIT-, Apache- und OFL-Hinweise der Fremdbausteine erreichen Nutzer im Browser nicht. Kein Punkt ist ein
grundsätzliches Hindernis.

Grundlagen: `LICENSE.txt`, `NOTICE`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `LIZENZEN.md`, `DATENSCHUTZ.md`,
`IMPRESSUM.md`, `website/`, `packages/server/src/legal.ts`, `packages/server/src/download.ts`,
`packages/server/src/update/`, `packages/ui/src/app/about.tsx`, `packages/ui/src/app/App.tsx`, die Bauskripte unter
`scripts/` und die Installer. Gesetzestexte wurden für diese Prüfung **nicht** neu abgerufen; Stellen, die auf
Erinnerung beruhen, sind gekennzeichnet.

## 1. Lizenz

- **Lizenztext:** `LICENSE.txt` hat 661 Zeilen und die MD5-Prüfsumme `eb1e647870add0502f8f010b19de32af`, das ist der
  bekannte Wert der offiziellen Datei `agpl-3.0.txt` der FSF. Unverändert, wie § 0 der Lizenz („changing it is not
  allowed“) verlangt.
- **Urheber- und Lizenzhinweis:** `NOTICE:1-19` nennt Rechteinhaber, AGPL-3.0-or-later mit dem Standardwortlaut der
  FSF, SPDX-Kennung und Quellcode-Adresse. `NOTICE:24-27` bittet Forks um einen anderen Namen und stellt klar, dass die
  AGPL keine Markenrechte gewährt (zulässig nach AGPL § 7 Buchst. e) und die Bitte keine Rechte einschränkt (wichtig
  wegen § 10: keine zusätzlichen Einschränkungen). Gut.
- **Lizenzfelder:** `package.json:7` und alle fünf Pakete unter `packages/*/package.json` tragen einheitlich
  `"license": "AGPL-3.0-or-later"`; alle sind `private`, werden also nicht auf npm veröffentlicht.
  `packages/core/src/index.ts:7` (`LICENSE_ID`) gleich. Quelldateien haben keine SPDX-Kopfzeilen; die AGPL verlangt sie
  nicht (sie empfiehlt sie im Anhang „How to Apply“). Optional, kein Mangel.
- **README und CONTRIBUTING:** `README.md:57-67` und `:86-88` stimmen mit `NOTICE` überein. `CONTRIBUTING.md` verlangt
  das DCO 1.1 (Wortlaut unverändert, mit Quelle) statt einer Rechteübertragung und weist auf die dauerhafte
  Veröffentlichung von Name und E-Mail hin (gut für Art. 13 DSGVO). Folge für später: Ohne CLA kann der Rechteinhaber
  Beiträge Dritter nicht unter einer anderen Lizenz verwerten (siehe 9, bezahlte Module).
- **Fremdlizenzen:** Eigene Nachzählung aus `package-lock.json` (Pakete ohne `dev`): MIT 119 plus khroma ohne Angabe,
  ISC 33, BSD-3-Clause 6, Apache-2.0 2 (pdfjs-dist, @chevrotain/types), MPL-2.0 OR Apache-2.0 1 (dompurify),
  Unlicense 1 (robust-predicates). Deckt sich mit der Tabelle in `LIZENZEN.md:11-20`. Stichproben der ungewöhnlichen
  Fälle: Apache-2.0 ist mit GPLv3/AGPLv3 vereinbar (nicht mit GPLv2, hier unerheblich); bei dompurify ist die Wahl von
  Apache-2.0 vermerkt (`LIZENZEN.md:505`), MPL-2.0 wäre wegen ihrer Sekundärlizenz-Klausel ebenfalls vereinbar;
  Unlicense ist gemeinfrei gewidmet; die KaTeX-Schriften stehen unter der SIL OFL 1.1, die Schriften dürfen nicht allein
  verkauft werden, die Bündelung mit Software ist ausdrücklich erlaubt. acme.sh (GPL-3.0) liegt unverändert und getrennt
  im Installer (`LIZENZEN.md:616-620`, bloße Zusammenstellung nach AGPL § 5). Proprietäre Programme (Chrome, Claude
  Code) werden nicht weitergegeben, sondern vom Anbieter geladen (`LIZENZEN.md:622-629`). Ergebnis: **keine
  unverträgliche Lizenz.**
- **Weitergabe der Fremdhinweise:** Teilweise erfüllt.
  - Server-Paket, NAS-Paket, Server-Installer und APK legen `LICENSE.txt` und `LIZENZEN.md` bei
    (`scripts/build-server.mjs:34`, `scripts/build-nas.mjs:73`, `scripts/build-server-installers.mjs:13`,
    `scripts/build-apk.mjs:57`, `packages/android/app/build.gradle:52`). Der Server-Code behält die Lizenzkommentare
    (`scripts/build-server.mjs:15`, `:29`, `legalComments: 'inline'`).
  - **Lücke:** Die Weboberfläche wird mit `legalComments: 'none'` gebaut (`scripts/build-ui.mjs:28`) und vom Server an
    jeden Browser ausgeliefert. Darin stecken Preact, CodeMirror, Yjs, KaTeX mit Schriften, Mermaid, pdf.js und weitere.
    Der laufende Server bietet `LIZENZEN.md` nirgends an: `packages/server/src/legal.ts:12-13` kennt nur Impressum,
    Datenschutz und Lizenz (AGPL). MIT verlangt den Hinweis „in all copies or substantial portions“, Apache-2.0 § 4 und
    OFL ähnlich. Zusätzlich veraltet `LIZENZEN.md` auf der Platte, weil Updates nur die Programmdatei tauschen.
    Abhilfe: `LIZENZEN.md` wie `LICENSE.txt` in den Server einbetten und als vierte Rechtsseite zeigen, oder
    `legalComments: 'linked'` oder `'eof'` setzen.
  - `NOTICE` wird in keinem Paket mitgeliefert (dieselben Bauskript-Stellen). Die AGPL verlangt die Datei nicht, der
    Urheberhinweis steht in der Fußzeile der Oberfläche (`packages/ui/src/app/App.tsx:511`). Trotzdem sinnvoll, weil
    `NOTICE` die deutsche Haftungsklarstellung enthält.

## 2. Quellcode-Angebot (AGPL §§ 6 und 13)

- **Was die Software zeigt:** Fußzeile jeder Seite „Software © 2026 Timo Kaepplinger · AGPL-3.0-or-later · Quellcode“
  mit Link (`packages/ui/src/app/App.tsx:511`); Seite „Über backsAIde und Export“ mit Lizenz und Quellcode-Link
  (`packages/ui/src/app/about.tsx:11-18`, `:26`); Rechtsseite „Lizenz“ mit dem vollen AGPL-Text
  (`packages/server/src/legal.ts:27`, öffentlich unter `/legal/bedingungen`); MCP-Werkzeug nennt Lizenz und Quelle
  (`packages/server/src/api/mcp/tools.ts:77`). Damit sind auch die „Appropriate Legal Notices“ nach § 5 Buchst. d und
  § 0 erfüllt (Urheberhinweis, keine Gewährleistung, Lizenz einsehbar). Die Adresse steht an einer Stelle
  (`packages/core/src/index.ts:8`), was Forks das Anpassen leicht macht.
- **Wer ist verpflichtet?** Der Rechteinhaber selbst ist an seine eigene Lizenz nicht gebunden. § 13 trifft nur, wer
  das Programm **verändert** und über ein Netz anbietet; ein Betreiber mit unveränderter Fassung muss nach § 13 nichts
  tun. § 6 trifft aber **jeden**, der Objektcode weitergibt, auch unverändert: Der Server bietet unter `/download` die
  Android-App an (`packages/server/src/download.ts:43-60`, Seite `:79-115`). Jeder Betreiber gibt damit die APK an
  seine Nutzer weiter und muss den entsprechenden Quellcode anbieten (§ 6 Buchst. d: Zugang an einem bezeichneten Ort,
  auch auf dem Server eines Dritten, solange er verfügbar bleibt). Die `/download`-Seite hat keinen Quellcode-Hinweis.
- **Lücke 1, Repository fehlt:** `https://github.com/backsAIde/backsAIde` existiert laut Auftrag noch nicht. Solange
  liefert jeder Link ins Leere. Für den Rechteinhaber ist das kein Lizenzverstoß, für Betreiber (APK über `/download`)
  und Weitergeber (zum Beispiel jemand, der das Linux-Paket in seinem Verein verteilt) entsteht aber eine Pflicht, die
  sie ohne Repository nicht erfüllen können. Zudem nennt die Website eine Vorabversion „auf GitHub“
  (`website/index.html:154`). **Vor der ersten Auslieferung muss das Repository öffentlich sein.**
- **Lücke 2, Version:** Der Link zeigt auf das Repository, nicht auf den Stand der laufenden Version. § 6 und § 13
  meinen den „Corresponding Source“ genau dieser Fassung. Abhilfe: je Version ein Git-Tag (`v7.0.0`) und den Link auf
  `…/tree/v<Version>` setzen, oder das Quellarchiv als Release-Datei neben jedes Paket legen.
- **Android-App und Installer:** Der Quellcode der App liegt im selben Repository (`packages/android`), die Bauskripte
  (`scripts/build-apk.mjs`) und die festgelegten Abhängigkeiten (`gradle/verification-metadata.xml`) gehören dazu; das
  genügt für „Corresponding Source“. „Installation Information“ (Signaturschlüssel) nach § 6 ist nicht geschuldet, weil
  kein Gerät mit der Software übergeben wird. Die Installer sind Skripte, also selbst Quellcode; acme.sh liegt als
  Quellarchiv bei.
- **Hinweis für Forks fehlt:** `README.md:61` erklärt § 13, sagt aber nicht, dass eine veränderte Fassung
  `SOURCE_URL` auf ihren eigenen Quellcode ändern muss. Ein Satz dort genügt.

## 3. Gewährleistung und Haftung

- **Rechtliche Einordnung:** Die unentgeltliche Überlassung freier Software wird in Deutschland überwiegend als
  Schenkung oder schenkungsähnlich behandelt. Dann haftet der Überlassende nur für Vorsatz und grobe Fahrlässigkeit
  (§ 521 BGB), für Rechts- und Sachmängel nur bei Arglist (§§ 523, 524 BGB). Ob § 521 auch die deliktische Haftung für
  Schäden an anderen Rechtsgütern begrenzt, ist umstritten. Die AGPL wird von deutschen Gerichten wie die GPL als
  Allgemeine Geschäftsbedingungen behandelt. Ein vollständiger Ausschluss wie in AGPL §§ 15 und 16 wäre dann nach
  § 309 Nr. 7 Buchst. a und b BGB unwirksam, soweit er Vorsatz, grobe Fahrlässigkeit und Schäden an Leben, Körper oder
  Gesundheit erfasst; die Haftung nach dem Produkthaftungsgesetz ist ohnehin nicht abdingbar. AGPL § 17 fängt das
  teilweise auf (Auslegung nach dem nächstliegenden lokalen Recht). Fundstellen aus der Erinnerung, Wortlaut nicht
  abgerufen.
- **Lange Fassung, korrekt:** `NOTICE:29-37`, `README.md:65`, `SECURITY.md:33`, `IMPRESSUM.md:22`,
  `website/impressum.html` (Abschnitt „Gewährleistung und Haftung“): „unentgeltlich und ohne Gewährleistung, soweit
  gesetzlich zulässig … Haftung für Vorsatz und grobe Fahrlässigkeit, für Schäden an Leben, Körper oder Gesundheit und
  nach dem Produkthaftungsgesetz bleibt unberührt“. Das ist die richtige, transparente Formel.
- **Kurze Fassungen, uneinheitlich:** Nur „Vorsatz und grobe Fahrlässigkeit“ ohne Leben, Körper, Gesundheit und
  Produkthaftung nennen `installer/windows/BacksAIde-Installer.template.cmd:470-471`, `website/index.html:153` und
  `:172`, `SECURITY.md:45`, `README.md:88`. Die Formel „soweit gesetzlich zulässig“ rettet viel, doch wer einen Teil der
  unabdingbaren Haftung nennt und den anderen weglässt, riskiert eine Auslegung gegen den Verwender (§ 305c Abs. 2,
  § 307 Abs. 1 S. 2 BGB). Einheitlich die lange Formel verwenden oder nur „soweit gesetzlich zulässig“ ohne Aufzählung.
  `packages/ui/src/app/about.tsx:15` und die Installer für Linux, Mac und Windows-Server
  (`installer/linux/install.sh:344`, `installer/mac/install.sh:353`, `installer/windows-server/install.ps1:509`) nutzen
  nur „soweit gesetzlich zulässig“; das ist in Ordnung.
- **Kein Support- und kein Update-Versprechen:** durchgängig (`NOTICE:36-37`, `README.md:67`, `SECURITY.md:17-18`,
  `CONTRIBUTING.md:3`, `about.tsx:15`). Gut, denn ein Versprechen könnte eine eigene vertragliche Pflicht begründen.
- **Keine Annahme der AGPL verlangt (AGPL § 9):** Die Einrichtung verlangt nur „Ich habe die Lizenz … gelesen“
  (`packages/ui/src/app/about.tsx:292`), die Bestätigung nach Updates sagt ausdrücklich „Für ihre Nutzung musst du
  nichts annehmen; der Lizenztext steht hier nur zur Information“ (`packages/ui/src/app/App.tsx:562`). Gut.
  Abweichung: Der Pi-Installer fragt „Hast du die Hinweise gelesen und stimmst zu?“ und schreibt davor „Es gelten die
  mitgelieferte Lizenz und Datenschutzerklärung“ (`installer/windows/BacksAIde-Installer.template.cmd:468-469`, Frage
  `:475`). Die Zustimmung ist für die Datenflüsse an Dritte (ipv64, Let's Encrypt, GitHub) sinnvoll; für die Lizenz
  besser „zur Kenntnis genommen“, damit kein Vertragsschluss über die AGPL unterstellt wird.
- **Wortwahl „Hersteller“, „Produkt“, „Softwareanbieter“, „Kunde“:** Diese Begriffe stammen aus der Verkaufszeit und
  passen zum Haftungsrecht schlecht, weil „Hersteller“ der Schlüsselbegriff des Produkthaftungsrechts ist. Die
  Ausnahme für freie Software hängt nicht vom Wort ab, sondern von der fehlenden Geschäftstätigkeit; dennoch stützt eine
  einheitliche Sprache („Entwickler“, „Projekt“, „Rechteinhaber“) die Argumentation. Fundstellen unter „Zu beheben“.
- **Pflichten des Betreibers:** `App.tsx:561` verweist auf „Pflichten als Betreiber“ seit 6.1. Die alten
  Nutzungsbedingungen, die diese Pflichten beschrieben, sind durch die AGPL ersetzt; im ausgelieferten Text steht dazu
  nichts mehr. Inhaltlich unschädlich (die Pflichten folgen aus dem Gesetz, vor allem DSGVO), aber der Satz zeigt ins
  Leere. Der Bildschirm erscheint nur nach einer Änderung von `LEGAL_TEXT_VERSION` (`packages/server/src/operator.ts:19`,
  unverändert), daher niedriger Rang.

## 4. Produkthaftung (neues ProdHaftG, Richtlinie (EU) 2024/2853)

- Die Richtlinie gilt nach ihrem Art. 2 Abs. 2 nicht für freie und quelloffene Software, die außerhalb einer
  Geschäftstätigkeit entwickelt oder bereitgestellt wird; nach den Erwägungsgründen liegt eine Geschäftstätigkeit vor,
  wenn Software gegen einen Preis oder gegen personenbezogene Daten bereitgestellt wird, die nicht nur der Sicherheit,
  Kompatibilität oder Interoperabilität dienen. Die deutsche Umsetzung gilt für Produkte, die ab dem 09.12.2026 in
  Verkehr gebracht werden. Wortlaut der Richtlinie und des deutschen Gesetzes für diese Prüfung **nicht** abgerufen.
- **Was für die Ausnahme spricht (geprüft):** kein Preis, keine Lizenzcodes mehr, keine Telemetrie, keine Daten an den
  Rechteinhaber (Abschnitt 5), kein Support- und kein Update-Versprechen, keine Werbung auf der Website
  (`website/datenschutz.html`, „keine Werbung“).
- **Was dagegen sprechen kann:**
  - Die Versionen bis 6.9 wurden mit Testzeit, Plätzen und Preisseite angeboten. Für diese Fassungen gilt, je nach
    Zeitpunkt des Inverkehrbringens, das alte ProdHaftG; ob Software darunter fällt, war umstritten. Für 7.0 zählt der
    Zustand ab Veröffentlichung.
  - Die Website wirbt im Stil eines Produktstarts („Bald verfügbar“, „Beim Start benachrichtigen“, „Der Hersteller hat
    keinen Zugriff“, `website/index.html:56`, `:150`). Kein Preis, also keine Geschäftstätigkeit, aber die Wortwahl
    sollte zum freien Projekt passen.
  - Die Abgrenzung „Geschäftstätigkeit“ ist für Einzelentwickler noch nicht gerichtlich geklärt.
- **Empfehlung:** Ausnahme ist gut begründet, solange kein Geld fließt. Eine private Haftpflichtversicherung deckt
  solche Schäden meist nicht; ob eine Absicherung sinnvoll ist, bleibt Entscheidung des Rechteinhabers.

## 5. Datenschutz (DSGVO)

- **Rollen:** Für Daten auf einem Server ist dessen Betreiber verantwortlich. Das steht richtig in `DATENSCHUTZ.md:7`,
  in der Betreiber-Vorlage (`packages/server/src/legal.ts:55-56`, auch für private Betreiber ohne Namen) und in der
  Einrichtung (`about.tsx:263`, `:292`). Der Rechteinhaber ist Verantwortlicher nur für die Website `backsaide.de`,
  E-Mails an `info@backsaide.de` (Sicherheitsmeldungen, freiwillige Rückmeldungen) und später das GitHub-Projekt
  (Issues, Pull Requests, DCO-Zeilen).
- **Ausgehende Verbindungen des Servers (gesucht nach `fetch`, `http(s).request`, `connect` in `packages/server/src`):**
  - `packages/server/src/update/update.ts:70`: Abfrage `api.github.com/repos/backsAIde/backsAIde/releases/latest`. Nur
    wenn der Admin die Update-Seite öffnet, höchstens einmal am Tag (`packages/server/src/update/control.ts:25-30`),
    abschaltbar mit `BSA_UPDATE_CHECK=off`. Übertragen werden nur die Anfrage selbst und die IP-Adresse an GitHub. In
    `DATENSCHUTZ.md:46` beschrieben. Der Rechteinhaber erhält davon höchstens zusammengefasste Downloadzahlen.
  - `packages/server/src/acme.ts:146`, `:160`, `:197`: Let's Encrypt, nur wenn der Betreiber den direkten Weg wählt; in
    `DATENSCHUTZ.md:47` beschrieben.
  - `packages/server/src/cli.ts:286-330`, `:449`, `packages/server/src/importvault.ts:57`,
    `packages/server/src/ext/cli.ts:40`: Befehle, die der Admin selbst mit einer Zieladresse startet (Umzug, Import,
    Erweiterungen). Kein fester Empfänger.
  - Keine Telemetrie, keine Absturzberichte, keine automatische Update-Abfrage gefunden.
- **Veralteter Absatz:** `DATENSCHUTZ.md:45` beschreibt den Notfallcode „beim Rechteinhaber“, der Name und Server-ID
  notiert. Seit 7.0 erzeugt der Server den Code selbst (Befehl `emergency-code`); alte Codes des Rechteinhabers gelten
  nicht mehr (`packages/ui/src/app/auth.tsx:48`). Der Text behauptet damit einen Datenfluss an den Rechteinhaber, den es
  nicht mehr gibt. Neu fassen.
- **Weitere Kleinigkeiten:** `DATENSCHUTZ.md:44` spricht von „Kunden-Installer“ und zweimal vom „Hersteller“.
  `DATENSCHUTZ.md:53` und `NOTICE:2` veröffentlichen die Wohnanschrift des Rechteinhabers in jedem Paket und in der
  APK; rechtlich nicht nötig (siehe 6), Entscheidung des Rechteinhabers.
- **Website:** `website/datenschutz.html` passt (IONOS mit Auftragsverarbeitung, keine Cookies, E-Mail-Benachrichtigung
  mit Einwilligung und Löschung). Nichts zu ändern.

## 6. Impressum

- **Rechtslage:** § 5 DDG gilt für geschäftsmäßige, in der Regel gegen Entgelt angebotene digitale Dienste. Eine
  Projektseite für kostenlose freie Software ohne Werbung und Spenden fällt eher nicht darunter. Unabhängig davon
  verlangt § 18 Abs. 1 MStV von jedem Anbieter, dessen Angebot nicht ausschließlich persönlichen oder familiären Zwecken
  dient, Name und Anschrift. Eine öffentliche Projektseite ist nicht rein privat. **Eine ladungsfähige Anschrift bleibt
  also nötig**; ein Postfach genügt nicht, eine Impressums- oder c/o-Anschrift ist umstritten. Kommen Werbung oder
  Spenden mit Gegenleistung hinzu, gilt sicher § 5 DDG. Fundstellen aus der Erinnerung, Wortlaut nicht abgerufen.
- **`IMPRESSUM.md`:** Kopfzeile nennt nur § 5 DDG (`:3`); besser „§ 5 DDG, § 18 Abs. 1 MStV“. Der Platzhalter
  „[ENTSCHEIDUNG RECHTEINHABER: Umsatzsteuer- … und Angabe zum Gewerbe]“ (`:13`) steht noch im Text, der in jedem Paket
  und in der APK liegt und offline in der App angezeigt wird (`about.tsx:185-189`). Ohne Geschäftstätigkeit entfällt die
  Angabe; Platzhalter entfernen. `:28` „eigenständiges Produkt … Herstellern“ besser „eigenständiges Projekt“.
- **`website/impressum.html`:** gleiche Kopfzeile (`:21`), TODO-Kommentar zur Umsatzsteuer-ID (`:26`, nur im Quelltext
  sichtbar), Abschnitt „Verbraucherstreitbeilegung“ (`:34-35`). Die Erklärung nach § 36 VSBG ist nur für Unternehmer
  vorgeschrieben; für ein freies Projekt ohne Verträge stellt sie den Rechteinhaber unnötig als Unternehmer dar.
  Streichen. „Verantwortlich für den Inhalt … § 18 Abs. 2 MStV“ ist nur bei journalistisch-redaktionellen Angeboten
  nötig, schadet aber nicht.
- **Betreiber-Vorlage:** `packages/server/src/legal.ts:37-49` unterscheidet richtig zwischen privatem Betrieb (kein
  Impressum, `PRIVATE_IMPRINT`) und öffentlichem Betrieb; der Software-Hinweis (`:39-40`) nennt den Rechteinhaber und
  die fehlende Verbindung zu Dritten. Gut.

## 7. Marke und Name

- **„backsAIde“:** Eine Registerrecherche (DPMA, EUIPO, WIPO) war hier nicht möglich. Ohne eingetragene Marke schützt
  der Name nur als Unternehmenskennzeichen oder Werktitel (§ 5 MarkenG), und das nur, wenn er im Verkehr benutzt wird.
  Die Bitte an Forks (`NOTICE:24-27`, `README.md:63`) ist ohne eingetragene Marke nur eine Bitte.
- **Fremde Marken:** Hinweise „nur beschreibend, keine Verbindung“ stehen in `LIZENZEN.md:69`, `:99` (Obsidian,
  Logseq, Joplin, Notion, Evernote, Google Keep, Bear), `:631` (Raspberry Pi, Claude/Anthropic und weitere),
  `IMPRESSUM.md:28`, `packages/server/src/legal.ts:40`, `installer/nas/ANLEITUNG-NAS.md:149`,
  `website/index.html` (Fußzeile) und `website/impressum.html`. **Lücke:** `README.md:24` nennt Obsidian, Evernote,
  Notion, Joplin und Google Keep, die README hat aber keinen solchen Hinweis; gerade die README ist auf GitHub die
  Startseite. Ein Satz im Abschnitt „Lizenz“ genügt.
- Die Nennung als Import-Quelle („Import aus Obsidian …“) ist eine zulässige Bestimmungsangabe (Art. 14 Abs. 1
  Buchst. c Unionsmarkenverordnung, § 23 MarkenG), solange keine Logos verwendet werden und keine Verbindung behauptet
  wird. Keine Logos gefunden.

## 8. Reste aus der Verkaufszeit

- Gesucht in Code, Installern, Website, README, Rechtstexten und Handbuch nach dem Namen der früheren Rechteinhaberin,
  Lizenzcode, Testzeit, Preise, Plätze, Bestellung und Support-Zusagen.
- **Name der früheren Rechteinhaberin:** im Arbeitsbaum nicht mehr gefunden (außer dem bekannten Fall
  `packages/server/test/fixtures/release-cert.der`, das Signaturzertifikat der APK, siehe „Offen“). **Aber:** Alle
  385 Commits der Git-Historie haben als Autor ihren Vornamen mit privater E-Mail-Adresse, 27 Commits enthalten den
  Namen im Inhalt, 12 weitere Commits tragen ein Konto „Klickway“ mit einer weiteren E-Mail-Adresse. Wird das
  Repository mit Historie veröffentlicht, wird das alles öffentlich (Datenschutz der früheren Rechteinhaberin, alte
  proprietäre Lizenztexte in der Historie).
- **Preise:** `docs/handbuch/tools/shots.mjs:173` nimmt noch das Bild „Preise“ auf (in `docs/versionen/7.0.0.md` schon
  als offen notiert). Wird nicht ausgeliefert.
- **Interne Unterlagen:** 54 Dateien unter `.planning/` und `handoffs/` sind im Repository. Sie enthalten interne
  Planung, alte Adressen (zum Beispiel `.planning/paket-2.3.0-schluesselverlust.md:17`) und frühere Verkaufsüberlegungen.
  Vor der Veröffentlichung prüfen oder ausnehmen.
- Keine Texte gefunden, die Lizenzen, Preise oder Support versprechen. `docs/ANLEITUNG.md:290` erwähnt Testzeit und
  alte Codes nur als Umstiegshinweis von 6.x; in Ordnung.
- `README.md:13` „Funktionen (Stand 6.9)“, Kleinigkeit.

## 9. Cyber Resilience Act (Verordnung (EU) 2024/2847) und spätere Einnahmen

- **Heute:** Freie Software, die nicht im Rahmen einer Geschäftstätigkeit bereitgestellt wird, fällt nicht unter die
  Herstellerpflichten des CRA (Erwägungsgründe zu freier Software; Spenden ohne Gewinnabsicht gelten dort ausdrücklich
  nicht als Geschäftstätigkeit). Meldepflichten gelten ab 11.09.2026, die übrigen Pflichten ab 11.12.2027. Wortlaut für
  diese Prüfung nicht abgerufen.
- **Schon vorhanden und gut:** `SECURITY.md` mit vertraulichem Meldeweg, ohne Fristzusage, nur neueste Version;
  signierte Updates (`packages/server/src/update/update.ts:5-9`); kein Support-Versprechen.
- **Wenn Geld ins Spiel kommt (kurz):**
  - **Spenden:** geringstes Risiko, solange ohne Gegenleistung (keine bevorzugten Fehlerbehebungen, keine Sonderfunktionen
    für Spender). Für den CRA ausdrücklich unschädlich; für die Produkthaftungsrichtlinie nicht ausdrücklich geregelt,
    Risiko gering, aber nicht null. Spenden können steuerlich Einkünfte sein; Steuerberatung.
  - **Werbung** (auf der Website oder in der Software): spricht für Geschäftstätigkeit. Folgen: Produkthaftung und
    CRA-Herstellerpflichten (Risikobewertung, Sicherheitsupdates für die Supportdauer, Meldung aktiv ausgenutzter Lücken
    an ENISA binnen 24 Stunden, CE-Kennzeichnung, technische Dokumentation), Impressum nach § 5 DDG, Werbung in der
    Software zusätzlich Datenschutz (Tracking, Einwilligung nach § 25 TDDDG).
  - **Bezahlte Module (Open Core):** sicher Geschäftstätigkeit. Die Pflichten treffen dann das bezahlte Angebot und
    wahrscheinlich auch den freien Kern, wenn er Teil desselben Angebots ist. Dazu Verbraucherrecht: Widerruf bei
    digitalen Inhalten (§ 356 Abs. 5 BGB), Aktualisierungspflicht und Gewährleistung für digitale Produkte
    (§§ 327 ff. BGB), Preisangaben (PAngV), Umsatzsteuer. Für den freien Kern heute greift die Ausnahme in § 327 Abs. 6
    Nr. 6 BGB (freie Lizenz ohne Preis; aus der Erinnerung). Lizenzrecht: Module, die mit dem AGPL-Kern ein Werk bilden,
    müssen selbst AGPL sein, außer der Rechteinhaber hält alle Rechte am Kern. Ohne CLA (siehe 1) ist das nach dem ersten
    fremden Beitrag nicht mehr der Fall.

## Zu beheben

1. `DATENSCHUTZ.md:45`: Absatz „Notfallcode“ beschreibt den abgeschafften Weg über den Rechteinhaber; auf den Code
   umstellen, den der Server selbst erzeugt (Befehl `emergency-code`), ohne Datenfluss an den Rechteinhaber.
2. `packages/server/src/download.ts:79-115`: Die Seite `/download` gibt die APK weiter, nennt aber keinen Quellcode
   (AGPL § 6). Lizenz und Quellcode-Link (am besten auf die passende Version) ergänzen.
3. `scripts/build-ui.mjs:28` und `packages/server/src/legal.ts:12-13`: Fremdlizenzen erreichen Browser-Nutzer nicht.
   `LIZENZEN.md` in den Server einbetten und als Rechtsseite „Fremdlizenzen“ zeigen (dazu `about.tsx:202-206` und die
   Fußzeilen), oder `legalComments` auf `linked` oder `eof` setzen.
4. `packages/core/src/index.ts:8` mit `packages/ui/src/app/about.tsx:14` und `packages/ui/src/app/App.tsx:511`:
   Quellcode-Link auf den Stand der laufenden Version zeigen lassen (Tag `v<Version>`), sobald das Repository Tags hat.
5. `README.md:61`: Satz ergänzen, dass veränderte Fassungen `SOURCE_URL` auf ihren eigenen Quellcode setzen müssen.
6. `NOTICE` mitliefern: `scripts/build-server.mjs:34`, `scripts/build-nas.mjs:73`,
   `scripts/build-server-installers.mjs:13`, `scripts/build-apk.mjs:57`, `packages/android/app/build.gradle:52`.
7. Kurze Haftungsformeln vereinheitlichen (Leben, Körper, Gesundheit und Produkthaftungsgesetz ergänzen oder nur
   „soweit gesetzlich zulässig“): `installer/windows/BacksAIde-Installer.template.cmd:470-471`,
   `website/index.html:153`, `website/index.html:172`, `SECURITY.md:45`, `README.md:88`.
8. `installer/windows/BacksAIde-Installer.template.cmd:468-469` und die Frage danach (`:475`): Lizenz „zur
   Kenntnis nehmen“ statt „zustimmen“; Zustimmung nur für die Datenflüsse an Dritte.
9. Wortwahl aus der Verkaufszeit („Hersteller“, „Produkt“, „Softwareanbieter“, „Kunde“) durch „Entwickler“,
   „Projekt“, „Rechteinhaber“, „du“ ersetzen: `DATENSCHUTZ.md:44` (dreimal), `installer/windows/BacksAIde-Installer.template.cmd:459`,
   `:462` (dort zusätzlich Grammatik „an der Hersteller“), `:268`, `:531` („Kunde“, nur Kommentare),
   `website/index.html:56`, `:150`, `packages/ui/src/app/about.tsx:143`, `packages/ui/src/app/settings.tsx:59`,
   `packages/server/src/legal.ts:20`, `:61`, `IMPRESSUM.md:28`, `website/impressum.html` (Satz „eigenständiges Produkt“).
10. `IMPRESSUM.md:3` und `website/impressum.html:21`: Rechtsgrundlage „§ 5 DDG, § 18 Abs. 1 MStV“ nennen.
    `IMPRESSUM.md:13` Platzhalter entfernen (wird in jedem Paket und offline in der App gezeigt).
    `website/impressum.html:26` TODO-Kommentar und den Hinweis dazu in `website/VEROEFFENTLICHEN.md:9` anpassen.
11. `website/impressum.html:34-35`: Abschnitt „Verbraucherstreitbeilegung“ streichen.
12. `README.md:24` (oder Abschnitt „Lizenz“ ab `:57`): Hinweis ergänzen, dass Obsidian, Evernote, Notion, Joplin,
    Google Keep und weitere genannte Namen Marken ihrer Inhaber sind und keine Verbindung besteht.
13. `packages/ui/src/app/App.tsx:561`: Verweis auf „Pflichten als Betreiber seit 6.1“ zeigt auf Bedingungen, die es
    nicht mehr gibt; kurz sagen, welche Pflichten gemeint sind (Verantwortung nach DSGVO für weitere Benutzer).
14. Kleinigkeiten: `README.md:13` „Stand 6.9“; `LIZENZEN.md:635` doppelter Satz „Es wird nicht mitgeliefert.“;
    `docs/handbuch/tools/shots.mjs:173` Aufnahme „Preise“ (schon in `docs/versionen/7.0.0.md` notiert).

## Offen für den Rechteinhaber

1. **Öffentliches Repository vor der ersten Auslieferung.** Ohne `github.com/backsAIde/backsAIde` zeigen alle
   Quellcode-Hinweise ins Leere, und Betreiber können ihre Pflicht nach AGPL § 6 (APK über `/download`) nicht erfüllen.
   Mit jeder Version ein Tag und am besten das Quellarchiv als Release-Datei.
2. **Git-Historie.** Veröffentlichen mit frischer Historie (ein Start-Commit 7.0.0) oder mit Einwilligung der früheren
   Rechteinhaberin und nach Umschreiben der Autorenangaben. Dabei `.planning/` und `handoffs/` prüfen oder weglassen.
3. **Rechtekette schriftlich festhalten.** Eine kurze schriftliche Vereinbarung, dass die frühere Rechteinhaberin dem
   Rechteinhaber die ausschließlichen Nutzungsrechte am bisherigen Code eingeräumt hat (§§ 31, 34 UrhG) und mit der
   Freigabe unter der AGPL einverstanden ist. Ohne sie ist die AGPL-Freigabe angreifbar. Gilt auch für das Konto
   „Klickway“.
4. **APK-Signaturzertifikat.** `packages/server/test/fixtures/release-cert.der` und das echte Signaturzertifikat der
   App tragen noch den alten Namen. Ein neues Zertifikat bedeutet: Updates über die alte App sind nicht möglich,
   Nutzer müssen die App einmal neu installieren (Offline-Kopie geht dabei verloren). Entscheiden, ob und wann.
   Ebenso klären, wer den privaten Schlüssel für die Server-Updates
   (`installer/pi/modules/backsaide2/files/update-public-key.pem`) hält.
5. **Anwaltliche Prüfung.** Vor allem: Haftungsformeln, Abgrenzung „Geschäftstätigkeit“ nach neuem ProdHaftG und CRA,
   Impressumspflicht der Projektseite. Kostet Geld, gehört aber zur Absicherung, wenn möglichst geringe Haftung das Ziel
   ist.
6. **Markenrecherche.** „backsAIde“ in DPMAregister, TMview (EUIPO) und WIPO Global Brand Database prüfen lassen, vor
   allem in Klasse 9 und 42. Eintragung beim DPMA ab etwa 290 Euro für bis zu drei Klassen (Gebühr aus der Erinnerung,
   vorher prüfen). Ohne Eintragung ist die Bitte an Forks nicht durchsetzbar.
7. **Anschrift.** Für die Website bleibt eine ladungsfähige Anschrift nötig (§ 18 Abs. 1 MStV). Ob die Wohnanschrift
   zusätzlich in `NOTICE`, `DATENSCHUTZ.md:53` und jedem Paket stehen soll, ist eine freie Entscheidung; dort genügt die
   E-Mail-Adresse.
8. **Spenden oder Werbung oder bezahlte Module.** Reihenfolge nach Risiko: keine Einnahmen (heute) < Spenden ohne
   Gegenleistung < Werbung < bezahlte Module. Ab Werbung ist die Ausnahme vom Produkthaftungsrecht und vom CRA
   voraussichtlich weg. Vor bezahlten Modulen: CLA für Beiträge einführen, solange es noch keine fremden Beiträge gibt.

## Keine Rechtsberatung

Dieser Prüfbericht ist eine sorgfältige technische und rechtliche Einordnung anhand der Dateien im Repository. Er ist
keine Rechtsberatung und ersetzt nicht die Prüfung durch eine Anwältin oder einen Anwalt. Gesetzestexte, Fundstellen
und Gebühren wurden für diesen Bericht nicht neu abgerufen; wo der Bericht sich auf Erinnerung stützt, ist das
vermerkt. Die Lizenzprüfung der Fremdbausteine beruht auf den Angaben in `package-lock.json` und `LIZENZEN.md`, nicht
auf einer eigenen Prüfung jeder Lizenzdatei.
