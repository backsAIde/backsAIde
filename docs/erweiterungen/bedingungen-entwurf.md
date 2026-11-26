# Bedingungen für Erweiterungen (ENTWURF, nicht anwaltlich geprüft)

Stand: 19.11.2026, backsAIde 6.9.0. Entwurf zur Vorbereitung; vor einer Veröffentlichung von Fremd-Erweiterungen (7.x)
anwaltlich prüfen lassen. Hintergrund: Der Besitzer hat am 19.11.2026 entschieden, backsAIde als Open Source unter der
**GNU Affero General Public License, Version 3 (AGPL-3.0)** zu veröffentlichen. Das Lizenzcode-System wird in einem
späteren Paket entfernt, nicht in 6.9. Diese Bedingungen sind so geschrieben, dass sie zur AGPL-3.0 passen: Sie regeln
nur den Betrieb und die Bereitstellung von Erweiterungen, nicht die Rechte am Programmcode, die allein die AGPL-3.0
regelt (eine zusätzliche Einschränkung des Programmcodes wäre nach § 7 AGPL-3.0 unwirksam bzw. entfernbar).

## A. Für Betreiber und Personen, die Erweiterungen einschalten

1. **Mitgelieferte Erweiterungen.** backsAIde bringt eigene Erweiterungen mit (6.9: Wortzahl, Fußnoten, Aufgaben,
   Tabellen bearbeiten, Agenten-Werkbank). Sie gehören zum Programm und stehen unter derselben Lizenz wie backsAIde.
2. **Eingeschränkter Modus.** Ab Werk läuft in keinem Tresor eine Erweiterung. Eine Erweiterung läuft erst, wenn ein
   Besitzer des Tresors sie mit ihren erklärten Rechten bestätigt hat.
3. **Rechteerklärung.** Jede Erweiterung erklärt im Manifest abschließend, was sie darf (Ordner lesen/schreiben,
   Verzeichnis, Oberfläche, Netz zu genannten Rechnern, Geheimnisse, Zeitpläne, Terminal, Programme, Agenten-Ordner).
   Der Rechtedialog zeigt diese Rechte vollständig in verständlicher Sprache. Mit der Bestätigung entscheidet der
   Besitzer, dass die Erweiterung diese Daten im Tresor verarbeiten darf; er ist dafür gegenüber den Personen im
   Tresor verantwortlich (bei nicht rein privater Nutzung als Verantwortlicher im Sinne der DSGVO).
4. **Besondere Rechte** (Terminal, Programme, Agenten-Ordner) gibt nur der Server-Admin frei, je Erweiterung und Person.
   Wer sie freigibt, gibt der Person über die Erweiterung die Macht eines Systemkontos auf dem Server (unter Linux ein
   eigenes, abgeschottetes Konto je Person; ohne diese Trennung die Macht des Server-Programms selbst, mit Zugriff auf
   dessen Daten). Das ist nur für vertrauenswürdige Personen und Erweiterungen gedacht.
5. **Fremde Dienste.** Startet eine Person über eine Erweiterung ein fremdes Programm (zum Beispiel Claude Code), gelten
   dafür allein die Bedingungen dessen Anbieters. Jede Person meldet sich mit ihrem eigenen Konto an; ein Konto für
   mehrere Personen zu teilen, kann gegen die Bedingungen des Anbieters verstoßen (ungeprüft für den Einzelfall).
6. **Haftung.** backsAIde wird unter der AGPL-3.0 ohne Gewährleistung bereitgestellt (Abschnitte 15 und 16 der
   AGPL-3.0), soweit gesetzlich zulässig. Unberührt bleiben zwingende gesetzliche Haftung, insbesondere bei Vorsatz,
   grober Fahrlässigkeit, Verletzung von Leben, Körper oder Gesundheit und nach dem Produkthaftungsgesetz, sowie Rechte
   von Verbrauchern bei entgeltlich bereitgestellten digitalen Produkten (§§ 327 ff. BGB, falls einschlägig).
   Hinweis zur Prüfung: Ein vollständiger Ausschluss in AGB gegenüber Verbrauchern wäre nach § 309 Nr. 7 BGB unwirksam;
   die Formulierung „soweit gesetzlich zulässig“ und die Ausnahmen sind deshalb Pflicht (Norm nicht live nachgelesen,
   anwaltlich prüfen).

## B. Für spätere Fremd-Erweiterungen (Vorbereitung 7.x)

1. **Manifest wahr und vollständig.** Wer eine Erweiterung anbietet, erklärt alle Rechte, die sie nutzt, und nutzt
   keine Lücke, um mehr zu tun. Das Netz nur zu den genannten Rechnern, Geheimnisse nur zu dem genannten Zweck.
2. **Beschreibung der Datenflüsse.** Jede Erweiterung, die Daten an einen Rechner sendet, beschreibt, welche Daten wohin
   gehen und wofür; der Anbieter des Rechners und seine Datenschutzhinweise werden genannt.
3. **Keine Schadfunktionen**, keine Werbung oder Nachverfolgung ohne ausdrückliche Einwilligung, keine Verschleierung
   des Codes, keine Nachahmung von Teilen der App (Rahmen, Dialoge, Anmeldung).
4. **Lizenz der Erweiterung.** Die Erweiterung trägt eine eigene, angegebene Lizenz. Ob eine Erweiterung, die nur über
   die erklärte Schnittstelle (Nachrichten im Rahmen bzw. in der Sandbox) mit backsAIde spricht, ein abgeleitetes Werk
   im Sinne der AGPL-3.0 ist, ist offen und vor 7.x zu klären (ungeprüft).
5. **Prüfung und Entfernung.** Der Betreiber des Verzeichnisses darf Erweiterungen prüfen, ablehnen, sperren und aus
   dem Verzeichnis nehmen, besonders bei Sicherheitsproblemen. Ein Server-Admin kann jede Erweiterung jederzeit
   ausschalten.
6. **Haftung des Anbieters** für Inhalte und Funktionen seiner Erweiterung; Freistellung des Verzeichnis-Betreibers bei
   Rechtsverletzungen der Erweiterung (Formulierung anwaltlich ausarbeiten).
7. **Sicherheitslücken** meldet der Anbieter unverzüglich; Pflichten nach dem Cyber Resilience Act (Verordnung (EU)
   2024/2847) für Anbieter, die ihre Erweiterung gewerblich bereitstellen, sind vor 7.x zu prüfen (ungeprüft).

## C. Offene Punkte (vor Veröffentlichung)

- Wortlaut der Gewährleistungs- und Haftungsklausel gegenüber Verbrauchern (§ 309 Nr. 7, §§ 327 ff. BGB) und
  Produkthaftung (neues ProdHaftG, Software als Produkt) anwaltlich prüfen.
- Verhältnis AGPL-3.0 und Erweiterungen Dritter (abgeleitetes Werk, Netzwerk-Klausel § 13 AGPL-3.0 für Betreiber, die
  backsAIde verändert anbieten).
- Datenschutz: Rolle des Verzeichnis-Betreibers, falls Erweiterungen über ein zentrales Verzeichnis kommen.
- Bedingungen von Anthropic für Claude Code in einer Mehrbenutzer-Umgebung (eigene Anmeldung je Person).

Keine Rechtsberatung.
