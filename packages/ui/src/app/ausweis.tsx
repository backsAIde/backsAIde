import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { ApiError, api, nativeBridge } from '../api.js';
import { CopyButton } from './auth.js';

/** "AbCd EfGh …" in groups of four, for comparing on two screens. */
export const ausweisForPeople = (fp: string): string => fp.replace(/(.{4})(?=.)/g, '$1 ');

/** The text the person gives Claude in its own instructions (claude.ai settings, CLAUDE.md). */
export function claudeAusweisText(fp: string, word: string): string {
  return t('Mein backsAIde-Server: Ausweis {fp}, Kontrollwort {w}. Rufe zu Beginn jeder Sitzung vor dem ersten Schreiben das backsAIde-Werkzeug server_ausweis auf und vergleiche beides. Weicht etwas ab oder fehlt es, schreibe nichts und warne mich: Das ist dann vielleicht nicht mein Server.', { fp, w: word });
}

/**
 * 8.5.0: the Server-Ausweis. Devices keep this fingerprint from pairing and refuse a server without the matching key.
 * The Kontrollwort is for Claude (a chat cannot check a signature): set here, sent to the server, never shown again
 * and never stored in the browser.
 */
export function AusweisPanel() {
  const [fp, setFp] = useState<string | null>(null);
  const [set, setSet] = useState<boolean | null>(null);
  const [word, setWord] = useState('');
  const [done, setDone] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api<{ ausweis?: string | null }>('GET', '/v2/health').then((h) => setFp(typeof h.ausweis === 'string' ? h.ausweis : null), () => setFp(null));
    void api<{ set: boolean }>('GET', '/v3/me/kontrollwort').then((r) => setSet(r.set), () => setSet(null));
  }, []);
  const save = async (value: string | null): Promise<void> => {
    setBusy(true);
    setMsg('');
    try {
      await api('PUT', '/v3/me/kontrollwort', { word: value });
      setSet(value !== null);
      setDone(value ?? '');
      setWord('');
      setMsg(value === null ? t('Kontrollwort entfernt.') : t('Kontrollwort gespeichert. Kopiere jetzt den Text für Claude; das Wort wird hier nicht noch einmal gezeigt.'));
    } catch (e) {
      setMsg(e instanceof ApiError && e.code === 'invalid_kontrollwort' ? t('6 bis 60 Zeichen, ohne Leerzeichen am Anfang oder Ende.') : t('Das ging nicht. Bitte noch einmal versuchen.'));
    } finally {
      setBusy(false);
    }
  };
  if (!fp) return null;
  return (
    <>
      <h3>{t('Server-Ausweis')}</h3>
      <p class="muted">{t('Daran erkennen deine Geräte und Claude, dass sie wirklich mit diesem Server sprechen und nicht mit einem anderen unter derselben Adresse. Die App und der Rechner-Agent prüfen ihn von selbst vor jedem Senden.')}</p>
      <p>{t('Ausweis:')} <code>{ausweisForPeople(fp)}</code>{' '}<CopyButton text={fp} what={t('Ausweis')} /></p>
      <p class="muted">{t('Für Claude: Lege ein Kontrollwort fest, das nur du kennst (kein Passwort von dir). Claude fragt den Server zu Beginn danach und vergleicht. Ein fremder Server kennt es nicht. Das Wort hilft Claude, einen fremden Server zu erkennen; es verhindert nichts, wenn Claude die Prüfung auslässt. Nur Claude-Verbindungen, die deinen ganzen persönlichen Tresor lesen dürfen, bekommen es.')}</p>
      {nativeBridge() ? <p class="muted">{t('Das Kontrollwort legst du im Browser fest.')}</p> : (
        <div class="inline-form">
          <input type="text" autocomplete="off" spellcheck={false} maxLength={60} placeholder={set ? t('Neues Kontrollwort') : t('Kontrollwort')} value={word} onInput={(e) => setWord((e.target as HTMLInputElement).value)} aria-label={t('Kontrollwort')} />
          <button class="primary" disabled={busy || word.trim().length < 6} onClick={() => void save(word.trim())}>{set ? t('Ändern') : t('Festlegen')}</button>
          {set && <button disabled={busy} onClick={() => void save(null)}>{t('Entfernen')}</button>}
        </div>
      )}
      {set !== null && <p class="muted">{set ? t('Ein Kontrollwort ist festgelegt.') : t('Noch kein Kontrollwort festgelegt.')}</p>}
      {msg && <p role="status">{msg}</p>}
      {done && (
        <p>
          {t('Diesen Text in die Anweisungen von Claude eintragen (claude.ai: Einstellungen › Profil; Claude Code: CLAUDE.md):')}{' '}
          <CopyButton text={claudeAusweisText(fp, done)} what={t('Text für Claude')} />
        </p>
      )}
    </>
  );
}
