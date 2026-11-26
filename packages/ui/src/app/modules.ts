import type { ModuleId } from '@backsaide/core';

/**
 * 8.0.0: which modules are on for the signed-in person, as the server said in /v3/me, and which the admin released.
 * Missing (an older server, or the app offline with an old answer): everything on, as before 8.0. A change of the
 * switches reloads the page, so every part of the interface reads the new state.
 */
let on: Partial<Record<ModuleId, boolean>> = {};
let free: Partial<Record<ModuleId, boolean>> = {};

export function setModules(m: Partial<Record<ModuleId, boolean>> | undefined, released?: Partial<Record<ModuleId, boolean>>): void {
  on = { ...m };
  free = { ...released };
}

/** Is this module on for the person? (No module: always.) */
export function mod(id: ModuleId | undefined): boolean {
  return id === undefined || on[id] !== false;
}

/** Has the admin released this module for the server? */
export function released(id: ModuleId): boolean {
  return free[id] !== false;
}

/** The module behind a tab or embed kind (graph, PDF, Vorgang, views, Pinnwand, tasks); none for plain notes. */
export function moduleOfKind(kind: string | undefined): ModuleId | undefined {
  switch (kind) {
    case 'graph':
    case 'local-graph':
      return 'graph';
    case 'pdf':
      return 'pdf';
    case 'vorgang':
      return 'cockpit';
    case 'mail':
      return 'mail';
    case 'tasks':
      return 'aufgaben';
    case 'pinnwand':
      return 'pinnwand';
    case 'base':
    case 'dataview':
      return 'ansichten';
    default:
      return undefined;
  }
}

/** German wording; shown through t() (or tr() in note views). */
export const MODULE_OFF = 'Dieses Modul ist ausgeschaltet; der Inhalt bleibt erhalten. Einschalten: Einstellungen, Module (oder die Verwaltung).';
