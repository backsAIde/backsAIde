import { useEffect, useState } from 'preact/hooks';
import { shownTheme } from '../theme.js';
import { ExtViewFrame } from './components.js';
import { ExtHost } from './host.js';
import { t } from '../i18n.js';

/**
 * 7.1: one view of an extension alone in its own browser window (`./?fenster=<ext>/<view>&tresor=<vault>`), e.g. the
 * Agenten-Cockpit on a second screen. A query on the start page, not a path: the page loads its script and styles by
 * relative addresses (Pi test 21.11.2026: under /fenster/... the window stayed empty). Same browser session as the main window, its own extension host for the vault;
 * no editor here, so "active note" is empty and notes open in the main window.
 */

export interface SoloTarget {
  extId: string;
  view: string;
  vault: string | null;
}

/** The solo window a path names, or null. */
export function parseSolo(pathname: string, search: string): SoloTarget | null {
  if (!pathname.endsWith('/')) return null;
  const q = new URLSearchParams(search);
  const m = /^([a-z][a-z0-9-]{1,39})\/([a-z][a-z0-9-]{0,39})$/.exec(q.get('fenster') ?? '');
  if (!m) return null;
  const v = q.get('tresor');
  return { extId: m[1] as string, view: m[2] as string, vault: v && /^[0-9a-f]{16}$/.test(v) ? v : null };
}

export function SoloView({ vaultId, extId, view, say }: { vaultId: string; extId: string; view: string; say: (t: string) => void }) {
  const [host, setHost] = useState<ExtHost | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const h = new ExtHost({
      vaultId,
      say,
      openNote: () => say(t('Notizen öffnest du im Hauptfenster.')),
      active: () => null,
      applyChanges: () => false,
      reveal: () => undefined,
      theme: shownTheme,
    });
    setHost(h);
    void h.load().finally(() => setReady(true));
    return () => h.destroy();
  }, [vaultId]);
  const title = host?.views('tab').find((v) => v.extId === extId && v.id === view)?.title ?? t('Ansicht');
  useEffect(() => {
    document.title = `${title} – backsAIde`;
  }, [title]);
  return (
    <div class="solo">
      <header class="solo-top">
        <strong>{title}</strong>
        <span class="muted">{t('eigenes Fenster')}</span>
        <button type="button" onClick={() => window.close()}>{t('Fenster schließen')}</button>
      </header>
      <main id="main" class="solo-main">
        {!ready ? (
          <p class="muted" role="status">{t('Lade …')}</p>
        ) : host?.has(extId) ? (
          <ExtViewFrame host={host} extId={extId} view={view} title={title} />
        ) : (
          <p class="muted">{t('Diese Erweiterung ist in diesem Tresor nicht eingeschaltet.')}</p>
        )}
      </main>
    </div>
  );
}
