import { FEEDBACK_URL, type RatingChoice } from '@backsaide/core';
import { Dialog } from '../common.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { branded } from './brand.js';

/**
 * 8.8.0: "Gefällt dir backsAIde?" once at the start of the page, on every device of the person, from three days after
 * the account was made. The server decides when it is due and keeps the choice (all devices); the browser keeps nothing.
 * "Jetzt bewerten" opens the project's discussions on GitHub by the person's own click; backsAIde sends nothing there.
 */

/** Is the prompt due now (false on any error)? */
export async function loadRatingDue(): Promise<boolean> {
  try {
    return (await api<{ due?: boolean }>('GET', '/v3/me/bewertung')).due === true;
  } catch {
    return false;
  }
}

/**
 * The prompt. Escape or the cross only closes it: it comes back at the next start. The focus starts on "Später", so a
 * stray Enter (a dictation tool's automatic Enter) never opens GitHub or answers for good.
 */
export function RatingDialog({ onClose }: { onClose(): void }) {
  const choose = (wahl: RatingChoice): void => {
    void api('POST', '/v3/me/bewertung', { wahl }).catch(() => undefined);
    onClose();
  };
  return (
    <Dialog label={t('Gefällt dir backsAIde?')} onClose={onClose} kind="bewertung">
      <h2>{branded(t('Gefällt dir backsAIde?'))}</h2>
      <p>{t('Eine Rückmeldung oder ein Stern auf GitHub hilft dem Projekt sehr.')}</p>
      <p class="muted">{branded(t('backsAIde sendet dabei nichts. Erst dein Klick öffnet GitHub; was du dort schreibst, ist öffentlich.'))}</p>
      <div class="row rating-choices">
        <a class="btn primary" href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer" onClick={() => choose('jetzt')}>
          {t('Jetzt bewerten')}<span class="sr-only"> ({t('neues Fenster')})</span>
        </a>
        <button data-autofocus onClick={() => choose('spaeter')}>{t('Später')}</button>
        <button onClick={() => choose('nie')}>{t('Nicht mehr anzeigen')}</button>
      </div>
    </Dialog>
  );
}
