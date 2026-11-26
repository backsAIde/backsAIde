import { QueryError, fuzzySearch, parseQuery, runQuery, type FuzzyDoc, type ParsedQuery, type QueryDoc, type QueryResult, type SortOrder } from '@backsaide/core';
import { ApiError, api } from '../api.js';
import type { VaultView } from './derived.js';
import type { Workspace } from './state.js';
import { t } from '../i18n.js';

/**
 * Search in the page (6.4). The page holds exactly the notes the person may read (the server filters the change feed),
 * so the same engine as on the server (`@backsaide/core` query) runs here on them: instant while typing, and offline in
 * the app. Regular expressions are the exception: a crafted one can freeze the page (catastrophic backtracking), and a
 * `query` block in a shared note would run it in every reader's browser. Searches with a regex therefore go to the
 * server, which runs them under a hard time limit (app/query.ts); offline they are not available.
 */

export type SearchOutcome = { kind: 'result'; result: QueryResult } | { kind: 'error'; message: string } | { kind: 'remote' } | { kind: 'empty' };

const docCache = new WeakMap<VaultView, QueryDoc[]>();
const fuzzyCache = new WeakMap<VaultView, FuzzyDoc[]>();

/** The notes as query documents; rebuilt only when the notes changed (the view is rebuilt then). */
export function docsOf(ws: Workspace): QueryDoc[] {
  const view = ws.view;
  let docs = docCache.get(view);
  if (!docs) {
    docs = [...ws.notes.values()].map((n) => {
      const m = Date.parse(n.updatedAt) || 0;
      const meta = view.meta(n.path);
      return { path: n.path, content: n.content, mtime: m, ctime: Date.parse(n.createdAt ?? '') || m, key: n, ...(meta ? { meta } : {}) };
    });
    docCache.set(view, docs);
  }
  return docs;
}

export function fuzzyDocsOf(ws: Workspace): FuzzyDoc[] {
  const view = ws.view;
  let docs = fuzzyCache.get(view);
  if (!docs) fuzzyCache.set(view, (docs = [...ws.notes.values()].map((n) => ({ path: n.path, content: n.content }))));
  return docs;
}

/** Text (in the person's language) for an invalid or too expensive search. */
export function queryMessage(code: string): string {
  switch (code) {
    case 'too_long': return t('Die Suche ist zu lang.');
    case 'too_complex': return t('Die Suche hat zu viele Teile.');
    case 'too_deep': return t('Die Suche ist zu tief verschachtelt.');
    case 'too_many_regex': return t('Die Suche hat zu viele reguläre Ausdrücke (höchstens 8).');
    case 'bad_regex': return t('Der reguläre Ausdruck ist ungültig.');
    case 'timeout': case 'query_timeout': return t('Die Suche hat zu lange gedauert. Bitte den regulären Ausdruck vereinfachen.');
    case 'query_budget': return t('Zu viele aufwendige Suchen in kurzer Zeit. Bitte kurz warten.');
    case 'offline': return t('Suchen mit regulären Ausdrücken brauchen eine Verbindung zum Server.');
    default: return t('Die Suche ist ungültig.');
  }
}

export function parse(q: string): ParsedQuery | { error: string } {
  try {
    return parseQuery(q);
  } catch (e) {
    return { error: queryMessage(e instanceof QueryError ? e.code : '') };
  }
}

export interface SearchOptions {
  sort: SortOrder;
  matchCase: boolean;
  limit?: number;
  snippets?: number;
}

/** Runs a search in the page, or says it needs the server (regex). */
export function searchLocal(ws: Workspace, q: string, o: SearchOptions): SearchOutcome {
  if (!q.trim()) return { kind: 'empty' };
  const p = parse(q);
  if ('error' in p) return { kind: 'error', message: p.error };
  if (p.regex) return { kind: 'remote' };
  // The page gives a search at most PAGE_TIME_MS; a heavier one goes to the server, which has its hard limit
  // (review 6.4 R64-4: a crafted `query` block must not freeze the reader's tab).
  const deadline = performance.now() + PAGE_TIME_MS;
  const check = (): void => {
    if (performance.now() > deadline) throw new QueryError('timeout', 'too long for the page');
  };
  try {
    return { kind: 'result', result: runQuery(p, docsOf(ws), { sort: o.sort, matchCase: o.matchCase, limit: o.limit ?? 200, snippets: o.snippets ?? 5, check }) };
  } catch (e) {
    if (e instanceof QueryError && e.code === 'timeout') return { kind: 'remote' };
    return { kind: 'error', message: queryMessage(e instanceof QueryError ? e.code : '') };
  }
}

/** The same search on the server (rights-filtered there too). */
export async function searchRemote(vaultId: string, q: string, o: SearchOptions): Promise<SearchOutcome> {
  const params = new URLSearchParams({ q, sort: o.sort, limit: String(o.limit ?? 200), snippets: String(o.snippets ?? 5), ...(o.matchCase ? { case: '1' } : {}) });
  try {
    return { kind: 'result', result: await api<QueryResult>('GET', `/v3/vaults/${vaultId}/query?${params.toString()}`) };
  } catch (e) {
    if (e instanceof ApiError) return { kind: 'error', message: queryMessage(e.status === 599 ? 'offline' : typeof e.body.reason === 'string' ? e.body.reason : e.code) };
    return { kind: 'error', message: queryMessage('offline') };
  }
}

export function fuzzy(ws: Workspace, q: string, limit = 100): ReturnType<typeof fuzzySearch> {
  return fuzzySearch(fuzzyDocsOf(ws), q, limit);
}

/** A text cut into plain and highlighted parts (for Preact, never HTML). */
export function marked(text: string, ranges: readonly (readonly [number, number])[]): { text: string; mark: boolean }[] {
  const out: { text: string; mark: boolean }[] = [];
  let at = 0;
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    if (a < at || b <= a || a > text.length) continue;
    if (a > at) out.push({ text: text.slice(at, a), mark: false });
    out.push({ text: text.slice(a, Math.min(b, text.length)), mark: true });
    at = Math.min(b, text.length);
  }
  if (at < text.length) out.push({ text: text.slice(at), mark: false });
  return out;
}

/** German labels; translated where shown (a module constant must not call t() at import time). */
export const SORT_LABELS: [SortOrder, string][] = [
  ['name-asc', 'Dateiname (A bis Z)'],
  ['name-desc', 'Dateiname (Z bis A)'],
  ['mtime-desc', 'Geändert (neu zuerst)'],
  ['mtime-asc', 'Geändert (alt zuerst)'],
  ['ctime-desc', 'Erstellt (neu zuerst)'],
  ['ctime-asc', 'Erstellt (alt zuerst)'],
  ['relevance', 'Relevanz'],
];

/** What a `query` block of a note shows (reading view and live preview), see engine/render.ts. */
export type BlockView =
  | { hits: { path: string; snippets: { line: number; text: string; ranges: [number, number][] }[] }[]; total: number }
  | { error: string }
  | { pending: true }
  | { ask: true };

const remoteBlocks = new Map<string, { at: number; view: BlockView }>();
const remoteWaiting = new Set<string>();
const blockListeners = new Set<() => void>();

/** Called when a server answer for a `query` block arrived (the note view draws again). */
export function onBlockResults(f: () => void): () => void {
  blockListeners.add(f);
  return () => blockListeners.delete(f);
}

/** Time a search may take in the page before it goes to the server. */
const PAGE_TIME_MS = 150;

const BLOCK_OPTS: SearchOptions = { sort: 'name-asc', matchCase: false, limit: 50, snippets: 3 };

function toBlock(out: SearchOutcome): BlockView {
  if (out.kind === 'result') return { hits: out.result.hits.map((h) => ({ path: h.path, snippets: h.snippets })), total: out.result.total };
  if (out.kind === 'error') return { error: out.message };
  return { hits: [], total: 0 };
}

/** Server searches one note may start for its `query` blocks (each costs the reader's search budget, review R64-7). */
const MAX_REMOTE_BLOCKS = 3;
/** A server answer for a block is reused this long (not fetched again on every change of the vault). */
const BLOCK_TTL_MS = 60_000;
const remoteByNote = new Map<string, Set<string>>();
/** Regex blocks the person started with a click in this page session (review 6.4c, F2: never on their own). */
const allowed = new Set<string>();

/** The person clicked "Ausführen" on a regex `query` block. */
export function runBlock(vaultId: string, q: string): void {
  allowed.add(`${vaultId}\n${q}`);
  for (const f of blockListeners) f();
}

/** Session end (sign-out, idle, lost session): nothing of the person's searches stays in the page (review 6.4c, F5). */
export function clearSearchCaches(): void {
  remoteBlocks.clear();
  remoteWaiting.clear();
  remoteByNote.clear();
  allowed.clear();
}

/** Results of a `query` block in note `from`: in the page, or from the server (regex, or too heavy for the page). */
export function blockResults(ws: Workspace, q: string, from = ''): BlockView {
  const local = searchLocal(ws, q, BLOCK_OPTS);
  if (local.kind !== 'remote') return toBlock(local);
  const key = `${ws.source.vault.id}\n${q}`;
  if (!allowed.has(key)) return { ask: true };
  const have = remoteBlocks.get(key);
  if (have && Date.now() - have.at < BLOCK_TTL_MS) return have.view;
  const noteKey = `${ws.source.vault.id}\n${from}`;
  const mine = remoteByNote.get(noteKey) ?? new Set<string>();
  if (!mine.has(q) && mine.size >= MAX_REMOTE_BLOCKS) return { error: t('Diese Notiz hat mehr als {n} Suchen, die der Server ausführen muss (reguläre Ausdrücke). Die weiteren werden nicht ausgeführt.', { n: MAX_REMOTE_BLOCKS }) };
  mine.add(q);
  if (remoteByNote.size > 200) remoteByNote.clear();
  remoteByNote.set(noteKey, mine);
  if (!remoteWaiting.has(key)) {
    remoteWaiting.add(key);
    void searchRemote(ws.source.vault.id, q, BLOCK_OPTS).then((out) => {
      remoteWaiting.delete(key);
      if (remoteBlocks.size > 100) remoteBlocks.clear();
      remoteBlocks.set(key, { at: Date.now(), view: toBlock(out) });
      for (const f of blockListeners) f();
    });
  }
  return have ? have.view : { pending: true };
}
