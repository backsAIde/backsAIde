import { noteName } from '@backsaide/core';
import { useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { Icon, type IconName } from '../icons.js';
import { useWorkspace, type Workspace } from './state.js';
import { linkMention, unlinkedMentions } from './tools65.js';
import type { Bookmark } from './workstate.js';

/** Side panes of 6.5: bookmarks, recently opened notes (plugin Recent Files), outgoing links with unlinked mentions. */

export function BookmarksPane({ ws, list, onChange, onOpen }: { ws: Workspace; list: Bookmark[]; onChange(list: Bookmark[]): void; onOpen(b: Bookmark, newTab: boolean): void }) {
  useWorkspace(ws);
  const [open, setOpen] = useState<Set<number>>(new Set());
  if (!list.length) return <p class="muted pad">{t('Noch keine Lesezeichen. Über die Befehle „Lesezeichen setzen“, im Menü einer Notiz oder mit ☆ bei Suche und Gliederung.')}</p>;
  const label = (b: Bookmark): string => {
    if (b.title) return b.title;
    switch (b.type) {
      case 'file': return noteName(b.note);
      case 'heading': case 'block': return `${noteName(b.note)} › ${b.sub.replace(/^#\^?/, '')}`;
      case 'folder': return b.path;
      case 'search': return b.query;
      case 'graph': return t('Graph');
      default: return '';
    }
  };
  // 9.0.0 (design audit P2.7): the same SVG symbols as the ribbon.
  const icon = (b: Bookmark): IconName => ({ file: 'files', heading: 'hash', block: 'tree', folder: 'folder', search: 'search', graph: 'graph', group: 'chevron-down' } as const)[b.type];
  const move = (path: number[], dir: -1 | 1): void => {
    const copy = structuredClone(list);
    const parentOf = (p: number[]): Bookmark[] => p.slice(0, -1).reduce<Bookmark[]>((acc, i) => { const g = acc[i]; return g?.type === 'group' ? g.items : acc; }, copy);
    const arr = parentOf(path);
    const i = path[path.length - 1] ?? 0;
    const j = i + dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j] as Bookmark, arr[i] as Bookmark];
    onChange(copy);
  };
  const remove = (path: number[]): void => {
    const copy = structuredClone(list);
    const arr = path.slice(0, -1).reduce<Bookmark[]>((acc, i) => { const g = acc[i]; return g?.type === 'group' ? g.items : acc; }, copy);
    arr.splice(path[path.length - 1] ?? 0, 1);
    onChange(copy);
  };
  const row = (b: Bookmark, path: number[], depth: number) => {
    const k = path.join('.');
    const gid = path.reduce((a, x) => a * 31 + x, 7);
    return (
      <li key={k} style={{ paddingLeft: `${depth * 12}px` }} class="bm-row">
        {b.type === 'group'
          ? <button class="link" aria-expanded={!open.has(gid)} onClick={() => { const s = new Set(open); if (s.has(gid)) s.delete(gid); else s.add(gid); setOpen(s); }}>{open.has(gid) ? '▸' : '▾'} {b.title}</button>
          : <button class="link" data-preview={'note' in b ? b.note : undefined} title={label(b)} onClick={(e) => onOpen(b, e.ctrlKey || e.metaKey)}><span class="bm-icon" aria-hidden="true"><Icon name={icon(b)} size={14} /></span> {label(b)}</button>}
        <span class="bm-tools">
          <button class="icon small ghost" aria-label={t('Nach oben')} onClick={() => move(path, -1)}>↑</button>
          <button class="icon small ghost" aria-label={t('Nach unten')} onClick={() => move(path, 1)}>↓</button>
          <button class="icon small ghost" aria-label={t('Lesezeichen entfernen')} onClick={() => remove(path)}>×</button>
        </span>
        {b.type === 'group' && !open.has(gid) && <ul class="plain">{b.items.map((c, i) => row(c, [...path, i], depth + 1))}</ul>}
      </li>
    );
  };
  return (
    <div class="pane-body">
      <ul class="plain bookmarks" aria-label={t('Lesezeichen')}>{list.map((b, i) => row(b, [i], 0))}</ul>
      <button class="small" onClick={() => onChange([...list, { type: 'group', title: t('Neue Gruppe'), items: [] }])}>{t('Neue Lesezeichengruppe')}</button>
    </div>
  );
}

export function RecentPane({ ws }: { ws: Workspace }) {
  useWorkspace(ws);
  const list = ws.recent.filter((p) => ws.notes.has(p));
  if (!list.length) return <p class="muted pad">{t('Noch keine Notiz geöffnet.')}</p>;
  return (
    <div class="pane-body">
      <ul class="plain recent" aria-label={t('Zuletzt geöffnet')}>
        {list.map((p) => (
          <li key={p}><button class={`link ${p === ws.current ? 'on' : ''}`} data-preview={p} title={p} onClick={(e) => ws.open(p, e.ctrlKey || e.metaKey)}>{noteName(p)}</button></li>
        ))}
      </ul>
    </div>
  );
}

/** Outgoing links of the focused note and its unlinked mentions (names of other notes in its text, not linked). */
export function OutgoingPane({ ws, canWrite, onOpenMissing, say }: { ws: Workspace; canWrite: boolean; onOpenMissing(target: string): void; say(t: string): void }) {
  useWorkspace(ws);
  const path = ws.current ?? ws.focused;
  const note = path ? ws.notes.get(path) : undefined;
  if (!path || !note) return <p class="muted pad">{t('Keine Notiz offen.')}</p>;
  const out = ws.view.outgoing(path);
  const linked = new Set(out.flatMap((l) => (l.path ? [l.path] : [])));
  const mentions = unlinkedMentions(path, note.content, [...ws.notes.values()].map((n) => ({ path: n.path, aliases: ws.view.aliases(n.path) })), linked);
  const link = async (target: string, name: string): Promise<void> => {
    const cur = ws.notes.get(path);
    if (!cur) return;
    const next = linkMention(cur.content, name, noteName(target));
    if (next === cur.content) return;
    try {
      const r = await ws.source.save(path, next, cur.rev);
      if (!r.ok) return say(t('Die Notiz hat sich gerade geändert. Bitte noch einmal versuchen.'));
      await ws.refresh();
    } catch {
      say(t('Verlinken nicht möglich.'));
    }
  };
  return (
    <div class="pane-body">
      <h3>{t('Links')} <span class="n">{out.length}</span></h3>
      {out.length === 0 && <p class="muted tiny">{t('Diese Notiz verweist auf nichts.')}</p>}
      <ul class="plain">
        {out.map((l) => (
          <li key={l.target}>
            {l.path
              ? <button class="link" data-preview={l.path} onClick={(e) => l.path && ws.open(l.path, e.ctrlKey || e.metaKey)}>{noteName(l.path)}</button>
              : <button class="link unresolved" title={t('Gibt es noch nicht: anlegen')} onClick={() => onOpenMissing(l.target)}>{l.target}</button>}
          </li>
        ))}
      </ul>
      <h3>{t('Unverlinkte Erwähnungen')} <span class="n">{mentions.length}</span></h3>
      {mentions.length === 0 && <p class="muted tiny">{t('Keine.')}</p>}
      <ul class="plain">
        {mentions.map((m) => (
          <li key={m.path}>
            <button class="link" data-preview={m.path} title={m.path} onClick={(e) => ws.open(m.path, e.ctrlKey || e.metaKey)}>{noteName(m.path)}</button> <span class="tiny muted">×{m.count}</span>
            {canWrite && note.write && <button class="small" title={m.path} onClick={() => void link(m.path, m.name)}>{t('Verlinken')}</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
