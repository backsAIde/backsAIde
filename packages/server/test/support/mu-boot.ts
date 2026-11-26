import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHttpServer } from '../../src/http.js';
import { hotp, unbase32 } from '../../src/mfa.js';
import { mcpHandler } from '../../src/mcp.js';
import { Service } from '../../src/service.js';

/** A server with the owner and helpers to add members (copy of the boot in multiuser.test.ts, for the 6.5 tests). */


export interface Client {
  token: string;
  device: string;
  userId: string;
}

export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

export async function muBoot() {
  const dir = await mkdtemp(join(tmpdir(), 'bsa-65-'));
  const clock = { t: 1_800_000_000_000 };
  const service = new Service({ dataDir: dir, mfaNow: () => clock.t });
  const first = await service.initialize('Laptop');
  const srv = createHttpServer(service, mcpHandler(service));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const secrets = new Map<string, string>();
  const call = async (c: Client | null, method: string, path: string, body?: unknown): Promise<Reply> => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(c ? { authorization: `Bearer ${c.token}`, 'x-device': c.device } : {}),
        ...(c && secrets.has(c.device) ? { 'x-device-secret': secrets.get(c.device) as string } : {}),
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
  /** 6.8: a request whose answer is kept as bytes (exports), with the same headers as `call`. */
  const raw = async (c: Client | null, method: string, path: string, body?: Uint8Array, extra: Record<string, string> = {}): Promise<{ status: number; headers: Headers; bytes: Uint8Array }> => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(c ? { authorization: `Bearer ${c.token}`, 'x-device': c.device } : {}),
        ...(c && secrets.has(c.device) ? { 'x-device-secret': secrets.get(c.device) as string } : {}),
        ...extra,
      },
      ...(body === undefined ? {} : { body: Buffer.from(body) }),
    });
    return { status: res.status, headers: res.headers, bytes: new Uint8Array(await res.arrayBuffer()) };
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
  const close = (): Promise<void> => new Promise((r) => srv.close(() => r()));
  return { dir, base, service, call, raw, owner, member, clock, close };
}

export type MuBooted = Awaited<ReturnType<typeof muBoot>>;
