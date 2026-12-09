/**
 * 9.1.0: the example content of a tester's vault on a probe server (app/probe.ts). Made-up notes only; dates are
 * set relative to the moment of the reset, so the tasks and the calendar always show something current.
 */
export function probeSeed(now: number): Array<[string, string]> {
  const day = (n: number): string => new Date(now + n * 24 * 3600_000).toISOString().slice(0, 10);
  return [
    ['Willkommen.md', `# Willkommen auf dem Probe-Server

Schön, dass du backsAIde ausprobierst. Hier darfst du alles anlegen, ändern und löschen.

> [!warning] Nur zum Ausprobieren
> Nach **10 Minuten ohne Bedienung** erscheint ein Hinweis. Bedienst du dann 2 Minuten lang nichts, wird dein Tresor
> auf diesen Beispielinhalt zurückgesetzt. Dein Zugang bleibt bis zum Ende der Probezeit bestehen.
> Lege hier bitte keine echten oder vertraulichen Daten ab.

## Erste Schritte
- [[Rundgang]] zeigt, was du hier ausprobieren kannst.
- [[Projekte/Gartenfest]] ist ein Beispiel für ein kleines Projekt mit Aufgaben.
- [[Ideen]] sammelt lose Gedanken mit #tags.

English: see [[Welcome]].
`],
    ['Welcome.md', `# Welcome to the trial server

Try anything you like: create, edit and delete notes. After **10 minutes without input** a notice appears; after
2 more minutes your vault is reset to this example content. Please do not store real or confidential data here.

Start with [[Rundgang]] (German) or just write your first note.
`],
    ['Rundgang.md', `# Rundgang

1. **Notiz schreiben:** Links im Menü auf „Neue Notiz“. Markdown wie in Obsidian: Überschriften, Listen, **fett**.
2. **Verlinken:** Zwei eckige Klammern, zum Beispiel [[Ideen]]. Unter „Vernetzung“ siehst du alle Verbindungen.
3. **Aufgaben:** \`- [ ]\` macht eine Aufgabe, ein Datum wie 📅 ${day(3)} macht sie zum Termin.
4. **Suchen:** Die Lupe oben findet Notizen und Funktionen.
5. **Handy:** Mit dem Koppelcode verbindest du die Android-App mit diesem Server.

Manche Funktionen (E-Mail, Claude, Agenten-Cockpit, Erweiterungen) kannst du hier nur ansehen. Sie gibt es auf
deinem eigenen backsAIde-Server.
`],
    ['Projekte/Gartenfest.md', `---
status: in Arbeit
tags: [projekt, beispiel]
---
# Gartenfest

Ein ausgedachtes Beispiel. Ändere es ruhig.

## Aufgaben
- [ ] Einladungen verschicken 📅 ${day(2)}
- [ ] Grill und Kohle besorgen 📅 ${day(5)}
- [ ] Kuchenliste anlegen 📅 ${day(6)}
- [x] Termin festlegen

Ideen dazu stehen in [[Ideen]].
`],
    ['Ideen.md', `# Ideen

- Lichterkette für den Abend #gartenfest
- Leseliste für den Winter #lesen
- Fahrradtour an den See #ausflug

Zurück zur [[Willkommen|Startseite]].
`],
    ['Tagebuch/Heute.md', `# ${day(0)}

Heute backsAIde ausprobiert. Erster Eindruck:

- [ ] Eine eigene Notiz anlegen 📅 ${day(0)}
`],
  ];
}
