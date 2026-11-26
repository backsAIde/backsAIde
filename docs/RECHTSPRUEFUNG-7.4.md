# Rechtsprüfung 7.4.0 (22.11.2026)

Entwurf, keine Rechtsberatung. Geprüft wurde nur, was 7.4.0 gegenüber 7.3.0 neu bringt. Die Ergebnisse von 7.0 bis 7.2
gelten weiter (Name und Marke, AGPL-Lizenzkette, Anthropic-Bedingungen, CRA, Produkthaftung, Logo, Slogan).

## Was neu ist (aus dem Code)

1. Neue Gestaltung: Farbwerte angelehnt an Radix Colors (mauve, violet, indigo), Kopfleiste mit Logo in der Mitte.
2. Verwaltung › Übersicht (`GET /v3/admin/overview`, nur Admins): Version, Laufzeit, Speicher, Zahl der Personen und
   Geräte, Sitzungszahlen und die verbundenen Rechner mit **Name der Person, Rechnername**, Agent-Version, seit wann,
   Sitzungszahl. Keine Inhalte, keine Schlüssel-IDs.
3. Agent-Knopf fragt alle 20 Sekunden `GET /v3/me/rechner` (eigener Rechner, nur Status).
4. Rechner-Agent für Windows: Node.js v24.20.0 (offizielles Archiv von nodejs.org, SHA-256 fest im Bauskript) wird im
   Paket mitgeliefert; Symbol im Infobereich, Installer ohne Adminrechte, Autostart-Verknüpfung (abschaltbar).
5. Koppeln über einen Koppel-Text in der Zwischenablage (Server-Adresse, Einmal-Code, ggf. Zertifikats-Fingerabdruck).
6. Android-App 7.4.0, mit dem bisherigen Release-Schlüssel signiert, keine neuen Berechtigungen (Manifest unverändert).
7. Skills-Seite trägt den Hinweis „Beta“.

## 1. Lizenzen (Pflicht-Checkliste Punkt 3)

- **Node.js:** Lizenz MIT für Node.js selbst; `node.exe` enthält gebündelte Drittbausteine (u. a. V8 BSD-3-Clause,
  libuv MIT, OpenSSL Apache-2.0, ICU Unicode-Lizenz, zlib), alle frei und mit der Weitergabe vereinbar. Die
  Lizenzdatei `LICENSE` aus dem offiziellen Archiv (mit allen Drittlizenzen) liegt im Paket unter `node/LICENSE`.
  Geprüft am 22.11.2026 am Paketinhalt und an github.com/nodejs/node (LICENSE). Node.js wird unverändert und getrennt
  ausgeliefert: bloße Zusammenstellung neben backsAIde (AGPL-3.0, Abschnitt 5 letzter Absatz), berührt die AGPL nicht.
  Eintrag in `LIZENZEN.md` ergänzt. **Grün.**
- **Radix Colors:** MIT (github.com/radix-ui/colors, LICENSE, abgerufen 22.11.2026). Übernommen wurden nur einzelne
  Farbwerte, kein Code. Einzelne Hex-Werte erreichen keine Schöpfungshöhe (§ 2 Abs. 2 UrhG); Nennung in `LIZENZEN.md`
  trotzdem als freiwillige Quellenangabe. **Grün.**
- Keine weiteren neuen Abhängigkeiten in UI oder Server.

## 2. Datenschutz (Punkt 6)

- **Übersicht für Admins:** Name der Person war schon unter „Benutzer“ sichtbar. Neu ist der **Rechnername** (meist der
  Windows-Gerätename, kann einen Personennamen enthalten) und wann ein Rechner verbunden ist. Zweck: Betrieb und
  Sicherheit des Servers (wer lässt Claude über den Server laufen, ist ein fremder Rechner gekoppelt). Rechtsgrundlage
  beim Betreiber: Art. 6 Abs. 1 Buchst. f DSGVO, bei Vereinen/Teams ggf. Buchst. b. Datenminimierung (Art. 5 Abs. 1
  Buchst. c): nur Zählwerte und Namen, keine Inhalte, keine Befehle, keine Pfade; nichts davon wird gespeichert, die
  Liste entsteht live aus den offenen Verbindungen. Den Rechnernamen kann die Person beim Koppeln selbst wählen
  (`--name`). Hinweis in `DATENSCHUTZ.md` ergänzt. **Grün.**
- **Agent-Knopf:** fragt nur den eigenen Status, speichert nichts im Browser. **Grün.**
- **Netzwerkzugriffe neu:** keine. Das Bauskript lädt Node.js beim Bauen (nicht beim Nutzer); der Agent selbst ruft wie
  in 7.3 nur den eigenen Server.

## 3. TDDDG § 25 und Backend-Regel

- Kein neuer Browser-Speicher (geprüft: kein localStorage, sessionStorage, IndexedDB, document.cookie im neuen Code).
- Koppel-Text: wird nur auf Klick der Person in ihre Zwischenablage geschrieben (ausdrücklich gewünschte Funktion,
  § 25 Abs. 2 Nr. 2 TDDDG, Wortlaut geprüft in RECHTSPRUEFUNG-7.2, Quelle gesetze-im-internet.de/ttdsg/__25.html).
  Der Code gilt 10 Minuten und einmal; das Symbol leert die Zwischenablage nach dem Koppeln. Die erste Fassung
  (Koppel-Datei im Download-Ordner) wurde nach dem Sicherheitscheck verworfen (siehe docs/versionen/7.4.0.md).
- Autostart-Verknüpfung und Installation im Benutzerordner: auf ausdrücklichen Wunsch der Person (Installer fragt),
  im Symbol abschaltbar. Kein Fall von § 25 (eigene Installation durch die Person, keine Fernspeicherung). **Grün.**

## 4. Marken Dritter (Punkt 9)

- „Claude“, „Claude Code“, „Windows“, „Node.js“ (Marke der OpenJS Foundation) nur beschreibend genannt (§ 23 Abs. 1
  Nr. 3 MarkenG). Das Paket gibt sich nicht als Produkt dieser Anbieter aus. **Grün.**
- Kein neuer Produktname. Hinweis „QR Code“ unverändert wie in früheren Fassungen.

## 5. Barrierefreiheit (Punkt 10, freiwillig)

- Kontraste der neuen Farben nachgerechnet (WCAG 2.2, 1.4.3: Text ≥ 4,5:1; 1.4.11: Bedienelemente ≥ 3:1) und im Test
  `packages/ui/test/theme.test.ts` und `e2e/v-logo-7.2.spec.ts` abgesichert; Touch-Ziele 44 px. Status-Punkt nie nur
  Farbe (Text im Tooltip).

## 6. Sicherheit als Rechtsthema (Art. 32 DSGVO, CRA)

- Der Sicherheitscheck fand eine hohe Lücke (gefälschte Koppel-Datei) und weitere mittlere/niedrige Punkte; behoben vor
  der Auslieferung, siehe docs/versionen/7.4.0.md. Offen (niedrig/mittel, dokumentiert): ein allgemeiner Koppelcode ist
  bis zur Rechner-Registrierung ein voller Gerätezugang; eigener Codetyp „nur Rechner“ für 7.5 vorgesehen.
- Node.js-Download mit fest hinterlegter Prüfsumme (Lieferkette, Art. 13 CRA sinngemäß).

## Ergebnis (Ampel)

**Grün mit einem gelben Restpunkt:** Lizenzen, Datenschutz, TDDDG und Marken sind in Ordnung, die Texte in `LIZENZEN.md`
und `DATENSCHUTZ.md` sind ergänzt. Gelb bleibt nur der Restpunkt aus der Sicherheit (allgemeiner Koppelcode), der vor
einer öffentlichen Freigabe für fremde Personen mit dem eigenen Codetyp geschlossen werden sollte. Keine Rechtsberatung;
vor der öffentlichen Veröffentlichung die Gesamtfassung anwaltlich prüfen lassen.
