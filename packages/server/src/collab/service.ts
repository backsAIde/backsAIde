import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { buildAuth, deviceGate, signIn } from '../api/rest/router.js';
import { HttpError, cookie } from '../api/rest/util.js';
import type { Principal } from '../app/vaults.js';
import { publicBase } from '../netinfo.js';
import { requestContext } from '../reqctx.js';
import type { Service } from '../service.js';
import * as awarenessProtocol from 'y-protocols/awareness';
import { kindOf } from './kinds.js';
import { CLOSE, MSG_AWARENESS, Room, type RoomConn, type RoomOptions } from './room.js';
import type { Who } from './presence.js';

/**
 * Real-time collaboration (6.2): a WebSocket per open note at `/v3/vaults/<vault>/notes/<note>/collab`, one room per
 * note id (see room.ts). Own minimal provider on `ws` and `y-protocols` (sync and awareness, as y-websocket), no
 * Hocuspocus (spike 05).
 *
 * Who may connect: the signed-in browser (HttpOnly session cookie, and then the page's own `Origin` is required) or a
 * device key in `Authorization: Bearer` (apps; a foreign `Origin` is refused there too). Claude keys and reserve keys
 * are refused: Claude writes over MCP. A note the person may not read cannot be joined (404, as everywhere). Readers
 * get the live text but every change they send closes the connection (4403).
 *
 * Every connection is checked again several times a second (`sweepMs`): a revoked key, an ended or idle browser session,
 * a removed membership or exception, a deleted note or vault closes it at once; a changed role (editor to reader)
 * closes it with 4409 so the client connects again with the new role. Limits: message size, messages and bytes per
 * second per connection, characters per note, connections per person, per note and in total; a ping every `pingMs`.
 *
 * 6.3: the same messages also come over plain HTTP (`syncOnce`, route `POST /v3/vaults/<v>/notes/<id>/sync`) for the
 * Android app, whose page never holds the device key: its native side passes the bytes on and does not understand them.
 * A person can switch their presence off (`User.presence === false`): their cursor and name then never reach others.
 */

export interface CollabOptions extends RoomOptions {
  sweepMs: number;
  closeGraceMs: number;
  pingMs: number;
  maxConns: number;
  maxConnsPerUser: number;
  maxConnsPerRoom: number;
  /** Messages per second and burst, bytes per second and burst, per connection. */
  rate: { msgs: number; msgBurst: number; bytes: number; byteBurst: number };
  /** A client that does not read its messages is dropped above this much queued output. */
  maxBuffered: number;
}

export const DEFAULT_COLLAB: CollabOptions = {
  batchMs: 300,
  compactAfter: 500,
  flushMs: 800,
  flushMaxMs: 3000,
  versionPauseMs: 60_000,
  versionMaxMs: 10 * 60_000,
  maxChars: 1_500_000,
  maxUpdateBytes: 1024 * 1024,
  sweepMs: 200,
  closeGraceMs: 15_000,
  pingMs: 30_000,
  maxConns: 500,
  maxConnsPerUser: 40,
  maxConnsPerRoom: 50,
  rate: { msgs: 60, msgBurst: 300, bytes: 1024 * 1024, byteBurst: 4 * 1024 * 1024 },
  maxBuffered: 16 * 1024 * 1024,
};

const PATH = /^\/v3\/vaults\/([0-9a-f]{16})\/notes\/([0-9a-f]{16})\/collab$/;

class Bucket {
  private tokens: number;
  private at = Date.now();
  constructor(
    private readonly rate: number,
    private readonly burst: number,
  ) {
    this.tokens = burst;
  }
  take(n: number): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.at) / 1000) * this.rate);
    this.at = now;
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }
}

/** What the rights check of a connection needs (WebSocket connections and the short HTTP ones). */
interface Watched {
  readonly principal: Principal;
  readonly sid: string | null;
  readonly room: Room;
  readonly role: 'editor' | 'reader';
  readonly device: string | null;
}

/** Most messages and bytes in one HTTP round (6.3). */
export const MAX_SYNC_FRAMES = 64;
export const MAX_SYNC_BYTES = 4 * 1024 * 1024;

/**
 * A connection that lives for one HTTP round (6.3): joins the room, collects what the room sends it, leaves. It never
 * carries presence of its own, and writes under the person's own Yjs client ids only (Room.claim, as a WebSocket).
 */
class OneShot implements RoomConn, Watched {
  readonly ids = new Set<number>();
  readonly writers = new Set<number>();
  lastCursor: string | null = null;
  readonly sid = null;
  readonly out: Uint8Array[] = [];
  /**
   * An HTTP round may bring the app's outbox from several sessions offline (one client id each, 6.3); the per-person
   * window of new ids still applies.
   */
  readonly maxWriters = 16;
  private size = 0;
  /** Close code the room gave (note gone, too much output), or 0. */
  ended = 0;

  constructor(
    private readonly hub: CollabService,
    readonly room: Room,
    readonly principal: Principal,
    readonly who: Who,
    readonly role: 'editor' | 'reader',
    readonly device: string | null,
  ) {}

  send(msg: Uint8Array): void {
    if (this.ended) return;
    this.size += msg.length;
    if (this.size > this.hub.opts.maxBuffered) {
      this.ended = CLOSE.tooLarge;
      return;
    }
    this.out.push(msg);
  }

  close(code: number): void {
    this.ended ||= code;
  }

  mayWrite(): boolean {
    return this.hub.access(this) === 'editor';
  }

  active(): void {
    // A device key, never a browser session: nothing to keep alive.
  }

  hidden(): boolean {
    return true;
  }
}

class Conn implements RoomConn, Watched {
  readonly ids = new Set<number>();
  readonly writers = new Set<number>();
  lastCursor: string | null = null;
  alive = true;
  private touched = 0;
  private readonly msgs: Bucket;
  private readonly bytes: Bucket;
  private ended = false;

  constructor(
    private readonly hub: CollabService,
    readonly ws: WebSocket,
    readonly room: Room,
    readonly principal: Principal,
    readonly who: Who,
    readonly role: 'editor' | 'reader',
    /** Hash-free browser session id (cookie) when signed in through the browser, else null (device key). */
    readonly sid: string | null,
    /** Device of the connection (registered by the sign-in). */
    readonly device: string | null,
  ) {
    this.msgs = new Bucket(hub.opts.rate.msgs, hub.opts.rate.msgBurst);
    this.bytes = new Bucket(hub.opts.rate.bytes, hub.opts.rate.byteBurst);
  }

  allow(size: number): boolean {
    return this.msgs.take(1) && this.bytes.take(size);
  }

  send(msg: Uint8Array): void {
    if (this.ended || this.ws.readyState !== this.ws.OPEN) return;
    if (this.ws.bufferedAmount > this.hub.opts.maxBuffered) {
      this.ended = true;
      this.ws.terminate();
      return;
    }
    this.ws.send(msg);
  }

  close(code: number, reason: string): void {
    if (this.ended) return;
    this.ended = true;
    this.hub.detach(this);
    this.ws.close(code, reason);
    // A client that does not answer the close goes anyway.
    setTimeout(() => this.ws.terminate(), 1000).unref();
  }

  mayWrite(): boolean {
    return this.hub.access(this) === 'editor';
  }

  /** The person switched their presence off (6.3): their cursor and name are not passed on. */
  hidden(): boolean {
    return this.hub.service.users.user(this.principal.userId)?.presence === false;
  }

  active(): void {
    if (!this.sid) return;
    const now = Date.now();
    if (now - this.touched < 10_000) return;
    this.touched = now;
    this.hub.service.webSession(this.sid, true);
  }
}

export class CollabService {
  private readonly rooms = new Map<string, Room>();
  private readonly opening = new Map<string, Promise<Room>>();
  private readonly conns = new Set<Conn>();
  private readonly wss: WebSocketServer;
  private readonly sweepTimer: NodeJS.Timeout;
  private readonly pingTimer: NodeJS.Timeout;
  private readonly graceTimers = new Map<Room, NodeJS.Timeout>();
  private closing = false;
  private pendingTotal = 0;
  private readonly pendingUser = new Map<string, number>();
  private readonly pendingRoom = new Map<string, number>();
  /** Rooms each person touched over HTTP, with the time (6.3, R63-4: a round keeps a room open for the grace time). */
  private readonly httpRooms = new Map<string, Map<string, number>>();
  /** Message and byte buckets of the HTTP way, per person (6.3). */
  private readonly httpRate = new Map<string, { msgs: Bucket; bytes: Bucket; at: number }>();
  private readonly offDirectory: () => void;
  readonly opts: CollabOptions;

  constructor(
    readonly service: Service,
    opts: Partial<CollabOptions> = {},
  ) {
    this.opts = { ...DEFAULT_COLLAB, ...opts, rate: { ...DEFAULT_COLLAB.rate, ...opts.rate } };
    this.wss = new WebSocketServer({ noServer: true, maxPayload: this.opts.maxUpdateBytes + 64 * 1024, perMessageDeflate: false, clientTracking: false });
    this.sweepTimer = setInterval(() => this.sweep(), this.opts.sweepMs);
    this.sweepTimer.unref();
    this.pingTimer = setInterval(() => this.ping(), this.opts.pingMs);
    this.pingTimer.unref();
    // Changes of members, exceptions, users and devices act at once, not only at the next sweep.
    this.offDirectory = service.vaults.directory.onChange(() => this.sweep());
    service.vaults.live = {
      rekeyed: async (vaultId) => {
        for (const r of this.rooms.values()) if (r.vaultId === vaultId) await r.compact();
      },
      removed: (vaultId) => {
        for (const r of [...this.rooms.values()]) if (r.vaultId === vaultId) r.drop();
      },
    };
  }

  /** Open rooms (tests, status). */
  room(vaultId: string, noteId: string): Room | null {
    return this.rooms.get(`${vaultId}:${noteId}`) ?? null;
  }

  get connections(): number {
    return this.conns.size;
  }

  /** The upgrade of a request to a WebSocket. Returns false when the path is not ours. */
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    // The parser lets request targets through that URL cannot read (`http://[`): never throw here (review 6.2, F1).
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://local').pathname;
    } catch {
      refuse(socket, new HttpError(400, 'bad_request'));
      return true;
    }
    const m = PATH.exec(pathname);
    if (!m) return false;
    socket.on('error', () => undefined);
    void this.accept(req, socket, head, m[1] ?? '', m[2] ?? '', pathname).catch((e: unknown) => refuse(socket, e));
    return true;
  }

  private async accept(req: IncomingMessage, socket: Duplex, head: Buffer, vaultId: string, noteId: string, path: string): Promise<void> {
    if (this.closing) throw new HttpError(503, 'busy');
    // The handshake is checked here as ws checks it, before anything is counted or opened: ws refuses a bad one without
    // calling back, which used to leave the reserved slot taken for good (review 6.2, IND-1).
    if (!validHandshake(req)) throw new HttpError(400, 'bad_request');
    const bearer = (req.headers.authorization ?? '').startsWith('Bearer ');
    const origin = req.headers.origin;
    // Cross-site WebSocket hijacking: a page of another site could open this socket with the person's cookie. Only the
    // server's own page may (Origin is always sent by browsers); clients with a key and no Origin are apps.
    if (origin !== undefined ? origin !== publicBase(req) : !bearer) throw new HttpError(403, 'origin');
    const headers: Record<string, string> = {};
    const session = await signIn(this.service, req, { setHeader: (k: string, v: string) => (headers[k] = v) }, path);
    if (session.reserve) throw new HttpError(403, 'reserve_key');
    const auth = buildAuth(this.service, req, session);
    if (auth.claude) throw new HttpError(403, 'mcp_key');
    const principal = this.service.principal(session, auth.kind);
    const vaults = this.service.vaults;
    if (!vaults.sees(principal, vaultId)) throw new HttpError(404, 'not_found');
    const note = this.service.notes.readById(principal, vaultId, noteId);
    if (!note) throw new HttpError(404, 'not_found');
    // Above the live limit a note is edited over REST only (review 6.2, IND-2).
    if (note.content.length > this.opts.maxChars) throw new HttpError(413, 'too_large');
    // 6.8: a `.canvas` file that is no JSON Canvas has no live document (the page shows its text).
    if (kindOf(note.path).canon(note.content) === null) throw new HttpError(422, 'not_canvas');
    await deviceGate(this.service, req, session.tokenId, session.userId);
    const device = requestContext(req).device ?? null;
    const role = vaults.can(principal, vaultId, note.path, 'overwrite', note.id) ? 'editor' : 'reader';
    // Limits counted with the connections still being set up, reserved before the next wait (review 6.2, F5).
    const roomKey = `${vaultId}:${noteId}`;
    const mine = [...this.conns].filter((c) => c.principal.userId === principal.userId).length + (this.pendingUser.get(principal.userId) ?? 0);
    const inRoom = (this.rooms.get(roomKey)?.conns.size ?? 0) + (this.pendingRoom.get(roomKey) ?? 0);
    if (this.conns.size + this.pendingTotal >= this.opts.maxConns || mine >= this.opts.maxConnsPerUser || inRoom >= this.opts.maxConnsPerRoom) throw new HttpError(429, 'too_many_connections');
    // Open rooms in total, also those in their grace time after quick connects and disconnects (R63-4).
    if (!this.rooms.has(roomKey) && this.rooms.size >= this.opts.maxConns) throw new HttpError(429, 'too_many_rooms');
    const bump = (d: number): void => {
      this.pendingTotal += d;
      this.pendingUser.set(principal.userId, (this.pendingUser.get(principal.userId) ?? 0) + d);
      this.pendingRoom.set(roomKey, (this.pendingRoom.get(roomKey) ?? 0) + d);
      if (this.pendingUser.get(principal.userId) === 0) this.pendingUser.delete(principal.userId);
      if (this.pendingRoom.get(roomKey) === 0) this.pendingRoom.delete(roomKey);
    };
    bump(1);
    try {
      await this.attachSocket(req, socket, head, vaultId, noteId, principal, auth.userName, auth.kind === 'browser' ? (cookie(req, 'bsa_session') ?? null) : null, role, device, note.rev);
    } finally {
      bump(-1);
    }
  }

  private async attachSocket(req: IncomingMessage, socket: Duplex, head: Buffer, vaultId: string, noteId: string, principal: Principal, userName: string, sid: string | null, role: 'editor' | 'reader', device: string | null, noteRev: number): Promise<void> {
    const room = await this.openRoom(vaultId, noteId);
    const who: Who = { userId: principal.userId, name: userName };
    // The wait ends in every case: upgraded, socket closed or failed, or after 10 s; then the slot is given back and a
    // room nobody joined closes after the grace time (review 6.2, IND-1, IND-1b).
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.off('close', finish);
        socket.off('error', finish);
        this.idleRoom(room);
        resolve();
      };
      const timer = setTimeout(() => {
        finish();
        socket.destroy();
      }, 10_000);
      timer.unref();
      socket.once('close', finish);
      socket.once('error', finish);
      if (!socket.readable || !socket.writable) {
        finish();
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        finish();
        if (room.closed || this.closing) {
          ws.close(CLOSE.busy, 'try again');
          return;
        }
        const conn = new Conn(this, ws, room, principal, who, role, sid, device);
        this.conns.add(conn);
        this.cancelGrace(room);
        // 7.5: the vault's presence (who has which note open) changed.
        this.service.chatIfRunning?.presenceChanged(vaultId);
        ws.on('message', (data: Buffer, isBinary: boolean) => {
          if (!isBinary) return conn.close(CLOSE.bad, 'binary only');
          if (!conn.allow(data.length)) return conn.close(CLOSE.rate, 'slow down');
          const code = room.handle(conn, new Uint8Array(data.buffer, data.byteOffset, data.length));
          if (code !== null) conn.close(code, 'refused');
        });
        ws.on('pong', () => {
          conn.alive = true;
        });
        ws.on('close', () => this.detach(conn));
        ws.on('error', () => this.detach(conn));
        room.join(conn, { rev: this.service.notes.visibleRevision(principal, vaultId, 0), noteRev });
      });
    });
  }

  private async openRoom(vaultId: string, noteId: string): Promise<Room> {
    const key = `${vaultId}:${noteId}`;
    for (;;) {
      const have = this.rooms.get(key);
      if (have && !have.closed) return have;
      if (have) await have.close();
      const busy = this.opening.get(key);
      if (busy) {
        await busy;
        continue;
      }
      const p = Room.open(vaultId, noteId, this.service.vaults.store(vaultId), this.service.vaults.crdt(vaultId), this.opts, () => this.service.notes.emit(vaultId), (r) => {
        if (this.rooms.get(key) === r) this.rooms.delete(key);
        this.cancelGrace(r);
      }, () => this.sweep());
      this.opening.set(key, p);
      try {
        const room = await p;
        // The vault went while the room was being opened: nothing of it may stay or be written (review 6.2, F7).
        if (!this.service.vaults.vault(vaultId)) {
          room.drop();
          throw new HttpError(404, 'not_found');
        }
        this.rooms.set(key, room);
        return room;
      } finally {
        this.opening.delete(key);
      }
    }
  }

  /**
   * One HTTP round of the live document (6.3): the caller's messages (sync step 1, step 2, updates) go through the same
   * checks as over the WebSocket; the answer is what the room sent this short connection (hello, the server's step 1,
   * step 2 for the caller's state, presence of the others). Presence messages of the caller are left out. Returns the
   * close code instead when the room refused a message (the client then stops, as after a WebSocket close).
   */
  async syncOnce(a: { principal: Principal; userName: string; vaultId: string; noteId: string; device: string | null; frames: Uint8Array[]; epoch?: string }): Promise<{ frames: Uint8Array[] } | { refused: number } | { stale: Uint8Array[] }> {
    if (this.closing) throw new HttpError(503, 'busy');
    if (a.frames.length > MAX_SYNC_FRAMES) throw new HttpError(413, 'too_large');
    const total = a.frames.reduce((n, f) => n + f.length, 0);
    if (total > MAX_SYNC_BYTES) throw new HttpError(413, 'too_large');
    const now = Date.now();
    let rate = this.httpRate.get(a.principal.userId);
    if (!rate) {
      if (this.httpRate.size > 1000) for (const [k, v] of this.httpRate) if (now - v.at > 60_000) this.httpRate.delete(k);
      rate = { msgs: new Bucket(this.opts.rate.msgs, this.opts.rate.msgBurst), bytes: new Bucket(this.opts.rate.bytes, this.opts.rate.byteBurst), at: now };
      this.httpRate.set(a.principal.userId, rate);
    }
    rate.at = now;
    if (!rate.msgs.take(a.frames.length + 1) || !rate.bytes.take(total)) throw new HttpError(429, 'slow_down');
    const s = this.service;
    const note = s.notes.readById(a.principal, a.vaultId, a.noteId);
    if (!note) throw new HttpError(404, 'not_found');
    if (note.content.length > this.opts.maxChars) throw new HttpError(413, 'too_large');
    if (kindOf(note.path).canon(note.content) === null) throw new HttpError(422, 'not_canvas');
    const role = s.vaults.can(a.principal, a.vaultId, note.path, 'overwrite', note.id) ? 'editor' : 'reader';
    // Rooms are memory: per person no more than `maxConnsPerUser` rooms touched over HTTP within the grace time, and no
    // room beyond `maxConns` open rooms in total (review 6.3, R63-4).
    const key = `${a.vaultId}:${a.noteId}`;
    const mine = this.httpRooms.get(a.principal.userId) ?? new Map<string, number>();
    for (const [k, t] of mine) if (now - t > this.opts.closeGraceMs) mine.delete(k);
    if (!mine.has(key) && mine.size >= this.opts.maxConnsPerUser) throw new HttpError(429, 'too_many_rooms');
    if (!this.rooms.has(key) && this.rooms.size >= this.opts.maxConns) throw new HttpError(429, 'too_many_rooms');
    mine.set(key, now);
    this.httpRooms.set(a.principal.userId, mine);
    const room = await this.openRoom(a.vaultId, a.noteId);
    const one = new OneShot(this, room, a.principal, { userId: a.principal.userId, name: a.userName }, role, a.device);
    room.join(one, { rev: s.notes.visibleRevision(a.principal, a.vaultId, 0), noteRev: note.rev });
    this.cancelGrace(room);
    // The caller's changes belong to another document (rebuilt from the text meanwhile): merging them would double the
    // text. Only the hello goes back; the client starts over and keeps its own text as a copy.
    if (a.epoch !== undefined && a.epoch !== room.epoch) {
      room.leave(one);
      this.idleRoom(room);
      return { stale: one.out.slice(0, 1) };
    }
    let refused = 0;
    try {
      for (const f of a.frames) {
        if (f.length > 0 && f[0] === MSG_AWARENESS) continue;
        const code = room.handle(one, f);
        if (code !== null) {
          refused = code;
          break;
        }
        if (one.ended) break;
      }
    } finally {
      room.leave(one);
      this.idleRoom(room);
    }
    if (refused) return { refused };
    if (one.ended) return { refused: one.ended };
    return { frames: one.out };
  }

  detach(conn: Conn): void {
    if (!this.conns.delete(conn)) return;
    conn.room.leave(conn);
    this.idleRoom(conn.room);
    this.service.chatIfRunning?.presenceChanged(conn.room.vaultId);
  }

  /**
   * 7.5: who has which note of a vault open over a live connection (browser), for the vault's presence. People who
   * switched their presence off (6.3) are left out; the short HTTP rounds of the app carry no presence.
   */
  peopleIn(vaultId: string): { userId: string; noteId: string }[] {
    const out: { userId: string; noteId: string }[] = [];
    for (const c of this.conns) if (c.room.vaultId === vaultId && !c.hidden()) out.push({ userId: c.principal.userId, noteId: c.room.noteId });
    return out;
  }

  /** A room nobody is in closes after the grace time (a reconnect or the next HTTP round keeps it open). */
  private idleRoom(r: Room): void {
    if (r.conns.size === 0 && !r.closed && !this.graceTimers.has(r)) {
      const t = setTimeout(() => {
        this.graceTimers.delete(r);
        if (r.conns.size === 0) void r.close();
      }, this.opts.closeGraceMs);
      t.unref();
      this.graceTimers.set(r, t);
    }
  }

  private cancelGrace(r: Room): void {
    const t = this.graceTimers.get(r);
    if (t) clearTimeout(t);
    this.graceTimers.delete(r);
  }

  /** What the connection may do right now: 'editor', 'reader', or why it must go. */
  access(c: Watched, keys: Set<string> = new Set(this.service.tokens().map((t) => t.id))): 'editor' | 'reader' | 'session' | 'gone' | 'forbidden' {
    const s = this.service;
    if (s.isLocked) return 'session';
    if (c.sid !== null) {
      const w = s.webSession(c.sid, false);
      if (w === null || w === 'idle' || w.session.tokenId !== c.principal.keyId) return 'session';
    } else if (!keys.has(c.principal.keyId)) return 'session';
    if (!s.users.user(c.principal.userId)) return 'session';
    const v = c.room.vaultId;
    if (!s.vaults.vault(v)) return 'gone';
    const note = s.vaults.store(v).getById(c.room.noteId);
    if (!note) return 'gone';
    if (!s.vaults.can(c.principal, v, note.path, 'read', note.id)) return 'forbidden';
    if (c.role === 'reader') return 'reader';
    return s.vaults.can(c.principal, v, note.path, 'overwrite', note.id) ? 'editor' : 'reader';
  }

  /** Closes connections whose rights changed (runs every `sweepMs`, so a revocation acts within a second). */
  sweep(): void {
    if (this.conns.size === 0) return;
    let keys: Set<string>;
    try {
      keys = new Set(this.service.tokens().map((t) => t.id));
    } catch {
      keys = new Set();
    }
    for (const c of [...this.conns]) {
      let a: ReturnType<CollabService['access']>;
      try {
        a = this.access(c, keys);
      } catch {
        a = 'gone';
      }
      if (a === 'session') c.close(CLOSE.session, 'signed out');
      else if (a === 'gone') c.close(CLOSE.gone, 'note gone');
      else if (a === 'forbidden') c.close(CLOSE.forbidden, 'no access');
      else if (a !== c.role) c.close(CLOSE.rights, 'rights changed');
      // Presence switched off (6.3): the others lose this person's cursor and name at once.
      else if (c.ids.size > 0 && c.hidden()) {
        const shown = [...c.ids].filter((id) => c.room.awareness.getStates().has(id));
        if (shown.length > 0) awarenessProtocol.removeAwarenessStates(c.room.awareness, shown, null);
      }
    }
  }

  private ping(): void {
    for (const c of [...this.conns]) {
      if (!c.alive) {
        this.detach(c);
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }

  /** Writes every open note and closes all connections (server shutdown). */
  async close(): Promise<void> {
    this.closing = true;
    clearInterval(this.sweepTimer);
    clearInterval(this.pingTimer);
    this.offDirectory();
    for (const c of [...this.conns]) c.close(1001, 'server stops');
    await Promise.all([...this.opening.values()].map((p) => p.catch(() => undefined)));
    await Promise.all([...this.rooms.values()].map((r) => r.close()));
    this.wss.close();
  }
}

/** The checks ws makes before it upgrades (method, Upgrade, Sec-WebSocket-Key and -Version). */
function validHandshake(req: IncomingMessage): boolean {
  if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket') return false;
  const key = req.headers['sec-websocket-key'];
  const version = req.headers['sec-websocket-version'];
  return typeof key === 'string' && /^[+/0-9A-Za-z]{22}==$/.test(key) && (version === '13' || version === '8');
}

function refuse(socket: Duplex, e: unknown): void {
  const status = e instanceof HttpError ? e.status : 500;
  const code = e instanceof HttpError ? e.code : 'error';
  const body = JSON.stringify({ error: code });
  if (socket.writable) socket.end(`HTTP/1.1 ${status} ${status === 404 ? 'Not Found' : status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Error'}\r\nconnection: close\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  socket.destroy();
}
