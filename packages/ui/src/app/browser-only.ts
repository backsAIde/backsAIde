import { t } from '../i18n.js';

/**
 * 9.0.0 (app audit P1.4): the server refuses some steps from the app with the code `browser_only` (keys, extensions,
 * administration). The page names the way instead of the raw code: where on the PC the step is done.
 * German wording; `where` is a menu path such as "Einstellungen › Erweiterungen".
 */
export function browserOnlyText(where: string): string {
  return t('Das geht nur am PC im Browser: Öffne dort deinen Server und dann {w}.', { w: t(where) });
}
