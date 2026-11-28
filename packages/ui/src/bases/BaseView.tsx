import { copyText } from '../common.js';
import { toMarkdown, type BaseResult, type BaseRow, type Cell, type PropertyValue, type TaskItem, type TasksResult } from '@backsaide/core';
import { render } from 'preact';
import { LazyBoard } from '../pinnwand/lazy.js';
import { ViewExportMenu } from './ExportMenu.js';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { FileInfo } from '../api.js';
import { t } from '../i18n.js';
import { branded } from '../app/brand.js';
import { useWorkspace, type Workspace } from '../workspace/state.js';
import { myTasks, problem, runBase, runDql, runTasks, setProperty, taskOverview, toggleTask, type AssignedTask, type BaseBody, type PersonTasks } from './client.js';
import { ExtBaseView } from '../ext/components.js';

/**
 * The views of 6.7 in the page: a base (table with summaries and editing, cards, list, Kanban), Dataview results and
 * task lists. Rows come from the server, computed with the reader's rights; the page only shows them. Editing a cell or
 * moving a Kanban card sends one property to the server, which changes only that property's lines in the note (and,
 * when the note is open somewhere, as a live change). Nothing is kept in browser storage.
 */

const REFRESH_MS = 400;
const PAGE = 500;

/** Attachments by file name, for images of cards (fetched once per vault every half minute). */
const fileCache = new Map<string, { at: number; files: Promise<FileInfo[]> }>();
function filesOf(ws: Workspace): Promise<FileInfo[]> {
  const id = ws.source.vault.id;
  const hit = fileCache.get(id);
  if (hit && Date.now() - hit.at < 30_000) return hit.files;
  const files = ws.source.files().catch(() => [] as FileInfo[]);
  fileCache.set(id, { at: Date.now(), files });
  return files;
}

function useFiles(ws: Workspace): FileInfo[] {
  const [files, setFiles] = useState<FileInfo[]>([]);
  useEffect(() => {
    let live = true;
    void filesOf(ws).then((f) => live && setFiles(f));
    return () => {
      live = false;
    };
  }, [ws]);
  return files;
}

/** Runs `load` again when notes change (debounced) and when `key` changes. */
function useResult<T>(ws: Workspace, key: string, load: () => Promise<T>): { data: T | null; error: string | null; reload(): void } {
  const version = useWorkspace(ws);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      loadRef.current().then((d) => {
        if (!live) return;
        setData(d);
        setError(null);
      }, (e: unknown) => {
        if (!live) return;
        setError(problem(e));
      });
    }, data === null ? 0 : REFRESH_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, version, tick]);
  return { data, error, reload: () => setTick((n) => n + 1) };
}

function imageSrc(ws: Workspace, files: FileInfo[], c: Cell | undefined): { url?: string; color?: string } | null {
  if (!c) return null;
  if (c.t === 'image' && c.color && /^#[0-9a-fA-F]{3,8}$/.test(c.color)) return { color: c.color };
  if (c.t === 'text' && /^#[0-9a-fA-F]{3,8}$/.test(c.text.trim())) return { color: c.text.trim() };
  const target = c.t === 'image' ? (c.path ?? '') : c.t === 'link' ? (c.path ?? c.text) : c.t === 'text' ? c.text.replace(/^!?\[\[|\]\]$/g, '') : '';
  const name = target.split('/').pop()?.toLowerCase() ?? '';
  if (!name) return null;
  const f = files.find((x) => x.name.toLowerCase() === name);
  return f ? { url: ws.source.fileUrl(f.hash) } : null;
}

function CellView({ ws, c, files }: { ws: Workspace; c: Cell; files: FileInfo[] }) {
  switch (c.t) {
    case 'null': return null;
    case 'bool': return <input type="checkbox" checked={c.v} disabled aria-label={c.text} />;
    case 'link':
      if (c.path && ws.notes.has(c.path)) {
        const to = c.path;
        return <a class="internal" href="#" data-base-link={to} onClick={(e) => { e.preventDefault(); ws.open(to, e.ctrlKey || e.metaKey); }}>{c.text}</a>;
      }
      return <span class={c.path ? 'base-file' : 'unresolved'}>{c.text}</span>;
    case 'url': return /^https?:\/\//i.test(c.href) ? <a href={c.href} target="_blank" rel="noopener noreferrer">{c.text}</a> : <span>{c.text}</span>;
    case 'list': return <span class="base-list-cell">{c.items.map((x, i) => <span key={i} class="base-chip"><CellView ws={ws} c={x} files={files} /></span>)}</span>;
    case 'image': {
      const src = imageSrc(ws, files, c);
      if (src?.color) return <span class="base-swatch" style={{ background: src.color }} title={c.text} />;
      // 7.4.4: a fixed height, so the row does not jump when the picture arrives.
      if (src?.url) return <img class="base-thumb" src={src.url} alt={c.text} loading="lazy" style={{ height: '3em', width: 'auto' }} />;
      return <span>{c.text}</span>;
    }
    case 'icon': return <span class="base-icon" title={c.name}>{c.name}</span>;
    case 'error': return <span class="warn" title={c.text}>⚠ {c.text}</span>;
    default: return <span>{c.text}</span>;
  }
}

/** What was typed, as the value of a property that had `raw` before. */
export function parseEdit(raw: PropertyValue | undefined, input: string): PropertyValue {
  const s = input.trim();
  if (s === '') return null;
  if (Array.isArray(raw)) return s.split(',').map((x) => x.trim()).filter(Boolean);
  if (typeof raw === 'number') {
    const n = Number(s.replace(',', '.'));
    return Number.isFinite(n) ? n : s;
  }
  if (typeof raw === 'boolean') return /^(true|ja|yes|1)$/i.test(s);
  return s;
}

const shown = (v: PropertyValue | undefined): string => (v === null || v === undefined ? '' : Array.isArray(v) ? v.map((x) => (x === null ? '' : String(x))).join(', ') : String(v));

interface EditCtx {
  canEdit(row: BaseRow): boolean;
  set(row: BaseRow, prop: string, value: PropertyValue | undefined): Promise<void>;
}

function EditableCell({ ws, row, col, c, files, edit }: { ws: Workspace; row: BaseRow; col: string; c: Cell; files: FileInfo[]; edit: EditCtx }) {
  const [editing, setEditing] = useState(false);
  const raw = row.props[col];
  if (typeof raw === 'boolean' || (raw === undefined && c.t === 'bool')) {
    return <input type="checkbox" checked={raw === true} aria-label={col} onChange={(e) => void edit.set(row, col, (e.target as HTMLInputElement).checked)} />;
  }
  if (!editing) {
    return <div class="base-edit" tabIndex={0} role="button" aria-label={t('{p} bearbeiten', { p: col })} onDblClick={() => setEditing(true)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setEditing(true); } }}><CellView ws={ws} c={c} files={files} /></div>;
  }
  const done = (value: string | null): void => {
    setEditing(false);
    if (value !== null && value !== shown(raw)) void edit.set(row, col, parseEdit(raw, value));
  };
  return <input class="base-input" autoFocus value={shown(raw)} aria-label={col} onKeyDown={(e) => {
    if (e.key === 'Enter') done((e.target as HTMLInputElement).value);
    if (e.key === 'Escape') done(null);
  }} onBlur={(e) => done((e.target as HTMLInputElement).value)} />;
}

function TableView({ ws, r, files, edit, sort, onSort, collapsed, onCollapse }: { ws: Workspace; r: BaseResult; files: FileInfo[]; edit: EditCtx; sort: { property: string; direction: 'ASC' | 'DESC' }[] | null; onSort(id: string): void; collapsed: Set<string>; onCollapse(key: string): void }) {
  const height = typeof r.view.options.rowHeight === 'string' ? r.view.options.rowHeight : 'short';
  const current = sort ?? r.view.sort;
  const row = (i: number) => {
    const x = r.rows[i];
    if (!x) return null;
    return (
      <tr key={x.path} data-path={x.path}>
        {r.columns.map((col, ci) => {
          const c = x.cells[ci] ?? { t: 'null' as const, text: '' };
          return <td key={col.id} data-col={col.id}>{col.kind === 'note' && edit.canEdit(x) ? <EditableCell ws={ws} row={x} col={col.id} c={c} files={files} edit={edit} /> : <CellView ws={ws} c={c} files={files} />}</td>;
        })}
      </tr>
    );
  };
  const sums = (cells: (Cell | null)[] | null) => cells && <tr class="base-summary">{cells.map((c, i) => <td key={i}>{c ? <span title={r.view.summaries[r.columns[i]?.id ?? ''] ?? ''}>{c.text}</span> : null}</td>)}</tr>;
  return (
    <div class="table-wrap">
      <table class={`base-table rows-${height}`}>
        <thead>
          <tr>{r.columns.map((col) => {
            const s = current.find((x) => x.property === col.id);
            return <th key={col.id} data-col={col.id} aria-sort={s ? (s.direction === 'ASC' ? 'ascending' : 'descending') : 'none'}><button type="button" class="base-sort" onClick={() => onSort(col.id)}>{col.label}{s ? (s.direction === 'ASC' ? ' ↑' : ' ↓') : ''}</button></th>;
          })}</tr>
        </thead>
        {r.groups ? r.groups.map((g) => {
          const key = g.value ?? '\u0000';
          const closed = collapsed.has(key);
          return (
            <tbody key={key} class="base-group" data-group={g.value ?? ''}>
              <tr class="base-group-head"><th colSpan={r.columns.length}><button type="button" aria-expanded={!closed} onClick={() => onCollapse(key)}>{closed ? '▸' : '▾'} {g.value === null ? t('Ohne Wert') : <CellView ws={ws} c={g.key} files={files} />} <span class="muted">({g.rows.length})</span></button></th></tr>
              {sums(g.summaries)}
              {!closed && g.rows.map(row)}
            </tbody>
          );
        }) : <tbody>{r.rows.map((_, i) => row(i))}</tbody>}
        {!r.groups && r.summaries && <tfoot>{sums(r.summaries)}</tfoot>}
      </table>
    </div>
  );
}

function CardsView({ ws, r, files }: { ws: Workspace; r: BaseResult; files: FileInfo[] }) {
  const size = typeof r.view.options.cardSize === 'number' ? Math.max(100, Math.min(600, r.view.options.cardSize)) : 200;
  const ratio = typeof r.view.options.imageAspectRatio === 'number' ? Math.max(0.1, Math.min(4, r.view.options.imageAspectRatio)) : 1;
  const fit = r.view.options.imageFit === 'contain' ? 'contain' : 'cover';
  const card = (x: BaseRow) => {
    const img = imageSrc(ws, files, x.image);
    return (
      <div class="base-card" key={x.path} data-path={x.path}>
        {x.image !== undefined && <div class="base-card-image" style={{ aspectRatio: String(1 / ratio), ...(img?.color ? { background: img.color } : {}) }}>{img?.url && <img src={img.url} alt="" style={{ objectFit: fit }} loading="lazy" />}</div>}
        {r.columns.map((col, ci) => {
          const c = x.cells[ci];
          if (!c || c.t === 'null') return null;
          return <div key={col.id} class={ci === 0 ? 'base-card-title' : 'base-card-prop'} data-col={col.id}>{ci > 0 && <span class="muted">{col.label}: </span>}<CellView ws={ws} c={c} files={files} /></div>;
        })}
      </div>
    );
  };
  const grid = (rows: BaseRow[]) => <div class="base-cards" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>{rows.map(card)}</div>;
  if (!r.groups) return grid(r.rows);
  return <div>{r.groups.map((g) => <section key={g.value ?? '\u0000'} class="base-group" data-group={g.value ?? ''}><h4>{g.value === null ? t('Ohne Wert') : g.key.text}</h4>{grid(g.rows.map((i) => r.rows[i]).filter((x): x is BaseRow => !!x))}</section>)}</div>;
}

function ListView({ ws, r, files }: { ws: Workspace; r: BaseResult; files: FileInfo[] }) {
  const markers = r.view.options.markers === 'numbers' ? 'numbers' : r.view.options.markers === 'none' ? 'none' : 'bullets';
  const indent = r.view.options.indentProperties === true;
  const sep = typeof r.view.options.separator === 'string' ? r.view.options.separator.slice(0, 10) : ', ';
  const item = (x: BaseRow) => {
    const [first, ...rest] = r.columns.map((col, ci) => ({ col, c: x.cells[ci] }));
    const others = rest.filter((o) => o.c && o.c.t !== 'null');
    return (
      <li key={x.path} data-path={x.path}>
        {first?.c && <CellView ws={ws} c={first.c} files={files} />}
        {indent
          ? others.length > 0 && <ul>{others.map((o) => <li key={o.col.id}><CellView ws={ws} c={o.c as Cell} files={files} /></li>)}</ul>
          : others.map((o) => <span key={o.col.id}>{sep}<CellView ws={ws} c={o.c as Cell} files={files} /></span>)}
      </li>
    );
  };
  const list = (rows: BaseRow[]) => (markers === 'numbers' ? <ol class="base-list">{rows.map(item)}</ol> : <ul class={`base-list${markers === 'none' ? ' plain' : ''}`}>{rows.map(item)}</ul>);
  if (!r.groups) return list(r.rows);
  return <div>{r.groups.map((g) => <section key={g.value ?? '\u0000'} class="base-group" data-group={g.value ?? ''}><h4>{g.value === null ? t('Ohne Wert') : g.key.text}</h4>{list(g.rows.map((i) => r.rows[i]).filter((x): x is BaseRow => !!x))}</section>)}</div>;
}

/** The value a card gets when it is dropped into a column (the column's key as the property's type). */
function columnValue(key: Cell, value: string | null): PropertyValue | undefined {
  if (value === null) return undefined;
  if (key.t === 'num') return key.v;
  if (key.t === 'bool') return key.v;
  if (key.t === 'list') return key.items.map((i) => i.text);
  if (key.t === 'link') return `[[${key.path ? key.path.replace(/\.md$/i, '') : key.text}]]`;
  return value;
}

function KanbanView({ ws, r, files, move, say }: { ws: Workspace; r: BaseResult; files: FileInfo[]; move: ((row: BaseRow, to: number) => Promise<void>) | null; say(s: string): void }) {
  const [over, setOver] = useState<number | null>(null);
  if (!r.groups) return <p class="muted">{t('Eine Kanban-Ansicht braucht eine Gruppierung (groupBy).')}</p>;
  const groups = r.groups;
  const width = typeof r.view.options.columnWidth === 'number' ? Math.max(160, Math.min(600, r.view.options.columnWidth)) : 260;
  return (
    <div class="base-kanban" role="list">
      {groups.map((g, gi) => (
        <section key={g.value ?? '\u0000'} class={`base-kanban-col${over === gi ? ' over' : ''}`} data-group={g.value ?? ''} style={{ width: `${width}px` }} role="listitem"
          onDragOver={(e) => { if (move) { e.preventDefault(); setOver(gi); } }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(null);
            const path = e.dataTransfer?.getData('text/x-bsa-row') ?? '';
            const row = r.rows.find((x) => x.path === path);
            if (row && move) void move(row, gi);
          }}>
          <h4>{g.value === null ? t('Ohne Wert') : <CellView ws={ws} c={g.key} files={files} />} <span class="muted">{g.rows.length}</span></h4>
          {g.rows.map((i) => {
            const x = r.rows[i];
            if (!x) return null;
            const img = imageSrc(ws, files, x.image);
            return (
              <div key={x.path} class="base-card base-kanban-card" data-path={x.path} draggable={!!move} onDragStart={(e) => e.dataTransfer?.setData('text/x-bsa-row', x.path)}>
                {img?.url && <img class="base-kanban-image" src={img.url} alt="" loading="lazy" style={{ aspectRatio: '16 / 9' }} />}
                {r.columns.map((col, ci) => {
                  const c = x.cells[ci];
                  if (!c || c.t === 'null') return null;
                  return <div key={col.id} class={ci === 0 ? 'base-card-title' : 'base-card-prop'}><CellView ws={ws} c={c} files={files} /></div>;
                })}
                {move && (
                  <select class="base-move" aria-label={t('In Spalte verschieben')} value={String(gi)} onChange={(e) => {
                    const to = Number((e.target as HTMLSelectElement).value);
                    if (to !== gi) void move(x, to).catch(() => say(t('Nicht möglich.')));
                  }}>
                    {groups.map((o, oi) => <option key={oi} value={String(oi)}>{o.value === null ? t('Ohne Wert') : o.key.text}</option>)}
                  </select>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

export interface BaseViewProps {
  ws: Workspace;
  /** A `.base` file, or the YAML of a code block. */
  path?: string;
  src?: string;
  view?: string;
  self?: string;
  full?: boolean;
  say(text: string): void;
}

export function BaseView({ ws, path, src, view: initial, self, full, say }: BaseViewProps) {
  const [view, setView] = useState<string | undefined>(initial || undefined);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ property: string; direction: 'ASC' | 'DESC' }[] | null>(null);
  const [max, setMax] = useState(PAGE);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const files = useFiles(ws);
  const vault = ws.source.vault.id;
  const body: BaseBody = { ...(path ? { path } : { source: src ?? '' }), ...(view ? { view } : {}), ...(self ? { this: self } : {}), ...(search.trim() ? { search: search.trim() } : {}), ...(sort ? { sort } : {}), maxRows: max };
  const key = JSON.stringify(body);
  // 6.8: exports take the shown view, search and sorting, without the paging of the page.
  const exportBody: BaseBody = { ...body };
  delete exportBody.maxRows;
  const { data: r, error, reload } = useResult(ws, key, () => runBase(vault, body));
  const groupProp = r?.view.groupBy?.property ?? null;
  const edit: EditCtx = useMemo(() => ({
    canEdit: (row) => /\.md$/i.test(row.path) && ws.notes.get(row.path)?.write === true,
    set: async (row, prop, value) => {
      const id = ws.notes.get(row.path)?.id;
      if (!id) return;
      try {
        await setProperty(vault, id, prop, value);
        reload();
      } catch (e) {
        say(problem(e));
      }
    },
  }), [ws, vault]);
  const move = r && groupProp && (!groupProp.includes('.') || groupProp === 'file.folder') ? async (row: BaseRow, to: number): Promise<void> => {
    const g = r.groups?.[to];
    if (!g) return;
    const note = ws.notes.get(row.path);
    if (!note?.write) {
      say(t('Dafür fehlt das Recht.'));
      return;
    }
    if (groupProp === 'file.folder') {
      const name = row.path.split('/').pop() ?? row.path;
      const res = await ws.source.move(note, g.value ? `${g.value}/${name}` : name).catch(() => 'conflict' as const);
      if (res === 'conflict') say(t('Nicht möglich.'));
      reload();
      return;
    }
    await edit.set(row, groupProp, columnValue(g.key, g.value));
  } : null;
  const head = (
    <div class="base-toolbar" role="toolbar" aria-label={t('Base')}>
      {r && r.views.length > 1 && (
        <div class="seg" role="tablist">
          {r.views.map((v, i) => <button key={i} type="button" role="tab" data-base-view-tab={v.name} aria-selected={r.view.index === i} class={r.view.index === i ? 'on' : ''} onClick={() => { setView(v.name); setSort(null); }}>{v.name}</button>)}
        </div>
      )}
      {r && <span class="muted base-count" data-total={r.total}>{t('{n} Ergebnisse', { n: r.total })}{r.rows.length < Math.min(r.total, r.view.limit ?? r.total) ? ` (${t('{n} gezeigt', { n: r.rows.length })})` : ''}</span>}
      <input class="base-search" type="search" placeholder={t('Suchen …')} aria-label={t('In den Ergebnissen suchen')} value={search} onInput={(e) => setSearch((e.target as HTMLInputElement).value)} />
      {r && <button type="button" onClick={() => void copyText(toMarkdown(r)).then((ok) => say(ok ? t('Als Tabelle kopiert.') : t('Kopieren nicht möglich.')))}>{t('Kopieren')}</button>}
      {r && <ViewExportMenu vault={vault} body={exportBody} name={(path ?? '').split('/').pop()?.replace(/\.(base|ansicht)$/i, '') || t('Ansicht')} definition={path ? { path, text: ws.notes.get(path)?.content ?? null } : { text: src ?? null }} say={say} />}
      {!full && src !== undefined && <button type="button" class="muted" data-base-edit title={t('Quelltext bearbeiten')}>‹/›</button>}
    </div>
  );
  return (
    <div class={`base-view${full ? ' full' : ''}`} data-view-type={r?.view.type ?? ''}>
      {head}
      {error && <p class="warn" role="alert">{error}</p>}
      {r && r.errors.length > 0 && <ul class="warn base-errors">{r.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      {!r && !error && <p class="muted">{t('Lädt …')}</p>}
      {r && (r.view.type === 'cards' ? <CardsView ws={ws} r={r} files={files} />
        : r.view.type === 'list' ? <ListView ws={ws} r={r} files={files} />
          : r.view.type === 'kanban' ? <KanbanView ws={ws} r={r} files={files} move={move} say={say} />
            : r.view.type === 'map' ? <p class="muted">{branded(t('Die Kartenansicht gibt es in backsAIde nicht.'))}</p>
              : r.view.type.startsWith('ext:') ? <ExtBaseView host={ws.ext} type={r.view.type} vault={vault} body={{ ...body, view: r.view.index }} />
              : <TableView ws={ws} r={r} files={files} edit={edit} sort={sort} collapsed={collapsed}
                onCollapse={(k) => setCollapsed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
                onSort={(id) => setSort((cur) => {
                  const now = (cur ?? r.view.sort).find((x) => x.property === id);
                  if (!now) return [{ property: id, direction: 'ASC' }];
                  if (now.direction === 'ASC') return [{ property: id, direction: 'DESC' }];
                  return [];
                })} />)}
      {r && r.rows.length < Math.min(r.total, r.view.limit ?? r.total) && <button type="button" class="base-more" onClick={() => setMax((m) => m + PAGE)}>{t('Mehr zeigen')}</button>}
    </div>
  );
}

export function TaskList({ ws, r, onToggle }: { ws: Workspace; r: TasksResult; onToggle(task: TaskItem, done: boolean): void }) {
  if (r.total === 0) return <p class="muted">{t('Keine Aufgaben.')}</p>;
  return (
    <div class="base-tasks">
      {r.groups.map((g) => (
        <section key={g.name} class="base-group" data-group={g.name}>
          {g.name && <h4>{g.name}</h4>}
          <ul class="task-list">
            {g.tasks.map((task) => {
              const write = ws.notes.get(task.path)?.write === true;
              return (
                <li key={`${task.path}:${task.line}`} class={`task${task.done ? ' done' : ''}`} data-path={task.path} data-line={task.line}>
                  <input type="checkbox" checked={task.done} disabled={!write} aria-label={task.description} onChange={(e) => onToggle(task, (e.target as HTMLInputElement).checked)} />{' '}
                  <span>{task.description}</span>
                  {task.due && <span class={`base-due${!task.done && task.due < new Date().toISOString().slice(0, 10) ? ' overdue' : ''}`}> 📅 {task.due}</span>}
                  {' '}<a class="internal muted" href="#" onClick={(e) => { e.preventDefault(); ws.open(task.path, e.ctrlKey || e.metaKey); }}>{task.path.split('/').pop()?.replace(/\.md$/i, '')}</a>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {r.groups.reduce((n, g) => n + g.tasks.length, 0) < r.total && <p class="muted">{t('… und {n} weitere', { n: r.total - r.groups.reduce((n, g) => n + g.tasks.length, 0) })}</p>}
    </div>
  );
}

function useToggle(ws: Workspace, reload: () => void, say: (s: string) => void): (task: TaskItem, done: boolean) => void {
  return (task, done) => {
    const id = ws.notes.get(task.path)?.id;
    if (!id) return;
    void toggleTask(ws.source.vault.id, id, task.line, task.text, done).then(reload, (e: unknown) => {
      say(problem(e));
      reload();
    });
  };
}

export function TasksView({ ws, q, say }: { ws: Workspace; q: string | null; say(s: string): void }) {
  const vault = ws.source.vault.id;
  const { data, error, reload } = useResult(ws, `${vault}\u0000${q ?? ''}`, () => runTasks(vault, q));
  const toggle = useToggle(ws, reload, say);
  return (
    <div class="base-view tasks-view">
      {error && <p class="warn" role="alert">{error}</p>}
      {!data && !error && <p class="muted">{t('Lädt …')}</p>}
      {data && <TaskList ws={ws} r={data} onToggle={toggle} />}
    </div>
  );
}

export function DqlView({ ws, q, self, say }: { ws: Workspace; q: string; self: string; say(s: string): void }) {
  const vault = ws.source.vault.id;
  const files = useFiles(ws);
  const { data, error, reload } = useResult(ws, `${vault}\u0000${q}\u0000${self}`, () => runDql(vault, q, self));
  const toggle = useToggle(ws, reload, say);
  const noEdit: EditCtx = { canEdit: () => false, set: async () => undefined };
  return (
    <div class="base-view dql-view">
      {error && <p class="warn" role="alert">{error}</p>}
      {!data && !error && <p class="muted">{t('Lädt …')}</p>}
      {data?.kind === 'task' && <TaskList ws={ws} r={data.tasks} onToggle={toggle} />}
      {data?.kind === 'list' && <ListView ws={ws} r={data.result} files={files} />}
      {data?.kind === 'table' && <TableView ws={ws} r={data.result} files={files} edit={noEdit} sort={null} onSort={() => undefined} collapsed={new Set()} onCollapse={() => undefined} />}
      {data && data.kind !== 'task' && data.result.errors.length > 0 && <ul class="warn base-errors">{data.result.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
    </div>
  );
}

const PRESETS: { id: string; label: string; q: string | null }[] = [
  { id: 'open', label: 'Offen, nach Fälligkeit', q: null },
  { id: 'today', label: 'Heute fällig und überfällig', q: 'not done\ndue on or before today\nsort by due' },
  { id: 'week', label: 'Die nächsten 7 Tage', q: 'not done\ndue on or after today\ndue before in 8 days\ngroup by due\nsort by due' },
  { id: 'nodate', label: 'Offen ohne Datum', q: 'not done\nno due date\ngroup by filename' },
  { id: 'done', label: 'Erledigt', q: 'done\nsort by done reverse\nlimit 200' },
  // 7.5 "Aufgaben zuweisen": not a Tasks query, own views below.
  { id: 'mine', label: 'Meine Aufgaben', q: null },
  { id: 'people', label: 'Aufgaben pro Person', q: null },
];

/**
 * 7.5: tasks assigned with `@Name`. Tasks of the open vault can be checked and opened; those of other vaults show the
 * vault's name (switch the vault to open them). Exported for the tests.
 */
export function AssignedList({ ws, tasks, onToggle }: { ws: Workspace; tasks: AssignedTask[]; onToggle(task: AssignedTask, done: boolean): void }) {
  if (tasks.length === 0) return <p class="muted">{t('Keine Aufgaben.')}</p>;
  const here = ws.source.vault.id;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <ul class="task-list assigned-tasks">
      {tasks.map((task) => {
        const local = task.vaultId === here;
        const write = local && ws.notes.get(task.path)?.write === true;
        const name = task.path.split('/').pop()?.replace(/\.md$/i, '') ?? task.path;
        return (
          <li key={`${task.vaultId}:${task.path}:${task.line}`} class={`task${task.done ? ' done' : ''}`} data-path={task.path} data-line={task.line}>
            <input type="checkbox" checked={task.done} disabled={!write} aria-label={task.description} onChange={(e) => onToggle(task, (e.target as HTMLInputElement).checked)} />{' '}
            <span>{task.description}</span>
            {task.due && <span class={`base-due${!task.done && task.due < today ? ' overdue' : ''}`}> 📅 {task.due}</span>}
            {' '}{local
              ? <a class="internal muted" href="#" onClick={(e) => { e.preventDefault(); ws.open(task.path, e.ctrlKey || e.metaKey); }}>{name}</a>
              : <span class="muted">{t('{n} im Tresor {v}', { n: name, v: task.vaultName })}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function useAssignedToggle(ws: Workspace, reload: () => void, say: (s: string) => void): (task: AssignedTask, done: boolean) => void {
  return (task, done) => {
    const id = task.vaultId === ws.source.vault.id ? ws.notes.get(task.path)?.id : undefined;
    if (!id) return;
    void toggleTask(task.vaultId, id, task.line, task.text, done).then(reload, (e: unknown) => {
      say(problem(e));
      reload();
    });
  };
}

/** "Meine Aufgaben": tasks naming me over all vaults I may read, open first (done ones on request). */
export function MyTasksView({ ws, say }: { ws: Workspace; say(s: string): void }) {
  const [all, setAll] = useState(false);
  const { data, error, reload } = useResult(ws, `mine\u0000${all ? 1 : 0}`, () => myTasks(all));
  const toggle = useAssignedToggle(ws, reload, say);
  return (
    <div class="base-view my-tasks">
      <label class="muted"><input type="checkbox" checked={all} onChange={(e) => setAll((e.target as HTMLInputElement).checked)} /> {t('Erledigte zeigen')}</label>
      {error && <p class="warn" role="alert">{error}</p>}
      {!data && !error && <p class="muted">{t('Lädt …')}</p>}
      {data && <AssignedList ws={ws} tasks={data.tasks} onToggle={toggle} />}
      {data && data.tasks.length < data.total && <p class="muted">{t('… und {n} weitere', { n: data.total - data.tasks.length })}</p>}
    </div>
  );
}

/** Open tasks per person of the open vault (only from the notes I may read). Exported for the tests. */
export function PeopleList({ ws, people, onToggle }: { ws: Workspace; people: PersonTasks[]; onToggle(task: AssignedTask, done: boolean): void }) {
  if (people.length === 0) return <p class="muted">{t('Keine Aufgaben.')}</p>;
  return (
    <div class="task-people">
      {people.map((p) => (
        <details key={p.userId ?? `?${p.name}`} class="base-group" data-person={p.name} open={p.open > 0 && p.open <= 20}>
          <summary>
            <strong>{p.name}</strong>{p.userId === null && <span class="muted"> {t('(kein Mitglied)')}</span>}
            {' '}<span class="muted">{t('{o} offen, {d} erledigt', { o: p.open, d: p.done })}</span>
          </summary>
          {p.tasks.length > 0 && <AssignedList ws={ws} tasks={p.tasks} onToggle={onToggle} />}
        </details>
      ))}
    </div>
  );
}

export function PeopleView({ ws, say }: { ws: Workspace; say(s: string): void }) {
  const vault = ws.source.vault.id;
  const { data, error, reload } = useResult(ws, `people\u0000${vault}`, () => taskOverview(vault));
  const toggle = useAssignedToggle(ws, reload, say);
  return (
    <div class="base-view task-overview">
      {error && <p class="warn" role="alert">{error}</p>}
      {!data && !error && <p class="muted">{t('Lädt …')}</p>}
      {data && <PeopleList ws={ws} people={data.people} onToggle={toggle} />}
    </div>
  );
}

/** The vault-wide task list of the left side bar (Tasks plugin): open tasks grouped by due date. */
export function TasksPane({ ws, say }: { ws: Workspace; say(s: string): void }) {
  const [preset, setPreset] = useState('open');
  const p = PRESETS.find((x) => x.id === preset) ?? (PRESETS[0] as (typeof PRESETS)[number]);
  return (
    <div class="pad tasks-pane">
      <select aria-label={t('Aufgaben-Filter')} value={preset} onChange={(e) => setPreset((e.target as HTMLSelectElement).value)}>
        {PRESETS.map((x) => <option key={x.id} value={x.id}>{t(x.label)}</option>)}
      </select>
      {p.id === 'mine' ? <MyTasksView ws={ws} say={say} /> : p.id === 'people' ? <PeopleView ws={ws} say={say} /> : <TasksView ws={ws} q={p.q} say={say} />}
    </div>
  );
}

/** Mounts the live views into the placeholders of the rendered notes (bases/mount.ts). */
export function baseMounter(ws: Workspace, say: (s: string) => void): { mount(el: HTMLElement): void; unmount(el: HTMLElement): void } {
  return {
    mount(el) {
      const d = el.dataset;
      const self = d.self ?? '';
      el.textContent = '';
      if (d.kind === 'base') render(<BaseView ws={ws} {...(d.path ? { path: d.path } : { src: d.src ?? '' })} {...(d.view ? { view: d.view } : {})} self={self} say={say} />, el);
      else if (d.kind === 'dataview') render(<DqlView ws={ws} q={d.src ?? ''} self={self} say={say} />, el);
      else if (d.kind === 'tasks') render(<TasksView ws={ws} q={d.src ?? ''} say={say} />, el);
      // 6.8: an embedded Pinnwand, read-only (its own part of the bundle loads now).
      else if (d.kind === 'pinnwand' && d.path) {
        const path = d.path;
        void ws.source.files().catch(() => []).then((files) => {
          if (el.isConnected || el.dataset.mounted) render(<LazyBoard ws={ws} path={path} files={files.map((f) => ({ hash: f.hash, name: f.name }))} canWrite={false} say={say} embed text={ws.notes.get(path)?.content ?? ''} openLink={(p) => ws.open(p)} />, el);
        });
      }
    },
    unmount(el) {
      render(null, el);
    },
  };
}
