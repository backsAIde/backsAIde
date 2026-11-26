/**
 * Test helpers for real-time collaboration (6.2): a server with users (as in multiuser.test.ts) and a Node Yjs client
 * that speaks the collab protocol over `ws`, like the web page does. Not part of the shipped bundle.
 */
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import WebSocket from 'ws';
import { createHttpServer } from '../../src/http.js';
import { mcpHandler } from '../../src/mcp.js';
import { hotp, unbase32 } from '../../src/mfa.js';
import { Service } from '../../src/service.js';
import type { CollabOptions } from '../../src/collab/service.js';


export interface Client {
  token: string;
  device: string;
  userId: string;
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

export const FAST: Partial<CollabOptions> = { batchMs: 20, flushMs: 40, flushMaxMs: 200, sweepMs: 50, closeGraceMs: 100, versionPauseMs: 300 };

export async function boot(collab: Partial<CollabOptions> = FAST) {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-collab-'));
  const clock = { t: 1_800_000_000_000 };
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t, collab });
  const first = await service.initialize('Laptop');
  const srv = createHttpServer(service, mcpHandler(service));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const secrets = new Map<string, string>();
  const headers = (c: Client | null): Record<string, string> => ({
    ...(c ? { authorization: `Bearer ${c.token}`, 'x-device': c.device } : {}),
    ...(c && secrets.has(c.device) ? { 'x-device-secret': secrets.get(c.device) as string } : {}),
  });
  const call = async (c: Client | null, method: string, path: string, body?: unknown): Promise<Reply> => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers(c) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const issued = res.headers.get('x-device-secret');
    if (c && issued) secrets.set(c.device, issued);
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      /* not JSON */
    }
    return { status: res.status, body: parsed };
  };
  if (!first) throw new Error('no first key');
  const owner: Client = { token: first.token, device: 'a'.repeat(32), userId: service.users.owner().id };
  let devices = 0;
  const member = async (name: string): Promise<Client> => {
    const made = await service.createUser(name, 'member');
    const device = (++devices).toString(16).padStart(32, '1');
    const paired = await call(null, 'POST', '/v2/pair', { code: made.pairing.code, label: `Handy ${name}` });
    assert.equal(paired.status, 201);
    const c: Client = { token: paired.body.token as string, device, userId: made.id };
    const begin = await call(c, 'POST', '/v2/mfa/begin');
    const act = await call(c, 'POST', '/v2/mfa/activate', { code: hotp(unbase32(begin.body.secret as string), Math.floor(clock.t / 30000)) });
    assert.equal(act.status, 200);
    clock.t += 30_000;
    return c;
  };
  const close = async (): Promise<void> => {
    await service.close();
    await new Promise<void>((r) => srv.close(() => r()));
  };
  return { dir, base, port, service, call, owner, member, headers, close, clock };
}

export type Booted = Awaited<ReturnType<typeof boot>>;

const peers = new Set<TestPeer>();

/** Ends every peer still around (their awareness timers would keep the test process alive). */
export function destroyPeers(): void {
  for (const p of [...peers]) p.destroy();
}

/** A Node client of the collab socket: a Y.Doc, its awareness, and the raw socket for attacks. */
export class TestPeer {
  readonly doc = new Y.Doc();
  readonly text = this.doc.getText('body');
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  ws: WebSocket | null = null;
  hello: Record<string, unknown> | null = null;
  synced = false;
  closeCode = 0;
  closedAt = 0;
  status = 0;
  private readonly onUpdate = (u: Uint8Array, origin: unknown): void => {
    if (origin !== this) this.sendRaw(msg(0, (e) => syncProtocol.writeUpdate(e, u)));
  };

  constructor(
    private readonly b: Booted,
    private readonly c: Client,
    private readonly vaultId: string,
    private readonly noteId: string,
  ) {
    peers.add(this);
    this.doc.on('update', this.onUpdate);
    this.awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === this) return;
      this.sendRaw(msg(1, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, added.concat(updated, removed)))));
    });
  }

  /** Connects; resolves with 101 when synced, or with the HTTP status of a refused upgrade. */
  connect(extra: Record<string, string> = {}): Promise<number> {
    this.synced = false;
    this.closeCode = 0;
    this.status = 0;
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${this.b.port}/v3/vaults/${this.vaultId}/notes/${this.noteId}/collab`, { headers: { ...this.b.headers(this.c), ...extra } });
      ws.binaryType = 'nodebuffer';
      this.ws = ws;
      ws.on('unexpected-response', (_req, res) => {
        this.status = res.statusCode ?? 0;
        resolve(this.status);
      });
      ws.on('error', () => undefined);
      ws.on('open', () => {
        this.status = 101;
        ws.send(msg(0, (e) => syncProtocol.writeSyncStep1(e, this.doc)));
        if (this.awareness.getLocalState() !== null) ws.send(msg(1, (e) => encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]))));
      });
      ws.on('message', (data: Buffer) => {
        const dec = decoding.createDecoder(new Uint8Array(data));
        const type = decoding.readVarUint(dec);
        if (type === 100) {
          this.hello = JSON.parse(decoding.readVarString(dec)) as Record<string, unknown>;
          return;
        }
        if (type === 0) {
          const enc = encoding.createEncoder();
          encoding.writeVarUint(enc, 0);
          const t = syncProtocol.readSyncMessage(dec, enc, this.doc, this);
          if (encoding.length(enc) > 1) this.sendRaw(encoding.toUint8Array(enc));
          if (t === syncProtocol.messageYjsSyncStep2 && !this.synced) {
            this.synced = true;
            resolve(101);
          }
        } else if (type === 1) awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(dec), this);
      });
      ws.on('close', (code) => {
        this.closeCode = code;
        this.closedAt = Date.now();
        if (this.ws === ws) this.ws = null;
        resolve(this.status);
      });
    });
  }

  sendRaw(m: Uint8Array): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(m);
  }

  sendUpdate(u: Uint8Array): void {
    this.sendRaw(msg(0, (e) => syncProtocol.writeUpdate(e, u)));
  }

  disconnect(): void {
    this.ws?.close();
    this.ws = null;
  }

  /** Resolves with the close code once the socket is closed. */
  closed(): Promise<number> {
    const ws = this.ws;
    if (!ws) return Promise.resolve(this.closeCode);
    return new Promise((r) => ws.once('close', (code) => r(code)));
  }

  destroy(): void {
    peers.delete(this);
    this.disconnect();
    this.awareness.destroy();
    this.doc.destroy();
  }
}

export function msg(type: number, write: (e: encoding.Encoder) => void): Uint8Array {
  const e = encoding.createEncoder();
  encoding.writeVarUint(e, type);
  write(e);
  return encoding.toUint8Array(e);
}

export async function until(check: () => boolean, ms = 5000, what = 'condition'): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
