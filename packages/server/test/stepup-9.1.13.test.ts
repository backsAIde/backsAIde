import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STEP_UP_MS } from '../src/app/keys.js';
import { createHttpServer } from '../src/http.js';
import { hotp, unbase32 } from '../src/mfa.js';
import { Service } from '../src/service.js';

/**
 * 9.1.13 (security review): one fresh code lets a browser sign-in start Claude on the computer without another only for
 * 30 minutes (also with the idle sign-out switched off), only for the same factor (a new setup ends it), only for the
 * same person and key, and never without the factor or without a browser sign-in.
 */

const servers: { close(): void }[] = [];
after(() => servers.forEach((s) => s.close()));

test('step-up grant: 30 minutes, bound to the factor, the sign-in, person and key', async () => {
  const clock = { t: 1_800_000_000_000 };
  const web = { t: 1_800_000_000_000 };
  const service = new Service({ dataDir: await mkdtemp(join(tmpdir(), 'bsa-stepup913-')), mfaNow: () => clock.t, webNow: () => web.t });
  const first = await service.initialize('Laptop');
  assert.ok(first);
  const srv = createHttpServer(service);
  servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const dev = 'a'.repeat(32);
  let deviceSecret = '';
  const call = async (path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> => {
    const res = await fetch(base + path, { method: 'POST', headers: { authorization: `Bearer ${first.token}`, 'x-device': dev, 'content-type': 'application/json', ...(deviceSecret ? { 'x-device-secret': deviceSecret } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    deviceSecret = res.headers.get('x-device-secret') ?? deviceSecret;
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  };
  const factor = async (): Promise<() => string> => {
    const secret = (await call('/v2/mfa/begin')).body.secret as string;
    const code = (): string => hotp(unbase32(secret), Math.floor(clock.t / 30000));
    assert.equal((await call('/v2/mfa/activate', { code: code() })).status, 200);
    clock.t += 30_000;
    return code;
  };
  // A browser sign-in (its cookie id is what the cockpit's requests carry).
  const signIn = async (code: string): Promise<string> => {
    const login = await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: first.token, code }) });
    assert.equal(login.status, 200);
    clock.t += 30_000;
    return /bsa_session=([^;]+)/.exec(login.headers.getSetCookie().join(';'))![1]!;
  };

  // Without the factor nothing is recorded (nothing was asked).
  const sid0 = (await fetch(`${base}/v2/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: first.token }) }).then((r) => r.headers.getSetCookie().join(';'))).match(/bsa_session=([^;]+)/)![1]!;
  const w0 = service.webSession(sid0);
  assert.ok(w0 && w0 !== 'idle');
  const { userId, tokenId } = w0.session;
  assert.equal(await service.webStepUp(sid0, userId, tokenId, true), false);

  let code = await factor();
  const sid = await signIn(code());
  assert.equal(await service.webStepUp(sid, userId, tokenId), false, 'nothing before a code');
  assert.equal(await service.webStepUp(sid, userId, tokenId, true), true);
  assert.equal(await service.webStepUp(sid, userId, tokenId), true);
  // Other key or person, no sign-in (the app): no.
  assert.equal(await service.webStepUp(sid, userId, 'other-key'), false);
  assert.equal(await service.webStepUp(sid, 'other-person', tokenId), false);
  assert.equal(await service.webStepUp(undefined, userId, tokenId), false);
  // 30 minutes, then a code again.
  web.t += STEP_UP_MS - 1000;
  assert.equal(await service.webStepUp(sid, userId, tokenId), true);
  web.t += 2000;
  assert.equal(await service.webStepUp(sid, userId, tokenId), false, 'expired after 30 minutes');
  assert.equal(STEP_UP_MS, 30 * 60 * 1000);

  // A new setup of the factor ends it at once.
  assert.equal(await service.webStepUp(sid, userId, tokenId, true), true);
  assert.equal((await call('/v2/mfa/disable', { code: code() })).status, 200);
  clock.t += 30_000;
  assert.equal(await service.webStepUp(sid, userId, tokenId), false, 'factor off');
  code = await factor();
  assert.equal(await service.webStepUp(sid, userId, tokenId), false, 'a new factor does not take the old grant');

  // Signing out ends it.
  assert.equal(await service.webStepUp(sid, userId, tokenId, true), true);
  service.endWebSession(sid);
  assert.equal(await service.webStepUp(sid, userId, tokenId), false);
});
