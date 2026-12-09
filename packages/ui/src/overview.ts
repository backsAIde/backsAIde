/** Folder overview: only top-level folders, how many notes each holds and how many [[links]] run between them. No titles, no content. */

export interface FolderNode {
  /** First path segment, '' for notes without a folder. */
  name: string;
  notes: number;
  /** Links between notes of this same folder. */
  inner: number;
}

export interface FolderLink {
  a: string;
  b: string;
  count: number;
}

export interface Overview {
  folders: FolderNode[];
  links: FolderLink[];
  total: number;
}

export function folderOf(path: string): string {
  const i = path.indexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

// 9.1.1: no `[` in the target or the alias, so runs of `[[` or `[[a|` are not rescanned from every start (ReDoS,
// S8786); names cannot hold `[`, an alias with `[` is not a link for the overview.
const LINK = /\[\[([^[\]|#]+)(?:[|#][^[\]]*)?\]\]/g;

export function buildOverview(notes: { path: string; content: string }[]): Overview {
  const byBase = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const n of [...notes].sort((x, y) => x.path.localeCompare(y.path))) {
    const base = n.path.replace(/\.md$/, '');
    if (!byBase.has(base)) byBase.set(base, n.path);
    const name = base.split('/').pop() ?? base;
    if (!byName.has(name)) byName.set(name, n.path);
  }
  const folders = new Map<string, FolderNode>();
  for (const n of notes) {
    const f = folderOf(n.path);
    const node = folders.get(f) ?? { name: f, notes: 0, inner: 0 };
    node.notes += 1;
    folders.set(f, node);
  }
  const pairs = new Map<string, FolderLink>();
  for (const n of notes) {
    const from = folderOf(n.path);
    const seen = new Set<string>();
    for (const m of n.content.matchAll(LINK)) {
      const t = (m[1] ?? '').trim().replace(/\.md$/, '');
      const target = byBase.get(t) ?? byName.get(t);
      if (!target || target === n.path || seen.has(target)) continue;
      seen.add(target);
      const to = folderOf(target);
      if (to === from) {
        const node = folders.get(from);
        if (node) node.inner += 1;
        continue;
      }
      const [a, b] = from < to ? [from, to] : [to, from];
      const key = `${a}\u0000${b}`;
      const link = pairs.get(key) ?? { a, b, count: 0 };
      link.count += 1;
      pairs.set(key, link);
    }
  }
  return {
    folders: [...folders.values()].sort((x, y) => y.notes - x.notes || x.name.localeCompare(y.name)),
    links: [...pairs.values()].sort((x, y) => y.count - x.count),
    total: notes.length,
  };
}
