import { noteName } from '@backsaide/core';
import { ApiError, api, type FileInfo } from '../api.js';
import { deletedNotes, native, nativeStore, onNativeEvent } from '../native.js';
import { keepCopy, keptName, putNew, readOps, rescue, writeOps, type Kept, type Op } from './offline.js';
import { t } from '../i18n.js';

/**
 * Where the notes of the open vault come from. In the browser that is REST v3 (any vault the person sees). In the
 * Android app (6.3) it is REST v3 too, sent by the app's native side, with an offline copy of the vault in the app's
 * encrypted store (`NativeSource`). Since 6.4 there is no REST v2 path any more (its note writes answer 410).
 */

export type VaultRole = 'owner' | 'editor' | 'reader';
export type Access = 'none' | 'read' | 'write' | 'admin';

export interface VaultInfo {
  id: string;
  name: string;
  kind: 'personal' | 'shared';
  role: VaultRole | null;
  access: Access;
}

export interface NoteRec {
  /** Stable id (v3); null for a note the app created offline that the server has not made yet (6.4). */
  id: string | null;
  path: string;
  content: string;
  rev: number;
  updatedAt: string;
  /** Creation time (v3; missing in offline copies of 6.3). */
  createdAt?: string;
  /** May the person change this note (server rights, licence aside)? */
  write: boolean;
}

export type Change = NoteRec | { id: string | null; path: string; rev: number; deleted: true };

/** `queued`: the app kept it offline (6.4); it goes with the next connection. */
export type SaveResult = { ok: true; rev: number; merged: boolean; queued?: boolean } | { ok: false; current: NoteRec | null; copy?: string };

export interface MoveResult {
  path: string;
  rev: number;
  /** Notes whose links were updated, and links the person could not update (no right). */
  updated: number;
  skipped: number;
  /** The app was offline: the rename waits and is shown already (6.4). */
  queued?: boolean;
}

export interface VersionInfo {
  rev: number;
  updatedAt: string;
}

export interface TrashItem {
  path: string;
  deletedAt: string;
  lastRev: number;
}

export interface VaultSource {
  readonly vault: VaultInfo;
  readonly canMove: boolean;
  readonly canPurge: boolean;
  /** Notes open live (Yjs over WebSocket in the browser, HTTP rounds in the app). */
  readonly live: boolean;
  changes(since: number): Promise<{ rev: number; changes: Change[] }>;
  /** Calls back whenever the server reports a change; returns the unsubscribe function. */
  subscribe(onChange: () => void): () => void;
  save(path: string, content: string, baseRev: number | null): Promise<SaveResult>;
  remove(note: NoteRec): Promise<boolean>;
  move(note: NoteRec, to: string): Promise<MoveResult | 'conflict'>;
  /** 8.2: renames or moves a whole folder in one call (online only); the folder's rules go with it. */
  moveFolder(from: string, to: string): Promise<{ moved: number; hidden: number; failed: string[] } | 'conflict'>;
  versions(note: NoteRec): Promise<VersionInfo[]>;
  version(note: NoteRec, rev: number): Promise<string | null>;
  restore(path: string, rev: number): Promise<void>;
  trash(): Promise<TrashItem[]>;
  purge(path: string): Promise<void>;
  files(): Promise<FileInfo[]>;
  fileUrl(hash: string): string;
  /** `folder`: where the note it is attached to lies; reading the file later needs the right on that folder (6.2). */
  upload(file: File, folder?: string): Promise<FileInfo>;
  exportUrl(): string | null;
  /**
   * Saves a text the server would not take as a conflict copy (next to `path`, else in the personal vault under
   * `Gerettet/`), see workspace/offline.ts. Null when that is not possible now.
   */
  keepCopy(path: string, content: string): Promise<Kept | null>;
  /**
   * Creates a note only when there is none (6.6: daily notes): the server makes one note even when two devices ask at
   * the same moment, and answers the one there is. Null: the path is taken by something the person cannot see.
   */
  ensure(path: string, content: string): Promise<{ created: boolean; note: NoteRec; queued?: boolean } | null>;
}

interface V3Note {
  id: string;
  path: string;
  content: string;
  rev: number;
  updatedAt: string;
  createdAt?: string;
  deleted?: boolean;
  write?: boolean;
}

const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function putFile(url: string, file: File, folder = ''): Promise<FileInfo> {
  const bytes = await file.arrayBuffer();
  const hash = hex(await crypto.subtle.digest('SHA-256', bytes));
  const res = await fetch(`${url}/${hash}${folder ? `?folder=${encodeURIComponent(folder)}` : ''}`, { method: 'PUT', credentials: 'same-origin', headers: { 'x-file-name': encodeURIComponent(file.name || 'Datei') }, body: bytes });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, typeof data.error === 'string' ? data.error : 'error', data);
  return data.file as FileInfo;
}

/**
 * 7.5: the vault's event stream also says when its chat or its presence changed (named events, no content). The chat
 * listens here instead of opening a connection of its own.
 */
export type VaultSignal = 'chat' | 'presence';
const signalListeners = new Map<string, Set<(s: VaultSignal) => void>>();

export function onVaultSignal(vaultId: string, fn: (s: VaultSignal) => void): () => void {
  const set = signalListeners.get(vaultId) ?? new Set<(s: VaultSignal) => void>();
  set.add(fn);
  signalListeners.set(vaultId, set);
  return () => {
    set.delete(fn);
    if (set.size === 0) signalListeners.delete(vaultId);
  };
}

/** 8.2.4: the person's own Vorgänge changed (any open vault stream says so, without content). */
const vorgaengeListeners = new Set<() => void>();
export function onVorgaengeSignal(fn: () => void): () => void {
  vorgaengeListeners.add(fn);
  return () => vorgaengeListeners.delete(fn);
}
/** 8.2.5: every open vault stream brings the same signal; the listeners hear it once (within 300 ms). */
let vorgaengeSoon: ReturnType<typeof setTimeout> | null = null;
function vorgaengeChanged(): void {
  if (vorgaengeSoon) return;
  vorgaengeSoon = setTimeout(() => {
    vorgaengeSoon = null;
    for (const fn of vorgaengeListeners) fn();
  }, 300);
}

function events(url: string, onChange: () => void, vaultId?: string): () => void {
  if (typeof EventSource === 'undefined') return () => undefined;
  const es = new EventSource(url);
  es.onmessage = () => onChange();
  es.addEventListener('vorgaenge', vorgaengeChanged);
  if (vaultId) {
    for (const kind of ['chat', 'presence'] as const) es.addEventListener(kind, () => { for (const fn of signalListeners.get(vaultId) ?? []) fn(kind); });
    // After a reconnect (the stream ended: network, lost vault) the chat asks again.
    es.onopen = () => { for (const fn of signalListeners.get(vaultId) ?? []) fn('presence'); };
  }
  return () => es.close();
}

export class V3Source implements VaultSource {
  readonly canMove = true;
  readonly live = true;
  readonly canPurge = true;
  private readonly base: string;
  /** The person's own vault: where a copy goes when this vault does not take it. */
  personal: VaultInfo | null = null;
  constructor(readonly vault: VaultInfo) {
    this.base = `/v3/vaults/${vault.id}`;
  }

  private readonly notices: string[] = [];
  private notify: ((text: string) => void) | null = null;

  /** Messages about an offline queue (conflicts, copies) go here; earlier ones are handed over at once. */
  onNotice(f: ((text: string) => void) | null): void {
    this.notify = f;
    if (f) for (const t of this.notices.splice(0)) f(t);
  }

  protected say(text: string): void {
    if (this.notify) this.notify(text);
    else this.notices.push(text);
  }

  keepCopy(path: string, content: string): Promise<Kept | null> {
    return keepCopy(this.vault, this.personal, path, content);
  }

  protected rec(n: V3Note): NoteRec {
    return { id: n.id, path: n.path, content: n.content, rev: n.rev, updatedAt: n.updatedAt, ...(n.createdAt ? { createdAt: n.createdAt } : {}), write: n.write ?? (this.vault.access === 'write' || this.vault.access === 'admin') };
  }

  async changes(since: number): Promise<{ rev: number; changes: Change[] }> {
    const r = await api<{ rev: number; changes: V3Note[] }>('GET', `${this.base}/changes?since=${since}`);
    return { rev: r.rev, changes: r.changes.map((c) => (c.deleted ? { id: c.id, path: c.path, rev: c.rev, deleted: true as const } : this.rec(c))) };
  }

  subscribe(onChange: () => void): () => void {
    return events(`${this.base}/events`, onChange, this.vault.id);
  }

  async save(path: string, content: string, baseRev: number | null): Promise<SaveResult> {
    try {
      const r = await api<{ note: { rev: number }; merged: boolean }>('PUT', `${this.base}/notes`, { path, content, baseRev });
      return { ok: true, rev: r.note.rev, merged: r.merged };
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        const cur = e.body.current as V3Note | null | undefined;
        return { ok: false, current: cur ? this.rec(cur) : null };
      }
      throw e;
    }
  }

  async ensure(path: string, content: string): Promise<{ created: boolean; note: NoteRec; queued?: boolean } | null> {
    try {
      const r = await api<{ created: boolean; note: V3Note }>('POST', `${this.base}/notes/ensure`, { path, content });
      return { created: r.created, note: this.rec(r.note) };
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return null;
      throw e;
    }
  }

  async remove(note: NoteRec): Promise<boolean> {
    try {
      await api('DELETE', `${this.base}/notes/${note.id ?? ''}?baseRev=${note.rev}`);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return false;
      throw e;
    }
  }

  async move(note: NoteRec, to: string): Promise<MoveResult | 'conflict'> {
    try {
      const r = await api<{ note: { path: string; rev: number }; updated: unknown[]; skipped: unknown[] }>('POST', `${this.base}/notes/${note.id ?? ''}/move`, { to, baseRev: note.rev });
      return { path: r.note.path, rev: r.note.rev, updated: Array.isArray(r.updated) ? r.updated.length : Number(r.updated) || 0, skipped: Array.isArray(r.skipped) ? r.skipped.length : Number(r.skipped) || 0 };
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return 'conflict';
      throw e;
    }
  }

  async moveFolder(from: string, to: string): Promise<{ moved: number; hidden: number; failed: string[] } | 'conflict'> {
    try {
      return await api<{ moved: number; hidden: number; failed: string[] }>('POST', `${this.base}/folders/move`, { from, to });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return 'conflict';
      throw e;
    }
  }

  async versions(note: NoteRec): Promise<VersionInfo[]> {
    return (await api<{ versions: VersionInfo[] }>('GET', `${this.base}/notes/${note.id ?? ''}/versions`)).versions;
  }

  async version(note: NoteRec, rev: number): Promise<string | null> {
    try {
      return (await api<{ content: string }>('GET', `${this.base}/versions?path=${encodeURIComponent(note.path)}&rev=${rev}`)).content;
    } catch {
      return null;
    }
  }

  async restore(path: string, rev: number): Promise<void> {
    await api('POST', `${this.base}/restore`, { path, rev });
  }

  async trash(): Promise<TrashItem[]> {
    return (await api<{ trash: TrashItem[] }>('GET', `${this.base}/trash`)).trash;
  }

  async purge(path: string): Promise<void> {
    await api('DELETE', `${this.base}/trash?path=${encodeURIComponent(path)}`);
  }

  async files(): Promise<FileInfo[]> {
    return (await api<{ files: FileInfo[] }>('GET', `${this.base}/files`)).files;
  }

  fileUrl(hash: string): string {
    return `${this.base}/files/${hash}`;
  }

  upload(file: File, folder = ''): Promise<FileInfo> {
    return putFile(`${this.base}/files`, file, folder);
  }

  exportUrl(): string | null {
    return `${this.base}/export`;
  }
}

/** How long the app waits before it writes the offline copy of a vault after a change. */
const SAVE_COPY_MS = 2000;
/** Pause of the change feed in the app (no event stream there; an open note brings changes with every round). */
const POLL_FEED_MS = 15_000;
/** Suffixes tried when the new name of a rename made offline is taken meanwhile. */
const RENAME_TRIES = [2, 3, 4, 5];

const withSuffix = (path: string, n: number): string => `${path.replace(/\.md$/, '')} (${n}).md`;
const same = (a: NoteRec, b: NoteRec): boolean => a.id === b.id && a.rev === b.rev && a.content === b.content && a.write === b.write;

/**
 * The open vault in the Android app (6.3): REST v3 through the native side, plus an offline copy of all notes of the
 * vault (`vault:<id>` in the app's encrypted store, never browser storage). Without a connection the copy answers the
 * change feed, so the notes can be read, searched and (once opened with a connection) edited live offline. Changes the
 * background sync fetched while the app was closed wait in `chg:<id>` and are taken over at the start.
 *
 * Since 6.4 notes can also be created, renamed and deleted offline: the step waits in `ops:<id>` (workspace/offline.ts)
 * and is shown at once (a new note has no id until the server made it, and is edited without Yjs, its text kept in
 * the queue). With the next successful round the steps go to the server in order; rights are checked there, and every
 * conflict is told with `say`, never silently lost. The change feed the workspace gets is the copy with the queue on
 * top: each call answers what differs from what it told before.
 */
export class NativeSource extends V3Source {
  private readonly copy = new Map<string, NoteRec>();
  private copyRev = 0;
  private loaded: Promise<void> | null = null;
  private saveTimer: number | null = null;
  private ops: Op[] = [];
  /** What the workspace was told (path to note), the base of the next answer of `changes`. */
  private shown = new Map<string, NoteRec>();
  private flushing: Promise<void> | null = null;
  /** Revisions of notes created from the queue in this run (a save based on the queued text uses it). */
  private readonly created = new Map<string, number>();

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      const id = this.vault.id;
      try {
        const raw = await nativeStore.get(`vault:${id}`);
        if (raw) {
          const o = JSON.parse(raw) as { rev?: unknown; notes?: unknown };
          if (typeof o.rev === 'number' && Array.isArray(o.notes)) {
            this.copyRev = o.rev;
            for (const n of o.notes as NoteRec[]) if (n && typeof n.path === 'string' && typeof n.content === 'string') this.copy.set(n.path, n);
          }
        }
        const inbox = await nativeStore.list(`chg:${id}`);
        for (const entry of inbox) {
          const r = JSON.parse(entry) as { rev?: unknown; changes?: unknown };
          if (typeof r.rev === 'number' && Array.isArray(r.changes)) this.take({ rev: r.rev, changes: (r.changes as V3Note[]).map((c) => (c.deleted ? { id: c.id, path: c.path, rev: c.rev, deleted: true as const } : this.rec(c))) });
        }
        if (inbox.length > 0) {
          await nativeStore.clear(`chg:${id}`);
          this.saveSoon();
        }
      } catch {
        /* a damaged copy: the next refresh with a connection writes a new one */
      }
      // A step that failed is tried once more with every start of the app.
      this.ops = (await readOps(id).catch(() => [])).map((o) => ({ ...o, failed: false }));
    })();
    return this.loaded;
  }

  private take(r: { rev: number; changes: Change[] }): void {
    for (const c of r.changes) {
      if ('deleted' in c) {
        const had = this.copy.get(c.path);
        if (!had || had.rev <= c.rev) this.copy.delete(c.path);
      } else this.copy.set(c.path, c);
    }
    this.copyRev = Math.max(this.copyRev, r.rev);
  }

  private saveSoon(): void {
    if (this.saveTimer !== null) return;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void nativeStore.put(`vault:${this.vault.id}`, JSON.stringify({ rev: this.copyRev, notes: [...this.copy.values()] })).then(() => native.track(this.vault.id, this.copyRev));
    }, SAVE_COPY_MS);
  }

  private persist(): Promise<void> {
    return writeOps(this.vault.id, this.ops);
  }

  /** The copy with the queue on top: new notes appear, renamed ones move, deleted ones disappear. */
  private view(): Map<string, NoteRec> {
    const m = new Map(this.copy);
    const byId = (id: string): NoteRec | undefined => [...m.values()].find((n) => n.id === id);
    for (const op of this.ops) {
      if (op.kind === 'create') m.set(op.path, { id: null, path: op.path, content: op.content, rev: 0, updatedAt: op.at, write: true });
      else {
        const n = byId(op.id);
        if (!n) continue;
        if (op.kind === 'update') {
          m.set(n.path, { ...n, content: op.content });
          continue;
        }
        m.delete(n.path);
        if (op.kind === 'move') m.set(op.to, { ...n, path: op.to });
      }
    }
    return m;
  }

  /** What differs from what the workspace was told (all of it for a first call). */
  private diff(full: boolean): Change[] {
    const next = this.view();
    const out: Change[] = [];
    for (const [p, n] of next) {
      const o = this.shown.get(p);
      if (full || !o || !same(o, n)) out.push(n);
    }
    for (const [p, o] of this.shown) if (!next.has(p)) out.push({ id: o.id, path: p, rev: Number.MAX_SAFE_INTEGER, deleted: true });
    this.shown = next;
    return out;
  }

  override async changes(since: number): Promise<{ rev: number; changes: Change[] }> {
    await this.load();
    // Steps made offline go first (in order); still offline, they wait.
    if (this.ops.some((o) => !o.failed)) await this.flush();
    let rev = since < this.copyRev || since === 0 ? this.copyRev : since;
    try {
      const r = await super.changes(since);
      if (since === 0) {
        // A full list: the copy is built anew, and documents of notes the person no longer sees leave the phone (the
        // native side keeps those with unsent changes, see offline.ts).
        this.copy.clear();
        void native.prune(this.vault.id, r.changes.flatMap((c) => ('deleted' in c || !c.id ? [] : [c.id]))).catch(() => undefined);
      }
      this.take(r);
      if (r.changes.length > 0 || since === 0) this.saveSoon();
      rev = r.rev;
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 599) throw e;
      // Offline: the copy (with the queue) stands in for the server.
    }
    return { rev, changes: this.diff(since === 0) };
  }

  /** Applies the queue in order; one run at a time. */
  flush(): Promise<void> {
    this.flushing ??= this.applyAll().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async applyAll(): Promise<void> {
    for (;;) {
      const op = this.ops.find((o) => !o.failed);
      if (!op) return;
      const r = await this.apply(op).catch((): 'stop' => 'stop');
      if (r === 'kept') {
        // The step was replaced in the queue (a create whose follow-up text waits): store it and go on (a waiting update stops the run itself).
        await this.persist().catch(() => undefined);
        continue;
      }
      if (r === 'stop') return;
      if (r === 'failed') op.failed = true;
      else this.ops.splice(this.ops.indexOf(op), 1);
      await this.persist().catch(() => undefined);
    }
  }

  /**
   * One step: 'done' (gone from the queue), 'failed' (kept, marked, told), 'stop' (offline, licence: later) or 'kept'
   * (replaced in the queue by what is still to do).
   */
  private async apply(op: Op): Promise<'done' | 'failed' | 'stop' | 'kept'> {
    const v = this.vault;
    const name = (p: string): string => `„${noteName(p)}“`;
    const later = (status: number): boolean => status === 599 || status === 402 || status === 429 || status >= 500;
    if (op.kind === 'create') {
      const sent = op.content;
      const r = await putNew(v.id, op.path, sent);
      if (r.ok) {
        this.created.set(r.path, r.rev);
        this.copy.set(r.path, { id: r.id, path: r.path, content: sent, rev: r.rev, updatedAt: new Date().toISOString(), write: true });
        // Typed on while it was on its way: that goes as a normal save on top. Until it is on the server it stays in
        // the queue as an update (review 6.4b, R64B-7: it was dropped silently when that save failed).
        if (op.content !== sent) {
          const update: Op = { kind: 'update', id: r.id, path: r.path, content: op.content, baseRev: r.rev };
          const i = this.ops.indexOf(op);
          if (i >= 0) this.ops[i] = update;
          const u = await this.apply(update);
          if (u === 'stop' || u === 'kept') return 'kept';
          if (u === 'failed') {
            update.failed = true;
            return 'kept';
          }
          this.ops = this.ops.filter((o) => o !== update);
          return 'kept';
        }
        return 'done';
      }
      if (r.copy) {
        this.say(t('{a} gab es auf dem Server schon. Deine offline angelegte Fassung ist als {b} gesichert.', { a: name(op.path), b: name(r.copy) }));
        return 'done';
      }
      if (later(r.status)) return 'stop';
      if (r.status === 403 || r.status === 404) {
        const at = await rescue(v, this.personal, op.path, op.content);
        if (at) {
          this.say(t('In „{v}“ darfst du keine Notiz mehr anlegen. Deine offline angelegte Notiz {a} ist als {b} gesichert.', { v: v.name, a: name(op.path), b: keptName(at, v) }));
          return 'done';
        }
      }
      this.say(t('Die offline angelegte Notiz {a} ließ sich nicht auf den Server bringen. Sie bleibt auf diesem Gerät; beim nächsten Start wird es erneut versucht.', { a: name(op.path) }));
      return 'failed';
    }
    if (op.kind === 'update') {
      const path = [...this.copy.values()].find((n) => n.id === op.id)?.path ?? op.path;
      try {
        const r = await super.save(path, op.content, op.baseRev);
        if (r.ok) {
          const had = this.copy.get(path);
          if (had) this.copy.set(path, { ...had, content: op.content, rev: r.rev });
          return 'done';
        }
      } catch (e) {
        if (!(e instanceof ApiError) || later(e.status)) return 'stop';
      }
      // Changed meanwhile beyond a merge, or no right any more: the text as a copy (next to it or in the own vault).
      const at = await keepCopy(v, this.personal, path, op.content);
      if (at) {
        this.say(t('Dein offline geschriebener Text in {a} ließ sich nicht übernehmen. Er ist als {b} gesichert.', { a: name(path), b: keptName(at, v) }));
        return 'done';
      }
      this.say(t('Dein offline geschriebener Text in {a} ließ sich nicht auf den Server bringen. Er bleibt auf diesem Gerät.', { a: name(path) }));
      return 'failed';
    }
    if (op.kind === 'move') {
      const base = `/v3/vaults/${v.id}/notes/${op.id}/move`;
      for (const to of [op.to, ...RENAME_TRIES.map((n) => withSuffix(op.to, n))]) {
        try {
          const r = await api<{ note: V3Note }>('POST', base, { to });
          const had = [...this.copy.values()].find((n) => n.id === op.id);
          if (had) {
            this.copy.delete(had.path);
            this.copy.set(r.note.path, { ...had, path: r.note.path, rev: r.note.rev });
          }
          if (to !== op.to) this.say(t('{a} gab es schon. Die offline umbenannte Notiz heißt jetzt {b}.', { a: name(op.to), b: name(to) }));
          return 'done';
        } catch (e) {
          if (!(e instanceof ApiError) || later(e.status)) return 'stop';
          if (e.status === 409) continue;
          this.say(t('{a} ließ sich nicht umbenennen (keine Berechtigung oder nicht mehr vorhanden). Ihr Inhalt ist unverändert.', { a: name(op.from) }));
          return 'done';
        }
      }
      this.say(t('{a} ließ sich nicht in {b} umbenennen: Den Namen gibt es schon. Die Notiz behält ihren Namen.', { a: name(op.from), b: name(op.to) }));
      return 'done';
    }
    try {
      await native.forgetNote(v.id, op.id).catch(() => undefined);
      await api('DELETE', `/v3/vaults/${v.id}/notes/${op.id}?baseRev=${op.baseRev}`);
      const had = [...this.copy.values()].find((n) => n.id === op.id);
      if (had) this.copy.delete(had.path);
      return 'done';
    } catch (e) {
      if (!(e instanceof ApiError) || later(e.status)) return 'stop';
      if (e.status === 409) this.say(t('{a} wurde nicht gelöscht: Sie wurde inzwischen auf dem Server geändert.', { a: name(op.path) }));
      else if (e.status !== 404) this.say(t('{a} wurde nicht gelöscht: keine Berechtigung.', { a: name(op.path) }));
      return 'done';
    }
  }

  private pendingCreate(path: string): Extract<Op, { kind: 'create' }> | undefined {
    return this.ops.find((o): o is Extract<Op, { kind: 'create' }> => o.kind === 'create' && o.path === path);
  }

  override async save(path: string, content: string, baseRev: number | null): Promise<SaveResult> {
    await this.load();
    const pending = this.pendingCreate(path);
    if (pending) {
      pending.content = content;
      await this.persist();
      return { ok: true, rev: 0, merged: false, queued: true };
    }
    const shownId = this.view().get(path)?.id;
    const waiting = this.ops.find((o): o is Extract<Op, { kind: 'update' }> => o.kind === 'update' && o.id === shownId);
    if (waiting) {
      waiting.content = content;
      waiting.failed = false;
      await this.persist();
      // The text still builds on the waiting step's base (0 would make a save right after reconnecting a conflict).
      return { ok: true, rev: waiting.baseRev, merged: false, queued: true };
    }
    // The text was based on the queued create: its base is the revision the server gave it.
    const base = baseRev === 0 && this.created.has(path) ? (this.created.get(path) ?? null) : baseRev;
    try {
      return await super.save(path, content, base);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 599) throw e;
      // 9.1.0 (phone test 08.12.): a known note changed offline waits in the queue too (it went to an endless "not
      // saved, trying again"). The update goes with the next connection on its base; a conflict there keeps a copy.
      const known = this.view().get(path);
      if (known?.id && base !== null) {
        this.ops.push({ kind: 'update', id: known.id, path, content, baseRev: base });
        await this.persist();
        // The base stays the revision the text builds on (0 would make the next online save look like a conflict).
        return { ok: true, rev: base, merged: false, queued: true };
      }
      if (baseRev !== null || known) throw e;
      // A new note offline: queued, shown at once.
      this.ops.push({ kind: 'create', path, content, at: new Date().toISOString() });
      await this.persist();
      return { ok: true, rev: 0, merged: false, queued: true };
    }
  }

  override async move(note: NoteRec, to: string): Promise<MoveResult | 'conflict'> {
    await this.load();
    const queued: MoveResult = { path: to, rev: note.rev, updated: 0, skipped: 0, queued: true };
    const pending = note.id === null ? this.pendingCreate(note.path) : undefined;
    if (pending) {
      if (this.view().has(to)) return 'conflict';
      pending.path = to;
      await this.persist();
      return queued;
    }
    try {
      const r = await super.move(note, to);
      if (r !== 'conflict' && this.ops.some((o) => o.kind === 'move' && o.id === note.id)) {
        // Also from the stored queue, or a restart applies the old rename again (review 6.4b, R64B-8).
        this.ops = this.ops.filter((o) => !(o.kind === 'move' && o.id === note.id));
        await this.persist();
      }
      return r;
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 599 || !note.id) throw e;
      const id = note.id;
      const m = this.ops.find((o): o is Extract<Op, { kind: 'move' }> => o.kind === 'move' && o.id === id);
      if (m) m.to = to;
      else this.ops.push({ kind: 'move', id, from: note.path, to });
      // Renamed back to where it is on the server: nothing to do.
      this.ops = this.ops.filter((o) => !(o.kind === 'move' && o.from === o.to));
      await this.persist();
      return queued;
    }
  }

  override async remove(note: NoteRec): Promise<boolean> {
    await this.load();
    if (note.id === null) {
      const pending = this.pendingCreate(note.path);
      if (pending) {
        this.ops.splice(this.ops.indexOf(pending), 1);
        await this.persist();
        return true;
      }
    }
    try {
      const ok = await super.remove(note);
      if (ok && this.ops.some((o) => 'id' in o && o.id === note.id)) {
        this.ops = this.ops.filter((o) => !('id' in o && o.id === note.id));
        await this.persist();
      }
      return ok;
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 599 || !note.id) throw e;
      const id = note.id;
      // The person deleted it: its unsent changes and its document go now; the delete waits with the revision of the
      // copy (the server refuses it when the note changed meanwhile).
      deletedNotes.add(`${this.vault.id}:${id}`);
      await native.forgetNote(this.vault.id, id).catch(() => undefined);
      const base = [...this.copy.values()].find((n) => n.id === id)?.rev ?? note.rev;
      const from = this.ops.find((o): o is Extract<Op, { kind: 'move' }> => o.kind === 'move' && o.id === id)?.from ?? note.path;
      this.ops = this.ops.filter((o) => !('id' in o && o.id === id));
      this.ops.push({ kind: 'delete', id, path: from, baseRev: base });
      await this.persist();
      return true;
    }
  }

  /**
   * Offline the creation waits in the queue like any new note (6.4); when another device made the note meanwhile, the
   * queue keeps this text as a conflict copy next to it (nothing is lost, see offline.ts).
   */
  override async ensure(path: string, content: string): Promise<{ created: boolean; note: NoteRec; queued?: boolean } | null> {
    await this.load();
    const had = this.view().get(path);
    if (had) return { created: false, note: had };
    try {
      return await super.ensure(path, content);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 599) throw e;
      const r = await this.save(path, content, null);
      if (!r.ok) return null;
      return { created: true, queued: true, note: { id: null, path, content, rev: 0, updatedAt: new Date().toISOString(), write: true } };
    }
  }

  /** Steps made offline that the server does not have yet. */
  async queued(): Promise<number> {
    await this.load();
    return this.ops.length;
  }

  override subscribe(onChange: () => void): () => void {
    const t = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') onChange();
    }, POLL_FEED_MS);
    const off = onNativeEvent((e) => {
      if (e === 'changed' || e === 'resumed') onChange();
    });
    window.addEventListener('online', onChange);
    return () => {
      window.clearInterval(t);
      off();
      window.removeEventListener('online', onChange);
    };
  }

  override upload(): Promise<FileInfo> {
    return Promise.reject(new ApiError(501, 'not_in_app', {}));
  }

  override exportUrl(): null {
    return null;
  }
}

/** 9.1.0: a new note made in the browser without a connection. Kept in the page's memory only, never in browser storage. */
interface Unsent {
  path: string;
  content: string;
  /** The server made the note; text typed meanwhile still waits as a save on this revision. */
  made?: { rev: number };
  /** The server refused it for good; it stays shown and keeps the page from closing silently. */
  failed?: boolean;
}

/** Per vault (memory only): survives a new source object of the same vault, never the page. */
const unsentByVault = new Map<string, Unsent[]>();
const unsentListeners = new Set<() => void>();

/** New notes made in this page that the server does not have yet (all vaults). */
export function unsentCount(): number {
  let n = 0;
  for (const l of unsentByVault.values()) n += l.length;
  return n;
}

export function onUnsent(fn: () => void): () => void {
  unsentListeners.add(fn);
  return () => unsentListeners.delete(fn);
}

/** While something is unsent, the browser asks before the page is closed or reloaded (the text would be lost). */
const warnUnload = (e: BeforeUnloadEvent): void => {
  e.preventDefault();
  e.returnValue = '';
};
let warning = false;
function unsentChanged(): void {
  const n = unsentCount();
  if (typeof window !== 'undefined' && n > 0 !== warning) {
    warning = n > 0;
    if (warning) window.addEventListener('beforeunload', warnUnload);
    else window.removeEventListener('beforeunload', warnUnload);
  }
  for (const fn of unsentListeners) fn();
}

/** No answer at all: the browser is offline or the server cannot be reached (fetch rejects with a TypeError). */
const unreachable = (e: unknown): boolean => e instanceof TypeError || (e instanceof ApiError && e.status === 599);
/** Answers that mean "try again later" rather than "no". */
const later = (status: number): boolean => status === 0 || status === 599 || status === 402 || status === 429 || status >= 500;
/** How often the page tries again while something is unsent (besides the browser's "online" event). */
const RETRY_MS = 10_000;

/**
 * The open vault in the browser (9.1.0): REST v3 like `V3Source`, plus new notes made without a connection. They wait
 * in the page's memory (the backend duty: no note text in localStorage, IndexedDB or cookies) with a warning not to
 * close the page, and go to the server with the next successful round, by the same rules as the app's queue
 * (NativeSource): a name taken meanwhile gives a conflict copy next to it, never an overwrite; no right any more puts
 * the text in the person's own vault under `Gerettet/`. Existing notes are live (Yjs) and need no queue here.
 */
export class BrowserSource extends V3Source {
  /** Revisions of notes created from the queue in this run (a save based on the queued text uses it). */
  private readonly created = new Map<string, number>();
  /** Paths shown for queued notes that ended elsewhere (copy, rescue, removed): told as gone with the next round. */
  private gone: string[] = [];
  private flushing: Promise<void> | null = null;

  private get unsent(): Unsent[] {
    let l = unsentByVault.get(this.vault.id);
    if (!l) {
      l = [];
      unsentByVault.set(this.vault.id, l);
    }
    return l;
  }

  private find(path: string): Unsent | undefined {
    return this.unsent.find((u) => u.path === path);
  }

  private drop(u: Unsent, shownAt: string | null): void {
    const l = this.unsent;
    const i = l.indexOf(u);
    if (i >= 0) l.splice(i, 1);
    if (l.length === 0) unsentByVault.delete(this.vault.id);
    if (shownAt) this.gone.push(shownAt);
    unsentChanged();
  }

  /** New notes of this vault the server does not have yet. */
  pending(): number {
    return this.unsent.length;
  }

  override async save(path: string, content: string, baseRev: number | null): Promise<SaveResult> {
    const waiting = this.find(path);
    if (waiting) {
      waiting.content = content;
      waiting.failed = false;
      unsentChanged();
      return { ok: true, rev: waiting.made?.rev ?? 0, merged: false, queued: true };
    }
    // The text was based on the queued create: its base is the revision the server gave it.
    const base = baseRev === 0 && this.created.has(path) ? (this.created.get(path) ?? null) : baseRev;
    try {
      return await super.save(path, content, base);
    } catch (e) {
      if (baseRev !== null || !unreachable(e)) throw e;
      this.unsent.push({ path, content });
      unsentChanged();
      return { ok: true, rev: 0, merged: false, queued: true };
    }
  }

  override async ensure(path: string, content: string): Promise<{ created: boolean; note: NoteRec; queued?: boolean } | null> {
    const waiting = this.find(path);
    const note = (text: string): NoteRec => ({ id: null, path, content: text, rev: 0, updatedAt: new Date().toISOString(), write: true });
    if (waiting) return { created: false, note: note(waiting.content) };
    try {
      return await super.ensure(path, content);
    } catch (e) {
      if (!unreachable(e)) throw e;
      await this.save(path, content, null);
      return { created: true, queued: true, note: note(content) };
    }
  }

  override async remove(note: NoteRec): Promise<boolean> {
    const waiting = note.id === null ? this.find(note.path) : undefined;
    if (!waiting) return super.remove(note);
    this.drop(waiting, null);
    return true;
  }

  override async move(note: NoteRec, to: string): Promise<MoveResult | 'conflict'> {
    const waiting = note.id === null ? this.find(note.path) : undefined;
    if (!waiting) return super.move(note, to);
    if (this.find(to)) return 'conflict';
    waiting.path = to;
    unsentChanged();
    return { path: to, rev: 0, updated: 0, skipped: 0, queued: true };
  }

  override async changes(since: number): Promise<{ rev: number; changes: Change[] }> {
    if (this.unsent.some((u) => !u.failed)) await this.flush();
    const gone: Change[] = this.gone.splice(0).map((path) => ({ id: null, path, rev: 0, deleted: true }));
    try {
      const r = await super.changes(since);
      return { rev: r.rev, changes: [...gone, ...r.changes] };
    } catch (e) {
      // Still offline with notes waiting: the page keeps showing them (they are in the work area already).
      if (!unreachable(e) || (gone.length === 0 && this.unsent.length === 0)) throw e;
      return { rev: since, changes: gone };
    }
  }

  override subscribe(onChange: () => void): () => void {
    const off = super.subscribe(onChange);
    const retry = window.setInterval(() => {
      if (this.unsent.some((u) => !u.failed)) onChange();
    }, RETRY_MS);
    window.addEventListener('online', onChange);
    return () => {
      off();
      window.clearInterval(retry);
      window.removeEventListener('online', onChange);
    };
  }

  /** Sends the waiting notes in order; one run at a time. */
  flush(): Promise<void> {
    this.flushing ??= this.sendAll().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async sendAll(): Promise<void> {
    for (;;) {
      const u = this.unsent.find((x) => !x.failed);
      if (!u) return;
      if (!(await this.send(u))) return;
    }
  }

  /** One waiting note; false when the server cannot be reached (everything waits for the next round). */
  private async send(u: Unsent): Promise<boolean> {
    const v = this.vault;
    const name = (p: string): string => `„${noteName(p)}“`;
    if (!u.made) {
      const sent = u.content;
      const r = await putNew(v.id, u.path, sent);
      if (r.ok) {
        this.created.set(r.path, r.rev);
        if (u.content === sent) this.drop(u, null);
        // Typed on while it was on its way: that goes as a normal save on top, with the next step.
        else u.made = { rev: r.rev };
        return true;
      }
      if (r.copy) {
        this.say(t('{a} gab es auf dem Server schon. Deine offline angelegte Fassung ist als {b} gesichert.', { a: name(u.path), b: name(r.copy) }));
        this.drop(u, u.path);
        return true;
      }
      if (later(r.status)) return false;
      if (r.status === 403 || r.status === 404) {
        const at = await rescue(v, this.personal, u.path, u.content);
        if (at) {
          this.say(t('In „{v}“ darfst du keine Notiz mehr anlegen. Deine offline angelegte Notiz {a} ist als {b} gesichert.', { v: v.name, a: name(u.path), b: keptName(at, v) }));
          this.drop(u, u.path);
          return true;
        }
      }
      u.failed = true;
      unsentChanged();
      this.say(t('Die offline angelegte Notiz {a} ließ sich nicht auf den Server bringen. Kopiere den Text, bevor du die Seite schließt.', { a: name(u.path) }));
      return true;
    }
    try {
      const r = await super.save(u.path, u.content, u.made.rev);
      if (r.ok) {
        this.created.set(u.path, r.rev);
        this.drop(u, null);
        return true;
      }
    } catch (e) {
      if (unreachable(e) || (e instanceof ApiError && later(e.status))) return false;
    }
    // Changed meanwhile beyond a merge, or no right any more: the text as a copy (next to it or in the own vault).
    const at = await keepCopy(v, this.personal, u.path, u.content);
    if (at) {
      this.say(t('Dein offline geschriebener Text in {a} ließ sich nicht übernehmen. Er ist als {b} gesichert.', { a: name(u.path), b: keptName(at, v) }));
      this.drop(u, null);
      return true;
    }
    u.failed = true;
    unsentChanged();
    this.say(t('Die offline angelegte Notiz {a} ließ sich nicht auf den Server bringen. Kopiere den Text, bevor du die Seite schließt.', { a: name(u.path) }));
    return true;
  }
}
