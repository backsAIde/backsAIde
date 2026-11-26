import { DEFAULT_APPEARANCE, sanitizeAppearance, type Appearance } from './theme.js';
import { sanitizeHotkeys } from './workspace/commands.js';
import { cleanLang, type Lang } from './i18n.js';
import { DEFAULT_FLOWS, sanitizeFlows, type FlowPrefs } from './workspace/flows-model.js';

/**
 * Settings of a person, kept on the server (`/v2/settings`, encrypted, per user), never in browser storage. Settings of
 * a vault (view mode, where new notes go, line width, spell check) are kept per person and per vault, like Obsidian keeps
 * them per vault. Keys the page does not know are kept as they are, so an older or newer page loses nothing.
 */

export type ViewMode = 'live' | 'source' | 'read';

export interface VaultPrefs {
  defaultMode: ViewMode;
  /** Folder for new notes ('' = top level of the vault). */
  newNoteFolder: string;
  readableWidth: boolean;
  spellcheck: boolean;
  showProperties: boolean;
  /** 6.6: templates, daily, weekly and unique notes, calendar, QuickAdd choices. */
  flows: FlowPrefs;
}

export const DEFAULT_VAULT_PREFS: VaultPrefs = { defaultMode: 'live', newNoteFolder: '', readableWidth: true, spellcheck: true, showProperties: true, flows: DEFAULT_FLOWS };

export interface UserSettings {
  appearance: Appearance;
  hotkeys: Record<string, string | null>;
  vaults: Record<string, VaultPrefs>;
  lastVault: string | null;
  leftOpen: boolean;
  rightOpen: boolean;
  /** Language of the interface (6.5): German by default. */
  language: Lang;
  /** Everything else the server held, kept unchanged. */
  rest: Record<string, unknown>;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export function sanitizeVaultPrefs(raw: unknown): VaultPrefs {
  const o = isObj(raw) ? raw : {};
  const mode = o.defaultMode === 'source' || o.defaultMode === 'read' || o.defaultMode === 'live' ? o.defaultMode : DEFAULT_VAULT_PREFS.defaultMode;
  const folder = typeof o.newNoteFolder === 'string' ? o.newNoteFolder.replace(/[\u0000-\u001f]/g, '').replace(/^\/+|\/+$/g, '').slice(0, 200) : '';
  return {
    defaultMode: mode,
    newNoteFolder: folder.split('/').some((p) => p === '..' || p === '.') ? '' : folder,
    readableWidth: typeof o.readableWidth === 'boolean' ? o.readableWidth : DEFAULT_VAULT_PREFS.readableWidth,
    spellcheck: typeof o.spellcheck === 'boolean' ? o.spellcheck : DEFAULT_VAULT_PREFS.spellcheck,
    showProperties: typeof o.showProperties === 'boolean' ? o.showProperties : DEFAULT_VAULT_PREFS.showProperties,
    flows: sanitizeFlows(o.flows),
  };
}

export function readSettings(raw: unknown): UserSettings {
  const o = isObj(raw) ? raw : {};
  const { appearance, hotkeys, vaults, lastVault, leftOpen, rightOpen, language, ...rest } = o;
  const v: Record<string, VaultPrefs> = {};
  if (isObj(vaults)) for (const [id, p] of Object.entries(vaults)) if (/^[0-9a-f]{16}$/.test(id)) v[id] = sanitizeVaultPrefs(p);
  return {
    appearance: appearance === undefined ? DEFAULT_APPEARANCE : sanitizeAppearance(appearance),
    hotkeys: sanitizeHotkeys(hotkeys),
    vaults: v,
    lastVault: typeof lastVault === 'string' && /^[0-9a-f]{16}$/.test(lastVault) ? lastVault : null,
    leftOpen: typeof leftOpen === 'boolean' ? leftOpen : true,
    rightOpen: typeof rightOpen === 'boolean' ? rightOpen : true,
    language: cleanLang(language),
    rest,
  };
}

export function writeSettings(s: UserSettings): Record<string, unknown> {
  return { ...s.rest, appearance: s.appearance, hotkeys: s.hotkeys, vaults: s.vaults, lastVault: s.lastVault, leftOpen: s.leftOpen, rightOpen: s.rightOpen, language: s.language };
}

export function prefsOf(s: UserSettings, vaultId: string): VaultPrefs {
  return s.vaults[vaultId] ?? DEFAULT_VAULT_PREFS;
}
