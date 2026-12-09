# Rechtsprüfung 9.1.1 (09.12.2026)

Kurzprüfung der Änderungen gegenüber 9.1.0 (Grundlage: `docs/RECHTSPRUEFUNG-9.1.0.md`). Keine anwaltliche Prüfung.

- **Datenschutz (DSGVO, TDDDG):** keine neue Verarbeitung, kein neuer Empfänger, keine neuen Daten. Geändert sind nur,
  wie schnell Texte durchsucht werden, strengere Prüfungen (WebSocket-Pfad, Mail-Ziel im eigenen Netz) und ein
  Protokolleintrag bei fehlgeschlagenem Speichern, der nur Notiz-Kennung und Fehlercode enthält (kein Inhalt, kein
  Pfad, keine Person). `DATENSCHUTZ.md` bleibt unverändert.
- **Externe Prüfung:** Für die Durchsicht wurde der ohnehin öffentliche Quelltext von SonarQube Cloud (kostenfreier
  Tarif für öffentliche Projekte) gelesen. Es gingen keine Nutzerdaten und nicht der private Entwicklungsstand dorthin.
- **Lizenzen:** keine neuen fremden Teile, keine neuen Abhängigkeiten. Die Installer laden wie bisher Node.js (MIT) von
  nodejs.org, jetzt eine feste Version mit Prüfsumme.
- **Marken, Vermerke:** unverändert gegenüber 9.1.0.
- **Rechtstexte:** `LEGAL_TEXT_VERSION` bleibt `2026-12-09-entwurf`; Betreiber müssen nicht neu bestätigen.
- **Verbraucher, Gewährleistung:** freie Software (AGPL), keine Preise. Die Sicherheitslücke (Server per präparierter
  Notiz einfrieren) wird im Changelog, in „Was ist neu“ und im Release-Text offen benannt.

Ergebnis: keine rechtlichen Hindernisse für 9.1.1.
