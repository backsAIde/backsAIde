# Rechtsprüfung 6.9 Erweiterungssystem (Entwurf, keine Rechtsberatung)

Stand 19.11.2026. Grundlage: Pflicht-Checkliste des Skills „rechtspruefung“ (nur als Leitfaden), Code dieses Pakets.
Normen wurden in diesem Paket **nicht** live nachgelesen; Aussagen dazu sind als ungeprüft zu behandeln.

**Ergebnis: gelb.** Für die mitgelieferten Erweiterungen unkritisch; für Fremd-Erweiterungen (7.x) braucht es die
Bedingungen (`docs/erweiterungen/bedingungen-entwurf.md`) in geprüfter Fassung.

1. **Fremdcode (Reinraum):** Aufgaben (Tasks-Stil) und Tabellen (Advanced-Tables-Stil) nur nach öffentlicher
   Beschreibung bzw. GFM-Spezifikation gebaut, eigene Abfragesyntax; kein Plugin-Quelltext angesehen. Vermerk in
   `LIZENZEN.md`.
2. **Fremdbausteine:** quickjs-emscripten-core, @jitl/quickjs-*, QuickJS, @xterm/xterm, @xterm/addon-fit, alle MIT,
   eingetragen in `LIZENZEN.md`. node-pty nur optional, nicht mitgeliefert. Kein GPL/AGPL/EPL/SSPL.
3. **Datenschutz:** Neue Speicherorte (Freigaben, Datenablage je Person, Geheimnisse, Protokoll) in `DATENSCHUTZ.md`
   ergänzt. Mitgelieferte Erweiterungen machen keine Netzzugriffe ins Internet; das Netz für Erweiterungen ist ab Werk
   aus (eingeschränkter Modus, Hostliste je Manifest). Das Protokoll der Terminal-Sitzungen enthält nie Inhalte.
4. **Haftung, Lizenz:** Entwurf der Bedingungen passt zur Entscheidung AGPL-3.0 (19.11.2026). Der jetzige
   Lizenztext (`LICENSE.txt`) und das Lizenzcode-System bleiben in 6.9 unverändert (Entfernung in einem späteren Paket).
   Offener Punkt: AGPL-3.0 und Erweiterungen Dritter (abgeleitetes Werk?).
5. **Fremde Dienste:** Claude Code über die Agenten-Werkbank: jede Person meldet sich selbst an; Zugangsdaten bleiben
   im Systemkonto der Person auf dem Server. Bedingungen von Anthropic für Mehrbenutzer-Server ungeprüft.
6. **Cyber Resilience Act, Produkthaftung:** für Fremd-Erweiterungen vor 7.x prüfen (ungeprüft).
7. **KI-Verordnung:** Das Erweiterungssystem selbst ist kein KI-System; die Agenten-Werkbank startet nur ein fremdes
   Programm. Keine neue Hinweispflicht durch 6.9 erkannt (ungeprüft).

Anwaltliche Prüfung vor Veröffentlichung von Fremd-Erweiterungen empfohlen.
