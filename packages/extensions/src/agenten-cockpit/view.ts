import { esc } from '../_types/frame.js';
import { USAGE_NONE, ZENTRALE_HTML } from './zentrale.js';

/**
 * The interface of the Agenten-Cockpit as HTML for the frame runtime (the page part runs in a Worker and only describes
 * it; the runtime cleans and draws it, mounts the terminal widgets and reports clicks and inputs). Pure functions of the
 * cockpit's state, so they are tested without a browser.
 *
 * Ids for `data-id` must start with a letter (runtime cleaner): tabs are `t1, t2 …`, list entries `c0`, `s0`, `a0` (index
 * into the worker's own lists), never a name from outside.
 */

export type TabState = 'verbinde' | 'läuft' | 'beendet' | 'anderswo' | 'weg' | 'fehler';

export interface Tab {
  key: string;
  /** Server session id, null until opened. */
  id: string | null;
  title: string;
  program: 'claude' | null;
  agent: string | null;
  state: TabState;
  /** Shown under the tabs while this tab is active (error text, hint). */
  note: string;
}

/** A button that writes something into the active terminal. */
export interface Key {
  id: string;
  label: string;
  title: string;
  send: string;
  group?: string;
}

/** Steering keys (Claude's menus and questions; also on a phone without arrow keys). Not written to the log. */
export const NAV: Key[] = [
  { id: 'kUp', label: '↑', title: 'Pfeil hoch (Auswahl in Claudes Menüs)', send: '\x1b[A' },
  { id: 'kDown', label: '↓', title: 'Pfeil runter', send: '\x1b[B' },
  { id: 'kEnter', label: '↵', title: 'Eingabe: Auswahl bestätigen oder Nachricht senden', send: '\r' },
  { id: 'kTab', label: 'Tab', title: 'Tab: Vorschlag übernehmen', send: '\t' },
  { id: 'kMode', label: 'Modus ⇄', title: 'Berechtigungsmodus wechseln (Shift+Tab): normal, Änderungen annehmen, Plan, Auto', send: '\x1b[Z' },
  { id: 'kYes', label: 'Ja', title: 'Taste y', send: 'y' },
  { id: 'kNo', label: 'Nein', title: 'Taste n', send: 'n' },
  { id: 'kEsc', label: 'Anhalten', title: 'Esc: laufende Antwort anhalten oder Menü schließen', send: '\x1b' },
  // 8.8.0: Claude Code's full-screen view pages with these keys; a phone has none. 9.0.0 (app audit P2.12): "Seite",
  // because on a phone "Bild" reads as a photo; the titles keep the PC's key name.
  { id: 'kPgUp', label: 'Seite ↑', title: 'Bild hoch: im Gespräch zurückblättern', send: '\x1b[5~' },
  { id: 'kPgDn', label: 'Seite ↓', title: 'Bild runter: im Gespräch vorblättern', send: '\x1b[6~' },
];

/**
 * Claude Code's own commands (checked at code.claude.com/docs/en/commands, 21.11.2026), grouped. 9.0.0 (design audit
 * P1.3): the group "Konto" (/usage, /status, /permissions) is gone; the usage stands in the head line instead.
 */
export const CMD_GROUPS = ['Sitzung', 'Erweitern'];
export const CMDS: Key[] = [
  { group: 'Sitzung', id: 'kModel', label: 'Modell', title: 'Modell wählen (/model)', send: '/model\r' },
  { group: 'Sitzung', id: 'kEffort', label: 'Denkstufe', title: 'Wie gründlich Claude nachdenkt (/effort)', send: '/effort\r' },
  { group: 'Sitzung', id: 'kPlan', label: 'Planen', title: 'Erst planen, dann handeln (/plan)', send: '/plan\r' },
  { group: 'Sitzung', id: 'kContext', label: 'Kontext', title: 'Wie voll ist der Kontext (/context)', send: '/context\r' },
  { group: 'Sitzung', id: 'kCompact', label: 'Kompakt', title: 'Verlauf zusammenfassen und Platz schaffen (/compact)', send: '/compact\r' },
  { group: 'Sitzung', id: 'kRewind', label: 'Rückgängig', title: 'Zu einem früheren Stand zurück (/rewind)', send: '/rewind\r' },
  { group: 'Sitzung', id: 'kRecap', label: 'Kurzfassung', title: 'Ein Satz, worum es in dieser Sitzung geht (/recap)', send: '/recap\r' },
  { group: 'Sitzung', id: 'kResume', label: 'Fortsetzen', title: 'Eine frühere Unterhaltung fortsetzen (/resume)', send: '/resume\r' },
  { group: 'Sitzung', id: 'kDiff', label: 'Änderungen', title: 'Was Claude an Dateien geändert hat (/diff)', send: '/diff\r' },
  { group: 'Erweitern', id: 'kPlugin', label: 'Plugins', title: 'Plugins und Marktplätze verwalten (/plugin)', send: '/plugin\r' },
  { group: 'Erweitern', id: 'kMcp', label: 'MCP', title: 'Angebundene MCP-Server (/mcp)', send: '/mcp\r' },
  { group: 'Erweitern', id: 'kSkills', label: 'Skills', title: 'Alle Skills, die Claude kennt (/skills)', send: '/skills\r' },
  { group: 'Erweitern', id: 'kMemory', label: 'Gedächtnis', title: 'CLAUDE.md und Erinnerungen bearbeiten (/memory)', send: '/memory\r' },
  { group: 'Erweitern', id: 'kHelp', label: 'Hilfe', title: 'Alle Befehle von Claude Code (/help)', send: '/help\r' },
];

function keyButton(k: Key, disabled = false): string {
  // 7.4.2 (UI review): a label with words stays the accessible name (voice control says what it sees), the title
  // explains; only a symbol (↑ ↓ ↵) gets the spoken name.
  const named = /\p{L}/u.test(k.label) ? '' : ` aria-label="${esc(k.title)}"`;
  // 9.0.0: the id lets the worker enable and disable a key (ui.set finds elements by id).
  // 9.0.0 (design check): "Anhalten" stops Claude and must not look like "Ja"; it stands apart in the warning colour.
  const cls = k.id === 'kEsc' ? ' class="stop"' : '';
  return `<button id="${esc(k.id)}"${cls} data-action="key" data-id="${esc(k.id)}" title="${esc(k.title)}"${named}${disabled ? ' disabled' : ''}>${esc(k.label)}</button>`;
}

/** 9.0.0 (design audit P2.1): the steering keys only work in a running session; without one they are disabled. */
export function keysLive(t: Pick<Tab, 'id' | 'state'> | undefined): boolean {
  return !!t?.id && t.state === 'läuft';
}

/** 9.0.0 (design audit P3.2): the brand name with its coloured "AI", as in the app's header. */
export const BRAND_HTML = '<span class="brand">backs<b class="ai">AI</b>de Agenten-Cockpit</span>';

export const COCKPIT_HTML = [
  '<main class="cockpit">',
  // 7.7.0: the overview (Kommandozentrale) on top, the chats below it like a drawer (Vorbild Agentic OS, own code).
  ZENTRALE_HTML,
  // 9.0.0 (design audit P2.2): one main button ("+ Claude"), the rest quiet; window, height and folding as small symbol
  // buttons. P1.3: the subscription usage stays in sight next to the tabs (from Claude's status line).
  '<header class="top">',
  BRAND_HTML,
  '<nav id="tabs" class="tabs" aria-label="Sitzungen"></nav>',
  `<span id="usage" class="usage" role="status" title="Abo-Verbrauch laut Claudes Statuszeile (5 Stunden und Woche)">${USAGE_NONE}</span>`,
  '<div class="adds">',
  '<button data-action="new-claude" class="primary" title="Neuer Reiter mit Claude Code">+ Claude</button>',
  '<button data-action="new-shell" title="Neuer Reiter mit einer Befehlszeile auf dem Server">+ Terminal</button>',
  '<button id="popout" data-action="popout" class="icon" title="Das Cockpit in einem eigenen Fenster öffnen, zum Beispiel für einen zweiten Bildschirm" aria-label="Eigenes Fenster"><span class="ci i-window" aria-hidden="true"></span></button>',
  // The height step is part of the name (hidden text "Höhe: " plus the visible step), so the name says what is set.
  '<button id="drawer-size" data-action="drawer-size" class="icon small" title="Höhe des Chat-Bereichs ändern (Klein, Mittel, Groß, Ganz)"><span class="ci i-height" aria-hidden="true"></span><span class="sr-only">Höhe: </span><span id="drawer-size-v">Ganz</span></button>',
  '<button id="drawer-toggle" data-action="drawer-toggle" class="icon small" title="Chat-Bereich ein- oder ausklappen; die Sitzungen laufen weiter"><span id="dt-up" class="ci i-up" aria-hidden="true"></span><span id="dt-down" class="ci i-down" aria-hidden="true"></span><span id="dt-in" class="sr-only">Chats einklappen</span><span id="dt-out"></span></button>',
  // 8.4.0: the switch "Oberfläche" between the cockpit and the J/A surfaces (drawn here only on the classic surface).
  '<span id="surface-slot" class="surface-slot"></span>',
  '</div>',
  '</header>',
  // 9.0.0 (design audit P2.3): the actions of the active tab, opened by tapping that tab again (9.1.0; was a "…"
  // button; the frame knows no context menu); the question row for a name or a folder sits right below.
  '<div id="tabmenu" class="tabmenu" role="group" aria-label="Aktiver Reiter"><span class="lbl">Aktiver Reiter</span>',
  '<button data-action="rename" title="Dem aktiven Reiter einen eigenen Namen geben">Umbenennen</button>',
  '<button data-action="folder" title="Claude im aktiven Reiter in einem Projektordner unter ~/arbeit arbeiten lassen (wird angelegt)">Arbeitsordner</button>',
  '<button id="app-toggle" data-action="app-toggle" title="Neue Claude-Reiter auch in der Claude-App und auf claude.ai zeigen (Fernsteuerung) oder nicht">Claude-App: aus</button>',
  '<button data-action="tabmenu-close" class="small" title="Menü des Reiters schließen">Schließen</button>',
  '</div>',
  // 7.4.4 (UI review): the field has a name and no autofill or spell marks (folder and tab names); Enter takes it like
  // "Übernehmen", Escape cancels (the frame runtime reports both as `enter` / `escape`).
  '<div id="ask" class="ask"><label id="ask-lbl" for="ask-in"></label><input id="ask-in" name="ask-in" data-action="form" type="text" maxlength="60" autocomplete="off" spellcheck="false"><button data-action="ask-ok" class="primary">Übernehmen</button><button data-action="ask-cancel">Abbrechen</button></div>',
  '<div id="dsz" class="dsz"></div>',
  '<div id="drawer" class="drawer">',
  '<section class="keys" aria-label="Steuern">',
  ...NAV.map((k) => keyButton(k, true)),
  '<button id="take" data-action="take" title="Diese Sitzung wieder in dieses Fenster holen">Hierher holen</button>',
  '<span id="state" class="state" role="status"></span>',
  '</section>',
  '<p id="hint" class="hint" role="status" aria-live="polite"></p>',
  // 7.7.0 (review M1): asked once before Claude sessions also show in the Claude app.
  '<div id="app-ask" class="ask" role="group" aria-label="Claude-App"><span>Sollen Claude-Sitzungen aus dem Cockpit auch in deiner Claude-App und auf claude.ai erscheinen? Dort kannst du mitlesen und weiterschreiben. Wer in dein Claude-Konto kommt, kann solche Sitzungen dann ebenfalls steuern.</span><button data-action="app-yes">Ja, zeigen</button><button data-action="app-no">Nein</button></div>',
  '<div id="terms" class="terms"></div>',
  '</div>',
  '<details id="d-cmds" class="cmds" open>',
  '<summary>Befehle für Claude</summary>',
  // 9.0.0: the order Sitzung, Einfügen, Erweitern.
  `<div class="row"><span class="lbl">Sitzung</span><div class="chips">${CMDS.filter((c) => c.group === 'Sitzung').map((c) => keyButton(c)).join('')}</div></div>`,
  // 9.0.0 (design audit P2.3): what goes into Claude's input, a group of its own.
  '<div class="row"><span class="lbl">Einfügen</span><div class="chips">',
  '<button data-action="note" title="Den Pfad der gerade offenen Notiz ins Terminal schreiben">Aktive Notiz einfügen</button>',
  '<button data-action="vorgang" title="Claude bitten, deinen neuesten Vorgang zu lesen und dort weiterzumachen (wird nur eingetragen, du schickst es selbst ab)">Letzten Vorgang laden</button>',
  '</div></div>',
  `<div class="row"><span class="lbl">Erweitern</span><div class="chips">${CMDS.filter((c) => c.group === 'Erweitern').map((c) => keyButton(c)).join('')}</div></div>`,
  '<p class="muted">Kopieren: Text im Terminal mit der Maus markieren, dann Strg+C. Ohne Markierung unterbricht Strg+C wie gewohnt. Einfügen: Strg+V.</p>',
  '<p class="muted">Bilder und Dateien (PDF, Office, Text; bis 10 MB) ins Terminal ziehen, mit Strg+V einfügen oder auf dem Handy mit „+“ anhängen: Bilder landen in ~/arbeit/bilder, Dateien in ~/arbeit/dateien, der Pfad steht dann in der Eingabe.</p>',
  '</details>',
  '<details id="d-brief" class="brief" open>',
  '<summary>Briefing heute</summary>',
  '<div id="brief-text" class="brieftext"></div>',
  '<div class="chips"><button data-action="brief-make" title="Claude schreibt mit dem Skill „morgen-briefing“ das Briefing für heute">Briefing erstellen</button><button data-action="brief-go" title="Claude liest das Briefing und fängt mit dem wichtigsten Punkt an">Hiermit weiterarbeiten</button><button data-action="brief-load" class="small">Neu laden</button></div>',
  '</details>',
  '<details id="d-log" class="log">',
  '<summary>Zuletzt gesendet</summary>',
  '<ul id="log" class="loglist"></ul>',
  '<p class="muted">Steht auch in der Notiz „Agenten/Verlauf.md“ (nur Befehlsnamen, nie deine Eingaben).</p>',
  '</details>',
  '<details id="d-plan" class="plan">',
  '<summary>Geplanter Agenten-Lauf (Claude Code)</summary>',
  '<div class="field"><label for="plan-on">Eingeschaltet</label><input id="plan-on" data-action="form" type="checkbox"></div>',
  '<div class="field"><label for="plan-every">Alle … Minuten</label><input id="plan-every" name="plan-every" data-action="form" type="number" min="15" max="10080" value="1440"></div>',
  '<div class="field"><label for="plan-task">Auftrag an Claude</label><textarea id="plan-task" name="plan-task" data-action="form" rows="3" maxlength="4000">Fasse die Notizen zusammen, die heute geändert wurden.</textarea></div>',
  '<button data-action="save">Speichern</button> <button data-action="now">Jetzt ausführen</button>',
  '<p id="last" class="muted"></p>',
  '<p class="muted">Claude arbeitet dabei mit deinen Notizen. Das Ergebnis steht danach in der Notiz „Agenten/Läufe.md“.</p>',
  '</details>',
  '</main>',
].join('');

/** What the keys send to the active terminal, by id. */
export const KEYS: Record<string, string> = Object.fromEntries([...NAV, ...CMDS].map((k) => [k.id, k.send]));

/** The label of a command button for the log, or null for a steering key (those are not logged). */
export function cmdLabel(id: string): string | null {
  return CMDS.find((c) => c.id === id)?.label ?? null;
}

/** A project folder name under ~/arbeit: letters, digits, `.`, `_`, `-`, no leading dot. */
export function folderOk(name: string): boolean {
  return /^[A-Za-z0-9ÄÖÜäöüß][A-Za-z0-9ÄÖÜäöüß._-]{0,59}$/.test(name) && !name.includes('..');
}

/**
 * What moves a session into `~/arbeit/<name>` (created if missing): Claude Code runs the folder command in its shell
 * mode (`!`) and then moves with `/cd`; a command line does both in one line.
 */
export function folderSteps(name: string, claude: boolean): string[] {
  const dir = `~/arbeit/${name}`;
  return claude ? [`!mkdir -p ${dir}\r`, `/cd ${dir}\r`] : [`mkdir -p ${dir} && cd ${dir}\r`];
}

/** Today's briefing note, by the device's local date. */
export function briefPath(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `Agenten/Briefings/${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.md`;
}

/** What "Hiermit weiterarbeiten" writes into Claude's input. */
export function briefPrompt(path: string): string {
  return `Lies die backsAIde-Notiz "${path}" und hilf mir, mit dem wichtigsten Punkt daraus anzufangen.\r`;
}

/** One line of the log (also appended to Agenten/Verlauf.md). */
export function logLine(d: Date, tab: string, label: string): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  const clean = (s: string): string => s.replace(/[\r\n\x00-\x1f\x7f|]/g, ' ').trim().slice(0, 60);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} · ${clean(tab)} · ${clean(label)}`;
}

export function logHtml(lines: string[]): string {
  if (lines.length === 0) return '<li class="muted">Noch nichts gesendet.</li>';
  return lines.map((l) => `<li>${esc(l)}</li>`).join('');
}

const STATE_TEXT: Record<TabState, string> = {
  verbinde: 'verbinde …',
  läuft: 'läuft',
  beendet: 'beendet',
  anderswo: 'in einem anderen Fenster geöffnet',
  weg: 'nicht mehr verbunden',
  fehler: 'nicht gestartet',
};

export function stateText(s: TabState): string {
  return STATE_TEXT[s];
}

/** 7.4.4 (UI review): what the close button of a running session shows after the first click (a second one ends it). */
export const CLOSE_ASK = 'Wirklich beenden?';

/**
 * The tab bar: one button per tab, the active one marked, each with its own close button. 7.4.4: `armed` is the tab
 * whose close button waits for the second click.
 */
export function tabsHtml(tabs: Tab[], active: string | null, armed: string | null = null): string {
  if (tabs.length === 0) return '<span class="muted">Keine Sitzung offen.</span>';
  return tabs
    .map((t) => {
      const on = t.key === active ? ' on' : '';
      const dot = t.state === 'läuft' ? 'live' : t.state === 'verbinde' ? 'wait' : 'off';
      // 7.4.2 (UI review): the active session and its state also for screen readers, not only by class and dot colour.
      // 9.1.0: the active tab opens its own actions (rename, folder, Claude app) when tapped again (was a "…" button).
      return `<span class="tab${on}"><button class="tabbtn ${dot}" data-action="tab" data-id="${esc(t.key)}" title="${esc(stateText(t.state))}${on ? ' · nochmal antippen: umbenennen, Arbeitsordner, Claude-App' : ''}"${on ? ' aria-current="true" aria-haspopup="true"' : ''}>${esc(t.title)}<span class="sr-only">, ${esc(stateText(t.state))}</span></button><button id="x-${esc(t.key)}" class="x" data-action="close" data-id="${esc(t.key)}" title="Sitzung beenden" aria-label="${esc(t.title)} beenden">${t.key === armed ? CLOSE_ASK : '×'}</button></span>`;
    })
    .join('');
}

/**
 * The terminal widgets, one per tab (the runtime keeps a mounted widget when this is drawn again). 7.4.4 (UI review): a
 * named section (a region for screen readers; a div may not carry a name; the cleaner keeps only a few roles).
 */
export function termsHtml(tabs: Tab[]): string {
  return tabs.map((t) => `<section id="term-${esc(t.key)}" class="term" data-terminal="${esc(t.key)}" aria-label="${esc(/^Terminal\b/.test(t.title) ? t.title : `Terminal ${t.title}`)}"></section>`).join('');
}

/**
 * Chips of the person's own commands, skills or agents: commands and skills write `/name` into the active terminal,
 * agents open a new tab. 9.0.0 (design audit P1.4): an empty list draws nothing (the counts above already say 0).
 */
export function chipsHtml(kind: 'c' | 's' | 'a', names: string[] | null, error = ''): string {
  if (names === null) return `<span class="muted">nicht verfügbar: ${esc(error)}</span>`;
  if (names.length === 0) return '';
  const action = kind === 'a' ? 'agent' : 'quick';
  const tip = kind === 'a' ? 'Neuer Reiter: Claude mit diesem Agenten' : 'In das aktive Terminal schreiben';
  return names.map((n, i) => `<button class="chip" data-action="${action}" data-id="${kind}${i}" title="${esc(tip)}">${kind === 'a' ? '' : '/'}${esc(n)}</button>`).join('');
}

/**
 * 9.0.0 (design audit P1.4): own commands and agents in the Skills box of the Kommandozentrale (the skills themselves
 * are the matrix above them), one row each and only when there are any; a reading error is said once.
 */
export function ownHtml(commands: string[], agents: string[], error = ''): string {
  if (error) return `<p class="muted">${esc(error)}</p>`;
  const row = (label: string, html: string): string => (html ? `<div class="row"><span class="lbl">${label}</span><div class="chips">${html}</div></div>` : '');
  return row('Befehle', chipsHtml('c', commands)) + row('Agenten', chipsHtml('a', agents));
}

/** Names from a folder listing: commands and agents are `name.md`, skills are folders. Hidden and odd entries go. */
export function namesOf(kind: 'commands' | 'skills' | 'agents', list: string[]): string[] {
  const out: string[] = [];
  for (const f of list) {
    // 7.1 (Pi test): `synced` is Claude Code's folder for skills taken over from claude.ai, not a skill itself.
    const n = kind === 'skills' ? (f === 'synced' ? '' : f) : f.endsWith('.md') ? f.slice(0, -3) : '';
    if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(n) && !out.includes(n)) out.push(n);
  }
  return out.sort((a, b) => a.localeCompare(b, 'de'));
}

/** The index a chip's `data-id` names (`c3` → 3), or null. */
export function chipIndex(id: string, kind: 'c' | 's' | 'a'): number | null {
  const m = new RegExp(`^${kind}(\\d{1,4})$`).exec(id);
  return m ? Number(m[1]) : null;
}

/** The text "Aktive Notiz einfügen" writes: the note's path, so Claude reads it over the notes tools. */
export function noteRef(path: string): string {
  return `die backsAIde-Notiz "${path.replace(/["\r\n\x00-\x1f\x7f]/g, '')}" `;
}

/**
 * 7.2: what "Letzten Vorgang laden" writes into Claude's input (not sent: the person adds to it and sends it). The tools
 * come from the notes gateway (`vorgaenge_liste`, `vorgang_lesen`). Review 7.2 (finding 2): the Vorgang is read for
 * information only; Claude asks before it carries out anything from it (it may hold text from other sessions).
 */
export const VORGANG_PROMPT = 'Hole mit dem backsAIde-Werkzeug vorgaenge_liste meinen neuesten Vorgang und lies ihn mit vorgang_lesen zur Information. Fasse mir kurz zusammen, wo wir stehen, und frag mich, bevor du etwas daraus ausführst. ';

/**
 * 7.2: the text for an image put into the person's folder: its path in double quotes (a path with a quote or a control
 * character is not written at all). For Claude Code as a bracketed paste, so it takes the path as pasted.
 */
export function imageRef(path: string, claude: boolean): string | null {
  if (path === '' || path.length > 1000 || /["\x00-\x1f\x7f]/.test(path)) return null;
  const text = `"${path}" `;
  return claude ? `\x1b[200~${text}\x1b[201~` : text;
}

/** Colour schemes of the terminal (setting "farben"). */
export const THEMES: Record<string, Record<string, string>> = {
  // 7.4: the violet dark of the app (was brown); the ANSI colours stay as they are, so errors and success stay apart.
  // 7.4.2: the background is the page colour of the app, so the terminal is not a violet stripe of its own.
  // 9.0.0: the page colours of "Papier mit Lila" (dark: --bg, the same as the terminal box --term; light: --surface).
  Dunkel: { background: '#111014', foreground: '#e2ddfe', cursor: '#a594f9', selectionBackground: '#3d3470' },
  Hell: {
    background: '#fffcf0', foreground: '#1c1b1a', cursor: '#5746af', selectionBackground: '#ece8f6',
    black: '#1c1b1a', red: '#b3261e', green: '#2e7d32', yellow: '#8a6d00', blue: '#1f5fa8', magenta: '#7b3fa0', cyan: '#00796b', white: '#65636d',
    brightBlack: '#65636d', brightRed: '#c62828', brightGreen: '#388e3c', brightYellow: '#9e7c00', brightBlue: '#2a6fc0', brightMagenta: '#8e4bb5', brightCyan: '#00897b', brightWhite: '#1c1b1a',
  },
  Kontrast: { background: '#000000', foreground: '#ffffff', cursor: '#ffff00', selectionBackground: '#444444' },
  Nacht: { background: '#1e1e2e', foreground: '#cdd6f4', cursor: '#f5e0dc', selectionBackground: '#45475a', blue: '#89b4fa', green: '#a6e3a1', red: '#f38ba8', yellow: '#f9e2af' },
};

/** The widget options for the person's settings (font size, colour scheme). */
export function termOptions(settings: Record<string, unknown>): string {
  const size = typeof settings.schrift === 'number' && Number.isFinite(settings.schrift) ? Math.max(10, Math.min(28, Math.round(settings.schrift))) : 14;
  const theme = THEMES[typeof settings.farben === 'string' && Object.hasOwn(THEMES, settings.farben) ? settings.farben : 'Dunkel'];
  return JSON.stringify({ fontSize: size, theme });
}

/** A readable line for an error code the server or the page sends. */
export function errorText(code: string): string {
  const c = code.replace(/^Error:\s*/, '');
  // 7.3: Claude Code on the person's own computer (Rechner-Agent).
  if (c.includes('rechner_offline')) return 'Dein Rechner ist nicht verbunden. Starte dort den backsAIde Rechner-Agenten (Symbol unten rechts, lila = verbunden), dann geht es wieder. Auf diesem Server darf Claude nur auf dem eigenen Rechner laufen.';
  if (c.includes('rechner_full')) return 'Auf deinem Rechner laufen schon so viele Claude-Sitzungen, wie du dort erlaubt hast. Beende erst eine.';
  // 8.4.2: Rechner-Agent away and no Claude Code on the server.
  if (c.includes('claude_nowhere')) return 'Claude kann gerade nicht starten: Dein Rechner-Agent ist nicht verbunden, und auf diesem Server ist Claude Code nicht installiert. Starte auf deinem PC den backsAIde Rechner-Agenten (Symbol unten rechts, lila = verbunden) und tippe dann auf „Neu starten“.';
  if (c.includes('claude_missing')) return 'Auf deinem Rechner ist Claude Code nicht installiert oder nicht zu finden.';
  if (c.includes('pty_missing')) return 'Dem Rechner-Agenten fehlt der Terminal-Baustein (node-pty). Bitte das Paket des Rechner-Agenten vollständig entpacken.';
  if (c.includes('rechner_timeout')) return 'Dein Rechner hat nicht rechtzeitig geantwortet. Versuche es gleich noch einmal.';
  if (c.includes('rechner_refused')) return 'Dein Rechner hat die Sitzung abgelehnt. Im Fenster des Rechner-Agenten steht der Grund.';
  if (c.includes('terminal_helper_missing')) return 'Auf diesem Server fehlt die Einrichtung für Terminals (Admin: deploy/linux/install-agenten-cockpit.sh).';
  if (c.includes('terminal_no_isolation')) return 'Der Server-Admin hat Terminals noch nicht erlaubt (Verwaltung, Erweiterungen).';
  if (c.includes('program_not_allowed')) return 'Claude Code ist auf diesem Server nicht freigegeben oder nicht installiert.';
  if (c.includes('low_memory')) return 'Der Server hat gerade zu wenig freien Speicher. Beende eine andere Sitzung oder versuche es gleich noch einmal.';
  if (c.includes('too_many_sessions')) return 'Es sind schon so viele Sitzungen offen, wie dieser Server trägt. Beende erst eine.';
  if (c.includes('agent_not_found')) return 'Diesen Agenten gibt es in deinem Agenten-Ordner nicht (mehr).';
  if (c.includes('notes_setup_failed')) return 'Die Verbindung von Claude zu deinen Notizen ließ sich nicht einrichten. Der Server-Admin findet den Grund im Serverprotokoll.';
  if (c.includes('popup_blocked')) return 'Der Browser hat das neue Fenster blockiert: erlaube Pop-ups für diese Seite.';
  if (c.includes('not_an_image')) return 'Diese Dateiart geht nicht. Es gehen Bilder (PNG, JPEG, GIF, WebP), PDF, Word, Excel, PowerPoint, OpenDocument und Text (txt, md, csv, json).';
  if (c.includes('too_large')) return 'Die Datei ist zu groß (höchstens 10 MB).';
  if (c.includes('file_put_failed')) return 'Die Datei ließ sich nicht im Arbeitsordner ablegen. Der Server-Admin findet den Grund im Serverprotokoll.';
  if (c.includes('not_in_app')) return 'Bilder einfügen geht nur im Browser, nicht in der App.';
  if (c.includes('no_file')) return 'Das Bild kam nicht an. Bitte noch einmal ziehen oder einfügen.';
  // 7.6.0: projects.
  if (c.includes('bad_project')) return 'Dieser Projektname geht nicht: Buchstaben, Ziffern, Punkt, Unterstrich und Strich, höchstens 60 Zeichen, nicht „bilder“ oder „dateien“.';
  // 8.4.0: chat sessions need the new server helper.
  if (c.includes('helper_update')) return 'Der Server-Helfer ist zu alt für den Chat. Der Server-Admin führt einmal install-agenten-cockpit.sh --update aus.';
  if (c.includes('rechner_update')) return 'Der Rechner-Agent auf deinem PC ist zu alt für Projekte. Bitte das neue Paket des Rechner-Agenten installieren.';
  // 8.4.1: the fresh authenticator code a session on the PC needs (security review 8.2, D3).
  if (c.includes('code_invalid')) return 'Der Code aus der Authenticator-App wurde nicht angenommen: falsch, abgelaufen oder in diesen 30 Sekunden schon einmal benutzt (jeder Code gilt nur einmal, auch für zwei Chats). Warte auf den nächsten Code und starte dann neu.';
  if (c.includes('too_many_attempts')) return 'Zu viele falsche Codes. Bitte eine Minute warten, dann mit dem nächsten Code aus der Authenticator-App neu starten.';
  // 8.6.0: the phone's screen lock instead of the code (Android app).
  if (c.includes('finger_invalid')) return 'Die Bestätigung mit der Displaysperre des Handys wurde nicht angenommen (abgelaufen oder schon benutzt). Starte neu; notfalls fragt backsAIde wieder nach dem Code aus der Authenticator-App.';
  if (c.includes('code_required')) return 'Ohne Code aus der Authenticator-App startet Claude auf deinem PC nicht. Beim Neustart wird wieder danach gefragt.';
  if (c.includes('denied')) return 'Keine Freigabe: der Server-Admin muss das Agenten-Cockpit für dich freigeben.';
  return `Nicht möglich (${c.slice(0, 80)}).`;
}
