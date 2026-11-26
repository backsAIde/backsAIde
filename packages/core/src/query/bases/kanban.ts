import { parseFrontMatter } from '../../frontmatter.js';

/**
 * Markdown Kanban boards of the Kanban plugin (github.com/mgmeyers/obsidian-kanban): a note with the property
 * `kanban-plugin` whose `## headings` are lanes and whose list items below them are cards; the plugin's settings block
 * (`%% kanban:settings … %%`) stays untouched. Moving a card moves its lines (with indented continuation lines).
 */

export interface BoardCard {
  /** First and last line (0-based, inclusive) of the card in the note. */
  line: number;
  end: number;
  text: string;
  done: boolean;
}

export interface BoardLane {
  title: string;
  line: number;
  cards: BoardCard[];
}

export function isBoard(text: string): boolean {
  const fm = parseFrontMatter(text);
  return fm.ok && Object.prototype.hasOwnProperty.call(fm.properties, 'kanban-plugin');
}

export function parseBoard(text: string): BoardLane[] | null {
  if (!isBoard(text)) return null;
  const fm = parseFrontMatter(text);
  const lines = text.split(/\r?\n/);
  const lanes: BoardLane[] = [];
  let lane: BoardLane | null = null;
  let fence = false;
  for (let i = fm.lines; i < lines.length; i++) {
    const l = lines[i] ?? '';
    if (/^%%\s*kanban:settings/.test(l)) break;
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (fence) continue;
    const h = /^##\s+([\s\S]*)$/.exec(l);
    if (h) {
      lane = { title: (h[1] ?? '').trim(), line: i, cards: [] };
      lanes.push(lane);
      continue;
    }
    const c = /^[-*+]\s+(?:\[(.)\]\s+)?([\s\S]*)$/.exec(l);
    if (c && lane) {
      let end = i;
      while (end + 1 < lines.length && /^\s+\S/.test(lines[end + 1] ?? '')) end++;
      lane.cards.push({ line: i, end, text: [c[2] ?? '', ...lines.slice(i + 1, end + 1).map((x) => x.trim())].join('\n'), done: c[1] !== undefined && c[1] !== ' ' });
      i = end;
    }
  }
  return lanes;
}

/** Moves card `from.index` of lane `from.lane` to position `to.index` of lane `to.lane`; null when the board changed. */
export function moveCard(text: string, from: { lane: number; index: number }, to: { lane: number; index: number }): string | null {
  const lanes = parseBoard(text);
  const src = lanes?.[from.lane]?.cards[from.index];
  const dstLane = lanes?.[to.lane];
  if (!lanes || !src || !dstLane) return null;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const block = lines.slice(src.line, src.end + 1);
  // Where the block goes, in the line numbers before removing it.
  const others = dstLane.cards.filter((c) => c !== src);
  const idx = Math.max(0, Math.min(to.index, others.length));
  let at: number;
  if (idx < others.length) at = (others[idx] as BoardCard).line;
  else if (others.length) at = (others[others.length - 1] as BoardCard).end + 1;
  else {
    at = dstLane.line + 1;
    // Keep one empty line after the heading, as the plugin writes it.
    if ((lines[at] ?? '') === '') at++;
  }
  lines.splice(src.line, block.length);
  if (at > src.line) at -= block.length;
  lines.splice(at, 0, ...block);
  return lines.join(nl);
}
