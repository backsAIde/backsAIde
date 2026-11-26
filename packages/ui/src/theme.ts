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

export const DEFAULT_APPEARANCE: Appearance = { mode: 'auto', accent: null, noteFont: 'sans', density: 'cozy', radius: 8, noteSize: 16, uiSize: 15 };

/** 7.2: the default accent, the violet of the logo, per theme (the same values as --accent in styles.css; 7.4 calmer violet). */
export const DEFAULT_ACCENT = { light: '#6e56cf', dark: '#a594f9' } as const;

/** Presets besides the default. 7.2: the former blue default is one of them, the old violet preset went with the new default. */
export const ACCENTS: { name: string; value: string }[] = [
  { name: 'Grün', value: '#237A59' },
  { name: 'Türkis', value: '#167487' },
  { name: 'Blau', value: '#2F6FDE' },
  { name: 'Schiefer', value: '#5B6770' },
];

/** Accent colours of earlier versions (brown and pink tones). They are dropped when loaded, the default takes over. */
const RETIRED_ACCENTS = new Set(['#c47a3d', '#a64b6b', '#e0a15f']);

const FONTS: Record<NoteFont, string> = {
  serif: "Georgia, 'Iowan Old Style', 'Times New Roman', serif",
  sans: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  mono: "ui-monospace, 'Cascadia Code', Consolas, monospace",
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
const mix = (hex: string, target: number, t: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return toHex(...([(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v + (target - v) * t) as [number, number, number]));
};

/** Surfaces the accent has to stand out from (same as the CSS tokens). */
const SURFACE = { light: '#ffffff', dark: '#1a1e26' };

/** Moves an accent colour towards white (dark) or black (light) until it is readable (4.5:1) on the surface. */
export function readableAccent(hex: string, dark: boolean): string {
  const bg = dark ? SURFACE.dark : SURFACE.light;
  let out = hex;
  for (let t = 0.05; contrast(out, bg) < 4.5 && t <= 1; t += 0.05) out = mix(hex, dark ? 255 : 0, t);
  return out;
}

/** Readable text colour (dark or light) on top of an accent colour. */
export function onAccent(hex: string): string {
  return contrast(hex, '#ffffff') >= 4.5 ? '#FFFFFF' : '#14181F';
}

export function applyAppearance(a: Appearance, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = a.mode;
  root.dataset.density = a.density;
  root.style.setProperty('--radius', `${a.radius}px`);
  root.style.setProperty('--note-font', FONTS[a.noteFont]);
  root.style.setProperty('--note-size', `${a.noteSize}px`);
  root.style.setProperty('--ui-size', `${a.uiSize}px`);
  if (a.accent) {
    const dark = a.mode === 'dark' || (a.mode === 'auto' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
    const c = readableAccent(a.accent, dark);
    root.style.setProperty('--accent', c);
    root.style.setProperty('--on-accent', onAccent(c));
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--on-accent');
  }
  // 7.4.4: the browser bar colour follows the chosen theme (two theme-color metas from build-ui.mjs, light and dark).
  if (typeof document !== 'undefined' && root === document.documentElement) {
    for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"][data-scheme]')) {
      const scheme = m.dataset.scheme ?? 'light';
      m.media = a.mode === 'auto' ? `(prefers-color-scheme: ${scheme})` : scheme === a.mode ? 'all' : 'not all';
    }
  }
}

/** 7.4: the theme the page shows now; "auto" follows the system (before it always counted as light for extensions). */
export function shownTheme(): 'light' | 'dark' {
  const mode = document.documentElement.dataset.theme;
  if (mode === 'dark') return 'dark';
  if (mode === 'auto' && typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}
