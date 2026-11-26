import { LinkResolver, extractMeta, fuzzyScore, noteName, tagPrefixes, type NoteMeta } from '@backsaide/core';

/**
 * What the side panes show, computed in the page from the notes it holds: links, backlinks, outline, tags, aliases.
 * The page only ever holds notes the person may read (the server filters the change feed), so a backlink from a hidden
 * note cannot appear, and a link to a hidden note looks like a link to a missing one, exactly as the server answers.
 * The same code (`@backsaide/core`) builds the server index, so both resolve links the same way.
 */

export interface NoteLike {
  path: string;
  content: string;
}

export interface Backlink {
  path: string;
  /** Lines of the linking note that hold the link (0-based) with their text. */
  lines: { line: number; text: string }[];
}

export interface VaultView {
  resolver: LinkResolver;
  meta(path: string): NoteMeta | null;
  resolve(target: string, from: string): string | null;
  backlinks(path: string): Backlink[];
  outgoing(path: string): { target: string; path: string | null; embed: boolean }[];
  tags(): { tag: string; count: number }[];
  withTag(tag: string): string[];
  aliases(path: string): string[];
}

export function buildView(notes: readonly NoteLike[]): VaultView {
  const byPath = new Map(notes.map((n) => [n.path, n] as const));
  const metas = new Map<string, NoteMeta>();
  const meta = (path: string): NoteMeta | null => {
    const have = metas.get(path);
    if (have) return have;
    const n = byPath.get(path);
    if (!n) return null;
    const m = extractMeta(n.content);
    metas.set(path, m);
    return m;
  };
  const resolver = new LinkResolver(notes.map((n) => n.path));
  const resolve = (target: string, from: string): string | null => resolver.resolve(target, from);
  let back: Map<string, Backlink[]> | null = null;
  const allBacklinks = (): Map<string, Backlink[]> => {
    if (back) return back;
    const out = new Map<string, Backlink[]>();
    for (const n of notes) {
      const m = meta(n.path);
      if (!m) continue;
      const lines = n.content.split('\n');
      const hits = new Map<string, Set<number>>();
      for (const l of [...m.links, ...m.embeds]) {
        const to = resolver.resolve(l.target, n.path);
        if (!to || to === n.path) continue;
        const set = hits.get(to) ?? new Set<number>();
        set.add(l.line);
        hits.set(to, set);
      }
      for (const [to, set] of hits) {
        const list = out.get(to) ?? [];
        list.push({ path: n.path, lines: [...set].sort((a, b) => a - b).map((line) => ({ line, text: (lines[line] ?? '').trim().slice(0, 200) })) });
        out.set(to, list);
      }
    }
    for (const l of out.values()) l.sort((a, b) => a.path.localeCompare(b.path, 'de'));
    back = out;
    return out;
  };
  let tagCounts: Map<string, Set<string>> | null = null;
  const allTags = (): Map<string, Set<string>> => {
    if (tagCounts) return tagCounts;
    const out = new Map<string, Set<string>>();
    for (const n of notes) {
      for (const t of meta(n.path)?.tags ?? []) {
        for (const p of tagPrefixes(t.tag)) {
          const key = p.toLowerCase();
          const set = out.get(key) ?? new Set<string>();
          set.add(n.path);
          out.set(key, set);
        }
      }
    }
    tagCounts = out;
    return out;
  };
  return {
    resolver,
    meta,
    resolve,
    backlinks: (path) => allBacklinks().get(path) ?? [],
    outgoing: (path) => {
      const m = meta(path);
      if (!m) return [];
      const seen = new Set<string>();
      const out: { target: string; path: string | null; embed: boolean }[] = [];
      for (const l of [...m.links, ...m.embeds]) {
        if (l.target === '' || seen.has(l.target)) continue;
        seen.add(l.target);
        out.push({ target: l.target, path: resolver.resolve(l.target, path), embed: l.embed });
      }
      return out;
    },
    tags: () => [...allTags()].map(([tag, set]) => ({ tag, count: set.size })).sort((a, b) => a.tag.localeCompare(b.tag, 'de')),
    withTag: (tag) => [...(allTags().get(tag.toLowerCase()) ?? [])].sort((a, b) => a.localeCompare(b, 'de')),
    aliases: (path) => meta(path)?.aliases ?? [],
  };
}

/** Fuzzy score of the quick switcher: core's (characters in order, starts of words, and since 6.4 typos). */
export { fuzzyScore };

export interface SwitchItem {
  path: string;
  name: string;
  /** The alias that matched, if any. */
  alias?: string;
  score: number;
}

/** Quick switcher: notes by name, path and alias, best first. */
export function switchMatches(query: string, notes: readonly { path: string; aliases: string[] }[], recent: readonly string[], limit = 50): SwitchItem[] {
  if (!query.trim()) {
    const rec = recent.filter((p) => notes.some((n) => n.path === p));
    const rest = notes.map((n) => n.path).filter((p) => !rec.includes(p)).sort((a, b) => a.localeCompare(b, 'de'));
    return [...rec, ...rest].slice(0, limit).map((path) => ({ path, name: noteName(path), score: 0 }));
  }
  const out: SwitchItem[] = [];
  for (const n of notes) {
    const name = noteName(n.path);
    let best: SwitchItem | null = null;
    const s1 = fuzzyScore(query, name);
    if (s1 >= 0) best = { path: n.path, name, score: s1 + 50 };
    const s2 = fuzzyScore(query, n.path.replace(/\.md$/, ''));
    if (s2 >= 0 && (!best || s2 > best.score)) best = { path: n.path, name, score: s2 };
    for (const a of n.aliases) {
      const s3 = fuzzyScore(query, a);
      if (s3 >= 0 && (!best || s3 + 40 > best.score)) best = { path: n.path, name, alias: a, score: s3 + 40 };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path, 'de')).slice(0, limit);
}

/** Outline of a note: its headings with level and line. */
export function outline(content: string): { level: number; text: string; line: number }[] {
  return extractMeta(content).headings.map((h) => ({ level: h.level, text: h.text, line: h.line }));
}

/** Word and character count of a note body (front matter and Markdown marks left out). */
export function wordCount(content: string): { words: number; chars: number } {
  const body = content.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, '');
  const plain = body.replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>~=[\]()|!-]/g, ' ');
  const words = plain.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return { words, chars: body.replace(/\s/g, '').length };
}
