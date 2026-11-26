import type { Heading, NoteMeta } from './meta.js';

/**
 * Link resolution in the manner of Obsidian (`metadataCache.getFirstLinkpathDest`):
 *
 * 1. An empty target (`[[#Heading]]`) is the note itself.
 * 2. A leading `/` means vault root. Backslashes count as slashes. A trailing `.md` is optional.
 * 3. `./x` and `../x` are relative to the folder of the linking note and resolve only there.
 * 4. Otherwise the exact vault path wins (exact spelling first, then any case),
 * 5. then the path relative to the linking note's folder,
 * 6. then every file whose path ends with the target (any case, at a folder border). Of several, the one in the
 *    linking note's folder wins, then the one with the fewest folders, then the shorter path, then alphabetic order.
 *
 * Aliases do not resolve links (as in Obsidian: `[[Alias]]` stays unresolved; picking an alias writes `[[Note|Alias]]`);
 * they only count for unlinked mentions and suggestions, see `aliasCandidates`.
 */

const MD = /\.md$/i;

export function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

export function baseOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? path : path.slice(i + 1);
}

/** The name Obsidian shows and links by: the file name without `.md`. */
export function noteName(path: string): string {
  return baseOf(path).replace(MD, '');
}

function hasExtension(name: string): boolean {
  const b = baseOf(name);
  const dot = b.lastIndexOf('.');
  return dot > 0 && dot < b.length - 1 && /^[A-Za-z0-9]{1,8}$/.test(b.slice(dot + 1));
}

/** Joins and normalises `a/./b/../c`; null when it leaves the vault. */
export function joinPath(dir: string, rel: string): string | null {
  const out: string[] = dir ? dir.split('/') : [];
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join('/');
}

/** Lookup key of a path: lower case without `.md`. */
const keyOf = (p: string): string => p.replace(MD, '').toLowerCase();

export class LinkResolver {
  /** lower-case name (last part without .md) to paths. */
  private readonly byName = new Map<string, string[]>();
  private readonly all = new Set<string>();

  constructor(paths: Iterable<string> = []) {
    for (const p of paths) this.add(p);
  }

  has(path: string): boolean {
    return this.all.has(path);
  }

  add(path: string): void {
    if (this.all.has(path)) return;
    this.all.add(path);
    push(this.byName, noteName(path).toLowerCase(), path);
  }

  remove(path: string): void {
    if (!this.all.delete(path)) return;
    pull(this.byName, noteName(path).toLowerCase(), path);
  }

  /** All paths a target could mean, before choosing (used to find which links a new or removed file affects). */
  static nameKey(target: string): string {
    return noteName(target.replace(/\\/g, '/').replace(/\/+$/, '')).toLowerCase();
  }

  resolve(target: string, sourcePath: string): string | null {
    let t = target.trim().replace(/\\/g, '/');
    if (t === '') return this.all.has(sourcePath) ? sourcePath : null;
    const relative = t.startsWith('./') || t.startsWith('../');
    const rooted = t.startsWith('/');
    if (rooted) t = t.replace(/^\/+/, '');
    if (t === '' || t.endsWith('/')) return null;
    if (relative) {
      const joined = joinPath(dirOf(sourcePath), t);
      if (joined === null) return null;
      return this.pick(joined, sourcePath, true);
    }
    return this.pick(t, sourcePath, rooted);
  }

  /** `exactOnly`: the whole path must match (relative links), else a match at any folder border counts. */
  private pick(t: string, sourcePath: string, exactOnly: boolean): string | null {
    // A name with dots ("Punkt.im.Namen") is first tried as a file with that extension, then as a note.
    if (hasExtension(t) && !MD.test(t)) {
      const hit = this.pickAs(t, sourcePath, exactOnly, true);
      if (hit) return hit;
    }
    return this.pickAs(t, sourcePath, exactOnly, false);
  }

  private pickAs(t: string, sourcePath: string, exactOnly: boolean, asFile: boolean): string | null {
    const want = asFile ? t.toLowerCase() : keyOf(t);
    const wanted = asFile ? t : t.replace(MD, '');
    const names = this.byName.get(asFile ? baseOf(t).toLowerCase() : LinkResolver.nameKey(t)) ?? [];
    const fit = names.filter((p) => {
      if (!asFile && !MD.test(p)) return false;
      const k = asFile ? p.toLowerCase() : keyOf(p);
      return k === want || (!exactOnly && k.endsWith(`/${want}`));
    });
    if (fit.length === 0) return null;
    // Exact spelling first (case twins), then Obsidian's order: same folder, fewest folders, shortest path.
    const spelled = (p: string): boolean => {
      const k = asFile ? p : p.replace(MD, '');
      return k === wanted || k.endsWith(`/${wanted}`);
    };
    const exactCase = fit.filter(spelled);
    return sortCandidates(exactCase.length > 0 ? exactCase : fit, dirOf(sourcePath))[0] ?? null;
  }

  /**
   * The shortest link text that resolves to `targetPath` from `sourcePath` (Obsidian's "shortest path when possible"):
   * the bare name when unique enough, else the full vault path. `.md` is left off.
   */
  linkText(targetPath: string, sourcePath: string): string {
    const name = MD.test(targetPath) ? noteName(targetPath) : baseOf(targetPath);
    if (this.resolve(name, sourcePath) === targetPath) return name;
    return MD.test(targetPath) ? targetPath.replace(MD, '') : targetPath;
  }
}

function sortCandidates(list: string[], sourceDir: string): string[] {
  return [...list].sort((a, b) => {
    const sa = dirOf(a) === sourceDir ? 0 : 1;
    const sb = dirOf(b) === sourceDir ? 0 : 1;
    if (sa !== sb) return sa - sb;
    const da = a.split('/').length;
    const db = b.split('/').length;
    if (da !== db) return da - db;
    if (a.length !== b.length) return a.length - b.length;
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

function push(map: Map<string, string[]>, k: string, v: string): void {
  const l = map.get(k);
  if (l) l.push(v);
  else map.set(k, [v]);
}

function pull(map: Map<string, string[]>, k: string, v: string): void {
  const l = map.get(k);
  if (!l) return;
  const i = l.indexOf(v);
  if (i >= 0) l.splice(i, 1);
  if (l.length === 0) map.delete(k);
}

/**
 * Punctuation that does not count when a link names a heading (Obsidian's documented behaviour: a heading is found
 * whatever link syntax or punctuation it holds, in any case). Own list, written from that behaviour; line breaks too.
 */
const HEADING_IGNORED = new Set([...'!"#$%&()*+,./:;<=>?@[\\]^`{|}~', '\r', '\n']);

/** Heading text as it is compared in links: ignored characters become spaces, runs of white space one space, any case. */
export function stripHeading(text: string): string {
  let out = '';
  let space = true;
  for (const ch of text) {
    const blank = HEADING_IGNORED.has(ch) || /\s/.test(ch);
    if (blank) {
      if (!space) out += ' ';
      space = true;
    } else {
      out += ch;
      space = false;
    }
  }
  return out.trimEnd().toLowerCase();
}

export type Subpath = { type: 'heading'; heading: Heading } | { type: 'block'; id: string; line: number };

/**
 * Finds `#Heading`, `#Parent#Child` (each next part must be a heading below the previous one, inside its section)
 * or `#^block` in a note. Null when the note has no such place (the link then still points at the note).
 */
export function resolveSubpath(meta: NoteMeta, subpath: string): Subpath | null {
  const s = subpath.replace(/^#/, '');
  if (s === '') return null;
  if (s.startsWith('^')) {
    const id = s.slice(1).toLowerCase();
    const b = meta.blocks.find((x) => x.id === id);
    return b ? { type: 'block', id: b.id, line: b.line } : null;
  }
  const parts = s.split('#').map(stripHeading).filter((p) => p !== '');
  if (parts.length === 0) return null;
  let from = 0;
  let parent: Heading | null = null;
  let found: Heading | null = null;
  for (const part of parts) {
    found = null;
    for (let i = from; i < meta.headings.length; i++) {
      const h = meta.headings[i];
      if (!h) continue;
      if (parent && h.level <= parent.level) break;
      if (stripHeading(h.text) === part) {
        found = h;
        from = i + 1;
        break;
      }
    }
    if (!found) return null;
    parent = found;
  }
  return found ? { type: 'heading', heading: found } : null;
}

/** Notes whose alias (any case) equals the target, for suggestions and unlinked mentions. */
export function aliasCandidates(target: string, aliases: Map<string, string[]>): string[] {
  return aliases.get(target.trim().toLowerCase()) ?? [];
}
