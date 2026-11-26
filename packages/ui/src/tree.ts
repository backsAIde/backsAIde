/** Explorer-style tree of folders and notes. A folder exists through its notes (or as an empty folder the person just made). */

export interface TreeNote {
  path: string;
  title: string;
}

export interface Row {
  kind: 'folder' | 'note';
  /** Folder path or note path. */
  path: string;
  name: string;
  depth: number;
  /** Folders: notes inside, including all subfolders. */
  count: number;
  /** Folders: shown expanded. */
  open: boolean;
}

export const dirOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export const joinPath = (folder: string, rel: string): string => (folder ? `${folder}/${rel}` : rel);

/** Every folder path plus all its parents, e.g. "A/B" gives "A" and "A/B". */
export function withParents(folder: string): string[] {
  const parts = folder.split('/').filter(Boolean);
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

export function buildRows(notes: TreeNote[], emptyFolders: string[], expanded: ReadonlySet<string> | 'all'): Row[] {
  const folders = new Set<string>();
  for (const n of notes) for (const f of withParents(dirOf(n.path))) folders.add(f);
  for (const e of emptyFolders) for (const f of withParents(e)) folders.add(f);

  const subFolders = new Map<string, string[]>();
  for (const f of folders) {
    const parent = dirOf(f);
    subFolders.set(parent, [...(subFolders.get(parent) ?? []), f]);
  }
  const notesIn = new Map<string, TreeNote[]>();
  for (const n of notes) notesIn.set(dirOf(n.path), [...(notesIn.get(dirOf(n.path)) ?? []), n]);

  const count = (folder: string): number => notes.filter((n) => n.path.startsWith(`${folder}/`)).length;
  const byName = (a: string, b: string): number => a.localeCompare(b, 'de');
  const rows: Row[] = [];
  const walk = (folder: string, depth: number): void => {
    for (const f of (subFolders.get(folder) ?? []).sort(byName)) {
      const open = expanded === 'all' || expanded.has(f);
      rows.push({ kind: 'folder', path: f, name: f.slice(f.lastIndexOf('/') + 1), depth, count: count(f), open });
      if (open) walk(f, depth + 1);
    }
    for (const n of (notesIn.get(folder) ?? []).sort((a, b) => byName(a.title, b.title))) {
      rows.push({ kind: 'note', path: n.path, name: n.title, depth, count: 0, open: false });
    }
  };
  walk('', 0);
  return rows;
}
