import { baseOf, dirOf, extOf, resolveRelative, stripExt } from './paths.js';

/** What a note's links can point to. Keys are lower-case source paths. */
export interface LinkContext {
  /** Attachment by source path -> link target (`bsa:<hash>`), display name and whether it is a picture. */
  attachments: Map<string, { hash: string; name: string; image: boolean }>;
  attachmentsByBase: Map<string, string[]>;
  /** Note by source path (without extension) -> final note path without `.md`. */
  notes: Map<string, string>;
  notesByBase: Map<string, string[]>;
}

export interface LinkOutcome {
  text: string;
  changes: Set<string>;
  warnings: string[];
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const SIZE_ONLY = /^\d+(x\d+)?$/;
/** Lines longer than this are left alone: the patterns below are fine for normal text but not for megabytes on one line. */
export const MAX_LINE = 5000;
const WIKI_UNSAFE = /[|#^[\]]/;

function pick(candidates: string[] | undefined, from: string): string | undefined {
  if (!candidates || candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];
  const dir = dirOf(from).toLowerCase();
  const common = (c: string): number => {
    const a = dir.split('/');
    const b = dirOf(c).toLowerCase().split('/');
    let n = 0;
    while (n < a.length && n < b.length && a[n] === b[n]) n++;
    return n;
  };
  return [...candidates].sort((x, y) => common(y) - common(x) || x.localeCompare(y))[0];
}

function findAttachment(ctx: LinkContext, from: string, target: string): { hash: string; name: string; image: boolean } | undefined {
  const rel = resolveRelative(from, target)?.toLowerCase();
  if (rel && ctx.attachments.has(rel)) return ctx.attachments.get(rel);
  const root = resolveRelative('x', target)?.toLowerCase();
  if (root && ctx.attachments.has(root)) return ctx.attachments.get(root);
  const hit = pick(ctx.attachmentsByBase.get(baseOf(target).toLowerCase()), from);
  return hit ? ctx.attachments.get(hit) : undefined;
}

function findNote(ctx: LinkContext, from: string, target: string): string | undefined {
  const clean = target.replace(/\.md$/i, '');
  const rel = resolveRelative(from, clean)?.toLowerCase();
  if (rel && ctx.notes.has(rel)) return ctx.notes.get(rel);
  const root = resolveRelative('x', clean)?.toLowerCase();
  if (root && ctx.notes.has(root)) return ctx.notes.get(root);
  const hit = pick(ctx.notesByBase.get(baseOf(clean).toLowerCase()), from);
  return hit ? ctx.notes.get(hit) : undefined;
}

const safeDecode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

function attachmentMarkdown(a: { hash: string; name: string; image: boolean }, embed: boolean, alt: string): string {
  const label = alt !== '' && !SIZE_ONLY.test(alt) ? alt : a.name;
  return embed && a.image ? `![${label}](bsa:${a.hash})` : `[${label}](bsa:${a.hash})`;
}

/** Rewrites one line outside code. Code spans (`...`) are kept as they are. */
function rewriteLine(line: string, from: string, ctx: LinkContext, changes: Set<string>, warnings: string[]): string {
  return line
    .split(/(`[^`\n]*`)/)
    .map((seg, i) => (i % 2 === 1 ? seg : rewriteText(seg, from, ctx, changes, warnings)))
    .join('');
}

function rewriteText(text: string, from: string, ctx: LinkContext, changes: Set<string>, warnings: string[]): string {
  // 9.1.1: no "[" inside the target (Obsidian names cannot hold one); with it every "[[" re-scanned the line (ReDoS).
  let s = text.replace(/(!?)\[\[([^[\]\n]+?)\]\]/g, (m, bang: string, inner: string) => {
    const [rawTarget = '', ...rest] = inner.split('|');
    const alias = rest.join('|').trim();
    // 9.1.1: cut at the first "#"/"^" without a regex (/[#^].*$/ was quadratic). Differs from the old regex only when
    // the target holds a line separator (U+2028/U+2029/\r), where the old one cut at a later "#"; `lost` below always
    // used the first one, so this makes both agree.
    const cut = rawTarget.search(/[#^]/);
    const target = (cut < 0 ? rawTarget : rawTarget.slice(0, cut)).trim();
    const lost = /[#^]/.test(rawTarget) ? rawTarget.slice(rawTarget.search(/[#^]/)) : '';
    if (target === '') return m;
    const ext = extOf(target);
    if (ext !== '' && ext !== 'md') {
      const a = findAttachment(ctx, from, target);
      if (a) {
        changes.add(bang ? 'Einbettungen als Anhang verknüpft' : 'Verweise auf Dateien als Anhang verknüpft');
        if (lost) warnings.push(`${from}: Angabe „${lost}“ am Anhang ${target} geht verloren`);
        if (bang && SIZE_ONLY.test(alias)) changes.add('Bildgrößen nicht übernommen');
        return attachmentMarkdown(a, bang === '!', alias);
      }
      if (bang) warnings.push(`${from}: Anhang nicht gefunden: ${target}`);
      return m;
    }
    if (bang) {
      if (findNote(ctx, from, target)) {
        changes.add('Einbettung einer Notiz als Link');
        return `[[${inner}]]`;
      }
      warnings.push(`${from}: Eingebettete Notiz nicht gefunden: ${target}`);
    }
    return m;
  });
  // 9.1.1: no "[" inside the label, so a line of "[" is not re-scanned from every bracket (ReDoS).
  s = s.replace(/(!?)\[([^[\]\n]*)\]\((<[^>\n]+>|[^)\n]+)\)/g, (m, bang: string, label: string, rawDest: string) => {
    let dest = rawDest.trim();
    if (dest.startsWith('<')) dest = dest.slice(1, dest.indexOf('>'));
    else dest = dest.replace(/(?<!\s)\s+("[^"]*"|'[^']*')\s*$/, ''); // 9.1.1: lookbehind, match only from a run start
    if (dest === '' || SCHEME.test(dest) || dest.startsWith('#')) return m;
    // The anchor is cut from the written form first: an encoded "#" (%23) belongs to the file name.
    const hashAt = dest.search(/[#?]/);
    const anchor = hashAt >= 0 && dest[hashAt] === '#' ? safeDecode(dest.slice(hashAt + 1)) : '';
    const path = safeDecode(hashAt >= 0 ? dest.slice(0, hashAt) : dest);
    const ext = extOf(path);
    if (ext === 'md' || ext === '') {
      const note = findNote(ctx, from, path);
      if (note) {
        if (WIKI_UNSAFE.test(note)) {
          warnings.push(`${from}: Link auf ${note} bleibt als Markdown-Link (Sonderzeichen im Namen)`);
          return m;
        }
        changes.add('Verweise zwischen Notizen als [[Link]] geschrieben');
        const target = anchor !== '' && !WIKI_UNSAFE.test(anchor) ? `${note}#${anchor}` : note;
        if (anchor !== '' && target === note) warnings.push(`${from}: Abschnitt „${anchor}“ im Link auf ${note} geht verloren`);
        return bang ? `[[${target}]]` : `[[${target}|${label === '' ? baseOf(note) : label}]]`;
      }
      warnings.push(`${from}: Verweisziel nicht gefunden: ${dest}`);
      return m;
    }
    const a = findAttachment(ctx, from, path);
    if (a) {
      changes.add('Bilder und Dateien als Anhang verknüpft');
      return attachmentMarkdown(a, bang === '!', label);
    }
    warnings.push(`${from}: Datei nicht gefunden: ${dest}`);
    return m;
  });
  return s;
}

/** Rewrites attachment and note links of one note. Fenced code stays untouched; very long lines are reported instead of processed. */
export function rewriteLinks(content: string, from: string, ctx: LinkContext): LinkOutcome {
  const changes = new Set<string>();
  const warnings: string[] = [];
  let fence: { char: string; len: number } | null = null;
  let skippedLong = 0;
  const out = content.split('\n').map((line) => {
    const open = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close?.[1] && close[1][0] === fence.char && close[1].length >= fence.len) fence = null;
      return line;
    }
    if (open?.[1]) {
      fence = { char: open[1][0] ?? '`', len: open[1].length };
      return line;
    }
    if (line.length > MAX_LINE) {
      skippedLong++;
      return line;
    }
    return rewriteLine(line, from, ctx, changes, warnings);
  });
  if (skippedLong > 0) warnings.push(`${from}: ${skippedLong} sehr lange Zeile(n) (über ${MAX_LINE} Zeichen): Verweise darin wurden nicht umgeschrieben`);
  return { text: out.join('\n'), changes, warnings };
}

export function buildIndexes(notesBySource: Map<string, string>, attachments: Map<string, { hash: string; name: string; image: boolean }>): LinkContext {
  const notes = new Map<string, string>();
  const notesByBase = new Map<string, string[]>();
  for (const [source, target] of notesBySource) {
    const key = stripExt(source).toLowerCase();
    notes.set(key, stripExt(target));
    const b = baseOf(key);
    notesByBase.set(b, [...(notesByBase.get(b) ?? []), key]);
  }
  const attachmentsByBase = new Map<string, string[]>();
  const lower = new Map<string, { hash: string; name: string; image: boolean }>();
  for (const [source, a] of attachments) {
    lower.set(source.toLowerCase(), a);
    const b = baseOf(source).toLowerCase();
    attachmentsByBase.set(b, [...(attachmentsByBase.get(b) ?? []), source.toLowerCase()]);
  }
  return { attachments: lower, attachmentsByBase, notes, notesByBase };
}
