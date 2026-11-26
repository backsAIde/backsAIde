import { RPC_LIMITS, methodSpec, type Manifest, type PermissionSet } from '@backsaide/core';
import { VaultError6, type Principal } from '../app/vaults.js';
import type { Service } from '../service.js';
import { VaultError } from '../vault/vault.js';
import { NetError, gatedFetch, type NetDeps } from './net.js';
import { ExtError } from './rights.js';
import type { ExtStore } from './store.js';

/**
 * The server side of the extension call channel (6.9). Every method checks its right against the effective rights
 * (`perms`) and then goes through the normal services with the acting person, so the person's own rights and Claude
 * rules apply on top. Hidden notes look missing, as everywhere else.
 */

export interface Actor {
  principal: Principal;
  vaultId: string;
  extId: string;
  manifest: Manifest;
  perms: PermissionSet;
  /** 'page': the extension's page part through REST; 'guest': its server part from the sandbox. */
  via: 'page' | 'guest';
}

export interface AgentGate {
  list(userId: string, kind: string): Promise<string[]>;
  read(userId: string, kind: string, name: string): Promise<string>;
  write(userId: string, kind: string, name: string, content: string, createOnly?: boolean): Promise<void>;
}

export interface RpcDeps {
  service: Service;
  store: ExtStore;
  net: NetDeps;
  agent: AgentGate;
  /** Calls a handler of the server part (`server.call` from the page). */
  callServer(actor: Actor, name: string, args: unknown): Promise<unknown>;
  schedules: {
    list(actor: Actor): unknown;
    set(actor: Actor, args: Record<string, unknown>): Promise<unknown>;
    runNow(actor: Actor, id: string): Promise<unknown>;
  };
  log(actor: Actor, msg: string): void;
  /** May requests carry this person's secrets when Claude acts (the person's switch, off by default)? */
  claudeSecrets(userId: string, extId: string): boolean;
}

function obj(x: unknown): Record<string, unknown> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new ExtError('bad_request');
  return x as Record<string, unknown>;
}

function str(o: Record<string, unknown>, key: string, max = 1000, allowEmpty = false): string {
  const v = o[key];
  if (typeof v !== 'string' || v.length > max || (!allowEmpty && v === '')) throw new ExtError('bad_request', `bad ${key}`);
  return v;
}

const AGENT_KINDS = new Set(['skills', 'commands', 'agents']);

export async function runRpc(deps: RpcDeps, actor: Actor, method: string, rawArgs: unknown): Promise<unknown> {
  const spec = methodSpec(method);
  if (!spec || spec.side !== 'server' || (actor.via === 'guest' && !spec.guest)) throw new ExtError('denied', 'unknown method');
  const { service, store } = deps;
  const { principal: p, vaultId: v, perms } = actor;
  const args = rawArgs === null || rawArgs === undefined ? {} : obj(rawArgs);
  const notes = service.notes;
  const need = spec.need;
  if (need.right !== 'none' && need.right !== 'notes:read' && need.right !== 'notes:write' && need.right !== 'net' && need.right !== 'server' && !perms.has(need.right)) throw new ExtError('denied', `needs ${need.right}`);
  try {
    switch (method) {
      case 'notes.list': {
        if (!perms.readsAny()) throw new ExtError('denied', 'needs notes:read');
        const folder = typeof args.folder === 'string' ? args.folder.replace(/^\/+|\/+$/g, '') : '';
        return notes
          .list(p, v)
          .filter((n) => !n.deleted && perms.canRead(n.path) && (folder === '' || n.path === folder || n.path.startsWith(`${folder}/`)))
          .slice(0, 5000)
          .map((n) => ({ path: n.path, rev: n.rev, updatedAt: n.updatedAt }));
      }
      case 'notes.read': {
        const n = notes.read(p, v, str(args, 'path', 1000));
        // Outside the extension's folders the note is "not there", the same as a note the person cannot read.
        if (!n || n.deleted || !perms.canRead(n.path)) throw new ExtError('not_found');
        return { path: n.path, content: n.content, rev: n.rev };
      }
      case 'notes.write': {
        const path = str(args, 'path', 1000);
        const content = str(args, 'content', 5 * 1024 * 1024, true);
        const base = args.baseRev === null || args.baseRev === undefined ? null : typeof args.baseRev === 'number' && Number.isInteger(args.baseRev) && args.baseRev >= 0 ? args.baseRev : -1;
        if (base === -1) throw new ExtError('bad_request', 'bad baseRev');
        const cur = notes.read(p, v, path);
        if (!perms.canWrite(path) || (cur && !perms.canWrite(cur.path))) throw new ExtError('denied', 'outside the extension folders');
        const r = await notes.write(p, v, path, content, base);
        if (!r.ok) throw new ExtError('conflict');
        return { path: r.note.path, rev: r.note.rev };
      }
      case 'notes.append': {
        const path = str(args, 'path', 1000);
        const text = str(args, 'text', 1024 * 1024, true);
        const cur = notes.read(p, v, path);
        if (!perms.canWrite(path) || (cur && !perms.canWrite(cur.path))) throw new ExtError('denied', 'outside the extension folders');
        const n = await notes.append(p, v, path, text);
        return { path: n.path, rev: n.rev };
      }
      case 'index.tags':
      case 'index.tasks':
      case 'index.backlinks': {
        const idx = service.vaults.index(v);
        const both = (n: { id: string; path: string }): boolean => perms.canRead(n.path) && service.vaults.can(p, v, n.path, 'read', n.id);
        if (method === 'index.tags') return idx.tags(both);
        if (method === 'index.tasks') return idx.tasks(both).slice(0, 5000);
        const n = notes.read(p, v, str(args, 'path', 1000));
        if (!n || !both(n)) throw new ExtError('not_found');
        return idx.backlinks(n.id, both).map((b) => ({ path: b.path, lines: b.links.map((l) => l.line) }));
      }
      case 'storage.get':
      case 'storage.set':
      case 'storage.delete':
      case 'storage.keys':
        return await storage(store, actor, method, args);
      case 'settings.get': {
        const d = await store.data(v, actor.extId);
        const mine = d.settings[p.userId] ?? {};
        return Object.fromEntries(actor.manifest.contributes.settings.map((s) => [s.key, Object.hasOwn(mine, s.key) ? mine[s.key] : s.default]));
      }
      case 'net.fetch':
        try {
          // Review 6.9c (observation 1): a command Claude runs causes requests with the person's secrets only when the
          // person allowed it for this extension.
          const secretOf = (n: string): Promise<string | null> => (p.claude && !deps.claudeSecrets(p.userId, actor.extId) ? Promise.reject(new NetError('Claude may not use secrets of this extension')) : store.secretValue(p.userId, n));
          return await gatedFetch(args, { host: (h) => perms.net(h), secret: (n, h) => perms.secret(n, h) }, secretOf, deps.net);
        } catch (e) {
          if (e instanceof NetError) throw new ExtError('denied', e.message);
          throw e;
        }
      case 'server.call': {
        if (!actor.manifest.entries.server) throw new ExtError('not_found');
        return await deps.callServer(actor, str(args, 'name', 40), args.args ?? null);
      }
      case 'agent.list':
      case 'agent.read':
      case 'agent.write': {
        const kind = str(args, 'kind', 20);
        if (!AGENT_KINDS.has(kind)) throw new ExtError('bad_request', 'bad kind');
        if (method === 'agent.list') return await deps.agent.list(p.userId, kind);
        const name = str(args, 'name', 80);
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(name) || name.includes('..')) throw new ExtError('bad_request', 'bad name');
        if (method === 'agent.read') return await deps.agent.read(p.userId, kind, name);
        // 7.1: `create: true` never replaces what is there (conflict), e.g. the person's own skill of the same name.
        await deps.agent.write(p.userId, kind, name, str(args, 'content', 256 * 1024, true), args.create === true);
        return true;
      }
      case 'schedule.list':
        return deps.schedules.list(actor);
      case 'schedule.set':
        return await deps.schedules.set(actor, args);
      case 'schedule.runNow':
        return await deps.schedules.runNow(actor, str(args, 'id', 40));
      case 'log':
        // Never into the admin's audit log (review 6.9, R69-2/3): that log holds no contents, and an extension must not
        // be able to push security entries out of it. Messages go nowhere but the development console (BSA_EXT_DEBUG=1).
        deps.log(actor, str(args, 'msg', 2000, true));
        return true;
      default:
        throw new ExtError('denied', 'unknown method');
    }
  } catch (e) {
    if (e instanceof VaultError6) throw new ExtError(e.code === 'not_found' ? 'not_found' : e.code === 'forbidden' ? 'denied' : 'bad_request');
    if (e instanceof VaultError) throw new ExtError('bad_request', 'invalid path');
    throw e;
  }
}

/**
 * The data store of an extension in a vault, one part per person (an extension could otherwise hand what it read
 * for one person to another person through its store).
 */
async function storage(store: ExtStore, actor: Actor, method: string, args: Record<string, unknown>): Promise<unknown> {
  const { vaultId: v, extId } = actor;
  // A Claude connection has its own part (review 6.9, R69-1): its rules are narrower than the person's, so it must not
  // read what the extension kept while acting for the person.
  const u = actor.principal.claude ? `${actor.principal.userId}:claude:${actor.principal.keyId}` : actor.principal.userId;
  const part = (d: { data: Record<string, unknown> }): Record<string, unknown> => {
    const x = Object.hasOwn(d.data, u) ? d.data[u] : undefined;
    return x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : Object.create(null) as Record<string, unknown>;
  };
  if (method === 'storage.keys') return Object.keys(part(await store.data(v, extId))).sort();
  const key = str(args, 'key', RPC_LIMITS.storageKey);
  if (method === 'storage.get') {
    const mine = part(await store.data(v, extId));
    return Object.hasOwn(mine, key) ? mine[key] : null;
  }
  const text = method === 'storage.set' ? JSON.stringify(args.value ?? null) : 'null';
  if (Buffer.byteLength(text) > RPC_LIMITS.storageValue) throw new ExtError('limit', 'value too large');
  await store.changeData(v, extId, (d) => {
    const mine = part(d);
    if (method === 'storage.delete') delete mine[key];
    else {
      if (!Object.hasOwn(mine, key) && Object.keys(mine).length >= RPC_LIMITS.storageKeys) throw new ExtError('limit', 'too many keys');
      Object.defineProperty(mine, key, { value: JSON.parse(text) as unknown, enumerable: true, writable: true, configurable: true });
      if (Buffer.byteLength(JSON.stringify(mine)) > RPC_LIMITS.storageTotal) throw new ExtError('limit', 'store full');
    }
    Object.defineProperty(d.data, u, { value: mine, enumerable: true, writable: true, configurable: true });
  });
  return true;
}
