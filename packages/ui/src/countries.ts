/**
 * One country list for the phone prefix and the hint on the VAT / economic ID, so both fit together.
 * VAT formats: EU list of the EUIPO and the published national formats (as of 2026); they can change,
 * so the form only gives a soft hint and never blocks the input.
 */

import { t } from './i18n.js';

export interface Country {
  /** ISO code shown in the list (flags as emoji do not show on Windows). */
  code: string;
  name: string;
  dial: string;
  /** VAT prefix as written in front of the number (Greece: EL, Switzerland: CHE). */
  vatPrefix?: string;
  /** Allowed shapes of the part after the prefix (spaces, dots and dashes removed, upper case). */
  vat?: RegExp[];
  /** Lengths of the part after the prefix, for "too short" / "too long". */
  vatLengths?: number[];
}

const d = (n: number): RegExp => new RegExp(`^\\d{${n}}$`);

export const COUNTRIES: Country[] = [
  { code: 'DE', name: 'Deutschland', dial: '+49', vatPrefix: 'DE', vat: [d(9), d(14)], vatLengths: [9, 14] },
  { code: 'AT', name: 'Österreich', dial: '+43', vatPrefix: 'AT', vat: [/^U\d{8}$/], vatLengths: [9] },
  { code: 'CH', name: 'Schweiz', dial: '+41', vatPrefix: 'CHE', vat: [/^\d{9}(MWST|TVA|IVA)?$/], vatLengths: [9, 12, 13] },
  { code: 'BE', name: 'Belgien', dial: '+32', vatPrefix: 'BE', vat: [d(10)], vatLengths: [10] },
  { code: 'BG', name: 'Bulgarien', dial: '+359', vatPrefix: 'BG', vat: [d(9), d(10)], vatLengths: [9, 10] },
  { code: 'HR', name: 'Kroatien', dial: '+385', vatPrefix: 'HR', vat: [d(11)], vatLengths: [11] },
  { code: 'CY', name: 'Zypern', dial: '+357', vatPrefix: 'CY', vat: [/^\d{8}[A-Z]$/], vatLengths: [9] },
  { code: 'CZ', name: 'Tschechien', dial: '+420', vatPrefix: 'CZ', vat: [d(8), d(9), d(10)], vatLengths: [8, 9, 10] },
  { code: 'DK', name: 'Dänemark', dial: '+45', vatPrefix: 'DK', vat: [d(8)], vatLengths: [8] },
  { code: 'EE', name: 'Estland', dial: '+372', vatPrefix: 'EE', vat: [d(9)], vatLengths: [9] },
  { code: 'FI', name: 'Finnland', dial: '+358', vatPrefix: 'FI', vat: [d(8)], vatLengths: [8] },
  { code: 'FR', name: 'Frankreich', dial: '+33', vatPrefix: 'FR', vat: [/^[0-9A-HJ-NP-Z]{2}\d{9}$/], vatLengths: [11] },
  { code: 'GR', name: 'Griechenland', dial: '+30', vatPrefix: 'EL', vat: [d(9)], vatLengths: [9] },
  { code: 'HU', name: 'Ungarn', dial: '+36', vatPrefix: 'HU', vat: [d(8)], vatLengths: [8] },
  { code: 'IE', name: 'Irland', dial: '+353', vatPrefix: 'IE', vat: [/^\d{7}[A-Z]{1,2}$/, /^\d[A-Z+*]\d{5}[A-Z]$/], vatLengths: [8, 9] },
  { code: 'IT', name: 'Italien', dial: '+39', vatPrefix: 'IT', vat: [d(11)], vatLengths: [11] },
  { code: 'LV', name: 'Lettland', dial: '+371', vatPrefix: 'LV', vat: [d(11)], vatLengths: [11] },
  { code: 'LT', name: 'Litauen', dial: '+370', vatPrefix: 'LT', vat: [d(9), d(12)], vatLengths: [9, 12] },
  { code: 'LU', name: 'Luxemburg', dial: '+352', vatPrefix: 'LU', vat: [d(8)], vatLengths: [8] },
  { code: 'MT', name: 'Malta', dial: '+356', vatPrefix: 'MT', vat: [d(8)], vatLengths: [8] },
  { code: 'NL', name: 'Niederlande', dial: '+31', vatPrefix: 'NL', vat: [/^\d{9}B\d{2}$/], vatLengths: [12] },
  { code: 'PL', name: 'Polen', dial: '+48', vatPrefix: 'PL', vat: [d(10)], vatLengths: [10] },
  { code: 'PT', name: 'Portugal', dial: '+351', vatPrefix: 'PT', vat: [d(9)], vatLengths: [9] },
  { code: 'RO', name: 'Rumänien', dial: '+40', vatPrefix: 'RO', vat: [/^\d{2,10}$/], vatLengths: [2, 3, 4, 5, 6, 7, 8, 9, 10] },
  { code: 'SK', name: 'Slowakei', dial: '+421', vatPrefix: 'SK', vat: [d(10)], vatLengths: [10] },
  { code: 'SI', name: 'Slowenien', dial: '+386', vatPrefix: 'SI', vat: [d(8)], vatLengths: [8] },
  { code: 'ES', name: 'Spanien', dial: '+34', vatPrefix: 'ES', vat: [/^[A-Z0-9]\d{7}[A-Z0-9]$/], vatLengths: [9] },
  { code: 'SE', name: 'Schweden', dial: '+46', vatPrefix: 'SE', vat: [d(12)], vatLengths: [12] },
  { code: 'GB', name: 'Vereinigtes Königreich', dial: '+44', vatPrefix: 'GB', vat: [d(9), d(12)], vatLengths: [9, 12] },
  { code: 'XI', name: 'Nordirland', dial: '+44', vatPrefix: 'XI', vat: [d(9), d(12)], vatLengths: [9, 12] },
  { code: 'NO', name: 'Norwegen', dial: '+47', vatPrefix: 'NO', vat: [/^\d{9}(MVA)?$/], vatLengths: [9, 12] },
  { code: 'LI', name: 'Liechtenstein', dial: '+423' },
  { code: 'US', name: 'USA / Kanada', dial: '+1' },
  { code: 'TR', name: 'Türkei', dial: '+90' },
];

/** A soft hint for the VAT / economic ID, or '' when it looks fine or the country is not in the list. Never blocks. */
export function vatHint(input: string): string {
  const v = input.toUpperCase().replace(/[\s.\-/]/g, '');
  if (v === '') return '';
  const c = [...COUNTRIES].filter((x) => x.vatPrefix).sort((a, b) => (b.vatPrefix?.length ?? 0) - (a.vatPrefix?.length ?? 0)).find((x) => v.startsWith(x.vatPrefix ?? '\u0000'));
  if (!c) return /^[A-Z]{2}/.test(v) ? t('Unbekannter Länderanfang. Bitte mit der Bescheinigung vergleichen.') : t('Die Nummer beginnt normalerweise mit dem Länderkürzel, zum Beispiel DE.');
  const rest = v.slice(c.vatPrefix!.length);
  if (c.vat?.some((r) => r.test(rest))) return '';
  const lens = c.vatLengths ?? [];
  const min = Math.min(...lens);
  const max = Math.max(...lens);
  // The country name stays German in COUNTRIES (it is data) and is translated only here, where it is shown.
  const what = c.code === 'DE' ? t('Eine deutsche USt-IdNr. hat nach „DE“ 9 Ziffern, eine Wirtschafts-ID 9 Ziffern, Bindestrich und 5 Ziffern.') : t('Für {c} erwartet: {n} Zeichen nach „{p}“.', { c: t(c.name), n: [...new Set(lens)].join(t(' oder ')), p: c.vatPrefix ?? '' });
  if (rest.length < min) return t('Zu kurz. {what} Bitte mit der Bescheinigung vergleichen.', { what });
  if (rest.length > max) return t('Zu lang. {what} Bitte mit der Bescheinigung vergleichen.', { what });
  return t('Der Aufbau passt nicht ganz. {what} Bitte mit der Bescheinigung vergleichen.', { what });
}

/** Joins prefix and number in international form: "+49 6273 12345" (a leading 0 of the area code is dropped). */
export function joinPhone(dial: string, number: string): string {
  const n = number.trim();
  if (n === '') return '';
  if (n.startsWith('+')) return n;
  return `${dial} ${n.replace(/^0+/, '')}`;
}
