# Rechtsprüfung 9.1.13 (18.12.2026)

Kurzprüfung der Änderungen gegenüber 9.1.12 (Grundlage: `docs/RECHTSPRUEFUNG-9.1.3.md` und `-9.1.0.md` für den
Probe-Server). Keine anwaltliche Prüfung.

- **Urheberrecht, Lizenzen (Agentic OS, MIT):**
  - Der simulierte Agent des Probe-Servers übernimmt aus Agentic OS 0.7.3 (Sebastian Kauffmann, MIT) nur die Farbwerte
    des dunklen Themas. Einzelne Farbwerte sind für sich kaum schutzfähig; trotzdem stehen Urheber, Fassung, Quelle und
    der volle MIT-Text in `LIZENZEN.md` (neuer Abschnitt außerhalb des J/A-Blocks, also auch in der Standard-Fassung),
    wie es die MIT-Lizenz für „wesentliche Teile“ verlangt. Programmcode, Texte, Symbole und Kursmaterial wurden nicht
    übernommen. Das Paket 0.7.3 wurde nur gelesen, nicht installiert oder ausgeführt.
  - Das Kopfmuster (Schraffur) wurde wieder entfernt (Gestaltungsregel: Verläufe nur im Logo); damit ist es auch nicht
    übernommen.
  - Der Inhaber hat die Nutzung für den Probe-Server als von Sebastian Kauffmann genehmigt bestätigt (18.12.2026). Über
    die MIT-Lizenz hinaus ist keine Erlaubnis nötig; die Genehmigung deckt auch die Nennung im Dank.
- **Namen, Marken:** „Agentic OS“ steht nur beschreibend (Name der Optik im Auswahlmenü, Dank, Lizenzhinweis), ohne
  Logo und ohne Anschein, Agentic OS selbst zu sein. Der simulierte Agent zeigt kein Logo von Claude oder Anthropic und
  ist durchgehend als „Simulation, keine KI“ gekennzeichnet; der Hilfetext sagt, was Claude „auf deinem eigenen
  Server“ täte. Keine Irreführung über die Leistung (UWG § 5): Testpersonen wird nicht vorgespiegelt, mit einer KI zu
  sprechen.
- **Datenschutz (DSGVO):** Eingaben an den simulierten Agenten werden wie handgeschriebene Notizen im Tresor der
  Testperson gespeichert (Ordner `Agent-Probe/`), mit dem Tresor nach 12 Minuten ohne Bedienung zurückgesetzt und mit
  dem Zugang gelöscht. Kein neuer Empfänger, kein Datenfluss an Anthropic (der Server sperrt Claude, Cockpit und
  Rechner für Testpersonen weiter, unabhängig von der Seite). Nichts davon im Browser gespeichert (Test). Der
  Datenschutzentwurf für Probe-Server (`packages/server/src/legal.ts`) nennt den simulierten Agenten jetzt.
  `LEGAL_TEXT_VERSION` bleibt: keine neue Verarbeitung, nur eine genauere Beschreibung einer bestehenden.
- **Speichergrenze 50 MB je Tresor, Hinweise am Anfang:** Die Einladungsseite nennt alle Einschränkungen vor dem
  Einlösen (Transparenz), die Regelversion steigt auf 9.1.13, damit neue Testpersonen den neuen Stand bestätigen.
- **Authenticator-Code einmal je Browser-Anmeldung (höchstens 30 Minuten):** keine neuen Daten; die Freigabe lebt nur im Arbeitsspeicher an
  der Browser-Sitzung. Sicherheitsabwägung in `docs/versionen/9.1.13.md`.
- **Rechner-Agent (Exit-Code 3):** keine rechtliche Relevanz.
- **AGPL:** Auf dem Mietserver läuft eine Standard-Fassung; der Quelltext genau dieser Fassung muss öffentlich angeboten
  werden (AGPL-3.0 § 13), bevor Testpersonen ihn benutzen. 9.1.13 ist bisher eine interne Fassung: Vor dem Betrieb auf
  dem Mietserver ist sie zu veröffentlichen (oder der Mietserver läuft mit einer veröffentlichten Fassung). Offen,
  Entscheidung des Inhabers.
- **Offen für den Mietserver (unverändert aus 9.1.0, Aufgabe des Inhabers):** Impressum und Datenschutz des
  Betreibers, AV-Vertrag mit dem Hoster, Protokolle und Sicherungen des Hosters höchstens 7 Tage.

Ergebnis: keine rechtlichen Hindernisse für 9.1.13 als interne Fassung. Vor dem öffentlichen Probe-Betrieb: AGPL-Angebot
und die offenen Punkte des Mietservers.
