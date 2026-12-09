import { randomBytes } from 'node:crypto';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { CrdtSlot } from '../storage/crdt.js';
import type { NoteStore, StoredNote } from '../storage/notes.js';
import { cleanAwareness, type PresenceOwner, type Who } from './presence.js';
import { kindOf, textKind, type DocKind } from './kinds.js';
import { ROOT } from './updates.js';

/**
 * One open note (6.2): the live Yjs document of a note id, shared by every connection to it.
 *
 * The Markdown text in the note store stays the truth for index, search, Claude, export and versions. The room keeps
 * both in step:
 * - Edits from editors are written back as Markdown after a short pause (`flushMs`, at the latest `flushMaxMs`), without
 *   a new version; a version is kept when an editing burst starts after a pause of `versionPauseMs` (and at least every
 *   `versionMaxMs` while somebody keeps typing). So the version history is made of Yjs states at rest.
 * - Writers without an editor (REST v2/v3, MCP, import, restore, link updates) write the store as before. The room sees
 *   the commit and replays it as a Yjs change made on a fork of the document at the state that produced the text the
 *   writer saw (`base`). Yjs merges that with whatever was typed meanwhile, so nothing typed is lost and open editors
 *   show the change without reloading.
 * - Persistence: every change is collected and written as one encrypted log frame per batch (`batchMs`); after
 *   `compactAfter` frames, when the room closes and after a change of the vault key, the whole state replaces the log.
 *
 * The snapshot carries an epoch (16 random bytes). It changes only when the state had to be built anew from the text
 * (no state yet, or it was dropped with an old vault key). Clients compare it to tell "same document, merge" from
 * "different document, start over".
 */

export const MSG_SYNC = 0;
export const MSG_AWARENESS = 1;
/** Server to client only: JSON with epoch, role and the change number of the vault (catch-up after a reconnect). */
export const MSG_HELLO = 100;

export const CLOSE = {
  bad: 4400,
  session: 4401,
  forbidden: 4403,
  gone: 4404,
  rights: 4409,
  tooLarge: 4413,
  rate: 4429,
  busy: 4503,
} as const;

export interface RoomOptions {
  batchMs: number;
  compactAfter: number;
  flushMs: number;
  flushMaxMs: number;
  versionPauseMs: number;
  versionMaxMs: number;
  maxChars: number;
  maxUpdateBytes: number;
}

export interface RoomConn extends PresenceOwner {
  /** Yjs client ids this connection writes under (see Room.claim). */
  readonly writers: Set<number>;
  /** The cursor of its last presence message (only a change counts as activity). */
  lastCursor: string | null;
  readonly role: 'editor' | 'reader';
  readonly who: Who;
  send(msg: Uint8Array): void;
  close(code: number, reason: string): void;
  /** Rights checked again at every change (the sweep also does it a few times a second). */
  mayWrite(): boolean;
  /** Called on real activity (typing, moving the cursor): keeps a browser session alive. */
  active(): void;
  /** True when the person switched their presence off (6.3): their presence messages are not passed on. */
  hidden(): boolean;
  /** Most client ids this connection may write under (default `MAX_WRITER_IDS`). */
  readonly maxWriters?: number;
}

/** Limits against documents bloated by a malicious editor (review 6.2, F2). */
export const MAX_WRITER_IDS = 4;
const MAX_STRUCTS_PER_UPDATE = 20_000;
const NEW_IDS_PER_WINDOW = 20;
const NEW_IDS_WINDOW_MS = 10 * 60_000;

const LOAD = Symbol('load');
const EXTERNAL = Symbol('external');
/** Snapshot 6.2: magic, epoch, state. */
const MAGIC = Buffer.from('BSY1');
/** Snapshot 6.3: magic, epoch, the store revision the state was last in step with (u64), state (review 6.2, IND-3). */
const MAGIC2 = Buffer.from('BSY2');
/** Log frames 6.3: an update, or a marker "the store holds revision R of this text" written after each write-back. */
const FRAME_UPDATE = Buffer.from('BSU1');
const FRAME_REV = Buffer.from('BSR1');

/** Structs in a document (its size in Yjs items, deleted ones included). */
function structCount(doc: Y.Doc): number {
  let n = 0;
  for (const list of doc.store.clients.values()) n += list.length;
  return n;
}

export interface RoomStats {
  rejected: number;
  frames: number;
  compactions: number;
  flushes: number;
}

export class Room {
  readonly doc: Y.Doc;
  readonly awareness: awarenessProtocol.Awareness;
  readonly conns = new Set<RoomConn>();
  readonly stats: RoomStats = { rejected: 0, frames: 0, compactions: 0, flushes: 0 };
  epoch = '';
  /** Revision and text of the note in the store this room last wrote or took over, and the Yjs state that made it. */
  private lastRev = 0;
  private lastText = '';
  /** What the room would write for `lastText` without a change (6.8: a canvas file in another layout stays as it is). */
  private lastCanon = '';
  /** Text note or canvas (6.8), from the path when the room opened. */
  kind: DocKind = textKind;
  private base: Uint8Array = new Uint8Array();
  private pending: Uint8Array[] = [];
  private batchTimer: NodeJS.Timeout | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private dirtySince = 0;
  /** 9.1.1: when a failed save was last written to the log (at most once a minute per room). */
  private lastFailLogAt = 0;
  private lastEditAt = 0;
  private lastVersionAt = 0;
  private burstVersion = false;
  private queue: Promise<unknown> = Promise.resolve();
  private offCommit: (() => void) | null = null;
  private closing: Promise<void> | null = null;
  /** True once the note is gone (deleted, purged, vault removed): nothing is written any more. */
  private gone = false;
  /** Set when the document must be built anew from its text when the room closes (too many tombstones, IND-4). */
  private rebuild = false;
  /** Structs in the document, counted along (IND-4). */
  private structs = 0;
  /** Path of the note when last seen (a move may hide it from people: IND-9). */
  private lastPath = '';
  /** Per person: when they brought a new Yjs client id into this room (see `claim`). */
  private readonly newIds = new Map<string, number[]>();
  /** Yjs client id to the person who used it in this room (writing or presence), while the room is open. */
  private readonly idOwner = new Map<number, string>();
  /** Ids already counted against the window of new ids (see `countNew`). */
  private readonly counted = new Set<number>();

  private constructor(
    readonly vaultId: string,
    readonly noteId: string,
    private readonly store: NoteStore,
    private readonly slot: CrdtSlot,
    private readonly opts: RoomOptions,
    private readonly emit: () => void,
    private readonly onClosed: (r: Room) => void,
    private readonly moved: () => void,
  ) {
    this.doc = new Y.Doc({ gc: true });
    // The server's own changes (text written outside an editor) carry an id of their own per room instance.
    this.doc.clientID = randomBytes(4).readUInt32BE() >>> 1;
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalState(null);
  }

  /** `moved`: the note got another path (the caller checks the connections at once, IND-9). */
  /** The Markdown text of a text note (tests). */
  get text(): Y.Text {
    return this.doc.getText(ROOT);
  }

  static async open(vaultId: string, noteId: string, store: NoteStore, slot: CrdtSlot, opts: RoomOptions, emit: () => void, onClosed: (r: Room) => void, moved: () => void = () => undefined): Promise<Room> {
    const r = new Room(vaultId, noteId, store, slot, opts, emit, onClosed, moved);
    await r.load();
    return r;
  }

  get closed(): boolean {
    return this.closing !== null;
  }

  private async load(): Promise<void> {
    const note = this.store.getById(this.noteId);
    if (!note) throw new Error('note not found');
    this.kind = kindOf(note.path);
    const canon = this.kind.canon(note.content);
    // A `.canvas` file that is no JSON Canvas cannot be a live document (the page shows it without editing).
    if (canon === null) throw new Error('not a document of its kind');
    const saved = await this.slot.read(this.noteId).catch(() => ({ snapshot: null, updates: [] as Buffer[] }));
    let fresh = true;
    /** The store revision the saved state was last in step with (6.3), null when unknown. */
    let inStep: number | null = null;
    const snap = saved.snapshot;
    const v2 = snap !== null && snap.length >= 28 && snap.subarray(0, 4).equals(MAGIC2);
    if (snap && (v2 || (snap.length >= 20 && snap.subarray(0, 4).equals(MAGIC)))) {
      // Checked on a probe first, so a damaged state never half-fills the live document.
      const probe = new Y.Doc({ gc: true });
      try {
        if (v2) inStep = Number(snap.readBigUInt64BE(20));
        Y.applyUpdate(probe, snap.subarray(v2 ? 28 : 20));
        for (const f of saved.updates) {
          if (f.length === 12 && f.subarray(0, 4).equals(FRAME_REV)) inStep = Number(f.readBigUInt64BE(4));
          else Y.applyUpdate(probe, f.subarray(0, 4).equals(FRAME_UPDATE) ? f.subarray(4) : f);
        }
        if ([...probe.share.keys()].every((k) => this.kind.roots.includes(k)) && probe.store.pendingStructs === null && probe.store.pendingDs === null) {
          Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(probe), LOAD);
          this.epoch = snap.subarray(4, 20).toString('hex');
          fresh = false;
        }
      } catch {
        fresh = true;
      }
      probe.destroy();
    }
    // No usable state: a new document (new epoch) from the text.
    if (fresh) this.epoch = randomBytes(16).toString('hex');
    // The saved state is ahead of the store when the store did not move on since they were last in step (edits logged
    // but not yet written back before a crash, IND-3): it is kept and written back. Otherwise text written meanwhile
    // without an editor (or the whole text of a new state) goes in as one change.
    const live = this.kind.serialize(this.doc);
    const ahead = !fresh && inStep !== null && inStep === note.rev && live !== canon;
    const changed = !ahead && live !== canon;
    if (changed) this.kind.apply(this.doc, note.content, LOAD);
    this.lastRev = note.rev;
    this.lastText = note.content;
    this.lastCanon = canon;
    this.lastPath = note.path;
    this.base = Y.encodeStateAsUpdate(this.doc);
    this.structs = structCount(this.doc);
    if (fresh || changed || saved.updates.length > 0) await this.compactNow();
    this.doc.on('update', (update: Uint8Array, origin: unknown) => this.onUpdate(update, origin));
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      const changedIds = added.concat(updated, removed);
      const msg = frame(MSG_AWARENESS, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changedIds)));
      for (const c of this.conns) if (c !== origin) c.send(msg);
    });
    this.offCommit = this.store.onCommit((n) => {
      if (n.id !== this.noteId && n.of !== this.noteId) return;
      // A move can hide the note from people in the room: their connections are checked now, before anything else is
      // sent to them (IND-9).
      const live = this.store.getById(this.noteId);
      if (live && live.path !== this.lastPath) {
        this.lastPath = live.path;
        // Renamed to another kind (a note became a `.canvas` file or back, 6.8): the document no longer fits. Everybody
        // comes back (4409) to a room of the new kind; nothing of this one is written.
        if (kindOf(live.path) !== this.kind) {
          this.end(CLOSE.rights);
          return;
        }
        this.moved();
      }
      this.enqueue(() => this.onStoreCommit(n));
    });
    // A write that landed while the saved state was being read (IND-7), and the write-back of a state that was ahead.
    const now = this.store.getById(this.noteId);
    if (now && now.rev !== this.lastRev) this.enqueue(() => this.onStoreCommit(now));
    else if (ahead) this.enqueue(() => this.flush());
  }

  private onUpdate(update: Uint8Array, origin: unknown): void {
    if (origin === LOAD || this.gone) return;
    this.pending.push(update);
    this.batchTimer ??= setTimeout(() => {
      this.batchTimer = null;
      this.enqueue(() => this.persistBatch());
    }, this.opts.batchMs);
    const msg = frame(MSG_SYNC, (e) => syncProtocol.writeUpdate(e, update));
    for (const c of this.conns) if (c !== origin) c.send(msg);
    if (origin !== EXTERNAL) this.markDirty();
  }

  private markDirty(): void {
    // Never armed again once the room is closing or gone (IND-2).
    if (this.closing !== null || this.gone) return;
    const now = Date.now();
    if (this.dirtySince === 0) this.dirtySince = now;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    const wait = Math.max(0, Math.min(this.opts.flushMs, this.dirtySince + this.opts.flushMaxMs - now));
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.enqueue(() => this.flush());
    }, wait);
  }

  private enqueue<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch((e: unknown) => this.saveFailed(e));
    return run;
  }

  /**
   * 9.1.1 (code review): a failed step (store write, log write; e.g. disk full) was only shown with BSA_DEBUG and not
   * tried again until the next edit. Now the admin sees it in the log (error code only, never note content), and the
   * write-back is armed again; markDirty waits at least `flushMs` from here, so a broken disk is no busy loop.
   */
  private saveFailed(e: unknown): void {
    const now = Date.now();
    if (now - this.lastFailLogAt >= 60_000) {
      this.lastFailLogAt = now;
      const err = e as { code?: unknown; name?: unknown } | null;
      console.error(`collab room ${this.noteId}: saving failed (${String(err?.code ?? err?.name ?? 'error')}), trying again`);
    }
    if (process.env.BSA_DEBUG) console.error('collab room', e);
    this.dirtySince = now;
    this.markDirty();
  }

  private async persistBatch(): Promise<void> {
    if (this.gone || this.pending.length === 0) return;
    const batch = Y.mergeUpdates(this.pending);
    this.pending = [];
    let frames: number;
    try {
      frames = await this.slot.appendBatch(this.noteId, Buffer.concat([FRAME_UPDATE, batch]));
    } catch (e) {
      // 9.1.1: kept for the next try (a Yjs update applied twice changes nothing).
      this.pending.unshift(batch);
      throw e;
    }
    this.stats.frames = frames;
    if (frames >= this.opts.compactAfter) await this.compactNow();
  }

  private async compactNow(): Promise<void> {
    if (this.gone) return;
    this.pending = [];
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.batchTimer = null;
    const state = Y.encodeStateAsUpdate(this.doc);
    await this.slot.compact(this.noteId, Buffer.concat([MAGIC2, Buffer.from(this.epoch, 'hex'), revBytes(this.lastRev), state]));
    this.structs = structCount(this.doc);
    this.stats.frames = 0;
    this.stats.compactions++;
  }

  /** A new document from the text alone, with a new epoch (IND-4); only when the text is in the store. */
  private async compactFresh(): Promise<void> {
    if (this.gone || this.kind.serialize(this.doc) !== this.lastCanon) return this.compactNow();
    const d = new Y.Doc({ gc: true });
    this.kind.apply(d, this.lastText, null);
    this.epoch = randomBytes(16).toString('hex');
    await this.slot.compact(this.noteId, Buffer.concat([MAGIC2, Buffer.from(this.epoch, 'hex'), revBytes(this.lastRev), Y.encodeStateAsUpdate(d)]));
    d.destroy();
    this.stats.compactions++;
  }

  /** Does the delete set of this update remove an item the room still shows? */
  private deletesSomething(update: Uint8Array): boolean {
    const ds = Y.decodeUpdate(update).ds;
    for (const [client, ranges] of ds.clients) {
      for (const r of ranges) {
        for (let clock = r.clock; clock < r.clock + r.len; ) {
          let item: Y.Item | Y.GC;
          try {
            item = Y.getItem(this.doc.store, { client, clock }) as Y.Item | Y.GC;
          } catch {
            return true;
          }
          if (item instanceof Y.Item && !item.deleted) return true;
          clock = item.id.clock + item.length;
        }
      }
    }
    return false;
  }

  /** Writes the state in one piece (after a change of the vault key, and on demand in tests). */
  compact(): Promise<void> {
    return this.enqueue(() => this.compactNow());
  }

  /** Writes the live text into the note store (and waits for it). */
  flushNow(): Promise<void> {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    return this.enqueue(() => this.flush());
  }

  /** Waits until everything queued so far is done (tests). */
  idle(): Promise<void> {
    return this.enqueue(() => undefined);
  }

  private async flush(): Promise<void> {
    if (this.gone) return;
    for (let attempt = 0; attempt < 5; attempt++) {
      const note = this.store.getById(this.noteId);
      if (!note) return this.goneNow();
      if (note.rev !== this.lastRev) this.takeOver(note);
      const text = this.kind.serialize(this.doc);
      if (text === this.lastCanon) {
        this.dirtySince = 0;
        return;
      }
      // Never store a text that is no document of this kind (review 6.8, R68-3: a board must stay a board); the room
      // ends without writing and everybody reloads the stored text.
      if (this.kind.canon(text) === null) {
        this.end(CLOSE.bad);
        return;
      }
      const state = Y.encodeStateAsUpdate(this.doc);
      const now = Date.now();
      const version = this.burstVersion || now - this.lastVersionAt >= this.opts.versionMaxMs;
      const r = await this.store.put(note.path, text, this.lastRev, false, version);
      if (r.ok) {
        this.lastRev = r.note.rev;
        this.lastText = text;
        this.lastCanon = text;
        this.base = state;
        this.stats.flushes++;
        // The log says from now on that the store holds this text: first the changes it is made of, then the marker.
        await this.persistBatch();
        if (!this.gone) await this.slot.appendBatch(this.noteId, Buffer.concat([FRAME_REV, revBytes(this.lastRev)]));
        if (version) {
          this.burstVersion = false;
          this.lastVersionAt = now;
        }
        if (this.kind.serialize(this.doc) === text) this.dirtySince = 0;
        this.emit();
        return;
      }
      // Somebody wrote the store meanwhile: take that over first, then try again.
    }
    this.markDirty();
  }

  private async onStoreCommit(n: StoredNote): Promise<void> {
    if (this.gone) return;
    const live = this.store.getById(this.noteId);
    if (!live) {
      this.goneNow();
      return;
    }
    if (n.id !== this.noteId) return;
    // The log says at once that the state now holds this revision of the store: first the change, then the marker. A
    // crash before the next write-back keeps what was typed after the external write (review 6.3, R63-1).
    if (this.takeOver(live) && !this.gone) {
      await this.persistBatch();
      if (!this.gone) await this.slot.appendBatch(this.noteId, Buffer.concat([FRAME_REV, revBytes(this.lastRev)]));
    }
  }

  /**
   * A write of the store that did not come from this room: replayed as a Yjs change made at `base` (the state that
   * produced the text the writer changed), then merged into the live document.
   */
  /** True when the text changed the document. */
  private takeOver(note: StoredNote): boolean {
    if (note.rev === this.lastRev) return false;
    if (note.content === this.lastText) {
      this.lastRev = note.rev;
      return false;
    }
    const canon = this.kind.canon(note.content);
    if (note.content.length > this.opts.maxChars || canon === null) {
      // Larger than live editing allows (the store takes up to 5 MiB): the room ends instead of staying out of step
      // with the store. Editors are told (4413) and save over REST; nothing of the room is written (IND-2).
      // 6.8: also a `.canvas` file written as something that is no JSON Canvas (over REST): the page shows it as text.
      this.lastRev = note.rev;
      this.lastText = note.content;
      this.lastCanon = canon ?? note.content;
      this.end(CLOSE.tooLarge);
      return false;
    }
    const fork = new Y.Doc({ gc: true });
    fork.clientID = this.doc.clientID;
    Y.applyUpdate(fork, this.base);
    const out: Uint8Array[] = [];
    fork.on('update', (u: Uint8Array) => out.push(u));
    this.kind.apply(fork, note.content, null);
    if (out.length > 0) Y.applyUpdate(this.doc, Y.mergeUpdates(out), EXTERNAL);
    this.base = Y.encodeStateAsUpdate(fork);
    fork.destroy();
    this.lastRev = note.rev;
    this.lastText = note.content;
    this.lastCanon = canon;
    this.structs = structCount(this.doc);
    // Typed meanwhile: the merged text goes back to the store.
    if (this.kind.serialize(this.doc) !== this.lastCanon) this.markDirty();
    return out.length > 0;
  }

  private goneNow(): void {
    this.end(CLOSE.gone);
  }

  /** Closes every connection with `code` and the room without writing anything. */
  private end(code: number): void {
    this.gone = true;
    this.pending = [];
    for (const c of [...this.conns]) c.close(code, code === CLOSE.gone ? 'note gone' : 'refused');
    void this.close();
  }

  /**
   * Too many structs for the text (tombstones of deleted characters, IND-4): every connection is asked to come back
   * (4409) and the room closes; it writes the text, then a new document made from the text alone, with a new epoch.
   */
  private rebuildNow(except: RoomConn): void {
    if (this.rebuild) return;
    this.rebuild = true;
    for (const c of [...this.conns]) if (c !== except) c.close(CLOSE.rights, 'document rebuilt');
    void this.close();
  }

  /** Most structs a document may hold: four per allowed character, at most two million (IND-4). */
  private get maxStructs(): number {
    return Math.min(4 * this.opts.maxChars, 2_000_000);
  }

  /** The note or its vault is gone: close without writing anything (purge, vault removed). */
  drop(): void {
    this.goneNow();
  }

  join(conn: RoomConn, hello: Record<string, unknown>): void {
    this.conns.add(conn);
    conn.send(frame(MSG_HELLO, (e) => encoding.writeVarString(e, JSON.stringify({ ...hello, epoch: this.epoch, role: conn.role }))));
    conn.send(frame(MSG_SYNC, (e) => syncProtocol.writeSyncStep1(e, this.doc)));
    const states = [...this.awareness.getStates().keys()];
    if (states.length > 0) conn.send(frame(MSG_AWARENESS, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, states))));
  }

  leave(conn: RoomConn): void {
    if (!this.conns.delete(conn)) return;
    if (conn.ids.size > 0) awarenessProtocol.removeAwarenessStates(this.awareness, [...conn.ids], null);
  }

  /** Handles one binary message. Returns a close code when the connection must go. */
  handle(conn: RoomConn, data: Uint8Array): number | null {
    let dec: decoding.Decoder;
    let type: number;
    try {
      dec = decoding.createDecoder(data);
      type = decoding.readVarUint(dec);
    } catch {
      return CLOSE.bad;
    }
    if (type === MSG_SYNC) {
      let syncType: number;
      let update: Uint8Array | null = null;
      try {
        syncType = decoding.readVarUint(dec);
        if (syncType === syncProtocol.messageYjsSyncStep1) {
          const sv = decoding.readVarUint8Array(dec);
          if (decoding.hasContent(dec)) return CLOSE.bad;
          conn.send(frame(MSG_SYNC, (e) => syncProtocol.writeSyncStep2(e, this.doc, sv)));
          return null;
        }
        if (syncType !== syncProtocol.messageYjsSyncStep2 && syncType !== syncProtocol.messageYjsUpdate) return CLOSE.bad;
        update = decoding.readVarUint8Array(dec);
        if (decoding.hasContent(dec)) return CLOSE.bad;
      } catch {
        return CLOSE.bad;
      }
      if (update.length > this.opts.maxUpdateBytes) return CLOSE.tooLarge;
      const full = this.kind.check(update, this.doc);
      if (!full.ok) return CLOSE.bad;
      // Only what the room does not have yet counts: a client relays other people's changes in its sync answer after a
      // reconnect, and the delete set always comes along in full (IND-6; readers of notes with deletions).
      try {
        update = Y.diffUpdate(update, Y.encodeStateVector(this.doc));
      } catch {
        return CLOSE.bad;
      }
      const check = this.kind.check(update, this.doc);
      if (!check.ok) return CLOSE.bad;
      if (!check.content || (check.structs === 0 && !this.deletesSomething(update))) return null;
      // Rights per change: readers (and anybody whose right was taken away a moment ago) may not change the note.
      if (conn.role !== 'editor' || !conn.mayWrite() || this.gone) {
        this.stats.rejected++;
        return CLOSE.forbidden;
      }
      if (this.kind.size(this.doc) + check.inserted > this.opts.maxChars) return CLOSE.tooLarge;
      if (check.structs > MAX_STRUCTS_PER_UPDATE) return CLOSE.tooLarge;
      if (this.structs + check.structs > this.maxStructs) {
        this.rebuildNow(conn);
        return CLOSE.tooLarge;
      }
      for (const c of check.clients) {
        const refused = this.claim(conn, c);
        if (refused !== null) return refused;
      }
      conn.active();
      if (this.lastEditAt === 0 || Date.now() - this.lastEditAt >= this.opts.versionPauseMs) this.burstVersion = true;
      this.lastEditAt = Date.now();
      try {
        Y.applyUpdate(this.doc, update, conn);
      } catch {
        return CLOSE.bad;
      }
      this.structs += check.structs;
      this.kind.grew?.(this.doc, check.inserted, update.length);
      // Updates with gaps stay in memory as pending structs (risk R4): an honest client never sends them here.
      if (this.doc.store.pendingStructs !== null || this.doc.store.pendingDs !== null) {
        this.doc.store.pendingStructs = null;
        this.doc.store.pendingDs = null;
        return CLOSE.bad;
      }
      if (![...this.doc.share.keys()].every((k) => this.kind.roots.includes(k))) return CLOSE.bad;
      return null;
    }
    if (type === MSG_AWARENESS) {
      let raw: Uint8Array;
      try {
        raw = decoding.readVarUint8Array(dec);
      } catch {
        return CLOSE.bad;
      }
      const taken = (id: number): boolean => {
        for (const c of this.conns) if (c !== conn && c.ids.has(id)) return true;
        return id === this.doc.clientID;
      };
      const clean = cleanAwareness(raw, conn, taken, conn.who);
      if (clean === 'refuse') return CLOSE.bad;
      for (const id of clean.ids) {
        const owner = this.idOwner.get(id);
        if (owner !== undefined && owner !== conn.who.userId) return CLOSE.bad;
        // A presence id counts as new too: it can be written under afterwards (review 6.3, R63-2).
        const limited = this.countNew(conn.who.userId, id);
        if (limited !== null) return limited;
        conn.ids.add(id);
        this.idOwner.set(id, conn.who.userId);
      }
      // Only a moved cursor is activity: the page renews its presence every 15 s by itself, and that must not keep an
      // idle browser session alive (review 6.2, F4).
      if (clean.cursors !== conn.lastCursor) {
        if (conn.lastCursor !== null) conn.active();
        conn.lastCursor = clean.cursors;
      }
      // Presence switched off (6.3): the ids stay this person's, but nobody else learns name or cursor.
      if (conn.hidden()) return null;
      awarenessProtocol.applyAwarenessUpdate(this.awareness, clean.update, conn);
      return null;
    }
    return CLOSE.bad;
  }

  /**
   * May this connection bring changes of Yjs client `id` (review 6.2, F2/F3)? A connection writes under its own ids
   * only: at most `MAX_WRITER_IDS`, none of another person's live connection (a reconnect of the same person takes its
   * id over), never the server's, and per person at most `NEW_IDS_PER_WINDOW` new ids in `NEW_IDS_WINDOW_MS`. This keeps
   * a malicious editor from forging other people's changes and from bloating the document with fresh ids.
   */
  private claim(conn: RoomConn, id: number): number | null {
    if (conn.writers.has(id)) return null;
    if (id === this.doc.clientID) return CLOSE.bad;
    // An id somebody else used in this room (to write or as presence) stays theirs.
    const owner = this.idOwner.get(id);
    if (owner !== undefined && owner !== conn.who.userId) return CLOSE.bad;
    for (const o of this.conns) {
      if (o !== conn && o.ids.has(id) && o.who.userId !== conn.who.userId) return CLOSE.bad;
      if (o === conn || !o.writers.has(id)) continue;
      if (o.who.userId !== conn.who.userId) return CLOSE.bad;
      o.writers.delete(id);
    }
    if (conn.writers.size >= (conn.maxWriters ?? MAX_WRITER_IDS)) return CLOSE.bad;
    const limited = this.countNew(conn.who.userId, id);
    if (limited !== null) return limited;
    conn.writers.add(id);
    this.idOwner.set(id, conn.who.userId);
    return null;
  }

  /**
   * Counts an id the first time it becomes somebody's in this room, by writing or by presence (6.2 F2, 6.3 R63-2): per
   * person at most `NEW_IDS_PER_WINDOW` in `NEW_IDS_WINDOW_MS`. An id counted once (the app's HTTP rounds bring the same
   * id again and again) is not counted again.
   */
  private countNew(userId: string, id: number): number | null {
    if (this.counted.has(id)) return null;
    const now = Date.now();
    const used = (this.newIds.get(userId) ?? []).filter((t) => now - t < NEW_IDS_WINDOW_MS);
    if (used.length >= NEW_IDS_PER_WINDOW) return CLOSE.rate;
    used.push(now);
    this.newIds.set(userId, used);
    this.counted.add(id);
    return null;
  }

  /** Writes text and state, then frees the room. Without connections only. */
  close(): Promise<void> {
    this.closing ??= (async () => {
      if (this.flushTimer) clearTimeout(this.flushTimer);
      if (this.batchTimer) clearTimeout(this.batchTimer);
      this.flushTimer = null;
      this.batchTimer = null;
      await this.enqueue(async () => {
        if (!this.gone) {
          // 9.1.1: a failed last write-back is logged, and the state still goes into the log, so nothing typed is lost:
          // the next opening finds the log ahead of the store and writes it back.
          try {
            await this.flush();
          } catch (e) {
            this.saveFailed(e);
          }
          // Many tombstones for little text (IND-4): the document starts over from its text, with a new epoch.
          if (this.rebuild || this.structs > 16 * Math.max(this.kind.size(this.doc), 4096)) await this.compactFresh();
          else await this.compactNow();
        }
      }).catch(() => undefined);
      this.offCommit?.();
      this.awareness.destroy();
      this.doc.destroy();
      this.onClosed(this);
    })();
    return this.closing;
  }
}

function revBytes(rev: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(rev));
  return b;
}

export function frame(type: number, write: (e: encoding.Encoder) => void): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, type);
  write(e);
  return encoding.toUint8Array(e);
}
