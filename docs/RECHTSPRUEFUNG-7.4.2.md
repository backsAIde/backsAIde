# Rechtsprüfung 7.4.2

Stand: 23.11.2026 · Umfang: was 7.4.2 an Lizenz- und Datenfragen neu berührt. Keine Rechtsberatung, eine sorgfältige
Prüfung nach deutschem und EU-Recht auf dem Stand der Quellen.

## 1. Knopf-Gestaltung von Uiverse.io (Urheberrecht, Lizenz)

- Vorlage „plastic-quail-42“ von Yaya12085 auf Uiverse.io. Uiverse stellt alle Elemente unter die MIT-Lizenz; der
  Hinweis des Inhabers nennt sie samt Copyright-Zeile.
- MIT verlangt nur, dass Copyright- und Lizenzhinweis in allen Kopien oder wesentlichen Teilen erhalten bleiben. Erfüllt:
  Hinweis als Kommentar in `packages/ui/src/workspace-742.css` und `packages/extensions/src/agenten-cockpit/style.css`,
  Eintrag mit Verweis auf den MIT-Text in `LIZENZEN.md` (wird in die Oberfläche eingebettet, Seite „Lizenz“).
- MIT ist mit der AGPL-3.0-or-later von backsAIde verträglich (wie die übrigen 120 MIT-Pakete, siehe `LIZENZEN.md`).
- Übernommen sind nur Gestaltungsideen und wenige CSS-Werte; Farben, Größen und Schatten sind geändert. Kein Logo,
  keine Marke, kein Name von Uiverse in der Oberfläche.

Ergebnis: zulässig, Pflichten erfüllt.

## 2. Längere Zeit bis zur Abmeldung auf Antrag (DSGVO)

- Neu gespeichert wird je Person nur ein Zustand („beantragt“ oder „frei“) im verschlüsselten Benutzerverzeichnis auf
  dem eigenen Server, dazu ein Protokolleintrag (wer, was, Zeit; keine Schlüssel, keine Codes). Kein Dienst Dritter.
- Zweck: Sicherheit der Anmeldung (Art. 32 DSGVO) und Wunsch der Person. Rechtsgrundlage: Vertrag bzw. berechtigtes
  Interesse des Betreibers an sicherem Betrieb (Art. 6 Abs. 1 lit. b, f DSGVO). Datenminimierung: ein Wert, keine Gründe,
  keine Freitexte.
- Datenschutz durch Voreinstellung (Art. 25 Abs. 2 DSGVO): Ab Werk gelten 5 Minuten; länger nur, wenn die Person es
  will und ein Admin zustimmt. Die Person kann es jederzeit selbst zurückgeben. Die sichere Richtung wirkt sofort.
- Auskunft (Art. 15): Die Auskunft gab die Abmelde-Einstellungen bisher nicht aus (auch die seit 7.2 nicht). Seit 7.4.2
  steht dort `abmeldung` mit der eigenen Wahl und dem Stand der längeren Zeit. Löschen der Person löscht beides mit.
- Hinweis für Betreiber: Ein Admin entscheidet über eine Sicherheitseinstellung einer anderen Person. Das ist
  beabsichtigt (Wunsch des Inhabers) und im Text der Einstellung offen gesagt („Inhaber oder ein Admin“).

Ergebnis: zulässig. `DATENSCHUTZ.md` braucht keinen neuen Abschnitt (keine neue Datenkategorie, kein neuer Empfänger);
der Abschnitt zur automatischen Abmeldung bleibt zutreffend.

## 3. Rechner-Agent: weniger Umgebungsvariablen an Claude

Gibt weniger an den Claude-Prozess auf dem eigenen PC weiter. Keine neue Verarbeitung, keine rechtliche Wirkung.
