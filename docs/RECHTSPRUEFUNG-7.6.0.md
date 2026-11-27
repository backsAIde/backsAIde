# Rechtsprüfung 7.6.0

Stand: 25.11.2026 · Umfang: Kommandozentrale im Agenten-Cockpit (nach der Funktionsliste von Agentic OS),
Skill „council“, Projekte als Ordner, neue Prüfungen der Selbstüberwachung, Lebenszeichen zum Rechner-Agenten.
Keine Rechtsberatung, eine sorgfältige Prüfung nach deutschem und EU-Recht. Datenschutztexte weiter Entwürfe
(`LEGAL_TEXT_VERSION` `2026-11-24-entwurf`), Anwaltsdurchsicht vor der Veröffentlichung.

## 1. Urheberrecht und Lizenzen

- **Agentic OS (Sebastian Kauffmann, MIT):** Übernommen wurde nur die Auswahl der Funktionen nach einer
  Funktionsliste aus öffentlichen Quellen (Repository, Release-Texte). Funktionen und Ideen sind urheberrechtlich nicht
  geschützt (§ 69a Abs. 2 UrhG für Programme: Ideen und Grundsätze sind frei). Code, Texte, Gestaltung (Schriftzug,
  Farben, Untertitel) und der Name „Agentic OS“ wurden nicht übernommen; eigener Name „Kommandozentrale“. Die MIT-Lizenz
  verlangt den Hinweis nur bei Übernahme von Code; ein freiwilliger Herkunftsvermerk steht in `LIZENZEN.md`. Die
  mündliche Zusage von Sebastian Kauffmann („1:1-Kopie erwünscht“) wird damit gar nicht gebraucht; vor der
  Veröffentlichung trotzdem schriftlich festhalten lassen (E-Mail), schadet nicht.
- **Kursmaterial der Skaile Academy:** Der Inhaber ist Mitglied; aus dem Kurs wurden nur Hinweise auf die Existenz
  neuer Fassungen gelesen (Suchergebnis, Lektionstitel). Keine Prompts, Anleitungen oder Texte übernommen. Erfüllt.
- **Chat-Fassung 0.3.x:** Die Zip enthält keinen Quelltext und keine LICENSE; nur die Funktionen wurden aus Release-Text
  und Zeichenketten abgeleitet, nichts übernommen. Gebaut wird sie erst in 7.8.0 und dort erneut geprüft.
- **Skill „council“:** eigener Text; die Idee „mehrere Rollen prüfen eine Entscheidung“ (Karpathy, LLM Council) ist
  nicht geschützt. Der Skill weist darauf hin, keine Anlage-, Rechts- oder Gesundheitsberatung zu geben.
- **FilmCraft** (Apache-2.0) ist nur auf dem PC des Inhabers installiert und nicht Teil von backsAIde; kein Thema für
  diese Version.

- **Logo-Unterzeile „your private Second Brain“:** Die Markenrecherche aus 7.2 (`docs/RECHTSPRUEFUNG-7.2.md`, Abschnitt 8)
  gilt weiter: „Second Brain“ ist in EU und Deutschland keine lebende Marke für Software; der Zusatz „private“ macht
  die Unterzeile noch beschreibender und rückt sie weiter weg von „Building a Second Brain“ (Forte Labs). Weiterhin
  ohne ™/®, beschreibend. USA unverändert gelb (Anmeldung „SECOND BRAIN“ von Genspark), vor einem Vertrieb dort prüfen.

## 2. Datenschutz (DSGVO)

- **Projekte:** Ordner im eigenen Bereich der Person, keine neuen Daten, keine Übermittlung. Die Vorgänge lesen nun auch
  die Gesprächsprotokolle der Projektordner der Person selbst (gleicher Zweck wie bisher). Erfüllt.
- **Kommandozentrale:** zeigt nur Daten der Person (eigene Skills, eigene Notizen in `Agenten/`). Die Tagesaufgaben sind
  eine normale Notiz, die die Person löschen kann. Erfüllt.
- **Selbstüberwachung:** Die Domain-Prüfung ruft nur die eigene Adresse des Servers auf, mit einer Zufallszahl ohne
  Personenbezug; die öffentliche Statusantwort enthält seit der Sicherheitsprüfung keine dauerhafte Kennung mehr.
  Temperatur, Spannung und Uhrzeit sind Gerätedaten ohne Personenbezug. Gespeichert werden wie bisher nur Stufen und
  Zahlen, 30 Tage. Erfüllt; der Datenschutztext („nur Zahlen und Stufen, keine Inhalte“) bleibt zutreffend.
- **Lebenszeichen:** technische Pings zwischen Server und eigenem Rechner der Person, keine Inhalte. Kein Thema.

## 3. Produkt- und Verbraucherrecht

- Die tote Leitung (Agent „antwortet nicht“) war ein Fehler mit Auswirkung auf die Nutzbarkeit; offen dokumentiert und
  behoben. Neue Prüfungen (Datenträger nur lesbar, Unterspannung) helfen, Datenverlust vorzubeugen, und sind als
  Warnungen formuliert, nicht als Zusicherung.
- Hinweis zum Hilfsprogramm: Linux-Server mit Agenten-Cockpit müssen es neu installieren; steht in Versionsnotiz,
  Änderungsprotokoll und Cockpit-Anleitung (Transparenz bei Updates, § 327f BGB beim späteren Vertrieb).

## 4. Ergebnis

Zulässig. Ergänzt: Herkunftsvermerk in `LIZENZEN.md`. Empfehlung: Zusage von Sebastian Kauffmann schriftlich
festhalten, bevor die Funktionen öffentlich als „nach Agentic OS“ beworben werden.
