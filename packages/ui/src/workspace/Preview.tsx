import { noteName } from '@backsaide/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { hydrateNow, loadEngine } from './engine-loader.js';
import { renderContext } from './NoteView.js';
import type { Workspace } from './state.js';

/**
 * Page preview (6.5), like Obsidian's core plugin: resting the pointer on a link to a note shows the note in a small
 * window. Works in the reading view, the file explorer, search, backlinks, bookmarks and the recent list (elements
 * with `data-preview`); in the editor only with Ctrl/Cmd held, as in Obsidian. Only notes in the page can be shown,
 * that is only notes the person may read. Not on touch screens (no hover there).
 */

const DELAY_MS = 350;

export function PagePreview({ ws, files }: { ws: Workspace; files: { hash: string; name: string }[] }) {
  const [shown, setShown] = useState<{ path: string; x: number; y: number; html: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const over = useRef(false);

  useEffect(() => {
    if (typeof matchMedia === 'function' && matchMedia('(hover: none)').matches) return;
    const targetOf = (el: HTMLElement): string | null => {
      const direct = el.closest<HTMLElement>('[data-preview]');
      if (direct?.dataset.preview) return ws.notes.has(direct.dataset.preview) ? direct.dataset.preview : null;
      const link = el.closest<HTMLElement>('[data-link]');
      if (!link?.dataset.link) return null;
      const from = ws.current ?? ws.focused ?? '';
      const raw = link.dataset.link.replace(/^\//, '');
      const target = ws.notes.has(raw) ? raw : ws.view.resolve(raw.split('#')[0] ?? '', from);
      return target && target !== from ? target : null;
    };
    const onOver = (e: MouseEvent): void => {
      const el = e.target as HTMLElement | null;
      if (!el || box.current?.contains(el)) return;
      // Plain hover only on links of a rendered note (reading view, embeds); in the editor and in the sidebars (files,
      // search, links, bookmarks, recent) with Ctrl/Cmd held, so moving the pointer over lists never covers the page.
      const inReading = !!el.closest('.reading') && !el.closest('.cm-editor');
      if (!inReading && !(e.ctrlKey || e.metaKey)) return;
      const path = targetOf(el);
      window.clearTimeout(timer.current);
      if (!path) return;
      const r = (el.closest('[data-preview],[data-link]') ?? el).getBoundingClientRect();
      timer.current = window.setTimeout(() => {
        void loadEngine().then((engine) => {
          const n = ws.notes.get(path);
          if (!n) return;
          setShown({ path, x: Math.min(r.left, window.innerWidth - 440), y: r.bottom + 6 > window.innerHeight - 320 ? Math.max(8, r.top - 326) : r.bottom + 6, html: engine.renderMarkdown(n.content, renderContext(ws, path, files)) });
        });
      }, DELAY_MS);
    };
    const onOut = (e: MouseEvent): void => {
      const to = e.relatedTarget as Node | null;
      if (to && box.current?.contains(to)) return;
      window.clearTimeout(timer.current);
      window.setTimeout(() => {
        if (!over.current) setShown(null);
      }, 150);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setShown(null);
    };
    // Any click or scroll ends a preview that is waiting or shown.
    const end = (e: Event): void => {
      if (box.current?.contains(e.target as Node)) return;
      window.clearTimeout(timer.current);
      setShown(null);
    };
    document.addEventListener('mouseover', onOver);
    document.addEventListener('mouseout', onOut);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', end, true);
    document.addEventListener('wheel', end, { capture: true, passive: true });
    return () => {
      document.removeEventListener('mouseover', onOver);
      document.removeEventListener('mouseout', onOut);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', end, true);
      document.removeEventListener('wheel', end, true);
      window.clearTimeout(timer.current);
    };
  }, [ws, files]);

  useEffect(() => {
    hydrateNow(box.current);
  }, [shown]);

  if (!shown) return null;
  return (
    <div class="page-preview" ref={box} role="tooltip" style={{ left: `${Math.max(8, shown.x)}px`, top: `${shown.y}px` }} onMouseEnter={() => { over.current = true; }} onMouseLeave={() => { over.current = false; setShown(null); }}>
      <div class="pp-head"><button class="link" onClick={() => { ws.open(shown.path); setShown(null); }}>{noteName(shown.path)}</button><span class="tiny muted">{t('Vorschau')}</span></div>
      {/* The HTML comes from the reading-view renderer (escaped text, own tags only). */}
      <div class="reading pp-body markdown-rendered" dangerouslySetInnerHTML={{ __html: shown.html }} onClick={(e) => {
        const l = (e.target as HTMLElement).closest<HTMLElement>('[data-link]');
        if (!l) return;
        e.preventDefault();
        const to = ws.view.resolve((l.dataset.link ?? '').replace(/^\//, '').split('#')[0] ?? '', shown.path);
        if (to) {
          ws.open(to);
          setShown(null);
        }
      }} />
    </div>
  );
}
