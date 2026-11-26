import { createContext, runInContext, type Context } from 'node:vm';
import { Worker } from 'node:worker_threads';
import { QueryError, SORT_ORDERS, parseQuery, runQuery, type ParsedQuery, type QueryDoc, type QueryErrorCode, type QueryOptions, type QueryResult, type SortOrder } from '@backsaide/core';
import type { StoredNote } from '../storage/notes.js';
import type { NoteService } from './notes.js';
import type { SearchMessage } from './query-worker.js';
import type { Principal, VaultService } from './vaults.js';

/**
 * Search over one vault with the rights of the asking person (6.4). Fachlogik for REST, MCP and the page's regex
 * searches. Only notes the person may read enter the evaluation, so hits, snippets, totals and relevance numbers say
 * nothing about hidden notes.
 *
 * Protection against catastrophic regular expressions (ReDoS), since 6.5 (review 6.4c, F2/F3):
 * - A search with a regular expression runs in a worker thread (`query-worker.ts`), never on the main thread. Other
 *   requests, live editing and WebSockets go on while it runs; when it passes `timeMs`, the worker is terminated and
 *   the search ends with `timeout`. So how long somebody's regex runs is not visible to anybody else (no timing oracle
 *   over the server's answer times), and nobody can freeze the server.
 * - One regex search at a time per server, a short queue (`queue`), beyond that 429.
 * - A time budget per person (all keys and channels of the person share it); the full `timeMs` is reserved before a
 *   regex search starts, so a person can never overshoot. On top a budget for all people together.
 * - Searches without regular expressions are linear; they run on the main thread under the `vm` watchdog and a
 *   cooperative deadline between notes, as in 6.4.
 */

export interface QueryRequest {
  q: string;
  sort?: SortOrder;
  limit?: number;
  matchCase?: boolean;
  snippets?: number;
}

export interface QueryLimits {
  /** Hard limit of one query. */
  timeMs: number;
  /** Time one person may spend on searches within `windowMs`. */
  budgetMs: number;
  windowMs: number;
  /** Regex time all people together may spend within `windowMs`. */
  globalBudgetMs: number;
  /** Regex searches that may wait for the one running. */
  queue: number;
  /** Characters of note text the regex worker may keep (all vaults together, 6.6). */
  snapshotChars: number;
}

export const DEFAULT_QUERY_LIMITS: QueryLimits = { timeMs: 1500, budgetMs: 8000, windowMs: 60_000, globalBudgetMs: 20_000, queue: 3, snapshotChars: 48_000_000 };

export class QueryBusy extends Error {
  constructor(readonly retryAfter: number) {
    super('search budget used up');
  }
}

export function parseSort(v: unknown): SortOrder {
  return typeof v === 'string' && (SORT_ORDERS as readonly string[]).includes(v) ? (v as SortOrder) : 'name-asc';
}

type WorkerReply = { ok: true; result: QueryResult } | { ok: false; code: string; message: string };

/** How long the worker may take to start (loading the server program on a Pi); not part of a search's time limit. */
const START_MS = 20_000;

/** Where the worker code lives: the bundle itself (single-file server) or the TypeScript source (tests, `npm start`). */
function workerEntry(): string | URL {
  if (typeof __filename === 'string') return __filename;
  const url = import.meta.url;
  return new URL(url.endsWith('.ts') ? './query-worker.ts' : './query-worker.js', url);
}

/** A note offered to a regex search: its id, a version key (changes with text and path), its size, the document. */
export interface RegexNote {
  id: string;
  ver: string;
  size: number;
  doc(): QueryDoc;
}

/**
 * One worker thread for regular-expression searches, started on demand, terminated on a timeout. Since 6.6 (review
 * 6.5c, R65C-11) the worker keeps a copy of the notes per vault; this side mirrors which version of each note the
 * worker holds and sends only the difference with each search. The copy is capped (`snapshotChars`, all vaults
 * together): other vaults' copies are given up first; a single vault larger than the cap answers `too_large` instead
 * of running the worker out of memory.
 */
class RegexRunner {
  private worker: Worker | null = null;
  private online = false;
  private busy = false;
  private readonly waiting: (() => void)[] = [];
  /** What the worker holds: per vault the version of each note, and the characters per vault. */
  private readonly mirror = new Map<string, Map<string, { ver: string; size: number }>>();
  /** Notes sent with the last search (tests: a repeated search sends none). */
  lastSent = 0;

  constructor(private readonly limits: QueryLimits) {}

  async run(q: string, vault: string, notes: RegexNote[], exists: (id: string) => boolean, opts: { sort: SortOrder; limit: number; matchCase: boolean; snippets: number }): Promise<QueryResult> {
    if (this.busy) {
      if (this.waiting.length >= this.limits.queue) throw new QueryBusy(1);
      await new Promise<void>((r) => this.waiting.push(r));
    }
    this.busy = true;
    try {
      const w = await this.ready();
      return await this.once(w, this.message(q, vault, notes, exists, opts));
    } finally {
      this.busy = false;
      this.waiting.shift()?.();
    }
  }

  private size(vault: string): number {
    let n = 0;
    for (const x of this.mirror.get(vault)?.values() ?? []) n += x.size;
    return n;
  }

  /** The difference to what the worker holds; updates the mirror (reset when the worker dies). */
  private message(q: string, vault: string, notes: RegexNote[], exists: (id: string) => boolean, opts: QueryOptions): SearchMessage {
    const cap = this.limits.snapshotChars;
    const had = this.mirror.get(vault) ?? new Map<string, { ver: string; size: number }>();
    const next = new Map(had);
    const drop: string[] = [];
    for (const id of had.keys()) if (!exists(id)) {
      drop.push(id);
      next.delete(id);
    }
    const put: { id: string; doc: QueryDoc }[] = [];
    for (const n of notes) {
      const cur = next.get(n.id);
      if (cur?.ver === n.ver) continue;
      put.push({ id: n.id, doc: n.doc() });
      next.set(n.id, { ver: n.ver, size: n.size });
    }
    let total = 0;
    for (const x of next.values()) total += x.size;
    if (total > cap) throw new QueryError('too_large', 'The vault is too large for a search with a regular expression.');
    const evict: string[] = [];
    let all = total;
    for (const v of this.mirror.keys()) if (v !== vault) all += this.size(v);
    for (const v of [...this.mirror.keys()]) {
      if (all <= cap) break;
      if (v === vault) continue;
      all -= this.size(v);
      this.mirror.delete(v);
      evict.push(v);
    }
    this.mirror.set(vault, next);
    this.lastSent = put.length;
    return { vault, put, drop, evict, ids: notes.map((n) => n.id), q, opts };
  }

  /** The worker, started and running: its start (loading the program) does not count against the search's time. */
  private async ready(): Promise<Worker> {
    if (this.worker && this.online) return this.worker;
    if (!this.worker) {
      // A new worker holds no copy yet; one that ends by itself (out of memory) takes its copy with it.
      this.mirror.clear();
      const fresh = new Worker(workerEntry(), { workerData: { bsaQueryWorker: true }, resourceLimits: { maxOldGenerationSizeMb: 256 } });
      fresh.once('exit', () => {
        if (this.worker === fresh) {
          this.worker = null;
          this.online = false;
          this.mirror.clear();
        }
      });
      this.worker = fresh;
    }
    const w = this.worker;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new QueryError('timeout', 'The search worker did not start.')), START_MS);
      w.once('online', () => {
        clearTimeout(t);
        resolve();
      });
      w.once('error', (e) => {
        clearTimeout(t);
        reject(e);
      });
    }).catch((e: unknown) => {
      if (this.worker === w) this.worker = null;
      void w.terminate();
      throw e;
    });
    this.online = true;
    return w;
  }

  private async once(w: Worker, msg: SearchMessage): Promise<QueryResult> {
    w.ref();
    return new Promise<QueryResult>((resolve, reject) => {
      const done = (): void => {
        clearTimeout(timer);
        w.off('message', onMessage);
        w.off('error', onError);
        w.unref();
      };
      const kill = (): void => {
        if (this.worker === w) {
          this.worker = null;
          this.online = false;
        }
        void w.terminate();
      };
      const timer = setTimeout(() => {
        done();
        kill();
        reject(new QueryError('timeout', 'The search took too long.'));
      }, this.limits.timeMs);
      const onMessage = (m: WorkerReply): void => {
        done();
        if (m.ok) resolve(m.result);
        else reject(m.code === 'internal' ? new Error(m.message) : new QueryError(m.code as QueryErrorCode, m.message));
      };
      const onError = (e: Error): void => {
        done();
        kill();
        reject(e);
      };
      w.on('message', onMessage);
      w.on('error', onError);
      w.postMessage(msg);
    });
  }
}

export class QueryService {
  private readonly ctx: Context = createContext({});
  private readonly spent = new Map<string, { since: number; ms: number }>();
  private readonly regex: RegexRunner;

  constructor(
    private readonly vaults: VaultService,
    private readonly notes: NoteService,
    private readonly limits: QueryLimits = DEFAULT_QUERY_LIMITS,
    private readonly now: () => number = Date.now,
  ) {
    this.regex = new RegexRunner(limits);
  }

  /** The notes of a vault as the person may read them, with the index's metadata. */
  private docs(p: Principal | null, vaultId: string, plain: boolean): QueryDoc[] {
    const index = this.vaults.index(vaultId);
    return this.notes.list(p, vaultId).map((n: StoredNote) => {
      const meta = index.meta(n.id);
      return { path: n.path, content: n.content, mtime: Date.parse(n.updatedAt) || 0, ctime: Date.parse(n.createdAt) || 0, ...(plain ? {} : { key: n }), ...(meta ? { meta } : {}) };
    });
  }

  /** The readable notes for the regex worker: only changed ones are copied there (review 6.5c, R65C-11). */
  private regexNotes(p: Principal | null, vaultId: string): RegexNote[] {
    const index = this.vaults.index(vaultId);
    return this.notes.list(p, vaultId).filter((n) => !n.deleted).map((n: StoredNote) => ({
      id: n.id,
      ver: `${n.rev}:${n.path}`,
      size: n.content.length + n.path.length,
      doc: () => {
        const meta = index.meta(n.id);
        return { path: n.path, content: n.content, mtime: Date.parse(n.updatedAt) || 0, ctime: Date.parse(n.createdAt) || 0, ...(meta ? { meta } : {}) };
      },
    }));
  }

  /** Notes sent to the regex worker with the last search (tests). */
  get regexSent(): number {
    return this.regex.lastSent;
  }

  /** Time spent by one key (a person, or all people together) in the current window. */
  private used(who: string, t: number): { since: number; ms: number } {
    const cur = this.spent.get(who);
    if (cur && t - cur.since < this.limits.windowMs) return cur;
    if (this.spent.size > 10_000) this.spent.clear();
    const fresh = { since: t, ms: 0 };
    this.spent.set(who, fresh);
    return fresh;
  }

  private retry(u: { since: number }, t: number): number {
    return Math.max(1, Math.ceil((u.since + this.limits.windowMs - t) / 1000));
  }

  /** Throws QueryError (bad query, timeout) or QueryBusy (budget used up, queue full). `p` null: no rights filter. */
  async run(p: Principal | null, vaultId: string, req: QueryRequest): Promise<QueryResult> {
    const parsed = parseQuery(req.q);
    const t0 = this.now();
    const mine = this.used(p ? `u:${p.userId}` : '*', t0);
    const all = this.used('#regex', t0);
    if (!parsed.regex) {
      if (mine.ms >= this.limits.budgetMs) throw new QueryBusy(this.retry(mine, t0));
      try {
        return this.plain(parsed, this.docs(p, vaultId, false), req);
      } finally {
        mine.ms += Math.max(0, this.now() - t0);
      }
    }
    // A regex search reserves its full time limit first, for the person and for all.
    if (mine.ms + this.limits.timeMs > this.limits.budgetMs) throw new QueryBusy(this.retry(mine, t0));
    if (all.ms + this.limits.timeMs > this.limits.globalBudgetMs) throw new QueryBusy(this.retry(all, t0));
    mine.ms += this.limits.timeMs;
    all.ms += this.limits.timeMs;
    const opts = { sort: req.sort ?? 'name-asc', limit: req.limit ?? 200, matchCase: req.matchCase === true, snippets: req.snippets ?? 5 };
    let start = 0;
    try {
      const notes = this.regexNotes(p, vaultId);
      const store = this.vaults.store(vaultId);
      start = this.now();
      return await this.regex.run(req.q, vaultId, notes, (id) => { const n = store.getById(id); return !!n && !n.deleted; }, opts);
    } finally {
      // Give back what was reserved but not used (waiting in the queue counts as used, to keep it simple and safe).
      const back = start ? Math.max(0, this.limits.timeMs - Math.max(0, this.now() - start)) : this.limits.timeMs;
      mine.ms = Math.max(0, mine.ms - back);
      all.ms = Math.max(0, all.ms - back);
    }
  }

  private plain(parsed: ParsedQuery, docs: QueryDoc[], req: QueryRequest): QueryResult {
    const deadline = this.now() + this.limits.timeMs;
    const check = (): void => {
      if (this.now() > deadline) throw new QueryError('timeout', 'The search took too long.');
    };
    let result: QueryResult | null = null;
    const ctx = this.ctx as { run?: () => void };
    ctx.run = () => {
      result = runQuery(parsed, docs, { sort: req.sort ?? 'name-asc', limit: req.limit ?? 200, matchCase: req.matchCase === true, snippets: req.snippets ?? 5, check });
    };
    try {
      runInContext('run()', this.ctx, { timeout: this.limits.timeMs, breakOnSigint: false });
    } catch (e) {
      if ((e as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw new QueryError('timeout', 'The search took too long.');
      throw e;
    } finally {
      delete ctx.run;
    }
    if (!result) throw new QueryError('timeout', 'The search took too long.');
    return result;
  }
}
