import { foldCase } from './evaluate.js';

/**
 * Fuzzy matching in the spirit of the Omnisearch plugin (own code): words are found by prefix and with typos (edit
 * distance 1 for words of 4 to 7 letters, 2 from 8 letters), ranked with BM25, the file name weighs three times.
 * Used by the quick switcher and the "fuzzy" mode of the search view; both run in the page on the notes it holds.
 */

/** Longest word that takes part in typo matching. */
export const MAX_FUZZY_WORD = 64;
/** Time a fuzzy search may take in the page. */
const FUZZY_TIME_MS = 150;

/** Edit distance of a and b, or max + 1 as soon as it exceeds max (cheap for the common "far apart" case). */
export function boundedDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (a === b) return 0;
  // Very long words are never typo matches: keeps the work per pair small (review 6.4c, fuzzy search in the page).
  if (a.length > MAX_FUZZY_WORD || b.length > MAX_FUZZY_WORD) return max + 1;
  const n = b.length;
  let older = new Array<number>(n + 1).fill(0);
  let prev = new Array<number>(n + 1);
  let cur = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      // A swap of two neighbours counts as one typo ("Notzi" for "Notiz").
      if (i > 1 && j > 1 && a.charCodeAt(i - 1) === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) v = Math.min(v, (older[j - 2] ?? 0) + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const t = older;
    older = prev;
    prev = cur;
    cur = t;
  }
  const d = prev[n] ?? max + 1;
  return d > max ? max + 1 : d;
}

/** How many typos a query word may have. */
export function typosFor(word: string): number {
  return word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
}

const WORD = /[\p{L}\p{N}]+/gu;

export function words(text: string): string[] {
  return foldCase(text).match(WORD) ?? [];
}

/**
 * Score of a quick-switcher query against a name: exact, prefix, substring, then all characters in order (rewarding
 * starts of words), then a typo-tolerant match of each query word. -1: no match.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = foldCase(query).trim();
  if (!q) return 0;
  const t = foldCase(text);
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length;
  const at = t.indexOf(q);
  if (at >= 0) return 600 - at - t.length / 10;
  let score = 0;
  let i = 0;
  let prev = -2;
  let inOrder = true;
  for (const ch of q) {
    if (ch === ' ') continue;
    const j = t.indexOf(ch, i);
    if (j < 0) {
      inOrder = false;
      break;
    }
    score += j === prev + 1 ? 5 : 1;
    if (j === 0 || /[\s/_-]/.test(t[j - 1] ?? '')) score += 8;
    prev = j;
    i = j + 1;
  }
  if (inOrder) return score - t.length / 20;
  // Typos: every query word must be close to a word of the name (or a prefix of one).
  const tw = words(t);
  let typo = 0;
  for (const w of words(q)) {
    const k = typosFor(w);
    if (k === 0) return -1;
    let best = k + 1;
    for (const x of tw) best = Math.min(best, boundedDistance(w, x, k), x.length > w.length ? boundedDistance(w, x.slice(0, w.length), k) : k + 1);
    if (best > k) return -1;
    typo += best;
  }
  return Math.max(0, 40 - typo * 10 - t.length / 20);
}

export interface FuzzyDoc {
  path: string;
  content: string;
}

export interface FuzzyHit {
  path: string;
  score: number;
  /** The words of the note that matched the query words. */
  matched: string[];
  snippet: { text: string; ranges: [number, number][] } | null;
}

interface FuzzyIndex {
  docs: readonly FuzzyDoc[];
  /** word -> doc index -> weighted term frequency */
  postings: Map<string, Map<number, number>>;
  lengths: number[];
  avg: number;
}

const indexCache = new WeakMap<readonly FuzzyDoc[], FuzzyIndex>();

function buildIndex(docs: readonly FuzzyDoc[]): FuzzyIndex {
  const postings = new Map<string, Map<number, number>>();
  const lengths: number[] = [];
  docs.forEach((d, i) => {
    const name = d.path.slice(d.path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
    const body = words(d.content);
    lengths.push(body.length);
    const add = (w: string, weight: number): void => {
      if (w.length < 2) return;
      let m = postings.get(w);
      if (!m) postings.set(w, (m = new Map()));
      m.set(i, (m.get(i) ?? 0) + weight);
    };
    for (const w of words(name)) add(w, 3);
    for (const w of body) add(w, 1);
  });
  const avg = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length);
  return { docs, postings, lengths, avg };
}

/** Typo-tolerant search over notes (all query words must match), best first. Pass the same array to reuse its index. */
export function fuzzySearch(docs: readonly FuzzyDoc[], query: string, limit = 50): FuzzyHit[] {
  const qwords = [...new Set(words(query.slice(0, 1000)))].filter((w) => w.length >= 2 && w.length <= MAX_FUZZY_WORD).slice(0, 12);
  if (qwords.length === 0) return [];
  // A time limit in the page as for the exact search (results so far count).
  const deadline = Date.now() + FUZZY_TIME_MS;
  let n = 0;
  let idx = indexCache.get(docs);
  if (!idx) indexCache.set(docs, (idx = buildIndex(docs)));
  const N = Math.max(1, docs.length);
  const k1 = 1.2;
  const b = 0.75;
  const scores = new Map<number, { score: number; words: Set<number>; matched: Set<string> }>();
  qwords.forEach((q, qi) => {
    const k = typosFor(q);
    for (const [w, post] of idx.postings) {
      if ((++n & 255) === 0 && Date.now() > deadline) break;
      let weight = 0;
      if (w === q) weight = 1;
      else if (w.startsWith(q)) weight = 0.8;
      else if (k > 0) {
        const d = boundedDistance(q, w, k);
        if (d <= k) weight = d === 1 ? 0.6 : 0.4;
        else if (w.length > q.length && boundedDistance(q, w.slice(0, q.length), k) <= k) weight = 0.35;
      }
      if (weight === 0) continue;
      const idf = Math.log(1 + (N - post.size + 0.5) / (post.size + 0.5));
      for (const [di, tf] of post) {
        const len = idx.lengths[di] ?? 0;
        const s = weight * idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * len) / Math.max(1, idx.avg))));
        const cur = scores.get(di) ?? { score: 0, words: new Set<number>(), matched: new Set<string>() };
        cur.score += s;
        cur.words.add(qi);
        cur.matched.add(w);
        scores.set(di, cur);
      }
    }
  });
  const out: FuzzyHit[] = [];
  for (const [di, s] of scores) {
    if (s.words.size < qwords.length) continue;
    const d = docs[di] as FuzzyDoc;
    out.push({ path: d.path, score: Math.round(s.score * 1000) / 1000, matched: [...s.matched], snippet: null });
  }
  out.sort((x, y) => y.score - x.score || (x.path < y.path ? -1 : 1));
  const top = out.slice(0, limit);
  for (const h of top) h.snippet = fuzzySnippet((docs.find((d) => d.path === h.path) as FuzzyDoc).content, h.matched);
  return top;
}

function fuzzySnippet(content: string, matched: string[]): FuzzyHit['snippet'] {
  const low = foldCase(content);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${matched.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
  const first = re.exec(low);
  if (!first) return null;
  const lineStart = low.lastIndexOf('\n', first.index) + 1;
  const nl = low.indexOf('\n', first.index);
  const lineEnd = nl < 0 ? low.length : nl;
  const from = Math.max(lineStart, first.index - 60);
  const to = Math.min(lineEnd, from + 160);
  const text = content.slice(from, to);
  const ranges: [number, number][] = [];
  re.lastIndex = 0;
  const part = low.slice(from, to);
  let m: RegExpExecArray | null;
  while ((m = re.exec(part)) !== null && ranges.length < 20) ranges.push([m.index, m.index + m[0].length]);
  return { text, ranges };
}
