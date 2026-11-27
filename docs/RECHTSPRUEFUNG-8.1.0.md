# Rechtsprüfung 8.1.0

Stand: 25.11.2026 · Umfang: Modul E-Mail (eigene Postfächer über IMAP/SMTP lesen, beantworten, als Notiz ablegen;
Claude-Zugriff je Postfach). Keine Rechtsberatung, eine sorgfältige Prüfung nach deutschem und EU-Recht.
Datenschutztexte weiter Entwürfe, Anwaltsdurchsicht vor der Veröffentlichung.

## 1. Urheberrecht und Lizenzen

- Neue Bausteine: ImapFlow (MIT), Nodemailer (MIT-0), Mailparser (MIT), sanitize-html (MIT) mit 53 weiteren Paketen,
  die sie mitbringen (MIT, ISC, BSD-2-Clause, BSD-3-Clause; @zone-eu/mailsplit nach Wahl MIT oder EUPL-1.2, wir wählen
  MIT). Alle mit der AGPL-3.0 vereinbar. Rechteinhaber und Lizenztexte stehen in `LIZENZEN.md` (Abschnitt „E-Mail“),
  die Datei wird in den Server eingebettet und auf der Lizenzseite gezeigt. Erfüllt.
- Die Anbieter-Vorlagen (Servernamen, Ports, kurze Hinweise zum App-Passwort) sind Fakten aus den Hilfeseiten der
  Anbieter, mit eigenen Worten beschrieben; nichts übernommen. Anbieternamen werden nur beschreibend genannt (Marken-
  hinweis in `LIZENZEN.md` ergänzt, § 23 MarkenG). Erfüllt.

## 2. Datenschutz (DSGVO)

- **Wer ist verantwortlich?** Nutzt der Inhaber den Server allein oder mit seiner Familie, gilt die Haushaltsausnahme
  (Art. 2 Abs. 2 Buchst. c DSGVO), auch für die Daten Dritter in den Mails. Betreibt jemand den Server für andere
  (Team, Verein, Firma), ist er für die Verarbeitung verantwortlich; die Mails enthalten Daten Dritter (Absender,
  Empfänger, Inhalte). Grundlage: Vertrag bzw. berechtigtes Interesse an der eigenen Postbearbeitung
  (Art. 6 Abs. 1 Buchst. b, f). Datenschutztext (Entwurf) um einen Absatz „E-Mail“ ergänzt.
- **Datensparsamkeit (Art. 5 Abs. 1 Buchst. c, Art. 25):** Mails werden nicht auf der Platte zwischengespeichert, nur
  höchstens fünf geöffnete Mails zwei Minuten im Arbeitsspeicher. Gespeichert wird nur, was die Person ausdrücklich
  als Notiz ablegt. Fremde Bilder (Zählpixel) sind ab Werk blockiert. Das Modul ist auf bestehenden Servern aus, bis
  der Admin es freigibt. Positiv.
- **Zugangsdaten (Art. 32):** Passwörter liegen nur im Server, verschlüsselt im Bereich der Person, werden nie an die
  Oberfläche oder an Claude zurückgegeben. Nur verschlüsselte Verbindungen mit Zertifikatsprüfung. Einzelheiten und
  Gegenkontrolle: Sicherheitsprüfung 8.1.0.
- **Datenfluss an Anthropic (Art. 44 ff.):** Claude liest ein Postfach nur, wenn die Person es einzeln einschaltet;
  ab Werk aus, mit Warnung (Datenfluss in die USA, versteckte Anweisungen in Mails). Claude kann nie senden. Bei rein
  privater Nutzung ist das die Entscheidung der Person. Wer den Server beruflich nutzt und Claude Mails Dritter lesen
  lässt, braucht dafür eine eigene Grundlage und die Vertragsbedingungen von Anthropic für die Datenübermittlung
  (Auftragsverarbeitung, Übermittlungsgrundlage). Das kann backsAIde nicht prüfen; deshalb der ausdrückliche Hinweis
  beim Einschalten. Empfehlung für die ANLEITUNG: Firmen sollen Claude für Postfächer mit Kundenpost nur nach eigener
  Datenschutzprüfung einschalten.
- **Betroffenenrechte (Art. 15, 17, 20):** Die Postfach-Einstellungen gehören zum Konto; „Postfach entfernen“ löscht die
  Zugangsdaten. Die Mails selbst liegen beim Anbieter und unterliegen dort dessen Regeln. Die Auskunftsdatei („Meine
  Daten“) führt die Postfächer ohne Passwort auf (Name, Adresse, Server, Claude-Schalter); die Kopie für einen Admin nennt
  nur ihre Anzahl (Fernmeldegeheimnis). In dieser Prüfung ergänzt, mit Test.

## 3. Fernmeldegeheimnis (Art. 10 GG, § 3 TDDDG, § 206 StGB)

- backsAIde ist ein Mail-Programm, kein Mail-Dienst: Es ruft die Post der Person mit deren eigenen Zugangsdaten bei
  ihrem Anbieter ab, wie Thunderbird oder Outlook. Es leitet keine Nachrichten für Dritte weiter.
- Betreibt jemand den Server für andere (zum Beispiel ein Arbeitgeber, der private Nutzung erlaubt), kann er technisch
  an die Zugangsdaten kommen, solange der Server entsperrt ist. Deshalb: keine Admin-Ansicht fremder Postfächer, kein
  Protokoll von Mail-Inhalten, und der Datenschutztext sagt offen, dass das Öffnen des Servers technisch alle Daten
  zugänglich macht. Das senkt das Risiko, ersetzt aber keine eigene Regelung beim Betreiber (Betriebsvereinbarung bzw.
  Verbot privater Nutzung). Hinweis für die ANLEITUNG (Abschnitt Team und Firma).

## 4. Senden, Spam und Haftung

- Senden nur per Klick in der Oberfläche mit Bestätigung, höchstens 30 Mails je Stunde und Person, nie durch Claude
  oder Geräteschlüssel. Damit kein automatisierter Massenversand (§ 7 UWG) über die Software. Verantwortlich für den
  Inhalt bleibt die sendende Person. Erfüllt.
- Absenderadresse ist die eigene Adresse des Postfachs; der Anbieter prüft die Anmeldung. Kein Fälschen fremder
  Absender über die Oberfläche vorgesehen.

## 5. Produkt- und Verbraucherrecht

- Transparenz beim Update (§ 327f BGB beim späteren Vertrieb): Das Modul ist neu und auf bestehenden Servern aus;
  Versionsnotiz, Änderungsprotokoll und ANLEITUNG erklären es. Keine Kosten. Erfüllt.
- Ehrlich in der Beschreibung: Outlook.com geht ohne OAuth nicht und wird nicht beworben.

## 6. Ergebnis

Zulässig. Vor der Veröffentlichung erledigt: Lizenzliste, Markenhinweis, Datenschutzabsatz, Postfächer in der
Auskunftsdatei. Noch zu tun: Hinweise für Firmen in der ANLEITUNG (Claude und Kundenpost, Fernmeldegeheimnis).
