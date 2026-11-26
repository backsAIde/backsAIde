# Rechtsprüfung vor dem Bau: Skill-Datenbank (backsAIde 4.1.0), Stand 11.11.2026

Ergebnis: **GELB, baubar.** Die Funktion selbst ist unkritisch; Pflichten entstehen bei Hinweistexten, Lizenzanzeige und Werbung. Keine Rechtsberatung. Eine Prüfung des fertigen Stands folgt nach dem Bau (Pflicht-Reihenfolge).

## 1. Urheberrecht an importierten Skills (gelb, Hinweis nötig)
- Skill-Texte sind in der Regel Sprachwerke, Skripte darin Computerprogramme (§ 69a UrhG).
- Der Import kopiert sie auf den Server des Kunden. Für Privatpersonen deckt § 53 Abs. 1 UrhG einzelne Vervielfältigungen zum privaten Gebrauch, „sofern sie weder unmittelbar noch mittelbar Erwerbszwecken dienen“ (Wortlaut live geprüft, gesetze-im-internet.de). Für Firmenkunden und für Skripte (Computerprogramme, für die § 53 nicht gilt; Rechte nach § 69c UrhG, nicht neu abgerufen) braucht es eine Lizenz.
- Praxis: Eigene Skills des Kunden sind frei. Viele öffentliche Skills stehen unter freien Lizenzen (z. B. ISC bei Firecrawl, Apache 2.0 bei Anthropic seit 06.11.2026), die Kopieren erlauben, solange Lizenzhinweise erhalten bleiben.
- **Auflagen:** (a) Import übernimmt das Feld `license` und alle Lizenzdateien unverändert und zeigt sie in der Tabelle an. (b) Hinweis beim Import: „Importiere nur Skills, die du selbst erstellt hast oder deren Lizenz das Kopieren erlaubt.“ (c) backsAIde liefert keine fremden Skills mit, nur den eigenen Router-Skill. (d) `LICENSE.txt`: Kunde ist für die Rechte an eigenen Inhalten einschließlich Skills verantwortlich (wie bei Notizen).

## 2. Datenschutz (grün mit Textergänzung)
- Skills werden wie Notizen verschlüsselt beim Kunden gespeichert; der Rechteinhaber erhält nichts. Verantwortlich ist der Betreiber.
- Was Claude aus Skills liest, geht an Anthropic. **Auflage:** Satz in `DATENSCHUTZ.md` und im Handbuch ergänzen; Hinweis, keine Zugangsdaten oder Personendaten Dritter in Skills zu schreiben.

## 3. Sicherheit mit Rechtsbezug (grün durch Entwurf)
- Cyber Resilience Act und Produkthaftung (wie Prüfung 4.0, offen für den Rechteinhaber): Die Entscheidungen „Schreiben nur über Weboberfläche mit Zwei-Faktor“ und „Skripte nie vom Server ausführen, Rückfrage vor Ausführung“ senken das Risiko deutlich und sind als Sicherheitsmaßnahme zu dokumentieren.

## 4. Werbung (gelb, Formulierung)
- Wahr und belegbar werben (§ 5 UWG, nicht neu abgerufen): Erst nach dem Hetzner-Test und nur mit dem gemessenen Ergebnis. Nicht behaupten, Claude unterstütze die Skills „nativ“ oder „automatisch“, solange Claude den Standard SEP-2640 nicht unterstützt. Zulässig zum Beispiel: „Alle deine Skills zentral auf deinem Server, ein einziger Skill auf jedem Rechner holt sie bei Bedarf.“
- „Agent Skills“ und „Claude“ nur beschreibend nennen, Markenhinweis wie bisher.

## 5. KI-Verordnung (grün)
- backsAIde erzeugt keine KI-Inhalte; Art. 50 KI-VO greift nicht anders als bisher.

## 6. Nutzungsbedingungen von Anthropic (nicht geprüft)
- Ob Anthropic Bedingungen zur Nutzung eigener MCP-Server/Skills mit claude.ai stellt, die hier greifen, ist nicht geprüft; der Konnektor-Weg ist von Anthropic vorgesehen.

## Umsetzung im Bau (Pflichtpunkte)
1. Lizenzfeld und Lizenzdateien beim Import erhalten und anzeigen.
2. Import-Hinweistext zu Rechten.
3. `LICENSE.txt`, `DATENSCHUTZ.md`, Handbuch ergänzen.
4. Werbetexte erst nach Test, mit gemessenem Ergebnis.
