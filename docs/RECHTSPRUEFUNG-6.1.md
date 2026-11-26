# Rechtsprüfung backsAIde 6.1 (neue Oberfläche, Schlüsseltrennung, Lizenzplatz für Browser)

Stand: 18.11.2026. Prüfung nach deutschem und EU-Recht für die Änderungen in 6.1. Das ist eine sorgfältige technische
Einordnung, keine Rechtsberatung. Vor der ersten Auslieferung von 6.x (6.3) sollten die markierten Punkte von einer
Fachperson bestätigt werden. Grundlage: `docs/RECHTSPRUEFUNG-6.0.md`, Gegenkontrolle `.planning/neuansatz/08-gegenkontrolle-6.0.md`.

## 1. Umgesetzte Punkte aus der Rechtsprüfung 6.0

| Punkt 6.0 | Umsetzung 6.1 |
|---|---|
| Claude in geteilten Tresoren standardmäßig aus | `acl.ts`: Standard `none` in geteilten, `append` im persönlichen Tresor. Oberfläche (Schlüssel, Claude) zeigt den Standard und rät, erst nach Zustimmung aller Mitglieder freizugeben. Test in `multiuser.test.ts`. Die Zustimmung selbst holt die Software nicht ein; das bleibt Sache der Personen (siehe 4). |
| Auskunftsdatei je Person (Art. 15 DSGVO) | `GET /v3/me/export` (jede Person, auch in der App über den Browser), `GET /v3/users/<id>/export` (Admins, nur Browser): Konto, Zwei-Faktor an/aus, Geräte mit Lizenzplatz, Browser-Platz, Tresore mit Rollen, Ausnahmen, Claude-Regeln, Einstellungen, Hinweise. Keine Geheimnisse (Test: TOTP-Geheimnis und Schlüssel stehen nicht darin). Inhalte über den Tresor-Export. |
| Haftungs- und Pflichtenklausel für weitere Benutzer | `LICENSE.txt` Abschnitt 7: Lizenznehmer ist allein der Betreiber; weitere Benutzer schließen keinen Vertrag mit dem Rechteinhaber; der Betreiber sorgt für die Einhaltung und ist ihnen gegenüber verantwortlich; Haftung des Rechteinhabers ihnen gegenüber nur, soweit gesetzlich zwingend; Freistellung, soweit der Betreiber die Ursache zu vertreten hat. **Prüfpunkt Fachperson:** Wirksamkeit der Freistellung gegenüber Verbrauchern als Betreiber (§ 307 BGB), Formulierung „soweit gesetzlich zwingend“ (§ 309 Nr. 7 BGB) ist bewusst eng gewählt. |
| `LEGAL_TEXT_VERSION` erhöhen | `2026-11-18-entwurf`. Der Besitzer bestätigt die neue Fassung einmal (Seite „Neue Nutzungsbedingungen“, `POST /v2/operator/reconfirm`, nur Besitzer, nur Browser). Test in `operator.test.ts`. |

## 2. Neue Entscheidung: Browser weiterer Benutzer belegt einen Platz (Fund 5)

- Entscheidung des Auftraggebers im Namen des Besitzers (18.11.2026): Der Browser des Besitzers bleibt frei wie in 5.x;
  der Browser-Zugang jedes anderen Benutzers zählt als ein Gerät dieses Benutzers (ein Platz je Person).
- Lizenztext `LICENSE.txt` 3 d) angepasst, Lizenzseite und Verwaltung erklären es. Bestehende Lizenzen und Codes gelten
  unverändert; es ändert sich nur, was als Gerät zählt.
- **Wirkung auf Bestandskunden:** Wer unter 6.0 weitere Benutzer nur im Browser hatte, braucht unter 6.1 dafür Plätze.
  Da 6.0 nicht ausgeliefert wurde, betrifft das keinen Kunden. Die neue Fassung der Bedingungen wird vor der Nutzung
  bestätigt (siehe 1), eine Änderung bereits bezahlter Leistungen findet nicht statt (§ 327r BGB greift nicht, weil die
  gekaufte Platzzahl gleich bleibt). **Prüfpunkt Fachperson:** Hinweis in Preisliste und Kaufvorgang vor 6.3.
- Datenschutz: Für den Browser-Platz wird gespeichert „Browser von <Name>“, erste und letzte Nutzung (Stundengenauigkeit),
  Zweck Lizenzzählung (Art. 6 Abs. 1 Buchst. b/f). Gelöscht mit dem Benutzer. In `DATENSCHUTZ.md` ergänzt.

## 3. Schlüsseltrennung je Person (Fund 4), Altdaten (Fund 10)

- Technische und organisatorische Maßnahme nach Art. 32 DSGVO: Ein Mitglied mit Kopie des Datenordners oder einer
  Sicherungsdatei liest nur seine Tresore; nach dem Entfernen aus einem Tresor wird dessen Schlüssel gewechselt.
  Grenze (ehrlich, im Datenschutzhinweis): Admins und wer den laufenden Server kontrolliert, können alles lesen;
  Schlüssel aus 6.0 werden erst bei ihrem nächsten Gebrauch umgestellt; ältere Kopien bleiben mit dem alten Schlüssel offen.
- Speicherbegrenzung (Art. 5 Abs. 1 Buchst. e) und Löschung (Art. 17): `v5-archiv` enthält auch endgültig gelöschte
  Daten. Empfehlung und Werkzeug: nach 30 Tagen löschen (Verwaltung, Altdaten; `migrate --purge-archive --yes`), der
  Rückweg warnt, dass gelöschte Daten zurückkommen. Die Software löscht nicht von selbst, weil das Archiv der einzige
  Rückweg ist; das entscheidet der Betreiber.

## 4. Oberfläche: Texte, Barrierefreiheit, Speicher im Browser

- **Texte:** Alle Texte deutsch; keine irreführenden Aussagen zu Sicherheit gefunden. Die Verwaltung erklärt, dass
  Admins fremde persönliche Tresore nicht sehen (Software), Entfernen den Schlüssel wechselt, und beim Löschen eines
  Benutzers Beiträge in geteilten Tresoren bleiben (Art. 17: auf Verlangen gezielt löschen, wie 6.0).
- **Claude-Zustimmung:** Die Oberfläche fordert vor dem Öffnen eines geteilten Tresors für Claude zur Zustimmung der
  Mitglieder auf, erzwingt sie aber nicht. **Prüfpunkt vor 6.3:** ob eine dokumentierte Zustimmung je Mitglied nötig
  ist (bei Vereinen, Firmen). Kandidat: Schalter „Claude in diesem Tresor erlauben“ für Tresor-Besitzer.
- **Speicher im Browser:** Nichts in localStorage, sessionStorage, IndexedDB oder Cache-Speicher (automatischer Test),
  Sitzung nur im HttpOnly-Cookie, kein Tracking. § 25 TDDDG: weiterhin nur technisch notwendige Cookies.
- **Barrierefreiheit:** Kein Barrierefreiheitsstärkungsgesetz-Pflichtfall (kein Verbraucher-Dienst im Sinne des BFSG
  durch den Rechteinhaber betrieben; der Betreiber stellt den Server bereit). Trotzdem geprüft: Tastaturbedienung
  (Baum mit Pfeiltasten, Dialoge halten den Fokus, Escape schließt), Sprung zum Inhalt, Kontrast mindestens 4,5:1 in Hell
  und Dunkel (automatischer Test), Beschriftungen für Bedienelemente. Nicht geprüft: Bildschirmleser im Echtbetrieb.

## 5. Lizenzen der neuen Bibliotheken

Neu in der ausgelieferten Oberfläche: CodeMirror 6 und Lezer (22 Pakete, alle MIT, Liste mit Versionen und Lizenztext in
`LIZENZEN.md`). Keine Copyleft-Lizenz; die Live-Vorschau ist eigener Code, nichts aus GPL-Projekten (Zettlr) übernommen.
Neu nur zum Testen (nicht ausgeliefert): Playwright (Apache-2.0), happy-dom (MIT). Die MIT-Bedingung (Hinweis und
Lizenztext beifügen) ist mit `LIZENZEN.md` im Server-Paket erfüllt. **Prüfpunkt vor 6.3:** `LIZENZEN.md` auch in die APK legen (die App bündelt die Oberfläche mit CodeMirror).

## 6. Ergebnis

Keine rechtlichen Hindernisse für 6.1 als interner Zwischenstand. Vor der Auslieferung (6.3) offen: fachliche Prüfung
der Haftungs- und Freistellungsklausel, Hinweis auf den Browser-Platz im Kaufvorgang, Entscheidung zur dokumentierten
Zustimmung bei Claude in geteilten Tresoren.
