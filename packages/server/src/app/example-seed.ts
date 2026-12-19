import type { Service } from '../service.js';

/**
 * 9.2.0 (owner, 19.12.2026): example notes for a new person's personal vault on an ordinary server, offered when the
 * admin adds the person or makes an invitation link (on by default, can be unticked). Made-up notes only; dates are set
 * relative to the moment of writing, so the tasks show something current. Written only into a vault made a moment ago,
 * never into one that already exists.
 */
export function exampleSeed(now: number): Array<[string, string]> {
  const day = (n: number): string => new Date(now + n * 24 * 3600_000).toISOString().slice(0, 10);
  return [
    ['Willkommen.md', `# Willkommen bei backsAIde

Diese Notizen sind ein Beispiel. Du kannst sie ändern oder löschen, sie gehören dir.

## Erste Schritte
- [[Rundgang]] zeigt, was backsAIde kann.
- [[Projekte/Gartenfest]] ist ein Beispiel für ein kleines Projekt mit Aufgaben.
- [[Ideen]] sammelt lose Gedanken mit #tags.
`],
    ['Rundgang.md', `# Rundgang

1. **Notiz schreiben:** Links in der Dateiliste auf das Plus („Neue Notiz“). Markdown wie in Obsidian: Überschriften, Listen, **fett**.
2. **Verlinken:** Zwei eckige Klammern, zum Beispiel [[Ideen]]. Unter „Vernetzung“ siehst du alle Verbindungen.
3. **Aufgaben:** \`- [ ]\` macht eine Aufgabe, ein Datum wie 📅 ${day(3)} macht sie zum Termin.
4. **Suchen:** Die Lupe oben findet Notizen und Funktionen.
5. **Handy:** Unter Menü, Schlüssel, „Gerät verbinden“ verbindest du die Android-App mit deinem Konto.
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
- [x] Termin festlegen

Ideen dazu stehen in [[Ideen]].
`],
    ['Ideen.md', `# Ideen

- Lichterkette für den Abend #gartenfest
- Leseliste für den Winter #lesen

Zurück zur [[Willkommen|Startseite]].
`],
  ];
}

/** Writes the example notes into a new, empty vault (never into one that exists). */
export async function writeExamples(service: Service, vaultId: string, now: number): Promise<void> {
  for (const [path, content] of exampleSeed(now)) await service.notes.write(null, vaultId, path, content, null, 'reject');
}
