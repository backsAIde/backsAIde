/**
 * 9.2.0 (owner, 19.12.2026): the places of the help videos. Every tab has one, even without a video yet, so a video can
 * be added later in Verwaltung, Hilfe-Videos without a new build. The first four come with the program.
 */
export const HELP_SLOTS = [
  { id: 'erste-anmeldung', title: 'Erste Anmeldung' },
  { id: 'geraet-verbinden', title: 'Gerät verbinden' },
  { id: 'agent-einschalten', title: 'Agent einschalten' },
  { id: 'morgen-briefing', title: 'Morgen-Briefing' },
  { id: 'notizen', title: 'Notizen' },
  { id: 'graph', title: 'Graph' },
  { id: 'aufgaben', title: 'Aufgaben' },
  { id: 'pinnwand', title: 'Pinnwand' },
  { id: 'mail', title: 'E-Mail' },
  { id: 'cockpit', title: 'Agenten-Cockpit' },
  { id: 'skills', title: 'Skills' },
  { id: 'papierkorb', title: 'Papierkorb' },
  { id: 'einstellungen', title: 'Einstellungen' },
  { id: 'schluessel-geraete', title: 'Schlüssel: Geräte' },
  { id: 'schluessel-zwei-faktor', title: 'Schlüssel: Zwei-Faktor' },
  { id: 'schluessel-reserve', title: 'Schlüssel: Reserve' },
  { id: 'schluessel-claude', title: 'Schlüssel: Was Claude darf' },
  { id: 'verwaltung-personen', title: 'Verwaltung: Personen' },
  { id: 'verwaltung-tresore', title: 'Verwaltung: Tresore' },
  { id: 'verwaltung-sicherung', title: 'Verwaltung: Sicherung' },
  { id: 'verwaltung-module', title: 'Verwaltung: Module' },
  { id: 'verwaltung-speicher', title: 'Verwaltung: Speicher' },
  { id: 'bewerbung', title: 'Bewerbung' },
] as const;

export type HelpSlot = (typeof HELP_SLOTS)[number]['id'];

/** The videos that come with the program (ui/assets/hilfe). */
export const HELP_BUILTIN: ReadonlySet<HelpSlot> = new Set<HelpSlot>(['erste-anmeldung', 'geraet-verbinden', 'agent-einschalten', 'morgen-briefing']);

export const HELP_VIDEO_MAX = 50 * 1024 * 1024;
export const HELP_STILL_MAX = 2 * 1024 * 1024;

export function isHelpSlot(x: unknown): x is HelpSlot {
  return typeof x === 'string' && HELP_SLOTS.some((s) => s.id === x);
}
