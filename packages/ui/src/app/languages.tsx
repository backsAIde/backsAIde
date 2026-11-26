import { useCallback, useEffect, useState } from 'preact/hooks';
import { ApiError, api } from '../api.js';
import { Hint, useConfirm, type Say } from '../common.js';
import { saveFile } from '../download.js';
import { LANGS, langTemplate, t, type Lang } from '../i18n.js';

/**
 * 7.4.5: the language of the interface, and for admins the language files of the server (see langpacks.ts on the
 * server). A file is read in the browser only to send it on; the server checks it and keeps it. Problems the server
 * finds are shown as text.
 */

interface LangInfo { code: string; name: string; version: string; entries: number }
interface PackError { problem: string; key?: string }

const PROBLEMS: Record<string, string> = {
  not_object: 'Die Datei ist kein JSON-Objekt.',
  too_large: 'Die Datei ist zu groß (höchstens 1 MB).',
  too_many: 'Die Datei hat zu viele Texte.',
  code: 'Der Sprachcode fehlt oder ist ungültig (zwei Kleinbuchstaben, z. B. fr oder pt-BR).',
  code_builtin: 'Deutsch und Englisch sind eingebaut und lassen sich nicht ersetzen.',
  name: 'Der Name der Sprache fehlt oder ist ungültig (reiner Text, höchstens 40 Zeichen).',
  version: 'Die Version fehlt oder ist ungültig (z. B. 1.0).',
  texts: 'Die Texte fehlen.',
  key: 'Ungültiger deutscher Text.',
  not_text: 'Die Übersetzung ist kein Text.',
  markup: 'Die Übersetzung enthält HTML-Auszeichnungen oder HTML-Zeichenfolgen.',
  link: 'Die Übersetzung enthält einen Link oder eine Adresse.',
  control: 'Die Übersetzung enthält Steuerzeichen oder Zeilenumbrüche.',
  bidi: 'Die Übersetzung enthält unsichtbare Zeichen oder Richtungszeichen.',
  too_long: 'Die Übersetzung ist viel länger als der deutsche Text.',
  placeholders: 'Die Platzhalter in geschweiften Klammern stimmen nicht mit dem deutschen Text überein.',
};

const problemText = (e: PackError): string => `${t(PROBLEMS[e.problem] ?? 'Unbekannter Fehler.')}${e.key ? ` (${e.key})` : ''}`;

export function LanguageSettings({ value, onChange, admin, say }: { value: Lang; onChange(l: Lang): void; admin: boolean; say: Say }) {
  const [installed, setInstalled] = useState<LangInfo[]>([]);
  const [broken, setBroken] = useState<{ file: string; errors: PackError[] }[]>([]);
  const [errors, setErrors] = useState<PackError[]>([]);
  const [askRemove, askRemoveEl] = useConfirm();
  const load = useCallback(() => {
    void api<{ languages?: LangInfo[]; broken?: { file: string; errors: PackError[] }[] }>('GET', '/v3/languages').then((r) => {
      setInstalled(Array.isArray(r.languages) ? r.languages : []);
      setBroken(Array.isArray(r.broken) ? r.broken : []);
    }).catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  const options = [...LANGS, ...installed.map((l) => ({ id: l.code, name: `${l.name} (${l.code})` }))];
  if (!options.some((o) => o.id === value)) options.push({ id: value, name: `${value} (${t('nicht mehr installiert')})` });

  const upload = async (file: File | undefined): Promise<void> => {
    setErrors([]);
    if (!file) return;
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      setErrors([{ problem: 'not_object' }]);
      return;
    }
    try {
      const r = await api<LangInfo>('PUT', '/v3/languages', raw);
      say(t('Sprache „{n}“ installiert ({k} Texte).', { n: r.name, k: r.entries }));
      load();
    } catch (e) {
      const list = e instanceof ApiError && Array.isArray(e.body.errors) ? (e.body.errors as PackError[]) : [];
      setErrors(list.length > 0 ? list : [{ problem: e instanceof ApiError && e.status === 413 ? 'too_large' : 'unknown' }]);
    }
  };

  const remove = async (l: LangInfo): Promise<void> => {
    if (!(await askRemove({ text: t('Die Sprache „{n}“ entfernen? Wer sie gewählt hat, sieht die Oberfläche dann auf Deutsch.', { n: l.name }), okText: t('Entfernen'), danger: true }))) return;
    await api('DELETE', `/v3/languages/${encodeURIComponent(l.code)}`).then(() => say(t('Sprache „{n}“ entfernt.', { n: l.name }))).catch(() => say(t('Die Sprache konnte nicht entfernt werden.')));
    load();
  };

  return (
    <>
      <h3>{t('Sprache')}</h3>
      <div class="field"><label for="lang-select">{t('Sprache der Oberfläche')}</label>
        <select id="lang-select" value={value} onChange={(e) => onChange(e.currentTarget.value)}>
          {options.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </div>
      <Hint>{t('Noch nicht übersetzte Texte erscheinen auf Deutsch.')}</Hint>
      {admin && (
        <>
          <h3>{t('Sprachdateien')}</h3>
          <Hint more={t('Der Server prüft jede Datei: nur reiner Text, keine Links oder HTML, dieselben Platzhalter wie im deutschen Text. Rechtstexte werden nicht übersetzt. Texte ohne Übersetzung erscheinen auf Englisch.')}>
            {t('Weitere Sprachen kommen als Sprachdatei (JSON) auf den Server. Die Vorlage enthält alle Texte der Oberfläche.')}
          </Hint>
          {installed.length > 0 && (
            <ul class="lang-files">
              {installed.map((l) => (
                <li key={l.code}>
                  <span>{l.name} ({l.code}) · {t('Version {v}', { v: l.version })} · {t('{k} Texte', { k: l.entries })}</span>{' '}
                  <button type="button" class="danger" onClick={() => void remove(l)}>{t('Entfernen')}</button>
                </li>
              ))}
            </ul>
          )}
          {broken.length > 0 && (
            <div role="alert">
              <p>{t('Diese Dateien im Ordner „languages“ werden nicht verwendet:')}</p>
              <ul>{broken.map((b) => <li key={b.file}>{b.file}: {b.errors.map(problemText).join(' ')}</li>)}</ul>
            </div>
          )}
          <div class="row">
            <button type="button" onClick={() => document.getElementById('lang-file')?.click()}>{t('Sprachdatei hinzufügen …')}</button>
            <input id="lang-file" type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void upload(f); }} />
            <button type="button" onClick={() => void saveFile('backsAIde-Sprachvorlage-en.json', 'application/json', langTemplate(true))}>{t('Vorlage mit englischen Texten')}</button>
            <button type="button" onClick={() => void saveFile('backsAIde-Sprachvorlage-leer.json', 'application/json', langTemplate(false))}>{t('Leere Vorlage')}</button>
          </div>
          {errors.length > 0 && (
            <div role="alert" class="lang-errors">
              <p>{t('Die Sprachdatei wurde nicht installiert:')}</p>
              <ul>{errors.map((e, i) => <li key={i}>{problemText(e)}</li>)}</ul>
            </div>
          )}
        </>
      )}
      {askRemoveEl}
    </>
  );
}
