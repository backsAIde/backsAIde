# Rechtsprüfung backsAIde 6.2 (gemeinsames Schreiben in Echtzeit, Gegenkontrolle 6.1)

Stand: 18.11.2026. Kurze Prüfung nach deutschem und EU-Recht, wie im Fahrplan für 6.2 vorgesehen („Rechtsprüfung: ja,
kurz“). Das ist eine sorgfältige technische Einordnung, keine Rechtsberatung. 6.2 wird nicht ausgeliefert; die
markierten Punkte sollte vor der ersten Auslieferung von 6.x (6.3) eine Fachperson bestätigen. Grundlage:
`docs/RECHTSPRUEFUNG-6.1.md`, Fahrplan `.planning/neuansatz/04-fahrplan.md` (Paket 6.2), Gegenkontrolle
`.planning/neuansatz/09-gegenkontrolle-6.1.md`.

## 1. Anwesenheit (Präsenz) ist ein personenbezogenes Datum

- **Was:** Wer eine Notiz im Browser offen hat, wird den anderen gezeigt, die dieselbe Notiz gerade offen haben:
  Anzeigename, eine Farbe, Stelle des Cursors oder der Markierung. Daraus lässt sich ablesen, wer wann woran arbeitet.
  Das ist ein personenbezogenes Datum (Art. 4 Nr. 1 DSGVO) gegenüber den anderen Mitgliedern.
- **Rechtsgrundlage:** Bereitstellung der gemeinsamen Bearbeitung, die die Mitglieder eines geteilten Tresors nutzen
  (Art. 6 Abs. 1 Buchst. b DSGVO, soweit ein Nutzungsverhältnis mit dem Betreiber besteht, sonst Buchst. f:
  berechtigtes Interesse, Doppelarbeit und Überschreiben zu vermeiden). Rein private oder familiäre Nutzung fällt nicht
  unter die DSGVO (Art. 2 Abs. 2 Buchst. c).
- **Datenminimierung (Art. 5 Abs. 1 Buchst. c, Art. 25):** Nur Name (aus dem Konto, vom Server gesetzt, nicht frei
  wählbar), eine aus der Benutzer-Kennung abgeleitete Farbe und die Cursorstelle. Keine Zeitstempel, kein Verlauf, keine
  Geräte- oder Ortsangaben. Nur wer die Notiz lesen darf, kann sich verbinden (verborgene Notizen sind nicht erreichbar).
- **Speicherbegrenzung (Art. 5 Abs. 1 Buchst. e):** Die Anwesenheit liegt nur im Arbeitsspeicher des Servers, solange
  die Verbindung besteht, und wird nie geschrieben (Test `collab.test.ts`: der entschlüsselte gespeicherte Stand enthält
  weder Namen noch Benutzer-Kennung). Beim Schließen sofort weg, bei abgerissener Verbindung nach spätestens etwa einer
  Minute (Ping alle 30 Sekunden, Ablauf der Anwesenheit nach 30 Sekunden).
- **Transparenz (Art. 13):** `DATENSCHUTZ.md` (Abschnitt „Gemeinsam schreiben“) und die Datenschutzseite des Servers
  (`legal.ts`, Absatz „Gemeinsam schreiben“) nennen es. Die Statusleiste der Notiz zeigt sichtbar, wer gerade mit in der
  Notiz ist, und dass die Verbindung live ist.
- **Widerspruch:** Eine Abschaltung der Anwesenheit je Person gibt es in 6.2 nicht (die gemeinsame Bearbeitung braucht
  die Cursorstellen, damit Änderungen nachvollziehbar bleiben). **Prüfpunkt Fachperson:** Ob für geteilte Tresore mit
  Beschäftigten (Art. 88 DSGVO, § 26 BDSG) eine Abschaltmöglichkeit oder eine Betriebsvereinbarung nötig ist; das ist
  Sache des Betreibers als Verantwortlichem, ein Hinweis in der Anleitung für Betreiber ist für 6.3 vorgesehen.

## 2. Gespeicherter Bearbeitungsstand (Yjs)

- Je Notiz ein Schnappschuss und ein Protokoll gebündelter Änderungen, verschlüsselt mit dem Schlüssel des Tresors
  (AES-256-GCM), Dateiname ein HMAC der Notiz-Kennung. Inhalt: der Text und technische Kennungen der Bearbeitung (Zahlen
  je Browser-Sitzung), **keine Namen**. Zuordnung einer Kennung zu einer Person ist für den Server nicht vorgesehen und
  wird nicht gespeichert.
- Löschen (Art. 17): Endgültiges Löschen einer Notiz (Papierkorb leeren) löscht auch diesen Stand, auch bei Notizen im
  Papierkorb (in 6.0 und 6.1 blieb er bei Notizen im Papierkorb liegen; behoben, Test `collab.test.ts`). Löschen eines
  Tresors löscht den Ordner; offene Verbindungen werden vorher ohne Schreiben geschlossen. Beim Schlüsselwechsel eines
  Tresors (jemand verlässt ihn) wird der alte Stand gelöscht; gerade offene Notizen schreiben ihren Stand mit dem neuen
  Schlüssel neu, die übrigen bilden ihn beim nächsten Öffnen aus dem Text.
- Versionen: wie bisher höchstens 50 je Notiz; neu entstehen sie bei Schreibpausen statt bei jedem Speichern. Keine
  neue Datenart.

## 3. Änderungen aus der Gegenkontrolle 6.1 mit Datenbezug

| Punkt | Bewertung |
|---|---|
| IR-1 Anhänge nur mit Recht am Ordner des Hochladens und an jeder Notiz, die sie nutzt | Stärkt Vertraulichkeit (Art. 32). Neu gespeichert wird je Anhang und Tresor der Ordner des Hochladens (verschlüsselt im Verzeichnis); kein Personenbezug. |
| IR-3 Ausnahmen nur für Mitglieder, beim Entfernen gelöscht | Entspricht der Erwartung der Betroffenen („entfernt heißt kein Zugriff“), Datenminimierung. |
| IR-5 Herkunftsprüfung für Browser-Anfragen | Sicherheitsmaßnahme (Art. 32), keine neuen Daten. |
| IR-6 v2 nennt keine Änderungszähler verborgener Notizen | Vertraulichkeit gegenüber eingeschränkten Claude-Verbindungen. |
| IR-7 Alte Schlüssel von Mitgliedern werden nach 30 Tagen ohne Nutzung gesperrt | Sicherheitsmaßnahme; gespeichert wird je altem Schlüssel der Zeitpunkt, an dem 6.2 ihn zuerst sah (in `keys.json`, ohne Personenbezug außer über das Gerät). Die Verwaltung zeigt das Datum vorher. Betroffene verlieren den Zugang des Geräts und koppeln neu; die Daten bleiben. |
| IR-8 Claude-Verbindungen bekommen keine Mitgliederliste | Datenminimierung gegenüber dem KI-Anbieter (keine Namen an Anthropic ohne Anlass). |
| IR-8 Admins lesen die Claude-Regeln aller Personen | Bewusst so (Entscheidung Auftraggeber): Admins verwalten die Rechte auf dem Server. In `DATENSCHUTZ.md` genannt. Ändern kann sie nur die Person selbst. |

## 4. Lizenzen der neuen Bibliotheken

yjs 13.6.33, y-protocols 1.0.7, lib0 0.2.120, isomorphic.js 0.2.5, y-codemirror.next 0.3.6, ws 8.23.0: alle MIT,
geprüft an den mitgelieferten LICENSE-Dateien (`LIZENZEN.md`, Abschnitt „Yjs und ws“, mit Lizenztext). Keine GPL, keine
Copyleft-Pflichten. Der Server-Bündel behält die Lizenzkommentare (`legalComments: 'inline'`), `LIZENZEN.md` liegt jedem
Paket bei. Kein Code aus anderen Projekten übernommen; der Abgleich (Provider) ist selbst geschrieben nach dem Muster
des eigenen Prototyps.

## 5. Lizenzmodell, Preise

Unverändert. Live-Verbindungen zählen über das bestehende Gerät (Schlüssel oder Browser-Platz der Person); ohne Platz
oder nach der Testzeit ist die Live-Verbindung nur lesend, wie REST. Kein neuer Lizenzgegenstand.

## 6. Ergebnis

Keine Hindernisse für 6.2 als nicht ausgelieferten Zwischenstand. Offene Prüfpunkte für 6.3: Abschaltmöglichkeit der
Anwesenheit bei Einsatz mit Beschäftigten (siehe 1), Hinweise für Betreiber in der Anleitung.
