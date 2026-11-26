import { noteName, sanitizeCss } from '@backsaide/core';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { ApiError, api } from '../api.js';
import { copyText, Dialog, when, type Say } from '../common.js';
import { t } from '../i18n.js';
import type { VersionInfo } from './source.js';
import type { Workspace } from './state.js';
import { diffLines } from './tools65.js';
import type { Homepage, Snippet } from './workstate.js';
import { DEFAULT_PDF_EXPORT, type PdfExportOptions } from './print.js';

/** Dialogs of 6.5: file recovery, workspaces, homepage, CSS snippets, Tag Wrangler, PDF export, ribbon. */

/**
 * File recovery (Obsidian's core plugin) on top of the versions the server keeps (up to 50 per note): pick a note,
 * see its versions, the text of one or its changes against now, copy it or restore it.
 */
export function RecoveryDialog({ ws, start, canWrite, say, onClose }: { ws: Workspace; start: string | null; canWrite: boolean; say: Say; onClose(): void }) {
  const [path, setPath] = useState<string | null>(start);
  const [q, setQ] = useState('');
  const [list, setList] = useState<VersionInfo[] | null>(null);
  const [shown, setShown] = useState<{ rev: number; text: string } | null>(null);
  const [changes, setChanges] = useState(true);
  const note = path ? ws.notes.get(path) : undefined;
  useEffect(() => {
    setList(null);
    setShown(null);
    if (note) void ws.source.versions(note).then(setList).catch(() => setList([]));
  }, [path]);
  const matches = useMemo(() => [...ws.notes.keys()].filter((p) => p.toLowerCase().includes(q.toLowerCase())).sort().slice(0, 30), [q, ws.notes.size]);
  const diff = shown && note && changes ? diffLines(shown.text, note.content) : null;
  return (
    <Dialog label={t('Dateiwiederherstellung')} onClose={onClose} wide>
      <h2>{t('Dateiwiederherstellung')}</h2>
      {!note && (
        <>
          <input type="search" data-autofocus value={q} placeholder={t('Notiz suchen …')} aria-label={t('Notiz suchen')} onInput={(e) => setQ(e.currentTarget.value)} />
          <ul class="plain list">{matches.map((p) => <li key={p}><button class="link" onClick={() => setPath(p)}>{noteName(p)} <small class="muted">{p}</small></button></li>)}</ul>
        </>
      )}
      {note && (
        <>
          <p class="row"><strong>{noteName(note.path)}</strong><button class="small" onClick={() => setPath(null)}>{t('Andere Notiz')}</button></p>
          {list === null && <p class="muted">{t('Lade …')}</p>}
          {list?.length === 0 && <p class="muted">{t('Noch keine früheren Versionen.')}</p>}
          <div class="recovery">
            <ul class="plain list versions-list">
              {list?.map((v) => (
                <li key={v.rev}><button class={`link ${shown?.rev === v.rev ? 'on' : ''}`} onClick={() => void ws.source.version(note, v.rev).then((text) => setShown(text === null ? null : { rev: v.rev, text }))}>{when(v.updatedAt)}</button></li>
              ))}
            </ul>
            {shown && (
              <div class="recovery-shown">
                <div class="row">
                  <label class="check"><input type="checkbox" checked={changes} onChange={(e) => setChanges(e.currentTarget.checked)} /> {t('Änderungen zeigen')}</label>
                  <button onClick={() => void copyText(shown.text).then((ok) => say(ok ? t('Text kopiert.') : t('Kopieren nicht möglich.')))}>{t('Kopieren')}</button>
                  {canWrite && note.write && <button class="primary" onClick={() => void ws.source.restore(note.path, shown.rev).then(() => { say(t('Version wiederhergestellt.')); void ws.refresh(); onClose(); }).catch(() => say(t('Wiederherstellen nicht möglich.')))}>{t('Wiederherstellen')}</button>}
                </div>
                {diff
                  ? <pre class="card diff" aria-label={t('Änderungen von dieser Version bis jetzt')}>{diff.map((d, i) => <div key={i} class={`d-${d.kind}`}>{d.kind === 'add' ? '+ ' : d.kind === 'del' ? '− ' : '  '}{d.text}</div>)}</pre>
                  : <pre class="card version-text">{shown.text}</pre>}
              </div>
            )}
          </div>
        </>
      )}
      <div class="row end"><button onClick={onClose}>{t('Schließen')}</button></div>
    </Dialog>
  );
}

export function WorkspacesDialog({ names, onSave, onLoad, onDelete, onClose }: { names: string[]; onSave(name: string): void; onLoad(name: string): void; onDelete(name: string): void; onClose(): void }) {
  const [name, setName] = useState('');
  return (
    <Dialog label={t('Arbeitsbereiche verwalten')} onClose={onClose}>
      <h2>{t('Arbeitsbereiche')}</h2>
      <p class="muted tiny">{t('Ein Arbeitsbereich merkt sich die offenen Tabs, Teilungen und Seitenleisten. Gespeichert auf dem Server.')}</p>
      <form class="row" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onSave(name.trim()); setName(''); } }}>
        <input data-autofocus value={name} placeholder={t('Name')} aria-label={t('Name des Arbeitsbereichs')} maxLength={100} onInput={(e) => setName(e.currentTarget.value)} />
        <button class="primary" type="submit" disabled={!name.trim()}>{t('Speichern')}</button>
      </form>
      <ul class="plain list">
        {names.map((n) => (
          <li class="row" key={n}><button class="link" onClick={() => onLoad(n)}>{n}</button><button class="icon small" aria-label={t('Arbeitsbereich „{n}“ löschen', { n })} onClick={() => onDelete(n)}>×</button></li>
        ))}
        {names.length === 0 && <li class="muted">{t('Noch keine gespeichert.')}</li>}
      </ul>
      <div class="row end"><button onClick={onClose}>{t('Schließen')}</button></div>
    </Dialog>
  );
}

export function HomepageDialog({ ws, home, workspaces, onChange, onClose }: { ws: Workspace; home: Homepage | null; workspaces: string[]; onChange(h: Homepage | null): void; onClose(): void }) {
  const [kind, setKind] = useState<Homepage['kind'] | 'none'>(home?.kind ?? 'none');
  const [note, setNote] = useState(home?.kind === 'note' ? home.note : (ws.current ?? ''));
  const [ws2, setWs2] = useState(home?.kind === 'workspace' ? home.name : (workspaces[0] ?? ''));
  const [keep, setKeep] = useState<Homepage['keep']>(home?.keep ?? 'replace');
  const save = (): void => {
    if (kind === 'none') onChange(null);
    else if (kind === 'note') onChange(ws.notes.has(note) ? { kind, note, keep } : null);
    else if (kind === 'workspace') onChange(ws2 ? { kind, name: ws2, keep } : null);
    else onChange({ kind, keep });
    onClose();
  };
  return (
    <Dialog label={t('Startseite')} onClose={onClose}>
      <h2>{t('Startseite')}</h2>
      <p class="muted tiny">{t('Was beim Öffnen des Tresors erscheint (wie das Plugin Homepage).')}</p>
      <label>{t('Art')} <select value={kind} onChange={(e) => setKind(e.currentTarget.value as Homepage['kind'] | 'none')}>
        <option value="none">{t('Keine')}</option>
        <option value="note">{t('Notiz')}</option>
        <option value="graph">{t('Graph')}</option>
        <option value="random">{t('Zufällige Notiz')}</option>
        <option value="workspace">{t('Arbeitsbereich')}</option>
      </select></label>
      {kind === 'note' && <label>{t('Notiz')} <select value={note} onChange={(e) => setNote(e.currentTarget.value)}>{[...ws.notes.keys()].sort().slice(0, 2000).map((p) => <option key={p} value={p}>{p}</option>)}</select></label>}
      {kind === 'workspace' && <label>{t('Arbeitsbereich')} <select value={ws2} onChange={(e) => setWs2(e.currentTarget.value)}>{workspaces.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>}
      {kind !== 'none' && kind !== 'workspace' && (
        <label>{t('Offene Tabs')} <select value={keep} onChange={(e) => setKeep(e.currentTarget.value as Homepage['keep'])}>
          <option value="replace">{t('Letzte Notiz ersetzen')}</option>
          <option value="keep">{t('Behalten, Startseite dazu')}</option>
          <option value="close">{t('Alle schließen')}</option>
        </select></label>
      )}
      <div class="row end"><button onClick={onClose}>{t('Abbrechen')}</button><button class="primary" onClick={save}>{t('Speichern')}</button></div>
    </Dialog>
  );
}

/**
 * CSS snippets (Obsidian: Settings, Appearance, CSS snippets): own CSS per vault, each can be switched on and off.
 * Only CSS: the server and the page remove everything that would load something from another address or run script;
 * what was removed is shown. Kept on the server per person and vault.
 */
export function SnippetsDialog({ list, onChange, onClose }: { list: Snippet[]; onChange(l: Snippet[]): void; onClose(): void }) {
  const [edit, setEdit] = useState<{ i: number; name: string; css: string } | null>(null);
  const check = edit ? sanitizeCss(edit.css) : null;
  const upload = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    setEdit({ i: -1, name: f.name.replace(/\.css$/i, '').slice(0, 80), css: (await f.text()).slice(0, 64 * 1024) });
  };
  return (
    <Dialog label={t('CSS-Snippets')} onClose={onClose} wide>
      <h2>{t('CSS-Snippets')}</h2>
      <p class="muted tiny">{t('Eigene Gestaltung mit CSS, zum Beispiel für Klassen aus der Eigenschaft cssclasses. Nur CSS: Adressen anderer Server, @import und Skript werden entfernt.')}</p>
      {!edit && (
        <>
          <ul class="plain list">
            {list.map((s, i) => (
              <li class="row" key={s.name}>
                <label class="check"><input type="checkbox" checked={s.on} onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, on: e.currentTarget.checked } : x)))} /> {s.name}</label>
                <button class="small" onClick={() => setEdit({ i, name: s.name, css: s.css })}>{t('Bearbeiten')}</button>
                <button class="icon small" aria-label={t('Snippet „{n}“ löschen', { n: s.name })} onClick={() => onChange(list.filter((_, j) => j !== i))}>×</button>
              </li>
            ))}
            {list.length === 0 && <li class="muted">{t('Noch keine Snippets.')}</li>}
          </ul>
          <div class="row">
            <button class="primary" onClick={() => setEdit({ i: -1, name: '', css: '' })}>{t('Neues Snippet')}</button>
            <label class="btn">{t('CSS-Datei laden')}<input type="file" accept=".css,text/css" hidden onChange={(e) => void upload(e.currentTarget.files?.[0])} /></label>
          </div>
        </>
      )}
      {edit && (
        <>
          <input data-autofocus value={edit.name} placeholder={t('Name')} aria-label={t('Name des Snippets')} maxLength={80} onInput={(e) => setEdit({ ...edit, name: e.currentTarget.value })} />
          <textarea class="code" rows={14} value={edit.css} aria-label={t('CSS')} spellcheck={false} onInput={(e) => setEdit({ ...edit, css: e.currentTarget.value })} />
          {check && check.removed.length > 0 && <p class="warn tiny" role="status">{t('Wird entfernt: {list}', { list: check.removed.slice(0, 6).join(' · ') })}</p>}
          <div class="row end">
            <button onClick={() => setEdit(null)}>{t('Abbrechen')}</button>
            <button class="primary" disabled={!edit.name.trim()} onClick={() => {
              const s: Snippet = { name: edit.name.trim(), css: sanitizeCss(edit.css).css, on: edit.i >= 0 ? (list[edit.i]?.on ?? true) : true };
              onChange(edit.i >= 0 ? list.map((x, j) => (j === edit.i ? s : x)) : [...list.filter((x) => x.name !== s.name), s]);
              setEdit(null);
            }}>{t('Speichern')}</button>
          </div>
        </>
      )}
      {!edit && <div class="row end"><button onClick={onClose}>{t('Schließen')}</button></div>}
    </Dialog>
  );
}

/**
 * Tag Wrangler: rename (or merge) a tag in all notes, nested tags included. The server changes only notes the person
 * may write and says how many it left out; notes the person cannot see are neither changed nor counted.
 */
export function TagRenameDialog({ ws, tag, say, onClose }: { ws: Workspace; tag: string; say: Say; onClose(): void }) {
  const [to, setTo] = useState(tag);
  const [plan, setPlan] = useState<{ notes: number; updated: number; skipped: number; merge: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/v3/vaults/${ws.source.vault.id}/tags/rename`;
  const ask = async (): Promise<void> => {
    setBusy(true);
    try {
      setPlan(await api<{ notes: number; updated: number; skipped: number; merge: boolean }>('POST', url, { from: tag, to: to.trim(), dry: true }));
    } catch (e) {
      say(e instanceof ApiError && e.code === 'bad_tag' ? t('Dieser Tag-Name geht nicht (Buchstaben, Ziffern, _ - /, nicht nur Ziffern).') : t('Das ging nicht.'));
    } finally {
      setBusy(false);
    }
  };
  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await api<{ updated: number; skipped: number }>('POST', url, { from: tag, to: to.trim() });
      await ws.refresh();
      say(r.skipped ? t('#{a} heißt jetzt #{b}: {n} Notizen geändert, {s} ohne Schreibrecht nicht geändert.', { a: tag, b: to.trim(), n: r.updated, s: r.skipped }) : t('#{a} heißt jetzt #{b}: {n} Notizen geändert.', { a: tag, b: to.trim(), n: r.updated }));
      onClose();
    } catch {
      say(t('Umbenennen nicht möglich.'));
      setBusy(false);
    }
  };
  return (
    <Dialog label={t('Tag umbenennen')} onClose={onClose}>
      <h2>{t('Tag #{tag} umbenennen', { tag })}</h2>
      <p class="muted tiny">{t('Auch alle Unter-Tags (#{tag}/…) werden umbenannt. Gibt es den neuen Namen schon, werden beide zusammengeführt.', { tag })}</p>
      <input data-autofocus value={to} aria-label={t('Neuer Name')} onInput={(e) => { setTo(e.currentTarget.value); setPlan(null); }} />
      {plan && (
        <p role="status">
          {t('{n} Notizen betroffen, {u} werden geändert.', { n: plan.notes, u: plan.updated })}
          {plan.skipped > 0 && ` ${t('{s} kannst du nur lesen, sie bleiben unverändert.', { s: plan.skipped })}`}
          {plan.merge && <strong> {t('#{b} gibt es schon: Die Tags werden zusammengeführt. Das lässt sich nicht rückgängig machen (nur über die Versionen der Notizen).', { b: to.trim() })}</strong>}
        </p>
      )}
      <div class="row end">
        <button onClick={onClose}>{t('Abbrechen')}</button>
        {!plan ? <button class="primary" disabled={busy || !to.trim() || to.trim().replace(/^#/, '') === tag} onClick={() => void ask()}>{t('Weiter')}</button> : <button class="primary danger-if" disabled={busy || plan.updated === 0} onClick={() => void run()}>{plan.merge ? t('Zusammenführen') : t('Umbenennen')}</button>}
      </div>
    </Dialog>
  );
}

export function PdfExportDialog({ onExport, onClose }: { onExport(o: PdfExportOptions): void; onClose(): void }) {
  const [o, setO] = useState<PdfExportOptions>(DEFAULT_PDF_EXPORT);
  return (
    <Dialog label={t('Als PDF exportieren')} onClose={onClose}>
      <h2>{t('Als PDF exportieren')}</h2>
      <label class="check"><input type="checkbox" checked={o.title} onChange={(e) => setO({ ...o, title: e.currentTarget.checked })} /> {t('Dateiname als Titel')}</label>
      <label>{t('Seitengröße')} <select value={o.size} onChange={(e) => setO({ ...o, size: e.currentTarget.value as PdfExportOptions['size'] })}>{(['A3', 'A4', 'A5', 'Legal', 'Letter', 'Tabloid'] as const).map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
      <label class="check"><input type="checkbox" checked={o.landscape} onChange={(e) => setO({ ...o, landscape: e.currentTarget.checked })} /> {t('Querformat')}</label>
      <label>{t('Ränder')} <select value={o.margin} onChange={(e) => setO({ ...o, margin: e.currentTarget.value as PdfExportOptions['margin'] })}><option value="default">{t('Normal')}</option><option value="minimal">{t('Schmal')}</option><option value="none">{t('Keine')}</option></select></label>
      <label>{t('Verkleinern (%)')} <input type="number" min={10} max={200} value={o.scale} onChange={(e) => setO({ ...o, scale: Number(e.currentTarget.value) || 100 })} /></label>
      <p class="muted tiny">{t('Danach öffnet sich der Druckdialog: Dort „Als PDF speichern“ wählen.')}</p>
      <div class="row end"><button onClick={onClose}>{t('Abbrechen')}</button><button class="primary" onClick={() => onExport(o)}>{t('Exportieren')}</button></div>
    </Dialog>
  );
}

export function RibbonDialog({ items, hidden, show, onChange, onClose }: { items: { id: string; label: string }[]; hidden: string[]; show: boolean; onChange(hidden: string[], show: boolean): void; onClose(): void }) {
  return (
    <Dialog label={t('Werkzeugleiste anpassen')} onClose={onClose}>
      <h2>{t('Werkzeugleiste')}</h2>
      <label class="check"><input type="checkbox" checked={show} onChange={(e) => onChange(hidden, e.currentTarget.checked)} /> {t('Werkzeugleiste zeigen')}</label>
      <ul class="plain list">
        {items.map((it) => (
          <li key={it.id}><label class="check"><input type="checkbox" checked={!hidden.includes(it.id)} onChange={(e) => onChange(e.currentTarget.checked ? hidden.filter((h) => h !== it.id) : [...hidden, it.id], show)} /> {it.label}</label></li>
        ))}
      </ul>
      <div class="row end"><button onClick={onClose}>{t('Schließen')}</button></div>
    </Dialog>
  );
}
