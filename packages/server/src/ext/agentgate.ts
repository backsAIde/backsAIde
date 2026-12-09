import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TOOLS } from '../api/mcp/tools.js';
import { tokenKeyId } from '../crypto/keystore.js';
import type { Service } from '../service.js';
import { ExtError } from './rights.js';
import type { ExtStore } from './store.js';

/**
 * The agent gateway (7.1, Agenten-Cockpit): how Claude Code in a person's terminal reaches that person's notes.
 *
 * A second HTTP listener of the server on 127.0.0.1 only (default port 8790, BSA_AGENT_PORT), opened at boot. It serves
 * exactly the MCP endpoint `/mcp` (no web page, no sign-in, no REST) and only while the server is unlocked.
 *
 * Two secrets per person (review 7.1, findings 1 and 2):
 * - the **gate secret** (`bsa-agent-…`) is what Claude Code gets in its MCP configuration in the person's HOME. It is
 *   not a key of the key store: it cannot open a user key or the master key, it does not work on the main listener, the
 *   web sign-in or OAuth, and it cannot unlock a locked server. Copied out of the machine it is worthless.
 * - the **agent key** is a "Für Claude" key of the person (label "Agenten-Cockpit", revocable in the device list). It
 *   lives only in the encrypted extension state; the gateway puts it into the request in place of the gate secret. It
 *   never leaves the server process and is refused everywhere but here (defence in depth).
 *
 * Forwarded-for headers, cookies and Origin are dropped: behind a reverse proxy the server believes forwarded headers
 * from loopback, and an agent on the same machine must not fake its address (wrong-try counting).
 */

export const AGENT_MCP_FILE = 'backsaide-mcp.json';
export const AGENT_KEY_LABEL = 'Agenten-Cockpit';
export const RECHNER_KEY_LABEL = 'Claude auf meinem Rechner';
/** 7.3: what the device key of a Rechner-Agent may reach. */
export const RECHNER_KEY_PATHS: ReadonlySet<string> = new Set(['/v3/ext/rechner', '/v3/me/rechner', '/v3/me/rechner/register', '/v3/me/rechner/abmelden']);
/** 7.3: a paired device may become a Rechner-Agent only this long after it was first seen. */
export const RECHNER_REGISTER_MS = 10 * 60_000;
export const DEFAULT_AGENT_PORT = 8790;
const GATE_PREFIX = 'bsa-agent-';

/** The key id a request's bearer token names, or null. */
export function bearerKeyId(req: IncomingMessage): string | null {
  const h = req.headers.authorization;
  if (typeof h !== 'string' || !h.startsWith('Bearer ')) return null;
  return tokenKeyId(h.slice(7).trim());
}

function bearer(req: IncomingMessage): string | null {
  const h = req.headers.authorization;
  return typeof h === 'string' && h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The MCP tools a scheduled run (nobody watching) may use without asking: the read-only ones. */
export function readOnlyToolsArg(): string[] {
  return TOOLS.filter((t) => t.readOnly).map((t) => `mcp__backsaide__${t.name}`);
}

/**
 * Opens the loopback listener at boot (it holds the port even while the server is locked, so no other process of the
 * machine takes it). `forward` is the server's own request handler. Port 0 picks a free one (tests). Sets
 * `service.agentGateway` to the real port.
 */
export async function startAgentListener(service: Service, port: number, forward: (req: IncomingMessage, res: ServerResponse) => void): Promise<Server> {
  const srv = createServer((req, res) => {
    const refuse = (status: number, code: string): void => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ error: code }));
    };
    if (service.isLocked) return refuse(503, 'locked');
    let gate: AgentGate;
    try {
      gate = service.ext.agentGate;
    } catch {
      return refuse(503, 'locked');
    }
    gate.handle(req, res, forward, refuse);
  });
  srv.requestTimeout = 10 * 60 * 1000;
  srv.headersTimeout = 30_000;
  await new Promise<void>((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => {
      srv.off('error', reject);
      resolve();
    });
  });
  service.agentGateway = { port: (srv.address() as AddressInfo).port };
  srv.on('close', () => {
    if (service.agentGateway?.port === (srv.address() as AddressInfo | null)?.port) service.agentGateway = null;
  });
  return srv;
}

export class AgentGate {
  private readonly via = new WeakSet<IncomingMessage>();
  /** One key making at a time per person (review 7.1, finding 3). */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly service: Service,
    private readonly store: ExtStore,
  ) {}

  /** A gateway is listening, so terminals can get the notes. */
  get enabled(): boolean {
    return (this.service.agentGateway?.port ?? 0) > 0;
  }

  get url(): string {
    return `http://127.0.0.1:${this.service.agentGateway?.port ?? 0}/mcp`;
  }

  /** One request on the gateway: only /mcp, only a known gate secret, which is swapped for the person's agent key. */
  handle(req: IncomingMessage, res: ServerResponse, forward: (req: IncomingMessage, res: ServerResponse) => void, refuse: (status: number, code: string) => void): void {
    let path = '';
    try {
      path = new URL(req.url ?? '/', 'http://local').pathname;
    } catch {
      // stays empty
    }
    if (path !== '/mcp') return refuse(404, 'not_found');
    for (const h of Object.keys(req.headers)) {
      if (h.startsWith('x-forwarded') || h === 'forwarded' || h === 'x-real-ip' || h === 'cookie' || h === 'origin') delete req.headers[h];
    }
    const secret = bearer(req);
    const rec = secret && secret.startsWith(GATE_PREFIX) ? Object.values(this.store.state.agentKeys).find((k) => typeof k.gate === 'string' && same(k.gate, secret)) : undefined;
    if (!rec) return refuse(401, 'agent_key_required');
    req.headers.authorization = `Bearer ${rec.token}`;
    this.via.add(req);
    forward(req, res);
  }

  isAgentKey(keyId: string): boolean {
    return Object.values(this.store.state.agentKeys).some((k) => k.keyId === keyId);
  }

  /** 8.0.0: a key Claude uses inside the Agenten-Cockpit (server sessions, or the person's computer). */
  isCockpitKey(keyId: string): boolean {
    return this.isAgentKey(keyId) || Object.values(this.store.state.rechnerDevices).some((r) => r.mcpKeyId === keyId);
  }

  /**
   * For the main listener and the WebSocket upgrades: an agent key is only good through the gateway. 7.3: the device
   * key of a Rechner-Agent is good only for its own channel and its own status (review 7.3, findings 2 and 6: a key
   * lying on a PC must not open the notes or the account).
   */
  refusedHere(req: IncomingMessage): boolean {
    const keyId = bearerKeyId(req);
    if (keyId === null) return false;
    if (this.isRechner(keyId)) {
      let path = '';
      try {
        path = new URL(req.url ?? '/', 'http://local').pathname;
      } catch {
        // stays empty
      }
      return !RECHNER_KEY_PATHS.has(path);
    }
    return this.isAgentKey(keyId) && !this.via.has(req);
  }

  /**
   * The person's gate secret: the stored one while the agent key behind it is still valid, else a new agent key and a
   * new gate secret (first start, or the person revoked the key). Serialised per person, so two starts at once make
   * one key; a replaced key is revoked.
   */
  ensureKey(userId: string): Promise<string> {
    const run = (this.locks.get(userId) ?? Promise.resolve()).then(() => this.ensureKeyNow(userId));
    const tail = run.catch(() => undefined);
    this.locks.set(userId, tail);
    void tail.then(() => {
      if (this.locks.get(userId) === tail) this.locks.delete(userId);
    });
    return run;
  }

  private async ensureKeyNow(userId: string): Promise<string> {
    const rec = Object.hasOwn(this.store.state.agentKeys, userId) ? this.store.state.agentKeys[userId] : undefined;
    let valid = false;
    try {
      valid = rec !== undefined && this.service.tokens().some((t) => t.id === rec.keyId);
    } catch {
      valid = false;
    }
    if (rec && valid && typeof rec.gate === 'string') return rec.gate;
    const made = await this.service.addToken(AGENT_KEY_LABEL, { mcp: true, preapproved: true, userId });
    const gate = `${GATE_PREFIX}${randomBytes(32).toString('base64url')}`;
    await this.store.update((s) => {
      Object.defineProperty(s.agentKeys, userId, { value: { keyId: made.id, token: made.token, gate }, enumerable: true, writable: true, configurable: true });
    });
    // A still valid older key (record without a gate secret) goes, so no key of the cockpit is left unaccounted for.
    // A key the server renews itself: no new user key for that (review of 8.2.0, L4).
    if (rec && valid) await this.service.replaceServerKey(rec.keyId).catch(() => undefined);
    await this.store.audit({ user: userId, ext: '', vault: '', what: 'agent.key', detail: rec ? 'renewed' : 'made' });
    return gate;
  }

  // ---- 7.3: Rechner-Agent keys ----

  /** Is this device key the key of a Rechner-Agent (registered right after its pairing)? */
  isRechner(keyId: string): boolean {
    return Object.hasOwn(this.store.state.rechnerDevices, keyId);
  }

  /** 9.1.0: has this person a Rechner-Agent paired (whether it is connected right now or not)? */
  hasRechner(userId: string): boolean {
    return Object.values(this.store.state.rechnerDevices).some((r) => r.userId === userId);
  }

  rechnerOwner(keyId: string): string | null {
    return Object.hasOwn(this.store.state.rechnerDevices, keyId) ? (this.store.state.rechnerDevices[keyId]?.userId ?? null) : null;
  }

  /** Serialised per device key (two starts at once make one notes key). */
  private serial<T>(lock: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.locks.get(lock) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => undefined);
    this.locks.set(lock, tail);
    void tail.then(() => {
      if (this.locks.get(lock) === tail) this.locks.delete(lock);
    });
    return run;
  }

  /**
   * Makes a freshly paired device key the key of a Rechner-Agent (review 7.3, finding 2): only a key whose device was
   * first seen within the last ten minutes and that is no Claude or reserve key. From then on the key works only for the
   * Rechner channel and its status. Its own "Für Claude" key for the notes is made with it (finding 3).
   */
  registerRechner(keyId: string, userId: string, firstSeen: number | null, now = Date.now()): Promise<void> {
    return this.serial(`rechner:${keyId}`, async () => {
      if (this.isRechner(keyId)) return;
      if (firstSeen === null || now - firstSeen > RECHNER_REGISTER_MS) throw new ExtError('denied', 'not_fresh');
      const made = await this.service.addToken(RECHNER_KEY_LABEL, { mcp: true, preapproved: true, userId });
      await this.store.update((s) => {
        Object.defineProperty(s.rechnerDevices, keyId, { value: { userId, mcpKeyId: made.id, mcpToken: made.token }, enumerable: true, writable: true, configurable: true });
      });
      await this.store.audit({ user: userId, ext: '', vault: '', what: 'agent.key', detail: 'rechner registered' });
    });
  }

  /** The notes key of this Rechner-Agent; a revoked one is made again (the device key itself must still be valid). */
  rechnerToken(keyId: string): Promise<string> {
    return this.serial(`rechner:${keyId}`, async () => {
      const rec = Object.hasOwn(this.store.state.rechnerDevices, keyId) ? this.store.state.rechnerDevices[keyId] : undefined;
      if (!rec) throw new ExtError('denied', 'not_a_rechner');
      const ids = new Set(this.service.tokens().map((t) => t.id));
      if (!ids.has(keyId)) throw new ExtError('denied', 'revoked');
      if (ids.has(rec.mcpKeyId)) return rec.mcpToken;
      const made = await this.service.addToken(RECHNER_KEY_LABEL, { mcp: true, preapproved: true, userId: rec.userId });
      await this.store.update((s) => {
        Object.defineProperty(s.rechnerDevices, keyId, { value: { userId: rec.userId, mcpKeyId: made.id, mcpToken: made.token }, enumerable: true, writable: true, configurable: true });
      });
      await this.store.audit({ user: rec.userId, ext: '', vault: '', what: 'agent.key', detail: 'rechner notes key renewed' });
      return made.token;
    });
  }

  /**
   * A Rechner-Agent goes: its notes key is revoked with it (finding 3), the device key too when the agent asked for it
   * (`rechner trennen`). Also called for device keys that were revoked elsewhere (sweep).
   */
  forgetRechner(keyId: string, revokeDevice: boolean): Promise<void> {
    return this.serial(`rechner:${keyId}`, async () => {
      const rec = Object.hasOwn(this.store.state.rechnerDevices, keyId) ? this.store.state.rechnerDevices[keyId] : undefined;
      if (!rec) return;
      await this.store.update((s) => {
        delete s.rechnerDevices[keyId];
        if (s.rechnerFirst?.[rec.userId] === keyId) delete s.rechnerFirst[rec.userId];
      });
      // The notes key only the server held goes without a new user key; the device key (a person's step) changes it.
      await this.service.replaceServerKey(rec.mcpKeyId).catch(() => undefined);
      if (revokeDevice) await this.service.revokeToken(keyId).catch(() => undefined);
      await this.store.audit({ user: rec.userId, ext: '', vault: '', what: 'agent.key', detail: 'rechner removed' });
    });
  }

  /** Rechner-Agents whose device key is gone (revoked, person deleted): their notes keys go too. */
  async sweepRechner(): Promise<void> {
    let ids: Set<string>;
    try {
      ids = new Set(this.service.tokens().map((t) => t.id));
    } catch {
      return;
    }
    for (const keyId of Object.keys(this.store.state.rechnerDevices)) if (!ids.has(keyId)) await this.forgetRechner(keyId, false).catch(() => undefined);
  }

  /**
   * 8.7.0: the person's Rechner-Agents in the order a new cockpit session tries them: the one the person put first,
   * then the others in pairing order (oldest first). Owner's decision 06.12.2026: Surface first, then the Werkstatt-PC.
   */
  rechnerOrder(userId: string): string[] {
    const mine = Object.entries(this.store.state.rechnerDevices).filter(([, r]) => r.userId === userId).map(([k]) => k);
    const first = this.store.state.rechnerFirst?.[userId];
    return first !== undefined && mine.includes(first) ? [first, ...mine.filter((k) => k !== first)] : mine;
  }

  /** 8.7.0: puts one of the person's own Rechner-Agents first (null: back to pairing order). */
  async setRechnerFirst(userId: string, keyId: string | null): Promise<void> {
    if (keyId !== null && this.rechnerOwner(keyId) !== userId) throw new ExtError('not_found');
    await this.store.update((s) => {
      const m = s.rechnerFirst ?? (Object.create(null) as Record<string, string>);
      if (keyId === null) delete m[userId];
      else Object.defineProperty(m, userId, { value: keyId, enumerable: true, writable: true, configurable: true });
      s.rechnerFirst = m;
    });
    await this.store.audit({ user: userId, ext: '', vault: '', what: 'agent.key', detail: keyId === null ? 'rechner order reset' : 'rechner put first' });
  }

  /** The MCP configuration Claude Code gets with `--mcp-config` (server "backsaide", HTTP, the person's gate secret). */
  /** 8.0.0: `extra` are the person's further MCP servers (backsAIde wins a name clash; names are checked anyway). */
  config(gate: string, extra: Record<string, unknown> = {}): string {
    return `${JSON.stringify({ mcpServers: { ...extra, backsaide: { type: 'http', url: this.url, headers: { Authorization: `Bearer ${gate}` } } } }, null, 2)}\n`;
  }
}
