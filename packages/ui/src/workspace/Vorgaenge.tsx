import type { Vorgang, VorgangKurz } from '@backsaide/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError } from '../api.js';
import { useConfirm } from '../common.js';
import { onVorgaengeSignal } from './source.js';
import { locale, t, ts } from '../i18n.js';

/**
 * 7.2: "Vorgänge" (work sessions of Claude in the cockpit or on the PC) in the left sidebar: a short list under the
 * file tree, and a reading view in a tab of the main area. Everything comes from the server (`/v3/vorgaenge`, only the
 * person's own); the page keeps nothing of it in browser storage.
 */

const LIST_EVERY_MS = 30_000;
/** 8.2.4: while a Claude terminal of the person runs (the app has no live channel for the Vorgänge). */
const LIST_RUNNING_EVERY_MS = 5_000;
const RUNNING_EVERY_MS = 10_000;

const quelleLabel = (q: VorgangKurz['quelle']): string => (q === 'cockpit' ? t('Cockpit') : q === 'pc' ? t('PC') : t('Andere'));
/** Review 7.2 (finding 2): where the server got the Vorgang from, small in the reading view. */
export const herkunftLabel = (v: Pick<VorgangKurz, 'herkunft' | 'quelle'>): string =>
  v.herkunft === 'mcp' ? (v.quelle === 'cockpit' ? t('gemeldet von Claude im Cockpit') : t('gemeldet von Claude am PC'))
    : v.herkunft === 'cockpit-protokoll' ? t('aus dem Cockpit-Protokoll')
      : v.herkunft === 'browser' ? t('aus Browser oder App') : '';
/** Review 7.2 (R2): "Du" in a log or a report is what it says the person wrote; marked, quietly. */
const werLabel = (w: Vorgang['eintraege'][number]['wer'], herkunft?: VorgangKurz['herkunft']): string =>
  w === 'du' ? (herkunft === 'mcp' ? t('gemeldet: Du') : herkunft === 'cockpit-protokoll' ? t('Du (laut Protokoll)') : t('Du')) : w === 'claude' ? 'Claude' : t('Werkzeug');

/** 7.4.4: in the person's language. Time of day for today, otherwise day and time (a list entry, a heading). */
export function shortTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** A command shortened to one line for the list. */
export const shortCommand = (s: string, max = 60): string => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/**
 * Calls `load` now, every `everyMs` while the page is in sight, and again when the page comes back into sight. `everyMs`
 * 0 stops the repeating (the first call still runs).
 */
function usePoll(load: () => void, everyMs: number, deps: unknown[]): void {
  const ref = useRef(load);
  ref.current = load;
  useEffect(() => {
    ref.current();
    const tick = everyMs > 0 ? setInterval(() => { if (!document.hidden) ref.current(); }, everyMs) : undefined;
    const seen = (): void => { if (!document.hidden) ref.current(); };
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearInterval(tick);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [everyMs, ...deps]);
}

const errorText = (e: unknown): string => (e instanceof ApiError && e.status === 404 ? t('Dieser Server kennt noch keine Vorgänge.') : t('Die Vorgänge konnten nicht geladen werden.'));

/** The short list of sessions (newest first) for the lower part of the left sidebar. */
export function VorgaengePane({ onOpen, current, reload = 0 }: { onOpen(v: VorgangKurz): void; current?: string | null; reload?: number }) {
  const [list, setList] = useState<VorgangKurz[] | null>(null);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const load = (): void => {
    void api<{ vorgaenge?: VorgangKurz[]; cockpitLaeuft?: boolean }>('GET', '/v3/vorgaenge').then((r) => {
      setList(Array.isArray(r.vorgaenge) ? r.vorgaenge : []);
      setRunning(r.cockpitLaeuft === true);
      setError('');
    }).catch((e: unknown) => setError(errorText(e)));
  };
  usePoll(load, running ? LIST_RUNNING_EVERY_MS : LIST_EVERY_MS, [reload]);
  // The browser hears at once when the server took a new state of a cockpit session.
  useEffect(() => onVorgaengeSignal(load), []);
  return (
    <section class="vorgaenge" aria-label={t('Vorgänge')}>
      <div class="pane-head">
        <h2>{t('Vorgänge')}</h2>
        <span class="pane-tools">
          <button class="icon" data-vg-reload title={t('Aktualisieren')} aria-label={t('Vorgänge aktualisieren')} onClick={load}>⟳</button>
        </span>
      </div>
      {error && <p class="muted pad" role="status">{error}</p>}
      {!error && list === null && <p class="muted pad">{t('Lade …')}</p>}
      {!error && list?.length === 0 && <p class="muted pad vg-empty">{t('Noch keine Vorgänge. Sobald Claude im Agenten-Cockpit oder am PC arbeitet, steht hier in Kurzform, was zuletzt geschah. Ein Klick öffnet den ganzen Verlauf.')}</p>}
      {list && list.length > 0 && (
        <ul class="vg-list" aria-label={t('Letzte Vorgänge')}>
          {list.map((v) => (
            <li key={v.id}>
              <button class={`list-row vg-item ${current === v.id ? 'cur' : ''}`} data-vorgang={v.id} aria-current={current === v.id ? 'page' : undefined} title={v.titel} onClick={() => onOpen(v)}>
                <span class="vg-top">
                  <span class={`vg-src ${v.quelle}`}>{quelleLabel(v.quelle)}</span>
                  <span class="vg-time">{shortTime(v.start)}</span>
                  {v.laeuft && <span class="vg-run" title={t('Dieser Vorgang läuft noch.')}>{t('läuft')}</span>}
                </span>
                <span class="vg-title">{v.titel || t('Ohne Titel')}</span>
                {v.befehle.slice(-2).map((b, i) => <span key={i} class="vg-cmd">› {shortCommand(b)}</span>)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The whole session to read, in a tab of the main area; reloads by itself while it runs. */
export function VorgangView({ id, onDeleted }: { id: string; onDeleted?(): void }) {
  const [v, setV] = useState<Vorgang | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, askEl] = useConfirm();
  const drop = async (): Promise<void> => {
    if (!(await ask({ text: ts('Diesen Vorgang endgültig löschen? Das lässt sich nicht rückgängig machen.'), okText: ts('Endgültig löschen'), danger: true }))) return;
    setBusy(true);
    void api('DELETE', `/v3/vorgaenge/${encodeURIComponent(id)}`).then(() => onDeleted?.()).catch(() => setError(t('Der Vorgang konnte nicht gelöscht werden.'))).finally(() => setBusy(false));
  };
  const load = (): void => {
    setBusy(true);
    void api<Vorgang>('GET', `/v3/vorgaenge/${encodeURIComponent(id)}`).then((r) => {
      setV({ ...r, befehle: Array.isArray(r.befehle) ? r.befehle : [], eintraege: Array.isArray(r.eintraege) ? r.eintraege : [] });
      setError('');
    }).catch((e: unknown) => setError(e instanceof ApiError && e.status === 404 ? t('Diesen Vorgang gibt es nicht (mehr).') : t('Der Vorgang konnte nicht geladen werden.'))).finally(() => setBusy(false));
  };
  usePoll(load, v?.laeuft ? RUNNING_EVERY_MS : 0, [id, v?.laeuft]);
  useEffect(() => onVorgaengeSignal(load), [id]);
  return (
    <article class="vorgang-view pad" aria-label={t('Vorgang')} aria-busy={busy}>
      <header class="vg-head">
        <h2>{v ? (v.titel || t('Ohne Titel')) : t('Vorgang')}</h2>
        <button data-vg-refresh onClick={load} disabled={busy}>{t('Aktualisieren')}</button>
        {v && <button data-vg-delete onClick={() => void drop()} disabled={busy}>{t('Diesen Vorgang löschen')}</button>}
      </header>
      {error && <p class="muted" role="status">{error}</p>}
      {v && (
        <p class="muted vg-meta">
          {quelleLabel(v.quelle)} · {t('Beginn')} {shortTime(v.start)}{v.ende ? ` · ${t('Ende')} ${shortTime(v.ende)}` : ''}
          {v.laeuft && <> · <span class="vg-run">{t('läuft, wird automatisch nachgeladen')}</span></>}
          {herkunftLabel(v) && <> · <small class="vg-herkunft" data-vg-herkunft={v.herkunft}>{herkunftLabel(v)}</small></>}
        </p>
      )}
      {v && v.eintraege.length === 0 && <p class="muted">{t('Noch keine Einträge in diesem Vorgang.')}</p>}
      {v && v.eintraege.length > 0 && (
        <ol class="vg-entries">
          {v.eintraege.map((e, i) => (
            <li key={i} class={`vg-e ${e.wer}`}>
              <span class="vg-who">{werLabel(e.wer, v.herkunft)} · {shortTime(e.zeit)}</span>
              {/* Plain text: Preact escapes it, nothing goes through innerHTML. */}
              <div class="vg-text">{e.text}</div>
            </li>
          ))}
        </ol>
      )}
      {askEl}
    </article>
  );
}

/** Share of the upper part (file tree) in the split left sidebar. */
export const DEFAULT_SPLIT = 0.6;
const MIN_SPLIT = 0.15;
const MAX_SPLIT = 0.85;
export const clampSplit = (x: number): number => Math.round(Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, x)) * 100) / 100;

/**
 * Two parts on top of each other with a line between them to move with the mouse (drag) or the keyboard (arrow keys,
 * Home, End). `split` is the share of the upper part.
 */
export function SplitPane({ top, bottom, split, onSplit }: { top: ComponentChildren; bottom: ComponentChildren; split: number; onSplit(x: number): void }) {
  const box = useRef<HTMLDivElement>(null);
  const share = clampSplit(split);
  const down = (e: PointerEvent): void => {
    const h = e.currentTarget as HTMLElement;
    const el = box.current;
    if (!el) return;
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent): void => {
      const r = el.getBoundingClientRect();
      if (r.height > 0) onSplit(clampSplit((m.clientY - r.top) / r.height));
    };
    const up = (): void => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  };
  const keys = (e: KeyboardEvent): void => {
    const step = e.shiftKey ? 0.1 : 0.05;
    const next = e.key === 'ArrowUp' ? share - step : e.key === 'ArrowDown' ? share + step : e.key === 'Home' ? MIN_SPLIT : e.key === 'End' ? MAX_SPLIT : null;
    if (next === null) return;
    e.preventDefault();
    onSplit(clampSplit(next));
  };
  // 8.0.0: without the Agenten-Cockpit module there are no Vorgänge; the tabs then take the whole height.
  if (bottom === null) return <div class="side-split" ref={box}><div class="side-split-top" style={{ flexBasis: '100%' }}>{top}</div></div>;
  return (
    <div class="side-split" ref={box}>
      <div class="side-split-top" style={{ flexBasis: `${share * 100}%` }}>{top}</div>
      <div class="side-split-bar" role="separator" tabIndex={0} aria-orientation="horizontal" aria-label={t('Höhe der Vorgänge ändern')}
        aria-valuemin={MIN_SPLIT * 100} aria-valuemax={MAX_SPLIT * 100} aria-valuenow={Math.round(share * 100)} onPointerDown={down} onKeyDown={keys} />
      <div class="side-split-bottom">{bottom}</div>
    </div>
  );
}
