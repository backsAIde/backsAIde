import { canvasFromY, canvasOutline, exportJsonCanvas, noteName, type YModule } from '@backsaide/core';
import type * as YT from 'yjs';
import { saveFile } from '../download.js';
import { t } from '../i18n.js';
import { exportPdf, DEFAULT_PDF_EXPORT } from '../workspace/print.js';
import { resolveFile, safeUrl, type CardHost } from './Cards.js';
import type { ExportFormat } from './Controls.js';
import { arrowHead, bounds, colorValue, edgePath } from './geometry.js';
import type { Card, Edge } from './model.js';

/**
 * Exports of the Pinnwand (6.8): picture (PNG, SVG), PDF (the browser's print path, in the app the print service),
 * JSON Canvas for Obsidian and a Markdown outline. All are made in the page from what the person sees: hidden or missing
 * files are the same placeholder as on the board, pictures only from this server's attachments the person may read.
 */

const PAD = 40;
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain text of Markdown for a picture (no formatting marks), wrapped to the card's width. */
export function wrapText(md: string, width: number, max: number, px = 7.2): string[] {
  const per = Math.max(4, Math.floor(width / px));
  // Only what can be shown, and one pass from the left (review 6.8, R68-8: the regexes it replaces backtracked).
  const plain = plainText(md.slice(0, Math.max(0, max) * (per + 1) * 4 + 4096));
  const out: string[] = [];
  for (const para of plain.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      if (word === '') continue;
      if ((line + ' ' + word).trim().length > per) {
        if (line) out.push(line);
        line = word.length > per ? `${word.slice(0, per - 1)}…` : word;
      } else line = (line ? `${line} ` : '') + word;
      if (out.length >= max) return out;
    }
    out.push(line);
    if (out.length >= max) return out;
  }
  return out;
}

/**
 * Markdown as plain text for pictures, in one scan: no front matter, no emphasis marks, no heading marks, `[[a|b]]` as
 * `b` (or `a`), `[x](y)` as `x`. Unclosed brackets stay as they are.
 */
export function plainText(md: string): string {
  let s = md;
  if (s.startsWith('---\n')) {
    const end = s.indexOf('\n---', 4);
    if (end >= 0) s = s.slice(s.indexOf('\n', end + 1) < 0 ? s.length : s.indexOf('\n', end + 1) + 1);
  }
  // Next place of a token, remembered: a search from a later place reuses the last answer (linear on runs of "[").
  const memo = new Map<string, { from: number; at: number }>();
  const find = (tok: string, from: number): number => {
    const m = memo.get(tok);
    if (m && from >= m.from && (m.at < 0 || m.at >= from)) return m.at;
    const at = s.indexOf(tok, from);
    memo.set(tok, { from, at });
    return at;
  };
  let out = '';
  let lineStart = true;
  let i = 0;
  while (i < s.length) {
    const c = s.charAt(i);
    if (lineStart) {
      lineStart = false;
      let j = i;
      while (j < s.length && j - i < 6 && s.charAt(j) === '#') j++;
      if (j > i && (s.charAt(j) === ' ' || s.charAt(j) === '\t')) {
        while (j < s.length && (s.charAt(j) === ' ' || s.charAt(j) === '\t')) j++;
        i = j;
        continue;
      }
    }
    if (c === '\n') {
      out += c;
      lineStart = true;
      i++;
      continue;
    }
    if (c === '*' || c === '_' || c === '`' || c === '~') {
      i++;
      continue;
    }
    const wiki = c === '[' && s.charAt(i + 1) === '[' ? i : c === '!' && s.startsWith('[[', i + 1) ? i + 1 : -1;
    if (wiki >= 0) {
      const close = find(']]', wiki + 2);
      const nl = find('\n', wiki + 2);
      if (close >= 0 && (nl < 0 || close < nl)) {
        const inner = s.slice(wiki + 2, close);
        const bar = inner.indexOf('|');
        out += bar >= 0 ? inner.slice(bar + 1) || inner.slice(0, bar) : inner;
        i = close + 2;
        continue;
      }
    }
    if (c === '[') {
      const close = find('](', i + 1);
      const nl = find('\n', i + 1);
      const end = close >= 0 ? find(')', close + 2) : -1;
      if (close >= 0 && end >= 0 && (nl < 0 || end < nl) && s.lastIndexOf('[', close) === i) {
        out += s.slice(i + 1, close);
        i = end + 1;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

/** Pictures of image cards as data addresses (same-origin attachments only), so the SVG stands on its own. */
async function pictures(host: CardHost, cards: Card[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const c of cards.slice(0, 2000)) {
    if (out.size >= 30) break;
    const file = c.art === 'datei' ? c.datei : c.art === 'gruppe' ? c.hintergrund : '';
    const r = file ? resolveFile(host, file) : null;
    if (!r || r.kind !== 'image' || out.has(r.url)) continue;
    try {
      const res = await fetch(r.url, { credentials: 'same-origin' });
      const b = await res.blob();
      if (!res.ok || b.size > 5_000_000 || !/^image\/(png|jpeg|gif|webp)$/.test(b.type)) continue;
      out.set(r.url, await new Promise<string>((ok, bad) => {
        const fr = new FileReader();
        fr.onload = () => ok(String(fr.result));
        fr.onerror = () => bad(new Error('read'));
        fr.readAsDataURL(b);
      }));
    } catch {
      /* the card shows its name instead */
    }
  }
  return out;
}

/** The board as a standalone SVG (light colours, as printed). */
export async function boardSvg(host: CardHost, cards: Card[], edges: Edge[]): Promise<{ svg: string; width: number; height: number }> {
  const b = bounds(cards) ?? { x: 0, y: 0, w: 400, h: 300 };
  const ox = b.x - PAD;
  const oy = b.y - PAD;
  const width = Math.ceil(b.w + 2 * PAD);
  const height = Math.ceil(b.h + 2 * PAD);
  const pics = await pictures(host, cards);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const parts: string[] = [`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`, `<g transform="translate(${-ox},${-oy})" font-family="system-ui, sans-serif" font-size="13">`];
  const ordered = [...cards.filter((c) => c.art === 'gruppe'), ...cards.filter((c) => c.art !== 'gruppe')];
  for (const c of ordered) {
    const col = colorValue(c.farbe) ?? '#9a9a9a';
    if (c.art === 'gruppe') {
      parts.push(`<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="8" fill="${esc(col)}" fill-opacity="0.08" stroke="${esc(col)}" stroke-width="2"/>`);
      const bg = c.hintergrund ? resolveFile(host, c.hintergrund) : null;
      const pic = bg && bg.kind === 'image' ? pics.get(bg.url) : undefined;
      if (pic) parts.push(`<image href="${esc(pic)}" x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" preserveAspectRatio="${c.hintergrundStil === 'seitenverhaeltnis' ? 'xMidYMid meet' : 'xMidYMid slice'}" opacity="0.6"/>`);
      parts.push(`<text x="${c.x + 4}" y="${c.y - 8}" font-size="16" font-weight="600" fill="#333">${esc(c.titel || t('Gruppe'))}</text>`);
      continue;
    }
    parts.push(`<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="6" fill="#ffffff" stroke="${esc(col)}" stroke-width="2"/>`);
    const lines: string[] = [];
    let pic: string | undefined;
    if (c.art === 'text') lines.push(...wrapText(c.text, c.w - 20, Math.floor((c.h - 16) / 17)));
    else if (c.art === 'link') lines.push(t('Webseite'), safeUrl(c.url) ?? c.url);
    else if (c.art === 'datei') {
      const r = resolveFile(host, c.datei);
      if (!r) lines.push(t('Datei nicht gefunden: {f}', { f: c.datei }));
      else if (r.kind === 'image') pic = pics.get(r.url);
      else if (r.kind === 'note') lines.push(noteName(r.path), '', ...wrapText(host.ws.notes.get(r.path)?.content ?? '', c.w - 20, Math.floor((c.h - 50) / 17)));
      else lines.push('path' in r ? noteName(r.path) : r.name);
    }
    if (pic) parts.push(`<image href="${esc(pic)}" x="${c.x + 2}" y="${c.y + 2}" width="${c.w - 4}" height="${c.h - 4}" preserveAspectRatio="xMidYMid meet"/>`);
    lines.forEach((l, i) => parts.push(`<text x="${c.x + 10}" y="${c.y + 22 + i * 17}" fill="#222">${esc(l)}</text>`));
  }
  for (const e of edges) {
    const a = byId.get(e.von);
    const z = byId.get(e.nach);
    if (!a || !z) continue;
    const p = edgePath(e, a, z);
    const col = colorValue(e.farbe) ?? '#777777';
    parts.push(`<path d="${p.d}" fill="none" stroke="${esc(col)}" stroke-width="2"/>`);
    if (e.nachEnde === 'pfeil') parts.push(`<polygon points="${arrowHead(p.to, p.toSide)}" fill="${esc(col)}"/>`);
    if (e.vonEnde === 'pfeil') parts.push(`<polygon points="${arrowHead(p.from, p.fromSide)}" fill="${esc(col)}"/>`);
    if (e.beschriftung) {
      const w = Math.min(240, e.beschriftung.length * 7 + 12);
      parts.push(`<rect x="${p.mid.x - w / 2}" y="${p.mid.y - 11}" width="${w}" height="22" rx="4" fill="#ffffff" stroke="${esc(col)}"/>`, `<text x="${p.mid.x}" y="${p.mid.y + 4}" text-anchor="middle" fill="#222">${esc(e.beschriftung.slice(0, 40))}</text>`);
    }
  }
  parts.push('</g>');
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`, width, height };
}

/** The SVG drawn into a picture (largest side at most 8000 pixels). */
async function svgToPng(svg: string, width: number, height: number): Promise<Blob> {
  const scale = Math.min(2, 8000 / Math.max(width, height));
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(width * scale));
  cv.height = Math.max(1, Math.round(height * scale));
  const ctx = cv.getContext('2d');
  if (!ctx) throw new Error('no 2d context');
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  return new Promise<Blob>((ok, bad) => cv.toBlob((b) => (b ? ok(b) : bad(new Error('png'))), 'image/png'));
}

/** Runs one export; the file name comes from the board's name. */
export async function exportBoard(format: ExportFormat, host: CardHost, Y: YModule, doc: YT.Doc, cards: Card[], edges: Edge[]): Promise<boolean> {
  const name = noteName(host.path).replace(/\.pinnwand$/i, '') || 'Pinnwand';
  if (format === 'canvas') return saveFile(`${name}.canvas`, 'application/json', exportJsonCanvas(canvasFromY(doc, Y)));
  if (format === 'markdown') return saveFile(`${name}.md`, 'text/markdown', `# ${name}\n\n${canvasOutline(canvasFromY(doc, Y))}\n`);
  if (cards.length === 0) {
    host.say(t('Eine leere Pinnwand lässt sich nicht als Bild exportieren.'));
    return false;
  }
  const { svg, width, height } = await boardSvg(host, cards, edges);
  if (format === 'svg') return saveFile(`${name}.svg`, 'image/svg+xml', svg);
  if (format === 'png') return saveFile(`${name}.png`, 'image/png', await svgToPng(svg, width, height));
  // PDF: the board as one page through the print path (landscape when wide).
  await exportPdf(`<div class="pw-print">${svg}</div>`, name, { ...DEFAULT_PDF_EXPORT, landscape: width > height }, () => undefined);
  return true;
}
