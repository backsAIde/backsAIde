import type { ModuleId } from '@backsaide/core';
/**
 * Commands of the command palette and their hotkeys. Hotkeys are written like "Mod+Shift+F" (Mod = Ctrl, on a Mac Cmd);
 * the person can change each one in the settings (stored on the server per user, never in browser storage).
 * Ctrl+N, Ctrl+T and Ctrl+W belong to the browser and cannot be taken, so those commands use Alt by default.
 */

export interface Command {
  id: string;
  name: string;
  run(): void;
  /** Shown and runnable only when this is true. */
  when?(): boolean;
  /** 8.0.0: only while this module is on for the person. */
  module?: ModuleId;
  /** 8.6.0: everyday words the search also finds it by, and where it lives ("Einstellungen › Sitzung"), translated. */
  words?: string;
  where?: string;
}

export const DEFAULT_HOTKEYS: Record<string, string> = {
  'switcher': 'Mod+O',
  'palette': 'Mod+P',
  'new-note': 'Alt+N',
  'toggle-mode': 'Mod+E',
  'source-mode': 'Mod+Shift+E',
  'back': 'Alt+ArrowLeft',
  'forward': 'Alt+ArrowRight',
  'search': 'Mod+Shift+F',
  'rename': 'F2',
  'close-tab': 'Alt+W',
  'toggle-left': 'Mod+Shift+L',
  'toggle-right': 'Mod+Shift+R',
  'settings': 'Mod+,',
};

const MODS = ['Mod', 'Alt', 'Shift'] as const;

/** The hotkey a key event stands for, or null for a lone modifier. */
export function eventHotkey(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): string | null {
  if (['Control', 'Meta', 'Alt', 'Shift', 'AltGraph'].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Mod');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(k === ' ' ? 'Space' : k);
  return parts.join('+');
}

/** 7.4.4: copy, paste, cut, select all, undo and redo always belong to the text field; they can never be taken. */
export const RESERVED_HOTKEYS: readonly string[] = ['Mod+C', 'Mod+V', 'Mod+X', 'Mod+A', 'Mod+Z', 'Mod+Y', 'Mod+Shift+V', 'Mod+Shift+Z'];

/** Normalises a typed or stored hotkey ("ctrl+shift+f" gives "Mod+Shift+F"); null when it is not a valid hotkey (7.4.4: or a reserved one). */
export function normalizeHotkey(raw: string): string | null {
  const parts = raw.split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts.length > 4) return null;
  const key = parts[parts.length - 1] ?? '';
  const mods = new Set(parts.slice(0, -1).map((m) => (/^(ctrl|cmd|meta|mod)$/i.test(m) ? 'Mod' : /^alt$/i.test(m) ? 'Alt' : /^shift$/i.test(m) ? 'Shift' : '?')));
  if (mods.has('?') || !/^([A-Za-z0-9,.\-/]|F\d{1,2}|Arrow(Left|Right|Up|Down)|Enter|Escape|Space|Tab|Home|End|PageUp|PageDown|Delete|Backspace)$/.test(key)) return null;
  const out = [...MODS.filter((m) => mods.has(m)), key.length === 1 ? key.toUpperCase() : key].join('+');
  // 7.4.4: a reserved combination is rejected, so a stored binding with it is ignored as well.
  return RESERVED_HOTKEYS.includes(out) ? null : out;
}

/** Effective hotkeys: the defaults, overridden by the person's own (null switches one off). */
export function effectiveHotkeys(own: Record<string, string | null> | undefined): Record<string, string> {
  const out: Record<string, string> = { ...DEFAULT_HOTKEYS };
  for (const [id, v] of Object.entries(own ?? {})) {
    if (v === null) delete out[id];
    else {
      const n = normalizeHotkey(v);
      if (n) out[id] = n;
    }
  }
  return out;
}

/** Shows a hotkey the way the person knows it ("Strg+Umschalt+F"). */
export function hotkeyLabel(h: string): string {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  return h
    .split('+')
    .map((p) => (p === 'Mod' ? (mac ? '⌘' : 'Strg') : p === 'Shift' ? 'Umschalt' : p === 'ArrowLeft' ? '←' : p === 'ArrowRight' ? '→' : p === 'ArrowUp' ? '↑' : p === 'ArrowDown' ? '↓' : p))
    .join('+');
}

/** Sanitises what the server holds for hotkeys. */
export function sanitizeHotkeys(raw: unknown): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[a-z-]{1,40}$/.test(id) || !(id in DEFAULT_HOTKEYS)) continue;
    if (v === null) out[id] = null;
    else if (typeof v === 'string') {
      const n = normalizeHotkey(v);
      if (n) out[id] = n;
    }
  }
  return out;
}
