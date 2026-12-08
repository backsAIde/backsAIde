# Rechtsprüfung 8.7.0 (06.12.2026)

Kurzprüfung der Änderungen gegenüber 8.6.0 (Grundlage: `docs/RECHTSPRUEFUNG-8.6.0.md`). Keine anwaltliche Prüfung.
Interner Build während des Praxistests, nicht veröffentlicht.

- **Rechner-Wechsel im Agenten-Cockpit (Datenschutz):** Neu gespeichert wird je Person höchstens die Kennung eines
  eigenen Geräteschlüssels („diesen Rechner zuerst“), verschlüsselt im Zustand der Erweiterungen (`rechnerFirst`),
  gelöscht mit dem Konto. Der Ping vor dem Start wertet nur aus, ob eine Antwort kommt; nichts davon wird gespeichert.
  Das Protokoll der Erweiterungen vermerkt bei einem Wechsel die Rechnernamen (ohne Inhalt), wie schon bisher Start und
  Ende der Sitzungen. Zweck: der von der Person gewünschte Dienst (Art. 6 Abs. 1 Buchst. b DSGVO), keine neuen
  Empfänger, nur eigene Rechner der Person. `DATENSCHUTZ.md` ergänzt (Absatz „Claude auf dem eigenen Rechner“).
- **Eingabezeile auf Touch-Geräten:** keine neue Verarbeitung; der Text geht wie bisher nur an die eigene Sitzung,
  nichts wird im Browser gespeichert (kein localStorage, sessionStorage, IndexedDB, keine Cookies).
- **Test-App ohne Bildschirmschutz:** nur die interne Testfassung `de.backsaide.app.test` lässt Bildschirmfotos zu,
  damit der Inhaber die bebilderte Anleitung erstellen kann; sie wird nicht veröffentlicht. Die echte App behält
  `FLAG_SECURE` (Test `App87Test`). Das neue Protokoll der Identitätsprüfung (`logcat`, Tag `BSA`) bleibt auf dem Handy,
  nennt nur Fehlerart und Adresse ohne Abfrageteil und entfernt lange schlüsselähnliche Zeichenfolgen.
- **Lizenzen:** keine neuen fremden Teile, keine neuen Abhängigkeiten (`package-lock.json` gegenüber 8.5.1 nur in der
  Versionsnummer geändert). Die Hinweise auf xterm.js-Fehler (#3600, #4173, #5489) nennen nur Fundstellen.
- **Marken, Vermerke:** unverändert gegenüber 8.6.0.
- **Rechtstexte:** `LEGAL_TEXT_VERSION` bleibt `2026-11-30-entwurf`; die Ergänzung in `DATENSCHUTZ.md` beschreibt ein
  zusätzliches Feld derselben Cockpit-Verarbeitung (gleicher Zweck, gleiche Rechtsgrundlage, keine neuen Empfänger);
  Betreiber müssen nicht neu bestätigen.

Ergebnis: keine rechtlichen Hindernisse für 8.7.0.
