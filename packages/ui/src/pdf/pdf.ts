import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';

/**
 * PDF with pdf.js (6.5), loaded on first use: the library is a chunk of the page, its worker a file of this server
 * (`./pdf.worker.js`, allowed by the page's CSP as 'self'). No iframe, no plugin, no remote fonts or CMaps: a PDF that
 * needs a font it does not embed is drawn with a fallback font. The file comes from this server by its hash (in the app
 * through the app, which adds the key), as bytes; pdf.js never fetches by itself.
 */

pdfjs.GlobalWorkerOptions.workerSrc = './pdf.worker.js';

const docs = new Map<string, Promise<PDFDocumentProxy>>();

/** Opens a PDF of this server (cached per address while the page is open). */
export function openPdf(url: string): Promise<PDFDocumentProxy> {
  let p = docs.get(url);
  if (!p) {
    p = fetch(url, { credentials: 'same-origin' }).then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = new Uint8Array(await r.arrayBuffer());
      // isEvalSupported: false (review 6.5c, R65C-10): pdf.js 6 no longer compiles functions with eval (checked: no eval
      // or new Function in the worker), the option is passed anyway so a future version cannot turn it back on.
      return pdfjs.getDocument({ data, useWasm: false, enableXfa: false, stopAtErrors: false, ...({ isEvalSupported: false } as object) }).promise;
    });
    docs.set(url, p);
    p.catch(() => docs.delete(url));
    if (docs.size > 8) docs.delete(docs.keys().next().value ?? '');
  }
  return p;
}

/** Draws one page into a canvas that fits `width` CSS pixels; returns the canvas. */
export async function drawPage(doc: PDFDocumentProxy, n: number, width: number, scaleBy = 1): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(Math.min(Math.max(1, n), doc.numPages));
  const base = page.getViewport({ scale: 1 });
  const scale = (width / base.width) * scaleBy;
  const d = Math.min(2, globalThis.devicePixelRatio || 1);
  const vp = page.getViewport({ scale: scale * d });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  canvas.style.width = `${Math.floor(vp.width / d)}px`;
  canvas.style.height = `${Math.floor(vp.height / d)}px`;
  await page.render({ canvas, viewport: vp }).promise;
  return canvas;
}

/** The text of a page with its layer for selecting and copying (positioned over the canvas). */
export async function textLayer(doc: PDFDocumentProxy, n: number, width: number, scaleBy: number, into: HTMLElement): Promise<string> {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: (width / base.width) * scaleBy });
  const content = await page.getTextContent();
  into.replaceChildren();
  into.style.setProperty('--scale-factor', String(vp.scale));
  const layer = new pdfjs.TextLayer({ textContentSource: content, container: into, viewport: vp });
  await layer.render();
  return content.items.map((i) => ('str' in i ? i.str : '')).join(' ');
}

/** A PDF embed in a note (`![[Datei.pdf#page=3]]`): its page as a picture, a click opens the viewer. */
export async function embedPage(el: HTMLElement): Promise<void> {
  if (el.dataset.done) return;
  el.dataset.done = '1';
  try {
    const doc = await openPdf(el.dataset.pdf ?? '');
    const canvas = await drawPage(doc, Number(el.dataset.page ?? '1') || 1, Math.min(700, el.clientWidth || 600));
    canvas.className = 'pdf-page';
    el.insertBefore(canvas, el.firstChild);
  } catch {
    el.classList.add('failed');
  }
}
