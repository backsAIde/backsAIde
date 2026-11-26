import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { FAST, TestPeer, boot, destroyPeers, until, type Booted } from './support/collab-boot.js';

/**
 * 6.4 (Android app): the server side of the offline queue and of the fixes of review 6.3b.
 * - REST v3 PUT with `merge: 'copy'`: a create whose name is taken keeps the text as a conflict copy and names it.
 * - M4 (until 6.9): a licence refusal of a live change was 402 / close 4402; since 7.0 nothing is locked for licence reasons.
 * - M1: an app installation keeps its device id across keys; the server moves the device to the new key when the
 *   installation proves itself (X-Device-Proof), so no second device record is made.
 */

after(() => destroyPeers());

async function raw(b: Booted, headers: Record<string, string>, method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(b.base + path, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  return { status: res.status, body: parsed };
}

test('6.4: v3 PUT with merge "copy" keeps a refused new note as a conflict copy and names it in the 409', async () => {
  const b = await boot();
  try {
    const v = ((await b.call(b.owner, 'GET', '/v3/me')).body.vaults as { id: string; kind: string }[]).find((x) => x.kind === 'personal')?.id ?? '';
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Ordner/Plan.md', content: 'vom Browser', baseRev: null })).status, 200);
    const r = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Ordner/Plan.md', content: 'vom Handy offline', baseRev: null, merge: 'copy' });
    assert.equal(r.status, 409);
    const copy = r.body.copy as { path?: string } | null;
    assert.ok(copy?.path?.startsWith('Ordner/Plan'), `copy ${JSON.stringify(copy)}`);
    assert.notEqual(copy?.path, 'Ordner/Plan.md');
    const read = await b.call(b.owner, 'GET', `/v3/vaults/${v}/note?path=${encodeURIComponent(copy?.path ?? '')}`);
    assert.equal(read.body.content, 'vom Handy offline');
    // The note itself is untouched.
    assert.equal((await b.call(b.owner, 'GET', `/v3/vaults/${v}/note?path=Ordner%2FPlan.md`)).body.content, 'vom Browser');
    // Without "copy" nothing is kept (the old behaviour stays for the browser).
    const plain = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Ordner/Plan.md', content: 'x', baseRev: null });
    assert.equal(plain.status, 409);
    assert.equal(plain.body.copy, undefined);
  } finally {
    await b.close();
  }
});

test('7.0: nothing is locked for licence reasons; a live change on the WebSocket is taken (no 4402 any more)', async () => {
  const b = await boot(FAST);
  try {
    const v = ((await b.call(b.owner, 'GET', '/v3/me')).body.vaults as { id: string; kind: string }[]).find((x) => x.kind === 'personal')?.id ?? '';
    const put = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Plan.md', content: 'Basis', baseRev: null });
    const id = (put.body.note as { id: string }).id;
    const peer = new TestPeer(b, b.owner, v, id);
    assert.equal(await peer.connect(), 101);
    assert.equal(peer.hello?.role, 'editor');
    peer.text.insert(0, 'neu ');
    await until(() => b.service.vaults.store(v).getById(id)?.content === 'neu Basis', 3000, 'stored');
    peer.destroy();
  } finally {
    await b.close();
  }
});
test('6.4 M1: the same app installation signs in with a new key and keeps its one device record (device moves to the key)', async () => {
  const b = await boot();
  try {
    const dev = 'c'.repeat(32);
    const proof = 'p'.repeat(43);
    const first = { authorization: `Bearer ${b.owner.token}`, 'x-device': dev, 'x-device-proof': proof };
    assert.equal((await raw(b, first, 'GET', '/v3/me')).status, 200);
    const seats = b.service.devices.devices().length;
    const made = await raw(b, first, 'POST', '/v2/tokens', { label: 'Neu gekoppelt' });
    assert.equal(made.status, 201);
    const token2 = made.body.token as string;
    // Another key on the same installation, with its proof: the device moves to the new key.
    const second = { authorization: `Bearer ${token2}`, 'x-device': dev, 'x-device-proof': proof };
    assert.equal((await raw(b, second, 'GET', '/v3/me')).status, 200);
    assert.equal(b.service.devices.devices().length, seats, 'no new device');
    const rec = b.service.devices.devices().find((d) => d.id === dev);
    assert.ok(rec && rec.owner !== null);
    assert.equal(b.service.devices.deviceOf(rec.owner ?? ''), dev);
    // Another key without the proof (or with a wrong one) cannot take the device.
    const made3 = await raw(b, second, 'POST', '/v2/tokens', { label: 'Fremd' });
    const token3 = made3.body.token as string;
    assert.equal((await raw(b, { authorization: `Bearer ${token3}`, 'x-device': dev }, 'GET', '/v3/me')).status, 400);
    assert.equal((await raw(b, { authorization: `Bearer ${token3}`, 'x-device': dev, 'x-device-proof': 'q'.repeat(43) }, 'GET', '/v3/me')).status, 400);
    assert.equal(b.service.devices.devices().find((d) => d.id === dev)?.owner, rec.owner);
  } finally {
    await b.close();
  }
});

test('6.4 M1: a device from before 6.4 (no proof yet) records it with its own key; a key with a device of its own cannot take another', async () => {
  const b = await boot();
  try {
    const dev = 'd'.repeat(32);
    const proof = 'r'.repeat(43);
    // 6.3 app: no proof header.
    assert.equal((await raw(b, { authorization: `Bearer ${b.owner.token}`, 'x-device': dev }, 'GET', '/v3/me')).status, 200);
    const own = { authorization: `Bearer ${b.owner.token}`, 'x-device': dev };
    const made = await raw(b, own, 'POST', '/v2/tokens', { label: 'Neu' });
    const token2 = made.body.token as string;
    // Before the own key sent the proof, a new key cannot take the device even with a proof.
    assert.equal((await raw(b, { authorization: `Bearer ${token2}`, 'x-device': dev, 'x-device-proof': proof }, 'GET', '/v3/me')).status, 400);
    // The updated app sends it with its own key once, then the move works.
    assert.equal((await raw(b, { authorization: `Bearer ${b.owner.token}`, 'x-device': dev, 'x-device-proof': proof }, 'GET', '/v3/me')).status, 200);
    // token2 got a device of its own meanwhile? No: the refused request registered nothing for it.
    assert.equal((await raw(b, { authorization: `Bearer ${token2}`, 'x-device': dev, 'x-device-proof': proof }, 'GET', '/v3/me')).status, 200);
    // A key that is already bound to another device cannot pull this one over.
    const made3 = await raw(b, { authorization: `Bearer ${token2}`, 'x-device': dev, 'x-device-proof': proof }, 'POST', '/v2/tokens', { label: 'Drittes' });
    const token3 = made3.body.token as string;
    assert.equal((await raw(b, { authorization: `Bearer ${token3}`, 'x-device': 'e'.repeat(32) }, 'GET', '/v3/me')).status, 200);
    assert.equal((await raw(b, { authorization: `Bearer ${token3}`, 'x-device': dev, 'x-device-proof': proof }, 'GET', '/v3/me')).status, 400);
  } finally {
    await b.close();
  }
});

test('6.4 M1: a new key of the same person keeps the 2FA approval of the installation; another person needs a code', async () => {
  const b = await boot();
  try {
    const ben = await b.member('Ben');
    const proof = 's'.repeat(43);
    // Ben's app (device id from member()) records its proof; the device secret from the 2FA set-up comes along.
    const h = b.headers(ben);
    assert.equal((await raw(b, { ...h, 'x-device-proof': proof }, 'GET', '/v3/me')).status, 200);
    const made = await b.call(ben, 'POST', '/v2/tokens', { label: 'Ben neu' });
    assert.equal(made.status, 201);
    const again = await raw(b, { ...h, authorization: `Bearer ${made.body.token as string}`, 'x-device-proof': proof }, 'GET', '/v3/me');
    assert.equal(again.status, 200, JSON.stringify(again.body));
    // Eve on Ben's phone (same installation, her key, Ben's old device secret): the second factor asks her for a code.
    const eve = await b.member('Eve');
    const eveOnBensPhone = await raw(b, { ...h, authorization: `Bearer ${eve.token}`, 'x-device-proof': proof }, 'GET', '/v3/me');
    assert.equal(eveOnBensPhone.status, 401);
    assert.equal(eveOnBensPhone.body.error, 'totp_required');
  } finally {
    await b.close();
  }
});
