# Rechtsprüfung Paket 4.0.0 (Platzlizenz, Preise, Mac/Windows-Server), Stand 10.11.2026

> Hinweis: Rechteinhaber seit 19.11.2026 ist Timo Kaepplinger. Name und Bezeichnungen in diesem älteren Dokument wurden entsprechend angepasst.

Ergebnis: **GELB** (als Vorabversion zum Testen in Ordnung; vor dem ersten Verkauf die Auflagen 1 bis 3 erledigen). Keine Rechtsberatung; alle Rechtstexte bleiben Entwürfe. Gilt ergänzend zu den Prüfungen 2.4, 2.8 und 2.9.

## Gegenstand
- Lizenz mit Plätzen (3, 5, 10, 20, mehr auf Anfrage) statt einer Serverlizenz; Apps und Claude-Verbindungen belegen Plätze, der Browser nicht; Geräte über der Grenze nur Lesen.
- Neuer Reiter „Preise“ mit Platzhaltern „xxxx.xx Euro“; Bestellung per E-Mail an den Rechteinhaber.
- Neue Speicherung: Art des Geräts, „zuletzt benutzt“, bei Claude der freigebende Schlüssel.
- Neue Installer für Mac und Windows-Server: Zustimmung zu den Bedingungen von Let's Encrypt, Laden von Node.js von nodejs.org, eigener ACME-Code im Server.
- Geprüfte Dateien: `LICENSE.txt` (Nr. 3 d, 6), `DATENSCHUTZ.md`, `LIZENZEN.md`, `packages/ui/src/prices.ts`, `installer/mac/install.sh`, `installer/windows-server/install.ps1`.

## Befunde und Auflagen

1. **Preisangaben (gelb, vor Veröffentlichung der Preise).** § 3 Abs. 1 PAngV verlangt gegenüber Verbrauchern den Gesamtpreis (Text am 10.11.2026 auf gesetze-im-internet.de geprüft). Solange „xxxx.xx“ steht, wird mit keinem Preis geworben. Beim Einsetzen in `packages/ui/src/prices.ts`: Endpreis einschließlich Umsatzsteuer angeben, oder, falls der Rechteinhaber Kleinunternehmer ist, den Hinweis auf § 19 UStG (Wortlaut von § 19 UStG hier **nicht** geprüft). Ein Zusatz „einmalig, ohne Abo“ beugt Missverständnissen vor. **Offen für Timo / Steuerberatung:** Kleinunternehmer ja oder nein.

2. **Widerruf bei digitalen Inhalten (gelb, Ablauf fehlt).** Ein Lizenzcode ist ein digitaler Inhalt ohne Datenträger. Nach § 356 Abs. 6 Nr. 2 BGB (am 10.11.2026 geprüft) erlischt das Widerrufsrecht des Verbrauchers nur, wenn er ausdrücklich zugestimmt hat, dass vor Ablauf der Frist geliefert wird, seine Kenntnis vom Erlöschen bestätigt hat und eine Bestätigung nach § 312f BGB bekommen hat. Der Bestellweg per E-Mail hat dafür noch keine Vorlage. Abhilfe: Bestellvorlage mit Widerrufsbelehrung, den zwei Bestätigungen und einer Vertragsbestätigung auf dauerhaftem Datenträger (E-Mail genügt). **Offen für Anwalt:** genaue Belehrung und Muster, Informationspflichten nach Art. 246a EGBGB beim Verkauf per E-Mail (Ausnahme für reine Individualkommunikation nach § 312i Abs. 2 BGB hier nicht geprüft).

3. **Lizenztext Platzlizenz (gelb, Transparenz).** `LICENSE.txt` Nr. 3 d erklärt jetzt, was einen Platz belegt (App, Claude-Verbindung je Claude-Konto, nicht der Browser), was bei voller Lizenz passiert (neue Geräte nur Lesen) und dass ältere Lizenzen ihren Umfang behalten. Das ist verständlich und benachteiligt Bestandskunden nicht (§ 307 Abs. 1 S. 2 BGB, Wortlaut hier nicht erneut abgerufen). Restpunkt: Die Regel „die zuerst verbundenen Geräte behalten die Plätze“ sollte auch auf der Bestellseite stehen, nicht nur im Lizenztext. **Offen für Anwalt:** Gesamttext weiter als Entwurf geprüft lassen (seit 2.4 unverändert offen).

4. **Datenschutz (grün, Text angepasst).** Neu gespeichert werden Geräteart, erste und letzte Nutzung (auf eine Stunde genau) und der freigebende Schlüssel einer Claude-Verbindung, nur verschlüsselt auf dem Server des Kunden, nichts an den Rechteinhaber. Zweck (Plätze zählen, tote Verbindungen finden) und Löschung beim Entfernen des Schlüssels stehen in `DATENSCHUTZ.md`. Verantwortlich ist der Betreiber des Servers, wie bisher. Neu im Datenschutztext: Let's Encrypt (Domain, IP-Adresse, freiwillige E-Mail, öffentliche Zertifikatsprotokolle), nodejs.org und GitHub beim Einrichten von Mac und Windows-Server.

5. **Let's Encrypt und Node.js (grün).** Der Mac- und der Windows-Installer fragen vor dem Zertifikat ausdrücklich nach der Zustimmung zu den Bedingungen von Let's Encrypt und nennen den Link zu deren Dokumenten; ohne Ja bricht der direkte Weg ab. Node.js (MIT) wird nicht mitgeliefert, sondern bei Bedarf von nodejs.org geladen und per SHA-256 geprüft; das steht in `LICENSE.txt` Nr. 6 und `LIZENZEN.md`. Für das Zertifikat wird keine Fremdsoftware geladen (eigener ACME-Code). acme.sh steckt jetzt auch im Linux-Paket; `LIZENZEN.md` nennt das (GPL-3.0, unverändertes Quellarchiv).

6. **Cyber Resilience Act und Produkthaftung (gelb, unverändert offen).** Zwei neue Plattformen erhöhen die Pflege. Updates bleiben signiert. Meldestelle für Sicherheitslücken und Produkthaftpflicht-Versicherung (neues Produkthaftungsgesetz ab 09.12.2026) wie in 2.4 offen für Timo.

7. **Marken (grün, erledigt).** Neu genannt: Let's Encrypt (ISRG), Node.js (OpenJS Foundation), Microsoft IIS, Apple macOS sowie die Webserver nginx, Apache, Caddy, Traefik, nur beschreibend. Alle stehen jetzt im Markensatz von `LIZENZEN.md` mit dem Hinweis „keine Verbindung“ (Inhaberangaben der Webserver-Marken nicht einzeln geprüft).

## Nicht geprüft
- § 19 UStG, § 307 BGB und § 312i BGB nicht am aktuellen Wortlaut abgerufen (oben gekennzeichnet).
- Nutzungsbedingungen (Subscriber Agreement) von Let's Encrypt im Einzelnen.
- Lizenzbedingungen von Microsoft für URL Rewrite und ARR (der Kunde installiert sie selbst).
- Steuerliche Fragen des Verkaufs ins Ausland (OSS).
