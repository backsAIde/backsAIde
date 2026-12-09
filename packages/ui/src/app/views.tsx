import { useEffect, useMemo, useState } from 'preact/hooks';
import { nativeBridge } from '../api.js';
import { buildOverview } from '../overview.js';
import { t } from '../i18n.js';

/** Phone only: shows whether the background sync is online and how many notes still wait to be sent. */
export function SyncStatus() {
  const [text, setText] = useState('');
  useEffect(() => {
    const nb = nativeBridge();
    if (!nb) return;
    const tick = (): void => {
      void nb.status().then((s) => {
        if (!s.configured) setText('');
        else if (s.error === 'auth' || s.revoked) setText(` · ${t('Zugang gesperrt, Abgleich angehalten')}`);
        else setText(` · ${s.online ? t('Verbunden') : t('Offline')}${s.pending ? `, ${s.pending === 1 ? t('{n} Notiz wartet auf das Senden', { n: s.pending }) : t('{n} Notizen warten auf das Senden', { n: s.pending })}` : ''}`);
      });
    };
    tick();
    const timer = window.setInterval(tick, 5000);
    return () => window.clearInterval(timer);
  }, []);
  return <span class="sync" role="status">{text}</span>;
}

/**
 * 9.0.0 (app audit P1.2): the app has no footer; the state of the background sync is a dot in the top bar, its words
 * in the tooltip and for screen readers (green connected, grey offline, red when the key was refused).
 */
export function SyncDot() {
  const [s, setS] = useState<{ cls: string; text: string } | null>(null);
  useEffect(() => {
    const nb = nativeBridge();
    if (!nb) return;
    const tick = (): void => {
      void nb.status().then((x) => {
        // 9.1.0 (owner's wish 08.12.): the lines above and below the bars at the bottom show the sync in colour, green when
        // everything is on the server, red when not (offline, notes waiting to be sent, key refused).
        const root = document.documentElement;
        if (!x.configured) delete root.dataset.sync;
        else root.dataset.sync = x.online && !x.pending && !x.revoked && x.error !== 'auth' ? 'ok' : 'no';
        if (!x.configured) return setS(null);
        if (x.error === 'auth' || x.revoked) return setS({ cls: 'bad', text: t('Zugang gesperrt, Abgleich angehalten') });
        const waiting = x.pending ? `, ${x.pending === 1 ? t('{n} Notiz wartet auf das Senden', { n: x.pending }) : t('{n} Notizen warten auf das Senden', { n: x.pending })}` : '';
        setS({ cls: x.online ? 'on' : 'off', text: `${x.online ? t('Verbunden') : t('Offline')}${waiting}` });
      });
    };
    tick();
    const timer = window.setInterval(tick, 5000);
    return () => { window.clearInterval(timer); delete document.documentElement.dataset.sync; };
  }, []);
  // 9.1.0 (owner's wish 08.12.): no dot any more, the coloured lines show the sync; its words stay for screen readers.
  if (!s) return null;
  return <span class="sr-only" role="status">{s.text}</span>;
}

export function Overview({ notes }: { notes: { path: string; content: string }[] }) {
  const o = useMemo(() => buildOverview(notes), [notes]);
  const [pick, setPick] = useState<string | null>(null);
  const label = (n: string) => (n === '' ? t('Ohne Ordner') : n);
  if (o.total === 0) return <div class="welcome"><h2>{t('Übersicht')}</h2><p class="muted">{t('Noch keine Notizen.')}</p></div>;
  const W = 640;
  const H = 440;
  const max = Math.max(...o.folders.map((f) => f.notes));
  const maxLink = Math.max(1, ...o.links.map((l) => l.count));
  const pos = new Map<string, { x: number; y: number; r: number; hue: number }>();
  o.folders.forEach((f, i) => {
    const angle = (2 * Math.PI * i) / o.folders.length - Math.PI / 2;
    const ring = o.folders.length === 1 ? 0 : 1;
    pos.set(f.name, { x: W / 2 + ring * 230 * Math.cos(angle), y: H / 2 + ring * 150 * Math.sin(angle), r: 16 + 30 * Math.sqrt(f.notes / max), hue: [212, 172, 152, 262, 192, 236][i % 6] ?? 212 });
  });
  const linkedTo = (n: string) => o.links.filter((l) => l.a === n || l.b === n);
  const toggle = (n: string): void => setPick(pick === n ? null : n);
  return (
    <div class="overview">
      <h2>{t('Übersicht')}</h2>
      <p class="muted">{o.total === 1 ? t('{n} Notiz', { n: o.total }) : t('{n} Notizen', { n: o.total })} {o.folders.length === 1 ? t('in {n} Ordner.', { n: o.folders.length }) : t('in {n} Ordnern.', { n: o.folders.length })} {t('Die Größe zeigt, wie viele Notizen im Ordner liegen. Linien zeigen Verknüpfungen mit [[ ]] zwischen Ordnern. Es werden keine Titel oder Inhalte gezeigt.')}</p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('Ordner und ihre Verknüpfungen')}>
        {o.links.map((l) => {
          const a = pos.get(l.a);
          const b = pos.get(l.b);
          if (!a || !b) return null;
          const on = pick === null || pick === l.a || pick === l.b;
          return <line key={`${l.a}|${l.b}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--accent)" stroke-width={1 + (5 * l.count) / maxLink} opacity={on ? 0.7 : 0.12} />;
        })}
        {o.folders.map((f) => {
          const p = pos.get(f.name);
          if (!p) return null;
          return (
            <g key={f.name} class="node" onClick={() => toggle(f.name)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(f.name); } }}>
              <circle cx={p.x} cy={p.y} r={p.r} fill={`hsl(${p.hue} 50% 42%)`} stroke={pick === f.name ? 'var(--text)' : 'var(--bg)'} stroke-width="3" />
              <text x={p.x} y={p.y + 5} text-anchor="middle" class="count">{f.notes}</text>
              <text x={p.x} y={p.y + p.r + 16} text-anchor="middle" class="name">{label(f.name)}</text>
            </g>
          );
        })}
      </svg>
      <div class="panel">
        {o.folders.map((f) => (
          <div class="row" key={f.name}>
            <span><strong>{label(f.name)}</strong> · {f.notes === 1 ? t('{n} Notiz', { n: f.notes }) : t('{n} Notizen', { n: f.notes })}{f.inner ? `, ${t('{n} Verknüpfungen innen', { n: f.inner })}` : ''}</span>
            <span class="muted tiny">{linkedTo(f.name).map((l) => `${label(l.a === f.name ? l.b : l.a)} (${l.count})`).join(', ') || t('keine Verknüpfung zu anderen Ordnern')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
