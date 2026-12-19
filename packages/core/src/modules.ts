/**
 * 8.0.0: backsAIde as core + modules (owner's decision 25.11.2026). Every module is part of the one signed program and
 * is only switched on or off, never downloaded. The admin releases a module for the server; each person may switch a
 * released module off for themself. Off means: not shown, its routes refuse, its Claude tools are absent. Switching a
 * module off never deletes data, and retention deadlines (chat, applications) keep running.
 *
 * Modules depend only on the core, never on each other (funktionsliste, rule 5.1).
 */

export const MODULE_IDS = ['graph', 'formeln', 'pdf', 'vorlagen', 'ansichten', 'pinnwand', 'umzug', 'aufgaben', 'helfer', 'claude', 'skills', 'cockpit', 'chat', 'bewerbungen', 'mail', 'hilfe'] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

export interface ModuleInfo {
  id: ModuleId;
  name: string;
  /** One line for the setup and the admin page. */
  info: string;
  /** What it needs to run, shown next to the switch ('' = nothing special). */
  needs: string;
  /** Where data goes outside the server when it is on ('' = nowhere). */
  outside: string;
  /** Only the admin decides (no personal switch): it concerns the whole server (public pages, connections). */
  serverOnly?: true;
  /**
   * 8.1.0: a module added after 8.0 is not released on a server that never decided about it (an update must not switch
   * on anything new); the admin releases it in Verwaltung, Module.
   */
  newSince?: string;
}

export const MODULES: readonly ModuleInfo[] = Object.freeze([
  { id: 'graph', name: 'Graph', info: 'Vernetzung deiner Notizen als Bild, auch für die offene Notiz.', needs: '', outside: '' },
  { id: 'formeln', name: 'Formeln und Diagramme', info: 'Mathe-Formeln (KaTeX) und Diagramme (Mermaid) in Notizen; aus: der Quelltext bleibt sichtbar.', needs: '', outside: '' },
  { id: 'pdf', name: 'PDF-Betrachter', info: 'PDFs im eigenen Reiter und eingebettet ansehen.', needs: '', outside: '' },
  { id: 'vorlagen', name: 'Vorlagen und Tagesnotizen', info: 'Vorlagen, Tages- und Wochennotizen, Kalender, Schnell erfassen.', needs: '', outside: '' },
  { id: 'ansichten', name: 'Ansichten', info: 'Tabellen, Karten und Kanban aus Eigenschaften (.ansicht, kompatibel zu Obsidian Bases).', needs: '', outside: '' },
  { id: 'pinnwand', name: 'Pinnwand', info: 'Freie Fläche mit Karten und Verbindungen, gemeinsam bearbeitbar.', needs: '', outside: '' },
  { id: 'umzug', name: 'Import und Umzug', info: 'Notizen aus Obsidian, Notion, Evernote und anderen holen und in andere Programme mitnehmen.', needs: '', outside: '' },
  { id: 'aufgaben', name: 'Aufgaben', info: 'Aufgabenliste, Fälligkeit, Wiederholung, Zuweisen mit @Name, „Meine Aufgaben“.', needs: '', outside: '' },
  { id: 'helfer', name: 'Kleine Helfer', info: 'Wortzahl, Fußnoten, Tabellen bearbeiten, Vorlesen.', needs: '', outside: '' },
  { id: 'claude', name: 'Claude-Zugang', info: 'Claude (Desktop, App, claude.ai) arbeitet über den Konnektor mit deinen Notizen.', needs: '', outside: 'Was Claude liest, geht an Anthropic (USA).', serverOnly: true },
  { id: 'skills', name: 'Skill-Bibliothek', info: 'Claude-Skills verschlüsselt auf dem Server, für alle deine Geräte.', needs: 'Claude-Zugang', outside: '' },
  { id: 'cockpit', name: 'Agenten-Cockpit', info: 'Claude Code und eigene Agenten im Browser, Kommandozentrale, Projekte, Vorgänge, Rechner-Agent.', needs: 'Linux oder Raspberry Pi mit Hilfsprogramm, oder der Rechner-Agent auf dem PC', outside: 'Was Claude liest, geht an Anthropic (USA).' },
  { id: 'chat', name: 'Team-Chat', info: 'Chat in geteilten Tresoren mit Anwesenheit.', needs: 'geteilte Tresore', outside: '' },
  { id: 'bewerbungen', name: 'Bewerbungen', info: 'Öffentliche Seite, über die Leute um Aufnahme bitten; der Admin gibt frei.', needs: 'öffentlich erreichbarer Server', outside: '', serverOnly: true },
  { id: 'mail', name: 'E-Mail', info: 'Vorhandene Postfächer (AOL, GMX, mail.de und andere) lesen, beantworten und als Notiz ablegen.', needs: 'App-Passwort oder freigeschalteter IMAP-Zugang beim Anbieter', outside: 'Verbindung zu deinem Mail-Anbieter; Claude liest nur Postfächer, die du dafür einschaltest.', newSince: '8.1.0' },
  // 9.2.0 (owner, 19.12.2026): no newSince, so servers from before 9.2.0 show the videos without a release.
  { id: 'hilfe', name: 'Hilfe-Videos', info: 'Kurze Erklärvideos an den Reitern; der Admin kann eigene Videos hochladen.', needs: '', outside: '' },
]);

export type ModuleSwitches = Partial<Record<ModuleId, boolean>>;

/** Modules only the admin decides (no personal switch). */
export const SERVER_ONLY: ReadonlySet<ModuleId> = new Set(MODULES.filter((m) => m.serverOnly).map((m) => m.id));

/** 8.1.0: modules that need an explicit release by the admin (see ModuleInfo.newSince). */
export const RELEASE_NEEDED: ReadonlySet<ModuleId> = new Set(MODULES.filter((m) => m.newSince).map((m) => m.id));

/** The admin's release as stored, with the not yet decided new modules as "not released". */
export function releasedSwitches(server: ModuleSwitches | undefined): ModuleSwitches {
  const out: ModuleSwitches = { ...server };
  for (const id of RELEASE_NEEDED) if (out[id] === undefined) out[id] = false;
  return out;
}

/** 8.0.0: the bundled extensions that belong to a module (off: they do not run for the person). */
export const EXTENSION_MODULE: Readonly<Record<string, ModuleId>> = Object.freeze({ 'agenten-cockpit': 'cockpit', aufgaben: 'aufgaben', wortzahl: 'helfer', fussnoten: 'helfer', tabellen: 'helfer' });

/** The start suggestions at setup (owner's decision 25.11.2026). "Selbst zusammenstellen" starts like "notizen". */
export const PRESETS = {
  notizen: ['graph', 'formeln', 'pdf', 'vorlagen', 'ansichten', 'pinnwand', 'umzug', 'aufgaben', 'helfer', 'hilfe'],
  agent: ['graph', 'formeln', 'pdf', 'vorlagen', 'ansichten', 'pinnwand', 'umzug', 'aufgaben', 'helfer', 'claude', 'skills', 'cockpit', 'mail', 'hilfe'],
  team: ['graph', 'formeln', 'pdf', 'vorlagen', 'ansichten', 'pinnwand', 'umzug', 'aufgaben', 'helfer', 'chat', 'claude', 'mail', 'hilfe'],
} as const satisfies Record<string, readonly ModuleId[]>;
export type PresetId = keyof typeof PRESETS;

export function isModuleId(x: unknown): x is ModuleId {
  return typeof x === 'string' && (MODULE_IDS as readonly string[]).includes(x);
}

/** A preset as switches for every module. */
export function presetSwitches(p: PresetId): Record<ModuleId, boolean> {
  const on = new Set<string>(PRESETS[p]);
  return Object.fromEntries(MODULE_IDS.map((id) => [id, on.has(id)])) as Record<ModuleId, boolean>;
}

/** Only known module ids with real booleans; everything else is dropped. */
export function cleanSwitches(raw: unknown): ModuleSwitches {
  const out: ModuleSwitches = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (isModuleId(k) && typeof v === 'boolean') out[k] = v;
  return out;
}

/**
 * Is the module on for this person? Released by the admin (missing = released: a server from 7.x keeps everything) and
 * not switched off by the person (server-only modules have no personal switch).
 */
export function moduleOn(id: ModuleId, server: ModuleSwitches | undefined, person: ModuleSwitches | undefined): boolean {
  if ((server?.[id] ?? !RELEASE_NEEDED.has(id)) === false) return false;
  return SERVER_ONLY.has(id) || person?.[id] !== false;
}

/** All modules for a person, as the UI gets them. */
export function modulesFor(server: ModuleSwitches | undefined, person: ModuleSwitches | undefined): Record<ModuleId, boolean> {
  return Object.fromEntries(MODULE_IDS.map((id) => [id, moduleOn(id, server, person)])) as Record<ModuleId, boolean>;
}
