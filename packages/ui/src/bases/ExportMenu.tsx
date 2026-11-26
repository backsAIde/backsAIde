import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import type { BaseBody } from './client.js';
import { exportView, viewFormats, type ViewFormat } from './export.js';
import { problem } from './client.js';

/** The "Exportieren" menu of an Ansicht (6.8): one button, the list of formats below it. */
export function ViewExportMenu({ vault, body, name, definition, say }: { vault: string; body: BaseBody; name: string; definition: { path?: string; text: string | null }; say(s: string): void }) {
  const [open, setOpen] = useState<{ top: number; left: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // 7.4.4: like a menu: the first entry gets the focus, a press outside or Escape closes it (focus back to the button).
  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (e: PointerEvent): void => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open !== null]);
  const keys = (e: KeyboardEvent): void => {
    const items = [...(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(null);
      button.current?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = items.length;
      items[(i + (e.key === 'ArrowDown' ? 1 : n - 1) + (i < 0 && e.key === 'ArrowUp' ? 1 : 0)) % n]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
    }
  };
  // The menu is placed over everything at the button (a table toolbar may sit next to a side bar or be cut off).
  const toggle = (e: MouseEvent): void => {
    if (open) return setOpen(null);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setOpen({ top: Math.round(r.bottom + 2), left: Math.round(Math.max(4, Math.min(r.left, window.innerWidth - 236))) });
  };
  const run = async (f: ViewFormat): Promise<void> => {
    setOpen(null);
    setBusy(true);
    try {
      const msg = await exportView(vault, body, f, name, definition);
      if (msg) say(msg);
    } catch (e) {
      say(problem(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span class="view-export" ref={wrap}>
      <button type="button" ref={button} data-view-export-menu aria-haspopup="menu" aria-expanded={open !== null} disabled={busy} onClick={toggle}>{t('Exportieren')}</button>
      {open && (
        <div class="view-export-menu" role="menu" aria-label={t('Exportieren')} style={{ top: `${open.top}px`, left: `${open.left}px` }} onKeyDown={keys}>
          {viewFormats().map(([f, label]) => (
            <button key={f} type="button" role="menuitem" data-view-export={f} {...(f === 'csv' ? { 'data-base-csv': '' } : {})} onClick={() => void run(f)}>{label}</button>
          ))}
        </div>
      )}
    </span>
  );
}
