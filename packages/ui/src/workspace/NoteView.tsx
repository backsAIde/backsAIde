import { MODULE_OFF, mod, moduleOfKind } from '../app/modules.js';
import { baseToAnsicht, importJsonCanvas, isBoard, isJsonCanvasPath, isPinnwandPath, noteName, serializePinnwand } from '@backsaide/core';
import { LazyBoard as PinnwandView } from '../pinnwand/lazy.js';
import { LazyBaseView as BaseView, LazyBoardView as BoardView } from '../bases/lazy.js';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ApiError, nativeBridge } from '../api.js';
import { Icon, type IconName } from '../icons.js';
import { Confirm, useConfirm, when, type Say } from '../common.js';
import type { ViewMode, VaultPrefs } from '../settings-model.js';
import { wordCount } from './derived.js';
import { blockResults, onBlockResults, runBlock } from './search.js';
import { engineNow, loadEngine, type Engine } from './engine-loader.js';
import type { CollabInfo, CollabSession, EditorHandle, RenderContext } from '../engine/index.js';
import { Properties } from './Properties.js';
import { keptName } from './offline.js';
import type { NoteRec, VersionInfo } from './source.js';
import { useWorkspace, type Workspace } from './state.js';
import { internalClasses, noteClasses } from './tools65.js';
import { fmt, t as tr } from '../i18n.js';
import { branded } from '../app/brand.js';
import { ExtStatus, useHost } from '../ext/components.js';
import { vaultPeople } from '../bases/client.js';

/**
 * One open note: properties on top, then the editor (live preview or source) or the reading view.
 *
 * In the browser (6.2) the note is live: the editor works on the shared Yjs document of the note (`CollabSession`),
 * everybody sees the others' changes and cursors at once, the server writes the text back and keeps versions at rest.
 * The status bar shows the connection and who else is in the note. In the Android app (6.3) the same live document
 * syncs in short HTTP rounds through the app and is kept in its encrypted store, so it can be edited offline. When no
 * live connection comes up (a proxy without WebSockets) or a note is too large for it, saving works as in 5.x: a short pause after typing, with the revision
 * the text is based on (`baseRev`); the server merges a stale base three ways and refuses only overlapping changes
 * (then the person's text is kept as a conflict copy).
 */

export interface NoteActions {
  openLink(link: string, from: string, newTab: boolean): void;
  openTag(tag: string): void;
  rename(path: string): void;
  /** 9.0.0 (design audit P3.7): create a note at this path (a tab whose note is gone); missing without write access. */
  createNote?: ((path: string) => void) | undefined;
  /** 6.5: the note's menu (file recovery, bookmark, composer, PDF export, linked views, splits) and PDF links. */
  more?: (path: string) => { label: string; run(): void }[];
  openPdf?(url: string, name: string, newTab: boolean): void;
  /** The editor of the note with the focus (note composer: extract the selection). */
  editorReady?(path: string, handle: EditorHandle | null): void;
  /** 6.6: slash commands in the editor (the commands that may run now, and running one). */
  slash?: { list(): { id: string; name: string }[]; run(id: string): void };
  say: Say;
}

const SAVE_MS = 700;
const RETRY_MS = 5000;
/** Without a first sync after this long, the note falls back to saving over REST. */
const LIVE_WAIT_MS = 6000;

/** German keys; translated where shown (a module constant must not call tr() at import time). */
const ENDED: Record<number, string> = {
  4401: 'Abgemeldet',
  4402: 'Server vor 7.0: nur lesen',
  4403: 'Keine Berechtigung',
  4404: 'Notiz entfernt',
  4413: 'Zu groß für die Live-Bearbeitung',
  4400: 'Verbindung abgelehnt',
  4499: 'Auf dem Server neu aufgebaut',
};

/** 9.0.0 (app audit P2.10): the symbol of each button of the formatting bar (the link keeps its "[[ ]]"). */
const FORMAT_ICON: Partial<Record<string, IconName>> = {
  undo: 'undo', redo: 'redo', tag: 'hash', bold: 'bold', italic: 'italic', heading: 'heading', list: 'list', task: 'check-square', outdent: 'outdent', indent: 'indent', done: 'keyboard-off',
};

function liveLabel(info: CollabInfo | null): string {
  if (!info) return tr('Verbinde …');
  if (info.state === 'online') return tr('Live');
  if (info.state === 'connecting') return tr('Verbinde …');
  // 9.0.0 (app audit P3.1): where the changes are, in words a person checks: on the phone (app) or in this window.
  if (info.state === 'offline') return nativeBridge() ? tr('Offline, auf dem Handy gespeichert') : tr('Offline, Änderungen werden nachgeholt');
  const ended = ENDED[info.ended];
  return ended ? tr(ended) : tr('Getrennt');
}

/** What the renderer needs from the vault (links, attachments, embedded notes). */
export function renderContext(ws: Workspace, from: string, files: { hash: string; name: string }[]): RenderContext {
  return {
    resolve: (t) => ws.view.resolve(t, from),
    fileUrl: (h) => ws.source.fileUrl(h),
    fileByName: (name) => {
      const base = name.split('/').pop()?.toLowerCase() ?? '';
      const f = files.find((x) => x.name.toLowerCase() === base);
      return f ? ws.source.fileUrl(f.hash) : null;
    },
    noteText: (p) => ws.notes.get(p)?.content ?? null,
    query: (q) => blockResults(ws, q, from),
    bases: true,
    self: from,
  };
}

export function NoteView({ ws, path, prefs, readOnly, files, actions, mode, onMode }: { ws: Workspace; path: string; prefs: VaultPrefs; readOnly: boolean; files: { hash: string; name: string }[]; actions: NoteActions; mode: ViewMode; onMode(m: ViewMode): void }) {
  useWorkspace(ws);
  const note = ws.notes.get(path);
  // 7.5.0: load the vault's members early, so `@` in a task line has names at the first key.
  useEffect(() => { vaultPeople(ws.source.vault.id); }, [ws.source.vault.id]);
  const [engine, setEngine] = useState<Engine | null>(engineNow());
  const [state, setState] = useState<'saved' | 'saving' | 'dirty' | 'error' | 'queued'>('saved');
  const [text, setText] = useState(note?.content ?? '');
  const [versions, setVersions] = useState<VersionInfo[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [addProp, setAddProp] = useState(false);
  const base = useRef<number | null>(note?.rev ?? null);
  const draft = useRef(note?.content ?? '');
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorHandle | null>(null);
  // Search results of `query` blocks (6.4): server answers for regex searches arrive later; other notes change.
  const [blockTick, setBlockTick] = useState(0);
  useEffect(() => onBlockResults(() => {
    setBlockTick((n) => n + 1);
    editor.current?.refreshPreview();
  }), []);
  // "Ausführen" on a regex `query` block (review 6.4c, F2): runs only on the person's click.
  useEffect(() => {
    const on = (e: MouseEvent): void => {
      const b = (e.target as HTMLElement | null)?.closest?.('[data-run-query]');
      if (!(b instanceof HTMLElement)) return;
      e.preventDefault();
      runBlock(ws.source.vault.id, b.dataset.runQuery ?? '');
    };
    window.addEventListener('click', on);
    return () => window.removeEventListener('click', on);
  }, [ws]);
  const notesView = ws.view;
  useEffect(() => {
    if (editor.current && /^[^\S\n]*(`{3,}|~{3,})[^\S\n]*query[^\S\n]*$/m.test(editor.current.text())) editor.current.refreshPreview();
  }, [notesView]);
  // Live (6.2): the session of this note, its status, whether it synced once, and a counter that rebuilds the editor
  // when the server holds a different document.
  const [fallback, setFallback] = useState(false);
  // 6.8: a Pinnwand runs its own live session (maps, not text); an Obsidian canvas file is shown, not edited.
  const isPinnwand = isPinnwandPath(path);
  const isJsonCanvas = isJsonCanvasPath(path);
  const useLive = ws.source.live && !!note?.id && !fallback && !isPinnwand && !isJsonCanvas;
  const session = useRef<CollabSession | null>(null);
  const licenceSaid = useRef(false);
  const [info, setInfo] = useState<CollabInfo | null>(null);
  const [ready, setReady] = useState(false);
  const [gen, setGen] = useState(0);
  const canWrite = !readOnly && (note?.write ?? false) && (!useLive || (info?.role === 'editor' && info.state !== 'closed'));
  // Offline in the app with a note never opened on this device: nothing to edit until it was synced once.
  const noLocalDoc = useLive && !ready && info?.state === 'offline';
  const effective0: ViewMode = !noLocalDoc && (canWrite || (useLive && !ready && !readOnly && (note?.write ?? false))) ? mode : 'read';
  // 6.7: a view file shows its view unless its text is edited in the source view. 6.8: the own `.ansicht` (JSON); an
  // Obsidian `.base` is only shown (and can be converted), never edited.
  const isObsidianBase = /\.base$/i.test(path);
  const isBase = isObsidianBase || /\.ansicht$/i.test(path);
  const effective: ViewMode = (isBase && effective0 === 'live') || isObsidianBase || isPinnwand || isJsonCanvas ? 'read' : effective0;

  useEffect(() => {
    if (!engine) void loadEngine().then(setEngine);
  }, [engine]);

  const save = async (content: string): Promise<void> => {
    const n = ws.notes.get(path);
    setState('saving');
    try {
      const r = await ws.source.save(path, content, base.current);
      if (r.ok) {
        base.current = r.rev;
        if (draft.current === content) dirty.current = false;
        ws.put({ id: n?.id ?? null, path, content, rev: r.rev, updatedAt: new Date().toISOString(), write: true });
        setState(dirty.current ? 'dirty' : r.queued ? 'queued' : 'saved');
        // A merged save changed the text on the server: the feed brings the merged text.
        if (r.merged) void ws.refresh();
        return;
      }
      // Overlapping change: keep the person's text as a copy, show the server's text.
      const copy = r.copy ?? `${path.replace(/\.md$/, '')} (Konflikt ${new Date().toLocaleString('de-DE').replace(/[/:]/g, '-')}).md`;
      if (!r.copy) await ws.source.save(copy, content, null).catch(() => undefined);
      actions.say(tr('Jemand hat zeitgleich an derselben Stelle geändert. Deine Fassung ist als „{n}“ gesichert.', { n: noteName(copy) }));
      dirty.current = false;
      if (r.current) {
        base.current = r.current.rev;
        draft.current = r.current.content;
        setText(r.current.content);
        editor.current?.replace(r.current.content);
        ws.put(r.current);
      }
      setState('saved');
      void ws.refresh();
    } catch (e) {
      setState('error');
      if (e instanceof ApiError && (e.status === 401 || e.status === 402 || e.status === 403 || e.status === 404)) {
        actions.say(e.status === 402 ? tr('Der Server lehnt das Schreiben ab (Lizenzsperre eines Servers vor Version 7.0). Bitte den Server aktualisieren. Die Änderung ist nicht gespeichert.') : tr('Speichern abgelehnt: Du darfst diese Notiz nicht ändern.'));
        return;
      }
      actions.say(tr('Speichern nicht möglich. Es wird gleich erneut versucht.'));
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void save(draft.current), RETRY_MS);
    }
  };

  const changed = (t: string): void => {
    if (session.current) {
      setText(t);
      return;
    }
    draft.current = t;
    dirty.current = true;
    setText(t);
    setState('dirty');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(draft.current), SAVE_MS);
  };

  // Save at once when the note is closed or the page goes away.
  useEffect(() => {
    const flush = (): void => {
      if (dirty.current && !session.current) void save(draft.current);
    };
    // 7.4.4: while a change is unsaved or still being saved, the browser asks before the page is closed or reloaded.
    const warn = (e: BeforeUnloadEvent): void => {
      if (!dirty.current || session.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', warn);
      window.clearTimeout(timer.current);
      flush();
    };
  }, [path]);

  // The live session of the note (6.2).
  useEffect(() => {
    if (!engine || !useLive || !note?.id) return;
    setReady(false);
    let everSynced = false;
    const s = engine.liveSession(ws.source.vault.id, note.id, {
      changed: (i) => {
        setInfo(i);
        if (i.synced) everSynced = true;
        if (i.synced || i.local) setReady(true);
        // Licence refusal of a server before 7.0 (review 6.3b M4): the offline changes stay on the phone.
        if (i.ended === 4402 && !licenceSaid.current) {
          licenceSaid.current = true;
          actions.say(tr('Der Server lehnt das Schreiben ab (Lizenzsperre eines Servers vor Version 7.0). Bitte den Server aktualisieren. Die Notiz ist bis dahin nur lesbar; deine Offline-Änderungen bleiben auf dem Gerät.'));
        }
        // Too large for live editing (review 6.2, IND-2): saving goes over REST again, with the server's text (offline
        // changes of the app are saved as a copy first, see rescue below; review 6.3b M3).
        if (i.ended === 4413) {
          actions.say(tr('Diese Notiz ist zu groß für die Live-Bearbeitung. Sie wird ab jetzt normal gespeichert; gleichzeitiges Schreiben mit anderen geht hier nicht.'));
          void ws.refresh().catch(() => undefined).finally(() => {
            const n = ws.notes.get(path);
            if (n) {
              draft.current = n.content;
              base.current = n.rev;
            }
            setFallback(true);
          });
        }
      },
      // After (re)connecting: fetch what changed in the vault meanwhile, by change number.
      catchUp: (rev) => {
        // Offline again meanwhile: the next reconnect catches up.
        if (rev > ws.rev) void ws.refresh().catch(() => undefined);
      },
      text: (t) => setText(t),
      replaced: (local, had) => {
        setGen((g) => g + 1);
        // The browser (nothing kept): the text of the open editor as a copy. In the app `rescue` did it already.
        if (had && local.trim() !== '') {
          void ws.source.keepCopy(path, local)
            .then((at) => actions.say(at ? tr('Die Notiz wurde auf dem Server neu aufgebaut. Deine Offline-Änderungen sind als {n} gesichert.', { n: keptName(at, ws.source.vault) }) : tr('Die Notiz wurde auf dem Server neu aufgebaut. Deine Offline-Änderungen ließen sich nicht als Kopie sichern (keine Verbindung oder kein Recht).')));
        }
      },
      // The app keeps changes the server refused (6.4): their text as a copy, once; only then they leave the phone.
      rescue: async (local, code) => {
        if (local.trim() === '') return true;
        const at = await ws.source.keepCopy(path, local);
        const why = code === 4403 ? tr('Du darfst diese Notiz nicht mehr ändern.') : code === 4404 ? tr('Die Notiz gibt es auf dem Server nicht mehr.') : code === 4413 ? tr('Die Notiz ist zu groß für die Live-Bearbeitung.') : tr('Der Server hat deine Offline-Änderungen nicht übernommen.');
        if (at) actions.say(`${why} ${tr('Deine Offline-Änderungen sind als {n} gesichert.', { n: keptName(at, ws.source.vault) })}`);
        else actions.say(`${why} ${tr('Deine Offline-Änderungen bleiben auf diesem Gerät gesichert, bis sie sich als Kopie speichern lassen.')}`);
        return at !== null;
      },
    }, path);
    // Who this is, the server says itself; the page only tells where its cursor is.
    s.awareness.setLocalState({ cursor: null });
    session.current = s;
    setText(s.text.toString());
    const wait = window.setTimeout(() => {
      // Only when the live connection never came up (a proxy without WebSockets); a note that was live and is offline
      // now stays live and catches up later.
      if (!everSynced && !s.info.local && s.info.ended === 0 && !(nativeBridge() && s.info.state === 'offline')) setFallback(true);
    }, LIVE_WAIT_MS);
    return () => {
      window.clearTimeout(wait);
      s.destroy();
      if (session.current === s) session.current = null;
      setInfo(null);
      setReady(false);
    };
  }, [engine, useLive, note?.id]);
  // 9.0.0 (design audit F2): when the live note is ready, the counter starts from its text (it showed "0 Wörter" until
  // the first own keystroke when the first sync brought no change event).
  useEffect(() => {
    if (ready && session.current) setText(session.current.textNow());
  }, [ready]);

  // A newer version from the server: taken over when nothing is unsaved (not live: there Yjs brings every change).
  useEffect(() => {
    if (session.current || useLive) return;
    if (!note || note.rev === base.current || dirty.current) return;
    base.current = note.rev;
    draft.current = note.content;
    setText(note.content);
    editor.current?.replace(note.content);
  }, [note?.rev]);

  // The editor (live preview or source).
  useEffect(() => {
    if (!engine || !host.current || effective === 'read') return;
    const s = session.current;
    if (useLive && (!s || !ready)) return;
    const h = engine.createEditor(host.current, {
      ...(useLive && s ? { collab: { text: s.text, awareness: s.awareness } } : {}),
      text: draft.current,
      mode: effective,
      readOnly: !canWrite,
      spellcheck: prefs.spellcheck,
      label: tr('Text der Notiz {n}', { n: noteName(path) }),
      host: {
        notes: () => [...ws.notes.values()].map((n) => ({ path: n.path, name: noteName(n.path), aliases: ws.view.aliases(n.path) })),
        anchors: (target) => {
          const to = target === '' ? path : ws.view.resolve(target, path);
          const m = to ? ws.view.meta(to) : null;
          return { headings: m?.headings.map((x) => x.text) ?? [], blocks: m?.blocks.map((b) => b.id) ?? [] };
        },
        tags: () => ws.view.tags().map((t) => t.tag),
        // 7.5: `@` in a task line suggests the vault's members (Aufgaben zuweisen).
        people: () => vaultPeople(ws.source.vault.id),
        resolves: (t) => ws.view.resolve(t, path) !== null,
        renderBlock: (src) => engine.renderMarkdown(src, renderContext(ws, path, files)),
        open: (link, newTab) => actions.openLink(link, path, newTab),
        openTag: (t) => actions.openTag(t),
        changed,
        files: (list, at) => void attach(list, at),
        ...(actions.slash ? { commands: actions.slash.list, runCommand: actions.slash.run } : {}),
        // 6.9: completions and decorations of extensions (range lists; the page draws them).
        extComplete: (before) => ws.ext?.complete(path, before) ?? Promise.resolve(null),
        extDecorate: (text) => ws.ext?.decorate(path, text) ?? Promise.resolve([]),
      },
    });
    editor.current = h;
    actions.editorReady?.(path, h);
    return () => {
      editor.current = null;
      actions.editorReady?.(path, null);
      h.destroy();
    };
  }, [engine, effective, path, canWrite, ready, gen, useLive]);

  // Outline and links to a heading: jump to a line of the note.
  useEffect(() => {
    const on = (e: Event): void => {
      // 6.5: several notes may be open side by side; a jump with a path is only for that note.
      const d = (e as CustomEvent<number | { line: number; path: string }>).detail;
      if (typeof d === 'object' && d.path !== path) return;
      const line = typeof d === 'number' ? d : d.line;
      const ed = editor.current;
      if (ed) {
        const doc = ed.view.state.doc;
        const l = doc.line(Math.max(1, Math.min(line + 1, doc.lines)));
        ed.view.dispatch({ selection: { anchor: l.from }, scrollIntoView: true });
        // 9.0.0: the jump comes a moment after the click; a dialog opened in between (quick switcher) keeps the focus,
        // or the next keys would go into the note behind it.
        if (!document.querySelector('[aria-modal="true"]')) ed.focus();
      } else (article.current ?? document).querySelector<HTMLElement>(`[data-line="${line}"]`)?.scrollIntoView({ block: 'start' });
    };
    window.addEventListener('bsa-jump', on);
    return () => window.removeEventListener('bsa-jump', on);
  }, [path]);
  const article = useRef<HTMLElement>(null);

  const attach = async (list: File[], at: number): Promise<void> => {
    for (const f of list) {
      try {
        const info = await ws.source.upload(f, path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
        const name = info.name.replace(/[[\]\r\n]+/g, ' ').trim() || 'Datei';
        const snippet = `${info.inline ? '!' : ''}[${name}](bsa:${info.hash})\n`;
        editor.current?.insert(snippet, at);
        at += snippet.length;
      } catch (e) {
        actions.say(e instanceof ApiError && e.status === 413 ? tr('„{n}“ ist zu groß für den Server.', { n: f.name }) : e instanceof ApiError && e.status === 507 ? (e.code === 'vault_full' ? tr('Dieser Tresor hat seine Grenze für Anhänge erreicht. Lösche alte Anhänge oder bitte einen Admin, die Grenze zu erhöhen.') : tr('Der Speicher des Servers für Anhänge ist voll.')) : tr('„{n}“ konnte nicht angehängt werden.', { n: f.name }));
      }
    }
  };

  const board = useMemo(() => !isBase && isBoard(text), [isBase, text]);
  const html = useMemo(() => (engine && effective === 'read' && !isBase && !board && !isPinnwand && !isJsonCanvas ? engine.renderMarkdown(text, renderContext(ws, path, files)) : ''), [engine, effective, text, ws.changeVersion, files, blockTick]);

  // Math, Mermaid and PDF pages of the reading view (6.5).
  const extVersion = useHost(ws.ext);
  useEffect(() => {
    if (engine && effective === 'read') engine.hydrate(article.current);
    // 6.9: code blocks of extensions and their additions to the reading view.
    if (ws.ext && effective === 'read' && article.current) void ws.ext.processReading(article.current, path);
  }, [html, extVersion]);
  // `cssclasses` of the note (6.5): only plain class names, none the app uses itself.
  const classes = useMemo(() => noteClasses(text, internalClasses()).join(' '), [text]);

  const readClick = (e: MouseEvent): void => {
    // 7.4.4: a drag selection that ends on a link or tag selects text; it does not open anything.
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().length > 0) return;
    const t = e.target as HTMLElement;
    const pdf = t.closest<HTMLElement>('[data-pdf-open], .pdf-embed[data-pdf]');
    if (pdf && actions.openPdf) {
      e.preventDefault();
      actions.openPdf(pdf.dataset.pdfOpen ?? pdf.dataset.pdf ?? '', pdf.dataset.name ?? 'PDF', e.ctrlKey || e.metaKey);
      return;
    }
    const link = t.closest<HTMLElement>('[data-link]');
    if (link && !t.closest('.embed-title') && (link.tagName === 'A' || link.classList.contains('internal-link'))) {
      e.preventDefault();
      actions.openLink(link.dataset.link ?? '', path, e.ctrlKey || e.metaKey);
      return;
    }
    const tag = t.closest<HTMLElement>('[data-tag]');
    if (tag) {
      e.preventDefault();
      actions.openTag(tag.dataset.tag ?? '');
    }
  };

  if (!note) {
    const createNote = actions.createNote;
    return (
      <div class="empty-note">
        <p class="muted">{tr('Die Notiz „{n}“ gibt es nicht (mehr).', { n: noteName(path) })}</p>
        {createNote && <button class="primary" onClick={() => createNote(path)}>{tr('Neue Notiz mit diesem Namen')}</button>}
      </div>
    );
  }
  // F2: an empty `text` next to an editor with text is a counter that missed the start: count the editor's text.
  const wc = wordCount(text === '' && editor.current ? editor.current.text() : text);
  // The mobile toolbar: in the app and on touch screens.
  const touch = nativeBridge() !== undefined || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  const label = useLive ? liveLabel(info) : tr({ saved: 'Gespeichert', saving: 'Speichert …', dirty: 'Ungespeichert', error: 'Nicht gespeichert', queued: nativeBridge() ? 'Auf dem Handy gespeichert' : 'Offline gespeichert' }[state]);
  const liveState = useLive ? (info?.state ?? 'connecting') : null;
  return (
    <div class={`note ${prefs.readableWidth ? 'readable' : 'full'} ${classes}`}>
      <div class="notebar" role="toolbar" aria-label={tr('Notiz')}>
        <h1 class="inline-title" title={path}>{noteName(path)}</h1>
        <span class="crumb muted">{path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''}</span>
        <span class={`state ${liveState ? `live-${liveState}` : state}`} role="status" data-live={liveState ?? undefined}>{canWrite || (useLive && info?.state === 'closed') ? label : tr('Nur lesen')}</span>
        {canWrite && !isPinnwand && !isJsonCanvas && !isObsidianBase && (
          <div class="seg" role="group" aria-label={tr('Ansicht')}>
            <button class={effective === 'live' ? 'on' : ''} aria-pressed={effective === 'live'} onClick={() => onMode('live')}>{tr('Bearbeiten')}</button>
            <button class={effective === 'source' ? 'on' : ''} aria-pressed={effective === 'source'} onClick={() => onMode('source')}>{tr('Quelltext')}</button>
            <button class={mode === 'read' ? 'on' : ''} aria-pressed={mode === 'read'} onClick={() => onMode('read')}>{tr('Lesen')}</button>
          </div>
        )}
        <MoreMenu items={[
          { label: tr('Versionen'), run: () => void ws.source.versions(note).then(setVersions).catch(() => actions.say(tr('Versionen nicht erreichbar.'))) },
          ...(actions.more?.(path) ?? []),
          // 6.9: menu entries of extensions (file menu of the note; editor entries while editing).
          ...(ws.ext?.commands('file').map((c) => ({ label: c.name, run: () => c.run(path) })) ?? []),
          ...(effective !== 'read' ? (ws.ext?.commands('editor').map((c) => ({ label: c.name, run: () => c.run(path) })) ?? []) : []),
          ...(canWrite && ws.source.canMove ? [{ label: tr('Umbenennen oder verschieben'), run: () => actions.rename(path) }] : []),
          ...(canWrite ? [{ label: tr('Eigenschaft hinzufügen'), run: () => setAddProp(true) }] : []),
          ...(canWrite ? [{ label: tr('In den Papierkorb'), run: () => setConfirmDelete(true), danger: true }] : []),
        ]} />
      </div>
      {prefs.showProperties && !isBase && !isPinnwand && !isJsonCanvas && <Properties text={text} readOnly={!canWrite} adding={addProp} onAdded={() => setAddProp(false)} onChange={(t) => {
        if (editor.current) editor.current.replace(t);
        else session.current?.setText(t);
        changed(t);
      }} />}
      {!mod(moduleOfKind(isPinnwand || isJsonCanvas ? 'pinnwand' : isBase ? 'base' : undefined))
        ? <div class="pad"><p class="muted">{tr(MODULE_OFF)}</p>{text ? <pre class="module-off-source">{text}</pre> : null}</div>
        : isPinnwand
        ? <PinnwandView ws={ws} path={path} files={files} canWrite={!readOnly && (note.write ?? false)} say={actions.say} openLink={(p, newTab) => actions.openLink(p, path, newTab)} />
        : isJsonCanvas
        ? <JsonCanvasView ws={ws} path={path} files={files} canWrite={!readOnly} say={actions.say} openLink={(p, newTab) => actions.openLink(p, path, newTab)} />
        : isObsidianBase
        ? <div class="pw-canvas-file">
          <div class="pw-canvas-hint" role="note">
            <span>{branded(tr('Obsidian-Base: backsAIde zeigt sie nur an und speichert Ansichten im eigenen Format.'))}</span>
            {!readOnly && <button type="button" class="primary" data-convert-base onClick={() => void convertBase(ws, path, actions.say)}>{tr('In Ansicht umwandeln')}</button>}
          </div>
          <BaseView ws={ws} path={path} self={path} full say={actions.say} />
        </div>
        : effective === 'read' && isBase
        ? <BaseView ws={ws} path={path} self={path} full say={actions.say} />
        : effective === 'read' && board
        ? <BoardView text={text} canWrite={canWrite} onChange={(t) => {
          if (editor.current) editor.current.replace(t);
          else session.current?.setText(t);
          changed(t);
        }} />
        : effective === 'read'
        ? (engine ? <article class="reading markdown-rendered markdown-preview-view" ref={article} onClick={readClick} dangerouslySetInnerHTML={{ __html: html }} /> : <p class="muted">{tr('Lade …')}</p>)
        : <div class="editor-host markdown-source-view" ref={host}>{(!engine || (useLive && !ready)) && <p class="muted">{engine ? tr('Verbinde …') : tr('Editor lädt …')}</p>}</div>}
      {engine && effective !== 'read' && canWrite && touch && (
        // 9.0.0 (app audit P2.10): symbols instead of letters; the bar scrolls sideways with a fade at the edge.
        <div class="mobile-toolbar" role="toolbar" aria-label={tr('Formatieren')}>
          {engine.TOOLBAR.map((t) => (
            // pointerdown without default: the editor keeps the focus, the keyboard stays open.
            <button key={t.id} type="button" title={tr(t.title)} aria-label={tr(t.title)} onPointerDown={(e) => e.preventDefault()} onClick={() => editor.current?.command(t.id)}>{(() => { const ic = FORMAT_ICON[t.id]; return ic ? <Icon name={ic} /> : t.label; })()}</button>
          ))}
        </div>
      )}
      <div class="statusbar muted" aria-live="off">
        <ExtStatus host={ws.ext} />
        {liveState && <span class={`conn ${liveState}`} title={tr('Verbindung')}>{liveLabel(info)}</span>}
        {noLocalDoc && <span class="muted">{tr('Zum Bearbeiten ohne Verbindung die Notiz einmal mit Verbindung öffnen.')}</span>}
        {info?.kept && <span class="kept" role="status">{tr('Offline-Änderungen nur auf diesem Gerät gesichert')}</span>}
        {!useLive && !note.id && <span class="muted">{tr('Offline angelegt, wird übertragen')}</span>}
        {info && info.peers.length > 0 && (
          <span class="peers" aria-label={tr('Ebenfalls in der Notiz: {n}', { n: info.peers.map((p) => p.name).join(', ') })}>
            {info.peers.map((p, i) => <span key={`${p.name}${i}`} class="peer"><span class="dot" style={{ background: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#888' }} />{p.name}</span>)}
          </span>
        )}
        <span class="backlinks-count">{tr('{n} Rückverweise', { n: ws.view.backlinks(path).length })}</span>
        {/* 7.4.4: numbers in the person's language, with even digits so the counter does not jitter while typing. 8.2.4: a
            live note counts only once its text is there (it showed "0 Wörter" right after opening). */}
        {(!useLive || ready) && <span class="wc" style={{ fontVariantNumeric: 'tabular-nums' }}>{tr('{w} Wörter · {c} Zeichen', { w: fmt(wc.words), c: fmt(wc.chars) })}</span>}
      </div>
      {versions && <Versions note={note} list={versions} ws={ws} onClose={() => setVersions(null)} say={actions.say} canWrite={canWrite} />}
      {confirmDelete && <Confirm text={tr('„{n}“ in den Papierkorb legen?', { n: noteName(path) })} okText={tr('In den Papierkorb')} danger onClose={() => setConfirmDelete(false)} onOk={() => {
        window.clearTimeout(timer.current);
        dirty.current = false;
        // Live: the server writes the text back by itself, so the newest revision comes from the feed.
        void (session.current ? ws.refresh().then(() => ws.notes.get(path) ?? note) : Promise.resolve({ ...note, rev: base.current ?? note.rev })).then((n) => ws.source.remove(n)).then((ok) => {
          if (ok) ws.drop(path);
          else actions.say(tr('Löschen nicht möglich: Die Notiz wurde zwischenzeitlich geändert.'));
        }).catch(() => actions.say(tr('Löschen abgelehnt.')));
      }} />}
    </div>
  );
}

/**
 * An Obsidian canvas file (6.8): shown read-only as a board; one click converts it into a Pinnwand next to it (the
 * app's own format). The `.canvas` file stays as it is.
 */
function JsonCanvasView({ ws, path, files, canWrite, say, openLink }: { ws: Workspace; path: string; files: { hash: string; name: string }[]; canWrite: boolean; say(s: string): void; openLink(p: string, newTab: boolean): void }) {
  const note = ws.notes.get(path);
  const convert = async (): Promise<void> => {
    let board: string;
    try {
      board = serializePinnwand(importJsonCanvas(note?.content ?? ''));
    } catch {
      say(tr('Diese Datei ist kein gültiges Obsidian-Canvas.'));
      return;
    }
    const base = path.replace(/\.canvas$/i, '');
    for (let i = 0; i < 50; i++) {
      const target = `${base}${i ? ` ${i + 1}` : ''}.pinnwand`;
      if (ws.notes.has(target)) continue;
      try {
        const r = await ws.source.save(target, board, null);
        if (!r.ok) continue;
        ws.put({ id: null, path: target, content: board, rev: r.rev, updatedAt: new Date().toISOString(), write: true });
        await ws.refresh();
        ws.open(target);
        say(tr('Als Pinnwand „{n}“ gespeichert.', { n: noteName(target) }));
      } catch {
        say(tr('Die Pinnwand konnte nicht angelegt werden.'));
      }
      return;
    }
  };
  return (
    <div class="pw-canvas-file">
      <div class="pw-canvas-hint" role="note">
        <span>{branded(tr('Obsidian-Canvas: backsAIde zeigt es nur an und speichert Pinnwände im eigenen Format.'))}</span>
        {canWrite && <button type="button" class="primary" data-convert onClick={() => void convert()}>{tr('In Pinnwand umwandeln')}</button>}
      </div>
      <PinnwandView ws={ws} path={path} files={files} canWrite={false} say={say} text={note?.content ?? ''} jsonCanvas openLink={openLink} />
    </div>
  );
}

/** 6.8: an Obsidian `.base` file as an Ansicht next to it (the app's own format); the `.base` stays as it is. */
async function convertBase(ws: Workspace, path: string, say: (s: string) => void): Promise<void> {
  let view: string;
  try {
    view = baseToAnsicht(ws.notes.get(path)?.content ?? '');
  } catch {
    say(tr('Diese Datei ist keine lesbare Obsidian-Base.'));
    return;
  }
  const stem = path.replace(/\.base$/i, '');
  for (let i = 0; i < 50; i++) {
    const target = `${stem}${i ? ` ${i + 1}` : ''}.ansicht`;
    if (ws.notes.has(target)) continue;
    try {
      const r = await ws.source.save(target, view, null);
      if (!r.ok) continue;
      ws.put({ id: null, path: target, content: view, rev: r.rev, updatedAt: new Date().toISOString(), write: true });
      await ws.refresh();
      ws.open(target);
      say(tr('Als Ansicht „{n}“ gespeichert.', { n: noteName(target) }));
    } catch {
      say(tr('Die Ansicht konnte nicht angelegt werden.'));
    }
    return;
  }
}

/** The "more options" menu of a note (Obsidian's three dots): opens with Enter or a click, arrows move, Escape closes. */
function MoreMenu({ items }: { items: { label: string; run(): void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const close = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  const keys = (e: KeyboardEvent): void => {
    const list = [...(box.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      setOpen(false);
      box.current?.querySelector<HTMLElement>('button')?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      list[(i + 1) % list.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      list[(i - 1 + list.length) % list.length]?.focus();
    }
  };
  return (
    <div class="more-menu" ref={box} onKeyDown={keys}>
      <button class="icon" aria-label={tr('Weitere Aktionen')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <div class="menu" role="menu" aria-label={tr('Weitere Aktionen')}>
          {items.map((it) => <button key={it.label} role="menuitem" class={it.danger ? 'danger' : ''} onClick={() => { setOpen(false); it.run(); }}>{it.label}</button>)}
        </div>
      )}
    </div>
  );
}

function Versions({ note, list, ws, onClose, say, canWrite }: { note: NoteRec; list: VersionInfo[]; ws: Workspace; onClose(): void; say: Say; canWrite: boolean }) {
  const [shown, setShown] = useState<{ rev: number; text: string } | null>(null);
  const [ask, askEl] = useConfirm();
  // 7.4.4: restoring overwrites the current text, so it asks first.
  const restore = async (rev: number, at: string): Promise<void> => {
    if (!(await ask({ text: tr('Die Version vom {d} wiederherstellen? Der jetzige Text wird durch sie ersetzt.', { d: when(at) }), okText: tr('Wiederherstellen'), danger: true }))) return;
    try {
      await ws.source.restore(note.path, rev);
      say(tr('Version wiederhergestellt.'));
      onClose();
      void ws.refresh();
    } catch {
      say(tr('Wiederherstellen nicht möglich.'));
    }
  };
  return (
    <div class="panel versions" role="region" aria-label={tr('Frühere Versionen')}>
      {askEl}
      <div class="row"><strong>{tr('Frühere Versionen')}</strong><button onClick={onClose}>{tr('Schließen')}</button></div>
      {list.length === 0 && <p class="muted">{tr('Noch keine früheren Versionen.')}</p>}
      {list.map((v) => (
        <div class="row" key={v.rev}>
          <span>{when(v.updatedAt)}</span>
          <button onClick={() => void ws.source.version(note, v.rev).then((t) => setShown(t === null ? null : { rev: v.rev, text: t }))}>{tr('Ansehen')}</button>
          {canWrite && <button onClick={() => void restore(v.rev, v.updatedAt)}>{tr('Wiederherstellen')}</button>}
        </div>
      ))}
      {shown && <pre class="card version-text">{shown.text}</pre>}
    </div>
  );
}
