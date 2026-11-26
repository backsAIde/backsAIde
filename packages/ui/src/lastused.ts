import { locale, t } from './i18n.js';

/** A date as "vor 5 Minuten", "heute 14:03", "12.11.2026" (in the person's language). */
export function lastUsedText(iso: string | null, now = Date.now()): string {
  if (!iso) return t('noch nie benutzt');
  const at = new Date(iso).getTime();
  const min = Math.round((now - at) / 60000);
  if (min < 2) return t('gerade eben');
  if (min < 60) return t('vor {n} Minuten', { n: min });
  const d = new Date(at);
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return t('heute {time}', { time: d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) });
  return d.toLocaleDateString(locale());
}
