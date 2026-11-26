import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { boot, destroyPeers, type Booted } from './support/collab-boot.js';

/**
 * Independent review 6.4b (server side of the 6.4 app change). Each test is an attack or data-loss scenario that the
 * code under review fails. See REVIEW-6.4b.md at the repository root.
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

type V = { id: string; kind: string; role: string | null };

test('R64B-2: a conflict copy (PUT merge "copy") must not show a note hidden by a note rule to the people it is hidden from', async () => {
  const b = await boot();
  try {
    const B = await b.member('Bea');
    const v = ((await b.call(b.owner, 'POST', '/v3/vaults', { name: 'Team' })).body.vault as { id: string }).id;
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/members/${B.userId}`, { role: 'editor' })).status, 200);
    const first = (await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Gehalt.md', content: 'Gehalt 2026: 80.000', baseRev: null })).body.note as { id: string; rev: number };
    // The note is hidden from Bea by a rule on the note itself.
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/rules`, { userId: B.userId, noteId: first.id, role: 'none' })).status, 200);
    assert.ok(!JSON.stringify((await b.call(B, 'GET', `/v3/vaults/${v}/changes?since=0`)).body).includes('Gehalt'), 'hidden before');
    // The owner changes it in the browser; the owner's phone comes back with an offline edit on the old base and the
    // app's queue sends it with merge: 'copy' (what offline.ts/putNew and keepCopy do).
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Gehalt.md', content: 'Gehalt 2026: 81.000', baseRev: first.rev })).status, 200);
    const r = await b.call(b.owner, 'PUT', `/v3/vaults/${v}/notes`, { path: 'Gehalt.md', content: 'Gehalt 2027: 99.000 (vertraulich)', baseRev: first.rev, merge: 'copy' });
    assert.equal(r.status, 409);
    const feed = JSON.stringify((await b.call(B, 'GET', `/v3/vaults/${v}/changes?since=0`)).body);
    assert.ok(!feed.includes('99.000'), 'Bea reads the text of a note hidden from her through its conflict copy');
    assert.ok(!feed.includes('Gehalt'), 'Bea learns the name of a note hidden from her through its conflict copy');
  } finally {
    await b.close();
  }
});

test('R64B-1: the vault the app treats as "personal" (first kind=personal in /v3/me) must be the person\'s own', async () => {
  const b = await boot();
  try {
    const B = await b.member('Bea');
    const me = (await b.call(b.owner, 'GET', '/v3/me')).body.vaults as V[];
    const ownersPersonal = me.find((x) => x.kind === 'personal' && x.role === 'owner')?.id ?? '';
    // The owner shares their personal vault with Bea (allowed: a personal vault only refuses a second owner).
    assert.equal((await b.call(b.owner, 'PUT', `/v3/vaults/${ownersPersonal}/members/${B.userId}`, { role: 'editor' })).status, 200);
    const bea = (await b.call(B, 'GET', '/v3/me')).body.vaults as V[];
    const own = bea.find((x) => x.kind === 'personal' && x.role === 'owner')?.id;
    assert.ok(own && own !== ownersPersonal);
    // Exactly the expression of App.tsx (personalOf): where rescue copies, offline notes of vanished vaults and the
    // notes of the old app go.
    const chosen = bea.find((x) => x.kind === 'personal')?.id;
    assert.equal(chosen, own, 'the app rescues Bea\'s texts into the owner\'s personal vault');
  } finally {
    await b.close();
  }
});

test('R64B-5: one sign-in with a key bound elsewhere must not cost the phone its installation identity (lock-out)', async () => {
  const b = await boot();
  try {
    // The owner's phone: installation (D, P), signed in with the owner key; the proof is recorded.
    const D = '1'.repeat(32);
    const P = 'P'.repeat(43);
    const phone = (token: string, dev: string, proof: string): Record<string, string> => ({ authorization: `Bearer ${token}`, 'x-device': dev, 'x-device-proof': proof });
    assert.equal((await raw(b, phone(b.owner.token, D, P), 'GET', '/v3/me')).status, 200);
    // The owner's tablet: its own key, bound to the tablet.
    const tabletKey = (await raw(b, phone(b.owner.token, D, P), 'POST', '/v2/tokens', { label: 'Tablet' })).body.token as string;
    assert.equal((await raw(b, phone(tabletKey, '2'.repeat(32), 'T'.repeat(43)), 'GET', '/v3/me')).status, 200);
    // The tablet key is typed into the phone by mistake: refused (one key, one device), 400 bad_device.
    const wrong = await raw(b, phone(tabletKey, D, P), 'GET', '/v2/changes?since=999999999999');
    assert.equal(wrong.status, 400);
    // Adapted with the fix (6.4b): the refusal says why. Only "unproven" (a device of another key without a recorded
    // proof, from 6.3) lets Bridge.login take a fresh device id (Net.probe 497); this one is not, so the phone keeps
    // (D, P) and device.bin is never touched. The test modelled the old client, which renewed the id for any bad_device.
    assert.notEqual(wrong.body.reason, 'unproven');
    // The owner signs in again with the phone's own key and its unchanged identity:
    const back = await raw(b, phone(b.owner.token, D, P), 'GET', '/v2/changes?since=999999999999');
    assert.equal(back.status, 200, `the phone's own key is locked out: ${JSON.stringify(back.body)}`);
    // The one case that may renew the id is told apart: a device of 6.3 (no proof) bound to another key.
    const D3 = '4'.repeat(32);
    assert.equal((await raw(b, { authorization: `Bearer ${tabletKey}`, 'x-device': '2'.repeat(32) }, 'GET', '/v3/me')).status, 200);
    const old = (await raw(b, phone(b.owner.token, D, P), 'POST', '/v2/tokens', { label: 'Alt' })).body.token as string;
    assert.equal((await raw(b, { authorization: `Bearer ${old}`, 'x-device': D3 }, 'GET', '/v3/me')).status, 200);
    const fresh = (await raw(b, phone(b.owner.token, D, P), 'POST', '/v2/tokens', { label: 'Neu' })).body.token as string;
    const unproven = await raw(b, phone(fresh, D3, 'R'.repeat(43)), 'GET', '/v2/changes?since=999999999999');
    assert.equal(unproven.status, 400);
    assert.equal(unproven.body.reason, 'unproven');
  } finally {
    await b.close();
  }
});
