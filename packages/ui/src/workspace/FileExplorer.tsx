import { noteName } from '@backsaide/core';
import { useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { buildRows, dirOf } from '../tree.js';
import { useWorkspace, type Workspace } from './state.js';

/** 7.4.5: from this many notes on, folders start closed. */
const BIG_VAULT = 500;
/** 7.4.5: rows shown at a time; more with the button below the tree. */
const ROW_STEP = 1000;

/**
 * File explorer: folders and notes as a tree, keyboard (arrows, Enter, F2) and mouse, drag and drop onto a folder to move
 * a note (the server updates the links), right-hand buttons for a new note or folder in the chosen place.
 */
export function FileExplorer({ ws, canWrite, onNewNote, onNewFolder, onMove, onRename, onRenameFolder, onExport }: {
  ws: Workspace;
  canWrite: boolean;
  onNewNote(folder: string): void;
  onNewFolder(folder: string): void;
  onMove(path: string, folder: string): void;
  onRename(path: string): void;
  /** 8.2: F2 on a folder renames or moves the whole folder (one call, its rules go with it). */
  onRenameFolder?: ((path: string) => void) | undefined;
  /** 6.8: export a folder ('' = the whole vault): the button in the head and the context menu of a folder. */
  onExport?(folder: string): void;
}) {
  useWorkspace(ws);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(ROW_STEP);
  const [focus, setFocus] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const all = buildRows([...ws.notes.values()].map((n) => ({ path: n.path, title: noteName(n.path) })), [...ws.folders], 'all');
  const current = ws.current;
  // Folders are open unless the person closed them; rows of a closed folder are left out. 7.4.5: in a large vault
  // (10,000 notes gave 40,000 elements on the page, slow for screen readers and every page change) folders start closed
  // and open when the person opens them or when they hold the open note.
  const big = ws.notes.size > BIG_VAULT;
  const isOpen = (p: string): boolean => !closed.has(p) && (!big || opened.has(p) || (current !== null && current.startsWith(`${p}/`)));
  const rows = all.filter((r) => {
    for (let i = r.path.indexOf('/'); i > 0; i = r.path.indexOf('/', i + 1)) if (!isOpen(r.path.slice(0, i))) return false;
    return true;
  });
  // At most ROW_STEP more rows at a time; a button below shows the next ones.
  const shown = rows.length > limit ? rows.slice(0, limit) : rows;
  const toggle = (p: string): void => {
    const c = new Set(closed);
    const o = new Set(opened);
    if (isOpen(p)) { c.add(p); o.delete(p); } else { c.delete(p); o.add(p); }
    setClosed(c);
    setOpened(o);
  };
  const folderOf = (): string => {
    const f = rows.find((r) => r.path === focus);
    return f ? (f.kind === 'folder' ? f.path : dirOf(f.path)) : current ? dirOf(current) : '';
  };
  const keys = (e: KeyboardEvent): void => {
    const i = shown.findIndex((r) => r.path === focus);
    const row = shown[i];
    const go = (j: number): void => {
      const r = shown[Math.max(0, Math.min(shown.length - 1, j))];
      if (!r) return;
      setFocus(r.path);
      (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-path="${CSS.escape(r.path)}"]`)?.focus();
    };
    if (e.key === 'ArrowDown') { e.preventDefault(); go(i + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); go(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(shown.length - 1); }
    else if (row && e.key === 'ArrowRight' && row.kind === 'folder' && !isOpen(row.path)) { e.preventDefault(); toggle(row.path); }
    else if (row && e.key === 'ArrowLeft' && row.kind === 'folder' && isOpen(row.path)) { e.preventDefault(); toggle(row.path); }
    else if (row && e.key === 'F2' && row.kind === 'note' && canWrite) { e.preventDefault(); onRename(row.path); }
    else if (row && e.key === 'F2' && row.kind === 'folder' && canWrite && onRenameFolder) { e.preventDefault(); onRenameFolder(row.path); }
  };
  return (
    <nav class="explorer" aria-label={t('Dateien')}>
      <div class="pane-head">
        <h2>{t('Dateien')}</h2>
        <span class="pane-tools">
          {canWrite && <button class="icon" title={t('Neue Notiz')} aria-label={t('Neue Notiz')} onClick={() => onNewNote(folderOf())}>＋</button>}
          {canWrite && <button class="icon" title={t('Neuer Ordner')} aria-label={t('Neuer Ordner')} onClick={() => onNewFolder(folderOf())}>▤</button>}
          {canWrite && onRenameFolder && folderOf() !== '' && <button class="icon" data-rename-folder title={t('Ordner umbenennen oder verschieben')} aria-label={t('Ordner umbenennen oder verschieben')} onClick={() => onRenameFolder(folderOf())}>✎</button>}
          {onExport && <button class="icon" data-export-folder title={t('Ordner exportieren')} aria-label={t('Ordner exportieren')} onClick={() => onExport(folderOf())}>⇩</button>}
        </span>
      </div>
      {!ws.loaded && <p class="muted pad">{t('Lade …')}</p>}
      {ws.loaded && rows.length === 0 && <p class="muted pad">{t('Noch keine Notizen.')}</p>}
      <ul class="tree" role="tree" aria-label={t('Ordner und Notizen')} onKeyDown={keys}
        onDragOver={(e) => { if (canWrite && e.dataTransfer?.types.includes('application/x-bsa-note')) { e.preventDefault(); setDropOn(''); } }}
        onDrop={(e) => { const p = e.dataTransfer?.getData('application/x-bsa-note'); setDropOn(null); if (p && dropOn === '') { e.preventDefault(); onMove(p, ''); } }}>
        {shown.map((r, idx) => {
          const isFolder = r.kind === 'folder';
          const open = isFolder && isOpen(r.path);
          const active = !isFolder && r.path === current;
          return (
            <li key={`${r.kind}:${r.path}`} role="none">
              <button
                role="treeitem"
                data-path={r.path}
                data-preview={isFolder ? undefined : r.path}
                aria-level={r.depth + 1}
                aria-expanded={isFolder ? open : undefined}
                aria-current={active ? 'page' : undefined}
                aria-selected={active}
                tabIndex={(focus ?? current ?? shown[0]?.path) === r.path || (idx === 0 && !focus && !shown.some((x) => x.path === current)) ? 0 : -1}
                class={`row-item ${isFolder ? 'folder' : 'file'} ${active ? 'cur' : ''} ${dropOn === r.path ? 'drop' : ''}`}
                style={{ paddingLeft: `${8 + r.depth * 14}px` }}
                draggable={!isFolder && canWrite && ws.source.canMove}
                onFocus={() => setFocus(r.path)}
                onClick={(e) => (isFolder ? toggle(r.path) : ws.open(r.path, e.ctrlKey || e.metaKey))}
                // 7.4.4: a plain right-click gives the browser's menu (copy, open); Shift+right-click exports the folder.
                title={isFolder && onExport ? t('Umschalt+Rechtsklick: Ordner exportieren') : undefined}
                onContextMenu={(e) => { if (isFolder && onExport && e.shiftKey) { e.preventDefault(); onExport(r.path); } }}
                onDragStart={(e) => { e.dataTransfer?.setData('application/x-bsa-note', r.path); if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'; }}
                onDragOver={(e) => { if (isFolder && canWrite && e.dataTransfer?.types.includes('application/x-bsa-note')) { e.preventDefault(); e.stopPropagation(); setDropOn(r.path); } }}
                onDragLeave={() => setDropOn((d) => (d === r.path ? null : d))}
                onDrop={(e) => { const p = e.dataTransfer?.getData('application/x-bsa-note'); setDropOn(null); if (p && isFolder) { e.preventDefault(); e.stopPropagation(); onMove(p, r.path); } }}
              >
                <span class="tw" aria-hidden="true">{isFolder ? (open ? '▾' : '▸') : ''}</span>
                <span class="nm">{r.name}</span>
                {isFolder && <span class="n">{r.count}</span>}
              </button>
            </li>
          );
        })}
        {rows.length > shown.length && (
          <li role="none">
            <button class="row-item more" onClick={() => setLimit(limit + ROW_STEP)}>{t('{n} weitere anzeigen', { n: Math.min(ROW_STEP, rows.length - shown.length) })}</button>
          </li>
        )}
      </ul>
    </nav>
  );
}
