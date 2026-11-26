import { tags } from '@lezer/highlight';
import { GFM, parser as baseParser, type InlineContext, type MarkdownConfig, type MarkdownParser } from '@lezer/markdown';

/**
 * Obsidian syntax on top of @lezer/markdown, used by the editor (live preview, highlighting) and the reading view, so
 * both understand a note the same way: `[[wiki links]]`, `![[embeds]]`, `==highlights==`, `%%comments%%` and `#tags`.
 * Callouts (`> [!note]`) are ordinary block quotes in the tree; the renderer and the live preview look at their first line.
 */

const PUNCT = /[\p{P}\p{S}]/u;
const TAG_CHAR = /[\p{L}\p{N}\p{M}_\-/]/u;

function wiki(cx: InlineContext, next: number, pos: number, embed: boolean): number {
  const open = embed ? pos + 1 : pos;
  if (cx.char(open) !== 91 || cx.char(open + 1) !== 91) return -1;
  for (let i = open + 2; i < cx.end; i++) {
    const c = cx.char(i);
    if (c === 10 || c === 91) return -1;
    if (c === 93 && cx.char(i + 1) === 93) {
      if (i === open + 2) return -1;
      const marks = [cx.elt('WikiMark', pos, open + 2), cx.elt('WikiTarget', open + 2, i), cx.elt('WikiMark', i, i + 2)];
      return cx.addElement(cx.elt(embed ? 'Embed' : 'WikiLink', pos, i + 2, marks));
    }
  }
  return -1;
}

const HighlightDelim = { resolve: 'Highlight', mark: 'HighlightMark' };

export const Obsidian: MarkdownConfig = {
  defineNodes: [
    { name: 'WikiLink', style: tags.link },
    { name: 'Embed', style: tags.link },
    { name: 'WikiMark', style: tags.processingInstruction },
    { name: 'WikiTarget', style: tags.link },
    { name: 'Highlight', style: { 'Highlight/...': tags.special(tags.content) } },
    { name: 'HighlightMark', style: tags.processingInstruction },
    { name: 'ObsidianComment', style: tags.comment },
    { name: 'Tag', style: tags.labelName },
    { name: 'MathInline', style: tags.special(tags.string) },
    { name: 'MathBlock', style: tags.special(tags.string) },
  ],
  parseInline: [
    {
      // Math (6.5): $$block$$ (also over several lines of a paragraph) and $inline$ like Obsidian: no space after the
      // opening and before the closing $, no digit right after the closing one (so "$5 and $6" stays text).
      name: 'Math',
      parse(cx, next, pos) {
        if (next !== 36) return -1;
        if (cx.char(pos + 1) === 36) {
          for (let i = pos + 2; i < cx.end - 1; i++) if (cx.char(i) === 36 && cx.char(i + 1) === 36) return i === pos + 2 ? -1 : cx.addElement(cx.elt('MathBlock', pos, i + 2));
          return -1;
        }
        const first = cx.char(pos + 1);
        if (first === 32 || first === 9 || first === 10 || first === -1) return -1;
        for (let i = pos + 1; i < cx.end; i++) {
          const c = cx.char(i);
          if (c === 92) {
            i++;
            continue;
          }
          if (c !== 36) continue;
          const before = cx.char(i - 1);
          if (before === 32 || before === 9 || before === 10) return -1;
          const after = cx.char(i + 1);
          if (after >= 48 && after <= 57) return -1;
          return cx.addElement(cx.elt('MathInline', pos, i + 1));
        }
        return -1;
      },
      before: 'Escape',
    },
    {
      name: 'Embed',
      parse: (cx, next, pos) => (next === 33 ? wiki(cx, next, pos, true) : -1),
      before: 'Image',
    },
    {
      name: 'WikiLink',
      parse: (cx, next, pos) => (next === 91 ? wiki(cx, next, pos, false) : -1),
      before: 'Link',
    },
    {
      name: 'Highlight',
      parse(cx, next, pos) {
        if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 2, pos + 3);
        const sBefore = /\s|^$/.test(before);
        const sAfter = /\s|^$/.test(after);
        const pBefore = PUNCT.test(before);
        const pAfter = PUNCT.test(after);
        return cx.addDelimiter(HighlightDelim, pos, pos + 2, !sAfter && (!pAfter || sBefore || pBefore), !sBefore && (!pBefore || sAfter || pAfter));
      },
      after: 'Emphasis',
    },
    {
      name: 'ObsidianComment',
      parse(cx, next, pos) {
        if (next !== 37 || cx.char(pos + 1) !== 37) return -1;
        for (let i = pos + 2; i < cx.end - 1; i++) if (cx.char(i) === 37 && cx.char(i + 1) === 37) return cx.addElement(cx.elt('ObsidianComment', pos, i + 2));
        // An unclosed comment hides the rest of the block, as in Obsidian.
        return cx.addElement(cx.elt('ObsidianComment', pos, cx.end));
      },
      before: 'Emphasis',
    },
    {
      name: 'Tag',
      parse(cx, next, pos) {
        if (next !== 35) return -1;
        const before = cx.slice(pos - 1, pos);
        if (before !== '' && !/[\s(,;]/.test(before)) return -1;
        let end = pos + 1;
        while (end < cx.end && TAG_CHAR.test(cx.slice(end, end + 1))) end++;
        const name = cx.slice(pos + 1, end);
        // A tag needs at least one character that is not a digit (#123 is no tag in Obsidian).
        if (!name || /^[\d/]+$/.test(name)) return -1;
        return cx.addElement(cx.elt('Tag', pos, end));
      },
    },
  ],
};

/** The one parser of the reading view: CommonMark, GitHub tables, task lists, strike-through, autolinks, plus Obsidian. */
export const markdownParser: MarkdownParser = baseParser.configure([GFM, Obsidian]);

export { splitWiki } from '../wikilink.js';

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const AUDIO = /\.(mp3|wav|m4a|ogg|flac|webm|3gp)$/i;
const VIDEO = /\.(mp4|mkv|mov|ogv)$/i;
const PDF = /\.pdf$/i;

export type EmbedKind = 'image' | 'audio' | 'video' | 'pdf' | 'note' | 'file';

export function embedKind(target: string): EmbedKind {
  if (IMAGE.test(target)) return 'image';
  if (AUDIO.test(target)) return 'audio';
  if (VIDEO.test(target)) return 'video';
  if (PDF.test(target)) return 'pdf';
  return /\.[A-Za-z0-9]{1,8}$/.test(target) && !/\.md$/i.test(target) ? 'file' : 'note';
}
