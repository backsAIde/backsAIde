import { noteName } from '@backsaide/core';
import { explainQuery, type SortOrder } from '@backsaide/core';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { SORT_LABELS, fuzzy, marked, parse, searchLocal, searchRemote, type SearchOutcome } from './search.js';
import { outline } from './derived.js';
import { useWorkspace, type Workspace } from './state.js';
import type { Command } from './commands.js';
import { t as tr } from '../i18n.js';

/** The right sidebar: links of the open note (backlinks and outgoing), its outline, and the tags of the vault. */

export function LinksPane({ ws, onOpenMissing, path: fixed }: { ws: Workspace; onOpenMissing(target: string): void; path?: string | null }) {
  useWorkspace(ws);
  // Follows the note with the focus (also while a graph or PDF tab is active: linked view, 6.5).
  const path = fixed ?? ws.current ?? ws.focused;
  if (!path) return <p class="muted pad">{tr('Keine Notiz offen.')}</p>;
  const back = ws.view.backlinks(path);
  const out = ws.view.outgoing(path);
  return (
    <div class="pane-body">
      <h3>{tr('Rückverweise')} <span class="n">{back.length}</span></h3>
      {back.length === 0 && <p class="muted tiny">{tr('Keine Notiz verweist hierher.')}</p>}
      <ul class="plain">
        {back.map((b) => (
          <li key={b.path}>
            <button class="link" data-preview={b.path} onClick={(e) => ws.open(b.path, e.ctrlKey || e.metaKey)}>{noteName(b.path)}</button>
            {b.lines.slice(0, 3).map((l) => <div key={l.line} class="tiny muted ctx">{l.text}</div>)}
          </li>
        ))}
      </ul>
      <h3>{tr('Ausgehende Links')} <span class="n">{out.length}</span></h3>
      {out.length === 0 && <p class="muted tiny">{tr('Diese Notiz verweist auf nichts.')}</p>}
      <ul class="plain">
        {out.map((l) => (
          <li key={l.target}>
            {l.path
              ? <button class="link" data-preview={l.path} onClick={(e) => l.path && ws.open(l.path, e.ctrlKey || e.metaKey)}>{noteName(l.path)}</button>
              : <button class="link unresolved" title={tr('Gibt es noch nicht: anlegen')} onClick={() => onOpenMissing(l.target)}>{l.target}</button>}
            {l.embed && <span class="tiny muted"> {tr('(eingebettet)')}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function OutlinePane({ ws, onJump, onBookmark }: { ws: Workspace; onJump(line: number, path: string): void; onBookmark?(path: string, heading: string): void }) {
  useWorkspace(ws);
  const path = ws.current ?? ws.focused;
  const n = path ? ws.notes.get(path) : undefined;
  if (!n) return <p class="muted pad">{tr('Keine Notiz offen.')}</p>;
  const hs = outline(n.content);
  if (hs.length === 0) return <p class="muted pad">{tr('Keine Überschriften.')}</p>;
  const min = Math.min(...hs.map((h) => h.level));
  return (
    <div class="pane-body"><ul class="plain outline" aria-label={tr('Gliederung')}>
      {hs.map((h) => <li key={h.line} style={{ paddingLeft: `${(h.level - min) * 12}px` }}><button class="link" onClick={() => onJump(h.line, n.path)}>{h.text || tr('(leer)')}</button>{onBookmark && <button class="icon small ghost" title={tr('Diese Überschrift als Lesezeichen')} aria-label={tr('Diese Überschrift als Lesezeichen')} onClick={() => onBookmark(n.path, h.text)}>☆</button>}</li>)}
    </ul></div>
  );
}

export function TagsPane({ ws, onRename, canRename }: { ws: Workspace; onRename?(tag: string): void; canRename?: boolean }) {
  useWorkspace(ws);
  const [pick, setPick] = useState<string | null>(null);
  const tags = ws.view.tags();
  if (tags.length === 0) return <p class="muted pad">{tr('Keine Tags.')}</p>;
  return (
    <div class="pane-body">
      <ul class="plain tags">
        {tags.map((t) => (
          <li key={t.tag} style={{ paddingLeft: `${(t.tag.split('/').length - 1) * 12}px` }}>
            <button class={`link ${pick === t.tag ? 'on' : ''}`} aria-expanded={pick === t.tag} onClick={() => setPick(pick === t.tag ? null : t.tag)}>#{t.tag.split('/').pop()}</button> <span class="n">{t.count}</span>{canRename && onRename && <button class="icon small ghost" title={tr('Tag umbenennen')} aria-label={tr('Tag #{tag} umbenennen', { tag: t.tag })} onClick={() => onRename(t.tag)}>✎</button>}
            {pick === t.tag && (
              <ul class="plain">
                {ws.view.withTag(t.tag).map((p) => <li key={p}><button class="link" onClick={() => ws.open(p)}>{noteName(p)}</button></li>)}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Search view (6.4): Obsidian's search syntax on the notes of the page (core/query), regular expressions on the
 * server; match case, sort order, a fuzzy mode in the spirit of Omnisearch, the parsed search explained, and the
 * matching lines with the matches highlighted (Preact text nodes, never HTML).
 */
export function SearchPane({ ws, query, onQuery, onBookmark, functions = [], onFunction }: { ws: Workspace; query: string; onQuery(q: string): void; onBookmark?(q: string): void; functions?: Command[]; onFunction?(id: string): void }) {
  useWorkspace(ws);
  const [sort, setSort] = useState<SortOrder>('name-asc');
  const [matchCase, setMatchCase] = useState(false);
  const [fuzzyMode, setFuzzy] = useState(false);
  const [explain, setExplain] = useState(false);
  const [remote, setRemote] = useState<{ key: string; out: SearchOutcome } | null>(null);
  const q = query.trim();
  const local = useMemo(() => (fuzzyMode ? null : searchLocal(ws, q, { sort, matchCase })), [ws, ws.view, q, sort, matchCase, fuzzyMode]);
  const key = `${ws.source.vault.id}\n${q}\n${sort}\n${matchCase ? 1 : 0}\n${ws.rev}`;
  useEffect(() => {
    if (local?.kind !== 'remote') return;
    let live = true;
    const t = window.setTimeout(() => void searchRemote(ws.source.vault.id, q, { sort, matchCase }).then((out) => live && setRemote({ key, out })), 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [key, local?.kind]);
  const out: SearchOutcome | null = local?.kind === 'remote' ? (remote?.key === key ? remote.out : null) : local;
  const fuzzyHits = fuzzyMode && q ? fuzzy(ws, q) : [];
  const parsed = explain && q && !fuzzyMode ? parse(q) : null;
  const open = (path: string, line?: number) => {
    ws.open(path);
    if (line !== undefined) window.setTimeout(() => window.dispatchEvent(new CustomEvent('bsa-jump', { detail: line })), 50);
  };
  const count = fuzzyMode ? fuzzyHits.length : out?.kind === 'result' ? out.result.total : 0;
  return (
    <div class="pane-body search-pane">
      <input type="search" class="search" aria-label={tr('In allen Notizen suchen')} placeholder={fuzzyMode ? tr('Unscharf suchen …') : tr('Suchen … (tag:#x, file:, [eigenschaft:wert], /regex/)')} value={query} onInput={(e) => onQuery(e.currentTarget.value)} data-search />
      <div class="search-opts" role="group" aria-label={tr('Suchoptionen')}>
        <button class={`icon small ${matchCase ? 'on' : ''}`} aria-pressed={matchCase} title={tr('Groß- und Kleinschreibung beachten')} disabled={fuzzyMode} onClick={() => setMatchCase(!matchCase)}>Aa</button>
        <button class={`icon small ${fuzzyMode ? 'on' : ''}`} aria-pressed={fuzzyMode} title={tr('Unscharf suchen (Tippfehler erlaubt)')} onClick={() => setFuzzy(!fuzzyMode)}>≈</button>
        <button class={`icon small ${explain ? 'on' : ''}`} aria-pressed={explain} title={tr('Suche erklären')} disabled={fuzzyMode} onClick={() => setExplain(!explain)}>?</button>
        {onBookmark && <button class="icon small" title={tr('Suche als Lesezeichen')} aria-label={tr('Suche als Lesezeichen')} disabled={!q} onClick={() => onBookmark(q)}>☆</button>}
        <select aria-label={tr('Sortierung')} value={sort} disabled={fuzzyMode} onChange={(e) => setSort(e.currentTarget.value as SortOrder)}>
          {SORT_LABELS.map(([v, label]) => <option key={v} value={v}>{tr(label)}</option>)}
        </select>
      </div>
      {/* 8.6.0: one search for everything: functions and single settings that fit the words, above the notes. */}
      {functions.length > 0 && onFunction && (
        <section class="search-functions" aria-label={tr('Funktionen')}>
          <h4 class="tiny muted">{tr('Funktionen')}</h4>
          <ul class="plain">
            {functions.map((c) => (
              <li key={c.id}><button class="link" data-function={c.id} onClick={() => onFunction(c.id)}>{c.name}</button>{c.where && <span class="tiny muted"> · {c.where}</span>}</li>
            ))}
          </ul>
          <h4 class="tiny muted">{tr('Notizen')}</h4>
        </section>
      )}
      {parsed && <p class="tiny muted explain">{'error' in parsed ? parsed.error : tr('Verstanden als: {q}', { q: explainQuery(parsed.root) })}</p>}
      {q && out?.kind === 'error' && !fuzzyMode && <p class="tiny warn" role="alert">{out.message}</p>}
      {q && local?.kind === 'remote' && !out && <p class="tiny muted" role="status">{tr('Suche auf dem Server …')}</p>}
      {q && (fuzzyMode || out?.kind === 'result') && <p class="tiny muted" role="status">{count === 1 ? tr('1 Treffer') : tr('{n} Treffer', { n: count })}</p>}
      <ul class="plain results">
        {!fuzzyMode && out?.kind === 'result' && out.result.hits.map((h) => (
          <li key={h.path}>
            <button class="link" data-preview={h.path} onClick={(e) => (e.ctrlKey || e.metaKey ? ws.open(h.path, true) : open(h.path))} title={h.path}>
              <Marked text={noteName(h.path)} ranges={shift(h.pathRanges, h.path.length - h.path.slice(h.path.lastIndexOf('/') + 1).length)} />
            </button>
            {h.snippets.map((s) => (
              <button key={s.line} class="snippet tiny" onClick={() => open(h.path, s.line)}><Marked text={s.text} ranges={s.ranges} /></button>
            ))}
          </li>
        ))}
        {fuzzyMode && fuzzyHits.map((h) => (
          <li key={h.path}>
            <button class="link" onClick={() => open(h.path)} title={h.path}>{noteName(h.path)}</button>
            {h.snippet && <button class="snippet tiny" onClick={() => open(h.path)}><Marked text={h.snippet.text} ranges={h.snippet.ranges} /></button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ranges of the path moved to the file name (the part before is not shown; ranges outside it are dropped). */
function shift(ranges: [number, number][], by: number): [number, number][] {
  return ranges.map(([a, b]) => [a - by, b - by] as [number, number]).filter(([a, b]) => b > 0 && a >= 0);
}

function Marked({ text, ranges }: { text: string; ranges: readonly (readonly [number, number])[] }) {
  return <>{marked(text, ranges).map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</>;
}
