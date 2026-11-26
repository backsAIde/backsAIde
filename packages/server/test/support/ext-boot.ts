import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Catalog } from '../../src/ext/catalog.js';
import type { ExtOptions } from '../../src/ext/service.js';
import { createHttpServer } from '../../src/http.js';
import { hotp, unbase32 } from '../../src/mfa.js';
import { mcpHandler } from '../../src/mcp.js';
import { Service } from '../../src/service.js';

/**
 * A server for the extension tests (6.9): the owner, members with their second factor, device keys and browser
 * sessions (the confirmations are browser-only), and an own extension catalogue.
 */


export interface Who {
  token: string;
  device: string;
  userId: string;
  /** Cookie header of a browser session (after `browser()`). */
  cookie?: string;
  mfa?: Buffer;
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

export interface TestExtension {
  manifest: Record<string, unknown>;
  server?: string;
}

export async function extBoot(extensions: TestExtension[], opts: Omit<ExtOptions, 'catalog'> = {}, idle: { webIdleMs?: number; webIdleTermMs?: number } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-69-'));
  const clock = { t: 1_800_000_000_000 };
  const catalog = new Catalog(extensions.map((e) => ({ manifest: e.manifest, server: e.server ?? null })));
  // 7.1: the free-memory guard is off in tests unless a test sets it (a busy test machine must not refuse sessions).
  // 7.2: idle tests shorten the browser sessions' idle limits.
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t, ...idle, ext: { scheduleTickMs: 0, ...opts, term: { minFreeMb: 0, ...opts.term }, catalog } });
  const first = await service.initialize('Laptop');
  if (!first) throw new Error('no first key');
  const srv = createHttpServer(service, mcpHandler(service));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const secrets = new Map<string, string>();
  const call = async (c: Who | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Reply> => {
    const viaCookie = c?.cookie !== undefined && !extra.authorization;
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(c && !viaCookie ? { authorization: `Bearer ${c.token}`, 'x-device': c.device } : {}),
        ...(c && !viaCookie && secrets.has(c.device) ? { 'x-device-secret': secrets.get(c.device) as string } : {}),
        ...(viaCookie ? { cookie: c.cookie as string, origin: base } : {}),
        ...extra,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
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
  const owner: Who = { token: first.token, device: 'a'.repeat(32), userId: service.users.owner().id };
  let devices = 0;
  const member = async (name: string): Promise<Who> => {
    const made = await service.createUser(name, 'member');
    const device = (++devices).toString(16).padStart(32, '1');
    const paired = await call(null, 'POST', '/v2/pair', { code: made.pairing.code, label: `Handy ${name}` });
    assert.equal(paired.status, 201);
    const c: Who = { token: paired.body.token as string, device, userId: made.id };
    const begin = await call(c, 'POST', '/v2/mfa/begin');
    c.mfa = unbase32(begin.body.secret as string);
    const act = await call(c, 'POST', '/v2/mfa/activate', { code: hotp(c.mfa, Math.floor(clock.t / 30000)) });
    assert.equal(act.status, 200);
    clock.t += 30_000;
    return c;
  };
  /** The same person as a signed-in browser (cookie). */
  const browser = async (c: Who): Promise<Who> => {
    clock.t += 30_000;
    const code = c.mfa ? hotp(c.mfa, Math.floor(clock.t / 30000)) : undefined;
    const r = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: c.token, ...(code ? { code } : {}) }) });
    assert.equal(r.status, 200, `browser login ${r.status}`);
    const cookie = r.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
    return { ...c, cookie };
  };
  const vaultOf = (userId: string): string => service.personalVault(userId);
  /** Owner (browser) switches the restricted mode off and an extension on with its declared rights. */
  const enable = async (who: Who, vault: string, id: string): Promise<Reply> => {
    const r1 = await call(who, 'PUT', `/v3/vaults/${vault}/extensions/restricted`, { on: false });
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    const m = extensions.find((e) => e.manifest.id === id)?.manifest;
    return call(who, 'PUT', `/v3/vaults/${vault}/extensions/${id}`, { enabled: true, permissions: m?.permissions ?? [] });
  };
  const rpc = (who: Who, vault: string, id: string, method: string, args: unknown): Promise<Reply> => call(who, 'POST', `/v3/vaults/${vault}/ext/${id}/rpc`, { method, args });
  const close = async (): Promise<void> => {
    await new Promise<void>((r) => srv.close(() => r()));
    await service.close();
  };
  return { dir, base, srv, service, call, owner, member, browser, vaultOf, enable, rpc, clock, close };
}

export type ExtBooted = Awaited<ReturnType<typeof extBoot>>;
