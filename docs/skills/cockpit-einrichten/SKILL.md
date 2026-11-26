---
name: cockpit-einrichten
description: 'Richtet das Agenten-Cockpit von backsAIde 7.1 auf einem Linux-Server oder Raspberry Pi ein und prüft es, Schritt für Schritt nach docs/COCKPIT-EINRICHTEN.md. Auslöser: "Cockpit einrichten", "Agenten-Cockpit installieren", "backsAIde Cockpit geht nicht".'
---

# Agenten-Cockpit einrichten

Du begleitest die Person durch die Einrichtung auf dem Server, auf dem backsAIde läuft. Grundsätze:
- Du **prüfst** selbst (lesende Befehle). Befehle mit `sudo` **zeigst** du nur. Die Person führt sie
  selbst in einem eigenen Terminalfenster aus (nicht über dich: sudo fragt dort nach ihrem Passwort). Kein Passwort, keine Anmeldung, kein Zugangsschlüssel geht durch
  dich; frag nie danach.
- Nach jedem Schritt prüfen, dann erst weiter. Bei einem Fehler die Meldung erklären und den Schritt wiederholen.
- Nichts außer dem Beschriebenen ändern. debmatic, Homematic, SSH und die Firewall des Systems nicht anfassen.

## 0. Lage prüfen

1. System: `uname -m`, `cat /etc/os-release` (Linux nötig; Windows: auf Abschnitt 2 der Anleitung verweisen und dort aufhören).
2. backsAIde läuft: `systemctl is-active backsaide2` (Pi und Linux-Installer). Sonst fragen, wie der Server läuft.
3. Version ab 7.1: die Person liest sie im Browser auf der Seite „Über backsAIde und Export“ ab. Unter 7.1: erst
   aktualisieren.
4. Einrichtungsdateien suchen, in dieser Reihenfolge: `/usr/local/share/backsaide2/agenten-cockpit/`, ein entpacktes
   Linux-Paket (`agenten-cockpit/`), ein Quellcode-Ordner (`deploy/linux/`). Die Datei `install-agenten-cockpit.sh`
   muss darin liegen. Prüfe mit `ls -ld`, dass weder der Ordner noch die Dateien für andere Benutzer beschreibbar sind; sonst die
   Person darauf hinweisen und ihn nicht benutzen.

## 1. Claude Code für alle

Prüfen: `test -x /usr/local/bin/claude && /usr/local/bin/claude --version`.
Fehlt es, die Person in ihrem Terminal ausführen lassen (als normaler Benutzer, nicht als root):
```
curl -fsSL https://claude.ai/install.sh | bash
sudo install -m 0755 "$(readlink -f ~/.local/bin/claude)" /usr/local/bin/claude
```
Danach erneut prüfen.

## 2. Benutzer-Kennungen

Die Person schaut im Browser unter Einstellungen, Verwaltung, Mitglieder nach (16 Zeichen aus 0-9 und a-f). Prüfe
jede Kennung gegen `^[0-9a-f]{16}$`, bevor du sie in einen Befehl setzt.

## 3. Einrichtung

Zeige den Befehl mit dem gefundenen Ordner und den Kennungen; die Person führt ihn in ihrem Terminal aus:
```
cd <Ordner> && sudo sh install-agenten-cockpit.sh <Kennung> [<Kennung> …]
```
Danach prüfen:
- `test -x /usr/local/libexec/backsaide-term && echo Hilfsprogramm ok`
- `systemctl is-active backsaide-agents-net` (muss `active` sein)
- `grep -x claude /etc/backsaide/allowed-programs` oder der dort eingetragene Pfad
- `id bsu-<erste 12 Zeichen der Kennung>` je Person
Fehlt etwas, die letzte Meldung des Skripts mit der Person lesen und erklären.

## 4. Im Browser

Die Person erledigt (du erklärst nur):
1. Admin: Einstellungen, Erweiterungen, „Server-Admin: besondere Rechte“: beim Agenten-Cockpit die Personen anhaken.
2. Jede Person: Einstellungen, Erweiterungen, Agenten-Cockpit „Einschalten …“, Rechte bestätigen.
3. Befehlsliste (Strg+P), „Ansicht öffnen: Agenten-Cockpit“.
4. Im ersten Claude-Reiter: Anmelde-Link, auf claude.ai autorisieren, Code einfügen, „Yes, I trust this folder“.
5. „Skill-Paket einrichten“ und optional „Statuszeile“.

## 5. Abschluss

Fasse zusammen, was eingerichtet ist und was die Person noch selbst tun muss. Hinweis zum Datenschutz: Was Claude im
Cockpit liest, geht an Anthropic (USA); Notizen mit Daten anderer Menschen nur mit einem geschäftlichen Tarif.
