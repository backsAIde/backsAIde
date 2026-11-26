import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';

/**
 * Editor contributions of extensions (6.9) in our own, narrow style: an extension never touches CodeMirror. It hands
 * back range lists with one of a few named styles (decorations) and plain completion items; this file turns them
 * into CodeMirror decorations and completions. Asked again after the text rested for a moment.
 */

export interface ExtEditorHost {
  extComplete?(before: string): Promise<{ from: number; items: { label: string; insert: string; detail?: string }[] } | null>;
  extDecorate?(text: string): Promise<{ from: number; to: number; style: string; title?: string }[]>;
}

const setDecos = StateEffect.define<DecorationSet>();

const decoField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    let next = v.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDecos)) next = e.value;
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function decorations(host: ExtEditorHost): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      private timer: ReturnType<typeof setTimeout> | null = null;
      private ask = 0;
      constructor(readonly view: EditorView) {
        this.schedule();
      }
      update(u: ViewUpdate): void {
        if (u.docChanged) this.schedule();
      }
      schedule(): void {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.run(), 400);
      }
      async run(): Promise<void> {
        if (!host.extDecorate) return;
        const n = ++this.ask;
        const text = this.view.state.doc.toString();
        const list = await host.extDecorate(text).catch(() => []);
        // A newer text or a closed editor: this answer is stale.
        if (n !== this.ask || this.view.state.doc.toString() !== text) return;
        const ranges = list
          .filter((d) => d.to <= text.length)
          .map((d) => Decoration.mark({ class: `bsa-deco bsa-deco-${d.style}`, ...(d.title ? { attributes: { title: d.title } } : {}) }).range(d.from, d.to));
        try {
          this.view.dispatch({ effects: setDecos.of(Decoration.set(ranges, true)) });
        } catch {
          /* the editor is gone */
        }
      }
      destroy(): void {
        if (this.timer) clearTimeout(this.timer);
        this.ask++;
      }
    },
  );
  return [decoField, plugin];
}

export function extCompletions(host: ExtEditorHost) {
  return async (cx: CompletionContext): Promise<CompletionResult | null> => {
    if (!host.extComplete) return null;
    const line = cx.state.doc.lineAt(cx.pos);
    const before = line.text.slice(0, cx.pos - line.from);
    const r = await host.extComplete(before).catch(() => null);
    if (!r || r.items.length === 0) return null;
    return { from: cx.pos, options: r.items.map((i) => ({ label: i.label, apply: i.insert, type: 'text', ...(i.detail ? { detail: i.detail } : {}) })), filter: false };
  };
}

export function extEditor(host: ExtEditorHost): Extension {
  return host.extDecorate ? decorations(host) : [];
}
