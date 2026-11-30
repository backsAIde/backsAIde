import { useEffect, useState } from 'preact/hooks';
import { Dialog } from '../common.js';
import { api } from '../api.js';
import { fmtDate, getLang, t } from '../i18n.js';

/**
 * 8.3.0: "Was ist neu". After an update the page asks the server once at start which release notes the person has not
 * confirmed yet and shows them in one dialog; "Verstanden" tells the server (the state lives there, never in the
 * browser). Menu, About shows all notes.
 */

export type NewsKind = 'features' | 'security';
/** 8.4.0: `label` is the version as people see it ("8.4.0 J/A" in the J/A edition). */
export interface NewsItem { version: string; label?: string; date: string; kind: NewsKind[]; items: string[] }

const lang = (): string => encodeURIComponent(getLang());

/** The notes the person has not confirmed yet (empty when there is nothing, or on any error). */
export async function loadUnseenNews(): Promise<NewsItem[]> {
  try {
    return (await api<{ unseen: NewsItem[] }>('GET', `/v3/me/neuigkeiten?lang=${lang()}`)).unseen ?? [];
  } catch {
    return [];
  }
}

/** The entries with their badges, newest first (as the server sends them). Texts are plain text only. */
export function NewsList({ items }: { items: NewsItem[] }) {
  if (!items.length) return <p class="muted">{t('Noch keine Neuigkeiten.')}</p>;
  return (
    <div class="news-list" tabIndex={0}>
      {items.map((e) => (
        <section key={e.version} class="news-entry">
          <h3>
            {t('Version {v}', { v: e.label ?? e.version })} <span class="muted">· {fmtDate(`${e.date}T12:00:00`, { dateStyle: 'medium' })}</span>
          </h3>
          <p class="news-kinds">
            {e.kind.includes('security') && <span class="news-badge security">{t('Sicherheitsupdate')}</span>}
            {e.kind.includes('features') && <span class="news-badge features">{t('Neue Funktionen')}</span>}
          </p>
          <ul>{e.items.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </section>
      ))}
    </div>
  );
}

/** The dialog at start. "Verstanden" marks the notes as seen; Escape only closes it (it comes back next time). */
export function NewsDialog({ items, onClose }: { items: NewsItem[]; onClose(): void }) {
  const [busy, setBusy] = useState(false);
  const done = async (): Promise<void> => {
    setBusy(true);
    await api('POST', '/v3/me/neuigkeiten/gesehen').catch(() => undefined);
    onClose();
  };
  return (
    <Dialog label={t('Was ist neu')} onClose={onClose} kind="neuigkeiten">
      <h2>{t('Was ist neu')}</h2>
      <NewsList items={items} />
      <div class="row">
        <button class="primary" data-autofocus disabled={busy} onClick={() => void done()}>{t('Verstanden')}</button>
      </div>
    </Dialog>
  );
}

/** All notes up to the running version (Menu, About). */
export function AllNewsDialog({ onClose }: { onClose(): void }) {
  const [items, setItems] = useState<NewsItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void api<{ notes: NewsItem[] }>('GET', `/v3/neuigkeiten?lang=${lang()}`).then((r) => setItems(r.notes ?? [])).catch(() => setFailed(true));
  }, []);
  return (
    <Dialog label={t('Was ist neu')} onClose={onClose} kind="neuigkeiten">
      <h2>{t('Was ist neu')}</h2>
      {failed ? <p role="alert">{t('Das ging nicht. Bitte noch einmal versuchen.')}</p> : items ? <NewsList items={items} /> : <p class="muted" role="status">{t('Lade …')}</p>}
      <div class="row"><button data-autofocus onClick={onClose}>{t('Schließen')}</button></div>
    </Dialog>
  );
}
