# Rechtsprüfung 7.5.1

Stand: 24.11.2026 · Umfang: Korrekturen aus dem Installer-Test (Absturz Graph/PDF, WebSocket hinter Webservern,
Agent-Neustart, 404 für unbekannte Adressen), Claude-Verbindungen (Namen, Rechte beim Neuverbinden, Umbenennen,
Entfernen), Hinweis zum Agenten-Cockpit, Linux-Installer (Webserver-Prüfung, nginx-Einrichtung mit certbot,
DNS-Prüfung für Let's Encrypt, Warnung bei fremdem Server unter der Domain), Deinstaller. Keine Rechtsberatung, eine
sorgfältige Prüfung nach deutschem und EU-Recht. Die Datenschutztexte bleiben Entwürfe (`LEGAL_TEXT_VERSION`
`2026-11-24-entwurf`), Anwaltsdurchsicht steht vor der Veröffentlichung an.

## 1. Datenschutz (DSGVO)

- **Claude-Verbindungen, Name:** Der neue Name enthält den von Claude bei der Anmeldung gemeldeten Programmnamen, den
  Zeitpunkt und den Namen des bestätigenden eigenen Geräts. Keine neuen Daten, nur eine andere Zusammenstellung von
  Daten, die der Server schon hatte; sichtbar nur der Person selbst (und Admins in der Geräteübersicht wie bisher).
  „Verbunden am“ und „zuletzt benutzt“ waren schon gespeichert. Datenminimierung (Art. 5 Abs. 1 lit. c) gewahrt.
- **Rechte beim Neuverbinden:** Übernommen werden nur die Regeln der Verbindung, die dieselbe Person mit demselben
  Gerät ersetzt. Geteilte Tresore bleiben für Claude aus, solange die Person sie nicht selbst geöffnet hat; eine
  Regel der Person gilt nach dem Neuverbinden weiter, wie sie es eingestellt hat. Das entspricht dem Willen der Person
  und ist keine neue Übermittlung an Anthropic ohne ihr Zutun. Rechtsgrundlage bleibt wie bisher. Erfüllt.
- **Entfernen einer Verbindung:** sperrt den Schlüssel sofort; damit kann die Person die Übermittlung an Anthropic
  jederzeit beenden (Art. 21 sinngemäß, Steuerbarkeit). Verbessert.
- **Installer, DNS-Prüfung:** freiwillig, der API-Schlüssel des DNS-Anbieters ist ein Zugangsdatum der Person. Er wird
  nicht angezeigt, nicht protokolliert, nur an acme.sh übergeben und von acme.sh in einer Datei nur für root
  gespeichert (Art. 32 Sicherheit). Der Anbieter erhält einen Prüfeintrag. Im Datenschutztext ergänzt.
- **Installer, nginx und certbot:** nur auf ausdrücklichen Wunsch; certbot meldet sich ohne E-Mail an, Zustimmung zu
  den Nutzungsbedingungen von Let's Encrypt wird im Installer ausdrücklich abgefragt (kein vorausgefülltes Ja). Im
  Datenschutztext ergänzt. Dabei aufgefallen und mit erledigt: Der Linux-Installer (Let's Encrypt, nodejs.org) fehlte
  bisher im Datenschutztext ganz.
- **Domain-Prüfung:** ein einzelner Abruf der eigenen Domain, keine personenbezogenen Daten Dritter. Erwähnt.
- **404 statt Startseite:** keine Daten betroffen; weniger Fehlalarme in Protokollen. Kein Thema.
- **Deinstaller:** löscht Daten nur nach doppelter ausdrücklicher Bestätigung; Standard ist Behalten. Löscht
  gespeicherte Zugangsdaten (acme.sh, DNS-Schlüssel) immer mit, weil sie ohne das Programm keinen Zweck mehr haben
  (Speicherbegrenzung, Art. 5 Abs. 1 lit. e). Erfüllt.

## 2. Verbraucher- und Produktrecht

- **Produkthaftung (neues ProdHaftG ab 09.12.2026) und Updatepflicht (§ 327f BGB) bei späterem Vertrieb:** 7.5.1 ist
  eine Fehlerbehebung mit einem schweren Fund (Seite wird leer) und einem wichtigen (Live-Verbindungen hinter
  Webservern). Dass solche Fehler gefunden, offen dokumentiert (CHANGELOG, Versionsnotiz) und mit Tests abgesichert
  werden, entspricht der erwartbaren Sorgfalt. Der neue Browser-Rundgang und der Test hinter nginx gehören in die
  Freigabe künftiger Versionen.
- **CRA (Meldepflichten seit 11.09.2026):** keine ausgenutzte Schwachstelle; der „/id_rsa 200“-Eintrag war die
  Startseite, kein Leck (nachgemessen). Keine Meldung nötig.

## 3. Fremdbestandteile und Lizenzen

- Neu genutzt werden nur Systempakete auf dem Server des Kunden (nginx, certbot aus den Paketquellen, auf Wunsch) und
  die schon mitgelieferten DNS-Module von acme.sh 3.1.6 (GPL-3.0, liegt dem Paket bereits bei, Lizenzhinweis vorhanden
  in LIZENZEN.md). Nichts Neues wird mitgeliefert. Kein Lizenzthema.
- Agentic OS (Sebastian Kauffmann, MIT) betrifft 7.6.0, nicht 7.5.1; dort eigene Prüfung.

## 4. Ergebnis

Zulässig. Ergänzt: Datenschutztext (Linux-Installer, DNS-Prüfung, nginx/certbot). Offen wie bisher: Anwaltsdurchsicht
der Entwürfe vor Veröffentlichung.
