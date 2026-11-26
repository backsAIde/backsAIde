# Rechtsprüfung 7.5.0

Stand: 24.11.2026 · Umfang: Tresor-Chat und Anwesenheit, Aufgaben zuweisen, Claude verbinden per Kurzcode, Bewerbung
mit Einwilligung, Sicherungs-Zentrale und Überwachung, SQLite. Keine Rechtsberatung, eine sorgfältige Prüfung nach
deutschem und EU-Recht. Die Datenschutztexte bleiben Entwürfe für den Betreiber (`LEGAL_TEXT_VERSION`
`2026-11-24-entwurf`); vor dem Einsatz in einer Community mit fremden Personen sollte ein Anwalt sie durchsehen
(steht schon auf der Liste fürs Anwaltsgespräch).

## 1. Rollen

Der Betreiber eines Servers ist Verantwortlicher (Art. 4 Nr. 7 DSGVO) für die Daten seiner Mitglieder und Bewerber.
Die Software liefert Voreinstellungen nach Art. 25 (Datenschutz durch Technik): Bewerbung ab Werk aus, Löschfristen,
Verschlüsselung, keine IP-Adressen, keine Weitergabe an Dritte, keine Telemetrie.

## 2. Bewerbung (neu, Daten von Nicht-Mitgliedern)

- **Rechtsgrundlage:** Einwilligung (Art. 6 Abs. 1 lit. a). Pflicht-Häkchen, nicht vorausgefüllt, Server prüft es
  erneut. Wortlaut „freiwillig“ wie vom Meister verlangt.
- **Nachweis (Art. 7 Abs. 1):** gespeichert werden Zeitpunkt, genauer Text, Textversion und SHA-256 des Textes,
  verschlüsselt; bei Annahme am Konto, sichtbar im Art.-15-Export und für Admins. Erfüllt.
- **Widerruf (Art. 7 Abs. 3):** jederzeit über den privaten Status-Link, löscht sofort. So leicht wie die Erteilung.
  Erfüllt.
- **Datenminimierung (Art. 5 Abs. 1 lit. c):** nur Name Pflicht; Nachricht und Kontakt freiwillig, mit Begründung im
  Formular; keine IP-Adresse; Drosselung nur im Arbeitsspeicher. Erfüllt.
- **Speicherbegrenzung (Art. 5 Abs. 1 lit. e):** unentschiedene Bewerbungen 30 Tage, entschiedene sofort gelöscht,
  nur anonymer Ergebniseintrag (Tag, Textversion, Ergebnis) für 1 Jahr. Angemessen.
- **Information (Art. 13):** Absatz in der Datenschutz-Information (Zweck, Grundlage, Frist, Widerruf, Empfänger).
  Entwurf vorhanden.
- **Minderjährige (umgesetzt 7.5.0, Meister: „auf jeden Fall“):** Bei Einwilligung eines Kindes in Dienste der Informationsgesellschaft gilt
  Art. 8 (in Deutschland 16 Jahre). Umgesetzt: zweites Pflicht-Häkchen „Ich bin mindestens 16 Jahre alt.“, vom Server geprüft und mit
  Wortlaut und Prüfwert bei der Einwilligung gespeichert; in der Datenschutz-Information genannt. Eine Altersprüfung
  über die Selbstauskunft hinaus gibt es nicht (üblich und angemessen).

## 3. Tresor-Chat und Anwesenheit

- **Rechtsgrundlage:** Vertragserfüllung bzw. berechtigtes Interesse an der Zusammenarbeit der Mitglieder
  (Art. 6 Abs. 1 lit. b/f). Nur in geteilten Tresoren, nur für deren Mitglieder.
- **Frist:** 30 Tage voreingestellt (1 bis 365, Besitzer), Löschung serverseitig; eigene Nachricht löschen; Besitzer
  kann moderieren (Hinweis ohne Inhalt). Art.-15-Export enthält eigene Nachrichten.
- **Anwesenheit:** zeigt nur Notizen, die der Betrachter lesen darf; abschaltbar je Person; nur im Arbeitsspeicher.
- **Ausgeschiedene Mitglieder:** ihre Nachrichten bleiben bis zum Ablauf der Frist sichtbar (dokumentiert). Mit der
  Moderation kann der Besitzer sie früher entfernen. Vertretbar.
- **Kein Zugriff für Claude:** keine Übermittlung von Chatinhalten an Anthropic. Erfüllt.

## 4. Aufgaben zuweisen

Namen von Mitgliedern im Notiztext (`@Name`) sind Inhalt der gemeinsamen Arbeit (lit. b/f). Die Übersicht zeigt nur
Aufgaben aus Notizen, die der Betrachter lesen darf, und nur Mitglieder des Tresors. Claude bekommt keine
Mitgliederliste. Keine neuen Pflichten.

## 5. Claude verbinden per Kurzcode

Sicherheit der Verarbeitung (Art. 32): Bestätigung nur mit frischem Code der Authenticator-App, Warnung gegen
Weitergabe, 5 Minuten, einmalig, an die Anfrage gebunden. Das notwendige Cookie `bsa_oauth_dev` dient nur dem
Anmeldevorgang (§ 25 Abs. 2 Nr. 2 TDDDG, keine Einwilligung nötig). Die Verantwortung für die Verarbeitung durch
Claude bleibt wie bisher (Rechtsprüfung 7.1: eigenes Konto je Mitglied, Hinweis auf USA-Übermittlung).

## 6. Sicherung und Überwachung

- Sicherungen enthalten nun auch Chat und Bewerbungen, weiter verschlüsselt. Der zweite Ort (USB-Stick, Netzordner)
  liegt in der Hand des Betreibers; Hinweis in der Anleitung, dass der Ordner nicht für andere beschreibbar sein darf.
- `monitor.sqlite` und `backup-targets.json` sind unverschlüsselt, enthalten aber nur Zahlen, Zustände und Gerätenummer
  (keine Pfade, keine Personen). Kein Personenbezug.
- Statusadresse: nur Gesamtzustand und Prüfnamen, keine Personen; Token nur als Prüfwert gespeichert. Hinweis, die
  Bearer-Form zu nutzen (sonst Token im Proxy-Protokoll).
- Fehlgeschlagene Anmeldungen werden nur gezählt (keine Adressen gespeichert).

## 7. Fremdbestandteile und Lizenzen

Keine neuen. SQLite über `node:sqlite` (Teil von Node.js, MIT; SQLite gemeinfrei). Node.js 22 wird von nodejs.org mit
Prüfsumme installiert (MIT). `LIZENZEN.md` unverändert.

## 8. Ergebnis

Zulässig. Offener Punkt für den Anwalt: Durchsicht der
Datenschutz-Entwürfe vor dem Einsatz mit fremden Personen. Für die Vorstellung in der Community: „Entwurf, vom
Betreiber anzupassen“ ehrlich so benennen.
