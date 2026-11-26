import {
  BaseError, Budget, DEFAULT_BUDGET, DEFAULT_TASKS_QUERY, DqlError, LimitError, PROPERTY_KEY, TasksQueryError, inlineFields, makeHost, ANSICHT_FORMAT, parseAnsicht, parseBase, parseDql,
  parseTasksQuery, runBase, runDql, runTasksQuery, setNoteProperty, tasksOf, toBaseDoc, toggleTask,
  type BaseDoc, type BaseHost, type BaseResult, type BudgetLimits, type Direction, type DqlResult, type NoteMeta, type PropertyValue, type TasksResult,
} from '@backsaide/core';
import type { StoredNote } from '../storage/notes.js';
import type { NoteService, NoteWrite } from './notes.js';
import type { Principal, VaultService } from './vaults.js';

/**
 * Bases, Dataview queries and task lists (6.7), computed on the server with the rights of the asking person.
 *
 * Rights: the rows are exactly the files the person may read (`NoteService.list`, for Claude cut down by its rules;
 * attachments only when the person may read the folder they were uploaded to and every note of this vault that uses
 * them). Links are resolved among these rows only, so a link to a hidden note looks like a link to a missing one, and
 * hidden notes are nobody's backlink. Aggregates, summaries, group counts, CSV and error texts therefore cannot show
 * anything of a hidden note. `this` is only a file the person may read; otherwise there is none.
 *
 * Limits: one evaluation is bounded by time, steps and memory (core Budget, an own interpreter that checks its budget
 * between steps; regular expressions run on a linear engine). On top, a time budget per person over a minute.
 */

export interface BaseLimits extends BudgetLimits {
  /** Evaluation time one person may use within `windowMs`. */
  budgetMs: number;
  windowMs: number;
  /** Most rows in one answer. */
  maxRows: number;
}

export const DEFAULT_BASE_LIMITS: BaseLimits = { ...DEFAULT_BUDGET, budgetMs: 10_000, windowMs: 60_000, maxRows: 5000 };

export class BaseBusy extends Error {
  constructor(readonly retryAfter: number) {
    super('base budget used up');
  }
}

/** Largest answer of a base, DQL or tasks query in any format, in characters (review 6.7c, R67C-3). */
export const MAX_ANSWER = 8_000_000;
export const TOO_LARGE_MESSAGE = 'Das Ergebnis ist größer als 8 MB. Bitte mit Filtern, einem Limit oder weniger Spalten eingrenzen.';

/** Turns a result into the text of the answer (JSON, CSV, Markdown); runs inside the person's time budget. */
export type Render<T> = (r: T) => string;

export class BaseFailure extends Error {
  constructor(
    readonly code: 'bad_base' | 'base_timeout' | 'base_too_large' | 'too_large' | 'not_found' | 'bad_request',
    message: string,
  ) {
    super(message);
  }
}

export interface BaseRequest {
  /** YAML of a `base` code block. */
  source?: string;
  /** Vault path of a `.base` file. */
  path?: string;
  view?: string | number;
  /** The file the base is shown for (`this`): the embedding note; default the base file itself. */
  thisPath?: string;
  search?: string;
  sort?: { property: string; direction: Direction }[];
  maxRows?: number;
  /**
   * Only notes and attachments inside this scope exist for the evaluation (rows, links, backlinks, formulas): a view
   * type of an extension runs with the person's rights AND the extension's folders (review 6.9c, R69C-5).
   */
  scope?: (path: string) => boolean;
}

interface Cached {
  rev: number;
  path: string;
  doc: BaseDoc;
  fields?: Record<string, string>;
}

export class BaseService {
  private readonly cache = new Map<string, Map<string, Cached>>();
  private readonly spent = new Map<string, { since: number; ms: number }>();

  constructor(
    private readonly vaults: VaultService,
    private readonly notes: NoteService,
    private readonly limits: BaseLimits = DEFAULT_BASE_LIMITS,
    private readonly now: () => number = Date.now,
  ) {}

  /** The rows a person may see: readable notes (cached per revision) and readable attachments of this vault. */
  docs(p: Principal | null, vaultId: string, extra: { fields?: boolean } = {}): BaseDoc[] {
    const index = this.vaults.index(vaultId);
    let cache = this.cache.get(vaultId);
    if (!cache) {
      cache = new Map();
      this.cache.set(vaultId, cache);
    }
    const live = new Set<string>();
    const out: BaseDoc[] = [];
    for (const n of this.notes.list(p, vaultId)) {
      live.add(n.id);
      let c = cache.get(n.id);
      if (!c || c.rev !== n.rev || c.path !== n.path) {
        c = { rev: n.rev, path: n.path, doc: this.docOf(n, index.meta(n.id)) };
        cache.set(n.id, c);
      }
      if (extra.fields && /\.md$/i.test(n.path)) {
        c.fields ??= inlineFields(n.content);
        out.push({ ...c.doc, fields: c.fields });
      } else out.push(c.doc);
    }
    // Forget notes that are gone (deleted or renamed notes leave entries behind now and then).
    if (cache.size > live.size * 2 + 100) {
      const store = this.vaults.store(vaultId);
      for (const id of [...cache.keys()]) if (!store.getById(id) || store.getById(id)?.deleted) cache.delete(id);
    }
    if (p) out.push(...this.attachments(p, vaultId));
    return out;
  }

  private docOf(n: StoredNote, meta: NoteMeta | null): BaseDoc {
    return toBaseDoc({ path: n.path, ctime: Date.parse(n.createdAt) || 0, mtime: Date.parse(n.updatedAt) || 0, size: Buffer.byteLength(n.content) }, /\.md$/i.test(n.path) ? meta : null, { tasks: true });
  }

  /**
   * Attachments of this vault the person may read here: the folder they were uploaded to is readable and every note of
   * this vault that uses them (by hash or by name) is readable. Stricter than VaultService.canReadFile (which accepts
   * any vault), computed for all files in one pass over the index.
   */
  private attachments(p: Principal, vaultId: string): BaseDoc[] {
    const files = this.vaults.filesOf(vaultId);
    if (!files.length) return [];
    const index = this.vaults.index(vaultId);
    const store = this.vaults.store(vaultId);
    const blockedHash = new Set<string>();
    const blockedName = new Set<string>();
    for (const n of store.list()) {
      if (this.vaults.can(p, vaultId, n.path, 'read', n.id)) continue;
      const meta = index.meta(n.id);
      if (!meta) continue;
      for (const h of meta.attachments) blockedHash.add(h);
      for (const l of [...meta.embeds, ...meta.links]) blockedName.add((l.target.split('/').pop() ?? '').toLowerCase());
    }
    const out: BaseDoc[] = [];
    for (const f of files) {
      if (blockedHash.has(f.hash) || blockedName.has(f.name.toLowerCase())) continue;
      const home = this.vaults.fileHome(vaultId, f.hash);
      if (!this.vaults.can(p, vaultId, home, 'read')) continue;
      const t = Date.parse(f.createdAt) || 0;
      out.push(toBaseDoc({ path: home ? `${home}/${f.name}` : f.name, ctime: t, mtime: t, size: f.size }, null));
    }
    return out;
  }

  private host(docs: BaseDoc[], thisPath: string | null): BaseHost {
    return makeHost(docs, { thisPath: thisPath && docs.some((d) => d.path === thisPath) ? thisPath : null, now: this.now() });
  }

  private used(who: string, t: number): { since: number; ms: number } {
    const cur = this.spent.get(who);
    if (cur && t - cur.since < this.limits.windowMs) return cur;
    if (this.spent.size > 10_000) this.spent.clear();
    const fresh = { since: t, ms: 0 };
    this.spent.set(who, fresh);
    return fresh;
  }

  /** Runs `fn` within the person's budget; LimitError becomes BaseFailure. */
  private metered<T>(p: Principal | null, fn: (b: Budget) => T): T {
    const t0 = this.now();
    const mine = this.used(p ? `u:${p.userId}` : '*', t0);
    if (mine.ms >= this.limits.budgetMs) throw new BaseBusy(Math.max(1, Math.ceil((mine.since + this.limits.windowMs - t0) / 1000)));
    try {
      return fn(new Budget(this.limits, this.now));
    } catch (e) {
      if (e instanceof LimitError) throw new BaseFailure(e.kind === 'memory' || e.kind === 'depth' ? 'base_too_large' : 'base_timeout', e.message);
      // A stack overflow anywhere in the evaluation is a limit too, never an internal error (review 6.7, R67-4).
      if (e instanceof RangeError) throw new BaseFailure('base_too_large', 'the base is nested too deeply');
      if (e instanceof BaseError || e instanceof DqlError || e instanceof TasksQueryError) throw new BaseFailure('bad_base', e.message);
      throw e;
    } finally {
      mine.ms += Math.max(0, this.now() - t0);
    }
  }

  /** The text of a `.base` file the person may read (404 otherwise, the same for missing and hidden). */
  private baseText(p: Principal | null, vaultId: string, path: string): StoredNote {
    let n: StoredNote | null = null;
    try {
      n = this.notes.read(p, vaultId, path);
    } catch {
      n = null;
    }
    // 6.8: the own `.ansicht` files; an Obsidian `.base` is still shown (read-only preview before it is converted).
    if (!n || !/\.(ansicht|base)$/i.test(n.path)) throw new BaseFailure('not_found', 'not found');
    return n;
  }

  /** The answer text of `r`, made inside the metered time and refused above MAX_ANSWER (R67C-3). */
  private answer<T>(r: T, render: Render<T>): string {
    const text = render(r);
    if (text.length > MAX_ANSWER) throw new BaseFailure('too_large', TOO_LARGE_MESSAGE);
    return text;
  }

  run(p: Principal | null, vaultId: string, req: BaseRequest): BaseResult;
  run(p: Principal | null, vaultId: string, req: BaseRequest, render: Render<BaseResult>): string;
  run(p: Principal | null, vaultId: string, req: BaseRequest, render?: Render<BaseResult>): BaseResult | string {
    let source = req.source;
    let selfPath: string | null = null;
    if (typeof req.path === 'string' && req.path !== '') {
      const n = this.baseText(p, vaultId, req.path);
      source = n.content;
      selfPath = n.path;
    }
    if (typeof source !== 'string') throw new BaseFailure('bad_request', 'source or path needed');
    const src = source;
    return this.metered(p, (budget) => {
      // By the extension for files; an inline source is an Ansicht only when it says so (`format`), else the YAML of a
      // `base` block (JSON is YAML too: a `.base` in JSON syntax runs as in 6.7; review 6.8, R68-7).
      const spec = (selfPath !== null ? /\.ansicht$/i.test(selfPath) : saysAnsicht(src)) ? parseAnsicht(src) : parseBase(src);
      const all = this.docs(p, vaultId);
      const docs = req.scope ? all.filter((d) => req.scope?.(d.path) === true) : all;
      const max = Math.max(1, Math.min(req.maxRows ?? 1000, this.limits.maxRows));
      const r = runBase(spec, this.host(docs, req.thisPath ?? selfPath), {
        ...(req.view !== undefined ? { view: req.view } : {}),
        ...(req.search ? { search: req.search } : {}),
        ...(req.sort ? { sort: req.sort } : {}),
        maxRows: max,
        budget,
      });
      return render ? this.answer(r, render) : r;
    });
  }

  dql(p: Principal | null, vaultId: string, q: string, thisPath: string | null): DqlResult;
  dql(p: Principal | null, vaultId: string, q: string, thisPath: string | null, render: Render<DqlResult>): string;
  dql(p: Principal | null, vaultId: string, q: string, thisPath: string | null, render?: Render<DqlResult>): DqlResult | string {
    return this.metered(p, (budget) => {
      const query = parseDql(q);
      const docs = this.docs(p, vaultId, { fields: true });
      const r = runDql(query, this.host(docs, thisPath), budget, this.limits.maxRows);
      if (r.kind !== 'task' && r.result.rows.length > this.limits.maxRows) r.result.rows = r.result.rows.slice(0, this.limits.maxRows);
      return render ? this.answer(r, render) : r;
    });
  }

  tasks(p: Principal | null, vaultId: string, q: string | null): TasksResult;
  tasks(p: Principal | null, vaultId: string, q: string | null, render: Render<TasksResult>): string;
  tasks(p: Principal | null, vaultId: string, q: string | null, render?: Render<TasksResult>): TasksResult | string {
    return this.metered(p, (budget) => {
      const query = parseTasksQuery(q ?? DEFAULT_TASKS_QUERY, this.now());
      // The query counts its steps against the budget too (review 6.7c, observation).
      const r = runTasksQuery(query, tasksOf(this.docs(p, vaultId)), budget);
      let left = this.limits.maxRows;
      for (const g of r.groups) {
        g.tasks = g.tasks.slice(0, Math.max(0, left));
        left -= g.tasks.length;
      }
      return render ? this.answer(r, render) : r;
    });
  }

  /** Sets one property of a note (a table cell, a Kanban move): only that property's lines change. */
  async setProperty(p: Principal | null, vaultId: string, noteId: string, name: string, value: PropertyValue | undefined): Promise<NoteWrite> {
    if (!PROPERTY_KEY.test(name.trim())) throw new BaseFailure('bad_request', 'invalid property name');
    for (let attempt = 0; attempt < 3; attempt++) {
      const n = this.notes.readById(p, vaultId, noteId);
      if (!n) throw new BaseFailure('not_found', 'not found');
      if (!/\.md$/i.test(n.path)) throw new BaseFailure('bad_request', 'only Markdown notes have properties');
      const next = setNoteProperty(n.content, name.trim(), value);
      if (next === null) throw new BaseFailure('bad_request', 'the properties of this note cannot be read');
      if (next === n.content) return { ok: true, note: n };
      const r = await this.notes.write(p, vaultId, n.path, next, n.rev, 'merge');
      if (r.ok || attempt === 2) return r;
    }
    throw new BaseFailure('bad_request', 'unreachable');
  }

  /** Checks or unchecks a task when its line still holds the text the page showed. */
  async toggleTask(p: Principal | null, vaultId: string, noteId: string, line: number, text: string, done: boolean): Promise<NoteWrite | null> {
    const n = this.notes.readById(p, vaultId, noteId);
    if (!n) throw new BaseFailure('not_found', 'not found');
    const lines = n.content.split(/\r?\n/);
    const cur = lines[line];
    const m = cur === undefined ? null : /^\s*(?:[-*+]|\d+[.)])\s+\[.\]\s?(.*)$/.exec(cur);
    if (!m || m[1] !== text || cur === undefined) return null;
    const next = toggleTask(n.content, line, cur, done, new Date(this.now()));
    if (next === null) return null;
    return this.notes.write(p, vaultId, n.path, next, n.rev, 'merge');
  }
}

/** True when an inline source is the JSON of an Ansicht (`"format": "backsaide-ansicht"`). */
function saysAnsicht(src: string): boolean {
  if (!src.trimStart().startsWith('{')) return false;
  try {
    const v: unknown = JSON.parse(src);
    return typeof v === 'object' && v !== null && (v as { format?: unknown }).format === ANSICHT_FORMAT;
  } catch {
    return false;
  }
}
