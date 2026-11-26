import { LinkResolver } from '../../links.js';
import { extractMeta, type NoteMeta } from '../../meta.js';
import type { BaseHost } from './evaluate.js';
import type { BaseDoc, BaseLink } from './values.js';

/**
 * Building rows for a base from note metadata (the server's index or a parsed note). The host built here resolves links
 * only among the documents it is given, so a caller that passes just the files a reader may read gets a host in which
 * hidden notes do not exist at all (links to them are unresolved, they are nobody's backlink).
 */

export interface DocInfo {
  path: string;
  ctime: number;
  mtime: number;
  size: number;
}

/** Dataview inline fields: `key:: value` lines and `[key:: value]` / `(key:: value)` inside text. */
export function inlineFields(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (k: string, v: string): void => {
    const key = k.trim();
    if (!key || key.length > 100 || Object.prototype.hasOwnProperty.call(out, key)) return;
    Object.defineProperty(out, key, { value: v.trim(), enumerable: true, writable: true, configurable: true });
  };
  let fence = false;
  // Work per note, in characters looked at (review 6.7c, R67C-2): a hostile note costs at most this much.
  let work = INLINE_WORK;
  for (const line of text.split('\n').slice(0, 20_000)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    work -= line.length;
    if (work < 0) break;
    // The key cannot hold ":", so the greedy key ends where the lazy one did.
    const m = /^\s*(?:[-*+]\s+(?:\[.\]\s+)?)?([\p{L}\p{N}_][\p{L}\p{N}_ -]{0,99})::\s?([\s\S]*)$/u.exec(line);
    if (m) put(m[1] ?? '', m[2] ?? '');
    work = bracketFields(line, put, work);
  }
  return out;
}

/** Characters `inlineFields` looks at per note, at most. */
export const INLINE_WORK = 4_000_000;

const KEY_START = /[\p{L}\p{N}_]/u;
const KEY = /[\p{L}\p{N}_ -]/u;
const WS = /\s/;

/**
 * `[key:: value]` and `(key:: value)` inside a line, in one scan from the left (review 6.7c, R67C-2: the regex it
 * replaces backtracked about 250 000 steps per bracket). The key is up to 100 characters, the value up to 500
 * characters after leading white space and ends at the first `]` or `)`. Returns the work left.
 */
function bracketFields(line: string, put: (k: string, v: string) => void, work: number): number {
  let i = 0;
  while (i < line.length && work > 0) {
    const c = line[i];
    if (c !== '[' && c !== '(') {
      i++;
      continue;
    }
    let j = i + 1;
    if (!KEY_START.test(line[j] ?? '')) {
      i++;
      continue;
    }
    while (j < line.length && j - i <= 100 && KEY.test(line[j] ?? '')) j++;
    work -= j - i;
    if (line[j] !== ':' || line[j + 1] !== ':') {
      i++;
      continue;
    }
    let p = j + 2;
    while (p < line.length && WS.test(line[p] ?? '')) p++;
    let q = p;
    while (q < line.length && q - p <= 500 && line[q] !== ']' && line[q] !== ')') q++;
    work -= q - i;
    if (q < line.length && q - p <= 500) {
      put(line.slice(i + 1, j), line.slice(p, q));
      i = q + 1;
    } else i++;
  }
  return work;
}

function toLink(l: { target: string; subpath: string; display: string | null; embed: boolean }): BaseLink {
  return { target: l.target, subpath: l.subpath, display: l.display, embed: l.embed };
}

/** A row from a file's metadata. */
export function toBaseDoc(info: DocInfo, meta: NoteMeta | null, extra: { tasks?: boolean; fields?: Record<string, string> } = {}): BaseDoc {
  const doc: BaseDoc = {
    path: info.path,
    ctime: info.ctime,
    mtime: info.mtime,
    size: info.size,
    properties: meta?.properties ?? {},
    tags: meta ? meta.tags.map((t) => t.tag) : [],
    links: meta ? meta.links.filter((l) => !l.target.startsWith('bsa:') && !/^[a-z][a-z0-9+.-]*:/i.test(l.target)).map(toLink) : [],
    embeds: meta ? meta.embeds.filter((l) => !l.target.startsWith('bsa:')).map(toLink) : [],
  };
  if (extra.tasks && meta) doc.tasks = meta.tasks.map((t) => ({ line: t.line, status: t.status, done: t.done, text: t.text }));
  if (extra.fields) doc.fields = extra.fields;
  return doc;
}

/** A host over exactly these documents (links resolved like Obsidian among them). */
export function makeHost(docs: BaseDoc[], opts: { thisPath?: string | null; now?: number } = {}): BaseHost {
  const byPath = new Map(docs.map((d) => [d.path, d]));
  const resolver = new LinkResolver(docs.map((d) => d.path));
  let incoming: Map<string, BaseDoc[]> | null = null;
  const host: BaseHost = {
    docs,
    resolve: (target, from) => {
      const p = resolver.resolve(target, from);
      return p ? (byPath.get(p) ?? null) : null;
    },
    backlinks: (doc) => {
      if (!incoming) {
        const map = new Map<string, BaseDoc[]>();
        for (const d of docs) {
          const seen = new Set<string>();
          for (const l of [...d.links, ...d.embeds]) {
            const p = resolver.resolve(l.target, d.path);
            if (!p || p === d.path || seen.has(p)) continue;
            seen.add(p);
            const list = map.get(p);
            if (list) list.push(d);
            else map.set(p, [d]);
          }
        }
        incoming = map;
      }
      return incoming.get(doc.path) ?? [];
    },
    thisDoc: opts.thisPath ? (byPath.get(opts.thisPath) ?? null) : null,
    now: opts.now ?? Date.now(),
  };
  return host;
}

/** Rows from note texts (tests and small callers). */
export function docsFromTexts(notes: { path: string; content: string; ctime?: number; mtime?: number }[], extra: { tasks?: boolean; fields?: boolean } = {}): BaseDoc[] {
  return notes.map((n) => {
    const md = /\.md$/i.test(n.path);
    const meta = md ? extractMeta(n.content) : null;
    return toBaseDoc({ path: n.path, ctime: n.ctime ?? 0, mtime: n.mtime ?? 0, size: new TextEncoder().encode(n.content).length }, meta, { ...(extra.tasks ? { tasks: true } : {}), ...(extra.fields && md ? { fields: inlineFields(n.content) } : {}) });
  });
}
