import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { consentHash } from '../src/app/applications.js';
import { boot, type Booted } from './support/collab-boot.js';

/**
 * 9.1.16 (owner, 19.12.2026): on a probe server an accepted application leads to an invitation, so the person becomes a
 * tester (with the agent), not a plain member. Without probe mode everything stays as in 7.5.
 */

const open: Booted[] = [];
after(async () => {
  for (const b of open) await b.close();
});

async function start(probe: boolean): Promise<Booted> {
  const b = await boot(undefined, (clock) => ({ probe, probeNow: () => clock.t }));
  open.push(b);
  b.service.applications.setSettings({ enabled: true });
  return b;
}

async function applyAndAccept(b: Booted, name = 'Paula'): Promise<{ token: string; accepted: { userId: string; name: string } }> {
  const sent = await b.call(null, 'POST', '/v3/apply', { name, consent: true, age16: true, consentHash: consentHash('de') });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const token = sent.body.token as string;
  const id = b.service.applications.list().open.find((a) => a.name === name)?.id;
  assert.ok(id);
  return { token, accepted: await b.service.applications.accept(id) };
}

describe('9.1.16 asking for an invitation', () => {
  it('a probe server says so on the public page; a normal server does not', async () => {
    assert.equal((await (await start(true)).call(null, 'GET', '/v3/apply')).body.probe, true);
    assert.equal((await (await start(false)).call(null, 'GET', '/v3/apply')).body.probe, undefined);
  });

  it('accepting makes no account yet; the person picks up an invitation once and becomes a tester', async () => {
    const b = await start(true);
    const people = b.service.users.users().length;
    const { token, accepted } = await applyAndAccept(b);
    assert.equal(accepted.userId, '');
    assert.equal(b.service.users.users().length, people, 'no account before the invitation is redeemed');
    const st = await b.call(null, 'POST', '/v3/apply/status', { token });
    assert.equal(st.body.status, 'angenommen');
    assert.equal(st.body.abholbar, true);
    assert.equal(st.body.einladung, true);
    assert.equal(st.body.name, undefined, 'the personal data is gone after the decision');

    const got = await b.call(null, 'POST', '/v3/apply/pickup', { token });
    assert.equal(got.status, 201, JSON.stringify(got.body));
    assert.match(got.body.invite as string, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(got.body.code, undefined);
    const again = await b.call(null, 'POST', '/v3/apply/pickup', { token });
    assert.equal(again.body.error, 'picked_up');
    const after1 = await b.call(null, 'POST', '/v3/apply/status', { token });
    assert.equal(after1.body.abholbar, false);
    assert.equal(after1.body.abgeholt, true);
    assert.equal(after1.body.zurueckziehbar, false);
    assert.equal((await b.call(null, 'POST', '/v3/apply/withdraw', { token })).body.error, 'picked_up');

    const r = await b.call(null, 'POST', '/v3/probe/invite/redeem', { token: got.body.invite, name: 'Paula', adult: true, rules: true });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const u = b.service.users.users().find((x) => x.name === 'Paula');
    assert.ok(u);
    assert.equal(b.service.probe.isTester(u.id), true, 'a tester: agent, reset and expiry apply');
    assert.ok((r.body.app as { code: string }).code);
  });

  it('before picking up, withdrawing deletes the stub and no invitation is ever made', async () => {
    const b = await start(true);
    const { token } = await applyAndAccept(b, 'Wim');
    const st = await b.call(null, 'POST', '/v3/apply/status', { token });
    assert.equal(st.body.zurueckziehbar, true);
    assert.equal((await b.call(null, 'POST', '/v3/apply/withdraw', { token })).status, 200);
    assert.equal((await b.call(null, 'POST', '/v3/apply/status', { token })).body.error, 'not_found');
    assert.equal(b.service.probe.list().length, 0);
  });

  it('no real Claude on a probe server: the cockpit refuses changes for every account, the owner too', async () => {
    const b = await start(true);
    const r = await b.call(b.owner, 'PUT', '/v3/me/texterkennung', { on: true });
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'probe_locked');
    const n = await start(false);
    assert.notEqual((await n.call(n.owner, 'PUT', '/v3/me/texterkennung', { on: true })).body.error, 'probe_locked');
  });

  it('the consent record stays with the accepted stub as proof (no name)', async () => {
    const b = await start(true);
    await applyAndAccept(b, 'Ole');
    // The store is private to the service; read it the way the service does (test only).
    const store = (b.service.applications as unknown as { store: { applications(): Array<{ status: string; name?: string; consent?: { sha256: string } }> } }).store;
    const stub = store.applications().find((a) => a.status === 'angenommen');
    assert.ok(stub);
    assert.equal(stub.name, undefined);
    assert.equal(stub.consent?.sha256, consentHash('de'));
  });

  it('without probe mode accepting still makes a member and the pickup is a pairing code (7.5 unchanged)', async () => {
    const b = await start(false);
    const { token, accepted } = await applyAndAccept(b, 'Nora');
    assert.notEqual(accepted.userId, '');
    const st = await b.call(null, 'POST', '/v3/apply/status', { token });
    assert.equal(st.body.einladung, undefined);
    const got = await b.call(null, 'POST', '/v3/apply/pickup', { token });
    assert.equal(got.status, 201);
    assert.ok(got.body.code);
    assert.equal(got.body.invite, undefined);
  });
});
