import { embedKindOf, inlineText, parseNote, wikiLabel, type Block, type Inline } from './markdown.js';

/**
 * What the writers of 6.8 may look up while exporting one note. Both answers come from what the person may read: a
 * hidden note or attachment gives the same `null` as a missing one, so an export shows the same placeholder for both.
 */
export interface ExportContext {
  /** Text of an embedded note (`![[Name]]`), resolved from the exported note; null when missing or hidden. */
  noteText?(target: string): { name: string; text: string } | null;
  /** A picture by its link (`bsa:HASH`, a file name, a path); null when missing, hidden or no picture. */
  image?(src: string): ExportImage | null;
}

export interface ExportImage {
  bytes: Uint8Array;
  mime: 'image/png' | 'image/jpeg' | 'image/gif';
  name: string;
}

/** Notes embedded in embedded notes are shown as links from this depth on (as in the reading view). */
export const MAX_EMBED_DEPTH = 2;
/** At most this many embedded notes are inlined in one export; later ones show their name (review 6.8x, R68X-6). */
export const MAX_EMBEDS = 50;

/** The context with a budget for embedded notes (a note embedding itself many times stays small). */
export function withEmbedBudget(ctx: ExportContext, max = MAX_EMBEDS): ExportContext {
  const lookup = ctx.noteText;
  if (!lookup) return ctx;
  let used = 0;
  return {
    ...ctx,
    noteText: (target) => {
      if (used >= max) return null;
      const n = lookup(target);
      if (n) used++;
      return n;
    },
  };
}

function inline(c: Inline[], ctx: ExportContext, depth: number, out: string[]): string {
  return c.map((x) => {
    switch (x.t) {
      case 'text':
      case 'code':
      case 'math':
        return x.s;
      case 'br':
        return '\n';
      case 'wiki':
        return wikiLabel(x);
      case 'embed': {
        if (embedKindOf(x.target) === 'note' && depth < MAX_EMBED_DEPTH) {
          const n = ctx.noteText?.(x.target) ?? null;
          if (n) {
            // The embedded note follows as its own paragraph(s).
            out.push(blocksText(parseNote(n.text).blocks, ctx, depth + 1, ''));
            return '';
          }
        }
        return x.display && !/^\d{1,4}(x\d{1,4})?$/.test(x.display) ? x.display : x.target;
      }
      case 'image':
        return x.alt;
      case 'link': {
        const label = inlineText(x.c);
        return /^(https?:|mailto:)/i.test(x.href) && label !== x.href ? `${label} (${x.href})` : label;
      }
      default:
        return inline(x.c, ctx, depth, out);
    }
  }).join('');
}

function para(c: Inline[], ctx: ExportContext, depth: number, prefix: string): string {
  const extra: string[] = [];
  const text = inline(c, ctx, depth, extra);
  const own = text.trim() === '' ? [] : [text.split('\n').map((l) => (prefix + l).trimEnd()).join('\n')];
  return [...own, ...extra.map((e) => e.split('\n').map((l) => prefix + l).join('\n'))].join('\n\n');
}

function blocksText(blocks: Block[], ctx: ExportContext, depth: number, prefix: string): string {
  const parts: string[] = [];
  for (const b of blocks) {
    switch (b.t) {
      case 'heading':
      case 'para':
        parts.push(para(b.c, ctx, depth, prefix));
        break;
      case 'hr':
        parts.push(`${prefix}----------`);
        break;
      case 'code':
      case 'math':
        parts.push(b.text.split('\n').map((l) => prefix + l).join('\n'));
        break;
      case 'quote': {
        const title = inline(b.title, ctx, depth, []);
        const head = b.callout ? [`${prefix}> ${title || b.callout.charAt(0).toUpperCase() + b.callout.slice(1)}`] : [];
        const body = blocksText(b.blocks, ctx, depth, `${prefix}> `);
        parts.push([...head, body].filter((x) => x !== '').join('\n'));
        break;
      }
      case 'table': {
        const row = (cells: Inline[][]): string => prefix + cells.map((c) => inline(c, ctx, depth, []).replace(/\n/g, ' ')).join('\t');
        parts.push([row(b.head), ...b.rows.map(row)].join('\n'));
        break;
      }
      case 'list': {
        const lines: string[] = [];
        b.items.forEach((it, n) => {
          const mark = b.ordered ? `${b.start + n}. ` : '- ';
          const box = it.task === null ? '' : it.task === ' ' ? '[ ] ' : `[${it.task}] `;
          const first = para(it.c, ctx, depth, '');
          const firstLines = first.split('\n');
          lines.push(`${prefix}${mark}${box}${firstLines[0] ?? ''}`);
          for (const l of firstLines.slice(1)) lines.push(`${prefix}  ${l}`);
          const kids = blocksText(it.children, ctx, depth, `${prefix}  `);
          if (kids) lines.push(kids);
        });
        parts.push(lines.join('\n'));
        break;
      }
    }
  }
  return parts.filter((p) => p !== '').join('\n\n');
}

/** A note as plain text: no formatting marks, links as their text, embedded notes the person may read inlined. */
export function noteToPlainText(md: string, ctx: ExportContext = {}): string {
  const text = blocksText(parseNote(md).blocks, withEmbedBudget(ctx), 0, '');
  return text === '' ? '' : `${text}\n`;
}
