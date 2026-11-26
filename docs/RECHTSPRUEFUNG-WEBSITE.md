# Sicherheits- und Rechtsprüfung Webseite backsaide.de (Coming soon), Stand 10.11.2026

Ergebnis: **GELB, nach Abhilfe grün für die Ankündigungsseite.** Keine Rechtsberatung. Unabhängige Gegenkontrolle durch einen eigenen Prüf-Agenten (nur lesend), Befunde danach behoben.

## Sicherheit
- Statische Seite, kein Backend, keine Formulare, keine Cookies, keine Fremdquellen. JavaScript nutzt nur `textContent` (kein XSS-Weg).
- Strenge CSP (`default-src 'none'`), lokal mit echtem Header getestet: keine Verstöße in der Konsole. Inline-Style entfernt.
- **Behoben (HOCH):** nginx hätte in Port-80-, www- und Fehlerprotokoll volle IP, Referrer und Browser-Kennung gespeichert. Jetzt alle Blöcke mit gekürztem Protokollformat, Fehlerprotokoll nur `crit`, `log_not_found off`, Default-Server ohne Protokoll.
- **Behoben (HOCH):** Caddy rotiert nur nach Größe, 7 Tage wären nicht einzuhalten gewesen. Caddy schreibt jetzt gar kein Zugriffsprotokoll.
- **Behoben (HOCH):** Ersteinrichtung mit certbot wäre an fehlenden Zertifikaten gescheitert. Anleitung: erst Port 80, dann `certbot certonly --webroot`, dann 443.
- **Behoben (MITTEL):** `http2 on;` gibt es erst ab nginx 1.25.1, jetzt `listen 443 ssl http2`. IPv6-Kürzung erkennt jetzt auch `::`-Schreibweise (/32).
- logrotate 6 + aktuelle Datei = höchstens 7 Tage.

## Recht
- Impressum (§ 5 DDG): vollständig bis auf **USt-/W-IdNr., falls vorhanden** (Entscheidung Rechteinhaber, Platzhalter-Kommentar in `impressum.html`). **Offen:** zweiter schneller Kontaktweg (Telefon) wird von Gerichten teils verlangt.
- Datenschutz (Art. 13 DSGVO): Pflichtangaben vorhanden; ergänzt: keine Drittlandübermittlung, Widerspruchsrecht Art. 21 abgesetzt, realistisches Löschversprechen (Posteingang/Gesendet, Bcc). IONOS- und LfDI-RLP-Adressen geprüft. **Offen:** AV-Vertrag im IONOS-Konto abschließen.
- Werbeaussagen (UWG): „niemand kann lesen, auch der Hersteller nicht“ entschärft. Plattformen als „geplante Fassungen“ gekennzeichnet, weil Mac, Windows-Server und iPhone noch nicht auf echter Hardware geprüft sind. Übrige Aussagen mit Code und Anleitung belegt.
- Marken: Sammelhinweis für alle genannten Produktnamen; „Eigentum des Rechteinhabers“ ersetzt durch neutrale Namensnutzung (keine Marke eingetragen).
- robots.txt sperrt Impressum/Datenschutz nicht mehr (`noindex` bleibt).
- VSBG-Satz und § 18 MStV: nicht zwingend, unschädlich. Kein Link zur EU-OS-Plattform (abgeschaltet 20.07.2025).

## Vor dem Veröffentlichen (Meister)
1. SSH auf dem IONOS-Cloudserver prüfen, DNS auf den Server zeigen lassen.
2. Postfach info@backsaide.de einrichten und testen.
3. AV-Vertrag IONOS, USt-ID-Frage, Telefon im Impressum entscheiden.
4. Auf dem Server `nginx -t` bzw. `caddy validate` (hier nicht installiert, nicht getestet).
