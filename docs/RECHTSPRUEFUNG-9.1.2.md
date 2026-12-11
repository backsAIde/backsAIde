# Rechtsprüfung 9.1.2 (10.12.2026)

Kurzprüfung der Änderungen gegenüber 9.1.1 (Grundlage: `docs/RECHTSPRUEFUNG-9.1.1.md`). Keine anwaltliche Prüfung.

- **Datenschutz (DSGVO, TDDDG):** keine neue Verarbeitung, kein neuer Empfänger, keine neuen Daten. Der Rechner-Agent
  schreibt sein Protokoll wie bisher nach `%LOCALAPPDATA%\backsAIde-Rechner.log`, nur ohne Umweg über `cmd`. Neu ist
  der übliche Eintrag des Installers unter „Apps“ (Uninstall-Schlüssel mit Name, Version, Programmordner,
  Entfernen-Befehl); er enthält keine personenbezogenen Daten und wird beim Entfernen gelöscht. Die Offline-Warteschlange der App ändert nur die Schreibweise der Dateinamen.
  `DATENSCHUTZ.md` bleibt unverändert.
  Nachtrag 10.12.: Der Installer installiert jetzt nur für die angemeldete Person (Benutzerprofil, kein
  Administrator); dadurch werden keine Daten an anderer Stelle gespeichert als vorher. Ein gesperrter Server
  antwortet dem Agenten nun mit dem Grund `server_locked`; ältere Server fragt der Agent über die schon öffentliche
  Statusabfrage `/v2/health` seines eigenen Servers. Keine neuen Daten, kein neuer Empfänger, nichts geht an Dritte.
  Bei gesperrtem Server sendet der Agent kein Weckpaket (weniger Netzverkehr als vorher).
- **Lizenzen:** neu ist Inno Setup 7 als Bauwerkzeug für den Installer (Lizenz von Jordan Russell und Martijn Laan:
  Nutzung für jeden Zweck, auch kommerziell, Urheberhinweise im Installer bleiben erhalten; eine bezahlte Lizenz wird
  nur ab 5.000 US-Dollar Jahresumsatz aus der Arbeit erbeten, backsAIde hat keine Einnahmen). Eingetragen in
  `LIZENZEN.md`. `backsAIde Rechner.exe` ist eigener Code (AGPL wie das Projekt), übersetzt mit dem C#-Compiler des .NET
  Framework, der Teil von Windows ist; das Programm nutzt nur Bibliotheken von Windows und bringt keine davon mit.
  Node.js (MIT) und node-pty (MIT) unverändert. Rechteinhaber bleibt Timo Kaepplinger; die AGPL wird durch den Installer
  nicht berührt (bloße Zusammenstellung).
- **Marken, Vermerke:** unverändert gegenüber 9.1.1. Kaspersky wird nur in den Entwicklungsunterlagen (Changelog,
  Versionsnotiz) als Anlass sachlich genannt, nicht in der Oberfläche (die Neuigkeiten in der App nennen seit dem
  Nachtrag vom 11.12.2026 keinen Hersteller mehr). README und Release-Text erklären (Vorgabe des
  Inhabers), dass der Windows-Umbau ausschließlich wegen Fehlermeldungen und Fehlalarmen von Virenschutzprogrammen
  erfolgte. Dort allgemein formulieren („Virenschutzprogramme“), keinen Hersteller öffentlich eines Fehlers bezichtigen;
  sachlich und belegbar bleiben (VirusTotal-Ergebnisse, eigener Echttest).
- **Rechtstexte:** `LEGAL_TEXT_VERSION` unverändert; Betreiber müssen nicht neu bestätigen.
- **Verbraucher, Gewährleistung:** freie Software (AGPL), keine Preise. Der Fehler (Virenschutz blockiert den Agenten)
  wird im Changelog, in „Was ist neu“ und im Release-Text offen benannt. Das Programm ist nicht digital signiert;
  Windows kann beim ersten Start aus dem Internet warnen. Das steht in der Anleitung des Pakets.

Ergebnis: keine rechtlichen Hindernisse für 9.1.2.
