# Rechtsprüfung backsAIde 6.0 (Mehrbenutzer)

> Hinweis: Rechteinhaber seit 19.11.2026 ist Timo Kaepplinger. Name und Bezeichnungen in diesem älteren Dokument wurden entsprechend angepasst.

Stand: 18.11.2026. Prüfung nach deutschem und EU-Recht für die Änderungen in 6.0: weitere Benutzer, geteilte Tresore,
Rechte, Index, Löschen von Anhängen, Lizenztext. Das ist eine sorgfältige technische Einordnung, keine
Rechtsberatung. Vor einer Veröffentlichung von 6.x (erst mit 6.3 geplant) sollten die markierten Punkte von einer
Fachperson bestätigt werden.

## 1. Welche personenbezogenen Daten neu dazukommen

| Daten | Wo | Zweck |
|---|---|---|
| Anzeigename, Rolle (Admin/Mitglied), Zeitpunkt der Anlage | `directory.bin` (verschlüsselt) | Benutzerverwaltung |
| Tresore je Person, Rolle darin, Ausnahmen für Ordner und Notizen | `directory.bin` | Rechte durchsetzen |
| Geräte je Person (Name, Art, erste und letzte Nutzung, Lizenzplatz) | `directory.bin`, `license.bin` | Anmeldung, Lizenzzählung |
| Zwei-Faktor je Person (TOTP-Geheimnis, Prüfwerte der Notfall-Codes und der Geräte-Geheimnisse) | `mfa/<id>.bin` | Sicherheit (Art. 32 DSGVO) |
| Einstellungen je Person | `settings/<id>.bin` | Bedienung |
| Inhalte, die eine Person in geteilten Tresoren schreibt, samt Versionen | `vaults/<id>/notes/` | der Dienst selbst |
| Metadaten-Index (Links, Tags, Eigenschaften, Aufgaben) | `vaults/<id>/index.bin` | Suche, Rückverweise |

Nicht neu, aber jetzt für mehrere Personen: Fehlversuchszähler (pseudonymisierte Adresse), Browser-Sitzungen
(nur im Arbeitsspeicher). Es gibt weiterhin keine Telemetrie und keine Übermittlung an den Rechteinhaber.

Präsenz (wer gerade welche Notiz offen hat) kommt erst mit 6.2 und wird dann gesondert geprüft (Fahrplan 6.2).

## 2. Rollen nach der DSGVO

- **Betreiber des Servers = Verantwortlicher** (Art. 4 Nr. 7 DSGVO) für die Daten aller Benutzer seines Servers, weil
  er über Zweck und Mittel entscheidet (er lädt ein, vergibt Rechte, löscht). Das gilt, sobald die Nutzung nicht mehr
  ausschließlich persönlich oder familiär ist (Art. 2 Abs. 2 Buchst. c DSGVO, „Haushaltsausnahme“). Familie im eigenen
  Haushalt: in der Regel ausgenommen. Verein, Firma, Praxis, Kunden: nicht ausgenommen.
- **Rechteinhaber (Timo Kaepplinger) = weder Verantwortlicher noch Auftragsverarbeiter**, solange er keinen
  Zugriff auf Server und Daten hat und keine Daten erhält (keine Telemetrie, keine Fernwartung). Er liefert Software,
  das ist keine Auftragsverarbeitung. Ändert sich das (Fernwartung, gehosteter Betrieb durch ihn), wird ein Vertrag
  nach Art. 28 DSGVO nötig. **Prüfpunkt vor 6.3:** Notfallcodes. Der Rechteinhaber prüft dafür die Kundentabelle
  (Name, Server-ID); das ist seine eigene Verarbeitung als Verantwortlicher gegenüber dem Käufer, nicht für die
  Benutzer des Servers.
- **Hoster**, bei dem ein Betreiber den Server laufen lässt: Auftragsverarbeiter des Betreibers (Art. 28 DSGVO). Der
  Betreiber braucht mit ihm einen Vertrag; im Datenschutzhinweis steht bereits, dass ein Hoster bei entsperrtem Server
  technisch mitlesen kann.
- **Admins, die nicht Betreiber sind** (weitere Admins auf demselben Server): handeln für den Betreiber, keine eigene
  Rolle nach der DSGVO; der Betreiber sollte sie zur Vertraulichkeit verpflichten.
- **Claude (Anthropic)**: Wer einem Benutzer erlaubt, Claude zu verbinden, lässt Inhalte, die Claude liest, an
  Anthropic fließen. Entscheidet die Person selbst für ihre eigenen Daten, ist das ihre Sache; liest Claude dabei
  Notizen anderer Personen in einem geteilten Tresor, ist das eine Übermittlung, für die der Betreiber eine Grundlage
  braucht. Die Claude-Regeln je Tresor und Ordner (Standard: lesen und anhängen) helfen, das zu begrenzen.
  **Empfehlung:** In geteilten Tresoren Claude standardmäßig auf `none` setzen, bis alle Mitglieder zugestimmt haben
  (Oberfläche 6.1). In 6.0 ist der Standard `append` für alle Tresore, die der Benutzer sieht.

## 3. Pflichten des Betreibers und was die Software dafür bietet

| Pflicht | Software 6.0 |
|---|---|
| Information der Benutzer (Art. 13 DSGVO) | Datenschutzseite des Servers (`/legal/datenschutz`) um Mehrbenutzer ergänzt: Kontodaten, Rollen, Sichtbarkeit für Mitglieder, Löschung. Name und Kontakt des Betreibers stehen dort aus der Einrichtung. |
| Rechtsgrundlage | Nutzungsverhältnis (Art. 6 Abs. 1 Buchst. b), Sicherheit (Buchst. f, Art. 32). Kein Tracking, keine Einwilligung nötig für technisch notwendige Cookies (§ 25 Abs. 2 Nr. 2 TDDDG). |
| Sicherheit der Verarbeitung (Art. 32) | Verschlüsselung im Ruhezustand, eigener Schlüssel je Tresor, Zwei-Faktor Pflicht für weitere Benutzer, Gerätefreigabe an ein Geräte-Geheimnis gebunden, Entsperren nach Neustart nur durch Admins, Rechte an einer Stelle mit Matrixtests. Grenze (ehrlich): Rechte zwischen Benutzern setzt die Software durch; wer den Server vollständig kontrolliert, kann alles lesen. |
| Auskunft (Art. 15) | Die Person sieht ihre Tresore, Geräte und Rollen (`GET /v3/me`, `/v3/devices`). Einen Export „alle Daten einer Person über alle Tresore“ gibt es noch nicht; Export je Tresor (`/v3/vaults/<id>/export`). **Lücke:** Auskunft über Kontodaten als Datei fehlt (Kandidat 6.1). |
| Berichtigung (Art. 16) | Admin ändert den Anzeigenamen (`PATCH /v3/users/<id>`). |
| Löschung (Art. 17) | Benutzer löschen entfernt Geräte (Schlüssel, Lizenzplätze, Sitzungen), persönlichen Tresor mit allen Notizen und Versionen, die nur dort genutzten Anhänge, Rechte, Zwei-Faktor-Daten und Einstellungen (Test vorhanden). Einzelne Notizen lassen sich samt Versionen endgültig löschen (`DELETE /v3/vaults/<v>/trash?path=`). **Neu und damit die offene Lücke aus 5.x geschlossen:** Anhänge lassen sich aus einem Tresor entfernen und werden gelöscht, sobald kein Tresor sie mehr nutzt; Aufräumen verwaister Anhänge mit Probelauf. Bleibt: Beiträge einer gelöschten Person in geteilten Tresoren bleiben dort (gehören zum gemeinsamen Inhalt; auf Verlangen muss der Betreiber sie gezielt löschen). Sicherungsdateien enthalten gelöschte Daten, bis sie rotieren oder gelöscht werden; das steht im Datenschutzhinweis. |
| Datenübertragbarkeit (Art. 20) | Export je Tresor als normaler Obsidian-Ordner (Markdown plus Anhänge). |
| Verzeichnis der Verarbeitungstätigkeiten (Art. 30) | Sache des Betreibers; die Tabelle in Abschnitt 1 kann er übernehmen. |
| Meldung von Datenpannen (Art. 33/34) | Sache des Betreibers. Die Software hilft mit „Schlüssel widerrufen beendet alle Sitzungen“ und dem Hinweis bei Benutzung eines Reserveschlüssels. |

## 4. Lizenztext und Bedingungen

- `LICENSE.txt`, Abschnitt 3 d ergänzt: Gezählt wird je Gerät für den ganzen Server, nicht je Person; weitere Benutzer
  kosten nichts, ihre Geräte belegen Plätze wie die des Betreibers. Die Bedingungen ändern sich in der Wirkung nicht
  (5 freie Plätze, Codes mit Server-ID, Browser frei, alte Lizenzen ohne Sitzzahl bleiben unbegrenzt). Bereits
  eingelöste Codes gelten weiter, die Server-ID bleibt beim Umstieg gleich (Test mit echten 5.6.2-Daten).
- Der Lizenznehmer ist weiterhin der Betreiber. Weitere Benutzer schließen keinen eigenen Vertrag mit dem
  Rechteinhaber. **Prüfpunkt vor 6.3:** In den Bedingungen klarstellen, dass der Betreiber dafür sorgt, dass seine
  Benutzer die Nutzungsregeln einhalten, und dass der Rechteinhaber gegenüber diesen Benutzern nicht haftet
  (Haftungsabschnitt der Bedingungen entsprechend erweitern).
- Die eingebetteten Bedingungen (`legal-text.generated.ts`) entstehen beim UI-Bau aus `LICENSE.txt`; der Textstand
  der Betreiber-Bestätigung (`LEGAL_TEXT_VERSION` in `operator.ts`) wurde in 6.0 nicht erhöht, weil 6.0 nicht
  ausgeliefert wird. **Vor 6.3 erhöhen**, damit Betreiber die neue Fassung bestätigen.

## 5. Sonstiges

- **Homematic und WireGuard** sind aus dem backsAIde-Repo in das Kistengeist-Grundsystem gewandert. An Lizenz (debmatic
  ist GPL-Drittsoftware, wird aus dem Repo des Autors installiert, nicht mitgeliefert) und Haftungshinweisen ändert
  sich nichts; die Hinweistexte der Module sind unverändert.
- **Neue Abhängigkeiten:** keine. `@backsaide/core` ist eigener Code.
- **Testdaten:** Die Fixture unter `packages/server/test/fixtures/v5.6.2/` enthält erfundene Angaben (Erika Muster,
  example.org) und einen nur für Tests erzeugten Schlüssel, keine echten Personendaten.

## 6. Ergebnis

Keine rechtlichen Hindernisse für 6.0 als interner Zwischenstand. Vor der ersten Auslieferung (6.3) offen:
Standard für Claude in geteilten Tresoren (Empfehlung `none`), Auskunftsdatei je Person, Haftungs- und
Pflichtenklausel für weitere Benutzer in den Bedingungen, `LEGAL_TEXT_VERSION` erhöhen, fachliche Gegenprüfung.
