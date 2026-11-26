# Rechtsprüfung 7.4.5

Stand: 24.11.2026 · Umfang: was 7.4.5 an Lizenz- und Datenfragen neu berührt. Keine Rechtsberatung, eine sorgfältige
Prüfung nach deutschem und EU-Recht.

## 1. Neue Fremdbestandteile (Urheberrecht, Lizenzen)

Keine. SQLite kommt über `node:sqlite`, das Teil von Node.js ist (Node.js: MIT; SQLite selbst: gemeinfrei). Es wird
nichts mitgeliefert und nichts nachgeladen; `LIZENZEN.md` bleibt unverändert. Die Installer laden wie bisher Node.js
(MIT) von nodejs.org und acme.sh (GPL-3.0, liegt dem Paket bei, schon in `LIZENZEN.md`).

## 2. Sprachdateien von Dritten

- Eine Übersetzung ist ein eigenes Werk (§ 3 UrhG). Wer eine Sprachdatei auf seinem eigenen Server einspielt,
  verantwortet sie selbst; das Projekt verbreitet sie dann nicht.
- Für Beiträge an das Projekt: Hinweis in `docs/SPRACHEN.md`, dass der Einreichende die Rechte haben muss und die Datei
  unter der Projektlizenz weitergegeben werden darf; Beitragsbedingungen (ggf. CLA, siehe Anwaltsgespräch zur
  Lizenzform) folgen mit der Veröffentlichung, bis dahin keine fremden Beiträge.
- Maschinelle Vorübersetzungen (z. B. DeepL) erlauben nach den Bedingungen der Anbieter die Nutzung der Ausgabe; ein
  Mensch prüft und verantwortet die Datei.
- Rechtstexte (Impressum, Datenschutz, Lizenz, Bedingungen) sind von Sprachdateien ausgenommen (`tl()`), damit keine
  ungeprüfte Übersetzung verbindliche Texte verfälscht. Verbindlich bleibt die deutsche Fassung.

## 3. Datenschutz (DSGVO)

- Sprachdateien enthalten keine personenbezogenen Daten; gespeichert auf dem Server, im Browser nur im Arbeitsspeicher.
- Suchverzeichnis in SQLite: dieselben Daten wie bisher (`index.bin`), weiter verschlüsselt (Art. 32), nicht in der
  Sicherung (wird neu aufgebaut). Keine neue Verarbeitung, Datenschutz-Information unverändert.
- Einrichtungscode nicht mehr im Systemprotokoll: verbessert die Sicherheit der Verarbeitung (Art. 32).

## 4. Installer ohne GitHub-Download

Das Paket enthält das signierte Programm. Keine neuen Daten, keine Verbindung zu Dritten außer den schon bekannten
(nodejs.org, Let's Encrypt bei Domain).

Ergebnis: zulässig, keine offenen Pflichten außer den Beitragsbedingungen vor der Veröffentlichung (schon auf der Liste
fürs Anwaltsgespräch).
