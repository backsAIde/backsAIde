import { extractMeta, type NoteMeta } from '../meta.js';
import { fieldOf, fileRefs, parsePinnwand, type CanvasDoc, type CanvasItem } from './format.js';
import { importJsonCanvas } from './jsoncanvas.js';

/** Files a board card may show as a note (the rest are attachments: pictures, PDF, audio, video). */
export const NOTE_FILE = /\.(md|pinnwand|ansicht|base|canvas)$/i;

/**
 * Metadata of a board for the index (6.8): its file cards are embeds. Cards that point at notes use exact vault paths
 * (the link target starts with `/`); cards that show an attachment name it like `![[name.pdf]]` does, so the board
 * counts as a user of that attachment (review 6.8x, R68X-4: a hidden board keeps its attachments hidden).
 *
 * Review 6.8c (R68C-1): text cards are shown with the reading view's renderer, so their links, embeds and `bsa:`
 * attachments count like those of a note (resolved from the board's own path, as the page does); the background picture
 * of a group card counts like a file card. Only the card texts are read as Markdown, never the JSON around them (a colour
 * `#FF0000` is no tag), and only links, embeds and attachments are taken from them.
 */
function boardMeta(doc: CanvasDoc | null): NoteMeta {
  const meta = extractMeta('');
  if (!doc) return meta;
  const asEmbed = (file: string, subpath: string): void => {
    const note = NOTE_FILE.test(file);
    meta.embeds.push({ raw: file, target: note ? `/${file}` : file, subpath, display: null, embed: true, kind: 'wiki', line: 0 });
  };
  for (const r of fileRefs(doc)) asEmbed(r.file, r.subpath);
  const attachments = new Set<string>();
  for (const n of doc.nodes) {
    const art = fieldOf(n, 'art');
    if (art === 'gruppe') {
      const bg = fieldOf(n, 'hintergrund');
      if (typeof bg === 'string' && bg !== '') asEmbed(bg, '');
    } else if (art === 'text') {
      const text = fieldOf(n, 'text');
      if (typeof text !== 'string' || text === '') continue;
      const m = extractMeta(text);
      // Lines of a card text mean nothing in the board file; the rename rewrite finds the links in the card again.
      for (const l of m.links) meta.links.push({ ...l, line: 0 });
      for (const l of m.embeds) meta.embeds.push({ ...l, line: 0 });
      for (const h of m.attachments) attachments.add(h);
    }
  }
  meta.attachments = [...attachments];
  return meta;
}

/** The texts of the text cards of a board, with their card (for rewriting links in them). */
export function textCards(doc: CanvasDoc): { item: CanvasItem; text: string }[] {
  const out: { item: CanvasItem; text: string }[] = [];
  for (const n of doc.nodes) {
    const text = fieldOf(n, 'text');
    if (fieldOf(n, 'art') === 'text' && typeof text === 'string' && text !== '') out.push({ item: n, text });
  }
  return out;
}

/** Metadata of a `.pinnwand` file. */
export function pinnwandMeta(text: string): NoteMeta {
  try {
    return boardMeta(parsePinnwand(text));
  } catch {
    return boardMeta(null);
  }
}

/** Metadata of an Obsidian `.canvas` file kept in a vault (6.8): read as JSON Canvas, never as Markdown. */
export function jsonCanvasMeta(text: string): NoteMeta {
  try {
    return boardMeta(importJsonCanvas(text));
  } catch {
    return boardMeta(null);
  }
}

/** True for the path of a board file. */
export const isPinnwandPath = (path: string): boolean => /\.pinnwand$/i.test(path);
