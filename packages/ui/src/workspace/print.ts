import { nativeCall, inApp } from '../native.js';

/**
 * "Export to PDF" of a note (6.5), with Obsidian's options: file name as title, page size, landscape, margins and
 * downscale. The page puts the note's reading view (always light, as in Obsidian) into a print area and opens the
 * print dialog of the browser, where "Save as PDF" is the target; in the Android app the app's print service does the
 * same (bridge call `print`). Nothing leaves the device by this.
 */

export interface PdfExportOptions {
  title: boolean;
  size: 'A3' | 'A4' | 'A5' | 'Legal' | 'Letter' | 'Tabloid';
  landscape: boolean;
  margin: 'default' | 'minimal' | 'none';
  scale: number;
}

export const DEFAULT_PDF_EXPORT: PdfExportOptions = { title: true, size: 'A4', landscape: false, margin: 'default', scale: 100 };

const MARGIN: Record<PdfExportOptions['margin'], string> = { default: '18mm', minimal: '6mm', none: '0' };

/** Prints `html` (rendered by the page itself, escaped) with the options; resolves when the dialog is closed. */
export async function exportPdf(html: string, name: string, o: PdfExportOptions, hydrate: (el: HTMLElement) => void): Promise<void> {
  document.getElementById('print-root')?.remove();
  document.getElementById('print-page')?.remove();
  const root = document.createElement('div');
  root.id = 'print-root';
  root.className = 'print-root markdown-rendered';
  if (o.title) {
    const h = document.createElement('h1');
    h.className = 'print-title';
    h.textContent = name;
    root.appendChild(h);
  }
  const body = document.createElement('article');
  body.className = 'reading';
  // The HTML comes from the reading-view renderer (render.ts), which escapes all text and builds only its own tags.
  body.innerHTML = html;
  root.appendChild(body);
  root.style.setProperty('zoom', String(Math.min(200, Math.max(10, o.scale)) / 100));
  const style = document.createElement('style');
  style.id = 'print-page';
  style.textContent = `@page { size: ${o.size}${o.landscape ? ' landscape' : ''}; margin: ${MARGIN[o.margin]}; }`;
  document.head.appendChild(style);
  document.body.appendChild(root);
  document.body.classList.add('printing');
  hydrate(root);
  // Math, diagrams and PDF pages draw asynchronously; wait a little for them.
  for (let i = 0; i < 30 && root.querySelector('.math:not([data-done]), .mermaid-block:not([data-done]), .pdf-embed:not([data-done])'); i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 150));
  const done = (): void => {
    document.body.classList.remove('printing');
    root.remove();
    style.remove();
  };
  if (inApp()) {
    await nativeCall('print', { title: name.slice(0, 120) }).catch(() => undefined);
    // The app's print service copies the page right away; the print area may go after a moment.
    setTimeout(done, 1500);
    return;
  }
  window.addEventListener('afterprint', done, { once: true });
  window.print();
}
