# Rechtsprüfung 7.1 „Agenten-Cockpit“ (eigene Kurzprüfung, keine Rechtsberatung)

Stand 21.11.2026. Geprüft: Urheberrecht am Vorbild, Datenschutz (DSGVO), Nutzungsbedingungen von Anthropic,
Produkthaftung/Zeitplan. Vor der Veröffentlichung gehört alles mit Lizenz- und Haftungsbezug zum geplanten Anwaltstermin.

## 1. Vorbild „Agentic OS“ (Obsidian-Plugin, MIT, Sebastian Kauffmann)

- Aus dem Original wurde **nur die Funktionsliste** aus der öffentlichen README übernommen (Abgleich in
  `.planning/neuansatz/33-plan-agenten-cockpit.md`). Kein Code, keine Texte, keine Gestaltung, keine Kursinhalte.
  Funktionen und Ideen sind urheberrechtlich nicht geschützt. Selbst eine Code-Übernahme wäre unter MIT mit
  Lizenzhinweis erlaubt, ist aber nicht geschehen.
- Der Name „Agentic OS“ wird nicht verwendet (Kurs- und Produktname eines Dritten, mögliches Kennzeichen). Eigener Name:
  „Agenten-Cockpit“. Kein Hinweis auf den Kurs in Programm oder Website.

## 2. Datenschutz

- **Neue Datenflüsse:** Was Claude im Cockpit an Notizen liest oder sucht, geht an Anthropic (USA). Hinweis steht
  (a) im Cockpit bei jedem neuen Claude-Reiter, (b) in DATENSCHUTZ.md (Abschnitt Agenten-Cockpit), (c) im Handbuch.
  Jede Person entscheidet selbst, ob sie das Cockpit nutzt und was sie Claude aufträgt; der Admin gibt es nur frei.
- **Neue gespeicherte Daten:** je Person ein Schlüssel „Agenten-Cockpit“ (verschlüsselt in den Erweiterungsdaten, als
  Gerät in der Geräteliste sichtbar, widerrufbar, wird mit der Person gelöscht), eine Verbindungsdatei im eigenen
  Bereich der Person auf dem Server, Protokolleinträge „Ablösen/Wiederanschluss/Schlüssel angelegt“ ohne Inhalt.
  Speicherbegrenzung: abgelöste Sitzungen höchstens 30 Minuten.
- **Auskunft (Art. 15):** Der Schlüssel erscheint als Gerät in der Auskunftsdatei (ohne Geheimnis).
- **Backend-Regel des Rechteinhabers:** Schlüssel, Claude-Anmeldung und Einstellungen liegen nur auf dem Server;
  der Browser bekommt nur Bildschirmausgabe.

## 3. Nutzungsbedingungen von Anthropic

- Jede Person meldet sich im eigenen Bereich mit ihrem **eigenen** Claude-Konto an (`/login`); backsAIde meldet niemanden
  an und teilt kein Konto. Hinweis für Admins (Handbuch): ein Claude-Konto nicht für mehrere Personen verwenden.
- backsAIde startet nur das offizielle Programm Claude Code mit dessen eigenen Optionen (`--mcp-config`, `--agent`,
  bei geplanten Läufen `--allowedTools mcp__backsaide`); keine Umgehung von Grenzen oder Bedingungen.

## 4. Produkthaftung / Zeitplan

- Neue Funktion vor dem Freeze am 1.12.2026 und vor der geplanten Veröffentlichung vor dem 9.12.2026 (alte
  Produkthaftungsrichtlinie, siehe Obsidian „backsAIde Rechtslage 9. Dezember“). Nach der Veröffentlichung nur noch
  Pflege und Sicherheit.
- Gewährleistungsausschluss der AGPL gilt unverändert; das Cockpit ist als Werkzeug mit besonderen Rechten
  gekennzeichnet und nur nach Admin-Freigabe nutzbar.

## 5. Nachprüfung 21.11.2026 abends (ganzer 7.1-Stand, mit Originalquellen)

Geprüft an: code.claude.com/docs/en/legal-and-compliance (selbst abgerufen), anthropic.com/legal/consumer-terms (gültig
ab 8.10.2025), anthropic.com/privacy (10.9.2026), anthropic.com/legal/data-processing-addendum, Teilnehmerliste
dataprivacyframework.gov (über Datenanbieter abgefragt, mit Gegenprobe Microsoft; von mehreren unabhängigen Quellen
bestätigt), EUR-Lex VO 2024/1689 (KI-VO) und 2024/2847 (CRA).

- **Anthropic, Anmeldung:** Anthropic verbietet Drittprogrammen, eine Claude.ai-Anmeldung anzubieten oder
  Abo-Zugangsdaten zu sammeln, zu speichern oder durchzuleiten, erlaubt aber ausdrücklich, dass sich eine Person „to the
  unmodified Claude Code binary with their own Claude subscription“ anmeldet, auch wenn eine Plattform Claude Code
  bereitstellt. backsAIde startet das unveränderte Programm, die Person meldet sich selbst an, backsAIde liest und
  speichert keine Claude-Zugangsdaten (im Code geprüft: kein Zugriff auf die Anmeldedatei; „claudeSecrets“ ist nur ein
  Rechte-Schalter). **Passt.**
- **Anthropic, gehostete Installation (offen, Anwalt):** „preinstalling or running Claude Code in your products or
  services (e.g. in hosted sandboxes …) requires agreeing to our Commercial Terms“. Ob das den Herausgeber einer
  kostenlosen Selbsthoster-Software trifft oder nur den Betreiber, der den Server für andere bereitstellt, ist offen.
  backsAIde installiert Claude Code nicht selbst mit (der Admin installiert es); der Pi-Installer lädt es auf Wunsch
  vom Anbieter.
- **Anthropic, Namen:** Anthropic erlaubt die sachliche Aussage, dass ein Produkt Claude Code ausführt, aber nicht
  „Claude Code“ oder „Anthropic“ als Teil eines eigenen Funktionsnamens. **Behoben:** „Geplanter Claude-Lauf“ heißt
  jetzt „Geplanter Agenten-Lauf (Claude Code)“. Andere Stellen nennen Claude nur beschreibend (Knopf „+ Claude“,
  „Claude-Verbindung“ für den Konnektor); Markenhinweis steht im README.
- **Anthropic, geplante Läufe mit Abo:** nicht ausdrücklich verboten; die Doku beschreibt `claude -p` auch für
  geplante Aufgaben. Abo-Grenzen gelten für „ordinary, individual usage“. **Ergänzt:** Hinweis in der Anleitung, einen
  gemächlichen Abstand zu wählen. Graubereich, Risiko trägt die Person mit ihrem Konto.
- **Datenschutz, Drittland:** Anthropic ist **nicht** im EU-US-Datenschutzrahmen; Übermittlung laut Anthropic über
  Standardvertragsklauseln. Für Free/Pro/Max gibt es keinen Auftragsverarbeitungsvertrag. **Ergänzt** in DATENSCHUTZ.md:
  Hinweis auf fehlende Zertifizierung, eigene Anmeldung, und dass Notizen mit Daten anderer Menschen nur mit
  geschäftlichem Tarif an Claude gehen sollten. Verantwortlich für die Notizen bleibt der Betreiber des Servers.
- **Vorlesen:** nur Stimmen auf dem Gerät; Android-Code nimmt nur installierte Stimmen ohne Netz
  (`isNetworkConnectionRequired`, `KEY_FEATURE_NOT_INSTALLED` geprüft). Steht in DATENSCHUTZ.md. **Passt.**
- **Diktat / Strg+V:** backsAIde nimmt nichts auf; Diktat macht das Programm des Geräts. Kein neuer Datenfluss. **Passt.**
- **KI-Verordnung Art. 50:** gilt seit 2.8.2026 (Art. 113). backsAIde ist nicht Anbieter des KI-Systems, sondern startet
  Claude Code. Art. 50 Abs. 4 Unterabs. 2 betrifft nur Texte, die zur Information der Öffentlichkeit veröffentlicht
  werden; private Ergebnisse in „Agenten/Läufe.md“ fallen nicht darunter. **Keine Pflicht.**
- **Cyber Resilience Act:** Meldepflichten aus Art. 14 gelten seit 11.9.2026 (Art. 71 Abs. 2), die übrigen Pflichten ab
  11.12.2027. Nicht monetarisierte freie Software gilt nach Erwägungsgrund 18 nicht als kommerzielle Tätigkeit.
  Meldeweg für Lücken: sicherheit@backsaide.de (seit 21.11.2026; SECURITY.md, Impressum, App, security.txt der Website);
  vorher info@backsaide.de. Sobald Geld fließt (Spenden mit Gegenleistung, Verkauf),
  neu prüfen.
- **Fremdbausteine:** neu in 7.1 nur xterm.js 6.0.0 und addon-fit 0.11.0 (MIT), in LIZENZEN.md und in allen Paketen.
  node-pty wird nicht mitgeliefert. **Passt.**

## Ergebnis

Gelb, mit den heutigen Ergänzungen veröffentlichungsfähig. Keine Hindernisse gefunden. Offen für den Anwalt: Haftung bei Schäden durch einen Agenten, der mit den Rechten einer
Person Notizen ändert (Hinweis „Claude handelt mit deinen Rechten“ ist vorhanden), die Lizenzfrage insgesamt und ob die
Commercial Terms von Anthropic für Betreiber gelten, die Claude Code auf ihrem Server für andere bereitstellen.
