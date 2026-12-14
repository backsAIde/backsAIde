# Rechtsprüfung 9.1.3 (14.12.2026)

Kurzprüfung der Änderungen gegenüber 9.1.2 (Grundlage: `docs/RECHTSPRUEFUNG-9.1.2.md`). Keine anwaltliche Prüfung.

- **Datenschutz (DSGVO, TDDDG):**
  - Wählbare Vorlesestimme: gespeichert wird nur der Name der gewählten Stimme auf dem Gerät der Person (Browser bzw.
    App, Schlüssel `bsa.vorlesestimme`), dazu ob Online-Stimmen erlaubt sind (`bsa.onlinestimmen`). Das sind
    Geräteeinstellungen ohne Inhalt und ohne Personenbezug, unbedingt nötig für die gewünschte Funktion (§ 25 Abs. 2
    Nr. 2 TDDDG). Nichts davon geht an den Server. Backend-Pflicht nicht berührt (keine Geheimnisse, keine Inhalte).
  - Online-Stimmen: neuer möglicher Datenfluss, nur auf ausdrücklichen Schalter der Person (ab Werk aus, Art. 25 Abs. 2
    DSGVO). Dann gibt das Gerät den vorzulesenden Text an seine eigene Sprachausgabe, die ihn zum Anbieter der Stimme
    schickt (meist Google, auch außerhalb der EU). backsAIde ist dabei nicht Empfänger und schickt selbst nichts; die
    Person entscheidet über die Sprachausgabe ihres Geräts. Information: Hinweis direkt am Schalter („geht der
    vorgelesene Text … an den Anbieter der Stimme (meist Google). Ohne Internet liest sie nicht.“) und neuer Absatz in
    `DATENSCHUTZ.md` (Vorlesen). Ohne Schalter bleibt alles wie in 9.1.2: nur Stimmen ohne Internet.
  - Die Handy-App benutzt die im Handy eingestellte Sprachausgabe (vorher in 9.1.x ebenfalls; die interne Zwischenstufe
    mit fest Google wurde nie veröffentlicht). Welche Sprachausgabe das ist, wählt die Person in Android.
  - Sitzungsfreigaben im Agenten-Cockpit: keine neuen Daten, kein neuer Empfänger; Regeln gelten nur bis zum Ende der
    Sitzung und werden nicht gespeichert.
- **Rechtstexte:** `DATENSCHUTZ.md` ergänzt (Stand 14.12.2026). `LEGAL_TEXT_VERSION` bleibt unverändert: Die Pflichten
  der Betreiber ändern sich nicht (der Server verarbeitet nichts Neues); die Online-Stimmen betreffen nur das Gerät der
  Person, die sie selbst einschaltet und dort informiert wird.
- **Lizenzen:** nichts Neues eingebunden. Das Symbol „notebook-pen“ stammt aus Lucide (ISC, schon in `LIZENZEN.md`).
  Die Logo-Ausschnitte `logo-schrift*.svg` sind Ausschnitte des eigenen Logos. Piper, VoxSherpa, SherpaTTS werden nur
  als Empfehlung genannt, nicht mitgeliefert.
- **Marken, Vermerke:** Google, VoxSherpa, SherpaTTS, Piper, Play Store und F-Droid werden nur sachlich zur
  Beschreibung genannt (beschreibende Nennung), ohne Logo und ohne Anschein einer Partnerschaft.
- **Verbraucher, Gewährleistung:** freie Software (AGPL), keine Preise. Unverändert.

Ergebnis: keine rechtlichen Hindernisse für 9.1.3.
