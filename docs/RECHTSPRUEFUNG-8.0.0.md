# Rechtsprüfung 8.0.0

Stand: 25.11.2026 · Umfang: Kern + Module (Schalter für Admin und Person, Startvorschläge), weitere MCP-Server für
das Agenten-Cockpit. Keine Rechtsberatung, eine sorgfältige Prüfung nach deutschem und EU-Recht. Datenschutztexte
weiter Entwürfe, Anwaltsdurchsicht vor der Veröffentlichung.

## 1. Urheberrecht und Lizenzen

- Das Prinzip „Starter plus Module“ ist als Idee frei (ArtCraft, Odoo, Nextcloud nur als Vorbild, nichts übernommen).
  Keine neuen Abhängigkeiten. Erfüllt.

## 2. Datenschutz (DSGVO)

- **Datensparsamkeit und Voreinstellungen (Art. 25):** Neue Server starten mit einem Vorschlag; „Nur Notizen“ hat
  Claude aus, „Team“ hat Claude in geteilten Tresoren weiter ab Werk aus. Positiv.
- **Ausschalten löscht nichts, Löschfristen laufen weiter:** Wichtig für Art. 5 Abs. 1 Buchst. e (Speicherbegrenzung):
  Chat und Bewerbungen werden auch bei ausgeschaltetem Modul nach ihren Fristen gelöscht. Erfüllt.
- **Auskunft und Herausgabe (Art. 15, 20):** Die Auskunftsdatei und der einfache Export eines Tresors sind nie
  abschaltbar. Erfüllt.
- **Weitere MCP-Server:** Die Person verbindet selbst einen fremden Dienst; was Claude dort liest, geht an Anthropic und
  an den Dienst. Hinweis steht bei der Eingabe. Der Schlüssel wird verschlüsselt auf dem Server gespeichert und nur in
  die eigene Claude-Konfiguration der Person geschrieben. Datenschutztext (Entwurf) ergänzen: „Weitere MCP-Server, die
  du im Cockpit einträgst, speichert der Server mit ihrem Schlüssel verschlüsselt; Claude verbindet sich mit ihnen in
  deinem Namen.“
- **Modul-Schalter** sind Einstellungen, keine personenbezogenen Daten über das Konto hinaus. Erfüllt.

## 3. Produkt- und Verbraucherrecht

- Transparenz beim Update (§ 327f BGB beim späteren Vertrieb): Bestehende Server behalten alles; Versionsnotiz und
  Änderungsprotokoll erklären die Module. Erfüllt.
- Kein Modul ist kostenpflichtig; ein späteres Lizenzmodell (Module als Teil größerer Lizenzen) braucht eine eigene
  Prüfung (Preisangaben, AGB).

## 4. Ergebnis

Zulässig. Vor der Veröffentlichung: Satz zu weiteren MCP-Servern im Datenschutztext.
