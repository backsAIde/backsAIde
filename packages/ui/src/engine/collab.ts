import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';

/**
 * Real-time collaboration in the page (6.2): one Yjs document per open note, connected to the server's room of the note
 * with the y-websocket messages (sync and awareness, plus the server's hello). Reconnects with back-off, the epoch check
 * and the catch-up by change number.
 *
 * How the messages travel is a `Connect` (6.3): in the browser a WebSocket (`/v3/vaults/<v>/notes/<id>/collab`), in the
 * Android app short HTTP rounds through the app's native side (native-link.ts). In the browser nothing is kept: the
 * document lives in memory while the note is open. In the app a `DocStore` keeps the document and the changes not yet
 * on the server in the app's encrypted store, so offline edits survive a restart and merge later.
 *
 * Close codes 4400 to 4499 from the server mean "do not try again" (no right, removed, signed out, too large), except
 * 4409 (rights changed: connect again, the server says the new role), 4429 (too fast: wait longer) and, once per
 * session, 4400 (review 6.2, IND-6: the document is fetched anew and joined again).
 *
 * The app's kept changes (6.4, review 6.3b M2 to M4) follow one rule, the same as the offline queue of creates,
 * renames and deletes (workspace/offline.ts): keep, copy once, show the state. A refusal never clears the store by
 * itself: when the store holds changes the server does not have, their text is saved as a copy first (`rescue`), and
 * only then the store is cleared. When that is not possible, everything stays on the phone and the status says so. A
 * licence refusal of a server before 7.0 (4402) keeps everything; it goes once the server takes it.
 */

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MSG_HELLO = 100;

export type CollabState = 'connecting' | 'online' | 'offline' | 'closed';

export interface Peer {
  name: string;
  color: string;
}

export interface CollabInfo {
  state: CollabState;
  synced: boolean;
  /** The document came from the app's own store (it can be edited offline before the first sync). */
  local: boolean;
  role: 'editor' | 'reader' | null;
  /** Why the server ended the connection for good (close code), or 0. */
  ended: number;
  peers: Peer[];
  /** The app keeps changes the server refused, and they could not be saved as a copy yet (6.4). */
  kept?: boolean;
}

/** Ended because the server holds another document and the own offline text could not be saved as a copy (6.4). */
export const KEPT_LOCALLY = 4499;

export interface CollabHooks {
  /** The text changed (own or remote change), at most every 50 ms. */
  text?(text: string): void;
  /** Status, role or presence changed. */
  changed(info: CollabInfo): void;
  /** The server's change number of the vault after (re)connecting: the page fetches what it missed. */
  catchUp(rev: number): void;
  /** The server holds a different document (rebuilt from the text): the open editor must start over. */
  replaced(localText: string, hadOfflineEdits: boolean): void;
  /**
   * The app's store holds changes the server will not take (refused with `code`, or 0: another document on the
   * server): save `text` as a copy where the person may write. True once it is safe; then the store is cleared (6.4).
   */
  rescue?(text: string, code: number): Promise<boolean>;
}

/** One way to the server's room. `close` codes as the WebSocket's (1006 for a lost connection). */
export interface LinkHooks {
  open(): void;
  message(data: Uint8Array): void;
  close(code: number): void;
}

export interface Link {
  send(msg: Uint8Array): void;
  /** Ends the link without calling `close` of the hooks. */
  close(): void;
  /** Send soon (a change waits in the store's outbox). */
  poke?(): void;
}

export type Connect = (hooks: LinkHooks, session: CollabSession) => Link;

/** What the app keeps per note (6.3): client id, epoch, role and the document state. */
export interface SavedDoc {
  cid: number;
  /**
   * The state was saved before its changes entered the outbox (6.4): it holds every clock value the server can have
   * from `cid`, so the id may be used again (review 6.3b M2). False for a state of 6.3.
   */
  reuse?: boolean;
  epoch: string | null;
  role: 'editor' | 'reader' | null;
  state: Uint8Array;
  /** Messages received while the app was closed (background sync), applied after the state. */
  inbox: Uint8Array[];
  /** Own changes not yet on the server, applied after the inbox. */
  outbox: Uint8Array[];
}

export interface DocStore {
  load(): Promise<SavedDoc | null>;
  save(doc: { cid: number; epoch: string | null; role: 'editor' | 'reader' | null; state: Uint8Array; step1: Uint8Array }): void;
  /** Keeps an own change until the server has it (the link sends the outbox). */
  queue(frame: Uint8Array): void;
  /** Replaces the outbox with one message that holds all of it (6.4, review 6.3b M2). */
  compact?(frame: Uint8Array): void;
  /** True while the outbox holds changes the server does not have. */
  pending?(): Promise<boolean>;
  /** The note is open: an outbox the native side parked after a refusal may go again (6.4). */
  unpark?(): void;
  /** Everything kept for this note goes (only once nothing unsent is lost, see `CollabHooks.rescue`). */
  clear(): void;
}

/**
 * Pause before the document is stored and the own changes since then enter the outbox, in this order (6.4): the state
 * is always written before its changes can be sent and dropped, so a stored state never lacks what the server has.
 */
const SAVE_MS = 300;
/** Largest merged outbox message (the native side refuses items above 1.5 million base64 characters). */
const MAX_MERGED = 1_000_000;

/** The Yjs update inside a stored sync message (type 0, update), or null. */
function updateOf(m: Uint8Array): Uint8Array | null {
  try {
    const dec = decoding.createDecoder(m);
    if (decoding.readVarUint(dec) !== MSG_SYNC) return null;
    const t = decoding.readVarUint(dec);
    if (t !== syncProtocol.messageYjsUpdate && t !== syncProtocol.messageYjsSyncStep2) return null;
    return decoding.readVarUint8Array(dec);
  } catch {
    return null;
  }
}

export class CollabSession {
  doc = new Y.Doc();
  text = this.doc.getText('body');
  awareness = new awarenessProtocol.Awareness(this.doc);
  info: CollabInfo = { state: 'connecting', synced: false, local: false, role: null, ended: 0, peers: [] };
  /** The epoch of the server's document this one belongs to (null until the first hello). */
  epoch: string | null = null;
  /** Resolves once the document is loaded (at once without a store). */
  readonly ready: Promise<void>;
  private link: Link | null = null;
  private wanted = true;
  private backoff = 500;
  private timer: number | null = null;
  private saveTimer: number | null = null;
  /** Local edits while not connected (so a replaced document can keep them as a copy). */
  private offlineEdits = false;
  /** 4400 was answered once by starting over (IND-6); a second one is final. */
  private retried = false;
  /** Own changes since the last save, stored with the next one (app only). */
  private buffered: Uint8Array[] = [];
  /** The kept text was saved as a copy in this session (a copy is made once). */
  private rescued = false;
  /** Starting over is in progress (the copy is being saved). */
  private starting = false;
  /**
   * Presence that came before the document was in step: other people's cursors may point at changes this document does
   * not have yet (the editor cannot place them and fails), so they wait for the sync answer.
   */
  private early: Uint8Array[] = [];

  constructor(
    private readonly connect: Connect,
    private readonly hooks: CollabHooks,
    private readonly store?: DocStore,
    /** The text of the document as the server stores it (6.8: a Pinnwand serialises its maps); default the body text. */
    private readonly textOf?: (doc: Y.Doc) => string,
  ) {
    this.bind();
    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    if (this.store) document.addEventListener('visibilitychange', this.onHidden);
    this.ready = this.store ? this.load().then(() => this.open()) : Promise.resolve(this.open());
  }

  /** The app goes to the background: store at once (it may be ended without notice). */
  private readonly onHidden = (): void => {
    if (document.visibilityState !== 'hidden' || this.saveTimer === null) return;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.saveNow();
  };

  private async load(): Promise<void> {
    if (!this.store) return;
    let saved: SavedDoc | null = null;
    try {
      saved = await this.store.load();
    } catch {
      saved = null;
    }
    // Opened: a parked outbox may go again; a refusal parks it again (6.4).
    this.store.unpark?.();
    if (!this.wanted || !saved) return;
    this.unbind();
    const local = this.awareness.getLocalState();
    this.awareness.destroy();
    this.doc.destroy();
    this.doc = new Y.Doc();
    this.text = this.doc.getText('body');
    try {
      Y.applyUpdate(this.doc, saved.state, this);
      let sameDoc = true;
      for (const m of saved.inbox) {
        if (!sameDoc) break;
        sameDoc = this.applyStored(m, saved.epoch);
      }
      // Own changes not yet on the server: re-applied (Yjs ignores what the state has already), kept in the outbox.
      for (const m of saved.outbox) this.applyStored(m, saved.epoch);
      // One message for the whole outbox (6.4, review 6.3b M2): fewer and smaller rounds.
      if (saved.outbox.length > 1 && this.store.compact) {
        const updates = saved.outbox.map(updateOf).filter((u): u is Uint8Array => u !== null);
        const merged = updates.length === saved.outbox.length ? frame(MSG_SYNC, (e) => syncProtocol.writeUpdate(e, Y.mergeUpdates(updates))) : null;
        // Only while it fits one live message (the native side keeps at most about 1 MiB per item): never lose items.
        if (merged && merged.length <= MAX_MERGED) this.store.compact(merged);
      }
    } catch {
      /* a damaged entry: the server's state comes with the next sync */
    }
    // The same client id as before (6.4, review 6.3b M2: an outbox of many offline sessions under many ids was refused).
    // Safe since the state is stored before its changes enter the outbox; a state of 6.3 gets a new id (R63-UI-1). Set
    // after applying: Yjs takes a new id itself when a stored update changes the state of the current one.
    if (saved.reuse === true && Number.isSafeInteger(saved.cid) && saved.cid > 0 && saved.cid < 2 ** 32) this.doc.clientID = saved.cid;
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalState(local);
    this.epoch = saved.epoch;
    this.bind();
    this.offlineEdits = saved.outbox.length > 0;
    this.set({ local: true, role: saved.role });
    this.hooks.text?.(this.textNow());
    this.scheduleSave();
  }

  /** The text of the document (copies of offline edits, the text hook). */
  textNow(): string {
    return this.textOf ? this.textOf(this.doc) : this.text.toString();
  }

  /** Applies a stored message; false when it is the hello of another document (the rest of the inbox is skipped). */
  private applyStored(m: Uint8Array, epoch: string | null): boolean {
    const dec = decoding.createDecoder(m);
    const type = decoding.readVarUint(dec);
    if (type === MSG_HELLO) {
      const hello = JSON.parse(decoding.readVarString(dec)) as { epoch?: unknown };
      return epoch === null || hello.epoch === epoch;
    }
    if (type === MSG_SYNC) syncProtocol.readSyncMessage(dec, encoding.createEncoder(), this.doc, this);
    return true;
  }

  private textTimer: number | null = null;

  private readonly onDocUpdate = (update: Uint8Array, origin: unknown): void => {
    if (this.hooks.text && this.textTimer === null) {
      this.textTimer = window.setTimeout(() => {
        this.textTimer = null;
        this.hooks.text?.(this.textNow());
      }, 50);
    }
    this.scheduleSave();
    if (origin === this) return;
    if (this.info.state !== 'online') this.offlineEdits = true;
    // App: stored with the state at the next save (state first, then the outbox; 6.4).
    if (this.store) this.buffered.push(update);
    else this.send(frame(MSG_SYNC, (e) => syncProtocol.writeUpdate(e, update)));
  };

  private readonly onAwareness = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown): void => {
    if (origin !== this) {
      const ids = added.concat(updated, removed).filter((id) => id === this.doc.clientID);
      if (ids.length) this.send(frame(MSG_AWARENESS, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, ids))));
    }
    this.updatePeers();
  };

  private readonly onOnline = (): void => {
    this.backoff = 500;
    this.open();
  };

  private readonly onOffline = (): void => {
    const link = this.link;
    if (!link) return;
    link.close();
    this.closed(1006);
  };

  private bind(): void {
    this.doc.on('update', this.onDocUpdate);
    this.awareness.on('update', this.onAwareness);
  }

  private unbind(): void {
    this.doc.off('update', this.onDocUpdate);
    this.awareness.off('update', this.onAwareness);
  }

  private scheduleSave(): void {
    if (!this.store || this.saveTimer !== null) return;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, SAVE_MS);
  }

  private saveNow(): void {
    if (!this.store) return;
    this.store.save({ cid: this.doc.clientID, epoch: this.epoch, role: this.info.role, state: Y.encodeStateAsUpdate(this.doc), step1: frame(MSG_SYNC, (e) => syncProtocol.writeSyncStep1(e, this.doc)) });
    if (this.buffered.length === 0) return;
    const [one] = this.buffered;
    const u = this.buffered.length === 1 && one ? one : Y.mergeUpdates(this.buffered);
    this.buffered = [];
    this.store.queue(frame(MSG_SYNC, (e) => syncProtocol.writeUpdate(e, u)));
    this.link?.poke?.();
  }

  /** Stores at once what waits (before a decision about the kept changes). */
  private flush(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.saveNow();
  }

  /**
   * True when nothing the server lacks is kept, or its text is safe as a copy now (6.4: keep, copy once). Without a
   * store (browser) nothing is kept.
   */
  private async secure(code: number): Promise<boolean> {
    if (!this.store) return true;
    this.flush();
    const unsent = this.offlineEdits || (await this.store.pending?.().catch(() => true)) === true;
    if (!unsent || this.rescued) return true;
    const ok = await (this.hooks.rescue?.(this.textNow(), code).catch(() => false) ?? Promise.resolve(false));
    if (ok) this.rescued = true;
    return ok;
  }

  /**
   * The server will not take this document (4400 once, or it holds another one): in the app the own text is saved as
   * a copy first; then the server's document. When no copy can be made, everything stays on the phone (6.4).
   */
  private async startOver(code: number, epoch: string | null): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    const link = this.link;
    this.link = null;
    link?.close();
    const local = this.textNow();
    const had = this.offlineEdits;
    try {
      if (!this.store) {
        this.restart();
        if (epoch !== null) this.epoch = epoch;
        this.hooks.replaced(local, had);
        return;
      }
      this.set({ state: 'connecting', synced: false });
      const safe = await this.secure(code);
      if (!this.wanted) return;
      if (!safe) {
        this.wanted = false;
        this.set({ state: 'closed', synced: false, ended: code === 4400 ? 4400 : KEPT_LOCALLY, kept: true });
        return;
      }
      this.restart();
      if (epoch !== null) this.epoch = epoch;
      this.hooks.replaced(local, false);
    } finally {
      this.starting = false;
    }
  }

  private set(change: Partial<CollabInfo>): void {
    this.info = { ...this.info, ...change };
    this.hooks.changed(this.info);
  }

  private updatePeers(): void {
    const peers: Peer[] = [];
    this.awareness.getStates().forEach((s, id) => {
      if (id === this.doc.clientID) return;
      const u = (s as { user?: { name?: unknown; color?: unknown } }).user;
      if (u && typeof u.name === 'string') peers.push({ name: u.name, color: typeof u.color === 'string' ? u.color : '#1f6fb4' });
    });
    const key = (p: Peer[]): string => p.map((x) => x.name).sort().join('\n');
    if (key(peers) !== key(this.info.peers)) this.set({ peers });
  }

  private open(): void {
    if (!this.wanted || this.link) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.set({ state: 'offline', synced: false });
      return;
    }
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.set({ state: 'connecting', synced: false });
    const hooks: LinkHooks = {
      open: () => {
        this.backoff = 500;
        this.send(frame(MSG_SYNC, (e) => syncProtocol.writeSyncStep1(e, this.doc)));
        if (this.awareness.getLocalState() !== null) this.send(frame(MSG_AWARENESS, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]))));
      },
      message: (data) => {
        if (this.link === link) this.receive(data);
      },
      close: (code) => {
        if (this.link === link) this.closed(code);
      },
    };
    const link = this.connect(hooks, this);
    this.link = link;
  }

  private closed(code: number): void {
    this.link = null;
    const remote = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID);
    awarenessProtocol.removeAwarenessStates(this.awareness, remote, this);
    if (code === 4400 && !this.retried) {
      // Refused once (for example after the server lost changes another person had relayed): start over with the
      // server's document instead of giving up; the own text is kept as a copy first when it had offline edits.
      this.retried = true;
      void this.startOver(code, null);
      return;
    }
    const final = code >= 4400 && code < 4500 && code !== 4409 && code !== 4429;
    if (final) this.wanted = false;
    this.set({ state: final ? 'closed' : 'offline', synced: false, ended: final ? code : 0 });
    // No right any more, note gone, too large (review 6.3b M3/M4): kept changes can never go this way. They leave the
    // phone only once their text is safe as a copy; else they stay and the status says so. 4402 (licence lock of a server before 7.0) keeps them.
    if ((code === 4400 || code === 4403 || code === 4404 || code === 4413) && this.store) {
      void this.secure(code).then((safe) => {
        if (safe) this.store?.clear();
        else this.set({ kept: true });
      });
    }
    if (this.wanted) {
      const wait = code === 4429 ? 10_000 : code === 4409 ? 100 : this.backoff;
      this.timer = window.setTimeout(() => this.open(), wait);
      this.backoff = Math.min(this.backoff * 2, 10_000);
    }
  }

  private receive(data: Uint8Array): void {
    const dec = decoding.createDecoder(data);
    const type = decoding.readVarUint(dec);
    if (type === MSG_HELLO) {
      const hello = JSON.parse(decoding.readVarString(dec)) as { epoch?: unknown; role?: unknown; rev?: unknown };
      const epoch = typeof hello.epoch === 'string' ? hello.epoch : '';
      if (this.epoch !== null && epoch !== this.epoch) {
        // A different document on the server: merging would double the text. Start over with the server's (in the
        // app after the own text is safe as a copy).
        void this.startOver(0, epoch);
        return;
      }
      this.epoch = epoch;
      this.set({ role: hello.role === 'editor' ? 'editor' : 'reader' });
      if (typeof hello.rev === 'number') this.hooks.catchUp(hello.rev);
      return;
    }
    if (type === MSG_SYNC) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MSG_SYNC);
      const t = syncProtocol.readSyncMessage(dec, enc, this.doc, this);
      if (encoding.length(enc) > 1) this.send(bytes(enc));
      if (t === syncProtocol.messageYjsSyncStep2 && !this.info.synced) {
        this.offlineEdits = false;
        this.set({ state: 'online', synced: true });
        this.scheduleSave();
        for (const a of this.early.splice(0)) awarenessProtocol.applyAwarenessUpdate(this.awareness, a, this);
      }
      return;
    }
    if (type === MSG_AWARENESS) {
      const a = decoding.readVarUint8Array(dec);
      if (this.info.synced) awarenessProtocol.applyAwarenessUpdate(this.awareness, a, this);
      else if (this.early.length < 50) this.early.push(a);
    }
  }

  /** Throws the document away and connects again (new epoch). */
  private restart(): void {
    const link = this.link;
    this.link = null;
    link?.close();
    this.buffered = [];
    this.unbind();
    const local = this.awareness.getLocalState();
    this.awareness.destroy();
    this.doc.destroy();
    this.store?.clear();
    this.doc = new Y.Doc();
    this.text = this.doc.getText('body');
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalState(local);
    this.offlineEdits = false;
    this.epoch = null;
    this.early = [];
    this.set({ local: false, synced: false, kept: false });
    this.bind();
    this.open();
  }

  private send(msg: Uint8Array): void {
    this.link?.send(msg);
  }

  /** Sets the whole text with the smallest change (properties edited in the reading view). */
  setText(next: string): void {
    const prev = this.text.toString();
    if (prev === next) return;
    let a = 0;
    while (a < prev.length && a < next.length && prev.charCodeAt(a) === next.charCodeAt(a)) a++;
    let b = 0;
    while (b < prev.length - a && b < next.length - a && prev.charCodeAt(prev.length - 1 - b) === next.charCodeAt(next.length - 1 - b)) b++;
    // Never split a surrogate pair (emoji): widen the change by one unit on either side if needed.
    const high = (c: number): boolean => c >= 0xd800 && c <= 0xdbff;
    const low = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;
    if (a > 0 && high(prev.charCodeAt(a - 1))) a--;
    if (b > 0 && low(prev.charCodeAt(prev.length - b))) b--;
    this.doc.transact(() => {
      if (prev.length - a - b > 0) this.text.delete(a, prev.length - a - b);
      if (next.length - a - b > 0) this.text.insert(a, next.slice(a, next.length - b));
    });
  }

  destroy(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.saveNow();
    }
    this.wanted = false;
    if (this.timer !== null) window.clearTimeout(this.timer);
    if (this.textTimer !== null) window.clearTimeout(this.textTimer);
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('offline', this.onOffline);
    if (this.store) document.removeEventListener('visibilitychange', this.onHidden);
    this.link?.close();
    this.link = null;
    this.awareness.setLocalState(null);
    this.unbind();
    this.awareness.destroy();
    this.doc.destroy();
  }
}

/** lib0 types its bytes as Uint8Array<ArrayBufferLike>; they are never backed by a SharedArrayBuffer. */
const bytes = (e: encoding.Encoder): Uint8Array<ArrayBuffer> => encoding.toUint8Array(e) as Uint8Array<ArrayBuffer>;

export function frame(type: number, write: (e: encoding.Encoder) => void): Uint8Array<ArrayBuffer> {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, type);
  write(e);
  return bytes(e);
}

/** The WebSocket address of a note (same host as the page; wss behind https). */
export function collabUrl(vaultId: string, noteId: string): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/v3/vaults/${vaultId}/notes/${noteId}/collab`;
}

/** The browser's way: one WebSocket per open note. */
export function webSocketConnect(url: string): Connect {
  return (hooks) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    let ended = false;
    ws.onopen = () => hooks.open();
    ws.onmessage = (ev: MessageEvent<ArrayBuffer>) => hooks.message(new Uint8Array(ev.data));
    ws.onclose = (ev: CloseEvent) => {
      if (!ended) hooks.close(ev.code);
    };
    return {
      send: (msg) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(msg as Uint8Array<ArrayBuffer>);
      },
      close: () => {
        ended = true;
        ws.close();
      },
    };
  };
}
