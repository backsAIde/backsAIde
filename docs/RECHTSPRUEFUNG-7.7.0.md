# Rechtsprüfung 7.7.0

Stand: 25.11.2026 · Umfang: Chat-Schublade im Agenten-Cockpit, Claude-Sitzungen zusätzlich in der Claude-App
(Fernsteuerung von Claude Code), Abo-Verbrauch aus Claudes Statuszeile. Keine Rechtsberatung, eine sorgfältige Prüfung
nach deutschem und EU-Recht. Datenschutztexte weiter Entwürfe (`LEGAL_TEXT_VERSION` `2026-11-24-entwurf`),
Anwaltsdurchsicht vor der Veröffentlichung.

## 1. Urheberrecht und Lizenzen

- **Chat-Schublade:** Die Idee (Chats unten, Höhe einstellbar, einklappbar) stammt aus der Funktionsliste von Agentic OS
  (Sebastian Kauffmann, MIT, Punkt A5). Ideen und Bedienkonzepte sind nicht geschützt (§ 69a Abs. 2 UrhG); Code, Texte
  und Gestaltung sind eigen. Der Herkunftsvermerk in `LIZENZEN.md` (seit 7.6) deckt das ab. Erfüllt.
- **Fernsteuerung und Statuszeile:** Beides sind dokumentierte Funktionen von Claude Code (`--remote-control`,
  `statusLine` mit `rate_limits`), aufgerufen wie vorgesehen. Kein fremder Code übernommen. Erfüllt.
- Keine neuen Abhängigkeiten.

## 2. Nutzungsbedingungen von Anthropic

- Die Fernsteuerung wird mit dem Claude-Konto der Person genutzt, das sie selbst in Claude Code angemeldet hat; backsAIde
  liest keine Zugangsdaten und leitet kein Konto um. Die Abo-Grenzen kommen aus der offiziellen Statuszeile, nicht aus
  inoffiziellen Schnittstellen. Kein Verstoß erkennbar.
- Offener Punkt aus 1.2/1.3 bleibt: der „Claude-Abo-Modus“ von KlickWay AI ist ein anderes Produkt und nicht Teil
  dieser Prüfung.

## 3. Datenschutz (DSGVO)

- **Fernsteuerung:** Der Inhalt einer Claude-Sitzung geht ohnehin an Anthropic (USA); neu ist, dass er zusätzlich in
  der Claude-App und auf claude.ai im Konto der Person sichtbar ist und dort nach den Regeln von Anthropic gespeichert
  wird. Rechtsgrundlage wie bisher die Nutzung durch die Person selbst (eigenes Konto). Transparenz: Hinweis bei jedem
  Start im Reiter, Abschalter in den Einstellungen, Erklärung in der Anleitung. Datenschutztext (Entwurf) ergänzen:
  „Mit eingeschalteter Fernsteuerung erscheinen Claude-Sitzungen auch in deinem Claude-Konto bei Anthropic.“
- **Voreinstellung „an“:** Wunsch des Meisters. Art. 25 Abs. 2 DSGVO (datenschutzfreundliche Voreinstellungen) spricht
  eher für „aus“. Weil die Daten nur ins eigene Konto der Person gehen, das sie selbst angemeldet hat, und der Inhalt
  ohnehin bei Anthropic verarbeitet wird, ist „an“ vertretbar. **Empfehlung:** für Team-Server (Betreiber ≠ Person)
  vor der Veröffentlichung mit dem Anwalt klären; notfalls Voreinstellung „aus“ im Team-Vorschlag der künftigen
  Modulauswahl.
- **Statuszeile und Abo-Verbrauch:** nur Zahlen (Prozent, Uhrzeit), im Browser der Person angezeigt, nirgends
  gespeichert. Kein Personenbezug über das hinaus, was die Person ohnehin sieht. Erfüllt.
- **Schublade:** Höhe und Zustand im Speicher der Erweiterung auf dem eigenen Server (zwei Werte). Erfüllt.

## 4. Produkt- und Verbraucherrecht

- Die Anzeige des Abo-Verbrauchs ist eine Hilfe, keine Zusicherung; fehlen die Zahlen (manche Fassungen von Claude Code
  liefern sie nicht), sagt das Cockpit das ausdrücklich. Transparenz bei Updates: Rechner-Agent muss für die neuen
  Funktionen aktualisiert werden, steht in Versionsnotiz und Änderungsprotokoll (§ 327f BGB beim späteren Vertrieb).

## 5. Ergebnis

Zulässig. Zu ergänzen vor der Veröffentlichung: Satz zur Fernsteuerung im Datenschutztext; Voreinstellung für
Team-Server mit dem Anwalt klären.
