import { useMemo, useState } from 'preact/hooks';
import { Dialog } from '../common.js';

export interface PaletteItem {
  id: string;
  label: string;
  detail?: string;
  hint?: string;
  /** 8.6.0: heading of the part of the list the item belongs to ("Funktionen", "Notizen"); shown before its first item. */
  group?: string;
  /**
   * 8.6.0 (security review LOW 4): what the item is, kept apart from `id` (a note path may hold any character, so a marker
   * inside the id could be forged by a note's name). Unset: whatever the list holds (a note, a command).
   */
  kind?: 'fn' | 'note' | 'new';
}

/**
 * The list dialog behind the quick switcher and the command palette: type to filter, arrows to choose, Enter to take
 * (Ctrl/Cmd+Enter: in a new tab), Escape to close. Built as a combobox with a listbox for screen readers.
 */
export function Palette({ label, placeholder, items, empty, onPick, onClose, footer, startAt }: {
  label: string;
  placeholder: string;
  items(query: string): PaletteItem[];
  empty(query: string): string;
  onPick(item: PaletteItem, query: string, newTab: boolean, shift?: boolean): void;
  onClose(): void;
  footer?: string;
  /** 8.6.0: which item is chosen after typing (default the first; -1: none until the arrows or the mouse choose one). */
  startAt?(list: PaletteItem[], query: string): number;
}) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<number | null>(null);
  // Built again when the query or the list changes, not when the arrows or the mouse move the choice.
  const list = useMemo(() => items(q), [items, q]);
  const cur = list.length ? Math.min(sel ?? Math.max(-1, startAt?.(list, q) ?? 0), list.length - 1) : 0;
  const keys = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel(cur < 0 ? 0 : (cur + 1) % Math.max(1, list.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel(cur < 0 ? list.length - 1 : (cur - 1 + list.length) % Math.max(1, list.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // 9.0.0: Enter takes what the field holds now. Typed fast on a slow device, the last render may still show the
      // list of an older query, and Enter would open the wrong note.
      const typed = (e.currentTarget as HTMLInputElement).value;
      const now = typed === q ? list : items(typed);
      const at = typed === q ? cur : now.length ? Math.min(Math.max(-1, startAt?.(now, typed) ?? 0), now.length - 1) : 0;
      const it = now[at];
      if (it) onPick(it, typed, e.ctrlKey || e.metaKey, e.shiftKey);
      else if (typed.trim() && now.length === 0) onPick({ id: '', label: typed.trim() }, typed, e.ctrlKey || e.metaKey, e.shiftKey);
    }
  };
  return (
    <Dialog label={label} onClose={onClose} top>
      <input
        class="palette-input"
        data-autofocus
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={list[cur] ? `pal-${cur}` : undefined}
        aria-label={label}
        placeholder={placeholder}
        value={q}
        onInput={(e) => { setQ(e.currentTarget.value); setSel(null); }}
        onKeyDown={keys}
        autocomplete="off"
      />
      <ul id="palette-list" class="palette-list" role="listbox" aria-label={label}>
        {list.map((it, i) => [
          it.group && it.group !== list[i - 1]?.group ? <li key={`g:${it.group}`} role="presentation" class="pal-group tiny muted">{it.group}</li> : null,
          <li key={`${it.kind ?? ''}:${it.id || it.label}`} id={`pal-${i}`} role="option" aria-selected={i === cur} class={i === cur ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); onPick(it, q, e.ctrlKey || e.metaKey, e.shiftKey); }} onMouseMove={() => setSel(i)}>
            <span class="pl">{it.label}</span>
            {it.detail && <span class="pd muted">{it.detail}</span>}
            {it.hint && <kbd>{it.hint}</kbd>}
          </li>,
        ])}
        {list.length === 0 && <li class="muted" role="option" aria-selected="false">{empty(q)}</li>}
      </ul>
      {footer && <p class="tiny muted">{footer}</p>}
    </Dialog>
  );
}
