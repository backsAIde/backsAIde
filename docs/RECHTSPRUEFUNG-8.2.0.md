# Rechtsprüfung 8.2.0

Stand: 25.11.2026 · Umfang: Claude bekommt in freigegebenen Postfächern den vollen Mail-Umfang (markieren,
verschieben, Papierkorb, als Notiz, Anhänge lesen, senden mit Freigabe oder per Schalter ohne Bestätigung). Keine
Rechtsberatung, eine sorgfältige Prüfung nach deutschem und EU-Recht. Grundlage: Rechtsprüfung 8.1.0, die weiter gilt.

## 1. Urheberrecht und Lizenzen

- Keine neuen Bausteine. Nichts zu tun.

## 2. Datenschutz (DSGVO)

- **Neue Speicherung:** Von Claude vorbereitete Mails (Empfänger, Betreff, Text) liegen verschlüsselt mit dem
  Hauptschlüssel im Verzeichnis, bis die Person sie sendet oder verwirft, höchstens 7 Tage, höchstens 20 je Person,
  Text höchstens 20.000 Zeichen. Zweckbindung und Speicherbegrenzung (Art. 5 Abs. 1 Buchst. b, e) erfüllt.
  Datenschutztext (Absatz „E-Mail“) ergänzt.
- **Auskunft (Art. 15):** Die Auskunftsdatei nennt den Sende-Schalter und die wartenden Mails mit Inhalt; die
  Admin-Kopie nur deren Anzahl (Fernmeldegeheimnis). Mit Test.
- **Löschen (Art. 17):** Verwerfen löscht sofort; „Postfach entfernen“ löscht auch dessen wartende Mails. Mit Test.
- **Datenfluss an Anthropic (Art. 44 ff.):** unverändert gegenüber 8.1.0 (Claude liest nur freigegebene Postfächer).
  Neu ist, dass Claude auch Anhänge lesen kann; die Warnung beim Einschalten nennt den Datenfluss weiter. Hinweise für
  Firmen in der ANLEITUNG bleiben gültig.

## 3. Versand in fremdem Namen, Spam, Haftung

- **Wer sendet?** Rechtlich sendet die Person: Ab Werk geht eine von Claude vorbereitete Mail erst nach ihrem Klick
  raus. Mit dem Schalter „Claude darf ohne meine Bestätigung senden“ beauftragt sie Claude ausdrücklich, in ihrem
  Namen zu senden (wie bei einer Weiterleitungsregel oder einem Assistenten). Verantwortlich für Inhalt und Empfänger
  bleibt die Person. Der Schalter ist ab Werk aus, nur im angemeldeten Browser schaltbar, mit Warnung vor
  Fehlversand durch untergeschobene Anweisungen. Damit ist die Entscheidung informiert und nachweisbar bewusst.
- **§ 7 UWG (unerwünschte Werbung):** Keine Massenversand-Funktion: höchstens 10 Mails je Stunde durch Claude ohne
  Bestätigung, 30 je Stunde insgesamt, Blindkopie nur mit Bestätigung. Erfüllt.
- **Fehlversand (Art. 33/34 DSGVO bei Firmen):** Schickt Claude ohne Bestätigung Daten an Falsche, kann das bei Firmen
  eine meldepflichtige Datenpanne sein. Darum empfiehlt die ANLEITUNG den Direkt-Schalter nicht für Postfächer mit
  Kunden- oder Mitgliederpost; die Warnung beim Einschalten nennt das Risiko offen.
- **Löschen:** Claude legt nur in den Papierkorb, endgültig löscht nur die Person. Kein Verlust von Unterlagen mit
  Aufbewahrungspflicht (§ 147 AO, § 257 HGB) durch Claude allein.

## 4. Produkt- und Verbraucherrecht

- Transparenz beim Update (§ 327f BGB beim späteren Vertrieb): Versionsnotiz, Änderungsprotokoll, ANLEITUNG und
  Datenschutztext beschreiben die neuen Rechte. Bestehende Freigaben „lesen“ werden zu „nutzen“ (mehr Rechte für
  Claude). Weil der Inhaber bisher kein Postfach freigegeben hat und das Modul erst seit heute läuft, betrifft das
  niemanden. Vor einer Veröffentlichung: im Änderungsprotokoll deutlich darauf hinweisen (erledigt).

## 5. Nachtrag: Sicherheits-Gesamtprüfung (Teil 2 von 8.2.0)

Umfang: Härtung von Anmeldung, Schlüsseln, Claude-Rechten und Betrieb (Plan 50, Bau-Mappe BAU-8.2.0.md).

- **Keine neuen Datenarten.** Neu gespeichert werden nur technische Schlüsseldaten (frühere Benutzerschlüssel,
  höchstens 5, und ein kurzes Kennzeichen, welcher Schlüssel einen Eintrag versiegelt) und das Proxy-Geheimnis
  (Zufallswert, keine Personendaten). Die Sperre nach Fehlversuchen zählt bei IPv6 jetzt je /64-Netz statt je Adresse:
  weiterhin nur als Prüfwert, eher weniger genau als vorher. Der Datenschutztext bleibt dafür zutreffend.
- **Anhang-Angaben (Name, Zeit des Hochladens) je Tresor** statt im gemeinsamen Verzeichnis: dieselben Daten, aber
  getrennt und mit dem Schlüssel des Tresors verschlüsselt. Andere Tresore sehen sie nicht mehr (vorher sichtbar bei
  doppelt hochgeladenen Dateien). Datenminimierung und Vertraulichkeit (Art. 5 Abs. 1 Buchst. c, f; Art. 25, 32)
  verbessert. Beim Löschen eines Anhangs oder Tresors werden die Angaben mitgelöscht (Art. 17).
- **Art. 32 DSGVO (Sicherheit der Verarbeitung):** Die Gesamtprüfung mit unabhängiger Gegenkontrolle und die
  Behebung aller Funde (kein Fund der Stufe Hoch) ist ein dokumentierter Nachweis angemessener technischer Maßnahmen.
  Schlüsselwechsel nach Gerätediebstahl und Erneuerung des Hauptschlüssels nach Ausscheiden eines Admins entsprechen
  dem Stand der Technik für die Wiederherstellung der Vertraulichkeit. Restrisiko offen benannt (SECURITY.md:
  Zurückrollen beider Verzeichniskopien, Übergangszeit bis jeder Admin-Schlüssel einmal benutzt wurde).
- **Rechner-Agent:** Neuer 2FA-Code je Sitzung und Bash ab Werk gesperrt. Die Person entscheidet am eigenen PC selbst,
  was Claude dort darf; die Anleitung beschreibt das Risiko offen. Kein Eingriff in fremde Rechte.
- **Cockpit-Netzsperre:** Sperrt nur ausgehende Verbindungen der Sandkästen ins eigene Heimnetz; keine Überwachung,
  keine Inhaltsprüfung, keine Protokollierung von Zielen. Datenschutzrechtlich neutral, schützt Dritte im Heimnetz.
- **Verbraucherrecht (§ 327f BGB, beim späteren Vertrieb):** Spürbare Änderungen für Nutzer (2FA-Code beim Anlegen
  von Claude-Schlüsseln und Kopplungscodes, Bash am Rechner gesperrt, Claude-Zugriff auf geteilte Tresore nur durch
  Besitzer) sind Sicherheitsaktualisierungen und müssen im Änderungsprotokoll klar beschrieben werden (vor dem Bau
  ergänzen).

## 6. Ergebnis

Zulässig. Erledigt: Datenschutzabsatz, Auskunft, ANLEITUNG (auch: Direkt-Schalter nicht für Firmen-Postfächer),
Warnungen. Für Teil 2 noch vor dem Bau: Änderungsprotokoll und Versionsnotiz um die Sicherheitsänderungen ergänzen
(Abschnitt 5, letzter Punkt).
