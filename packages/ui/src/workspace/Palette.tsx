import { useState } from 'preact/hooks';
import { Dialog } from '../common.js';

export interface PaletteItem {
  id: string;
  label: string;
  detail?: string;
  hint?: string;
}

/**
 * The list dialog behind the quick switcher and the command palette: type to filter, arrows to choose, Enter to take
 * (Ctrl/Cmd+Enter: in a new tab), Escape to close. Built as a combobox with a listbox for screen readers.
 */
export function Palette({ label, placeholder, items, empty, onPick, onClose, footer }: {
  label: string;
  placeholder: string;
  items(query: string): PaletteItem[];
  empty(query: string): string;
  onPick(item: PaletteItem, query: string, newTab: boolean, shift?: boolean): void;
  onClose(): void;
  footer?: string;
}) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const list = items(q);
  const cur = Math.min(sel, Math.max(0, list.length - 1));
  const keys = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSel((cur + 1) % Math.max(1, list.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSel((cur - 1 + list.length) % Math.max(1, list.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = list[cur];
      if (it) onPick(it, q, e.ctrlKey || e.metaKey, e.shiftKey);
      else if (q.trim()) onPick({ id: '', label: q.trim() }, q, e.ctrlKey || e.metaKey, e.shiftKey);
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
        onInput={(e) => { setQ(e.currentTarget.value); setSel(0); }}
        onKeyDown={keys}
        autocomplete="off"
      />
      <ul id="palette-list" class="palette-list" role="listbox" aria-label={label}>
        {list.map((it, i) => (
          <li key={it.id || it.label} id={`pal-${i}`} role="option" aria-selected={i === cur} class={i === cur ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); onPick(it, q, e.ctrlKey || e.metaKey, e.shiftKey); }} onMouseMove={() => setSel(i)}>
            <span class="pl">{it.label}</span>
            {it.detail && <span class="pd muted">{it.detail}</span>}
            {it.hint && <kbd>{it.hint}</kbd>}
          </li>
        ))}
        {list.length === 0 && <li class="muted" role="option" aria-selected="false">{empty(q)}</li>}
      </ul>
      {footer && <p class="tiny muted">{footer}</p>}
    </Dialog>
  );
}
