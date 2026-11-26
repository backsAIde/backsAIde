import { useMemo, useState } from 'preact/hooks';
import { Dialog } from '../common.js';
import { t } from '../i18n.js';
import type { AlignKind } from './geometry.js';
import { PRESETS } from './geometry.js';

/** Buttons and small dialogs of the Pinnwand (6.8). Every text through `t()`. */

export interface BoardSettings {
  snapGrid: boolean;
  snapObjects: boolean;
  readOnly: boolean;
}

export type ExportFormat = 'png' | 'svg' | 'pdf' | 'canvas' | 'markdown';

export function ZoomControls({ zoom, canUndo, canRedo, settings, onZoom, onFit, onReset, onUndo, onRedo, onSettings, onExport, editable }: {
  zoom: number; canUndo: boolean; canRedo: boolean; settings: BoardSettings; editable: boolean;
  onZoom(f: number): void; onFit(): void; onReset(): void; onUndo(): void; onRedo(): void; onSettings(s: BoardSettings): void; onExport(f: ExportFormat): void;
}) {
  const [open, setOpen] = useState<'settings' | 'export' | null>(null);
  return (
    <div class="pw-controls" role="toolbar" aria-label={t('Ansicht der Pinnwand')}>
      <button type="button" title={t('Vergrößern')} aria-label={t('Vergrößern')} onClick={() => onZoom(1.25)}>+</button>
      <button type="button" title={t('Verkleinern')} aria-label={t('Verkleinern')} onClick={() => onZoom(0.8)}>−</button>
      <button type="button" title={t('Alles zeigen')} aria-label={t('Alles zeigen')} onClick={onFit}>⤢</button>
      <button type="button" title={t('Zoom zurücksetzen')} aria-label={t('Zoom zurücksetzen')} onClick={onReset} data-zoom={Math.round(zoom * 100)}>{Math.round(zoom * 100)}%</button>
      {editable && <button type="button" title={t('Rückgängig')} aria-label={t('Rückgängig')} disabled={!canUndo} onClick={onUndo}>↶</button>}
      {editable && <button type="button" title={t('Wiederholen')} aria-label={t('Wiederholen')} disabled={!canRedo} onClick={onRedo}>↷</button>}
      <button type="button" title={t('Einstellungen der Pinnwand')} aria-label={t('Einstellungen der Pinnwand')} aria-expanded={open === 'settings'} onClick={() => setOpen(open === 'settings' ? null : 'settings')}>⚙</button>
      <button type="button" title={t('Exportieren')} aria-label={t('Exportieren')} aria-expanded={open === 'export'} data-export-menu onClick={() => setOpen(open === 'export' ? null : 'export')}>⇩</button>
      {open === 'settings' && (
        <div class="pw-menu" role="group" aria-label={t('Einstellungen der Pinnwand')}>
          <label><input type="checkbox" checked={settings.snapGrid} onChange={(e) => onSettings({ ...settings, snapGrid: e.currentTarget.checked })} /> {t('Am Raster einrasten')}</label>
          <label><input type="checkbox" checked={settings.snapObjects} onChange={(e) => onSettings({ ...settings, snapObjects: e.currentTarget.checked })} /> {t('An Karten einrasten')}</label>
          <label><input type="checkbox" checked={settings.readOnly} onChange={(e) => onSettings({ ...settings, readOnly: e.currentTarget.checked })} /> {t('Nur lesen')}</label>
        </div>
      )}
      {open === 'export' && (
        <div class="pw-menu" role="menu" aria-label={t('Exportieren')}>
          {([['png', t('Bild (PNG)')], ['svg', t('Vektorbild (SVG)')], ['pdf', t('PDF')], ['canvas', t('Obsidian-Canvas (.canvas)')], ['markdown', t('Markdown-Gliederung')]] as [ExportFormat, string][]).map(([f, label]) => (
            <button key={f} type="button" role="menuitem" data-export={f} onClick={() => { setOpen(null); onExport(f); }}>{label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export type AddKind = 'text' | 'note' | 'media' | 'link' | 'folder' | 'group';

export function AddBar({ onAdd }: { onAdd(k: AddKind): void }) {
  const items: [AddKind, string, string][] = [
    ['text', '▭', t('Textkarte')], ['note', '📄', t('Notiz')], ['media', '🖼', t('Medien')], ['link', '🌐', t('Webseite')], ['folder', '📁', t('Ordner')], ['group', '⬚', t('Gruppe')],
  ];
  return (
    <div class="pw-addbar" role="toolbar" aria-label={t('Karte hinzufügen')}>
      {items.map(([k, icon, label]) => <button key={k} type="button" data-add={k} title={label} aria-label={label} onClick={() => onAdd(k)}><span aria-hidden="true">{icon}</span><span class="pw-add-label">{label}</span></button>)}
    </div>
  );
}

const COLORS: (string | null)[] = [null, '1', '2', '3', '4', '5', '6'];

export function SelectionBar({ count, group, edge, onColor, onRemove, onAlign, onGroup, onEdit, onBackground, onLabel, onDirection }: {
  count: number; group: boolean; edge: boolean;
  onColor(c: string | null): void; onRemove(): void; onAlign(k: AlignKind): void; onGroup(): void; onEdit(): void; onBackground(): void; onLabel(): void; onDirection(d: 'none' | 'one' | 'both'): void;
}) {
  const [open, setOpen] = useState<'color' | 'align' | 'dir' | null>(null);
  const align: [AlignKind, string][] = [
    ['left', t('Links ausrichten')], ['center', t('Mittig ausrichten')], ['right', t('Rechts ausrichten')], ['top', t('Oben ausrichten')], ['middle', t('In der Mitte ausrichten')], ['bottom', t('Unten ausrichten')],
    ['hspace', t('Waagerecht verteilen')], ['vspace', t('Senkrecht verteilen')], ['row', t('In einer Reihe anordnen')], ['column', t('In einer Spalte anordnen')],
  ];
  return (
    <div class="pw-selbar" role="toolbar" aria-label={t('Auswahl')}>
      <button type="button" title={t('Farbe')} aria-label={t('Farbe')} data-sel="color" onClick={() => setOpen(open === 'color' ? null : 'color')}>🎨</button>
      {!edge && count >= 2 && <button type="button" title={t('Ausrichten')} aria-label={t('Ausrichten')} data-sel="align" onClick={() => setOpen(open === 'align' ? null : 'align')}>⫴</button>}
      {!edge && count >= 1 && <button type="button" title={t('Gruppieren')} aria-label={t('Gruppieren')} data-sel="group" onClick={onGroup}>⬚</button>}
      {!edge && count === 1 && !group && <button type="button" title={t('Bearbeiten')} aria-label={t('Bearbeiten')} data-sel="edit" onClick={onEdit}>✎</button>}
      {!edge && count === 1 && group && <button type="button" title={t('Hintergrund')} aria-label={t('Hintergrund')} data-sel="background" onClick={onBackground}>🖼</button>}
      {!edge && count === 1 && group && <button type="button" title={t('Gruppe umbenennen')} aria-label={t('Gruppe umbenennen')} data-sel="rename" onClick={onEdit}>✎</button>}
      {edge && <button type="button" title={t('Beschriftung')} aria-label={t('Beschriftung')} data-sel="label" onClick={onLabel}>✎</button>}
      {edge && <button type="button" title={t('Richtung')} aria-label={t('Richtung')} data-sel="direction" onClick={() => setOpen(open === 'dir' ? null : 'dir')}>⇄</button>}
      <button type="button" class="danger" title={t('Entfernen')} aria-label={t('Entfernen')} data-sel="remove" onClick={onRemove}>🗑</button>
      {open === 'color' && (
        <div class="pw-menu pw-colors" role="menu" aria-label={t('Farbe')}>
          {COLORS.map((c) => <button key={c ?? 'none'} type="button" role="menuitem" data-color={c ?? 'none'} title={c ? t('Farbe {n}', { n: c }) : t('Keine Farbe')} style={c ? { background: PRESETS[c] } : {}} onClick={() => { setOpen(null); onColor(c); }}>{c ? '' : '∅'}</button>)}
        </div>
      )}
      {open === 'align' && (
        <div class="pw-menu" role="menu" aria-label={t('Ausrichten')}>
          {align.map(([k, label]) => <button key={k} type="button" role="menuitem" data-align={k} onClick={() => { setOpen(null); onAlign(k); }}>{label}</button>)}
        </div>
      )}
      {open === 'dir' && (
        <div class="pw-menu" role="menu" aria-label={t('Richtung')}>
          <button type="button" role="menuitem" data-dir="none" onClick={() => { setOpen(null); onDirection('none'); }}>{t('Ohne Richtung')}</button>
          <button type="button" role="menuitem" data-dir="one" onClick={() => { setOpen(null); onDirection('one'); }}>{t('In eine Richtung')}</button>
          <button type="button" role="menuitem" data-dir="both" onClick={() => { setOpen(null); onDirection('both'); }}>{t('In beide Richtungen')}</button>
        </div>
      )}
    </div>
  );
}

/** Picks one entry of a list (notes, media, folders), filtered by typing. */
export function Picker({ label, items, onPick, onClose }: { label: string; items: string[]; onPick(v: string): void; onClose(): void }) {
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const low = q.toLowerCase();
    return items.filter((x) => x.toLowerCase().includes(low)).slice(0, 200);
  }, [q, items]);
  return (
    <Dialog label={label} onClose={onClose}>
      <label for="pw-pick"><strong>{label}</strong></label>
      <input id="pw-pick" type="search" data-autofocus value={q} onInput={(e) => setQ(e.currentTarget.value)} autocomplete="off" />
      <ul class="pw-pick-list">
        {shown.map((x) => <li key={x}><button type="button" data-pick={x} onClick={() => onPick(x)}>{x}</button></li>)}
        {shown.length === 0 && <li class="muted">{t('Nichts gefunden.')}</li>}
      </ul>
    </Dialog>
  );
}
