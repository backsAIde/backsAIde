/**
 * 8.3.0: "Was ist neu". Release notes for end users come from docs/neuigkeiten/<version>.json, embedded at build time
 * (scripts/embed-neuigkeiten.mjs). Each person sees the notes of every version newer than the last one they confirmed,
 * once, at the first opening of the web app after an update. What a person has seen lives in their user record on the
 * server (`User.neuigkeiten`), never in the browser.
 */

export type NewsKind = 'features' | 'security';

export interface NewsEntry {
  version: string;
  /** 8.4.0: the version as people see it ("8.4.0 J/A" in the J/A edition; scripts/embed-neuigkeiten.mjs). */
  label?: string;
  date: string;
  kind: readonly NewsKind[];
  de: readonly string[];
  en: readonly string[];
}

/** One entry in the language of the person. */
export interface NewsItem {
  version: string;
  label?: string;
  date: string;
  kind: readonly NewsKind[];
  items: readonly string[];
}

/**
 * The last version without "Was ist neu". A person without a stored value (created before 8.3.0) counts as having seen
 * everything up to it, so after the update from 8.2.x they see the notes from 8.3.0 on once. People created later get
 * the version of their creation and see nothing older.
 */
export const NEWS_BASELINE = '8.2.5';

import { compareVersions } from './update/update.js';

export { compareVersions };

/** German for 'de', English for every other language (as the page does for installed language files). */
export const newsLang = (lang: unknown): 'de' | 'en' => (lang === 'de' ? 'de' : 'en');

const inLang = (e: NewsEntry, lang: 'de' | 'en'): NewsItem => ({ version: e.version, ...(e.label ? { label: e.label } : {}), date: e.date, kind: e.kind, items: lang === 'de' ? e.de : e.en });

/** Every note up to the running version, newest first. */
export function allNews(notes: readonly NewsEntry[], current: string, lang: 'de' | 'en'): NewsItem[] {
  return notes
    .filter((e) => compareVersions(e.version, current) <= 0)
    .sort((a, b) => compareVersions(b.version, a.version))
    .map((e) => inLang(e, lang));
}

/**
 * 9.0.0: the last published version before it. 8.6.0 to 8.8.0 were only internal builds (test servers); whoever
 * confirmed one of them there still sees everything since this release once, so nobody misses a step.
 */
export const NEWS_LAST_RELEASE = '8.5.1';
const NEWS_REPLAY_UNTIL = '9.0.0';

/** The notes newer than what the person saw (missing: NEWS_BASELINE) and not newer than the running version. */
export function unseenNews(notes: readonly NewsEntry[], seen: string | undefined, current: string, lang: 'de' | 'en'): NewsItem[] {
  const own = seen ?? NEWS_BASELINE;
  const internal = compareVersions(own, NEWS_LAST_RELEASE) > 0 && compareVersions(own, NEWS_REPLAY_UNTIL) < 0;
  const since = internal ? NEWS_LAST_RELEASE : own;
  return allNews(notes, current, lang).filter((e) => compareVersions(e.version, since) > 0);
}
