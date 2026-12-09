import { parseFrontMatter, propertyType, type PropertyType, type PropertyValue } from './frontmatter.js';

/**
 * Metadata of one note, the counterpart of Obsidian's `CachedMetadata`: links, embeds, headings, block ids, tags
 * (from the text and from the `tags` property), properties, aliases, tasks and footnotes. Text inside fenced code
 * blocks, inline code and `%%comments%%` is not looked at, as in Obsidian.
 */

export interface LinkRef {
  /** The link as written, without brackets: `Note#Heading|Text`. */
  raw: string;
  /** Path part (may be empty for links inside the note, `[[#Heading]]`). */
  target: string;
  /** `#Heading#Sub` or `#^block`, including the leading `#`, or ''. */
  subpath: string;
  /** Display text after `|` (wiki) or the text in brackets (Markdown), or null. */
  display: string | null;
  embed: boolean;
  kind: 'wiki' | 'markdown' | 'property';
  /** 0-based line of the note (front matter lines count). */
  line: number;
  /** Property name for links in properties. */
  property?: string;
}

export interface Heading {
  level: number;
  text: string;
  line: number;
}

export interface Task {
  line: number;
  /** The character between the brackets: ' ' open, 'x' done, anything else a custom state. */
  status: string;
  done: boolean;
  text: string;
  /** Indentation in characters (nesting). */
  indent: number;
}

export interface NoteMeta {
  links: LinkRef[];
  embeds: LinkRef[];
  headings: Heading[];
  /** Block ids (`^id`) with their line, lower case as Obsidian compares them. */
  blocks: { id: string; line: number }[];
  /** Tags without `#`, as written; from the text and from the `tags` property. */
  tags: { tag: string; line: number; source: 'text' | 'property' }[];
  properties: Record<string, PropertyValue>;
  propertyTypes: Record<string, PropertyType>;
  /** The front matter could not be read (shown as source by Obsidian). */
  frontMatterError: boolean;
  aliases: string[];
  tasks: Task[];
  footnotes: { refs: string[]; defs: string[] };
  /** Attachments of this server (`bsa:HASH`) the note points at. */
  attachments: string[];
}

/**
 * Links in a line, found in one pass (6.8 review: the regular expressions `(!?)\[\[([^\]\n]+?)\]\]`,
 * `(!?)\[([^\]\n]*)\]\(…\)` and `\[\^([^\]\s]+)\]` backtracked quadratically on a long run of `[`, so one hostile line
 * blocked the server on every write). Same matches as those expressions (a fuzz test compares them): leftmost, not
 * overlapping; the next `]`, line break or white space is searched once and reused while the scan moves forward.
 */
interface Hit {
  index: number;
  0: string;
  1: string;
  2: string;
  3?: string;
}

/** First position ≥ p matching `re` (global), cached for a forward scan. */
function nextOf(s: string, re: RegExp): (p: number) => number {
  let at = -2;
  return (p) => {
    if (at === -1 || at >= p) return at;
    re.lastIndex = p;
    const m = re.exec(s);
    at = m ? m.index : -1;
    return at;
  };
}

/** `[[raw]]` and `![[raw]]` (raw without `]` and line breaks). */
function wikiHits(s: string): Hit[] {
  const out: Hit[] = [];
  const stop = nextOf(s, /[\]\n]/g);
  let i = 0;
  while (i < s.length) {
    const at = s.indexOf('[[', i);
    if (at < 0) break;
    const bang = at - 1 >= i && s[at - 1] === '!';
    const c = stop(at + 2);
    if (c > at + 2 && s[c] === ']' && s[c + 1] === ']') {
      const start = bang ? at - 1 : at;
      out.push({ index: start, 0: s.slice(start, c + 2), 1: bang ? '!' : '', 2: s.slice(at + 2, c) });
      i = c + 2;
    } else i = at + 1;
  }
  return out;
}

const MD_TAIL = /\(\s*(<[^>\n]*>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)/y;

/** `[label](dest "title")` and `![…](…)` (label without `]` and line breaks). */
function mdLinkHits(s: string): Hit[] {
  const out: Hit[] = [];
  const stop = nextOf(s, /[\]\n]/g);
  const tails = new Map<number, RegExpExecArray | null>();
  let i = 0;
  while (i < s.length) {
    const at = s.indexOf('[', i);
    if (at < 0) break;
    const c = stop(at + 1);
    if (c < 0) break;
    let tail: RegExpExecArray | null = null;
    if (s[c] === ']' && s[c + 1] === '(') {
      if (!tails.has(c)) {
        MD_TAIL.lastIndex = c + 1;
        tails.set(c, MD_TAIL.exec(s));
      }
      tail = tails.get(c) ?? null;
    }
    if (tail) {
      const bang = at - 1 >= i && s[at - 1] === '!';
      const start = bang ? at - 1 : at;
      const end = c + 1 + tail[0].length;
      out.push({ index: start, 0: s.slice(start, end), 1: bang ? '!' : '', 2: s.slice(at + 1, c), 3: tail[1] ?? '' });
      i = end;
    } else i = at + 1;
  }
  return out;
}

/** Footnote references `[^id]` not followed by `:`. */
function footRefHits(s: string): Hit[] {
  const out: Hit[] = [];
  const stop = nextOf(s, /[\]\s]/g);
  let i = 0;
  while (i < s.length) {
    const at = s.indexOf('[^', i);
    if (at < 0) break;
    const c = stop(at + 2);
    if (c > at + 2 && s[c] === ']' && s[c + 1] !== ':') {
      out.push({ index: at, 0: s.slice(at, c + 1), 1: s.slice(at + 2, c), 2: '' });
      i = c + 1;
    } else i = at + 1;
  }
  return out;
}

/** For the tests: the scanners above (compared with the regular expressions they replace). */
export const linkScanners = { wikiHits, mdLinkHits, footRefHits };
const TAG = /(^|[\s(,;])#([\p{L}\p{N}\p{M}_\-/]+)/gu;
const TASK = /^(\s*)(?:[-*+]|\d+[.)])\s+\[(.)\]\s?(.*)$/;
// 9.1.1: the text may neither start nor end with a blank, so the lazy text no longer rescans a long blank run at every
// step (ReDoS, Sonar S8786: "# a" + many blanks + "b" took hours). Same headings; an empty text is `undefined`, not ''.
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(?![ \t])(.*?)(?<![ \t]))?(?:[ \t]+#+)?[ \t]*$/;
const BLOCK_ID = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/;
const FOOT_DEF = /^\[\^([^\]\s]+)\]:/;
const BSA = /bsa:([0-9a-f]{64})/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Splits `Note#Heading|Text` into its parts. The first `|` ends the target (Obsidian treats `\|` in tables the same). */
export function splitLink(raw: string): { target: string; subpath: string; display: string | null } {
  const text = raw.replace(/\\\|/g, '|');
  const bar = text.indexOf('|');
  const main = bar >= 0 ? text.slice(0, bar) : text;
  const display = bar >= 0 ? text.slice(bar + 1).trim() : null;
  const hash = main.indexOf('#');
  return { target: (hash >= 0 ? main.slice(0, hash) : main).trim(), subpath: hash >= 0 ? main.slice(hash).trim() : '', display };
}

/** Removes inline code spans and `%%comments%%` on one line, keeping the length (so positions stay right). */
function blankInline(line: string, state: { comment: boolean }): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (state.comment) {
      const end = line.indexOf('%%', i);
      if (end < 0) {
        out += ' '.repeat(line.length - i);
        return out;
      }
      out += ' '.repeat(end + 2 - i);
      i = end + 2;
      state.comment = false;
      continue;
    }
    const ch = line[i];
    if (ch === '%' && line[i + 1] === '%') {
      state.comment = true;
      out += '  ';
      i += 2;
      continue;
    }
    if (ch === '`') {
      let ticks = 1;
      while (line[i + ticks] === '`') ticks++;
      const fence = '`'.repeat(ticks);
      const end = line.indexOf(fence, i + ticks);
      if (end < 0) {
        out += line.slice(i, i + ticks);
        i += ticks;
        continue;
      }
      out += ' '.repeat(end + ticks - i);
      i = end + ticks;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function decodeTarget(t: string): string {
  const s = t.startsWith('<') && t.endsWith('>') ? t.slice(1, -1) : t;
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function propertyStrings(v: PropertyValue): string[] {
  if (Array.isArray(v)) return v.flatMap(propertyStrings);
  return typeof v === 'string' ? [v] : typeof v === 'number' ? [String(v)] : [];
}

/** A tag must contain at least one character that is not a digit (Obsidian: `#1984` is no tag). */
function validTag(t: string): boolean {
  return t.length > 0 && !/^[\d/]+$/.test(t);
}

export function extractMeta(text: string): NoteMeta {
  const fm = parseFrontMatter(text);
  const meta: NoteMeta = {
    links: [],
    embeds: [],
    headings: [],
    blocks: [],
    tags: [],
    properties: fm.properties,
    propertyTypes: {},
    frontMatterError: fm.present && !fm.ok,
    aliases: [],
    tasks: [],
    footnotes: { refs: [], defs: [] },
    attachments: [],
  };
  for (const [k, v] of Object.entries(fm.properties)) {
    meta.propertyTypes[k] = propertyType(k, v);
    const key = k.toLowerCase();
    if (key === 'tags' || key === 'tag') {
      for (const s of propertyStrings(v)) for (const part of s.split(/[\s,]+/)) {
        const t = part.replace(/^#/, '');
        if (validTag(t)) meta.tags.push({ tag: t, line: 0, source: 'property' });
      }
    } else if (key === 'aliases' || key === 'alias') {
      for (const s of propertyStrings(v)) for (const a of (Array.isArray(v) ? [s] : s.split(','))) if (a.trim()) meta.aliases.push(a.trim());
    }
    // Wiki links in text and list values count as links (Obsidian 1.4+).
    for (const s of propertyStrings(v)) {
      for (const m of wikiHits(s)) {
        const raw = m[2] ?? '';
        meta.links.push({ raw, ...splitLink(raw), embed: false, kind: 'property', line: 0, property: k });
      }
    }
  }
  const attachments = new Set<string>();
  const lines = text.split('\n');
  let fence: { ch: string; len: number } | null = null;
  const inline = { comment: false };
  const start = fm.present ? fm.lines : 0;
  for (let n = start; n < lines.length; n++) {
    const original = (lines[n] ?? '').replace(/\r$/, '');
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(original);
    if (fence) {
      if (fenceMatch && fenceMatch[1]?.[0] === fence.ch && (fenceMatch[1]?.length ?? 0) >= fence.len && original.trim() === fenceMatch[1]) fence = null;
      continue;
    }
    if (fenceMatch && !inline.comment) {
      fence = { ch: fenceMatch[1]?.[0] ?? '`', len: fenceMatch[1]?.length ?? 3 };
      continue;
    }
    const line = blankInline(original, inline);
    if (line.trim() === '') continue;
    const h = HEADING.exec(line);
    if (h) meta.headings.push({ level: h[1]?.length ?? 1, text: (h[2] ?? '').trim(), line: n });
    const t = TASK.exec(line);
    if (t) meta.tasks.push({ line: n, status: t[2] ?? ' ', done: (t[2] ?? ' ').toLowerCase() === 'x', text: (t[3] ?? '').replace(BLOCK_ID, '').trim(), indent: (t[1] ?? '').replace(/\t/g, '    ').length });
    const b = BLOCK_ID.exec(line);
    if (b && !h) meta.blocks.push({ id: (b[1] ?? '').toLowerCase(), line: n });
    const fd = FOOT_DEF.exec(line);
    if (fd) meta.footnotes.defs.push(fd[1] ?? '');
    for (const m of footRefHits(line)) if (!(fd && m.index === 0)) meta.footnotes.refs.push(m[1] ?? '');
    for (const m of line.matchAll(BSA)) attachments.add(m[1] ?? '');
    const wikiSpans: [number, number][] = [];
    for (const m of wikiHits(line)) {
      const raw = m[2] ?? '';
      wikiSpans.push([m.index, m.index + m[0].length]);
      const ref: LinkRef = { raw, ...splitLink(raw), embed: m[1] === '!', kind: 'wiki', line: n };
      (ref.embed ? meta.embeds : meta.links).push(ref);
    }
    // Both lists are in line order: one pointer instead of a search per link.
    let w = 0;
    for (const m of mdLinkHits(line)) {
      while (w < wikiSpans.length && (wikiSpans[w]?.[1] ?? 0) <= m.index) w++;
      const span = wikiSpans[w];
      if (span && m.index >= span[0] && m.index < span[1]) continue;
      const dest = decodeTarget(m[3] ?? '');
      if (SCHEME.test(dest) || dest.startsWith('//')) continue;
      const hash = dest.indexOf('#');
      const ref: LinkRef = {
        raw: dest,
        target: (hash >= 0 ? dest.slice(0, hash) : dest).trim(),
        subpath: hash >= 0 ? dest.slice(hash) : '',
        display: m[2] ?? '',
        embed: m[1] === '!',
        kind: 'markdown',
        line: n,
      };
      (ref.embed ? meta.embeds : meta.links).push(ref);
    }
    if (!h || line.includes('#', (h[1]?.length ?? 0) + 1)) {
      const scan = h ? line.slice((h[1]?.length ?? 0) + 1) : line;
      for (const m of scan.matchAll(TAG)) {
        const at = m.index + (m[1]?.length ?? 0);
        if (wikiSpans.some(([a, z]) => at >= a && at < z)) continue;
        // 9.1.1: the lookbehind tries the trailing slash run only from its start (was quadratic on "#a" + many "/").
        const tag = (m[2] ?? '').replace(/(?<!\/)\/+$/, '');
        if (validTag(tag)) meta.tags.push({ tag, line: n, source: 'text' });
      }
    }
  }
  meta.attachments = [...attachments];
  return meta;
}

/** A tag and every parent of a nested tag, lower case: `#a/b/c` counts for `a`, `a/b` and `a/b/c` (Obsidian's tag search). */
export function tagPrefixes(tag: string): string[] {
  const parts = tag.toLowerCase().split('/').filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** A valid new tag name for a rename: like Obsidian's tag characters, no leading/trailing or double slash, not only digits. */
export function cleanTagName(raw: string): string | null {
  const t = raw.trim().replace(/^#/, '');
  if (!t || t.length > 200 || !/^[\p{L}\p{N}\p{M}_\-/]+$/u.test(t) || t.startsWith('/') || t.endsWith('/') || t.includes('//')) return null;
  return validTag(t) ? t : null;
}

/**
 * Renames a tag in one note like the plugin Tag Wrangler: `#from` and every nested `#from/...` become `#to` and
 * `#to/...`, in the text and in the `tags` property, case-insensitively. Code blocks, inline code, comments and wiki
 * links stay untouched. Renaming onto an existing tag merges both; a property list then keeps every tag once.
 */
export function renameTag(text: string, from: string, to: string): { text: string; count: number } {
  const src = from.replace(/^#/, '').toLowerCase();
  const map = (tag: string): string | null => {
    const low = tag.toLowerCase();
    if (low === src) return to;
    if (low.startsWith(`${src}/`)) return to + tag.slice(src.length);
    return null;
  };
  const fm = parseFrontMatter(text);
  const lines = text.split('\n');
  let count = 0;
  const drop = new Set<number>();
  if (fm.present && fm.ok) {
    let inTags = false;
    const seen = new Set<string>();
    for (let n = 1; n < fm.lines - 1; n++) {
      const line = lines[n] ?? '';
      // 9.1.1: `(?![ \t])` keeps the blank run from being given back to `(.*)` (quadratic when a U+2028 ends `.*`).
      const key = /^([^\s#:][^:]*?|"[^"]*"|'[^']*'):(?:[ \t]+(?![ \t])(.*))?\r?$/.exec(line);
      if (key) {
        const name = (key[1] ?? '').replace(/^["']|["']$/g, '').toLowerCase();
        inTags = name === 'tags' || name === 'tag';
        seen.clear();
        if (!inTags || !key[2]) continue;
        // Inline value: a flow list or comma/space separated text.
        const value = key[2];
        const at = line.length - value.length - (line.endsWith('\r') ? 1 : 0);
        const out = value.replace(/(["']?)(#?)([^\s,[\]"']+)\1/g, (all, q: string, hash: string, tag: string) => {
          const next = map(tag);
          if (next === null) return all;
          count++;
          return `${q}${hash}${next}${q}`;
        });
        lines[n] = line.slice(0, at) + dedupeFlow(out) + (line.endsWith('\r') ? '\r' : '');
        continue;
      }
      if (!inTags) continue;
      // 9.1.1: the item may not start with a blank and an unquoted item may not end with one, so the blank runs are
      // split only one way (was quadratic, ReDoS). Same items for normal lines. Deliberate difference: a blank-only
      // item (`-  `) is no item any more; before, a second one counted as a duplicate tag and was deleted by a rename.
      const item = /^(\s*-\s+)(?!\s)(["']?)(#?)([^"'\r]+?)(?:(?=["'])\2|(?<!\s)\2)(\s*\r?)$/.exec(line);
      if (!item) continue;
      const next = map(item[4] ?? '');
      const tag = (next ?? item[4] ?? '').toLowerCase();
      if (next !== null) count++;
      if (seen.has(tag)) {
        drop.add(n);
        continue;
      }
      seen.add(tag);
      if (next !== null) lines[n] = `${item[1]}${item[2]}${item[3]}${next}${item[2]}${item[5]}`;
    }
  }
  let fence: { ch: string; len: number } | null = null;
  const inline = { comment: false };
  for (let n = fm.present ? fm.lines : 0; n < lines.length; n++) {
    const original = lines[n] ?? '';
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(original);
    if (fence) {
      if (fenceMatch && fenceMatch[1]?.[0] === fence.ch && (fenceMatch[1]?.length ?? 0) >= fence.len && original.trim() === fenceMatch[1]) fence = null;
      continue;
    }
    if (fenceMatch && !inline.comment) {
      fence = { ch: fenceMatch[1]?.[0] ?? '`', len: fenceMatch[1]?.length ?? 3 };
      continue;
    }
    const line = blankInline(original.replace(/\r$/, ''), inline);
    const h = HEADING.exec(line);
    const skip = h ? (h[1]?.length ?? 0) + 1 : 0;
    const wikiSpans: [number, number][] = wikiHits(line).map((m) => [m.index, m.index + m[0].length]);
    const edits: { at: number; len: number; next: string }[] = [];
    for (const m of line.slice(skip).matchAll(TAG)) {
      const at = skip + m.index + (m[1]?.length ?? 0);
      if (wikiSpans.some(([a, z]) => at >= a && at < z)) continue;
      const tag = (m[2] ?? '').replace(/(?<!\/)\/+$/, ''); // 9.1.1: lookbehind against quadratic backtracking
      if (!validTag(tag)) continue;
      const next = map(tag);
      if (next === null) continue;
      edits.push({ at: at + 1, len: tag.length, next });
    }
    if (!edits.length) continue;
    let out = original;
    for (const e of edits.reverse()) out = out.slice(0, e.at) + e.next + out.slice(e.at + e.len);
    lines[n] = out;
    count += edits.length;
  }
  return { text: lines.filter((_, i) => !drop.has(i)).join('\n'), count };
}

/** `[a, b, a]` keeps every tag once (after a merge). Other values stay as written. */
function dedupeFlow(value: string): string {
  const m = /^\[(.*)\](\s*)$/.exec(value);
  if (!m) return value;
  const seen = new Set<string>();
  const items = (m[1] ?? '').split(',').filter((x) => {
    const k = x.trim().replace(/^["']|["']$/g, '').replace(/^#/, '').toLowerCase();
    if (!k) return true;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return `[${items.join(',')}]${m[2] ?? ''}`;
}
