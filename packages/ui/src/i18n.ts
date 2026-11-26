import { EN, EN_LEGAL, EN_SECURITY } from './i18n-en.js';

/**
 * Language of the interface (6.5): German by default, English as the second language. Texts are written in German in
 * the code and looked up by their German wording (`t('Neue Notiz')`); a text without a translation stays German, as in
 * Obsidian ("untranslated strings can occur"). Placeholders: `t('{n} Notizen', { n: 3 })`. The choice is a setting of
 * the person on the server (`language`), never in browser storage.
 *
 * 7.4.5: further languages come as language files an admin installs on the server (`/v3/languages`). The server checks
 * every file (plain text only, the placeholders of the German text); the page fetches the texts of the chosen language
 * and keeps them in memory only. A text the file does not translate falls back to English, then German. Texts are only
 * ever rendered as text (never as HTML). The legal texts (`tl`) and the security wording (`ts`) never go through here.
 */

/** 'de', 'en' or the code of an installed language file (`fr`, `pt-BR`). */
export type Lang = string;
export const LANG_CODE = /^[a-z]{2}(-[A-Z]{2})?$/;
export const LANGS: { id: Lang; name: string }[] = [{ id: 'de', name: 'Deutsch' }, { id: 'en', name: 'English' }];

let lang: Lang = 'de';
/** Texts of a language file while one is chosen. */
let pack: Record<string, string> | null = null;

/** A setting from the server as a language: a well-formed code, otherwise German. */
export const cleanLang = (x: unknown): Lang => (typeof x === 'string' && LANG_CODE.test(x) ? x : 'de');

/** Switches the language; `texts` are those of a language file (for 'de' and 'en' none; without them German). */
export function setLang(l: Lang, texts?: Record<string, string>): void {
  const builtIn = l === 'de' || l === 'en';
  lang = builtIn || texts ? l : 'de';
  pack = builtIn ? null : (texts ?? null);
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export function getLang(): Lang {
  return lang;
}

export function t(de: string, vars?: Record<string, string | number>): string {
  const own = pack && Object.hasOwn(pack, de) ? pack[de] : undefined;
  const text = lang === 'de' ? de : (own ?? (Object.hasOwn(EN, de) ? EN[de] : undefined) ?? de);
  return vars ? text.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : text;
}

/**
 * 7.4.5: legal wording (licence, imprint, privacy notes, consents): German, or the built-in English for every other
 * language. Language files never change it; its English lives apart (`EN_LEGAL`) and is not in the translators' template.
 */
export function tl(de: string, vars?: Record<string, string | number>): string {
  const text = lang === 'de' || !Object.hasOwn(EN_LEGAL, de) ? de : (EN_LEGAL[de] ?? de);
  return vars ? text.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : text;
}

/**
 * 7.4.5 (security review): security wording (warnings about a used reserve key, an emergency access or a reset second
 * factor, fingerprints and certificate warnings, keys and codes shown only once, final deletions): German, or the
 * built-in English for every other language, like `tl`. A language file must not be able to turn a warning into its
 * opposite; its English lives apart (`EN_SECURITY`) and is not in the translators' template.
 */
export function ts(de: string, vars?: Record<string, string | number>): string {
  const text = lang === 'de' || !Object.hasOwn(EN_SECURITY, de) ? de : (EN_SECURITY[de] ?? de);
  return vars ? text.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all)) : text;
}

/** 7.4.4: locale of the person's language, for dates and numbers. */
export const locale = (): string => (lang === 'de' ? 'de-DE' : lang === 'en' ? 'en-GB' : lang);

/** Number with the person's language. */
export const fmt = (n: number): string => n.toLocaleString(locale());

/** 7.4.4: date and/or time with the person's language (`o` as for `toLocaleString`). */
export const fmtDate = (d: Date | number | string, o?: Intl.DateTimeFormatOptions): string => new Date(d).toLocaleString(locale(), o);

/**
 * 7.4.5: a template for translators: every German text of the interface, with the English one as the starting point
 * (or empty). The header shows what the server expects.
 */
export function langTemplate(withEnglish: boolean): string {
  const texts: Record<string, string> = {};
  for (const de of Object.keys(EN).sort((a, b) => a.localeCompare(b, 'de'))) texts[de] = withEnglish ? (EN[de] ?? '') : '';
  return `${JSON.stringify({ code: '', name: '', version: '1.0', texts }, null, 2)}\n`;
}
