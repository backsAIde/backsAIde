import { inApp, native, nativeCall } from './native.js';

/** Look and feel. Stored on the server per installation (never in browser storage), applied through CSS variables. */

export type ThemeMode = 'auto' | 'light' | 'dark';
export type NoteFont = 'serif' | 'sans' | 'mono';
export type Density = 'cozy' | 'compact';

export interface Appearance {
  mode: ThemeMode;
  /** Hex colour or null for the default (7.2: the violet of the logo, DEFAULT_ACCENT). */
  accent: string | null;
  noteFont: NoteFont;
  density: Density;
  /** Corner radius in px, 0 to 20. */
  radius: number;
  /** Text size of the notes in px, 13 to 24 (6.1). */
  noteSize: number;
  /** Text size of the interface in px, 13 to 18 (7.0.1). */
  uiSize: number;
}

/** 9.0.0: notes in Source Serif 4 and 6 px corners by default ("Papier mit Lila"). */
export const DEFAULT_APPEARANCE: Appearance = { mode: 'auto', accent: null, noteFont: 'serif', density: 'cozy', radius: 6, noteSize: 16, uiSize: 15 };

/** The default accent per theme (the same values as --accent in styles.css; 9.0.0 "Papier mit Lila"). */
export const DEFAULT_ACCENT = { light: '#5746AF', dark: '#A594F9' } as const;

/**
 * 9.1.19 (owner, 19.12.2026): while the agent shows Sebastian's "Agentic OS" look, the whole page uses red accents
 * instead of violet, primary buttons with a red gradient. The same values as `:root[data-look='agentic']` in
 * styles.css; test/look-9.1.19.test.ts checks both and the WCAG contrast.
 */
export const AGENTIC_RED = {
  light: { accent: '#B4232F', 'accent-hover': '#911A24', 'on-accent': '#FFFCF0', 'accent-soft': '#F9E3E4', 'accent-text': '#911A24', focus: '#C8372F', 'grad-from': '#C8372F', 'grad-to': '#9E1628' },
  dark: { accent: '#FF7B7B', 'accent-hover': '#FF9696', 'on-accent': '#100F0F', 'accent-soft': '#3A171B', 'accent-text': '#FFA3A3', focus: '#FF7B7B', 'grad-from': '#FF8A75', 'grad-to': '#F0566A' },
} as const;

/**
 * 9.0.0: the colour tokens of styles.css as data, for code that cannot read CSS variables (extension frames such as the
 * Agenten-Cockpit, the Android shell). test/tokens-9.0.test.ts checks that both stay the same and meet WCAG contrast.
 */
export const PALETTE = {
  light: {
    bg: '#F7F5EC', surface: '#FFFCF0', 'surface-2': '#F2F0E5', raised: '#FFFDF7', text: '#1C1B1A', muted: '#62615C',
    line: '#DAD8CE', 'line-strong': '#878580', accent: '#5746AF', 'accent-hover': '#46378F', 'on-accent': '#FFFCF0',
    'accent-soft': '#ECE8F6', 'accent-text': '#46378F', focus: '#6E56CF', danger: '#AF3029', 'danger-soft': '#F9E4E0',
    'danger-text': '#8E2620', warn: '#A84F0C', 'warn-soft': '#F7EDCB', ok: '#17784A', 'ok-soft': '#E3F3EA',
    'ok-fill': '#17784A', 'on-ok-fill': '#FFFCF0', 'warn-fill': '#A84F0C', 'on-warn-fill': '#FFFCF0',
    'alarm-fill': '#8A1C15', 'on-alarm-fill': '#FFFCF0', 'alarm-rim': '#8A1C15', 'code-bg': '#F2F0E5',
  },
  dark: {
    bg: '#111014', surface: '#1A191E', 'surface-2': '#232228', raised: '#2B2A30', text: '#EDEDED', muted: '#AAA5B8',
    line: '#3A3840', 'line-strong': '#7D7A87', accent: '#A594F9', 'accent-hover': '#B9AAFF', 'on-accent': '#100F0F',
    'accent-soft': '#2A2342', 'accent-text': '#C4B8FF', focus: '#A594F9', danger: '#EC7468', 'danger-soft': '#3B1219',
    'danger-text': '#FF9592', warn: '#FFB224', 'warn-soft': '#26242B', ok: '#3DD68C', 'ok-soft': '#13291F',
    'ok-fill': '#126A40', 'on-ok-fill': '#EDEDED', 'warn-fill': '#94450A', 'on-warn-fill': '#EDEDED',
    'alarm-fill': '#7E1A12', 'on-alarm-fill': '#EDEDED', 'alarm-rim': '#EDEDED', 'code-bg': '#16151A',
  },
} as const;
export type TokenName = keyof typeof PALETTE.light;

/** Presets besides the default. 7.2: the former blue default is one of them, the old violet preset went with the new default. */
export const ACCENTS: { name: string; value: string }[] = [
  { name: 'Grün', value: '#237A59' },
  { name: 'Türkis', value: '#167487' },
  { name: 'Blau', value: '#2F6FDE' },
  { name: 'Schiefer', value: '#5B6770' },
];

/** Accent colours of earlier versions (brown and pink tones). They are dropped when loaded, the default takes over. */
const RETIRED_ACCENTS = new Set(['#c47a3d', '#a64b6b', '#e0a15f']);

/** 9.0.0: the note fonts point at the font tokens of styles.css (Source Serif 4, Source Sans 3, system mono). */
const FONTS: Record<NoteFont, string> = {
  serif: 'var(--font-read)',
  sans: 'var(--font-ui)',
  mono: 'var(--font-mono)',
};

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Accepts anything stored on the server and returns a safe, complete setting. */
export function sanitizeAppearance(raw: unknown): Appearance {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const mode = o.mode === 'light' || o.mode === 'dark' || o.mode === 'auto' ? o.mode : DEFAULT_APPEARANCE.mode;
  const noteFont = o.noteFont === 'serif' || o.noteFont === 'sans' || o.noteFont === 'mono' ? o.noteFont : DEFAULT_APPEARANCE.noteFont;
  const density = o.density === 'cozy' || o.density === 'compact' ? o.density : DEFAULT_APPEARANCE.density;
  const accent = typeof o.accent === 'string' && HEX.test(o.accent) && !RETIRED_ACCENTS.has(o.accent.toLowerCase()) ? o.accent : null;
  const r = typeof o.radius === 'number' && Number.isFinite(o.radius) ? Math.round(o.radius) : DEFAULT_APPEARANCE.radius;
  const z = typeof o.noteSize === 'number' && Number.isFinite(o.noteSize) ? Math.round(o.noteSize) : DEFAULT_APPEARANCE.noteSize;
  const u = typeof o.uiSize === 'number' && Number.isFinite(o.uiSize) ? Math.round(o.uiSize) : DEFAULT_APPEARANCE.uiSize;
  return { mode, accent, noteFont, density, radius: Math.min(20, Math.max(0, r)), noteSize: Math.min(24, Math.max(13, z)), uiSize: Math.min(18, Math.max(13, u)) };
}

const channel = (v: number): number => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string): number => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
/** WCAG contrast ratio of two hex colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
const toHex = (r: number, g: number, b: number): string => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
/** A colour moved towards another one by t (0 to 1), channel by channel. */
const tint = (hex: string, to: string, t: number): string => {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(to.slice(1), 16);
  return toHex(...([16, 8, 0].map((s) => ((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * t) as [number, number, number]));
};

/** Surfaces the accent has to stand out from (the cards, --surface in styles.css). */
export const SURFACE = { light: PALETTE.light.surface, dark: PALETTE.dark.surface } as const;

/** Moves a colour towards white (dark) or black (light) until it is readable (4.5:1) on the given background. */
function readableOn(hex: string, bg: string, dark: boolean): string {
  let out = hex;
  for (let t = 0.05; contrast(out, bg) < 4.5 && t <= 1; t += 0.05) out = tint(hex, dark ? '#ffffff' : '#000000', t);
  return out;
}

/** Moves an accent colour towards white (dark) or black (light) until it is readable (4.5:1) on the surface. */
export function readableAccent(hex: string, dark: boolean): string {
  return readableOn(hex, dark ? SURFACE.dark : SURFACE.light, dark);
}

/** Readable text colour (dark or light) on top of an accent colour. */
export function onAccent(hex: string): string {
  return contrast(hex, '#ffffff') >= 4.5 ? '#FFFFFF' : '#14181F';
}

/**
 * 9.0.0 (app audit P1.3): the phone's day/night mode as the Android app reports it (bridge `status` field `night` at the
 * start, `window.__bsaTheme(mode)` on every change). The WebView's prefers-color-scheme can stay "light" while the phone
 * is in night mode, so "Automatisch" follows this value in the app. Null in a browser (there the media query decides).
 */
let phoneNight: boolean | null = null;
/** The appearance applied last (to apply it again when the phone changes its mode). */
let lastApplied: { a: Appearance; root: HTMLElement } | null = null;
/** The theme told to the app last, so the same one is not sent again and again. */
let lastSent: 'light' | 'dark' | null = null;

const systemDark = (): boolean => (phoneNight !== null ? phoneNight : typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);

/** Tells the app which theme the page shows (system bars in the page's colour); only inside the app. */
function reportTheme(force = false): void {
  if (!inApp()) return;
  const mode = shownTheme();
  if (!force && mode === lastSent) return;
  lastSent = mode;
  void nativeCall('theme', { mode }).catch(() => undefined);
}

/** The app reports the phone's mode: "Automatisch" follows it at once; the page answers with the theme it shows. */
export function setPhoneNight(night: boolean): void {
  phoneNight = night;
  if (lastApplied) applyAppearance(lastApplied.a, lastApplied.root);
  reportTheme(true);
}

/** Inside the app: reads the phone's mode once at the start (bridge `status`), then the app calls `__bsaTheme`. */
export function watchPhoneTheme(): void {
  if (!inApp()) return;
  void native.status().then((s) => { if (typeof s.night === 'boolean') setPhoneNight(s.night); else reportTheme(true); });
}

declare global {
  interface Window {
    /** Called by the Android app with the phone's day/night mode (MainActivity, Palette.themeScript). */
    __bsaTheme?: ((mode: 'light' | 'dark') => void) | undefined;
  }
}
// Defined as early as possible (module load): the app calls it when the page has loaded and on every mode change.
if (typeof window !== 'undefined') window.__bsaTheme = (mode) => setPhoneNight(mode === 'dark');

export function applyAppearance(a: Appearance, root: HTMLElement = document.documentElement): void {
  // In the app with a known phone mode, "Automatisch" is resolved here (the WebView's media query may be stale).
  root.dataset.theme = a.mode === 'auto' && phoneNight !== null ? (phoneNight ? 'dark' : 'light') : a.mode;
  root.dataset.density = a.density;
  root.style.setProperty('--radius', `${a.radius}px`);
  root.style.setProperty('--note-font', FONTS[a.noteFont]);
  root.style.setProperty('--note-size', `${a.noteSize}px`);
  root.style.setProperty('--ui-size', `${a.uiSize}px`);
  if (a.accent) {
    const dark = a.mode === 'dark' || (a.mode === 'auto' && systemDark());
    const c = readableAccent(a.accent, dark);
    const soft = tint(c, dark ? SURFACE.dark : SURFACE.light, dark ? 0.8 : 0.86);
    root.style.setProperty('--accent', c);
    root.style.setProperty('--on-accent', onAccent(c));
    // 9.0.0: hover, tint and the violet text of quiet controls follow an own accent too (readable on the tint).
    root.style.setProperty('--accent-hover', tint(c, dark ? '#ffffff' : '#000000', 0.15));
    root.style.setProperty('--accent-soft', soft);
    root.style.setProperty('--accent-text', readableOn(c, soft, dark));
    root.style.setProperty('--focus', c);
  } else {
    for (const v of ['--accent', '--on-accent', '--accent-hover', '--accent-soft', '--accent-text', '--focus']) root.style.removeProperty(v);
  }
  // 7.4.4: the browser bar colour follows the chosen theme (two theme-color metas from build-ui.mjs, light and dark).
  if (typeof document !== 'undefined' && root === document.documentElement) {
    for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"][data-scheme]')) {
      const scheme = m.dataset.scheme ?? 'light';
      m.media = a.mode === 'auto' && phoneNight === null ? `(prefers-color-scheme: ${scheme})` : scheme === shownTheme() ? 'all' : 'not all';
    }
    lastApplied = { a, root };
    reportTheme();
  }
}

/** 7.4: the theme the page shows now; "auto" follows the system (before it always counted as light for extensions). */
export function shownTheme(): 'light' | 'dark' {
  const mode = document.documentElement.dataset.theme;
  if (mode === 'dark') return 'dark';
  if (mode === 'auto' && systemDark()) return 'dark';
  return 'light';
}
