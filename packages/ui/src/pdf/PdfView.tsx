import { copyText } from '../common.js';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { drawPage, openPdf, textLayer } from './pdf.js';

/**
 * The PDF viewer (6.5), like Obsidian's: pages one below the other, drawn when they come into view, text that can be
 * selected and copied, zoom, fit to width, a page number to jump to, search in the text, "copy link to page" and a
 * dark mode that follows the theme. Touch: scrolling and the buttons work with fingers; pinch zoom is the WebView's.
 */

export function PdfView({ url, name, say }: { url: string; name: string; say(t: string): void }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [err, setErr] = useState(false);
  const [scale, setScale] = useState(1);
  const [page, setPage] = useState(1);
  const [find, setFind] = useState('');
  const [hits, setHits] = useState<number[] | null>(null);
  const [darken, setDarken] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const texts = useRef(new Map<number, string>());

  useEffect(() => {
    let live = true;
    setDoc(null);
    setErr(false);
    openPdf(url).then((d) => live && setDoc(d)).catch(() => live && setErr(true));
    return () => {
      live = false;
    };
  }, [url]);

  // Pages are drawn when they come near the visible area.
  useEffect(() => {
    const el = box.current;
    if (!doc || !el) return;
    texts.current.clear();
    const width = Math.max(200, el.clientWidth - 32);
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const slot = e.target as HTMLElement;
        const n = Number(slot.dataset.page);
        if (e.isIntersecting) setPage(n);
        if (!e.isIntersecting || slot.dataset.drawn) continue;
        slot.dataset.drawn = '1';
        void drawPage(doc, n, width, scale).then(async (c) => {
          c.className = 'pdf-page';
          const layer = document.createElement('div');
          layer.className = 'textLayer';
          slot.replaceChildren(c, layer);
          texts.current.set(n, await textLayer(doc, n, width, scale, layer));
        }).catch(() => slot.classList.add('failed'));
      }
    }, { root: el, rootMargin: '600px 0px' });
    for (const s of el.querySelectorAll('.pdf-slot')) io.observe(s);
    return () => io.disconnect();
  }, [doc, scale]);

  const go = (n: number): void => {
    const target = box.current?.querySelector<HTMLElement>(`.pdf-slot[data-page="${Math.min(Math.max(1, n), doc?.numPages ?? 1)}"]`);
    target?.scrollIntoView({ block: 'start' });
  };

  const search = async (): Promise<void> => {
    if (!doc || !find.trim()) return setHits(null);
    const q = find.toLowerCase();
    const found: number[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      let text = texts.current.get(n);
      if (text === undefined) {
        const p = await doc.getPage(n);
        text = (await p.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
        texts.current.set(n, text);
      }
      if (text.toLowerCase().includes(q)) found.push(n);
    }
    setHits(found);
    if (found[0]) go(found[0]);
  };

  const copyLink = (): void => {
    const link = `[[${name}#page=${page}]]`;
    void copyText(link).then((ok) => say(ok ? t('Link kopiert: {link}', { link }) : link));
  };

  if (err) return <p class="pad warn">{t('Die PDF-Datei ließ sich nicht öffnen.')}</p>;
  return (
    <div class={`pdf-view ${darken ? 'adapt' : ''}`}>
      <div class="pdf-bar" role="toolbar" aria-label={t('PDF')}>
        <button class="icon" aria-label={t('Vorige Seite')} onClick={() => go(page - 1)}>‹</button>
        <label class="pdf-page-no"><input type="number" min={1} max={doc?.numPages ?? 1} value={page} aria-label={t('Seite')} onChange={(e) => go(Number(e.currentTarget.value))} /> / {doc?.numPages ?? '…'}</label>
        <button class="icon" aria-label={t('Nächste Seite')} onClick={() => go(page + 1)}>›</button>
        <button class="icon" aria-label={t('Verkleinern')} onClick={() => setScale((s) => Math.max(0.3, s / 1.25))}>−</button>
        <button class="icon" aria-label={t('Vergrößern')} onClick={() => setScale((s) => Math.min(4, s * 1.25))}>+</button>
        <button onClick={() => setScale(1)}>{t('Breite anpassen')}</button>
        <input type="search" value={find} placeholder={t('Im PDF suchen')} aria-label={t('Im PDF suchen')} onInput={(e) => setFind(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') void search(); }} />
        {hits && <span class="muted tiny">{hits.length ? t('Seiten: {list}', { list: hits.slice(0, 20).join(', ') }) : t('Nicht gefunden')}</span>}
        <button onClick={copyLink}>{t('Link zur Seite kopieren')}</button>
        <label class="check tiny"><input type="checkbox" checked={darken} onChange={(e) => setDarken(e.currentTarget.checked)} /> {t('An Design anpassen')}</label>
      </div>
      <div class="pdf-pages" ref={box} key={scale}>
        {!doc && <p class="muted pad">{t('Lade …')}</p>}
        {doc && Array.from({ length: doc.numPages }, (_, i) => <div class="pdf-slot" key={i + 1} data-page={i + 1} aria-label={t('Seite {n}', { n: i + 1 })} />)}
      </div>
    </div>
  );
}
