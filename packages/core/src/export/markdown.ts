import { parseFrontMatter, type PropertyValue } from '../frontmatter.js';
import { splitLink } from '../meta.js';

/**
 * A small block model of a note (6.8 exports): what DOCX, plain text and Evernote's ENML are written from. Own parser
 * after the CommonMark ideas the app already follows (headings, paragraphs, lists with tasks, quotes and callouts, code,
 * `$$` maths, pipe tables, rules) and Obsidian's documented extras (wiki links, embeds `![[x]]`, `==highlight==`,
 * `%%comments%%`). It never builds HTML; every writer escapes for its own format. Linear in the input: closing
 * delimiters that were not found once are not searched again, and nesting is limited.
 */

export type Inline =
  | { t: 'text'; s: string }
  | { t: 'strong' | 'em' | 'del' | 'mark'; c: Inline[] }
  | { t: 'code'; s: string }
  | { t: 'math'; s: string }
  /** A Markdown link (`[text](href)`, `<https://…>` or a bare web address). */
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'wiki'; target: string; subpath: string; display: string | null }
  | { t: 'embed'; target: string; subpath: string; display: string | null }
  /** A Markdown picture `![alt](src)` (also `bsa:HASH`). */
  | { t: 'image'; src: string; alt: string }
  | { t: 'br' };

export interface ListItem {
  /** The character between the brackets of a task (`' '`, `'x'` …), or null for a plain item. */
  task: string | null;
  c: Inline[];
  children: Block[];
}

export type Block =
  | { t: 'heading'; level: number; c: Inline[] }
  | { t: 'para'; c: Inline[] }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'quote'; blocks: Block[]; callout: string | null; title: Inline[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'math'; text: string }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'hr' };

export interface ParsedNote {
  properties: Record<string, PropertyValue>;
  blocks: Block[];
}

const MAX_BLOCK_DEPTH = 16;
const MAX_INLINE_DEPTH = 8;

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const QUOTE = /^ {0,3}> ?/;
// `[\s\S]*` and not `.*`: a `\r` or U+2028 at the end would make `.*$` fail and backtrack over the spaces (R68B-1).
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:[ \t]+([\s\S]*))?$/;
const TASK = /^\[(.)\][ \t]+/;

const isBlank = (c: string): boolean => c === ' ' || c === '\t';

/**
 * Review 6.8b (R68B-1): headings, rules and table separators are read by hand in one pass; the regular expressions
 * they replace backtracked on long runs of spaces (seconds for one line).
 */
function headingOf(line: string): { level: number; text: string } | null {
  let i = 0;
  while (i < 3 && line.charAt(i) === ' ') i++;
  let level = 0;
  while (level < 7 && line.charAt(i + level) === '#') level++;
  if (level === 0 || level > 6) return null;
  const rest = line.slice(i + level);
  if (rest !== '' && !isBlank(rest.charAt(0))) return null;
  let end = rest.length;
  while (end > 0 && isBlank(rest.charAt(end - 1))) end--;
  let start = 0;
  while (start < end && isBlank(rest.charAt(start))) start++;
  let text = rest.slice(start, end);
  // A closing run of # after a blank is not part of the text.
  let h = text.length;
  while (h > 0 && text.charAt(h - 1) === '#') h--;
  if (h < text.length && h > 0 && isBlank(text.charAt(h - 1))) {
    let k = h;
    while (k > 0 && isBlank(text.charAt(k - 1))) k--;
    text = text.slice(0, k);
  }
  return { level, text };
}

/** A thematic break: up to three spaces, then three or more of one of - * _ with only blanks between. */
function isRule(line: string): boolean {
  let i = 0;
  while (i < 3 && line.charAt(i) === ' ') i++;
  const c = line.charAt(i);
  if (c !== '-' && c !== '*' && c !== '_') return false;
  let n = 0;
  for (; i < line.length; i++) {
    const d = line.charAt(i);
    if (d === c) n++;
    else if (!isBlank(d)) return false;
  }
  return n >= 3;
}

/** The separator row of a table: cells of `:?-+:?` between pipes. */
function isTableSep(line: string): boolean {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  const cells = s.split('|');
  for (const raw of cells) {
    const cell = raw.trim();
    let a = 0;
    let b = cell.length;
    if (cell.charAt(a) === ':') a++;
    if (b > a && cell.charAt(b - 1) === ':') b--;
    if (b <= a) return false;
    for (let k = a; k < b; k++) if (cell.charAt(k) !== '-') return false;
  }
  return true;
}

/** Trailing punctuation that ends a bare web address in text (one pass from the end). */
function withoutPunctTail(url: string): string {
  let end = url.length;
  while (end > 0 && '.,;:!?)]}\'"'.includes(url.charAt(end - 1))) end--;
  return url.slice(0, end);
}

/** Width of leading white space (a tab counts four). */
function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

/** Removes `n` columns of leading white space. */
function dedent(line: string, n: number): string {
  let i = 0;
  let col = 0;
  while (i < line.length && col < n) {
    const ch = line[i];
    if (ch === ' ') col++;
    else if (ch === '\t') col += 4;
    else break;
    i++;
  }
  return line.slice(i);
}

/** Lines of the body without `%%comments%%` (outside code fences); a comment may span lines. */
function stripComments(lines: string[]): string[] {
  const out: string[] = [];
  let inComment = false;
  let fence: string | null = null;
  for (const line of lines) {
    if (!inComment) {
      const f = FENCE.exec(line);
      if (fence) {
        if (f && f[1]?.[0] === fence[0] && (f[1]?.length ?? 0) >= fence.length && line.trim() === f[1]) fence = null;
        out.push(line);
        continue;
      }
      if (f) {
        fence = f[1] ?? null;
        out.push(line);
        continue;
      }
    }
    let kept = '';
    let rest = line;
    let had = false;
    for (;;) {
      const at = rest.indexOf('%%');
      if (at < 0) {
        if (!inComment) kept += rest;
        break;
      }
      had = true;
      if (!inComment) kept += rest.slice(0, at);
      inComment = !inComment;
      rest = rest.slice(at + 2);
    }
    // A line that only held (part of) a comment disappears instead of leaving an empty line.
    if (had && kept.trim() === '') continue;
    if (!inComment || kept !== '') out.push(kept);
  }
  return out;
}

const isTableRow = (l: string): boolean => l.includes('|');

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  let code = false;
  let wiki = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] as string;
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '\\|';
      i++;
      continue;
    }
    if (ch === '`') code = !code;
    if (!code && s.startsWith('[[', i)) wiki++;
    if (!code && s.startsWith(']]', i) && wiki > 0) wiki--;
    if (ch === '|' && !code && wiki === 0) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/** True when `line` starts a block other than a paragraph (it ends a paragraph). */
function startsBlock(line: string, next: string | undefined): boolean {
  return FENCE.test(line) || headingOf(line) !== null || isRule(line) || QUOTE.test(line) || ITEM.test(line) || line.trim() === '$$' || (isTableRow(line) && next !== undefined && isTableSep(next));
}

function parseBlocks(lines: string[], depth: number): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (depth >= MAX_BLOCK_DEPTH) {
      out.push({ t: 'para', c: [{ t: 'text', s: lines.slice(i).join('\n') }] });
      break;
    }
    const f = FENCE.exec(line);
    if (f) {
      const mark = f[1] as string;
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const l = lines[i] as string;
        const g = FENCE.exec(l);
        if (g && g[1]?.[0] === mark[0] && (g[1]?.length ?? 0) >= mark.length && l.trim() === g[1]) {
          i++;
          break;
        }
        body.push(l);
        i++;
      }
      out.push({ t: 'code', lang: f[2] ?? '', text: body.join('\n') });
      continue;
    }
    if (line.trim() === '$$') {
      const body: string[] = [];
      i++;
      while (i < lines.length && (lines[i] as string).trim() !== '$$') body.push(lines[i++] as string);
      i++;
      out.push({ t: 'math', text: body.join('\n') });
      continue;
    }
    const h = headingOf(line);
    if (h) {
      out.push({ t: 'heading', level: h.level, c: parseInline(h.text, 0) });
      i++;
      continue;
    }
    if (isRule(line)) {
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] as string)) body.push((lines[i++] as string).replace(QUOTE, ''));
      const callout = /^\[!([^\]\s]+)\][+-]?[ \t]*([\s\S]*)$/.exec(body[0] ?? '');
      if (callout) {
        out.push({ t: 'quote', callout: (callout[1] as string).toLowerCase(), title: parseInline(callout[2] ?? '', 0), blocks: parseBlocks(body.slice(1), depth + 1) });
      } else out.push({ t: 'quote', callout: null, title: [], blocks: parseBlocks(body, depth + 1) });
      continue;
    }
    if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1] as string)) {
      const head = splitRow(line).map((c) => parseInline(c, 0));
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i] as string) && (lines[i] as string).trim() !== '') rows.push(splitRow(lines[i++] as string).map((c) => parseInline(c, 0)));
      out.push({ t: 'table', head, rows });
      continue;
    }
    if (ITEM.test(line)) {
      const r = parseList(lines, i, depth);
      out.push(r.block);
      i = r.next;
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && (lines[i] as string).trim() !== '' && !startsBlock(lines[i] as string, lines[i + 1])) para.push((lines[i++] as string).trim());
    out.push({ t: 'para', c: parseInline(para.join('\n'), 0) });
  }
  return out;
}

function parseList(lines: string[], start: number, depth: number): { block: Block; next: number } {
  const first = ITEM.exec(lines[start] as string) as RegExpExecArray;
  const base = indentOf(first[1] ?? '');
  const ordered = /\d/.test(first[2] ?? '');
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i] as string);
    if (!m || indentOf(m[1] ?? '') !== base || /\d/.test(m[2] ?? '') !== ordered) break;
    const content = base + (m[2] as string).length + 1;
    let text = m[3] ?? '';
    let task: string | null = null;
    const tk = TASK.exec(text);
    if (tk || /^\[(.)\]$/.test(text)) {
      task = text[1] as string;
      text = text.slice(tk ? tk[0].length : 3);
    }
    const own: string[] = [text.trim()];
    const child: string[] = [];
    i++;
    // Lazy continuation lines of the item's first paragraph.
    while (i < lines.length && (lines[i] as string).trim() !== '' && indentOf(lines[i] as string) <= base && !startsBlock(lines[i] as string, lines[i + 1])) own.push((lines[i++] as string).trim());
    while (i < lines.length) {
      const l = lines[i] as string;
      if (l.trim() === '') {
        // A blank line belongs to the item only when more of it follows (indented deeper than the marker).
        let j = i + 1;
        while (j < lines.length && (lines[j] as string).trim() === '') j++;
        if (j < lines.length && indentOf(lines[j] as string) > base) {
          for (; i < j; i++) child.push('');
          continue;
        }
        break;
      }
      if (indentOf(l) <= base) break;
      child.push(dedent(l, Math.min(indentOf(l), content)));
      i++;
    }
    items.push({ task, c: parseInline(own.join('\n'), 0), children: parseBlocks(child, depth + 1) });
    if (i < lines.length && (lines[i] as string).trim() === '') {
      let j = i;
      while (j < lines.length && (lines[j] as string).trim() === '') j++;
      const n = j < lines.length ? ITEM.exec(lines[j] as string) : null;
      if (n && indentOf(n[1] ?? '') === base && /\d/.test(n[2] ?? '') === ordered) i = j;
      else break;
    }
  }
  return { block: { t: 'list', ordered, start: ordered ? Number.parseInt(first[2] as string, 10) : 1, items }, next: i };
}

/** Text with backslash escapes resolved. */
const unescape = (s: string): string => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');


/** Parses inline Markdown. `depth` limits nesting of emphasis and link texts. */
export function parseInline(src: string, depth: number): Inline[] {
  const out: Inline[] = [];
  let text = '';
  const flush = (): void => {
    if (text) out.push({ t: 'text', s: text });
    text = '';
  };
  // The last search per delimiter: its answer holds for every later start up to the place found (or for every later
  // start when nothing was found), so a run of openers never searches the same stretch again (review 6.8x, R68X-2).
  const last = new Map<string, { from: number; at: number }>();
  const find = (delim: string, from: number): number => {
    const c = last.get(delim);
    if (c && from >= c.from && (c.at < 0 || from <= c.at)) return c.at;
    const at = src.indexOf(delim, from);
    last.set(delim, { from, at });
    return at;
  };
  const nested = (s: string): Inline[] => (depth >= MAX_INLINE_DEPTH ? [{ t: 'text', s }] : parseInline(s, depth + 1));
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    if (ch === '\\' && i + 1 < src.length) {
      const nx = src[i + 1] as string;
      if (nx === '\n') {
        flush();
        out.push({ t: 'br' });
        i += 2;
        continue;
      }
      if (/[!-/:-@[-`{-~]/.test(nx)) {
        text += nx;
        i += 2;
        continue;
      }
    }
    if (ch === '\n') {
      flush();
      out.push({ t: 'br' });
      i++;
      continue;
    }
    if (ch === '`') {
      let n = 1;
      while (src[i + n] === '`') n++;
      const run = '`'.repeat(n);
      const end = find(run, i + n);
      if (end >= 0) {
        flush();
        out.push({ t: 'code', s: src.slice(i + n, end).replace(/\n/g, ' ').replace(/^ (.*) $/, '$1') });
        i = end + n;
        continue;
      }
      text += run;
      i += n;
      continue;
    }
    if (src.startsWith('![[', i) || src.startsWith('[[', i)) {
      const embed = ch === '!';
      const open = i + (embed ? 3 : 2);
      const end = find(']]', open);
      // No line break and no second `[[` inside, checked with the cached searches (no scan of the slice each time).
      const nl = end > open ? find('\n', open) : -1;
      const inner = end > open ? find('[[', open) : -1;
      if (end > open && (nl < 0 || nl > end) && (inner < 0 || inner >= end)) {
        flush();
        const l = splitLink(src.slice(open, end));
        out.push({ t: embed ? 'embed' : 'wiki', target: l.target, subpath: l.subpath, display: l.display });
        i = end + 2;
        continue;
      }
    }
    if (ch === '[' || (ch === '!' && src[i + 1] === '[')) {
      const img = ch === '!';
      const open = i + (img ? 2 : 1);
      const close = find(']', open);
      const inner = close >= 0 ? find('[', open) : -1;
      if (close >= 0 && src[close + 1] === '(' && (inner < 0 || inner > close)) {
        const end = find(')', close + 2);
        if (end >= 0) {
          let target = src.slice(close + 2, end).trim();
          const titled = /^(\S+)\s+"[^"]*"$/.exec(target);
          if (titled) target = titled[1] as string;
          if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1);
          const label = src.slice(open, close);
          flush();
          if (img) out.push({ t: 'image', src: target, alt: unescape(label) });
          else out.push({ t: 'link', href: target, c: nested(label) });
          i = end + 1;
          continue;
        }
      }
    }
    if (ch === '<') {
      const auto = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(src.slice(i, i + 2100));
      if (auto) {
        flush();
        out.push({ t: 'link', href: auto[1] as string, c: [{ t: 'text', s: auto[1] as string }] });
        i += auto[0].length;
        continue;
      }
      if (/^<br\s*\/?>/i.test(src.slice(i, i + 6))) {
        flush();
        out.push({ t: 'br' });
        i += (/^<br\s*\/?>/i.exec(src.slice(i, i + 6)) as RegExpExecArray)[0].length;
        continue;
      }
    }
    if ((ch === 'h' || ch === 'H') && /^https?:\/\//i.test(src.slice(i, i + 8)) && (i === 0 || /[\s(]/.test(src[i - 1] as string))) {
      const m = /^https?:\/\/[^\s<>]+/i.exec(src.slice(i, i + 2100));
      if (m) {
        const url = withoutPunctTail(m[0]);
        flush();
        out.push({ t: 'link', href: url, c: [{ t: 'text', s: url }] });
        i += url.length;
        continue;
      }
    }
    if (ch === '$' && src[i + 1] !== '$' && src[i + 1] !== ' ' && src[i + 1] !== undefined) {
      const end = find('$', i + 1);
      if (end > i + 1 && src[end - 1] !== ' ' && !src.slice(i + 1, end).includes('\n')) {
        flush();
        out.push({ t: 'math', s: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    const pair = src.startsWith('**', i) ? '**' : src.startsWith('__', i) ? '__' : src.startsWith('~~', i) ? '~~' : src.startsWith('==', i) ? '==' : null;
    if (pair && src[i + 2] !== undefined && !/\s/.test(src[i + 2] as string)) {
      const end = find(pair, i + 2);
      if (end > i + 2 && !/\s/.test(src[end - 1] as string)) {
        flush();
        const kind = pair === '~~' ? 'del' : pair === '==' ? 'mark' : 'strong';
        out.push({ t: kind, c: nested(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    if ((ch === '*' || ch === '_') && src[i + 1] !== ch && src[i + 1] !== undefined && !/\s/.test(src[i + 1] as string) && (ch === '*' || i === 0 || !/[\p{L}\p{N}]/u.test(src[i - 1] as string))) {
      let end = find(ch, i + 1);
      // Skip a doubled delimiter inside (`*a **b** c*`).
      while (end >= 0 && src[end + 1] === ch) end = find(ch, end + 2);
      if (end > i + 1 && !/\s/.test(src[end - 1] as string) && (ch === '*' || !/[\p{L}\p{N}]/u.test(src[end + 1] ?? ' '))) {
        flush();
        out.push({ t: 'em', c: nested(src.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    text += ch;
    i++;
  }
  flush();
  return out;
}

/** Parses a note: its properties (front matter) and its blocks. */
export function parseNote(md: string): ParsedNote {
  const fm = parseFrontMatter(md);
  const body = md.slice(fm.present ? fm.bodyStart : 0).replace(/\r\n?/g, '\n');
  return { properties: fm.ok ? fm.properties : {}, blocks: parseBlocks(stripComments(body.split('\n')), 0) };
}

/** The text a wiki link shows (as the reading view does: the display text, else target and headings). */
export function wikiLabel(w: { target: string; subpath: string; display: string | null }): string {
  if (w.display !== null && w.display !== '') return w.display;
  if (w.target === '') return w.subpath.replace(/^#\^?/, '');
  return `${w.target}${w.subpath ? ` > ${w.subpath.replace(/^#\^?/, '').replace(/#/g, ' > ')}` : ''}`;
}

/** Plain text of inline content (links show their text). */
export function inlineText(c: Inline[]): string {
  return c.map((x) => {
    switch (x.t) {
      case 'text':
      case 'code':
      case 'math':
        return x.s;
      case 'br':
        return '\n';
      case 'wiki':
      case 'embed':
        return wikiLabel(x);
      case 'image':
        return x.alt;
      default:
        return inlineText(x.c);
    }
  }).join('');
}

/** Kind of an embedded file by its extension (as the reading view decides). */
export function embedKindOf(target: string): 'note' | 'image' | 'audio' | 'video' | 'pdf' | 'file' {
  if (/\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(target)) return 'image';
  if (/\.(mp3|wav|m4a|ogg|flac|webm|3gp)$/i.test(target)) return 'audio';
  if (/\.(mp4|mkv|mov|ogv)$/i.test(target)) return 'video';
  if (/\.pdf$/i.test(target)) return 'pdf';
  return /\.[A-Za-z0-9]{1,8}$/.test(target) && !/\.md$/i.test(target) ? 'file' : 'note';
}
