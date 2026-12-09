import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, api } from '../api.js';
import { Dialog, Hint, type Say } from '../common.js';
import { t, tl } from '../i18n.js';

/**
 * 9.1.0: text recognition from a photo ("Text aus Foto", runs with Claude Code on the person's own computer). The
 * switch (off by default, on only with the confirmed notice), the dialog (take or pick a picture, the proposal to
 * confirm) and the wording. Everything is decided by the server (switch, limit, probe lock); the page keeps nothing of it
 * in browser storage, only in memory while the dialog is open.
 */

/** Where the person changes Claude's privacy settings (linked in the notice, legal pre-check 9.1 part 2, item 7). */
export const CLAUDE_PRIVACY_URL = 'https://claude.ai/settings/data-privacy-controls';

export interface OcrTask {
  text: string;
  date: string;
}

interface OcrResult {
  job: string;
  text: string;
  tasks: OcrTask[];
  machine: string;
}

/** The notice the person confirms before switching it on (legal wording: German or the built-in English). */
export function OcrNotice() {
  return (
    <div class="ocr-notice" data-ocr-notice="">
      <p>{tl('Dein Foto geht an deinen eigenen Rechner (Rechner-Agent). Vorher entfernt der Server Ortsangaben und andere Zusatzdaten (Exif) aus dem Foto. Dort liest Claude Code den Text: das Programm, das du selbst installiert hast und in dem du selbst angemeldet bist. Claude Code schickt das Foto dafür an Anthropic (USA). backsAIde fasst deine Claude-Anmeldung nie an.')}</p>
      <ul>
        <li>{tl('Fotografiere nur eigene Unterlagen oder solche, die du weitergeben darfst. Stehen Daten anderer Menschen darauf (Namen, Adressen, Briefe), gibst du sie an Anthropic weiter.')}</li>
        <li>{tl('Speicherdauer bei Anthropic: Mit Claude-Abo und eingeschalteter Einstellung zur Modellverbesserung (bei Claude unter Einstellungen › Datenschutz, englisch „Help improve Claude“) bis zu 5 Jahre, und Anthropic darf die Daten zum Training nutzen; ohne diese Einstellung 30 Tage. Inhalte, die Anthropic als Verstoß gegen seine Nutzungsrichtlinie markiert, kann Anthropic länger aufbewahren (bis zu 2 Jahre). Auf deinem Rechner legt Claude Code für die Erkennung kein Protokoll an, und das Foto wird danach dort gelöscht.')}</li>
        <li>{tl('Mit einem Claude-Abo nur für dich persönlich und in gewöhnlichem Umfang. Für berufliche Nutzung melde Claude Code mit einem eigenen API-Schlüssel an.')}</li>
        <li>{tl('Höchstens {n} Fotos pro Stunde. Das Ergebnis ist ein Vorschlag: Eine Notiz entsteht erst, wenn du sie bestätigst.', { n: 20 })}</li>
      </ul>
      <p><a href={CLAUDE_PRIVACY_URL} target="_blank" rel="noopener noreferrer">{tl('Datenschutz-Einstellungen von Claude öffnen')}</a></p>
    </div>
  );
}

/** Switching on: the notice, a confirmation box, then the server keeps the consent with the person. */
function EnableOcr({ onOn, say }: { onOn(): void; say: Say }) {
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <OcrNotice />
      <label class="check"><input type="checkbox" data-ocr-confirm="" checked={ok} onChange={(e) => setOk(e.currentTarget.checked)} /> {tl('Ich habe den Hinweis gelesen.')}</label>
      <div class="row">
        <button class="primary" data-ocr-on="" disabled={!ok || busy} onClick={() => {
          setBusy(true);
          void api('PUT', '/v3/me/texterkennung', { on: true, confirm: true }).then(onOn).catch(() => say(t('Das ging nicht. Ohne Verbindung lässt es sich nicht ändern.'))).finally(() => setBusy(false));
        }}>{t('Einschalten')}</button>
      </div>
    </>
  );
}

/** The switch in Einstellungen › Meine Daten (with the cockpit module). */
export function OcrSetting({ say }: { say: Say }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => void api<{ on?: boolean }>('GET', '/v3/me/texterkennung').then((r) => setOn(r.on === true)).catch(() => setOn(null)), []);
  if (on === null) return null;
  return (
    <>
      <h3>{t('Text aus Foto')} <span class="tiny muted">{t('läuft mit Claude Code')}</span></h3>
      <Hint>{t('Foto aufnehmen oder Bild wählen: Claude Code auf deinem Rechner erkennt Hand- und Druckschrift und schlägt eine Notiz und Termine vor. Ab Werk aus.')}</Hint>
      <div class="seg" role="group" aria-label={t('Text aus Foto')}>
        <button class={on ? 'on' : ''} aria-pressed={on} data-ocr-switch="on" onClick={() => !on && setAsking(true)}>{t('An')}</button>
        <button class={on ? '' : 'on'} aria-pressed={!on} data-ocr-switch="off" onClick={() => void api('PUT', '/v3/me/texterkennung', { on: false }).then(() => setOn(false)).catch(() => say(t('Das ging nicht. Ohne Verbindung lässt es sich nicht ändern.')))}>{t('Aus')}</button>
      </div>
      {asking && (
        <Dialog label={t('Text aus Foto einschalten')} onClose={() => setAsking(false)} wide>
          <h3>{t('Text aus Foto einschalten')}</h3>
          <EnableOcr say={say} onOn={() => { setOn(true); setAsking(false); }} />
        </Dialog>
      )}
    </>
  );
}

/** A picture made smaller for the upload (at most 2000 pixels on the long side, JPEG); the original if it cannot. */
async function shrink(file: Blob): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= 3_000_000 && /^image\/(png|jpeg|gif|webp)$/.test(file.type)) return file;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), 'image/jpeg', 0.85));
  } catch {
    return file;
  }
}

async function base64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** What went wrong, in words, with the way forward. */
export function ocrError(x: unknown): string {
  if (!(x instanceof ApiError)) return t('Die Texterkennung hat nicht geklappt. Bitte noch einmal versuchen.');
  const d = x.body;
  switch (x.code) {
    case 'rechner_offline':
      return d.claudeStarts === 'server' ? t('Claude startet für dich auf dem Server, nicht auf deinem Rechner. Die Texterkennung braucht deinen Rechner-Agenten: Bitte ihn verbinden und starten.') : t('Dein Rechner ist nicht verbunden. Starte auf deinem PC den Rechner-Agenten (Symbol unten rechts in der Taskleiste) und versuche es dann noch einmal.');
    case 'rechner_update':
      return t('Dein Rechner-Agent ist zu alt für die Texterkennung. Bitte aktualisiere ihn auf Version 9.1.0 oder neuer.');
    case 'cockpit_off':
      return t('Das Agenten-Cockpit ist für dich hier nicht eingeschaltet. Schalte es unter Einstellungen › Erweiterungen ein.');
    case 'claude_missing':
      return t('Auf deinem Rechner wurde Claude Code nicht gefunden. Installiere es dort und melde dich darin an.');
    case 'claude_error':
      return t('Claude Code meldet: „{m}“. Ist es auf deinem Rechner angemeldet? Starte dort einmal „claude“ und melde dich mit /login an.', { m: typeof d.detail === 'string' ? d.detail : '' });
    case 'ocr_timeout':
    case 'rechner_timeout':
      return t('Claude hat nicht rechtzeitig geantwortet. Bitte noch einmal versuchen.');
    case 'ocr_rate':
      return t('Höchstens {n} Fotos pro Stunde. Das nächste geht in {m} Minuten.', { n: 20, m: Math.max(1, Math.ceil(Number(d.waitMs ?? 60_000) / 60_000)) });
    case 'ocr_cancelled':
      return t('Die Texterkennung wurde abgebrochen, weil sie ausgeschaltet wurde.');
    case 'ocr_busy':
      return t('Es läuft schon eine Texterkennung. Bitte kurz warten.');
    case 'rechner_full':
      return t('Auf deinem Rechner laufen schon so viele Claude-Sitzungen wie erlaubt. Beende eine und versuche es noch einmal.');
    case 'too_large':
      return t('Das Bild ist zu groß. Bitte ein kleineres wählen.');
    case 'not_an_image':
      return t('Das ist kein lesbares Bild (PNG, JPEG, GIF oder WebP).');
    case 'quota':
      return t('Der Bilder-Ordner auf deinem Rechner ist voll. Bitte dort im Ordner backsAIde-Arbeit/bilder alte Bilder löschen.');
    case 'ocr_gone':
      return t('Der Vorschlag ist abgelaufen. Bitte das Foto noch einmal erkennen lassen.');
    case 'probe_locked':
      return t('Diese Funktion gibt es nur auf deinem eigenen backsAIde-Server.');
    default:
      return t('Die Texterkennung hat nicht geklappt. Bitte noch einmal versuchen.');
  }
}

/** The dialog: take or pick a picture, wait for Claude, confirm text and dates as a new note (or throw it away). */
export function OcrDialog({ vaultId, folder, say, onClose, onSaved }: { vaultId: string; folder: string; say: Say; onClose(): void; onSaved(path: string): void }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<OcrResult | null>(null);
  const [text, setText] = useState('');
  const [useText, setUseText] = useState(true);
  const [chosen, setChosen] = useState<boolean[]>([]);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  useEffect(() => void api<{ on?: boolean }>('GET', '/v3/me/texterkennung').then((r) => setOn(r.on === true)).catch((e: unknown) => {
    setOn(false);
    setError(ocrError(e));
  }), []);

  const pick = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const image = await base64(await shrink(file));
      const r = await api<OcrResult>('POST', `/v3/vaults/${vaultId}/texterkennung`, { image });
      setResult(r);
      setText(r.text);
      setUseText(r.text.trim() !== '');
      setChosen(r.tasks.map(() => true));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'ocr_off') setOn(false);
      else setError(ocrError(e));
    } finally {
      setBusy(false);
    }
  };

  const drop = (): void => {
    if (result) void api('DELETE', `/v3/vaults/${vaultId}/texterkennung/${result.job}`).catch(() => undefined);
    onClose();
  };

  const save = async (): Promise<void> => {
    if (!result) return;
    const tasks = result.tasks.filter((_, i) => chosen[i]);
    if (!(useText && text.trim()) && tasks.length === 0) {
      setError(t('Bitte den Text oder mindestens einen Termin auswählen.'));
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ note: { path: string } }>('POST', `/v3/vaults/${vaultId}/texterkennung/${result.job}`, { text: useText ? text : null, tasks, folder });
      say(t('Gespeichert in „{n}“.', { n: r.note.path.replace(/^.*\//, '').replace(/\.md$/, '') }));
      onSaved(r.note.path);
    } catch (e) {
      setError(ocrError(e));
    } finally {
      setBusy(false);
    }
  };

  const title = t('Text aus Foto');
  return (
    <Dialog label={title} onClose={result ? drop : onClose} wide>
      <div class="ocr" data-ocr-dialog="">
        <h3>{title} <span class="tiny muted">{t('läuft mit Claude Code')}</span></h3>
        {on === false && !error && <EnableOcr say={say} onOn={() => setOn(true)} />}
        {on && !result && (
          <>
            <Hint>{t('Nimm ein Foto auf oder wähle ein Bild. Claude Code auf deinem Rechner erkennt Hand- und Druckschrift; du bestätigst das Ergebnis, bevor etwas gespeichert wird.')}</Hint>
            <div class="row">
              <button type="button" class="primary" disabled={busy} onClick={() => camera.current?.click()}>{t('Foto aufnehmen')}</button>
              <button type="button" disabled={busy} onClick={() => gallery.current?.click()}>{t('Bild wählen')}</button>
            </div>
            <input ref={camera} type="file" accept="image/*" capture="environment" hidden data-ocr-camera="" onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void pick(file); }} />
            <input ref={gallery} type="file" accept="image/*" hidden data-ocr-file="" onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void pick(file); }} />
            {busy && <p role="status" data-ocr-busy="">{t('Claude liest das Bild … Das kann eine Minute dauern.')}</p>}
          </>
        )}
        {result && (
          <form onSubmit={(e) => { e.preventDefault(); if (!busy) void save(); }}>
            <p class="tiny muted">{t('Vorschlag von Claude Code auf „{m}“. Bitte prüfen: Die Erkennung kann Fehler enthalten.', { m: result.machine })}</p>
            <label class="check"><input type="checkbox" checked={useText} data-ocr-use-text="" onChange={(e) => setUseText(e.currentTarget.checked)} /> {t('Text als neue Notiz übernehmen')}</label>
            <textarea rows={8} value={text} maxLength={100_000} aria-label={t('Erkannter Text')} data-ocr-text="" onInput={(e) => setText(e.currentTarget.value)} />
            {result.tasks.length > 0 && (
              <fieldset>
                <legend>{t('Termine und Aufgaben')}</legend>
                {result.tasks.map((x, i) => (
                  <label class="check" key={i}><input type="checkbox" checked={chosen[i] === true} data-ocr-task={i} onChange={(e) => setChosen(chosen.map((c, k) => (k === i ? e.currentTarget.checked : c)))} /> {x.text} · {x.date}</label>
                ))}
              </fieldset>
            )}
            {result.tasks.length === 0 && <p class="tiny muted">{t('Keine Termine mit Datum gefunden.')}</p>}
            <p class="tiny muted">{t('Die Notiz bekommt den Vermerk „von Claude aus Foto erkannt“ und das Foto als Anhang.')}</p>
            <div class="row"><button class="primary" type="submit" disabled={busy} data-ocr-save="">{t('Übernehmen')}</button><button type="button" onClick={drop} data-ocr-drop="">{t('Verwerfen')}</button></div>
          </form>
        )}
        {error && <p class="err" role="alert" data-ocr-error="">{error}</p>}
        {!result && <div class="row"><button type="button" onClick={onClose}>{t('Schließen')}</button></div>}
      </div>
    </Dialog>
  );
}
