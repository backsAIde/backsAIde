/**
 * 7.1: the cockpit's own skill package ("Skill-Paket einrichten"). Written for backsAIde from scratch (not taken from
 * any course or other project). Each skill works with the person's notes through the backsAIde tools Claude Code has
 * in the cockpit (read_note, write_note, append_note, search_notes, list_notes, recent_notes, tasks, tags, backlinks).
 * Installing writes only skills the person does not have yet; their own edits are never overwritten.
 */

const TOOLS = 'Arbeite mit den backsAIde-Werkzeugen (read_note, write_note, append_note, search_notes, list_notes, recent_notes, tasks, tags, backlinks). Lege nichts außerhalb von backsAIde ab.';

function skill(name: string, description: string, body: string): { name: string; content: string } {
  return { name, content: `---\nname: ${name}\ndescription: '${description.replace(/'/g, "''")}'\n---\n\n${body.trim()}\n\n${TOOLS}\n` };
}

export const SKILL_PACK: { name: string; content: string }[] = [
  skill(
    'morgen-briefing',
    'Schreibt das Briefing für heute aus den eigenen Notizen: offene Aufgaben, was zuletzt geändert wurde, Termine aus der Tagesnotiz, Ergebnis des geplanten Laufs. Auslöser: "Briefing", "was steht heute an", "brief mich".',
    `
# Morgen-Briefing

1. Datum von heute bestimmen (Format JJJJ-MM-TT).
2. Sammeln:
   - offene Aufgaben mit \`tasks\` (fällige und überfällige zuerst, höchstens 15),
   - die zehn zuletzt geänderten Notizen mit \`recent_notes\` (nur Titel und ein Halbsatz),
   - die Tagesnotiz von heute und gestern, falls vorhanden (mit \`search_notes\` oder \`list_notes\` finden),
   - den letzten Abschnitt aus \`Agenten/Läufe.md\`, falls vorhanden.
3. Schreibe mit \`write_note\` die Notiz \`Agenten/Briefings/<Datum>.md\`:
   - \`# Briefing <Datum>\`
   - \`## Heute wichtig\`: höchstens drei Punkte, jeweils mit Link \`[[Notiz]]\`
   - \`## Offene Aufgaben\`, \`## Zuletzt bearbeitet\`, \`## Hinweise\` (nur wenn es etwas gibt)
4. Antworte im Terminal nur mit den drei wichtigsten Punkten und dem Pfad der Notiz.

Erfinde nichts. Fehlt eine Quelle, lass den Abschnitt weg.`,
  ),
  skill(
    'tagesplan',
    'Plant den heutigen Tag aus offenen Aufgaben und Notizen, mit Zeitblöcken und Pausen. Auslöser: "plan meinen Tag", "Tagesplan".',
    `
# Tagesplan

1. Frage kurz nach festen Terminen und verfügbarer Zeit, falls nicht genannt.
2. Lies offene Aufgaben (\`tasks\`) und das heutige Briefing (\`Agenten/Briefings/<Datum>.md\`), falls vorhanden.
3. Wähle höchstens fünf Aufgaben, das Wichtigste zuerst, mit realistischen Zeitblöcken und Pausen.
4. Schreibe den Plan mit \`write_note\` nach \`Agenten/Pläne/Tag-<Datum>.md\` als Checkliste (\`- [ ] 09:00 …\`).
5. Zeige den Plan kurz im Terminal.`,
  ),
  skill(
    'wochenplan',
    'Plant die Woche: Rückblick auf die letzte Woche, Ziele, Aufgaben je Tag. Auslöser: "Wochenplan", "plan die Woche".',
    `
# Wochenplan

1. Rückblick: was wurde letzte Woche erledigt (\`tasks\` erledigt, \`recent_notes\`), was blieb offen.
2. Frage nach den zwei bis drei Zielen der Woche, falls nicht genannt.
3. Verteile offene Aufgaben auf die Wochentage, höchstens drei große Punkte pro Tag.
4. Schreibe \`Agenten/Pläne/Woche-<JJJJ>-KW<NN>.md\` mit \`## Rückblick\`, \`## Ziele\`, \`## Montag\` … \`## Sonntag\`.
5. Nenne im Terminal die Ziele und den Pfad.`,
  ),
  skill(
    'notiz-anlegen',
    'Legt aus einer Idee, einem Diktat oder einem Text eine saubere Notiz an, im passenden Ordner, mit Tags und Links. Auslöser: "notiere", "leg eine Notiz an", "halt das fest".',
    `
# Notiz anlegen

1. Suche mit \`search_notes\`, ob es zu dem Thema schon eine Notiz gibt. Wenn ja: frage, ob ergänzt (\`append_note\`) oder neu angelegt werden soll.
2. Bestimme einen kurzen, eindeutigen Titel und den passenden Ordner (vorhandene Ordner mit \`list_notes\` ansehen, keine neuen Ordnerbäume erfinden).
3. Aufbau: Überschrift, ein Satz Zusammenfassung, dann der Inhalt in kurzen Absätzen oder Listen. Diktierfehler behutsam glätten, Inhalt nicht verändern.
4. Zwei bis vier passende vorhandene Tags (\`tags\`) und Links \`[[…]]\` zu verwandten Notizen.
5. Mit \`write_note\` anlegen und den Pfad nennen.`,
  ),
  skill(
    'recherche',
    'Recherchiert eine Frage im Web mit mehreren Quellen, prüft sie gegeneinander und legt das Ergebnis mit Quellen als Notiz ab. Auslöser: "recherchiere", "finde heraus", "vergleiche".',
    `
# Recherche

1. Kläre die Frage in einem Satz. Suche zuerst in den eigenen Notizen (\`search_notes\`), was schon bekannt ist.
2. Suche im Web (WebSearch, WebFetch), mindestens drei unabhängige Quellen, bevorzugt Originalquellen.
3. Prüfe wichtige Aussagen gegeneinander. Widersprüche offen benennen, Unsicheres als unsicher markieren.
4. Schreibe \`Agenten/Recherchen/<Datum> <Thema>.md\`: Kurzantwort, Belege mit Link und Datum, offene Fragen.
5. Kurzantwort im Terminal mit Pfad.

Keine Zitate über 15 Wörter, nichts erfinden, Quellen immer angeben.`,
  ),
  skill(
    'zusammenfassen',
    'Fasst eine Notiz, einen Ordner oder Suchergebnisse zusammen und legt die Zusammenfassung ab. Auslöser: "fass zusammen", "Zusammenfassung von".',
    `
# Zusammenfassen

1. Bestimme, was zusammengefasst werden soll (Notiz, Ordner mit \`list_notes\`, oder Suche mit \`search_notes\`). Bei mehr als 30 Notizen erst nachfragen.
2. Lies die Notizen mit \`read_note\`.
3. Schreibe: Kernaussage in zwei Sätzen, die wichtigsten Punkte als Liste mit Links \`[[…]]\`, offene Punkte und Aufgaben.
4. Lege das Ergebnis als \`Agenten/Zusammenfassungen/<Datum> <Thema>.md\` ab, wenn es länger als eine Bildschirmseite ist; sonst nur im Terminal zeigen.`,
  ),
  skill(
    'uebergabe',
    'Schreibt am Ende einer Arbeitssitzung eine Übergabe, damit eine neue Sitzung sofort weitermachen kann. Auslöser: "Übergabe", "Session übergeben", "wo waren wir".',
    `
# Übergabe

1. Fasse die Sitzung zusammen: Ziel, was erledigt wurde, was offen ist, wichtige Entscheidungen und warum, Sackgassen.
2. Nenne die betroffenen Notizen und Dateien mit Pfad.
3. Schreibe \`Agenten/Übergaben/<Datum> <Uhrzeit>.md\` mit \`## Ziel\`, \`## Stand\`, \`## Nächste Schritte\` (nummeriert), \`## Offen und Risiken\`.
4. Zeige den Pfad. Bei "wo waren wir": lies die neueste Übergabe und fasse sie in fünf Sätzen zusammen.`,
  ),
  skill(
    'erklaer-mir',
    'Erklärt Fachbegriffe, Fehlermeldungen oder Technik in einfachen Worten, Schritt für Schritt, mit Vergleichen aus dem Alltag. Auslöser: "erklär mir", "was bedeutet", "versteh ich nicht".',
    `
# Erklär mir

1. Erkläre in einfachem Deutsch, ohne Fachwörter, oder erkläre jedes Fachwort beim ersten Auftreten.
2. Erst der Kern in einem Satz, dann Schritt für Schritt, dann ein Vergleich aus dem Alltag.
3. Bei Fehlermeldungen: was sie bedeutet, die wahrscheinliche Ursache, was man tun kann.
4. Ändere dabei nichts an Notizen oder Dateien. Wenn es hilft, biete an, die Erklärung als Notiz abzulegen.`,
  ),
  // 7.6.0 (Kommandozentrale): a decision looked at from several roles. Idea of an "LLM council" (Andrej Karpathy); our
  // own text, nothing taken from any course or other project.
  skill(
    'council',
    'Prüft eine echte Entscheidung aus mehreren Blickwinkeln, wägt sie gegeneinander ab und gibt eine begründete Empfehlung mit Risiken. Auslöser: "council", "soll ich X oder Y", "ich kann mich nicht entscheiden", "pressure-test das". Nicht für einfache Fakten.',
    `
# Council: eine Entscheidung prüfen

1. Kläre die Frage in einem Satz und die Möglichkeiten (mindestens zwei, auch „nichts tun“). Fehlt Wichtiges (Geld, Zeit,
   Ziel), frag einmal nach, sonst triff begründete Annahmen und nenne sie.
2. Lies passende Notizen der Person (\`search_notes\`), damit die Prüfung ihre Lage kennt.
3. Lass vier Rollen getrennt urteilen, jede in drei bis fünf Sätzen:
   - **Befürworter:** der stärkste Grund für jede Möglichkeit.
   - **Skeptiker:** was schiefgehen kann, versteckte Kosten, blinde Flecken.
   - **Praktiker:** Aufwand, Reihenfolge, was man morgen konkret tun müsste.
   - **Außenblick:** wie es jemand ohne Vorliebe in einem Jahr sieht.
4. Wäge ab: Wo sind sich die Rollen einig, wo nicht, und warum. Keine Mehrheitsabstimmung, sondern Gründe.
5. **Empfehlung** in einem Satz, dann die drei größten Risiken mit je einer Gegenmaßnahme und ein Zeichen, an dem man
   früh merkt, dass die Entscheidung falsch war.
6. Auf Wunsch als \`Agenten/Entscheidungen/<Datum> <Thema>.md\` ablegen. Keine Anlage-, Rechts- oder Gesundheitsberatung:
   dort nur Gesichtspunkte sammeln und auf Fachleute verweisen.`,
  ),
];
