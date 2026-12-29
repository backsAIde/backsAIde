# Rechtsprüfung 9.2.1 (29.12.2026)

**Ergebnis: grün.** Fehlerbehebung ohne neue Funktion. Grundlage: `docs/versionen/9.2.0.md` (Abschnitt Recht) und die
Prüfungen zu 9.1.x. Am selben Tag am Endstand ein zweites Mal geprüft; dabei Punkte 6 bis 8 am Originaltext neu
begründet. Keine anwaltliche Prüfung.

## Was ist gegenüber 9.2.0 neu?

Festgestellt am Unterschied der Dateien, nicht vermutet:

- Programm: je eine Bedingung in `packages/server/src/cli.ts` und `packages/server/src/api/rest/hilfe.ts`, ein Abstand in
  der Oberfläche, dazu Tests und Versionstexte.
- Rechner-Agent: Installer mit NSIS statt Inno Setup; im Paket liegt nur noch der Agent selbst statt des ganzen
  Serverprogramms. Keine neuen Bausteine, Netzziele oder Daten.
- Fremdbausteine: `mailparser`, `domutils`, `dompurify` und ihre Unterbausteine aktualisiert, `html-to-text` und sechs
  weitere weggefallen, Node.js 24.24.0 im Rechner-Agenten. Keine neue Lizenzart. `LIZENZEN.md` mit dem Inhalt des
  Serverprogramms abgeglichen.
- Netzziele, Daten, Rechtstexte: unverändert. `LEGAL_TEXT_VERSION` bleibt, niemand muss neu bestätigen.

## Pflicht-Checkliste

1. **Name, Marke:** unverändert.
2. **Fremdcode, Daten:** keiner übernommen.
3. **Fremdbausteine, Lizenzen:** Im Installer des Rechner-Agenten steckt jetzt NSIS statt Inno Setup: zlib/libpng-Lizenz, das
   LZMA-Modul unter CPL 1.0 mit ausdrücklicher Ausnahme fürs Verbinden. Kein Copyleft für backsAIde, in `LIZENZEN.md`
   genannt (an `COPYING` geprüft). Aktualisierte Bausteine siehe oben; alle MIT,
   MIT-0, BSD oder Apache-2.0 (bei Auswahl), mit der AGPL vereinbar.
4. **Lizenztext:** unverändert, AGPL-3.0-or-later. § 327 Abs. 6 Nr. 6 BGB nimmt freie Software ohne Preis unter der
   dort genannten Bedingung vom Verbraucherrecht für digitale Produkte aus (Text am 29.12.2026 geprüft).
5. **KI-erzeugter Code:** Änderung zu klein für eigenen Schutz, keine Folge.
6. **Datenschutz:** Der gesperrte Server liefert nur eingebaute Dateien aus, die jeder im Quelltext lesen kann. Keine
   Notizen, Namen oder hochgeladenen Dateien (Test). Die Korrektur dient der Verfügbarkeit nach Art. 32 Abs. 1 lit. b
   und c DSGVO. Verloren ging nichts, fremden Zugriff gab es durch den Fehler nicht. **Für Betreiber:** Auch ein
   vorübergehender Ausfall kann eine Datenschutzverletzung sein. Dann gehört er in die eigene Dokumentation (Art. 33
   Abs. 5 DSGVO); eine Meldung an die Behörde entfällt, wenn wahrscheinlich kein Risiko für die Betroffenen besteht
   (Leitlinien 9/2022 des Europäischen Datenschutzausschusses, Rn. 20 bis 22, am Text geprüft).
7. **Produkthaftung:** Das neue Produkthaftungsgesetz (BGBl. 2026 I Nr. 321) gilt für Produkte, die ab dem 09.12.2026 in
   Verkehr kommen (§ 23), also dem Zeitpunkt nach auch für 9.2.1. § 2 Abs. 1 Nr. 3 nimmt freie und quelloffene Software
   aus, die außerhalb einer Geschäftstätigkeit entwickelt oder bereitgestellt wird. backsAIde ist frei (AGPL) und
   kostenlos, ohne Verkauf, Werbung oder bezahlte Dienste. Damit fällt es nach heutigem Stand nicht darunter. Kostenlos
   allein genügt nicht: Kommt ein geschäftlicher Rahmen dazu, neu prüfen. Dann zählen auch zerstörte private Daten als
   Schaden (§ 1 Abs. 1 Nr. 3). Text am 29.12.2026 bei gesetze-im-internet.de geprüft.
8. **Cyber Resilience Act (VO (EU) 2024/2847):** Art. 14 verlangt vom Hersteller Meldungen bei aktiv ausgenutzten
   Schwachstellen und schwerwiegenden Sicherheitsvorfällen. Ein Vorfall kann nach Abs. 5 auch ohne Angreifer
   schwerwiegend sein, wenn er die Verfügbarkeit wichtiger Daten beeinträchtigt. Entscheidend ist deshalb Erwägungsgrund
   18: Freie Software, die ihr Hersteller nicht zu Geld macht, gilt nicht als Geschäftstätigkeit. Daraus folgt: keine
   Meldung. Eine ausgenutzte Schwachstelle ist nicht bekannt; bekannte Schwachstellen
   in Bausteinen sind mit dieser Version behoben. Bei künftigen Einnahmen neu prüfen.
9. **Marken Dritter:** keine neuen Nennungen.
10. **Barrierefreiheit:** nur ein Abstand geändert, keine Bedienung.
11. **KI-Verordnung:** keine KI-Funktion berührt.
12. **Vertrieb:** kostenlos über GitHub, unverändert.
13. **Angaben im Produkt:** Die Versionstexte nennen Fehler, betroffene Version und Umgehung offen. Keine Werbeaussage,
    kein Vergleich mit Mitbewerbern.

## Offen

- Rechtstexte bleiben Entwürfe, wie bisher.
- `SECURITY.md` nennt im deutschen und im englischen Teil verschiedene Meldeadressen. Kein Rechtsfehler, bei Gelegenheit
  angleichen.
- Art. 14 des Cyber Resilience Act wurde über eine nichtamtliche Wiedergabe gelesen, weil eur-lex.europa.eu leere Seiten
  lieferte.
