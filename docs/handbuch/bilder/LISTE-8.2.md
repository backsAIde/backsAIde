# Bildschirmfotos für die Handbücher 8.2

Erzeugt von `docs/handbuch/tools/shots.mjs` auf einem frischen lokalen Testserver mit Beispielnotizen. Deutsche
Oberfläche: `bilder/v8-<name>.png`, englische Oberfläche: `bilder/en-v8-<name>.png`. Breite 1440 px (Handy: 412 px).
Einbinden im Handbuch mit `bild('v8-<name>', 'Unterschrift')` (Englisch: `bild('en-v8-<name>', …)`).

Aufruf (im Projektordner, etwa 5 Minuten je Sprache): `node --import tsx docs/handbuch/tools/shots.mjs` (beide Sprachen),
`--lang de|en` für eine, `--only name,name` für einzelne Bilder. Beispieldaten in `tools/shots-content.mjs`.

Hinweise zu den Bildern:
- Die Seiten vor der Anmeldung (einrichtung-code, anmeldung) sind im Programm immer deutsch; auch die en-Fassungen
  zeigen sie deshalb deutsch.
- post, post-postfaecher, post-von-claude: Das Postfach ist gestellt (Antworten des Servers für /v3/me/mail werden im
  Browser ersetzt, wie im e2e-Test v-mail-8.1); es wird kein Mailserver erreicht. Die Oberfläche ist die echte.
- cockpit: läuft auch auf Windows (Testserver mit nicht isolierten Terminals, wie in den e2e-Tests); gezeigt wird die
  Kommandozentrale ohne offene Sitzung (ein Terminal würde Pfade des Testrechners zeigen).
- Die Serveradresse erscheint in den Bildern als https://notizen.meine-firma.de (ersetzt vor dem Foto).
- abfrage zeigt die aus einer Obsidian-Base umgewandelte Ansicht (.ansicht).

| Name | Was zu sehen ist |
|---|---|
| einrichtung-code | Erste Einrichtung im Browser: Feld für den Einrichtungscode |
| anmeldung | Anmeldeseite mit Feld für den Zugangsschlüssel |
| zweifaktor-einrichten | Zwei-Faktor einrichten: QR-Code für die Authenticator-App |
| arbeitsbereich | Gesamte Oberfläche: Seitenleiste links, Dateibaum, geöffnete Notiz, rechte Leiste (Links) |
| seitenleiste | Ausschnitt der Symbolleiste ganz links (mit Tooltips nicht nötig) |
| dateibaum | Dateibaum mit Ordnern, ein Ordner ausgewählt, Stift-Knopf „Ordner umbenennen oder verschieben“ sichtbar |
| ordner-umbenennen | Dialog „Ordner umbenennen oder verschieben“ |
| notiz-lesen | Notiz in der Leseansicht (Überschriften, Liste, Verknüpfung, Aufgabe) |
| notiz-bearbeiten | Dieselbe Notiz beim Bearbeiten (Live-Vorschau) |
| eigenschaften | Eigenschaften (Frontmatter) einer Notiz aufgeklappt |
| schnellwechsler | Schnellwechsler (Strg+O) mit Treffern |
| befehle | Befehlspalette (Strg+P) |
| suche | Reiter „Suche“ mit Treffern |
| graph | Graph-Ansicht (Vernetzung) |
| kalender | Kalender / Tagesnotiz |
| pinnwand | Eine Pinnwand bzw. Leinwand mit Karten |
| abfrage | Eine Abfrage / Base-Tabelle |
| versionen | Versionen einer Notiz |
| papierkorb | Papierkorb |
| einstellungen | Einstellungen (Aussehen) |
| import | Import mit Trockenlauf |
| export | Export / Umzug |
| tresore-mitglieder | Verwaltung eines geteilten Tresors mit Mitgliedern und Rollen |
| chat | Tresor-Chat |
| aufgaben | Aufgaben zuweisen |
| geraete | Geräte und Schlüssel (Liste mit Art und „zuletzt benutzt“) |
| koppeln-code | Neues Gerät verbinden / Kopplungscode mit Abfrage des Authenticator-Codes |
| claude-rechte | Rechte einer Claude-Verbindung (Tresore, Ordner, lesen/anhängen/schreiben) |
| vorgaenge | Liste der Vorgänge links unten bzw. Vorgang geöffnet |
| module | Verwaltung › Module (Schalter) |
| erweiterungen | Erweiterungen (Liste) |
| post | Reiter E-Mail: Ordnerliste, Mails, eine Mail geöffnet (Test-Postfach) |
| post-postfaecher | Postfächer verwalten mit den Schaltern „Claude darf dieses Postfach nutzen“ / „ohne Bestätigung senden“ |
| post-von-claude | „Von Claude vorbereitet“ mit einer wartenden Mail (Senden, Bearbeiten, Verwerfen) |
| cockpit | Agenten-Cockpit, Kommandozentrale (auf Windows erzeugt, siehe Hinweise) |
| hauptschluessel | Verwaltung › Geräte: Bereich „Hauptschlüssel erneuern“ |
| zustand | Zustand / Sicherungen (Sicherungszentrale) |
| handy-start | Handy-Ansicht (412 px breit) der Startseite |
