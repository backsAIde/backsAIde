# Rechtsprüfung backsAIde 8.5.0

Stand 30.11.2026. Keine Rechtsberatung; Ergebnis einer Prüfung mit Code-Lektüre und Quellen. Markt: DE/EU. Freie
Software (AGPL-3.0), keine Preise, keine Lizenzen, kein Verkauf.

## Ergebnis

**Gelb, nachgebessert, damit grün.** Die neuen Verarbeitungen waren in `DATENSCHUTZ.md` beschrieben, fehlten aber in den
Datenschutzhinweisen, die jeder Server seinen Nutzern zeigt (`packages/server/src/legal.ts`). Ergänzt, und
`LEGAL_TEXT_VERSION` auf `2026-11-30-entwurf` erhöht (wie bisher bei inhaltlichen Ergänzungen, z. B. Mail 8.2): Der
Betreiber bestätigt die neue Fassung einmal.

## Geprüft

1. **Netzwerkzugriffe (Pflicht-Checkliste Nr. 6), im Code gesucht:**
   - `zustand/ct.ts`: `GET https://crt.sh/?q=<Domain>` alle 12 Stunden, ab Werk an, abschaltbar mit `BSA_CT_CHECK=0`.
     Nach außen gehen der Domainname und die IP des Servers an Sectigo (Betreiber von crt.sh; Datenschutzerklärung von
     Sectigo nennt crt.sh). Keine Nutzerdaten. Grundlage Art. 6 Abs. 1 Buchst. f, Art. 32 DSGVO (Sicherheit). Nur
     Server ohne öffentliche Domain fragen nicht. Im Hinweis genannt.
   - `tlspins.ts`: Abfrage des eigenen Proxys (127.0.0.1, vertrauter Proxy, `BSA_TLS_PROBE`), nur Handshake, nichts
     gesendet. Kein Dritter.
   - Weckposten: nur eine vom Betreiber eingetragene https-Adresse eines eigenen backsAIde; gesendet wird eine
     MAC-Adresse. Wake-on-LAN-Pakete nur im eigenen Netz.
   - Mail-Versand: über den Anbieter des Nutzers (wie 8.1). Neu: Anhänge.
2. **Download-Links ohne Anmeldung:** Empfänger sind Dritte. Verarbeitet wird ihre IP nur im Arbeitsspeicher
   (Begrenzer). Berechtigtes Interesse (Missbrauchsschutz), Art. 6 Abs. 1 Buchst. f. Datenminimierung und
   Privacy by Design (Art. 5 Abs. 1 Buchst. c, Art. 25): nur Prüfwert des Links gespeichert, Ablauf 7 Tage (max. 30),
   sperrbar, endet bei Rechteverlust, nur https, Rückfrage vor dem Anlegen. Hinweis an den Nutzer, dass er bei Dateien
   mit Daten Dritter selbst über die Vertretbarkeit entscheidet (`DATENSCHUTZ.md`).
3. **Claude/Anthropic (Drittland):** Kontrollwort und von Claude beigelegte Anhänge gehen nur über die vom Nutzer
   selbst eingerichtete Claude-Verbindung; Mails mit Anhängen nie ohne Klick. Hinweis wie bei den bisherigen
   Claude-Funktionen; für Firmen/Vereine gilt der bestehende Hinweis auf eigene Datenschutzprüfung (ANLEITUNG 5k Nr. 8).
4. **Speicherung auf Endgeräten (§ 25 TDDDG):** App und Agent speichern Fingerabdruck, MAC-Adressen und Netzpräfixe in
   ihren eigenen Daten, um den vom Nutzer gewünschten Dienst zu erbringen. Das ist von der Ausnahme „unbedingt
   erforderlich“ (§ 25 Abs. 2 Nr. 2 TDDDG) gedeckt; keine Einwilligung nötig.
5. **Informationspflicht (Art. 13 DSGVO):** jetzt in `legal.ts` (drei Absätze: Mail-Anhänge, Server-Ausweis und
   Selbstüberwachung, Aufwecken) und in `DATENSCHUTZ.md`.
6. **Datenpanne (Art. 33):** Fehlversand von Anhängen an Falsche kann meldepflichtig sein; der bestehende Hinweis
   (ANLEITUNG 5k Nr. 8) gilt auch für Anhänge. Claude sendet Anhänge nie ohne Klick.
7. **Fremdbausteine:** keine neuen Abhängigkeiten in 8.5.0 (`package.json` der Pakete unverändert bis auf die
   Versionsnummer). Lizenzliste unverändert gültig.
8. **Marken Dritter:** FRITZ!Box, MyFRITZ!App, crt.sh, Sectigo, Outlook.com, iCloud, web.de, GMX nur beschreibend
   (§ 23 MarkenG); der allgemeine Hinweis „keine Verbindung“ steht im Impressum der Software.
9. **KI-Verordnung, BFSG, Verkauf:** keine Änderung gegenüber 8.4.

## Offen / ungeprüft

- Ob Sectigo die Anfragen an crt.sh protokolliert, sagt die Datenschutzerklärung nicht eigens. Weil nur der eigene
  Domainname und die Server-IP hingehen, gering. Ungeprüft: Speicherort der crt.sh-Daten (Sectigo Ltd. UK, Sectigo
  Inc. USA).
- Rechtstexte bleiben Entwurf des Entwicklers; der Betreiber ist verantwortlich.

## Quellen

- § 25 TDDDG: https://www.gesetze-im-internet.de/ttdsg/__25.html (Fassung nach Gesetz vom 10.03.2026)
- Sectigo Privacy Policy (gilt für crt.sh, Stand 27.03.2026): https://sectigo.com/privacy-policy
