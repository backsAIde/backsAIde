import { imageRefs, noteName, noteToDocx, noteToPlainText, sniffImage, type ExportContext, type ExportImage } from '@backsaide/core';
import type { FileInfo } from '../api.js';
import { saveFile } from '../download.js';
import { renderContext } from '../workspace/NoteView.js';
import { loadEngine } from '../workspace/engine-loader.js';
import type { Workspace } from '../workspace/state.js';

/**
 * Exports of one note (6.8), made in the page from what the person sees: the page only holds notes the person may read,
 * links resolve among them (`ws.view`), and pictures come only from this server's attachments the person may read (the
 * server answers 404 for others). A hidden note or picture therefore comes out exactly like a missing one.
 *
 * - Markdown: the note's text as stored.
 * - Text: plain text without formatting marks (core `noteToPlainText`), embedded notes inlined.
 * - HTML: the reading view's own renderer (escapes everything, builds only its own tags), pictures inlined as data
 *   addresses, a policy that loads nothing; a file to keep, never shown on this origin.
 * - Word: DOCX from core `noteToDocx` with the pictures.
 * PDF goes through the existing print path (Workspace, PdfExportDialog).
 */

export type NoteFormat = 'md' | 'txt' | 'html' | 'docx';

const MAX_PICTURES = 40;
const MAX_PICTURE = 8 * 1024 * 1024;

/** Address of an attachment the note names (`bsa:HASH` or a file name), only among the files the person may read. */
function fileUrlOf(ws: Workspace, files: FileInfo[], src: string): string | null {
  const bsa = /^<?bsa:([0-9a-f]{64})>?$/.exec(src.trim());
  if (bsa) return files.some((f) => f.hash === bsa[1]) ? ws.source.fileUrl(bsa[1] as string) : null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return null;
  let name = src;
  try {
    name = decodeURIComponent(src);
  } catch {
    /* as written */
  }
  const base = (name.split('/').pop() ?? '').toLowerCase();
  const f = files.find((x) => x.name.toLowerCase() === base);
  return f ? ws.source.fileUrl(f.hash) : null;
}

async function fetchPicture(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return null;
    const b = new Uint8Array(await res.arrayBuffer());
    return b.length <= MAX_PICTURE && sniffImage(b) ? b : null;
  } catch {
    return null;
  }
}

/** The lookups of the core writers, answered from the page's (readable) notes and attachments. */
async function context(ws: Workspace, path: string, files: FileInfo[], md: string): Promise<ExportContext> {
  const pictures = new Map<string, ExportImage>();
  for (const src of imageRefs(md).slice(0, MAX_PICTURES)) {
    const url = fileUrlOf(ws, files, src);
    const bytes = url ? await fetchPicture(url) : null;
    const mime = bytes ? sniffImage(bytes) : null;
    if (bytes && mime) pictures.set(src, { bytes, mime, name: src.split('/').pop() ?? 'Bild' });
  }
  return {
    noteText: (target) => {
      const p = ws.view.resolve(target, path);
      const n = p ? ws.notes.get(p) : undefined;
      return p && n && /\.md$/i.test(p) ? { name: noteName(p), text: n.content } : null;
    },
    image: (src) => pictures.get(src) ?? null,
  };
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const HTML_STYLE = 'body{font:16px/1.6 system-ui,-apple-system,Segoe UI,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#222;background:#fff}'
  + 'img{max-width:100%}pre{background:#f4f4f4;padding:.8rem;overflow:auto}code{background:#f4f4f4;padding:0 .2rem}table{border-collapse:collapse}th,td{border:1px solid #bbb;padding:.3rem .6rem}'
  + 'blockquote{border-left:3px solid #bbb;margin-left:0;padding-left:1rem;color:#555}.embed{border-left:2px solid #ccc;padding-left:1rem;margin:1rem 0}.embed-title{font-weight:600;color:#555}'
  + '.unresolved{color:#777}a.internal{color:#5a3e9e;text-decoration:none}.callout{border:1px solid #ccc;border-radius:6px;padding:.5rem 1rem;margin:1rem 0}mark{background:#ffef9e}';

/** A standalone HTML file of the note: the reading view's HTML with pictures inlined and nothing that loads from elsewhere. */
export async function noteHtml(ws: Workspace, path: string, files: FileInfo[]): Promise<string> {
  const n = ws.notes.get(path);
  if (!n) return '';
  const engine = await loadEngine();
  const html = engine.renderMarkdown(n.content, { ...renderContext(ws, path, files), bases: false });
  const tpl = document.createElement('template');
  // The HTML comes from the reading-view renderer (render.ts): every text escaped, only its own tags.
  tpl.innerHTML = html;
  const box = tpl.content;
  const prefix = ws.source.fileUrl('');
  let left = MAX_PICTURES;
  for (const img of [...box.querySelectorAll('img')]) {
    const src = img.getAttribute('src') ?? '';
    const bytes = left-- > 0 && src.startsWith(prefix) ? await fetchPicture(src) : null;
    const mime = bytes ? sniffImage(bytes) : null;
    if (bytes && mime) {
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      img.setAttribute('src', `data:${mime};base64,${btoa(bin)}`);
      img.removeAttribute('loading');
    } else {
      const span = document.createElement('span');
      span.className = 'unresolved';
      span.textContent = img.getAttribute('alt') ?? '';
      img.replaceWith(span);
    }
  }
  // Players, PDF pages and attachment links point at the server: in a file of its own they become their names.
  for (const el of [...box.querySelectorAll('audio, video, .pdf-embed, a.att')]) {
    const span = document.createElement('span');
    span.className = 'att';
    span.textContent = el.getAttribute('data-name') ?? el.textContent ?? (el.getAttribute('src') ?? '').split('/').pop() ?? '';
    el.replaceWith(span);
  }
  for (const a of [...box.querySelectorAll('a.internal')]) {
    a.removeAttribute('href');
    a.removeAttribute('data-link');
  }
  for (const el of [...box.querySelectorAll('[data-link], [data-run-query]')]) {
    el.removeAttribute('data-link');
    el.removeAttribute('data-run-query');
  }
  const div = document.createElement('div');
  div.appendChild(box);
  const title = noteName(path);
  return `<!doctype html>\n<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">\n<title>${esc(title)}</title>\n<style>${HTML_STYLE}</style>\n</head><body>\n<h1>${esc(title)}</h1>\n${div.innerHTML}\n</body></html>\n`;
}

/** Runs one export of a Markdown note; resolves false when the app refused or cancelled saving. */
export async function exportNote(ws: Workspace, path: string, files: FileInfo[], format: NoteFormat): Promise<boolean> {
  const n = ws.notes.get(path);
  if (!n) return false;
  const name = noteName(path) || 'Notiz';
  if (format === 'md') return saveFile(`${name}.md`, 'text/markdown', n.content);
  const ctx = await context(ws, path, files, n.content);
  if (format === 'txt') return saveFile(`${name}.txt`, 'text/plain', noteToPlainText(n.content, ctx));
  if (format === 'html') return saveFile(`${name}.html`, 'text/html', await noteHtml(ws, path, files));
  const docx = noteToDocx(n.content, ctx, { title: name });
  return saveFile(`${name}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', new Blob([docx.buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
}
