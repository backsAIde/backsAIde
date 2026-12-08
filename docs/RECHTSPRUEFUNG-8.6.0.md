# Rechtsprüfung 8.6.0 (03.12.2026)

Kurzprüfung der Änderungen gegenüber 8.5.1 (Grundlage: `docs/RECHTSPRUEFUNG-8.5.0.md`, `docs/RECHTSPRUEFUNG-8.5.1.md`).
Keine anwaltliche Prüfung. Interner Build, nicht veröffentlicht.

- **Displaysperre statt Code (Datenschutz, Art. 9 DSGVO):** Biometrische Daten (Finger, Gesicht) verarbeitet nur
  Android auf dem Handy; backsAIde bekommt sie nie, auch die App nicht (sie erfährt nur „bestätigt“ oder „abgebrochen“).
  Art. 9 DSGVO ist damit nicht berührt. Neu gespeichert wird auf dem Server je freigegebenem Gerät ein öffentlicher
  Schlüssel (EC P-256) und der Zeitpunkt des Einrichtens, verschlüsselt in der Zwei-Faktor-Datei der Person
  (`mfa.bin` bzw. `mfa/<Kennung>.bin`), dazu ein Vorgang der Person bei Einrichten und Entfernen. Zweck: Sicherheit der
  Anmeldung (Art. 32 DSGVO), Rechtsgrundlage wie bei der Zwei-Faktor-Anmeldung (Art. 6 Abs. 1 Buchst. b und f DSGVO).
  Keine neuen Empfänger. `DATENSCHUTZ.md` ergänzt (Absatz Zwei-Faktor-Anmeldung).
- **Endgerätezugriff (§ 25 TDDDG):** Der Schlüssel im Android-Keystore wird nur auf ausdrücklichen Wunsch der Person
  angelegt (Haken im Code-Dialog) und ist für den gewünschten Dienst unbedingt erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG).
- **Eine Suche für alles:** keine neue Verarbeitung; das Verzeichnis der Einstellungen ist fester Text in der Seite.
- **Öffentliche Adresse beim Koppeln:** `/v2/health` nennt die öffentliche Adresse des Servers. Sie steht ohnehin im
  öffentlichen Zertifikat und in den Zertifikatslisten bzw. ist vom Betreiber als öffentlich eingetragen. Keine
  personenbezogenen Daten über das hinaus, was der Betreiber selbst veröffentlicht.
- **Lizenzen:** keine neuen fremden Teile, keine neuen Abhängigkeiten (`BiometricPrompt` gehört zur Android-Plattform).
- **Marken, Vermerke:** unverändert gegenüber 8.5.1.
- **Rechtstexte:** `LEGAL_TEXT_VERSION` bleibt `2026-11-30-entwurf`; die Ergänzung in `DATENSCHUTZ.md` beschreibt
  zusätzliche Felder derselben Zwei-Faktor-Verarbeitung (gleicher Zweck, gleiche Rechtsgrundlage, keine neuen
  Empfänger), keine Änderung in der Sache für Betreiber; sie müssen nicht neu bestätigen.

Ergebnis: keine rechtlichen Hindernisse für 8.6.0.
