import { bsa, type UiEvent } from '../_types/frame.js';
import { SKILL_PACK } from './skills.js';
import { TASKS_NOTE, TASKS_START, commandsNote, machinesHtml, machinesOf, whereNote, type Machine, projectName, projectOk, projectsHtml, projectsWhere, briefDates, briefsHtml, countsHtml, parseTasks, skillDescription, skillMatrixHtml, standText, taskLine, tasksHtml, toggleTask, parseUsage, usageHtml, usageLine, type SkillInfo, type Usage } from './zentrale.js';
import { CLOSE_ASK, COCKPIT_HTML, KEYS, NAV, VORGANG_PROMPT, briefPath, briefPrompt, chipIndex, cmdLabel, keysLive, ownHtml, errorText, folderOk, folderSteps, imageRef, logHtml, logLine, namesOf, noteRef, stateText, tabsHtml, termOptions, termsHtml, type Tab } from './view.js';
// 8.4.0: surfaces.standard.ts in the standard edition (only the classic cockpit), see scripts/edition.mjs.
import { SURFACES, createSurfaces, surfaceOf, surfaceSwitchHtml, type Surface } from './surfaces.js';

/**
 * Page part of the Agenten-Cockpit (7.1, a view in a tab). Runs in a Worker: it describes its interface as HTML, the
 * frame runtime draws it and its terminal widgets (one per tab) and reports keys, sizes, clicks and inputs.
 *
 * Everything goes through `bsa`, checked by the page and the server: sessions are opened, listed and attached again by
 * the page (a session keeps running when the view closes or the page reloads, and comes back here); Claude Code gets
 * the person's notes from the server (agent gateway), nothing here sees a key; skills, commands and agents come from
 * the person's own agent folder on the server. Nothing of the frame reaches the network.
 */

const b = bsa();
const msg = (e: unknown): string => (e instanceof Error ? e.message : typeof e === 'string' ? e : 'Fehler');

const tabs: Tab[] = [];
let active: string | null = null;
let counter = 0;
let activeNote: string | null = null;
let settings: Record<string, unknown> = {};
/** 7.7.0: the chat drawer: height step (0 Klein … 3 Ganz) and open, kept for the person in the extension's storage. */
const DRAWER_SIZES = ['Klein', 'Mittel', 'Groß', 'Ganz'] as const;
const drawer = { size: 3, open: true };

function drawDrawer(): void {
  b.ui.render(`<i class="s${drawer.size}"></i>`, 'dsz');
  b.ui.set('drawer', { hidden: !drawer.open });
  // 9.0.0 (design audit P2.2): symbol buttons; the step and "Chats · n" stay in their names (and in sight when folded).
  b.ui.set('drawer-size-v', { text: DRAWER_SIZES[drawer.size] ?? 'Ganz' });
  b.ui.set('drawer-size', { hidden: !drawer.open });
  b.ui.set('dt-up', { hidden: !drawer.open });
  b.ui.set('dt-down', { hidden: drawer.open });
  b.ui.set('dt-in', { text: drawer.open ? 'Chats einklappen' : '' });
  b.ui.set('dt-out', { text: drawer.open ? '' : `Chats · ${tabs.length}` });
}

function keepDrawer(): void {
  void b.call('storage.set', { key: 'schublade', value: { size: drawer.size, open: drawer.open } }).catch(() => undefined);
}

async function loadDrawer(): Promise<void> {
  try {
    const v = (await b.call('storage.get', { key: 'schublade' })) as { size?: unknown; open?: unknown } | null;
    if (v && typeof v.size === 'number' && Number.isInteger(v.size) && v.size >= 0 && v.size <= 3) drawer.size = v.size;
    if (v && typeof v.open === 'boolean') drawer.open = v.open;
  } catch {
    /* the defaults */
  }
  drawDrawer();
}
const sizes = new Map<string, { cols: number; rows: number }>();
const lists = { commands: [] as string[], skills: [] as string[], agents: [] as string[] };
const form = { on: false, every: '1440', task: 'Fasse die Notizen zusammen, die heute geändert wurden.' };
/** 7.1: the small question row (rename a tab, choose a work folder) and what it is for. */
const ask = { mode: null as 'rename' | 'folder' | null, value: '' };
/** 7.1: the commands sent in this window (newest first); also appended to Agenten/Verlauf.md. */
const log: string[] = [];
const LOG_NOTE = 'Agenten/Verlauf.md';
/** 7.4.4 (UI review): the tab whose close button waits for a second click, and the timer that lets it go again. */
const closing = { key: null as string | null, since: 0, timer: null as ReturnType<typeof setTimeout> | null };
const CLOSE_WAIT = 4000;
/** 7.6.0: the Kommandozentrale (overview): when it was loaded, the skill chips' order, today's tasks, the briefings. */
const zen = { at: 0, skillOrder: [] as string[], tasks: null as { text: string; rev: number } | null, briefs: [] as string[], brief: null as string | null, projects: [] as string[], newProject: '', machines: [] as Machine[] };

/** 7.7.0: the newest subscription limits from Claude's status line, and the tail of Claude's output they are read from. */
let usage: Usage | null = null;
/** Review 7.7.0 (N2): one tail per tab, so output of one tab cannot complete a line of another. */
const usageTail = new Map<string, string>();

function readUsage(key: string, data: string): void {
  const tail = ((usageTail.get(key) ?? '') + data).slice(-1500);
  usageTail.set(key, tail);
  if (!tail.includes('Abo: ')) return;
  const u = parseUsage(tail, Date.now());
  if (!u) return;
  const same = usage && usage.five === u.five && usage.week === u.week && usage.none === u.none && usage.fiveUntil === u.fiveUntil && usage.weekUntil === u.weekUntil;
  usage = u;
  if (!same) showUsage();
}

/** The usage box of the Kommandozentrale and, 9.0.0 (design audit P1.3), the short line in the cockpit's head. */
function showUsage(): void {
  b.ui.render(usageHtml(usage), 'z-usage');
  b.ui.set('usage', { text: usageLine(usage) });
}

/**
 * Review 7.7.0 (M1): Claude in the Claude app only after the person said yes once (kept in the extension's storage on
 * the server). Whoever gets into the Claude account can read and steer such a session, on the server or the computer.
 * null: not asked yet.
 */
let appOk: boolean | null = null;

async function loadAppOk(): Promise<void> {
  try {
    const v = await b.call('storage.get', { key: 'claude-app' });
    appOk = typeof v === 'boolean' ? v : null;
  } catch {
    appOk = null;
  }
  drawApp();
}

function setAppOk(v: boolean): void {
  appOk = v;
  void b.call('storage.set', { key: 'claude-app', value: v }).catch(() => undefined);
  b.ui.set('app-ask', { hidden: true });
  drawApp();
}

function drawApp(): void {
  const off = settings.app === false;
  b.ui.set('app-toggle', { text: off ? 'Claude-App: in den Einstellungen aus' : appOk ? 'Claude-App: an' : 'Claude-App: aus', disabled: off });
}

/** 7.7.1: the status line read from the screen (Claude redraws only changed cells, see frame-terminal). */
function readScreen(text: string): void {
  const u = parseUsage(text, Date.now());
  if (!u) return;
  const same = usage && usage.five === u.five && usage.week === u.week && usage.none === u.none && usage.fiveUntil === u.fiveUntil && usage.weekUntil === u.weekUntil;
  usage = u;
  if (!same) showUsage();
}

const tabOf = (key: string): Tab | undefined => tabs.find((t) => t.key === key);
const tabBySession = (id: string): Tab | undefined => tabs.find((t) => t.id === id);
const current = (): Tab | undefined => (active ? tabOf(active) : undefined);

/**
 * Tab bar, widgets, state line and hint of the active tab. 7.4.4 (UI review): the terminal gets the focus only when
 * `focus` is asked for (a tab was chosen or opened) and never while the question row is open; a session changing its
 * state no longer takes the cursor out of a field.
 */
function draw(focus = false): void {
  b.ui.render(tabsHtml(tabs, active, closing.key), 'tabs');
  b.ui.render(termsHtml(tabs), 'terms');
  for (const t of tabs) {
    b.ui.set(`term-${t.key}`, { hidden: t.key !== active });
    b.ui.terminal(t.key, 'options', termOptions(settings));
  }
  const t = current();
  b.ui.set('state', { text: t ? `${t.title}: ${stateText(t.state)}` : '' });
  b.ui.set('hint', { text: t?.note ?? '' });
  b.ui.set('take', { hidden: !(t && (t.state === 'anderswo' || t.state === 'weg') && t.id) });
  // 9.0.0 (design audit P2.1): the steering keys only while the active tab's session runs.
  const live = keysLive(t);
  for (const k of NAV) b.ui.set(k.id, { disabled: !live });
  if (!t) showTabMenu(false);
  if (focus && t && ask.mode === null) b.ui.terminal(t.key, 'focus');
  drawDrawer();
}

function newTab(title: string, program: 'claude' | null, agent: string | null): Tab {
  counter += 1;
  const t: Tab = { key: `t${counter}`, id: null, title, program, agent, state: 'verbinde', note: '' };
  tabs.push(t);
  // 7.6.0: the overview folds away, so the terminal is in view on small screens (e2e: it was pushed below the fold).
  b.ui.set('zentrale', { open: false });

  active = t.key;
  return t;
}

/** 8.6.0/8.7.0: what a new Claude tab says first: where it runs (and who did not answer), and whether commands are blocked. */
async function startNote(id: string): Promise<string> {
  const [r, list] = await Promise.all([Promise.resolve().then(() => b.terminal.projects()).catch(() => null), Promise.resolve().then(() => b.terminal.list()).catch(() => null)]);
  const on = Array.isArray(list) ? (list as { id?: unknown; machine?: unknown }[]).find((x) => x.id === id)?.machine : undefined;
  return [whereNote(list, id), commandsNote(r, typeof on === 'string' ? on : '')].filter(Boolean).join(' ');
}

/** Opens a new session in a new tab (7.6.0: Claude in a project folder when one is given). */
async function open(program: 'claude' | null, agent: string | null = null, project: string | null = null): Promise<void> {
  const title = project ? `Claude · ${project}` : agent ? `Agent ${agent}` : program === 'claude' ? `Claude ${tabs.filter((x) => x.program === 'claude').length + 1}` : `Terminal ${tabs.filter((x) => x.program === null).length + 1}`;
  const t = newTab(title, program, agent);
  // 7.7.0: a new chat opens a folded drawer again (not the sessions taken back after a reload).
  if (!drawer.open) {
    drawer.open = true;
    keepDrawer();
  }
  draw(true);
  const size = sizes.get(t.key) ?? { cols: 100, rows: 30 };
  try {
    t.id = String(await b.terminal.open({ ...(program ? { program } : {}), ...(agent ? { agent } : {}), ...(project ? { project } : {}), ...(program === 'claude' && settings.app !== false && appOk === true ? { app: true } : {}), title, cols: size.cols, rows: size.rows }));
    t.state = 'läuft';
    // The widget may report its real size while the session starts; pass it on now (Pi test 21.11.2026: Claude
    // stayed at 100 x 30 after a fresh start).
    const now = sizes.get(t.key);
    if (now && (now.cols !== size.cols || now.rows !== size.rows)) await b.terminal.resize(t.id, now.cols, now.rows).catch(() => undefined);
    t.note = program === 'claude' ? 'Claude arbeitet mit deinen Notizen. Was Claude liest, geht an Anthropic (USA). Beim ersten Start einmal bei Claude anmelden (Link anklicken, Code einfügen) und dem Ordner vertrauen: „Yes, I trust this folder“ wählen.' + (settings.app !== false && appOk === true ? ' Die Sitzung erscheint auch in der Claude-App und auf claude.ai (Fernsteuerung; „Claude-App: an“ schaltet sie ab).' : '') : '';
    if (program === 'claude' && settings.app !== false && appOk === null) b.ui.set('app-ask', { hidden: false });
    // 8.6.0: on the person's computer, say at the start when commands are blocked there and where to change it.
    // 8.7.0: and on which computer it runs, and which ones before it did not answer.
    if (program === 'claude') {
      const note = await startNote(t.id);
      if (note) t.note = `${note} ${t.note}`;
    }
  } catch (e) {
    t.state = 'fehler';
    t.note = errorText(msg(e));
  }
  draw(active === t.key);
}

/** Takes a running session (after a reload, or back from another window) into a tab. */
async function attach(t: Tab, focus = false): Promise<void> {
  if (!t.id) return;
  t.state = 'verbinde';
  t.note = '';
  b.ui.terminal(t.key, 'reset');
  draw(focus);
  try {
    await b.terminal.attach(t.id);
    t.state = 'läuft';
    // Programs like Claude Code draw their screen again when the size changes.
    const s = sizes.get(t.key);
    if (s) {
      await b.terminal.resize(t.id, Math.max(20, s.cols - 1), s.rows);
      await b.terminal.resize(t.id, s.cols, s.rows);
    }
  } catch (e) {
    t.state = 'weg';
    t.note = errorText(msg(e));
  }
  draw(focus && active === t.key);
}

/** Ends a tab's session on the server and removes the tab. */
async function closeTab(key: string): Promise<void> {
  const i = tabs.findIndex((t) => t.key === key);
  const t = tabs[i];
  if (!t) return;
  if (t.id && (t.state === 'läuft' || t.state === 'verbinde')) await b.terminal.close(t.id).catch(() => undefined);
  tabs.splice(i, 1);
  sizes.delete(key);
  if (active === key) active = tabs[Math.max(0, i - 1)]?.key ?? null;
  draw(true);
}

/** 7.4.4: lets a waiting close button go (its × comes back). */
function disarmClose(): void {
  if (closing.timer) clearTimeout(closing.timer);
  const key = closing.key;
  closing.key = null;
  closing.timer = null;
  if (key && tabOf(key)) b.ui.set(`x-${key}`, { text: '×' });
}

/**
 * 7.4.4 (UI review): × on a running session ended it at once. Now the first click turns the button into
 * "Wirklich beenden?" for a few seconds and the second ends the session; a tab whose session is over closes at once.
 * Two clicks instead of confirm(), which the sandbox of the frame blocks. The button text is set in place, so the
 * keyboard focus stays on it.
 */
function askClose(key: string): void {
  const t = tabOf(key);
  if (!t) return;
  const running = t.id !== null && (t.state === 'läuft' || t.state === 'verbinde');
  // Security review 7.4.4: a quick double click is not the second, deliberate click.
  if (closing.key === key && Date.now() - closing.since < 300) return;
  if (!running || closing.key === key) {
    disarmClose();
    void closeTab(key);
    return;
  }
  disarmClose();
  closing.key = key;
  closing.since = Date.now();
  closing.timer = setTimeout(disarmClose, CLOSE_WAIT);
  b.ui.set(`x-${key}`, { text: CLOSE_ASK });
}

/** Writes into the active tab's session. */
function send(text: string): boolean {
  const t = current();
  if (!t?.id || t.state !== 'läuft') {
    b.ui.set('hint', { text: 'Keine laufende Sitzung im aktiven Reiter.' });
    return false;
  }
  void b.terminal.write(t.id, text).catch((e) => b.ui.set('hint', { text: errorText(msg(e)) }));
  b.ui.terminal(t.key, 'focus');
  return true;
}

/** True when the active tab runs Claude Code (prompts for Claude make no sense in a command line). */
function claudeTab(): boolean {
  const t = current();
  if (t?.program === 'claude' && t.state === 'läuft') return true;
  b.ui.set('hint', { text: 'Dafür im aktiven Reiter Claude öffnen (+ Claude).' });
  return false;
}

/** German text while the server keeps no agent folder (no terminals there, Claude only on the person's computer). */
const NO_SERVER_AGENTS = 'Auf diesem Server gibt es keinen Agenten-Ordner, Claude läuft nur auf deinem Rechner.';

/**
 * 8.4.0: whether the server has the person's agent folder at all. Where it has no terminals (Windows, "Claude nur am
 * PC") every `agent.*` call would answer 503 (real test 8.4.0), so the cockpit asks once and leaves them out. Older
 * servers do not send the field: then as before.
 */
let serverAgentsAsk: Promise<boolean> | null = null;
function serverAgents(): Promise<boolean> {
  serverAgentsAsk ??= Promise.resolve()
    .then(() => b.terminal.projects())
    .then((r) => (r as { serverAgents?: unknown }).serverAgents !== false)
    .catch(() => true);
  return serverAgentsAsk;
}

/**
 * The person's commands, skills and agents. 9.0.0 (design audit P1.4): own commands and agents show as chips in the
 * Skills box (the skills are its matrix); a server without an agent folder or a reading error is said there once.
 */
let listsError = '';
async function loadLists(): Promise<void> {
  listsError = '';
  if (!(await serverAgents())) {
    lists.commands = [];
    lists.skills = [];
    lists.agents = [];
    listsError = NO_SERVER_AGENTS;
  } else {
    for (const kind of ['commands', 'skills', 'agents'] as const) {
      try {
        lists[kind] = namesOf(kind, (await b.agent.list(kind)) as string[]);
      } catch (e) {
        lists[kind] = [];
        listsError ||= `Nicht alle Listen lesbar: ${errorText(msg(e))}`;
      }
    }
  }
  b.ui.render(ownHtml(lists.commands, lists.agents, listsError), 'z-own');
}

/** 9.0.0: the tab menu (actions of the active tab: rename, work folder, Claude app). */
let tabMenuOpen = false;
function showTabMenu(open: boolean): void {
  tabMenuOpen = open && current() !== undefined;
  b.ui.set('tabmenu', { hidden: !tabMenuOpen });
}

async function loadSettings(): Promise<void> {
  try {
    const s = (await b.settings()) as Record<string, unknown>;
    settings = s && typeof s === 'object' ? s : {};
  } catch {
    settings = {};
  }
}

function showSchedule(list: unknown): void {
  const s = (list as { id: string; on: boolean; every: number; params: Record<string, string>; lastResult: string | null }[]).find((x) => x.id === 'claude-lauf');
  if (!s) return;
  form.on = s.on;
  form.every = String(s.every);
  b.ui.set('plan-on', { checked: s.on });
  b.ui.set('plan-every', { value: form.every });
  if (s.params.auftrag) {
    form.task = s.params.auftrag;
    b.ui.set('plan-task', { value: form.task });
  }
  b.ui.set('last', { text: s.lastResult ? `Letztes Ergebnis: ${s.lastResult.slice(0, 200)}` : 'Noch kein Lauf.' });
}

/** Notes a sent command (name only, never what the person typed) in the list and in Agenten/Verlauf.md. */
function remember(label: string): void {
  const line = logLine(new Date(), current()?.title ?? '', label);
  log.unshift(line);
  log.length = Math.min(log.length, 12);
  b.ui.render(logHtml(log), 'log');
  void b.notes.append(LOG_NOTE, `- ${line}\n`).catch(() => undefined);
}

function showAsk(mode: 'rename' | 'folder' | null): void {
  const was = ask.mode;
  ask.mode = mode;
  b.ui.set('ask', { hidden: mode === null });
  if (mode === null) {
    // 7.4.4: the hidden field took the focus with it; it goes back to the terminal.
    const t = current();
    if (was !== null && t) b.ui.terminal(t.key, 'focus');
    return;
  }
  const t = current();
  ask.value = mode === 'rename' ? (t?.title ?? '') : '';
  b.ui.set('ask-lbl', { text: mode === 'rename' ? 'Neuer Name für den Reiter:' : 'Projektordner unter ~/arbeit (Buchstaben, Ziffern, Punkt, Strich):' });
  b.ui.set('ask-in', { value: ask.value });
}

async function answerAsk(): Promise<void> {
  const t = current();
  const value = ask.value.trim();
  if (!t || t.state !== 'läuft' || !t.id) {
    b.ui.set('hint', { text: 'Keine laufende Sitzung im aktiven Reiter.' });
    return;
  }
  if (ask.mode === 'rename') {
    if (value === '') return;
    t.title = value.slice(0, 60);
    showAsk(null);
    draw();
    await b.terminal.rename(t.id, t.title).catch((err) => b.ui.set('hint', { text: errorText(msg(err)) }));
    return;
  }
  if (ask.mode === 'folder') {
    if (!folderOk(value)) {
      b.ui.set('hint', { text: 'Ordnername: nur Buchstaben, Ziffern, Punkt, Unterstrich und Strich, ohne Leerzeichen.' });
      return;
    }
    showAsk(null);
    const steps = folderSteps(value, t.program === 'claude');
    const id = t.id;
    // Claude runs the shell step first; the move follows once it had time to create the folder.
    try {
      for (const [i, step] of steps.entries()) {
        if (i > 0) await new Promise((r) => setTimeout(r, 1500));
        await b.terminal.write(id, step);
      }
    } catch (e) {
      b.ui.set('hint', { text: errorText(msg(e)) });
      return;
    }
    // The folder name is the person's input: the log keeps only that a folder was chosen.
    remember('Arbeitsordner');
  }
}

/** A briefing note (today's unless another day was chosen in the Kommandozentrale), shown as text (never as HTML). */
async function loadBrief(): Promise<void> {
  const path = zen.brief ? `Agenten/Briefings/${zen.brief}.md` : briefPath(new Date());
  try {
    // 7.7.0: looked up in the folder first; reading a briefing that is not there answers 404 (an error in the console).
    const there = ((await b.notes.list('Agenten/Briefings')) as { path: string }[]).some((x) => x.path === path);
    if (!there) throw new Error('none');
    const n = (await b.notes.read(path)) as { content?: unknown };
    const text = typeof n.content === 'string' ? n.content : '';
    b.ui.set('brief-text', { text: text.length > 6000 ? `${text.slice(0, 6000)} …` : text });
  } catch {
    b.ui.set('brief-text', { text: `Noch kein Briefing für heute (${path}). „Briefing erstellen“ lässt Claude es schreiben; dafür braucht es den Skill „morgen-briefing“ aus dem Skill-Paket.` });
  }
}

/** Puts the skill package into the person's skills folder; skills they already have stay as they are. */
async function installSkills(): Promise<void> {
  if (!(await serverAgents())) {
    b.ui.set('hint', { text: NO_SERVER_AGENTS });
    return;
  }
  b.ui.set('hint', { text: 'Skill-Paket wird eingerichtet …' });
  let have: string[] = [];
  try {
    have = namesOf('skills', (await b.agent.list('skills')) as string[]);
  } catch (e) {
    b.ui.set('hint', { text: errorText(msg(e)) });
    return;
  }
  const added: string[] = [];
  for (const s of SKILL_PACK) {
    if (have.some((h) => h.toLowerCase() === s.name.toLowerCase())) continue;
    try {
      // create: the server never writes over a skill that is there, even when the list above came back empty.
      await b.agent.write('skills', s.name, s.content, { create: true });
      added.push(s.name);
    } catch (e) {
      if (msg(e).includes('conflict')) continue;
      b.ui.set('hint', { text: `${s.name}: ${errorText(msg(e))}` });
      return;
    }
  }
  const kept = SKILL_PACK.length - added.length;
  b.ui.set('hint', { text: added.length ? `Eingerichtet: ${added.join(', ')}.${kept ? ` ${kept} hattest du schon (unverändert).` : ''} Claude kennt sie ab dem nächsten Befehl.` : 'Alle Skills des Pakets hast du schon (unverändert gelassen).' });
  await loadSkillsBox();
}

/**
 * 7.2: an image was dropped or pasted onto a tab's terminal: the page uploads it (the server puts it into ~/arbeit/bilder)
 * and its path goes into the input, so Claude can read the picture.
 */
async function putImage(key: string, name: string): Promise<void> {
  const t = tabOf(key);
  if (!name) {
    b.ui.set('hint', { text: 'Diese Datei geht nicht ins Terminal. Es gehen Bilder (PNG, JPEG, GIF, WebP), PDF, Office-Dateien und Text, bis 10 MB.' });
    return;
  }
  if (!t?.id || t.state !== 'läuft') {
    b.ui.set('hint', { text: 'Keine laufende Sitzung in diesem Reiter.' });
    return;
  }
  b.ui.set('hint', { text: 'Datei wird abgelegt …' });
  try {
    const path = await b.terminal.file(t.id);
    const text = typeof path === 'string' ? imageRef(path, t.program === 'claude') : null;
    if (!text) throw new Error('file_put_failed');
    await b.terminal.write(t.id, text);
    b.ui.set('hint', { text: 'Abgelegt, der Pfad steht in der Eingabe.' });
    b.ui.terminal(t.key, 'focus');
  } catch (e) {
    b.ui.set('hint', { text: errorText(msg(e)) });
  }
}

// ---- 7.6.0: Kommandozentrale --------------------------------------------------------------------------------------

/**
 * Skills with their descriptions (from each SKILL.md). Security review 7.6.0 (N5): every read is a helper call on a
 * Linux server, so descriptions are kept for the life of the view and only new skills are read (at most 40 per load).
 */
const descriptions = new Map<string, string>();
async function skillInfos(): Promise<SkillInfo[]> {
  const missing = lists.skills.filter((n) => !descriptions.has(n)).slice(0, 40);
  for (let i = 0; i < missing.length; i += 8) {
    await Promise.all(missing.slice(i, i + 8).map(async (name) => descriptions.set(name, skillDescription(String(await b.agent.read('skills', name).catch(() => ''))))));
  }
  return lists.skills.map((name) => ({ name, description: descriptions.get(name) ?? '' }));
}

async function loadTasks(): Promise<void> {
  try {
    // Looked up in the folder first: reading a note that is not there answers 404 (an error in the console, e2e 7.6.0).
    const there = ((await b.notes.list('Agenten')) as { path: string }[]).some((n) => n.path === TASKS_NOTE);
    if (!there) throw new Error('none');
    const n = (await b.notes.read(TASKS_NOTE)) as { content?: unknown; rev?: unknown };
    zen.tasks = { text: typeof n.content === 'string' ? n.content : '', rev: typeof n.rev === 'number' ? n.rev : 0 };
    b.ui.render(tasksHtml(parseTasks(zen.tasks.text)), 'z-tasks');
  } catch {
    zen.tasks = null;
    b.ui.render(tasksHtml(null), 'z-tasks');
  }
}

/** 7.6.0: the person's project folders where Claude runs for them now (their computer or the server). */
async function loadProjects(): Promise<void> {
  try {
    const r = (await b.terminal.projects()) as { place?: unknown; names?: unknown; update?: unknown; machine?: unknown };
    zen.projects = Array.isArray(r.names) ? (r.names as unknown[]).filter((x): x is string => typeof x === 'string' && projectOk(x)) : [];
    const cmds = commandsNote(r);
    b.ui.set('z-proj-where', { text: r.update === true ? errorText('rechner_update') : `${projectsWhere(typeof r.place === 'string' ? r.place : 'server', typeof r.machine === 'string' ? r.machine : '')}${cmds ? ` ${cmds}` : ''}` });
    // 8.7.0: with two or more computers, which one Claude tries first.
    zen.machines = machinesOf(r);
    b.ui.render(machinesHtml(zen.machines), 'z-machines');
    b.ui.render(projectsHtml(zen.projects), 'z-projects');
  } catch (e) {
    zen.projects = [];
    zen.machines = [];
    b.ui.render('', 'z-machines');
    b.ui.set('z-proj-where', { text: '' });
    b.ui.render(`<span class="muted">${errorText(msg(e)).replace(/[<>&"]/g, '')}</span>`, 'z-projects');
  }
}

async function loadBriefs(): Promise<void> {
  try {
    const l = (await b.notes.list('Agenten/Briefings')) as { path: string }[];
    zen.briefs = briefDates(l.map((x) => x.path));
  } catch {
    zen.briefs = [];
  }
  b.ui.render(briefsHtml(zen.briefs, zen.brief ?? zen.briefs[0] ?? null), 'z-briefs');
}

/** The counts, the skill matrix and the own chips (9.0.0: also what "Listen neu laden" in the Skills box redraws). */
async function loadSkillsBox(): Promise<void> {
  await loadLists();
  b.ui.render(countsHtml({ skills: lists.skills.length, agents: lists.agents.length, commands: lists.commands.length }), 'z-counts');
  const used = log.map((l) => l.split(' · ')[2] ?? '').filter((x) => x !== '');
  const m = skillMatrixHtml(await skillInfos(), used);
  zen.skillOrder = m.order;
  // A server without an agent folder says so once (in the row below), not a second time as "no skills".
  b.ui.render(listsError === NO_SERVER_AGENTS ? '' : m.html, 'z-skills');
}

/** Everything of the overview. */
async function loadZentrale(): Promise<void> {
  b.ui.set('z-stand', { text: 'lädt …' });
  await loadSkillsBox();
  await Promise.all([loadTasks(), loadBriefs(), loadProjects()]);
  zen.at = Date.now();
  b.ui.set('z-stand', { text: standText(zen.at, Date.now()) });
}

/** Ticks or unticks a task in the note; a change made elsewhere in between wins (the list is read again). */
async function tickTask(line: number): Promise<void> {
  if (!zen.tasks) return;
  const next = toggleTask(zen.tasks.text, line);
  if (next === null) return void loadTasks();
  try {
    await b.notes.write(TASKS_NOTE, next, zen.tasks.rev);
  } catch (e) {
    b.ui.set('hint', { text: `Aufgabe nicht gespeichert: ${errorText(msg(e))}` });
  }
  await loadTasks();
}

const reloadSchedule = (): void => void b.schedule.list().then(showSchedule).catch((e) => b.ui.set('last', { text: `nicht verfügbar: ${errorText(msg(e))}` }));

// ---- 8.4.0: surfaces (the classic cockpit | the J/A surfaces) ---------------------------------------------------------------

const sf = createSurfaces({
  b,
  startNote,
  agents: () => lists.agents,
  projects: () => zen.projects,
  usage: () => usage,
  appText: () => (settings.app === false ? 'Claude-App: in den Einstellungen aus' : appOk ? 'Claude-App: an' : 'Claude-App: aus'),
  classic: (id) => classic(id),
  noteText: async () => {
    const p = await b.editor
      .active()
      .then((a) => (a as { path?: unknown } | null)?.path)
      .catch(() => null);
    const path = typeof p === 'string' && p !== '' ? p : activeNote;
    return path ? noteRef(path).trim() : null;
  },
  vorgang: VORGANG_PROMPT.trim(),
  errorText,
  setSurface: (s) => void setSurface(s),
});

/** The classic cockpit in full, with the terminal widgets that are open (kept by the runtime when drawn again). */
function classicHtml(): string {
  return COCKPIT_HTML.replace('<div id="terms" class="terms"></div>', `<div id="terms" class="terms">${termsHtml(tabs)}</div>`);
}

const CLASSIC_PARTS = ['zentrale', 'd-cmds', 'd-brief', 'd-log', 'd-plan'];

/** On the new surfaces the classic cockpit is a sheet over them; `part` opens one of its sections (null: closes it). */
function showClassic(part: string | null): void {
  if (sf.surface === 'cockpit') return;
  b.ui.set('classic', { hidden: part === null });
  if (part === null) return;
  for (const d of CLASSIC_PARTS) b.ui.set(d, { open: d === part });
}

/** A short message on the new surfaces (the classic hint line sits in the sheet). */
function tell(text: string): void {
  if (sf.surface === 'cockpit') b.ui.set('hint', { text });
  else void Promise.resolve().then(() => b.ui.notice(text)).catch(() => undefined);
}

/** The entries of the backsAIde menu of the new surfaces (BSA_MENU of the J/A surfaces). */
function classic(id: string): void {
  switch (id) {
    case 'zentrale':
    case 'projekte':
    case 'aufgaben':
      showClassic('zentrale');
      break;
    case 'briefings':
      showClassic('d-brief');
      void loadBrief();
      break;
    case 'skills':
      showClassic('zentrale');
      void installSkills();
      break;
    case 'plan':
      showClassic('d-plan');
      break;
    case 'verlauf':
      showClassic('d-log');
      break;
    case 'befehle':
      showClassic('d-cmds');
      break;
    case 'app':
      // 9.0.0: the Claude-App switch sits in the tab menu now.
      showClassic('d-cmds');
      showTabMenu(true);
      break;
    case 'terminal':
      showClassic('terms');
      void open('claude');
      break;
    case 'bilder':
      showClassic('terms');
      b.ui.set('hint', { text: 'Bilder und Dateien (PDF, Office, Text; bis 10 MB) in einen Terminal-Reiter ziehen oder mit Strg+V einfügen: Bilder landen in ~/arbeit/bilder, Dateien in ~/arbeit/dateien, der Pfad steht dann in der Eingabe. „+ Claude“ öffnet einen Terminal-Reiter.' });
      break;
    case 'ordner':
    case 'umbenennen':
      showClassic('d-cmds');
      if (current()) showAsk(id === 'ordner' ? 'folder' : 'rename');
      else b.ui.set('hint', { text: 'Dafür erst einen Terminal-Reiter öffnen (+ Claude oder + Terminal).' });
      break;
    case 'fenster':
      void b.ui.window('cockpit').catch((err) => tell(errorText(msg(err))));
      break;
    case 'notiz-fehlt':
      tell('Keine Notiz offen: öffne zuerst eine Notiz in einem anderen Reiter.');
      break;
    default:
      break;
  }
}

/** On the new surfaces, a text meant for Claude goes into the chat's input (the person sends it). */
function toChat(text: string): boolean {
  if (sf.surface === 'cockpit') return false;
  sf.insert(text.replace(/\r$/, ''));
  showClassic(null);
  return true;
}

/** The surface last chosen with the switch, unless the setting was changed since (then the setting counts). */
async function loadSurface(): Promise<Surface> {
  const setting = String(settings.oberflaeche ?? '');
  try {
    const v = (await b.call('storage.get', { key: 'oberflaeche' })) as { surface?: unknown; setting?: unknown } | null;
    if (v && typeof v === 'object' && v.setting === setting) return surfaceOf(v.surface);
  } catch {
    /* the setting */
  }
  return surfaceOf(setting);
}

function brand(): void {
  void Promise.resolve()
    .then(() => b.ui.brand(sf.surface === 'cockpit' ? null : sf.surface))
    .catch(() => undefined);
}

/** Draws the whole interface of the current surface, the classic cockpit included (as a sheet on the new ones). */
function renderAll(): void {
  if (sf.surface === 'cockpit') {
    b.ui.render(classicHtml());
    b.ui.render(surfaceSwitchHtml('cockpit'), 'surface-slot');
  } else {
    const name = SURFACES.find((s) => s.id === sf.surface)?.label ?? '';
    b.ui.render(`${sf.html()}<div id="classic" class="classic-sheet" role="region" aria-label="Alle Funktionen des Cockpits"><div class="classic-head"><button data-action="classic-close" class="small">← Zurück zu ${name}</button><span class="muted">Alle Funktionen des Cockpits</span></div>${classicHtml()}</div>`);
    b.ui.set('classic', { hidden: true });
    sf.drawAll();
  }
  ask.mode = null;
  tabMenuOpen = false;
  b.ui.set('tabmenu', { hidden: true });
  b.ui.set('take', { hidden: true });
  b.ui.set('app-ask', { hidden: true });
  b.ui.set('ask', { hidden: true });
  showUsage();
  b.ui.render(logHtml(log), 'log');
  drawApp();
}

async function setSurface(value: string): Promise<void> {
  const s = surfaceOf(value);
  if (s === sf.surface) return;
  sf.surface = s;
  void b.call('storage.set', { key: 'oberflaeche', value: { surface: s, setting: String(settings.oberflaeche ?? '') } }).catch(() => undefined);
  renderAll();
  brand();
  draw();
  void loadBrief();
  reloadSchedule();
  void loadZentrale();
  if (s !== 'cockpit') await sf.start(settings.start);
}

function onEvent(e: UiEvent): void {
  // 8.4.0: the chat surfaces take their own events (and the surface switch) first.
  if (sf.onEvent(e)) return;
  if (e.kind === 'terminal.input') {
    const t = tabOf(e.id);
    if (t?.id && t.state === 'läuft' && typeof e.value === 'string') void b.terminal.write(t.id, e.value);
    return;
  }
  // 7.7.1: the bottom of a Claude tab's screen, for the subscription limits in its status line.
  if (e.kind === 'terminal.screen') {
    const t = tabOf(e.id);
    if (t?.program === 'claude' && typeof e.value === 'string') readScreen(e.value);
    return;
  }
  if (e.kind === 'terminal.file') {
    void putImage(e.id, typeof e.value === 'string' ? e.value : '');
    return;
  }
  if (e.kind === 'terminal.resize') {
    if (typeof e.cols !== 'number' || typeof e.rows !== 'number') return;
    sizes.set(e.id, { cols: e.cols, rows: e.rows });
    const t = tabOf(e.id);
    if (t?.id && t.state === 'läuft') void b.terminal.resize(t.id, e.cols, e.rows);
    return;
  }
  if (e.kind === 'input' || e.kind === 'change') {
    if (e.id === 'plan-on' && typeof e.checked === 'boolean') form.on = e.checked;
    if (e.id === 'plan-every' && typeof e.value === 'string') form.every = e.value;
    if (e.id === 'plan-task' && typeof e.value === 'string') form.task = e.value;
    if (e.id === 'ask-in' && typeof e.value === 'string') ask.value = e.value;
    if (e.id === 'z-proj-in' && typeof e.value === 'string') zen.newProject = e.value;
    return;
  }
  if (e.kind !== 'click') return;
  switch (e.action) {
    case 'new-claude':
      void open('claude');
      break;
    case 'new-shell':
      void open(null);
      break;
    case 'app-yes':
      setAppOk(true);
      b.ui.set('hint', { text: 'Ab dem nächsten Claude-Reiter erscheint die Sitzung auch in deiner Claude-App und auf claude.ai.' });
      break;
    case 'app-no':
      setAppOk(false);
      break;
    case 'app-toggle':
      if (settings.app !== false) setAppOk(appOk !== true);
      break;
    case 'drawer-size':
      drawer.size = (drawer.size + 1) % DRAWER_SIZES.length;
      keepDrawer();
      drawDrawer();
      break;
    case 'drawer-toggle':
      drawer.open = !drawer.open;
      keepDrawer();
      drawDrawer();
      if (drawer.open) draw(true);
      break;
    case 'popout':
      // The new window takes the running sessions over; the tabs here then offer "Hierher holen".
      void b.ui.window('cockpit').catch((err) => b.ui.set('hint', { text: errorText(msg(err)) }));
      break;
    case 'tabmenu':
      showTabMenu(!tabMenuOpen);
      break;
    case 'tabmenu-close':
      showTabMenu(false);
      break;
    case 'tab':
      // 9.1.0 (owner, phone test 08.12.): a tap on the tab already chosen opens its menu (rename, folder, Claude app);
      // the extra "…" button is gone.
      if (tabOf(e.id) && e.id === active) showTabMenu(!tabMenuOpen);
      else if (tabOf(e.id)) {
        active = e.id;
        showTabMenu(false);
        draw(true);
      }
      break;
    case 'close':
      askClose(e.id);
      break;
    case 'take': {
      const t = current();
      if (t) void attach(t, true);
      break;
    }
    case 'key':
      if (Object.hasOwn(KEYS, e.id)) {
        const sent = send(KEYS[e.id] as string);
        const label = cmdLabel(e.id);
        if (label && sent) remember(label);
      }
      break;
    case 'rename':
      showTabMenu(false);
      showAsk(current() ? 'rename' : null);
      break;
    case 'folder':
      showTabMenu(false);
      showAsk(current() ? 'folder' : null);
      break;
    case 'ask-ok':
      void answerAsk();
      break;
    case 'ask-cancel':
      showAsk(null);
      break;
    // 7.4.4 (UI review): Enter and Escape in the question field (reported by the frame runtime).
    case 'enter':
      if (e.id === 'ask-in') {
        if (typeof e.value === 'string') ask.value = e.value;
        void answerAsk();
      }
      // 7.6.0: Enter in the project field does what the button does.
      if (e.id === 'z-proj-in') {
        if (typeof e.value === 'string') zen.newProject = e.value;
        onEvent({ ...e, kind: 'click', action: 'z-proj-new', id: '' });
      }
      break;
    case 'escape':
      if (e.id === 'ask-in') showAsk(null);
      break;
    case 'brief-load':
      void loadBrief();
      break;
    // 7.6.0: Kommandozentrale.
    case 'z-refresh':
      void loadZentrale();
      break;
    case 'z-skill': {
      const m = /^z(\d{1,4})$/.exec(e.id);
      const name = m ? zen.skillOrder[Number(m[1])] : undefined;
      if (name && (toChat(`/${name} `) || send(`/${name} `))) remember(name);
      break;
    }
    case 'z-machine': {
      // 8.7.0: this computer first for new sessions; the list is read again (it shows the new order).
      const m = /^m(\d{1,2})$/.exec(e.id);
      const pick = m ? zen.machines[Number(m[1])] : undefined;
      if (pick) void Promise.resolve().then(() => b.terminal.machine(pick.id)).then(() => loadProjects(), (err: unknown) => b.ui.set('hint', { text: errorText(msg(err)) }));
      break;
    }
    case 'z-proj': {
      const m = /^p(\d{1,3})$/.exec(e.id);
      const name = m ? zen.projects[Number(m[1])] : undefined;
      // 8.4.0: on the new surfaces a project opens as a chat.
      if (name && sf.surface !== 'cockpit') {
        showClassic(null);
        void sf.openChat({ project: name }).then(() => remember(`Projekt ${name}`));
      } else if (name) void open('claude', null, name).then(() => remember(`Projekt ${name}`));
      break;
    }
    case 'z-proj-new': {
      const name = projectName(zen.newProject);
      if (!projectOk(name)) {
        b.ui.set('hint', { text: errorText('bad_project') });
        break;
      }
      zen.newProject = '';
      b.ui.set('z-proj-in', { value: '' });
      // The folder is made where Claude starts (server helper or Rechner-Agent), then the list is read again.
      void open('claude', null, name).then(loadProjects).then(() => remember(`Neues Projekt ${name}`));
      break;
    }
    case 'z-task': {
      const line = taskLine(e.id);
      if (line !== null) void tickTask(line);
      break;
    }
    case 'z-tasks-new':
      void b.notes.write(TASKS_NOTE, TASKS_START, null).catch((err) => b.ui.set('hint', { text: errorText(msg(err)) })).then(loadTasks);
      break;
    case 'z-brief': {
      const m = /^b(\d{1,2})$/.exec(e.id);
      const d = m ? zen.briefs[Number(m[1])] : undefined;
      if (d) {
        zen.brief = d;
        b.ui.render(briefsHtml(zen.briefs, d), 'z-briefs');
        void loadBrief();
      }
      break;
    }
    case 'brief-make':
      if (lists.skills.includes('morgen-briefing')) {
        if (toChat('/morgen-briefing') || (claudeTab() && send('/morgen-briefing\r'))) remember('Briefing erstellen');
      } else b.ui.set('hint', { text: 'Dafür fehlt der Skill „morgen-briefing“: erst „Skill-Paket einrichten“ (Kommandozentrale, Kasten Skills).' });
      break;
    case 'vorgang':
      // 7.2: into Claude's input only; the person sends it (and may add to it).
      if (toChat(VORGANG_PROMPT.trim()) || (claudeTab() && send(VORGANG_PROMPT))) remember('Letzten Vorgang laden');
      break;
    case 'brief-go':
      if (toChat(briefPrompt(briefPath(new Date()))) || (claudeTab() && send(briefPrompt(briefPath(new Date()))))) remember('Mit Briefing weiterarbeiten');
      break;
    case 'skills-install':
      void installSkills();
      break;
    case 'note':
      void b.editor
        .active()
        .then((a) => {
          const p = (a as { path?: unknown } | null)?.path;
          return typeof p === 'string' && p !== '' ? p : activeNote;
        })
        .catch(() => activeNote)
        .then((p) => {
          if (p && !toChat(noteRef(p).trim())) send(noteRef(p));
          else b.ui.set('hint', { text: 'Keine Notiz offen: öffne zuerst eine Notiz in einem anderen Reiter.' });
        });
      break;
    case 'quick': {
      const ci = chipIndex(e.id, 'c');
      const si = chipIndex(e.id, 's');
      const name = ci !== null ? lists.commands[ci] : si !== null ? lists.skills[si] : undefined;
      if (name && !toChat(`/${name} `)) send(`/${name} `);
      break;
    }
    case 'agent': {
      const ai = chipIndex(e.id, 'a');
      const name = ai !== null ? lists.agents[ai] : undefined;
      // 8.4.0: on the new surfaces an agent opens as a chat.
      if (name && sf.surface !== 'cockpit') {
        showClassic(null);
        void sf.openChat({ agent: name });
      } else if (name) void open('claude', name);
      break;
    }
    case 'classic-close':
      showClassic(null);
      break;
    case 'refresh':
      void loadSettings().then(() => {
        draw();
        return loadSkillsBox();
      });
      break;
    case 'save':
      void b.schedule.set({ id: 'claude-lauf', on: form.on, every: Number(form.every) || 1440, params: { auftrag: form.task } }).then(showSchedule).catch((err) => b.ui.set('last', { text: errorText(msg(err)) }));
      break;
    case 'now':
      b.ui.set('last', { text: 'läuft … (bis zu 15 Minuten)' });
      void b.schedule.runNow('claude-lauf').then(reloadSchedule).catch((err) => b.ui.set('last', { text: errorText(msg(err)) }));
      break;
    default:
      break;
  }
}

void b.ready.then(async (init) => {
  if (init.role !== 'view') return;
  b.on('terminal.data', (p) => {
    const d = p as { id: string; data: string };
    if (sf.onData(d.id, d.data)) return;
    const t = tabBySession(d.id);
    if (t) b.ui.terminal(t.key, 'write', d.data);
    if (t?.program === 'claude') readUsage(t.key, d.data);
  });
  b.on('terminal.exit', (p) => {
    const d = p as { id: string; code: number | null; reason?: string };
    if (sf.onExit(d.id, d.code, d.reason)) return;
    const t = tabBySession(d.id);
    if (!t) return;
    if (d.reason === 'elsewhere') {
      t.state = 'anderswo';
      t.note = 'Diese Sitzung läuft jetzt in einem anderen Fenster. Mit „Hierher holen“ kommt sie zurück.';
    } else if (d.reason === 'gone') {
      t.state = 'weg';
      t.note = 'Die Verbindung ist weg. Läuft die Sitzung noch auf dem Server, holt „Hierher holen“ sie zurück.';
    } else {
      t.state = 'beendet';
      t.note = `Beendet${d.code !== null && d.code !== undefined ? ` (Code ${d.code})` : ''}. Mit × schließen oder oben einen neuen Reiter öffnen.`;
    }
    draw();
  });
  b.on('active', (p) => {
    const a = p as { path?: unknown };
    activeNote = typeof a.path === 'string' && a.path !== '' ? a.path : null;
  });
  b.ui.onEvent(onEvent);
  // 8.4.0: the surface first (setting, or the switch's last choice), so the right one is drawn from the start.
  await loadSettings();
  sf.surface = await loadSurface();
  await sf.loadView();
  renderAll();
  brand();
  await loadDrawer();
  await loadAppOk();
  b.ui.set('app-ask', { hidden: true });
  void loadBrief();
  // Sessions still running for this person (reload, view opened again) come back as tabs.
  let running: { id: string; program: string | null; title: string | null; chat?: boolean }[] = [];
  try {
    running = (await b.terminal.list()) as typeof running;
  } catch (e) {
    b.ui.set('hint', { text: errorText(msg(e)) });
  }
  // 8.4.0: chat sessions go to the chat surfaces, the others are terminal tabs as before.
  const chats = running.filter((r) => r.chat === true);
  running = running.filter((r) => r.chat !== true);
  for (const r of running) {
    const t = newTab(r.title ?? (r.program === 'claude' ? 'Claude' : 'Terminal'), r.program === 'claude' ? 'claude' : null, null);
    t.id = r.id;
  }
  draw();
  for (const t of tabs) await attach(t);
  await sf.restore(chats);
  if (sf.surface !== 'cockpit') {
    if (!sf.hasChats()) await sf.start(settings.start);
  } else if (tabs.length === 0) {
    const start = settings.start;
    if (start === 'Terminal') await open(null);
    else if (start !== 'Nichts') await open('claude');
  }
  if (tabs[0]) {
    active = tabs[0].key;
    draw(sf.surface === 'cockpit');
  }
  void loadZentrale();
  // "Stand vor …" stays true while the view is open.
  const tick = setInterval(() => {
    if (zen.at) b.ui.set('z-stand', { text: standText(zen.at, Date.now()) });
  }, 30_000);
  // Outside a browser worker (tests under Node) the timer must not keep the process alive.
  (tick as unknown as { unref?: () => void }).unref?.();
  reloadSchedule();
});
