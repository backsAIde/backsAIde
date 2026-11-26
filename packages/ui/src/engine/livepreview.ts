import { syntaxTree } from '@codemirror/language';
import { RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state';

/** Any transaction with this effect draws the rendered blocks again (search results changed). */
export const refreshPreview = StateEffect.define<null>();
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { bodyStart } from './render.js';
import { hydrate } from './rich.js';
import { splitWiki } from './syntax.js';

/**
 * Live preview like Obsidian's: Markdown marks are hidden and the text is styled, except on the lines that hold the
 * cursor or a selection. Inline parts come from a ViewPlugin over the visible range; parts that replace whole lines
 * (embeds, pictures, rules, tables, the front matter) come from a StateField, as CodeMirror requires for decorations
 * across line breaks. Widgets get their HTML only from the reading-view renderer (`renderBlock`), which escapes
 * everything; nothing of the note is ever set as raw HTML here.
 */

export interface PreviewHost {
  /** Escaped HTML for an embed, a picture or a table (from the reading-view renderer). */
  renderBlock(source: string): string;
  /** Is the target of a wiki link a note one can open? */
  resolves(target: string): boolean;
}

const HIDE = new Set(['HeaderMark', 'EmphasisMark', 'StrikethroughMark', 'HighlightMark']);
const STYLE: Record<string, string> = {
  ATXHeading1: 'cm-lp-h1',
  ATXHeading2: 'cm-lp-h2',
  ATXHeading3: 'cm-lp-h3',
  ATXHeading4: 'cm-lp-h4',
  ATXHeading5: 'cm-lp-h5',
  ATXHeading6: 'cm-lp-h6',
  StrongEmphasis: 'cm-lp-strong',
  Emphasis: 'cm-lp-em',
  InlineCode: 'cm-lp-code',
  Strikethrough: 'cm-lp-strike',
  Highlight: 'cm-lp-mark',
  ObsidianComment: 'cm-lp-comment',
  Tag: 'cm-lp-tag',
};

/** Line numbers (1-based) touched by a selection range. */
function activeLines(state: EditorState): Set<number> {
  const out = new Set<number>();
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    const b = state.doc.lineAt(r.to).number;
    for (let l = a; l <= b; l++) out.add(l);
  }
  return out;
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean, readonly pos: number) {
    super();
  }
  override eq(o: CheckboxWidget): boolean {
    return o.checked === this.checked && o.pos === this.pos;
  }
  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'cm-lp-task';
    box.checked = this.checked;
    box.setAttribute('aria-label', this.checked ? 'Aufgabe erledigt' : 'Aufgabe offen');
    box.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (view.state.readOnly) return;
      view.dispatch({ changes: { from: this.pos + 1, to: this.pos + 2, insert: this.checked ? ' ' : 'x' } });
    });
    return box;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

class BulletWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    const s = document.createElement('span');
    s.className = 'cm-lp-bullet';
    s.textContent = '•';
    return s;
  }
}

const bullet = Decoration.replace({ widget: new BulletWidget() });
const hidden = Decoration.replace({});

function inlineDecorations(view: EditorView): DecorationSet {
  const { state } = view;
  const active = activeLines(state);
  const decos: Range<Decoration>[] = [];
  const fm = frontMatterEnd(state);
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        if (node.to <= fm) return false;
        const lineNo = state.doc.lineAt(node.from).number;
        const onActive = active.has(lineNo);
        const cls = STYLE[node.name];
        if (cls && node.to > node.from) decos.push(Decoration.mark({ class: cls }).range(node.from, node.to));
        if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
          for (let l = lineNo; l <= state.doc.lineAt(node.to).number; l++) decos.push(Decoration.line({ class: 'cm-lp-codeblock' }).range(state.doc.line(l).from));
          return false;
        }
        if (node.name === 'Blockquote') {
          const first = state.doc.line(lineNo).text;
          const callout = /^\s*>\s*\[!([A-Za-z][\w-]*)\]/.exec(first);
          for (let l = lineNo; l <= state.doc.lineAt(node.to).number; l++) {
            decos.push(Decoration.line({ class: callout ? 'cm-lp-callout' : 'cm-lp-quote', ...(callout ? { attributes: { 'data-callout': (callout[1] ?? 'note').toLowerCase() } } : {}) }).range(state.doc.line(l).from));
          }
        }
        if (onActive) return;
        if (HIDE.has(node.name)) {
          let end = node.to;
          if (node.name === 'HeaderMark' && state.doc.sliceString(end, end + 1) === ' ') end++;
          if (end > node.from) decos.push(hidden.range(node.from, end));
        } else if (node.name === 'CodeMark' && node.node.parent?.name === 'InlineCode') {
          decos.push(hidden.range(node.from, node.to));
        } else if (node.name === 'QuoteMark') {
          let end = node.to;
          if (state.doc.sliceString(end, end + 1) === ' ') end++;
          decos.push(hidden.range(node.from, end));
        } else if (node.name === 'Link') {
          // [label](url): only the label stays, styled as a link.
          const marks: { from: number; to: number }[] = [];
          for (let c = node.node.firstChild; c; c = c.nextSibling) if (c.name === 'LinkMark' || c.name === 'URL' || c.name === 'LinkTitle') marks.push({ from: c.from, to: c.to });
          const labelEnd = marks[1]?.from ?? node.to;
          if ((marks[0]?.to ?? node.from) < labelEnd) decos.push(Decoration.mark({ class: 'cm-lp-link' }).range(marks[0]?.to ?? node.from, labelEnd));
          if (marks[0]) decos.push(hidden.range(marks[0].from, marks[0].to));
          if (marks[1]) decos.push(hidden.range(marks[1].from, node.to));
          return false;
        } else if (node.name === 'MathInline') {
          // Inline math (6.5): drawn by KaTeX while the cursor is elsewhere in the line.
          decos.push(Decoration.replace({ widget: new MathWidget(state.doc.sliceString(node.from + 1, node.to - 1)) }).range(node.from, node.to));
          return false;
        } else if (node.name === 'WikiLink') {
          const inner = state.doc.sliceString(node.from + 2, node.to - 2);
          const w = splitWiki(inner);
          const bar = inner.indexOf('|');
          const shownFrom = bar < 0 ? node.from + 2 : node.from + 3 + bar;
          const resolved = w.target === '' || host(view).resolves(w.target);
          decos.push(hidden.range(node.from, shownFrom));
          decos.push(Decoration.mark({ class: `cm-lp-wiki${resolved ? '' : ' cm-lp-unresolved'}`, attributes: { 'data-link': inner.split('|')[0] ?? '' } }).range(shownFrom, node.to - 2));
          decos.push(hidden.range(node.to - 2, node.to));
          return false;
        } else if (node.name === 'ListMark') {
          const item = node.node.parent;
          const task = item?.getChild('Task')?.getChild('TaskMarker');
          const mark = state.doc.sliceString(node.from, node.to);
          if (task) {
            decos.push(hidden.range(node.from, task.from));
            decos.push(Decoration.replace({ widget: new CheckboxWidget(/\[[xX]\]/.test(state.doc.sliceString(task.from, task.to)), task.from) }).range(task.from, task.to));
          } else if (/^[-*+]$/.test(mark)) decos.push(bullet.range(node.from, node.to));
        }
      },
    });
  }
  return Decoration.set(decos, true);
}

/** The PreviewHost of a view, set with the facet-like field below. */
const hostField = StateField.define<PreviewHost | null>({ create: () => null, update: (v) => v });
function host(view: EditorView): PreviewHost {
  return view.state.field(hostField) ?? { renderBlock: () => '', resolves: () => true };
}

class MathWidget extends WidgetType {
  constructor(readonly tex: string) {
    super();
  }
  override eq(o: MathWidget): boolean {
    return o.tex === this.tex;
  }
  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'math math-inline';
    el.dataset.tex = this.tex;
    el.textContent = `$${this.tex}$`;
    const box = document.createElement('span');
    box.appendChild(el);
    hydrate(box);
    return box;
  }
}

class HtmlWidget extends WidgetType {
  constructor(readonly html: string, readonly block: boolean, readonly at: number) {
    super();
  }
  override eq(o: HtmlWidget): boolean {
    return o.html === this.html && o.block === this.block;
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('div');
    el.className = 'cm-lp-widget reading';
    // The HTML comes from renderMarkdown, which escapes all text and builds only its own tags (see render.ts).
    el.innerHTML = this.html;
    // Math, Mermaid and PDF pages of the block (6.5).
    hydrate(el);
    el.addEventListener('mousedown', (e) => {
      const target = e.target as HTMLElement;
      // A live view of 6.7 handles its own clicks; only its "edit source" button moves the cursor into the block.
      if (target.closest('a,[data-link],[data-run-query]') || (target.closest('.base-embed') && !target.closest('[data-base-edit]'))) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.at } });
      view.focus();
    });
    return el;
  }
  override ignoreEvent(e: Event): boolean {
    return e.type !== 'mousedown';
  }
}

class RuleWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    return document.createElement('hr');
  }
}

const EMBED_LINE = /^\s*(!\[\[[^\]\n]+\]\]|!\[[^\]\n]*\]\(bsa:[0-9a-f]{64}\))\s*$/;

function blockDecorations(state: EditorState): DecorationSet {
  const h = state.field(hostField);
  const b = new RangeSetBuilder<Decoration>();
  if (!h) return b.finish();
  const active = activeLines(state);
  const items: { from: number; to: number; deco: Decoration }[] = [];
  const fm = frontMatterEnd(state);
  if (fm > 0) {
    const last = state.doc.lineAt(Math.max(0, fm - 1));
    let touched = false;
    for (let l = 1; l <= last.number; l++) if (active.has(l)) touched = true;
    // The properties editor above the text shows the front matter; the raw block appears when the cursor goes in.
    if (!touched) items.push({ from: 0, to: last.to, deco: Decoration.replace({ block: true }) });
  }
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.to <= fm) return false;
      const first = state.doc.lineAt(node.from);
      const last = state.doc.lineAt(node.to);
      let touched = false;
      for (let l = first.number; l <= last.number; l++) if (active.has(l)) touched = true;
      // A `query` block shows its search results (6.4) until the cursor goes in.
      // 6.7: Bases, Dataview and Tasks blocks show their live view the same way.
      if (node.name === 'FencedCode' && /^\s*(`{3,}|~{3,})\s*(query|base|dataview|tasks)\s*$/.test(first.text)) {
        if (!touched) items.push({ from: first.from, to: last.to, deco: Decoration.replace({ block: true, widget: new HtmlWidget(h.renderBlock(state.doc.sliceString(first.from, last.to)), true, first.from) }) });
        return false;
      }
      // Mermaid diagrams and math blocks (6.5) show drawn until the cursor goes in.
      if ((node.name === 'FencedCode' && /^\s*(`{3,}|~{3,})\s*mermaid\s*$/.test(first.text)) || (node.name === 'Paragraph' && /^\s*\$\$/.test(first.text) && /\$\$\s*$/.test(last.text))) {
        if (!touched) items.push({ from: first.from, to: last.to, deco: Decoration.replace({ block: true, widget: new HtmlWidget(h.renderBlock(state.doc.sliceString(first.from, last.to)), true, first.from) }) });
        return false;
      }
      if (node.name === 'Table') {
        if (!touched) items.push({ from: first.from, to: last.to, deco: Decoration.replace({ block: true, widget: new HtmlWidget(h.renderBlock(state.doc.sliceString(first.from, last.to)), true, first.from) }) });
        return false;
      }
      if (node.name === 'HorizontalRule' && !touched) {
        items.push({ from: first.from, to: last.to, deco: Decoration.replace({ widget: new RuleWidget() }) });
        return false;
      }
      if (node.name === 'Paragraph' && first.number === last.number && !touched && EMBED_LINE.test(first.text)) {
        items.push({ from: first.from, to: first.to, deco: Decoration.replace({ block: true, widget: new HtmlWidget(h.renderBlock(first.text.trim()), true, first.from) }) });
        return false;
      }
      return undefined;
    },
  });
  items.sort((a, z) => a.from - z.from);
  let end = -1;
  for (const it of items) {
    if (it.from < end) continue;
    b.add(it.from, it.to, it.deco);
    end = it.to;
  }
  return b.finish();
}

const blocks = StateField.define<DecorationSet>({
  create: (s) => blockDecorations(s),
  update: (v, tr) => (tr.docChanged || tr.selection || tr.effects.length || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? blockDecorations(tr.state) : v),
  provide: (f) => EditorView.decorations.from(f),
});

const inline = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = inlineDecorations(view);
    }
    update(u: ViewUpdate): void {
      if (u.docChanged || u.selectionSet || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = inlineDecorations(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

export function livePreview(h: PreviewHost): Extension {
  return [hostField.init(() => h), inline, blocks, EditorView.editorAttributes.of({ class: 'cm-live' })];
}

/** Source mode still knows the host (wiki-link clicks), but hides nothing. */
export function sourceHost(h: PreviewHost): Extension {
  return hostField.init(() => h);
}

/** End of the front matter; only the start of the note is looked at, so a large note costs nothing extra per keystroke. */
export function frontMatterEnd(state: EditorState): number {
  return bodyStart(state.doc.sliceString(0, Math.min(state.doc.length, 64 * 1024)));
}
