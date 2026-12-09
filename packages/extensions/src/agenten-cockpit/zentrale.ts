import { esc } from '../_types/frame.js';

/**
 * 7.6.0: the Kommandozentrale, an overview at the top of the Agenten-Cockpit. Its functions follow the list of the
 * Obsidian plugin "Agentic OS" by Sebastian Kauffmann (MIT), written for backsAIde from scratch: counts of skills,
 * agents and commands, the skills by category with the most important ones first, today's tasks with progress, and
 * the briefings of the last days. Pure functions of the data, tested without a browser; the worker (ui.ts) loads.
 */

export const ZENTRALE_HTML = [
  '<details id="zentrale" class="zentrale" open>',
  '<summary>Kommandozentrale</summary>',
  '<div class="zhead"><span id="z-stand" class="muted" role="status"></span><button data-action="z-refresh" class="small" title="Alle Angaben der Kommandozentrale neu laden">Aktualisieren</button></div>',
  '<div id="z-counts" class="tiles"></div>',
  '<div class="zgrid">',
  // 7.6.0 (owner): every person has their own folder, each project a folder in it; Claude starts in the project.
  '<section class="zbox" aria-label="Projekte"><h3>Projekte</h3><p id="z-proj-where" class="muted"></p><div id="z-machines"></div><div id="z-projects" class="chips"></div>',
  '<div class="newproj"><label for="z-proj-in" class="sr-only">Name des neuen Projekts</label><input id="z-proj-in" name="z-proj-in" data-action="form" type="text" maxlength="60" autocomplete="off" spellcheck="false" placeholder="Neues Projekt, z. B. Kalender-App"><button data-action="z-proj-new" class="small" title="Projektordner anlegen und Claude darin starten">Anlegen und starten</button></div></section>',
  '<section class="zbox" aria-label="Tagesaufgaben"><h3>Tagesaufgaben</h3><div id="z-tasks"></div></section>',
  // 7.7.0: the subscription limits from Claude's status line (read from the terminal output, no credentials).
  '<section class="zbox" aria-label="Abo-Verbrauch"><h3>Abo-Verbrauch</h3><div id="z-usage"></div></section>',
  '<section class="zbox" aria-label="Briefings"><h3>Briefings</h3><div id="z-briefs" class="chips"></div></section>',
  '</div>',
  // 9.0.0 (design audit P1.4): the former quick start lives here: own commands and agents as chips, and its buttons.
  '<section class="zbox" aria-label="Skills nach Bereich"><h3>Skills</h3><div id="z-skills"></div><div id="z-own"></div>',
  '<div class="actions"><button data-action="refresh" class="small" title="Skills, eigene Befehle und Agenten neu einlesen">Listen neu laden</button><button data-action="skills-install" class="small" title="Fertige Skills für die Arbeit mit deinen Notizen in deinen Skills-Ordner legen (vorhandene bleiben unverändert)">Skill-Paket einrichten</button></div></section>',
  '</details>',
].join('');

export interface Counts {
  skills: number | null;
  agents: number | null;
  commands: number | null;
}

/** The count tiles; null means the list could not be read (shown as "–" with the reason in the title). */
export function countsHtml(c: Counts, why = ''): string {
  const tile = (n: number | null, label: string): string =>
    `<div class="tile"${n === null && why ? ` title="${esc(why)}"` : ''}><span class="n">${n === null ? '–' : n}</span><span class="l">${esc(label)}</span></div>`;
  return tile(c.skills, 'Skills') + tile(c.agents, 'Agenten') + tile(c.commands, 'eigene Befehle');
}

/** "Stand vor …" for the head line, in plain German. */
export function standText(then: number, now: number): string {
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 10) return 'Stand: gerade eben';
  if (s < 60) return `Stand: vor ${s} Sekunden`;
  const m = Math.round(s / 60);
  if (m < 60) return `Stand: vor ${m} ${m === 1 ? 'Minute' : 'Minuten'}`;
  const h = Math.round(m / 60);
  return `Stand: vor ${h} ${h === 1 ? 'Stunde' : 'Stunden'}`;
}

// ---- skills by category ----------------------------------------------------------------------------------------

export const CATEGORIES = ['Planen', 'Notizen', 'Recherche', 'Schreiben', 'Entscheiden', 'Medien', 'Code', 'Sonstiges'] as const;
export type Category = (typeof CATEGORIES)[number];

const RULES: [Category, RegExp][] = [
  ['Entscheiden', /council|entscheid|decision|abwäg|debatte|pressure/i],
  ['Planen', /plan|tag|woche|week|briefing|morgen|morning|agenda|termin|kalender|task|aufgabe|uebergabe|übergabe|handoff/i],
  ['Recherche', /recherch|research|such|search|crawl|scrap|web|quelle/i],
  ['Notizen', /notiz|note|vault|obsidian|wiki|wissen|second.?brain|zusammenfass|summar|ingest/i],
  ['Medien', /video|bild|image|audio|ffmpeg|remotion|film|clip|foto|logo|svg|canva/i],
  ['Code', /code|review|test|git|build|deploy|refactor|debug|api|mcp|typescript|flutter/i],
  ['Schreiben', /schreib|text|write|content|post|social|mail|brief|tone|stil|übersetz|transl|erklär|explain/i],
];

/** The category of a skill by its name and description (first matching rule; names count before descriptions). */
export function categoryOf(name: string, description = ''): Category {
  for (const [c, re] of RULES) if (re.test(name)) return c;
  for (const [c, re] of RULES) if (re.test(description)) return c;
  return 'Sonstiges';
}

/** The description from a SKILL.md front matter (`description: …`, quoted or not), at most 200 characters. */
export function skillDescription(md: string): string {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!fm) return '';
  const line = /^description:\s*(.*)$/m.exec(fm[1] ?? '');
  let d = (line?.[1] ?? '').trim();
  if ((d.startsWith("'") && d.endsWith("'")) || (d.startsWith('"') && d.endsWith('"'))) d = d.slice(1, -1).replace(/''/g, "'");
  return d.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 200);
}

/** Skills of the backsAIde skill package first (the ones the cockpit is built around), then the rest by name. */
export const FIRST = ['morgen-briefing', 'tagesplan', 'wochenplan', 'notiz-anlegen', 'recherche', 'zusammenfassen', 'uebergabe', 'erklaer-mir', 'council'];

export interface SkillInfo {
  name: string;
  description: string;
}

/**
 * The skill matrix: the ten most important skills as chips (package skills first, then the most used from the log,
 * then by name), the rest grouped by category in a folded block. Chips write `/<name>` into the active terminal; their
 * `data-id` is the index into `order` (ids from outside never reach the page).
 */
export function skillMatrixHtml(skills: SkillInfo[], used: string[] = []): { html: string; order: string[] } {
  if (skills.length === 0) return { html: '<p class="muted">Noch keine Skills. „Skill-Paket einrichten“ (hier unten) legt neun fertige an.</p>', order: [] };
  const rank = (n: string): number => {
    const f = FIRST.indexOf(n);
    if (f >= 0) return f;
    const u = used.indexOf(n);
    return u >= 0 ? 100 + u : 1000;
  };
  const sorted = [...skills].sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name, 'de'));
  const top = sorted.slice(0, 10);
  const rest = sorted.slice(10);
  const order = [...top, ...rest].map((s) => s.name);
  const chip = (s: SkillInfo): string => {
    const i = order.indexOf(s.name);
    return `<button class="chip" data-action="z-skill" data-id="z${i}" title="${esc(s.description || 'In das aktive Terminal schreiben')}">/${esc(s.name)}</button>`;
  };
  let html = `<div class="row"><span class="lbl">Wichtigste</span><div class="chips">${top.map(chip).join('')}</div></div>`;
  if (rest.length > 0) {
    html += `<details class="more"><summary>Alle Skills nach Bereich (${rest.length} weitere)</summary>`;
    for (const c of CATEGORIES) {
      const inC = rest.filter((s) => categoryOf(s.name, s.description) === c);
      if (inC.length > 0) html += `<div class="row"><span class="lbl">${esc(c)}</span><div class="chips">${inC.map(chip).join('')}</div></div>`;
    }
    html += '</details>';
  }
  return { html, order };
}

// ---- projects ---------------------------------------------------------------------------------------------------

/** The rules of a project folder name (same as the server, the helper and the agent). */
export function projectOk(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$/.test(name) && !name.includes('..') && !name.endsWith('.') && !['bilder', 'dateien'].includes(name.toLowerCase()) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name);
}

/** A folder name from what the person typed: umlauts spelled out, spaces as dashes, everything else left out. */
export function projectName(input: string): string {
  const map: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };
  return input
    .trim()
    .replace(/[äöüÄÖÜß]/g, (c) => map[c] ?? '')
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/-{2,}/g, '-')
    .replace(/^[._-]+/, '')
    .replace(/[.-]+$/, '')
    .slice(0, 60);
}

/** One chip per project folder (`data-id` = p<index>); where Claude runs is said above the list. */
export function projectsHtml(names: string[]): string {
  if (names.length === 0) return '<span class="muted">Noch keine Projekte. Unten einen Namen eingeben und anlegen.</span>';
  return names.map((n, i) => `<button class="chip" data-action="z-proj" data-id="p${i}" title="Neuer Claude-Reiter in diesem Projektordner">${esc(n)}</button>`).join('');
}

export function projectsWhere(place: string, machine = ''): string {
  if (place === 'none') return 'Claude startet zurzeit nirgends: dein Rechner ist nicht verbunden, und auf dem Server ist Claude nicht erlaubt. Starte den Rechner-Agenten auf deinem PC.';
  const pc = machine ? `Auf deinem Rechner „${machine}“` : 'Auf deinem Rechner';
  return place === 'pc' ? `${pc}, im Arbeitsordner des Rechner-Agenten. Claude startet direkt im gewählten Projekt.` : 'Auf dem Server, in deinem eigenen Ordner ~/arbeit. Claude startet direkt im gewählten Projekt.';
}

/** 8.7.0: one of the person's computers as `terminal.projects` lists them (in the order new sessions try them). */
export interface Machine {
  id: string;
  name: string;
  connected: boolean;
}

/** The computers of an answer of `terminal.projects` (checked, at most 20). */
export function machinesOf(r: unknown): Machine[] {
  const list = (r as { machines?: unknown } | null)?.machines;
  if (!Array.isArray(list)) return [];
  return list
    .filter((m): m is Machine => typeof m === 'object' && m !== null && typeof (m as Machine).id === 'string' && /^[0-9a-f]{16}$/.test((m as Machine).id) && typeof (m as Machine).name === 'string' && typeof (m as Machine).connected === 'boolean')
    .slice(0, 20);
}

/**
 * 8.7.0 (owner, 06.12.2026): with two or more computers the person picks which one Claude tries first. When it does
 * not answer within a few seconds, Claude starts on the next connected one by itself. One chip per computer (`data-id`
 * = m<index>), the first one pressed.
 */
export function machinesHtml(list: Machine[]): string {
  if (list.length < 2) return '';
  const chips = list.map((m, i) => `<button class="chip" data-action="z-machine" data-id="m${i}" aria-pressed="${i === 0 ? 'true' : 'false'}" title="${i === 0 ? 'Diesen Rechner versucht Claude zuerst' : 'Diesen Rechner zuerst versuchen'}">${esc(m.name)} <span class="muted">${m.connected ? 'verbunden' : 'nicht verbunden'}</span></button>`).join('');
  return `<p class="muted">Claude versucht zuerst „${esc(list[0]?.name ?? '')}“. Antwortet dieser Rechner nicht, startet Claude von selbst auf dem nächsten verbundenen.</p><div class="chips" role="group" aria-label="Welcher Rechner zuerst">${chips}</div>`;
}

/**
 * 8.7.0: where a new session runs, for the note of its tab: "Läuft auf Werkstatt-PC, Surface war nicht erreichbar." From
 * the answer of `terminal.list` and the session id; '' when the session is not on a computer (or the server is older).
 */
export function whereNote(list: unknown, id: string): string {
  if (!Array.isArray(list)) return '';
  const s = (list as { id?: unknown; machine?: unknown; skipped?: unknown }[]).find((x) => x.id === id);
  if (!s || typeof s.machine !== 'string' || s.machine === '') return '';
  const skipped = Array.isArray(s.skipped) ? s.skipped.filter((n): n is string => typeof n === 'string' && n !== '') : [];
  if (skipped.length === 0) return `Läuft auf „${s.machine}“.`;
  const names = skipped.map((n) => `„${n}“`);
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}`;
  return `Läuft auf „${s.machine}“, ${who} ${skipped.length === 1 ? 'war' : 'waren'} nicht erreichbar.`;
}

/**
 * 8.6.0: commands (PowerShell and Bash) are blocked for Claude on the person's computer by default; the switch is only
 * there, in the tray menu of the Rechner-Agent (never from the server or this page). Said where it applies.
 */
export const COMMANDS_BLOCKED = 'Befehle gesperrt: Claude darf auf deinem PC keine Befehle ausführen (PowerShell und Bash). Ändern kannst du das nur am PC: Symbol des Rechner-Agenten unten rechts › „Claude darf auf diesem PC Befehle ausführen (PowerShell und Bash)“.';

/**
 * The hint above for an answer of `terminal.projects`, or '' (on the server, allowed, or an older agent). 8.7.0: with
 * `machine` (where the session runs) only when the answer is about that computer (review 8.7.0, I1).
 */
export function commandsNote(r: unknown, machine = ''): string {
  const x = (r ?? {}) as { place?: unknown; commands?: unknown; machine?: unknown };
  if (machine !== '' && typeof x.machine === 'string' && x.machine !== machine) return '';
  return x.place === 'pc' && x.commands === 'blocked' ? COMMANDS_BLOCKED : '';
}

// ---- today's tasks ----------------------------------------------------------------------------------------------

export const TASKS_NOTE = 'Agenten/Tagesaufgaben.md';

/** A first list when there is none (written only when the person asks for it). */
export const TASKS_START = [
  '# Tagesaufgaben',
  '',
  'Diese Liste ist eine normale Notiz. Abhaken, ändern, ergänzen: die Kommandozentrale zeigt den Stand.',
  '',
  '- [ ] Briefing lesen',
  '- [ ] Die wichtigste Aufgabe von heute anfangen',
  '- [ ] Am Ende eine Übergabe schreiben (Skill „uebergabe“)',
  '',
].join('\n');

export interface TaskLine {
  /** Line number in the note. */
  line: number;
  done: boolean;
  text: string;
}

/** The checklist lines `- [ ] …` / `- [x] …` (also `*` and `+`, indented) of a note. */
export function parseTasks(text: string): TaskLine[] {
  const out: TaskLine[] = [];
  text.split('\n').forEach((l, line) => {
    const m = /^\s*[-*+]\s+\[([ xX])\]\s+(?!\s)(.*)$/.exec(l); // 9.1.1: (?!\s) keeps the blank run from being given back (ReDoS, S8786)
    if (m) out.push({ line, done: m[1] !== ' ', text: (m[2] ?? '').trim() });
  });
  return out;
}

/** The note with one task ticked or unticked (by line number); null when that line is no task any more. */
export function toggleTask(text: string, line: number): string | null {
  const lines = text.split('\n');
  const l = lines[line];
  if (l === undefined) return null;
  const m = /^(\s*[-*+]\s+\[)([ xX])(\].*)$/.exec(l);
  if (!m) return null;
  lines[line] = `${m[1]}${m[2] === ' ' ? 'x' : ' '}${m[3]}`;
  return lines.join('\n');
}

/** Progress bar and the list; each task is a button that ticks it (`data-id` = t<line>). */
export function tasksHtml(tasks: TaskLine[] | null): string {
  if (tasks === null) return `<p class="muted">Noch keine Liste „${esc(TASKS_NOTE)}“.</p><button data-action="z-tasks-new" class="small">Liste anlegen</button>`;
  if (tasks.length === 0) return `<p class="muted">In „${esc(TASKS_NOTE)}“ steht keine Aufgabe (Zeilen wie „- [ ] Text“).</p>`;
  const done = tasks.filter((t) => t.done).length;
  const pct = Math.round((done / tasks.length) * 100);
  // A real <progress> (the frame cleaner drops style attributes; this one also reads out for screen readers).
  const bar = `<progress class="bar" max="100" value="${pct}" aria-label="Erledigt"></progress><p class="muted">${done} von ${tasks.length} erledigt (${pct} %)</p>`;
  const items = tasks
    .slice(0, 20)
    .map((t) => `<li><button class="task${t.done ? ' done' : ''}" data-action="z-task" data-id="t${t.line}" aria-pressed="${t.done}" title="${t.done ? 'Wieder öffnen' : 'Abhaken'}">${t.done ? '☑' : '☐'} ${esc(t.text.slice(0, 120))}</button></li>`)
    .join('');
  return `${bar}<ul class="tasks">${items}</ul>${tasks.length > 20 ? `<p class="muted">… und ${tasks.length - 20} weitere in der Notiz.</p>` : ''}`;
}

/** The line number a task button's `data-id` names (`t7` → 7), or null. */
export function taskLine(id: string): number | null {
  const m = /^t(\d{1,5})$/.exec(id);
  return m ? Number(m[1]) : null;
}

// ---- usage (7.7.0) ------------------------------------------------------------------------------------------------

export interface Usage {
  five: number | null;
  fiveUntil: string;
  week: number | null;
  weekUntil: string;
  /** Claude's status line said "noch keine Angabe" (no limits before the first answer, or not a subscription). */
  none: boolean;
  at: number;
}

/** Strips terminal control sequences (colours, cursor moves, titles) so the status line can be read as text. */
export function plainText(s: string): string {
  return s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-_]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
}

/**
 * The last status line of the cockpit in `text` ("… · Abo: 5 Std. 23 % bis Mi., 12:06 · Woche 41 %"), or null. The
 * numbers are bounded to 0-100; the "bis" parts are short plain text.
 */
export function parseUsage(text: string, at: number): Usage | null {
  const plain = plainText(text);
  const i = plain.lastIndexOf('Abo: ');
  if (i < 0) return null;
  const line = plain.slice(i + 5, i + 200).split(/[\r\n]/)[0] ?? '';
  if (line.startsWith('noch keine Angabe')) return { five: null, fiveUntil: '', week: null, weekUntil: '', none: true, at };
  const part = (label: string): { p: number | null; until: string } => {
    const m = new RegExp(`${label} (\\d{1,3}) %(?: bis ([A-Za-zäöü.,: 0-9]{1,20}?))?(?: ·|\\s*$)`).exec(line);
    const p = m ? Math.min(100, Number(m[1])) : null;
    return { p, until: m?.[2]?.trim() ?? '' };
  };
  const f = part('5 Std\\.');
  const w = part('Woche');
  if (f.p === null && w.p === null) return null;
  return { five: f.p, fiveUntil: f.until, week: w.p, weekUntil: w.until, none: false, at };
}

/** 9.0.0 (design audit P1.3): the head line without numbers. */
export const USAGE_NONE = 'Verbrauch: noch keine Angabe';

/** 9.0.0 (design audit P1.3): the usage in the cockpit's head line, "5 Std. 23 % · Woche 41 %" (only the parts known). */
export function usageLine(u: Usage | null): string {
  if (u === null || u.none) return USAGE_NONE;
  const parts = [u.five === null ? '' : `5 Std. ${u.five} %`, u.week === null ? '' : `Woche ${u.week} %`].filter(Boolean);
  return parts.length ? parts.join(' · ') : USAGE_NONE;
}

/** The usage box: two bars with the reset times, or a plain hint. */
export function usageHtml(u: Usage | null): string {
  if (u === null) return '<p class="muted">Erscheint, sobald Claude im Cockpit läuft und geantwortet hat (aus Claudes Statuszeile).</p>';
  if (u.none) return '<p class="muted">Claude meldet noch keine Abo-Grenzen: Sie kommen nach der ersten Antwort, und nur bei einem Claude-Abo (Pro, Max).</p>';
  const row = (label: string, p: number | null, until: string): string =>
    p === null ? '' : `<p>${esc(label)}: <b>${p} %</b>${until ? ` <span class="muted">(neu ab ${esc(until)})</span>` : ''}</p><progress class="bar${p >= 80 ? ' hoch' : ''}" max="100" value="${p}" aria-label="${esc(label)}"></progress>`;
  return row('5 Stunden', u.five, u.fiveUntil) + row('Woche', u.week, u.weekUntil);
}

// ---- briefings --------------------------------------------------------------------------------------------------

/** Briefing notes (`Agenten/Briefings/JJJJ-MM-TT.md`) from a folder listing, newest first, at most `max`. */
export function briefDates(paths: string[], max = 7): string[] {
  const out: string[] = [];
  for (const p of paths) {
    const m = /(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/.exec(p);
    if (m && !out.includes(m[1] as string)) out.push(m[1] as string);
  }
  return out.sort().reverse().slice(0, max);
}

/** One chip per briefing date; the one shown is marked. `data-id` = b<index>. */
export function briefsHtml(dates: string[], shown: string | null): string {
  if (dates.length === 0) return '<span class="muted">Noch keine Briefings.</span>';
  return dates
    .map((d, i) => `<button class="chip${d === shown ? ' on' : ''}" data-action="z-brief" data-id="b${i}"${d === shown ? ' aria-current="true"' : ''}>${esc(d.split('-').reverse().join('.'))}</button>`)
    .join('');
}
