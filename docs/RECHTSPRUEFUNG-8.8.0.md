# Rechtsprüfung 8.8.0 (06.12.2026)

Kurzprüfung der Änderungen gegenüber 8.7.0 (Grundlage: `docs/RECHTSPRUEFUNG-8.7.0.md`). Keine anwaltliche Prüfung.
Im Praxistest gebaut; am 08.12.2026 veröffentlicht (Entscheidung des Inhabers, Test verkürzt), mit 8.6.0 und 8.7.0.

- **Bewerten und Rückmeldung (Datenschutz):** Neu sind nur Links zu GitHub (Discussions des öffentlichen Projekts und
  Projektseite). backsAIde verarbeitet dabei nichts: kein Zähler, kein Aufruf im Hintergrund, kein Zugriff auf das
  Endgerät über das Öffnen eines Links hinaus (§ 25 TDDDG nicht berührt). Erst der Klick der Person öffnet GitHub; die
  Handy-App öffnet externe Links nur nach einer echten Berührung (unverändert). Die Verarbeitung bei GitHub verantwortet
  GitHub, Inc. (EU-US Data Privacy Framework, geprüft am 28.11.2026, siehe 8.3.0). Gleiche Lage wie beim schon
  vorhandenen Link „Quellcode“. `DATENSCHUTZ.md` ergänzt (Absatz „Bewerten und Rückmeldung“), mit dem Hinweis, dass
  Beiträge dort öffentlich sind und keine Notizinhalte oder Daten Dritter hineingehören.
- **Einblendung „Gefällt dir backsAIde?“ (Datenschutz, Wettbewerb):** Neu gespeichert wird je Person nur „beantwortet“
  (`fertig`, gleich für „Jetzt bewerten“ und „Nicht mehr anzeigen“) oder der Zeitpunkt, bis zu dem die Frage wartet, verschlüsselt beim Konto auf dem Server, nicht im
  Browser (kein Zugriff auf das Endgerät, § 25 TDDDG nicht berührt). Zweck: die Frage nicht zu wiederholen und auf allen
  Geräten gleich zu behandeln (Art. 6 Abs. 1 Buchst. b DSGVO); Datenminimierung: nicht gespeichert wird, ob die Person
  wirklich bewertet hat. In der Auskunft nach Art. 15 enthalten, mit dem Konto gelöscht. `DATENSCHUTZ.md` ergänzt.
  Die Frage ist keine Werbung für Dritte, ohne Gegenleistung, jederzeit dauerhaft abschaltbar („Nicht mehr anzeigen“)
  und erscheint höchstens alle 14 Tage; keine unzumutbare Belästigung (§ 7 UWG betrifft das nicht, es ist eine
  Programmfunktion beim Nutzer selbst). Die drei Knöpfe sind gleich gestaltet und gleich groß
  (kein irreführendes Design, kein verstecktes Ablehnen).
- **Discussions als öffentliches Forum:** Mit dem Einschalten wird der Rechteinhaber Moderator eines Forums auf GitHub.
  GitHub ist der Hostingdienst (Pflichten nach dem Digital Services Act bei GitHub). Für den Rechteinhaber gilt: Beiträge
  mit rechtswidrigem Inhalt nach Kenntnis entfernen oder sperren (Störerhaftung), keine Personendaten Dritter aus
  Rückmeldungen weiterverwenden, Verhaltensregeln (Code of Conduct) empfehlenswert. Antworten des Rechteinhabers sind
  eigene öffentliche Äußerungen. Kein Hindernis, aber Aufgabe des Inhabers.
- **Bitte um Sterne (Wettbewerb, GitHub-Bedingungen):** Eine Bitte ohne Gegenleistung ist zulässig. Keine Belohnung, kein
  Tausch und keine gekauften Sterne anbieten (GitHub Acceptable Use Policies verbieten unechte Aktivität; Irreführung
  nach UWG). Der Text in der App bittet nur.
- **Statistik des öffentlichen Projekts (außerhalb des Programms):** Die tägliche Sammlung (eigenes privates Projekt
  `backsaide-statistik`) liest nur Zahlen, die GitHub dem Inhaber ohnehin zeigt (Downloads je Datei, Aufrufe, Klone,
  Sterne), ohne Personenbezug. Der Lese-Schlüssel liegt nur als verschlüsseltes Geheimnis bei GitHub (nicht im Code).
  Kein Tracking in App oder Webseite (Entscheidung des Inhabers bleibt).
- **Cockpit am Handy, Blättern:** keine neue Verarbeitung. Die sichtbare Höhe ist eine Zahl über den Bildschirm, wird
  nur als CSS-Wert im Rahmen gesetzt, nicht gespeichert und nicht an die Erweiterung oder den Server gegeben.
- **Handy-Bedienung (Nachtrag 06.12., Wünsche aus dem Handytest):** Reiterzeile hinter dem Cockpit ausgeblendet, Stift
  führt zur letzten Notiz, Seitenleisten und Menü schließen per Wischen, Logo führt zur Ausgangsposition, Bewertungs-Knöpfe gleich groß untereinander. Keine neue
  Verarbeitung personenbezogener Daten, nichts gespeichert oder gesendet (Wischweg nur im Arbeitsspeicher, kein
  Zugriff auf das Endgerät nach § 25 TDDDG). Barrierefreiheit (BFSG gilt für Verbraucherprodukte und -dienste; für
  freie Software zum Selbstbetrieb hier nur als Maßstab): Wischen ist zusätzlich, alle Leisten bleiben über Knöpfe,
  Tastatur (Escape) und Antippen daneben schließbar. Keine fremden Teile, keine Marken.
- **Lizenzen:** keine neuen fremden Teile, keine neuen Abhängigkeiten (`package-lock.json` nur Versionsnummer).
- **Marken:** „GitHub“ wird nur beschreibend als Ziel des Links genannt, kein Logo.
- **Rechtstexte:** `LEGAL_TEXT_VERSION` bleibt `2026-11-30-entwurf`. Die Ergänzung in `DATENSCHUTZ.md` beschreibt keine
  Verarbeitung durch den Betreiber oder den Rechteinhaber, nur einen Link; Betreiber müssen nicht neu bestätigen.

Ergebnis: keine rechtlichen Hindernisse für 8.8.0. Offen beim Inhaber: Discussions einschalten und moderieren.

## Nachtrag Veröffentlichung (08.12.2026)

- **Umfang:** Veröffentlicht wird nur die Standard-Fassung (GitHub-Release, öffentlicher Quelltext, README, Webseite).
  Die Rechtsprüfungen 8.6.0 und 8.7.0 gelten unverändert; seit ihnen kam nur die Handy-Bedienung hinzu (oben, keine
  neue Verarbeitung).
- **Discussions:** Der Link „Bewerten“ führt zu den Discussions des öffentlichen Projekts. Vor dem Release müssen sie
  eingeschaltet sein, sonst zeigt der Link eine Fehlerseite (kein Rechtsproblem, aber irreführend für Nutzer). Danach
  gilt die Moderationspflicht oben.
- **Lizenzen:** keine neuen fremden Teile seit 8.5.1 außer den in 8.6.0/8.7.0 geprüften; AGPL-Quelltext liegt mit
  dem Release öffentlich vor.
- **Datenschutz:** `DATENSCHUTZ.md` enthält die Absätze aus 8.6.0 (Displaysperre-Schlüssel) und 8.8.0 (Bewerten,
  Einblendung). `LEGAL_TEXT_VERSION` bleibt; Betreiber müssen nicht neu bestätigen.
