# Rechtsprüfung 5.0.0 (Sicherung, Wiederherstellung, QR-Kopplung)

Stand 11.11.2026. Keine Rechtsberatung; Entwurf, vor Veröffentlichung anwaltlich prüfen lassen.

**Ergebnis: grün** nach zwei kleinen Ergänzungen (unten erledigt).

## Geprüft

1. **Haftung für Datenverlust (LICENSE.txt Abschnitt 7).** § 309 Nr. 7 BGB verbietet in AGB den Ausschluss der Haftung bei Verletzung von Leben, Körper, Gesundheit und bei grobem Verschulden (Text geprüft auf gesetze-im-internet.de, 11.11.2026). Abschnitt 7 lässt beides unberührt; die Begrenzung bei Datenverlust gilt nur für einfache Fahrlässigkeit („soweit er auch bei regelmäßiger Datensicherung eingetreten wäre“). Die neuen Sätze (Betreiber verantwortlich für Sicherungen, kein Generalschlüssel, Server-Sicherung ersetzt keine Kopie an einem anderen Ort) sind Hinweise, kein weiterer Haftungsausschluss. Gesetzliche Mängelrechte und § 327f BGB (Aktualisierungen) bleiben unberührt. Unkritisch.
2. **DSGVO, Löschung in Sicherungen (Art. 17).** Die Löschpflicht erfasst auch Sicherungskopien (Orientierungshilfe Recht auf Löschung des BayLfD; SDM-Baustein 60 „Löschen und Vernichten“), muss aber nicht in jeder Kopie zeitgleich erfolgen. Der Datenschutzhinweis nennt jetzt offen, dass gelöschte Notizen bis zu 14 Sicherungen lang erhalten bleiben, und wie man sie sofort entfernt (Sicherungsdateien löschen). **Ergänzt.** Verantwortlich ist der Betreiber, nicht der Rechteinhaber (sie hat keinen Zugriff).
3. **DSGVO, Sicherheit (Art. 32 Abs. 1 Buchst. c).** Die Sicherung dient der raschen Wiederherstellung der Verfügbarkeit; die Dateien bleiben verschlüsselt, nur die ohnehin öffentlichen Impressumsdaten und die versiegelten Schlüsseleinträge liegen lesbar darin. Einrichtungscode und Schlüssel beim Wiederherstellen werden nur im Arbeitsspeicher geprüft. Im Datenschutzhinweis beschrieben.
4. **Datenflüsse.** Keine neuen Netzzugriffe nach außen: Sicherung bleibt auf dem Gerät oder geht an den angemeldeten Browser; QR-Kopplung nutzt keinen Dienst Dritter, der Code steht im #-Teil und erreicht den Server nicht. Im Datenschutzhinweis beschrieben.
5. **Marke „QR Code“ (DENSO WAVE).** Hinweis „keine Verbindung“ steht schon in LIZENZEN.md und LICENSE.txt Nr. 6; der Begriff wird nur beschreibend benutzt (§ 23 MarkenG). LIZENZEN.md nennt jetzt auch den neuen Zweck von qrcode-generator (MIT). **Ergänzt.**
6. **Unverändert seit 4.x:** Produkthaftung (neues ProdHaftG ab 09.12.2026, Produkthaftpflicht empfohlen), Cyber Resilience Act (Meldestelle, signierte Updates vorhanden), Barrierefreiheit, KI-Verordnung: durch 5.0.0 nicht berührt.

## Offen

- Gesamttexte (Datenschutz, Nutzungsbedingungen, Lizenzmodell 5 Plätze frei) vor der Veröffentlichung anwaltlich prüfen lassen.
- Alte Lizenztexte (3/5/10/20 Plätze, „nach Test nur Lesen“) in Installern, Handbüchern und Website noch angleichen (Release-Aufgabe).

## Nachtrag 11.11.2026: Signaturprüfung bei jedem Start

- Neu: Das Programm startet auf allen Wegen nur mit gültiger Signatur des Rechteinhabers (Prüfung vor jedem Start, Prüfprogramm und öffentlicher Schlüssel außerhalb der Reichweite des Dienstes).
- Rechtlich: keine neue Datenverarbeitung, keine Netzzugriffe (Datenschutzhinweis unverändert richtig). Stärkt die Pflicht zum Schutz der Integrität nach Cyber Resilience Act (VO 2024/2847, Anhang I Teil I, ab 11.12.2027 voll anwendbar) und die Sicherheit der Verarbeitung (Art. 32 DSGVO). Kein Einfluss auf Haftungs- und Lizenztexte. Ergebnis: grün.

## Nachtrag 12.11.2026 (Version 5.1.0): Anzahl der Sicherungen einstellbar, Löschangebot

- Neu: Anzahl der automatischen Sicherungen einstellbar (1 bis 60, Standard 14); Sicherungen älter als 7 Tage (einstellbar, 0 = nie) werden zum Löschen angeboten, gelöscht wird nur nach Zustimmung des Betreibers, die neueste bleibt immer.
- DSGVO: Unterstützt Speicherbegrenzung und Löschung (Art. 5 Abs. 1 Buchst. e, Art. 17); der Betreiber kann die Aufbewahrung in Sicherungen jetzt selbst kürzen. Zielkonflikt mit Art. 32 Abs. 1 Buchst. c (Wiederherstellbarkeit) bleibt Entscheidung des Betreibers, die neueste Sicherung kann nicht über das Angebot gelöscht werden. Datenschutzhinweis angepasst (Anzahl einstellbar, `backup-config.json` ohne Inhalte). Keine neuen Datenflüsse.
- Haftung (LICENSE.txt Abschnitt 7): unverändert passend, der Betreiber bleibt für seine Sicherungen verantwortlich; das Löschen erfolgt nur auf seine ausdrückliche Bestätigung.
- Ergebnis: grün.

## Nachtrag 12.11.2026 (Version 5.2.0): Ordner in der Skill-Bibliothek

- Neu: Der Betreiber ordnet Skills in eigene Ordner (nur Ordnung, verschlüsselt im Katalogeintrag gespeichert); Claude sieht weiterhin alle eingeschalteten Skills, jetzt mit Ordnername.
- DSGVO: Ordnernamen sind Inhalte des Betreibers wie Notizen; sie gehen nur an ein KI-System, das der Betreiber selbst verbindet (Art. 6 Abs. 1 Buchst. b, Auftrag des Betreibers). Datenschutzhinweis „KI-Anbindung“ ergänzt: Notizen und Skills, beim Katalog Name, Beschreibung und Ordner. Keine neuen Datenflüsse zu Dritten, nichts an den Rechteinhaber.
- Urheberrecht: Übernahme der Ordnerstruktur aus einer ZIP-Datei ändert nichts an den bestehenden Hinweisen (nur eigene oder frei lizenzierte Skills importieren, Lizenzangaben bleiben erhalten). Router-Skill bleibt MIT, nur ein Satz ergänzt.
- Ergebnis: grün.

## Nachtrag 12.11.2026 (Version 5.3.0): Impressum bei Privatpersonen nicht mehr automatisch öffentlich

- Neu: Bei „Privatperson“ werden Name, Anschrift und E-Mail ab Werk nicht veröffentlicht (öffentlich nur „Privater Server“); ein Haken bei der Einrichtung oder später im Browser schaltet das Impressum ein. Firma oder Verein: immer öffentlich. Vor 5.3 eingerichtete Server bleiben öffentlich, bis umgeschaltet wird.
- § 5 Abs. 1 DDG (Wortlaut geprüft auf gesetze-im-internet.de, 12.11.2026): Pflicht nur für „geschäftsmäßige, in der Regel gegen Entgelt angebotene digitale Dienste“.
- § 18 Abs. 1 MStV (Wortlaut geprüft auf rv.hessenrecht.hessen.de, 12.11.2026): Name und Anschrift für Telemedien, die „nicht ausschließlich persönlichen oder familiären Zwecken dienen“, auch ohne Geschäft. Deshalb sagen Einrichtung, Einstellung, Handbuch und der Text der Impressum-Seite: Impressum nötig, sobald der Server nicht nur dem Betreiber und seiner Familie dient (Freunde, Verein, Kunden). Die Entscheidung trifft der Betreiber; die Software warnt, verhindert aber nichts. Ob ein nur nach Anmeldung nutzbarer Server überhaupt ein Telemedium mit Impressumspflicht ist, bleibt offen (Gegenstand anwaltlicher Prüfung); der Text ist vorsichtig formuliert.
- DSGVO: Weniger Veröffentlichung personenbezogener Daten (Art. 5 Abs. 1 Buchst. c, Datenminimierung); die Klartextkopie auf der Platte und in Sicherungen enthält bei privaten Servern keine Anschrift mehr. Datenschutzseite nennt bei privaten Servern den „privaten Betreiber“; bei rein persönlicher oder familiärer Nutzung gilt die DSGVO ohnehin nicht (Art. 2 Abs. 2 Buchst. c).
- Ergebnis: grün.

## Nachtrag 12.11.2026 (Version 5.3.1): „5 Geräte sind immer kostenlos“ ganz oben in den Handbüchern

- Aussage abgeglichen mit LICENSE.txt Abschnitt 3 b und d (dauerhaft ohne Entgelt mit fünf Plätzen; App und Claude-Verbindung belegen je einen Platz, der Browser nicht) und mit dem Programm (FREE_SEATS = 5).
- § 5 Abs. 1 und 2 UWG (Wortlaut geprüft auf gesetze-im-internet.de, 12.11.2026): irreführend sind auch „sonstige zur Täuschung geeignete Angaben“. Weil der Rechteinhaber die Zahl der freien Plätze für künftige Versionen ändern darf (Abschnitt 3 b), steht im Text ausdrücklich „Das gilt dauerhaft für die installierte Version“. Die Kurzfassung auf dem Titelblatt sagt „dauerhaft frei“ zusammen mit den Bedingungen (Apps und Claude-Verbindungen, Browser zählt nicht, Lizenz ab dem 6. Gerät).
- Ergebnis: grün.
- Gegenkontrolle: „ab dem 6. Gerät“ zu „ab dem 6. Platz (6. App oder Claude-Verbindung)“ und „Lesen und Export im Browser immer“ präzisiert. LICENSE.txt 3 d widersprach dem Programm (weitere Claude-Verbindung „nur lesen“, tatsächlich abgelehnt) und die englische Zusammenfassung war veraltet: beides angeglichen. Der deutsche Text bleibt maßgeblich; die Änderung beschreibt das tatsächliche Verhalten und schränkt keine Rechte ein.

## Nachtrag 12.11.2026 (Version 5.4.0): NAS hinter vorhandenem Proxy-Container

- Neu: Compose-Datei `compose-mit-proxy-container.yaml` in beiden NAS-Paketen und eine Schritt-für-Schritt-Anleitung für Nginx Proxy Manager (mit Hinweisen für SWAG, Traefik, Caddy). Auf Wunsch des Meisters ersetzt sie Sackgassen-Sätze („geht nicht gleichzeitig“, „passt nicht zu diesem Paket“, „nicht unterstützt“) durch gangbare Wege.
- Fremde Software wird nicht mitgeliefert; der Nginx Proxy Manager (MIT-Lizenz) und die anderen Proxys werden nur beschreibend genannt (§ 23 MarkenG). Markenhinweise in NAS-Handbüchern und LIZENZEN.md um Nginx Proxy Manager, SWAG und Cloudflare ergänzt; nginx, Caddy, Traefik, Docker, Unraid, Portainer standen schon dort.
- Datenschutz: keine neuen Datenflüsse. Der Proxy des Betreibers sieht wie jeder Reverse-Proxy die Verbindungsdaten; das deckt der Datenschutzhinweis („Vorschalt-Dienst des Betreibers“) bereits ab. Beim Echttest wurde für Let's Encrypt keine E-Mail-Adresse hinterlegt.
- Ergebnis: grün.

## Nachtrag 12.11.2026 (Version 5.5.0): Betrieb nur im Heimnetz mit eigenem Zertifikat

- Neu: Ohne Domain stellt der Server sein HTTPS-Zertifikat selbst aus (eigener Code, keine Fremdbibliothek). Die Handy-App und die Claude-Befehlsbrücke vertrauen ihm über den Fingerabdruck seines Schlüssels aus dem QR-Code. Pi-Installer fragt „nur zu Hause / auch unterwegs“, Linux-Installer ohne Domain, NAS-Vorlage `compose-heimnetz.yaml`.
- DSGVO: weniger Datenflüsse. Im Heimnetz-Modus gehen keine Daten an ipv64.net oder Let's Encrypt, keine Adresse landet in Certificate-Transparency-Protokollen (Art. 5 Abs. 1 Buchst. c, Datenminimierung). `/v2/health` nennt Fingerabdruck und Heimnetz-Adressen des Servers; das sind Gerätedaten, keine personenbezogenen Daten des Betreibers oder der Nutzer, und nur im eigenen Netz erreichbar. DATENSCHUTZ.md um den Punkt „Nur im Heimnetz“ ergänzt; die ipv64-Angaben beim Pi gelten jetzt ausdrücklich nur für „auch unterwegs“.
- Irreführung (§ 5 UWG): Installer, Oberfläche und Plan sagen offen, was im Heimnetz nicht geht (Claude-Konnektor in claude.ai und auf dem Handy, Zugriff von unterwegs nur durch spätere Abgleichung) und dass der Browser einmal warnt. Der Pi-Installer-Hinweis nannte noch das alte Lizenzmodell („14 Tage, danach Lizenz mit 3, 5, 10 oder 20 Plätzen“); jetzt wie LICENSE.txt 3 b: 5 Geräte dauerhaft frei, Lizenzen mit 10 oder 20 Plätzen, mehr auf Anfrage.
- IT-Sicherheit (Art. 32 DSGVO): unabhängige Gegenkontrolle durchgeführt; ein hoher Fund (Fingerabdruck kam über eine ungeprüfte Browser-Verbindung) und mehrere kleine Funde wurden behoben, siehe Versionshinweis 5.5.0. Das freiwillige Installieren des Zertifikats im PC ist eine Handlung des Betreibers; das Handbuch muss erklären, dass nur dieses eine Zertifikat installiert wird und wie man es wieder entfernt.
- Marken: Android, Chrome, Docker werden wie bisher nur beschreibend genannt (§ 23 MarkenG).
- Ergänzt am selben Tag: Windows-Server- und Mac-Installer mit Heimnetz-Modus. Keine neuen Datenflüsse (wie Linux). Windows-Firewall öffnet nur für private Netze und das eigene Subnetz. Beim Mac weist der Installer offen darauf hin, dass ein MacBook in fremden WLANs erreichbar ist (Transparenz statt falscher Sicherheitsversprechen, § 5 UWG; Art. 32 DSGVO: Handlungsempfehlung, Dienst unterwegs abschalten). Veraltete Lizenzzeile (14 Tage, 3/5/10/20 Plätze) in beiden Installern auf das aktuelle Modell korrigiert.
- Ergebnis: grün. Offen: website/datenschutz.html gleich ziehen, sobald die Webseite aktualisiert wird (Veröffentlichung nur auf Wort des Meisters).
