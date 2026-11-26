import { indentLess, indentMore, redo as cmRedo, undo as cmUndo } from '@codemirror/commands';
import { EditorSelection, type ChangeSpec } from '@codemirror/state';
import type { Command, EditorView } from '@codemirror/view';

/**
 * The mobile toolbar (6.3): a row of buttons above the keyboard for what a phone keyboard makes hard (Obsidian's
 * mobile toolbar). Each action is a CodeMirror command; the editor picks undo and redo of the live document (Yjs, own
 * changes only) or of its plain history.
 */

export type ToolbarAction = 'undo' | 'redo' | 'link' | 'tag' | 'bold' | 'italic' | 'heading' | 'list' | 'task' | 'indent' | 'outdent' | 'done';

/** `title` is the German key; the note view translates it where shown (no t() at import time). */
export const TOOLBAR: { id: ToolbarAction; label: string; title: string }[] = [
  { id: 'undo', label: '↶', title: 'Rückgängig' },
  { id: 'redo', label: '↷', title: 'Wiederholen' },
  { id: 'link', label: '[[ ]]', title: 'Link auf eine Notiz' },
  { id: 'tag', label: '#', title: 'Tag' },
  { id: 'bold', label: 'F', title: 'Fett' },
  { id: 'italic', label: 'K', title: 'Kursiv' },
  { id: 'heading', label: 'H', title: 'Überschrift (nächste Stufe)' },
  { id: 'list', label: '•', title: 'Liste' },
  { id: 'task', label: '☐', title: 'Aufgabe' },
  { id: 'outdent', label: '⇤', title: 'Einzug verringern' },
  { id: 'indent', label: '⇥', title: 'Einzug vergrößern' },
  { id: 'done', label: '⌨', title: 'Tastatur schließen' },
];

/** Wraps the selection (or puts the cursor between the marks). */
function wrap(open: string, close: string): Command {
  return (view) => {
    view.dispatch(
      view.state.changeByRange((r) => ({
        changes: [{ from: r.from, insert: open }, { from: r.to, insert: close }],
        range: r.empty ? EditorSelection.cursor(r.from + open.length) : EditorSelection.range(r.from + open.length, r.to + open.length),
      })),
    );
    return true;
  };
}

/** Sets or changes the marker at the start of each selected line (`# `, `- `, `- [ ] `). */
function lineMark(next: (line: string) => { remove: number; insert: string }): Command {
  return (view) => {
    const { state } = view;
    const changes: ChangeSpec[] = [];
    const seen = new Set<number>();
    for (const r of state.selection.ranges) {
      for (let pos = r.from; pos <= r.to; ) {
        const line = state.doc.lineAt(pos);
        if (!seen.has(line.number)) {
          seen.add(line.number);
          const m = next(line.text);
          changes.push({ from: line.from, to: line.from + m.remove, insert: m.insert });
        }
        pos = line.to + 1;
      }
    }
    view.dispatch(state.update({ changes, scrollIntoView: true }));
    return true;
  };
}

const heading = lineMark((text) => {
  const m = /^(#{1,6}) /.exec(text);
  const level = m?.[1]?.length ?? 0;
  // H1 to H6, then back to plain text.
  return { remove: m ? level + 1 : 0, insert: level >= 6 ? '' : `${'#'.repeat(level + 1)} ` };
});

const list = lineMark((text) => (/^\s*[-*+] (?!\[)/.test(text) ? { remove: (/^\s*[-*+] /.exec(text)?.[0].length ?? 0), insert: '' } : { remove: 0, insert: '- ' }));

const task = lineMark((text) => {
  const m = /^(\s*)[-*+] \[[ xX]\] /.exec(text);
  if (m) return { remove: m[0].length, insert: m[1] ?? '' };
  const item = /^(\s*)[-*+] /.exec(text);
  return item ? { remove: item[0].length, insert: `${item[1] ?? ''}- [ ] ` } : { remove: 0, insert: '- [ ] ' };
});

/** The command of a toolbar button. `history` gives undo and redo of the editor in use. */
export function toolbarCommand(action: ToolbarAction, history: { undo: Command; redo: Command } = { undo: cmUndo, redo: cmRedo }): Command {
  switch (action) {
    case 'undo':
      return history.undo;
    case 'redo':
      return history.redo;
    case 'link':
      return wrap('[[', ']]');
    case 'tag':
      return (view: EditorView) => {
        const at = view.state.selection.main.head;
        view.dispatch({ changes: { from: at, insert: '#' }, selection: { anchor: at + 1 } });
        return true;
      };
    case 'bold':
      return wrap('**', '**');
    case 'italic':
      return wrap('*', '*');
    case 'heading':
      return heading;
    case 'list':
      return list;
    case 'task':
      return task;
    case 'indent':
      return indentMore;
    case 'outdent':
      return indentLess;
    case 'done':
      return (view: EditorView) => {
        view.contentDOM.blur();
        return true;
      };
  }
}
