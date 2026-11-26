import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, bracketMatching, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { EditorView, crosshairCursor, drawSelection, dropCursor, highlightActiveLine, keymap, placeholder, rectangularSelection } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';
import { livePreview, refreshPreview, sourceHost, type PreviewHost } from './livepreview.js';
import { bodyStart } from './render.js';
import { toolbarCommand, type ToolbarAction } from './toolbar.js';
import { Obsidian } from './syntax.js';
import { extCompletions, extEditor, type ExtEditorHost } from './ext-editor.js';

/**
 * The note editor (CodeMirror 6). Modes: live preview (Markdown rendered except at the cursor), source (plain
 * Markdown) and read only. Completions for `[[` (notes, aliases, headings with `#`, blocks with `^`) and `#` (tags)
 * come from the host, which takes them from the notes of the vault in memory.
 */

export type EditMode = 'live' | 'source';

export interface EditorHost extends PreviewHost, ExtEditorHost {
  /** Notes to suggest after `[[`: path, display name and aliases. */
  notes(): { path: string; name: string; aliases: string[] }[];
  /** Headings and block ids of the note a link target names (relative to the open note). */
  anchors(target: string): { headings: string[]; blocks: string[] };
  tags(): string[];
  /** Follow a link (`newTab`: Ctrl/Cmd click). */
  open(link: string, newTab: boolean): void;
  openTag(tag: string): void;
  changed(text: string): void;
  /** Files dropped or pasted into the editor (attachments). */
  files?(files: File[], at: number): void;
  /** 6.6, slash commands: the commands that may run now, and running one. */
  commands?(): { id: string; name: string }[];
  runCommand?(id: string): void;
  /** 7.5: display names of the vault's members, for `@` in a task line (Aufgaben zuweisen). */
  people?(): string[];
}

export interface EditorHandle {
  view: EditorView;
  setMode(m: EditMode): void;
  setReadOnly(on: boolean): void;
  /** Draws the rendered blocks again (search results of `query` blocks changed, 6.4). */
  refreshPreview(): void;
  /** Replaces the text (a newer version from the server), keeping the cursor where possible. */
  replace(text: string): void;
  insert(text: string, at?: number): void;
  /** A button of the mobile toolbar (6.3). */
  command(action: ToolbarAction): void;
  text(): string;
  focus(): void;
  destroy(): void;
}

const style = HighlightStyle.define([
  { tag: tags.heading, fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--accent)' },
  { tag: tags.url, color: 'var(--muted)' },
  { tag: tags.monospace, fontFamily: 'var(--mono)' },
  { tag: tags.comment, color: 'var(--muted)', fontStyle: 'italic' },
  { tag: tags.labelName, color: 'var(--accent)' },
  { tag: tags.processingInstruction, color: 'var(--muted)' },
  { tag: tags.quote, color: 'var(--muted)' },
  { tag: tags.special(tags.content), backgroundColor: 'var(--mark)' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: 'var(--note-size, 16px)', backgroundColor: 'transparent', color: 'var(--text)' },
  '.cm-scroller': { fontFamily: 'var(--note-font)', lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': { maxWidth: 'var(--line-width, 46rem)', margin: '0 auto', padding: '16px 12px 40vh', caretColor: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-activeLine': { backgroundColor: 'rgba(127,127,127,.06)' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'var(--muted)' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: '8px' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--on-accent)' },
  '.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--text)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: 'var(--selection) !important' },
});

/** Completion of `[[link`, `[[link#heading`, `[[link#^block` and `#tag`. Exported for the tests. */
export function linkCompletions(host: EditorHost) {
  return (cx: CompletionContext): CompletionResult | null => {
    const line = cx.state.doc.lineAt(cx.pos);
    const before = line.text.slice(0, cx.pos - line.from);
    const after = line.text.slice(cx.pos - line.from);
    // With "]]" already after the cursor (closeBrackets typed it), only the name goes in and the cursor jumps past them.
    const closed = after.startsWith(']]');
    const close = closed ? '' : ']]';
    const done = (text: string) => (view: EditorView, _c: Completion, from: number, to: number): void => {
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length + (closed ? 2 : 0) } });
    };
    const wiki = /(!?)\[\[([^\]|\n]*)$/.exec(before);
    if (wiki) {
      const typed = wiki[2] ?? '';
      const hash = typed.indexOf('#');
      if (hash >= 0) {
        const target = typed.slice(0, hash);
        const sub = typed.slice(hash + 1);
        const a = host.anchors(target);
        const from = cx.pos - sub.length;
        const options: Completion[] = sub.startsWith('^')
          ? a.blocks.map((b) => ({ label: `^${b}`, type: 'constant', apply: done(`^${b}${close}`) }))
          : a.headings.map((h) => ({ label: h, type: 'property', apply: done(`${h}${close}`) }));
        return { from, options, validFor: /^[^\]|#\n]*$/ };
      }
      const from = cx.pos - typed.length;
      const options: Completion[] = [];
      for (const n of host.notes()) {
        options.push({ label: n.name, ...(n.path.includes('/') ? { detail: n.path.replace(/\.md$/, '') } : {}), type: 'text', apply: done(`${n.name}${close}`) });
        for (const al of n.aliases) options.push({ label: al, detail: `→ ${n.name}`, type: 'variable', apply: done(`${n.name}|${al}${close}`) });
      }
      return { from, options, validFor: /^[^\]|#\n]*$/ };
    }
    const tag = /(^|[\s(,;])#([\p{L}\p{N}_\-/]*)$/u.exec(before);
    if (tag && !/^\s*#{1,6}$/.test(before)) {
      const typed = tag[2] ?? '';
      if (typed === '' && !cx.explicit) return null;
      return { from: cx.pos - typed.length, options: host.tags().map((t) => ({ label: t, type: 'keyword' })), validFor: /^[\p{L}\p{N}_\-/]*$/u };
    }
    return null;
  };
}

/**
 * 7.5 "Aufgaben zuweisen": `@` in a task line suggests the members of the vault. A one-word name goes in as `@Paula`,
 * a name with spaces as `@[Paula Muster]` (core/assign.ts). Not outside task lines (e-mail addresses, mentions in text).
 * Exported for the tests.
 */
export function mentionCompletions(host: EditorHost) {
  return (cx: CompletionContext): CompletionResult | null => {
    if (!host.people) return null;
    const line = cx.state.doc.lineAt(cx.pos);
    const before = line.text.slice(0, cx.pos - line.from);
    if (!/^\s*(?:[-*+]|\d+[.)])\s+\[.\]\s/.test(before)) return null;
    const m = /(?:^|[\s(,;])@(\[[^\]\n]*|[\p{L}\p{N}_.\-]*)$/u.exec(before);
    if (!m) return null;
    const typed = m[1] ?? '';
    const closed = line.text.slice(cx.pos - line.from).startsWith(']');
    // 7.5.0: the member list loads in the background; while it is empty no result is given, so the next key asks again
    // (an empty result would be kept for the rest of the word and never show the names).
    const names = host.people();
    if (names.length === 0) return null;
    return {
      from: cx.pos - typed.length,
      options: names.map((name) => {
        const insert = /^[\p{L}\p{N}_.\-]+$/u.test(name) && !typed.startsWith('[') ? name : `[${name}]`;
        return {
          label: name,
          type: 'variable',
          apply: (view: EditorView, _c: Completion, from: number, to: number): void => {
            const end = closed && insert.startsWith('[') ? to + 1 : to;
            view.dispatch({ changes: { from, to: end, insert: `${insert} ` }, selection: { anchor: from + insert.length + 1 } });
          },
        };
      }),
      validFor: /^(\[[^\]\n]*|[\p{L}\p{N}_.\-]*)$/u,
    };
  };
}

/**
 * Slash commands (6.6, Obsidian core plugin): `/` at the start of a line or after a space opens the commands, matched
 * like the command palette (CodeMirror's fuzzy filter: "scf" finds "Save current file"); Enter runs the chosen one and
 * the typed `/…` goes; Escape or a space closes the list. Exported for the tests.
 */
export function slashCompletions(host: EditorHost) {
  return (cx: CompletionContext): CompletionResult | null => {
    if (!host.commands || !host.runCommand) return null;
    const line = cx.state.doc.lineAt(cx.pos);
    const before = line.text.slice(0, cx.pos - line.from);
    const m = /(?:^|\s)\/([^\s/]*)$/.exec(before);
    if (!m) return null;
    const typed = m[1] ?? '';
    const run = host.runCommand;
    return {
      from: cx.pos - typed.length,
      options: host.commands().map((c) => ({
        label: c.name,
        type: 'function',
        apply: (view: EditorView, _c: Completion, from: number, to: number): void => {
          view.dispatch({ changes: { from: from - 1, to, insert: '' } });
          run(c.id);
        },
      })),
      validFor: /^[^\s/]*$/,
    };
  };
}

/**
 * `collab` (6.2): the editor works on the shared Yjs text of the note (y-codemirror.next): changes of others appear live
 * with their cursors and names, undo only takes back one's own changes. Without it the editor holds plain text (a note
 * saved over REST: no live connection, or too large for it).
 */
export function createEditor(parent: HTMLElement, opts: { text: string; mode: EditMode; readOnly: boolean; spellcheck: boolean; host: EditorHost; label: string; collab?: { text: Y.Text; awareness: Awareness } }): EditorHandle {
  const modeC = new Compartment();
  const roC = new Compartment();
  const h = opts.host;
  const modeExt = (m: EditMode): Extension => (m === 'live' ? livePreview(h) : sourceHost(h));
  const roExt = (on: boolean): Extension => [EditorState.readOnly.of(on), EditorView.editable.of(!on)];
  let silent = false;
  const c = opts.collab;
  const text = c ? c.text.toString() : opts.text;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      // The cursor starts below the front matter, which the properties view shows.
      selection: { anchor: Math.min(text.length, bodyStart(text)) },
      extensions: [
        c ? yCollab(c.text, c.awareness) : history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        rectangularSelection(),
        crosshairCursor(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        foldGutter({ markerDOM: (open) => { const s = document.createElement('span'); s.textContent = open ? '▾' : '▸'; s.setAttribute('aria-hidden', 'true'); return s; } }),
        search({ top: true }),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage, extensions: [Obsidian], addKeymap: false }),
        syntaxHighlighting(style),
        autocompletion({ override: [linkCompletions(h), slashCompletions(h), mentionCompletions(h), extCompletions(h)], icons: false, activateOnTyping: true }),
        extEditor(h),
        placeholder('Schreibe los …'),
        keymap.of([...closeBracketsKeymap, ...completionKeymap, ...markdownKeymap, ...searchKeymap, ...foldKeymap, ...(c ? yUndoManagerKeymap : historyKeymap), indentWithTab, ...defaultKeymap]),
        theme,
        modeC.of(modeExt(opts.mode)),
        roC.of(roExt(opts.readOnly)),
        EditorView.contentAttributes.of({ spellcheck: opts.spellcheck ? 'true' : 'false', lang: 'de', 'aria-label': opts.label, 'aria-multiline': 'true' }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !silent) h.changed(u.state.doc.toString());
        }),
        EditorView.domEventHandlers({
          mousedown: (e, v) => {
            const t = e.target as HTMLElement;
            const link = t.closest<HTMLElement>('[data-link]');
            const tag = t.closest<HTMLElement>('[data-tag]');
            const inLive = v.dom.classList.contains('cm-live');
            const mod = e.ctrlKey || e.metaKey;
            if (e.button !== 0) return false;
            // Live preview: a click on a link follows it; in source mode Ctrl/Cmd click does (like Obsidian).
            let go: (() => void) | null = null;
            if (link && (inLive || mod)) go = () => h.open(link.dataset.link ?? '', mod);
            else if (tag && (inLive || mod)) go = () => h.openTag(tag.dataset.tag ?? '');
            else if (inLive && t.classList.contains('cm-lp-tag')) {
              const name = (t.textContent ?? '').replace(/^#/, '');
              go = () => h.openTag(name);
            }
            if (!go) return false;
            if (mod) {
              e.preventDefault();
              go();
              return true;
            }
            // 7.4.4: in live preview a plain click opens only on release without movement and without a selection,
            // so a selection can start on a link or tag (it used to open on mousedown and block selecting).
            if (e.shiftKey || e.detail > 1) return false;
            const x = e.clientX;
            const y = e.clientY;
            const open = go;
            const at = Date.now();
            // Security review 7.4.4: only the release that belongs to this press (within a second, editor still shown).
            window.addEventListener('mouseup', (u) => {
              if (Date.now() - at > 1000 || !v.dom.isConnected) return;
              if (Math.abs(u.clientX - x) > 4 || Math.abs(u.clientY - y) > 4 || !v.state.selection.main.empty) return;
              open();
            }, { once: true });
            return false;
          },
          paste: (e, v) => {
            const files = [...(e.clipboardData?.files ?? [])];
            // 7.4.4: text wins (Excel and Word put text and a picture on the clipboard), like frame-runtime.ts.
            if (!files.length || !h.files || v.state.readOnly || e.clipboardData?.types.includes('text/plain')) return false;
            e.preventDefault();
            h.files(files, v.state.selection.main.head);
            return true;
          },
          drop: (e, v) => {
            const files = [...(e.dataTransfer?.files ?? [])];
            if (!files.length || !h.files || v.state.readOnly) return false;
            e.preventDefault();
            const at = v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.head;
            h.files(files, at);
            return true;
          },
        }),
      ],
    }),
  });
  return {
    view,
    setMode: (m) => view.dispatch({ effects: modeC.reconfigure(modeExt(m)) }),
    setReadOnly: (on) => view.dispatch({ effects: roC.reconfigure(roExt(on)) }),
    refreshPreview: () => view.dispatch({ effects: refreshPreview.of(null) }),
    replace: (text) => {
      const cur = view.state.doc.toString();
      if (cur === text) return;
      // Smallest change between the texts, so the cursor and the undo history stay sensible.
      let a = 0;
      while (a < cur.length && a < text.length && cur.charCodeAt(a) === text.charCodeAt(a)) a++;
      let b = 0;
      while (b < cur.length - a && b < text.length - a && cur.charCodeAt(cur.length - 1 - b) === text.charCodeAt(text.length - 1 - b)) b++;
      silent = true;
      try {
        view.dispatch({ changes: { from: a, to: cur.length - b, insert: text.slice(a, text.length - b) } });
      } finally {
        silent = false;
      }
    },
    insert: (text, at) => {
      const pos = at ?? view.state.selection.main.head;
      view.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length } });
    },
    command: (action) => {
      // Undo and redo: of the live document (own changes only) or of the plain history.
      const y = (key: string) => yUndoManagerKeymap.find((k) => k.key === key)?.run;
      const yu = y('Mod-z');
      const yr = y('Mod-y');
      toolbarCommand(action, c && yu && yr ? { undo: yu, redo: yr } : undefined)(view);
      if (action !== 'done') view.focus();
    },
    text: () => view.state.doc.toString(),
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
