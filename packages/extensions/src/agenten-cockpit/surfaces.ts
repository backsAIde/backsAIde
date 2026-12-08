import type { Bsa, UiEvent } from '../_types/frame.js';
import type { Usage } from './zentrale.js';

/**
 * 8.4.0: the standard edition of backsAIde has only the classic cockpit. This stands in for surfaces.ts there (see
 * scripts/edition.mjs): no surface switch, no chat surfaces, nothing of the J/A surfaces in the bundle.
 * 8.4.2: self-contained (no type from the J/A modules), so the public source tree of the standard edition can drop them.
 * The interface is the one ui.ts uses; the J/A build type-checks the same calls against surfaces.ts.
 */

export type Surface = 'cockpit' | 'agentic-os' | 'jarvis';

export interface Host {
  b: Bsa;
  agents(): string[];
  projects(): string[];
  usage(): Usage | null;
  appText(): string;
  classic(id: string): void;
  noteText(): Promise<string | null>;
  vorgang: string;
  errorText(code: string): string;
  startNote(id: string): Promise<string>;
  setSurface(s: Surface): void;
}

export interface Surfaces {
  surface: Surface;
  loadView(): Promise<void>;
  html(): string;
  drawAll(): void;
  onEvent(e: UiEvent): boolean;
  onData(id: string, data: string): boolean;
  onExit(id: string, code: number | null, reason?: string): boolean;
  restore(list: { id: string; title: string | null }[]): Promise<void>;
  start(setting: unknown): Promise<void>;
  openChat(o?: { agent?: string | null; project?: string | null; title?: string; activate?: boolean }): Promise<unknown>;
  insert(text: string): void;
  hasChats(): boolean;
}

export const SURFACES: { id: Surface; label: string }[] = [{ id: 'cockpit', label: 'Cockpit' }];

export const surfaceOf: (v: unknown) => Surface = () => 'cockpit';

/** No switch in the standard edition. */
export const surfaceSwitchHtml: (current: Surface) => string = () => '';

export const createSurfaces: (host: Host) => Surfaces = () => ({
  get surface(): Surface {
    return 'cockpit';
  },
  set surface(s: Surface) {
    void s; // only the classic cockpit
  },
  loadView: async () => undefined,
  html: () => '',
  drawAll: () => undefined,
  onEvent: () => false,
  onData: () => false,
  onExit: () => false,
  restore: async () => undefined,
  start: async () => undefined,
  // Never called: every caller asks for a surface other than the cockpit first.
  openChat: () => Promise.reject(new Error('unavailable')),
  insert: () => undefined,
  hasChats: () => false,
});
