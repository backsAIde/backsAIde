# Rechtsprüfung backsAIde 6.5 (Arbeitsbereich, Graph und Darstellung)

Stand: 18.11.2026. Prüfung nach deutschem und EU-Recht, wie im Fahrplan für 6.5 vorgesehen („Rechtsprüfung: Lizenzen von
Mathe-, Mermaid- und PDF-Bibliothek“), erweitert um die Graph-Darstellung, die Schriften und die neuen Daten auf dem
Server. Das ist eine sorgfältige technische Einordnung, keine Rechtsberatung. Grundlagen: `LIZENZEN.md`, `LICENSE.txt`,
`DATENSCHUTZ.md`, `docs/versionen/6.5.0.md`.

## 1. Neue Bibliotheken und ihre Lizenzen

| Bibliothek | Version | Lizenz | Wofür | ausgeliefert in |
|---|---|---|---|---|
| KaTeX | 0.16.47 | MIT | Mathe (`$…$`, `$$…$$`) | Server-Datei und App (Oberfläche, eigener nachgeladener Teil) |
| KaTeX-Schriften (20 Dateien woff2) | 0.16.47 | SIL Open Font License 1.1 | Satz der Formeln | Server-Datei und App (`/fonts/…`) |
| Mermaid | 11.17.2 | MIT | Diagramme (Codeblock `mermaid`) | Server-Datei und App (nachgeladen) |
| pdf.js (`pdfjs-dist`) | 6.5.438 | Apache-2.0 | PDF-Betrachter, PDF-Einbettungen | Server-Datei und App (nachgeladen, Worker `pdf.worker.js`) |
| Graph-Darstellung | eigener Code | Lizenz von backsAIde | Graph-Ansicht (WebGL, Kräfte) | – |

Mermaid zieht 110 weitere Pakete nach (vollständige Liste mit Lizenz und Rechteinhaber in `LIZENZEN.md`). Gezählt über
den ganzen Abhängigkeitsbaum der drei Bibliotheken (113 Pakete, Skript über alle `package.json` und Lizenzdateien):
69 MIT, 33 ISC, 6 BSD-3-Clause, 2 Apache-2.0 (pdf.js, `@chevrotain/types`), 1 Unlicense (`robust-predicates`),
1 „MPL-2.0 OR Apache-2.0“ (DOMPurify), 1 ohne Lizenzfeld in `package.json` (`khroma`, die Lizenzdatei im Paket ist MIT).
Die 32 Pakete `@types/*` sind reine Typbeschreibungen; sie kommen nicht in die ausgelieferten Dateien.

**Ergebnis:** keine GPL, AGPL, LGPL, SSPL oder EPL im Baum. Bewusst nicht genommen: Mermaid 12.x, weil es `elkjs` (EPL-2.0,
schwache Copyleft-Lizenz) als feste Abhängigkeit mitbringt; 11.17.2 hat sie nicht.

## 2. Pflichten aus den Lizenzen und wie sie erfüllt sind

- **MIT, ISC, BSD-3-Clause:** Hinweis auf das Urheberrecht und den Lizenztext mitliefern. `LIZENZEN.md` (in der
  Server-Datei, im Paket und seit 6.3 in den Assets der App) enthält die Texte je Lizenzart und die Rechteinhaber je Paket.
  BSD-3-Clause verbietet zusätzlich Werbung mit den Namen der Urheber ohne Erlaubnis: backsAIde wirbt nicht mit d3 oder
  Mike Bostock.
- **Apache-2.0 (pdf.js, chevrotain-Typen):** Lizenztext mitliefern (steht bereits in `LIZENZEN.md`), Änderungen kenntlich
  machen: pdf.js wird unverändert genommen (Bibliothek und Worker als gebündelte, verkleinerte Dateien). pdf.js hat keine
  NOTICE-Datei. Die Textebene-Regeln der Datei `pdf_viewer.css` werden ausgeschnitten und unverändert übernommen (im
  Stylesheet mit Herkunft gekennzeichnet).
- **DOMPurify, „MPL-2.0 OR Apache-2.0“:** backsAIde wählt Apache-2.0. Damit entfällt die Pflicht der MPL, den Quelltext
  der Datei bereitzustellen.
- **Unlicense (`robust-predicates`):** gemeinfrei gewidmet, keine Pflichten.
- **es-toolkit:** NOTICE-Datei (Teile aus Lodash, MIT) wird in `LIZENZEN.md` wiedergegeben.
- **SIL OFL 1.1 (KaTeX-Schriften):** Die Schriften dürfen mit Software gebündelt und weitergegeben werden, solange
  Urheberrechtsvermerk und Lizenz beiliegen, sie nicht allein verkauft werden und abgewandelte Fassungen nicht die
  reservierten Namen tragen. Erfüllt: unveränderte woff2-Dateien, Vermerk und vollständiger OFL-Text in `LIZENZEN.md`,
  kein Einzelverkauf (die Schriften sind Teil der Oberfläche).
- **Keine fremden Schriften oder Karten aus dem Netz:** KaTeX-Schriften kommen vom eigenen Server; pdf.js bekommt keine
  CMaps und keine Standardschriften (PDF-Dateien ohne eingebettete Schrift werden mit einer Ersatzschrift gezeigt). Damit
  gehen keine Anfragen an Dritte (kein Google-Fonts-Problem im Sinne von LG München I, 3 O 17493/20).

## 3. Daten (DSGVO)

- **Neu auf dem Server je Person und Tresor:** Anordnung der Oberfläche (Tabs, Teilungen, Seitenleisten,
  Graph-Einstellungen), Lesezeichen, gespeicherte Arbeitsbereiche, Startseite, zuletzt geöffnete Notizen (höchstens 50)
  und CSS-Snippets. Verschlüsselt mit dem Hauptschlüssel wie die Einstellungen, an Person und Tresor gebunden, Notizen nur
  als Kennung. Zweck: dieselbe Arbeitsumgebung auf allen Geräten (Art. 6 Abs. 1 Buchst. b, sonst f; rein privat außerhalb
  der DSGVO). Nichts davon im Browser-Speicher (Playwright-Test). Löschen: mit dem Tresor, mit der Person; einzelne Teile
  löscht die Person in der Oberfläche selbst.
- **Zuletzt geöffnet** ist eine Nutzungsspur. Sie bleibt beim Server der Person und ist nur ihr selbst sichtbar; ein
  Admin könnte sie mit dem Hauptschlüssel aus einer Kopie des Datenordners lesen (wie die Einstellungen). Hinweis in
  `DATENSCHUTZ.md` ergänzt.
- **Rettungskopien (Gegenkontrolle 6.4c, F6):** nur noch, wenn die Person selbst Ungesendetes hat, und gekennzeichnet.
  Sie können Text anderer Personen enthalten, den die Person bis dahin lesen durfte; das steht in `DATENSCHUTZ.md`.
- **Keine Übermittlung an Dritte:** Graph, Mathe, Diagramme, PDF und Druck laufen vollständig im Browser bzw. in der App;
  die CSP lässt nur Verbindungen zum eigenen Server zu (Test mit einem fremden Lauscher: keine Anfrage).

## 4. Sonstiges

- **PDF-Export:** nutzt den Druckdialog des Browsers bzw. den Druckdienst von Android. Keine neue Lizenz- oder
  Datenfrage; das PDF entsteht auf dem Gerät der Person.
- **Obsidian-Nachbau:** Funktionen und Bezeichnungen wurden nach der öffentlichen Hilfe von Obsidian nachgebaut, eigener
  Code, keine Übernahme von Obsidian-Code oder -Grafiken. Namen der Community-Plugins (Recent Files, Homepage, Tag
  Wrangler) werden nur beschreibend genannt. **Prüfpunkt Fachperson** (wie schon für 6.1 vermerkt): Markenrechtliche
  Beschreibung „wie Obsidian“ in Werbetexten.

## 5. Ergebnis

Keine Bedenken gegen die Auslieferung von 6.5 aus Sicht der Lizenzen. `LIZENZEN.md` ist ergänzt und liegt weiter in der
Server-Datei, im Paket und in den Assets der App.
